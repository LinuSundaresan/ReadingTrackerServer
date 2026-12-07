import { sendSuccess } from '../../shared/utils/response.js';

function buildCookieBaseOptions(envConfig) {
  return {
    httpOnly: true,
    secure: envConfig.cookieSecure,
    sameSite: envConfig.COOKIE_SAME_SITE,
    path: '/api/v1/auth',
  };
}

export function createAuthController({ authService, envConfig }) {
  function setRefreshCookie(res, token) {
    res.cookie(envConfig.REFRESH_COOKIE_NAME, token, {
      ...buildCookieBaseOptions(envConfig),
      maxAge: envConfig.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
    });
  }

  function clearRefreshCookie(res) {
    res.clearCookie(envConfig.REFRESH_COOKIE_NAME, buildCookieBaseOptions(envConfig));
  }

  async function register(req, res) {
    const payload = res.locals.validated.body;
    const result = await authService.register({
      ...payload,
      userAgent: req.get('user-agent'),
      ipAddress: req.ip,
    });

    setRefreshCookie(res, result.rawRefreshToken);

    return sendSuccess(res, {
      statusCode: 201,
      data: {
        user: result.user,
        accessToken: result.accessToken,
        mailDelivery: result.mailDelivery,
      },
    });
  }

  async function login(req, res) {
    const payload = res.locals.validated.body;
    const result = await authService.login({
      ...payload,
      userAgent: req.get('user-agent'),
      ipAddress: req.ip,
    });

    setRefreshCookie(res, result.rawRefreshToken);

    return sendSuccess(res, {
      data: {
        user: result.user,
        accessToken: result.accessToken,
      },
    });
  }

  async function refresh(req, res) {
    const rawRefreshToken = req.cookies?.[envConfig.REFRESH_COOKIE_NAME];

    try {
      const result = await authService.refresh({
        rawRefreshToken,
        userAgent: req.get('user-agent'),
        ipAddress: req.ip,
      });

      setRefreshCookie(res, result.rawRefreshToken);

      return sendSuccess(res, {
        data: {
          user: result.user,
          accessToken: result.accessToken,
        },
      });
    } catch (error) {
      clearRefreshCookie(res);
      throw error;
    }
  }

  async function logout(req, res) {
    const rawRefreshToken = req.cookies?.[envConfig.REFRESH_COOKIE_NAME];
    const result = await authService.logout({ rawRefreshToken });
    clearRefreshCookie(res);

    return sendSuccess(res, { data: result });
  }

  async function forgotPassword(_req, res) {
    const payload = res.locals.validated.body;
    const result = await authService.forgotPassword(payload);
    return sendSuccess(res, { data: result });
  }

  async function resetPassword(_req, res) {
    const payload = res.locals.validated.body;
    const result = await authService.resetPassword(payload);
    clearRefreshCookie(res);
    return sendSuccess(res, { data: result });
  }

  async function verifyEmail(_req, res) {
    const payload = res.locals.validated.body;
    const result = await authService.verifyEmail(payload);
    return sendSuccess(res, { data: result });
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
