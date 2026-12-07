import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { AppError } from '../../shared/utils/errors.js';
import { toIsoTimestamp } from '../../shared/utils/response.js';
import { User, sanitizeUser } from '../users/user.model.js';
import { RefreshSession } from './refreshSession.model.js';

const BCRYPT_ROUNDS = 12;

export function hashOpaqueToken(rawToken) {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

function generateOpaqueToken() {
  return crypto.randomBytes(32).toString('hex');
}

export function createAuthService({ envConfig, mailAdapter }) {
  function signAccessToken(user) {
    return jwt.sign(
      {
        sub: String(user._id),
        role: user.role,
      },
      envConfig.jwtAccessSecret,
      {
        expiresIn: envConfig.JWT_ACCESS_TTL,
        algorithm: 'HS256',
      },
    );
  }

  async function issueRefreshSession({
    userId,
    familyId = crypto.randomUUID(),
    userAgent = null,
    ipAddress = null,
  }) {
    const rawRefreshToken = generateOpaqueToken();
    const tokenHash = hashOpaqueToken(rawRefreshToken);
    const expiresAt = new Date(
      Date.now() + envConfig.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
    );

    const session = await RefreshSession.create({
      userId,
      familyId,
      tokenHash,
      expiresAt,
      userAgent: userAgent ? String(userAgent).slice(0, 256) : null,
      ipAddress: ipAddress ? String(ipAddress).slice(0, 64) : null,
    });

    return { rawRefreshToken, session };
  }

  async function register({ email, username, password, userAgent, ipAddress }) {
    const normalizedEmail = email.trim().toLowerCase();
    const trimmedUsername = username.trim();
    const usernameNormalized = trimmedUsername.toLowerCase();

    const existing = await User.findOne({
      $or: [{ email: normalizedEmail }, { usernameNormalized }],
    });

    if (existing) {
      const conflictField =
        existing.email === normalizedEmail ? 'email' : 'username';
      throw new AppError(
        409,
        'ACCOUNT_EXISTS',
        `An account with that ${conflictField} already exists.`,
        [{ field: conflictField }],
      );
    }

    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    const verificationToken = generateOpaqueToken();
    const verificationExpiresAt = new Date(
      Date.now() + envConfig.EMAIL_VERIFICATION_TTL_HOURS * 60 * 60 * 1000,
    );

    let user;
    try {
      user = await User.create({
        email: normalizedEmail,
        username: trimmedUsername,
        usernameNormalized,
        passwordHash,
        role: 'user',
        isEmailVerified: false,
        emailVerificationTokenHash: hashOpaqueToken(verificationToken),
        emailVerificationExpiresAt: verificationExpiresAt,
      });
    } catch (error) {
      if (error?.code === 11000) {
        throw new AppError(
          409,
          'ACCOUNT_EXISTS',
          'An account with that email or username already exists.',
        );
      }
      throw error;
    }

    const mailDelivery = await mailAdapter.sendVerificationEmail({
      to: user.email,
      username: user.username,
      token: verificationToken,
      expiresAt: toIsoTimestamp(verificationExpiresAt),
    });

    const { rawRefreshToken } = await issueRefreshSession({
      userId: user._id,
      userAgent,
      ipAddress,
    });
    const accessToken = signAccessToken(user);

    return {
      user: sanitizeUser(user),
      accessToken,
      rawRefreshToken,
      mailDelivery,
    };
  }

  async function login({ identifier, password, userAgent, ipAddress }) {
    const normalizedIdentifier = identifier.trim().toLowerCase();
    const user = await User.findOne({
      $or: [
        { email: normalizedIdentifier },
        { usernameNormalized: normalizedIdentifier },
      ],
    }).select('+passwordHash');

    if (!user || user.deletedAt) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email/username or password.');
    }

    const passwordMatches = await bcrypt.compare(password, user.passwordHash);
    if (!passwordMatches) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email/username or password.');
    }

    if (user.accountRestriction?.status === 'suspended') {
      const until = user.accountRestriction.restrictedUntil;
      if (!until || new Date(until).getTime() > Date.now()) {
        throw new AppError(
          403,
          'ACCOUNT_SUSPENDED',
          'This account is suspended and cannot sign in.',
        );
      }
    }

    user.lastLoginAt = new Date();
    await user.save();

    const { rawRefreshToken } = await issueRefreshSession({
      userId: user._id,
      userAgent,
      ipAddress,
    });
    const accessToken = signAccessToken(user);

    return {
      user: sanitizeUser(user),
      accessToken,
      rawRefreshToken,
    };
  }

  async function refresh({ rawRefreshToken, userAgent, ipAddress }) {
    if (!rawRefreshToken) {
      throw new AppError(401, 'REFRESH_TOKEN_MISSING', 'Refresh session cookie is missing.');
    }

    const tokenHash = hashOpaqueToken(rawRefreshToken);
    const session = await RefreshSession.findOne({ tokenHash });

    if (!session) {
      throw new AppError(401, 'INVALID_REFRESH_TOKEN', 'Refresh session is invalid.');
    }

    if (session.revokedAt) {
      await RefreshSession.updateMany(
        { familyId: session.familyId, revokedAt: null },
        {
          $set: {
            revokedAt: new Date(),
            revocationReason: 'reuse_detected',
          },
        },
      );
      throw new AppError(
        401,
        'REFRESH_TOKEN_REUSED',
        'Refresh token reuse detected. Session family has been revoked.',
      );
    }

    if (session.expiresAt.getTime() <= Date.now()) {
      session.revokedAt = new Date();
      session.revocationReason = 'expired';
      await session.save();
      throw new AppError(401, 'REFRESH_TOKEN_EXPIRED', 'Refresh session has expired.');
    }

    const user = await User.findById(session.userId);
    if (!user || user.deletedAt) {
      session.revokedAt = new Date();
      session.revocationReason = user?.deletedAt ? 'account_deleted' : 'user_missing';
      await session.save();
      throw new AppError(401, 'INVALID_REFRESH_TOKEN', 'User account no longer exists.');
    }

    if (user.accountRestriction?.status === 'suspended') {
      const until = user.accountRestriction.restrictedUntil;
      if (!until || new Date(until).getTime() > Date.now()) {
        throw new AppError(403, 'ACCOUNT_SUSPENDED', 'Account is suspended.');
      }
    }

    const { rawRefreshToken: nextRawRefreshToken, session: nextSession } =
      await issueRefreshSession({
        userId: user._id,
        familyId: session.familyId,
        userAgent,
        ipAddress,
      });

    session.revokedAt = new Date();
    session.revocationReason = 'rotated';
    session.replacedByTokenHash = nextSession.tokenHash;
    await session.save();

    const accessToken = signAccessToken(user);

    return {
      user: sanitizeUser(user),
      accessToken,
      rawRefreshToken: nextRawRefreshToken,
    };
  }

  async function logout({ rawRefreshToken }) {
    if (!rawRefreshToken) {
      return { loggedOut: true };
    }

    const tokenHash = hashOpaqueToken(rawRefreshToken);
    await RefreshSession.updateOne(
      { tokenHash, revokedAt: null },
      {
        $set: {
          revokedAt: new Date(),
          revocationReason: 'logout',
        },
      },
    );

    return { loggedOut: true };
  }

  async function forgotPassword({ email }) {
    const normalizedEmail = email.trim().toLowerCase();
    const user = await User.findOne({ email: normalizedEmail });

    let mailDelivery = mailAdapter.isConfigured()
      ? { delivered: false, blocked: false, code: 'QUEUED' }
      : {
          delivered: false,
          blocked: true,
          code: 'MAIL_NOT_CONFIGURED',
          message: 'External mail delivery is blocked until SMTP credentials are supplied.',
        };

    if (user) {
      const resetToken = generateOpaqueToken();
      const resetExpiresAt = new Date(
        Date.now() + envConfig.PASSWORD_RESET_TTL_MINUTES * 60 * 1000,
      );

      user.passwordResetTokenHash = hashOpaqueToken(resetToken);
      user.passwordResetExpiresAt = resetExpiresAt;
      await user.save();

      mailDelivery = await mailAdapter.sendPasswordResetEmail({
        to: user.email,
        username: user.username,
        token: resetToken,
        expiresAt: toIsoTimestamp(resetExpiresAt),
      });
    }

    return {
      accepted: true,
      message:
        'If an account exists for that email address, password reset instructions have been processed.',
      mailDelivery,
    };
  }

  async function resetPassword({ token, password }) {
    const tokenHash = hashOpaqueToken(token);
    const user = await User.findOne({
      passwordResetTokenHash: tokenHash,
      passwordResetExpiresAt: { $gt: new Date() },
    }).select('+passwordHash +passwordResetTokenHash +passwordResetExpiresAt');

    if (!user) {
      throw new AppError(
        400,
        'INVALID_OR_EXPIRED_TOKEN',
        'Password reset token is invalid or has expired.',
      );
    }

    user.passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    user.passwordResetTokenHash = null;
    user.passwordResetExpiresAt = null;
    await user.save();

    await RefreshSession.updateMany(
      { userId: user._id, revokedAt: null },
      {
        $set: {
          revokedAt: new Date(),
          revocationReason: 'password_reset',
        },
      },
    );

    return { reset: true };
  }

  async function verifyEmail({ token }) {
    const tokenHash = hashOpaqueToken(token);
    const user = await User.findOne({
      emailVerificationTokenHash: tokenHash,
      emailVerificationExpiresAt: { $gt: new Date() },
    }).select('+emailVerificationTokenHash +emailVerificationExpiresAt');

    if (!user) {
      throw new AppError(
        400,
        'INVALID_OR_EXPIRED_TOKEN',
        'Email verification token is invalid or has expired.',
      );
    }

    user.isEmailVerified = true;
    user.emailVerificationTokenHash = null;
    user.emailVerificationExpiresAt = null;
    await user.save();

    return { verified: true, user: sanitizeUser(user) };
  }

  return {
    register,
    login,
    refresh,
    logout,
    forgotPassword,
    resetPassword,
    verifyEmail,
  };
}
