import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { connectDatabase, disconnectDatabase } from '../../config/db.js';
import { env } from '../../config/env.js';
import { User, sanitizeUser } from '../users/user.model.js';
import { AdminAuditLog } from './adminAuditLog.model.js';

/**
 * Authorized privileged admin seeding utility.
 * Role promotion to `admin` is strictly disallowed through public HTTP endpoints.
 */
export async function seedAuthorizedAdmin({ email, username, password }) {
  if (!email || !username || !password || String(password).length < 10) {
    throw new Error(
      'Authorized admin seeding requires valid email, username, and password (min 10 chars).',
    );
  }

  const normalizedEmail = String(email).trim().toLowerCase();
  const trimmedUsername = String(username).trim();
  const usernameNormalized = trimmedUsername.toLowerCase();

  let adminUser = await User.findOne({
    $or: [{ email: normalizedEmail }, { usernameNormalized }],
  });

  const beforeRole = adminUser ? adminUser.role : null;

  if (adminUser) {
    adminUser.role = 'admin';
    adminUser.accountRestriction = {
      status: 'active',
      reason: null,
      restrictedUntil: null,
      restrictedBy: null,
      restrictedAt: null,
    };
    await adminUser.save();
  } else {
    const passwordHash = await bcrypt.hash(String(password), 12);
    adminUser = await User.create({
      email: normalizedEmail,
      username: trimmedUsername,
      usernameNormalized,
      passwordHash,
      role: 'admin',
      isEmailVerified: true,
    });
  }

  await AdminAuditLog.create({
    actorId: adminUser._id,
    actorUsername: adminUser.username,
    action: 'seed_admin',
    targetType: 'User',
    targetId: String(adminUser._id),
    summary: `Authorized admin role ensured for ${adminUser.username}`,
    beforeState: beforeRole ? { role: beforeRole } : null,
    afterState: { role: adminUser.role },
  });

  return sanitizeUser(adminUser);
}

// Execute only when run directly as CLI command (`npm --prefix backend run seed:admin`)
const isCli =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] &&
  process.argv[1].endsWith('seedAdmin.js');

if (isCli) {
  const email = process.env.ADMIN_EMAIL;
  const username = process.env.ADMIN_USERNAME;
  const password = process.env.ADMIN_PASSWORD;

  connectDatabase(env.activeMongoUri)
    .then(() => seedAuthorizedAdmin({ email, username, password }))
    .then((created) => {
      process.stdout.write(`Authorized admin seeded: ${created.username} (${created.id})\n`);
    })
    .catch((err) => {
      console.error('Admin seed failed:', err?.message || err);
      process.exitCode = 1;
    })
    .finally(() => disconnectDatabase());
}
