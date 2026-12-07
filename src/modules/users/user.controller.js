import { env as defaultEnv } from '../../config/env.js';
import { sendSuccess } from '../../shared/utils/response.js';
import {
  deleteAndAnonymizeUserAccount,
  exportUserAccountData,
  revokeAllUserSessionsAndDevices,
} from './accountLifecycle.service.js';
import {
  getUserPreferences,
  listUserActiveSessions,
  revokeUserSession,
  skipUserOnboarding,
  updateUserPreferences,
} from './user.service.js';

function clearRefreshCookie(res, envConfig = defaultEnv) {
  res.clearCookie(envConfig.REFRESH_COOKIE_NAME, {
    httpOnly: true,
    secure: envConfig.cookieSecure,
    sameSite: envConfig.COOKIE_SAME_SITE,
    path: '/api/v1/auth',
  });
}

export function handleGetMe(req, res) {
  return sendSuccess(res, {
    data: {
      user: req.user,
    },
  });
}

export async function handleListMySessions(req, res) {
  const sessions = await listUserActiveSessions(req.user.id);
  return sendSuccess(res, {
    data: {
      sessions,
    },
  });
}

export async function handleRevokeMySession(_req, res) {
  const { sessionId } = res.locals.validated.params;
  const result = await revokeUserSession(sessionId);
  return sendSuccess(res, {
    data: result,
  });
}

export function createUserAccountLifecycleHandlers(envConfig = defaultEnv) {
  return {
    async handleExportMyAccount(req, res) {
      const result = await exportUserAccountData(req.user.id);
      return sendSuccess(res, {
        data: result,
      });
    },
    async handleRevokeAllSessionsAndDevices(req, res) {
      const result = await revokeAllUserSessionsAndDevices(req.user.id);
      clearRefreshCookie(res, envConfig);
      return sendSuccess(res, {
        data: result,
      });
    },
    async handleDeleteMyAccount(req, res) {
      const { password, confirmText } = res.locals.validated.body;
      const result = await deleteAndAnonymizeUserAccount(req.user.id, {
        password,
        confirmText,
      });
      clearRefreshCookie(res, envConfig);
      return sendSuccess(res, {
        data: result,
      });
    },
  };
}

export async function handleGetMyPreferences(req, res) {
  const result = await getUserPreferences(req.user.id);
  return sendSuccess(res, {
    data: result,
  });
}

export async function handleUpdateMyPreferences(req, res) {
  const updates = res.locals.validated.body;
  const result = await updateUserPreferences(req.user.id, updates);
  return sendSuccess(res, {
    data: result,
  });
}

export async function handleSkipMyOnboarding(req, res) {
  const result = await skipUserOnboarding(req.user.id);
  return sendSuccess(res, {
    data: result,
  });
}

export function handleAdminStatus(req, res) {
  return sendSuccess(res, {
    data: {
      authorized: true,
      role: req.user.role,
    },
  });
}
