/**
 * Configurable mail adapter.
 * External mail delivery remains explicitly blocked until SMTP credentials
 * (or a custom verified transport) are supplied. Never fakes email delivery.
 */
export function createMailAdapter({ envConfig, logger, customTransport = null } = {}) {
  const isConfigured = () => Boolean(customTransport || envConfig?.mailConfigured);

  async function sendMail({ to, subject, text, template }) {
    if (customTransport) {
      return customTransport.send({ to, subject, text, template });
    }

    if (!envConfig?.mailConfigured) {
      if (logger) {
        logger.warn({ template }, 'Mail delivery blocked: SMTP credentials are not configured');
      }
      return {
        delivered: false,
        blocked: true,
        code: 'MAIL_NOT_CONFIGURED',
        message: 'External mail delivery is blocked until SMTP credentials are supplied.',
      };
    }

    if (logger) {
      logger.warn(
        { template },
        'SMTP credentials detected, but external SMTP transport driver is not yet wired',
      );
    }

    return {
      delivered: false,
      blocked: true,
      code: 'MAIL_TRANSPORT_UNAVAILABLE',
      message: 'SMTP credentials provided, but SMTP transport driver is not initialized.',
    };
  }

  return {
    isConfigured,
    sendMail,
    async sendVerificationEmail({ to, username, token, expiresAt }) {
      const baseUrl = (envConfig?.FRONTEND_APP_URL || 'http://localhost:5173').replace(/\/$/, '');
      const verifyUrl = `${baseUrl}/verify-email?token=${encodeURIComponent(token)}`;
      return sendMail({
        to,
        template: 'verify-email',
        subject: 'Verify your Readora email address',
        text: `Hi ${username}, verify your Readora account using this link before ${expiresAt}: ${verifyUrl}`,
      });
    },
    async sendPasswordResetEmail({ to, username, token, expiresAt }) {
      const baseUrl = (envConfig?.FRONTEND_APP_URL || 'http://localhost:5173').replace(/\/$/, '');
      const resetUrl = `${baseUrl}/reset-password?token=${encodeURIComponent(token)}`;
      return sendMail({
        to,
        template: 'password-reset',
        subject: 'Reset your Readora password',
        text: `Hi ${username}, reset your password before ${expiresAt}: ${resetUrl}`,
      });
    },
  };
}
