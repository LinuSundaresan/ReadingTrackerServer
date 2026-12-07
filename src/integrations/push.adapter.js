/**
 * Configurable FCM / Web Push adapter.
 * External push delivery stays explicitly blocked/unverified until FCM or VAPID
 * credentials (or custom test transport) are provided. Never fakes push delivery.
 */
export function createPushAdapter({ envConfig, logger, customTransport = null } = {}) {
  const isConfigured = () => Boolean(customTransport || envConfig?.pushConfigured);

  async function sendPush({ token, platform = 'web', provider = 'webpush', title, body, actionUrl }) {
    if (customTransport) {
      return customTransport.send({ token, platform, provider, title, body, actionUrl });
    }

    if (!envConfig?.pushConfigured) {
      logger?.warn?.({ provider, platform }, 'Push delivery blocked: FCM/Web Push credentials missing');
      return {
        delivered: false,
        blocked: true,
        unverified: true,
        invalidToken: false,
        code: 'PUSH_NOT_CONFIGURED',
        message: 'External push delivery is unverified until FCM/Web Push credentials are configured.',
      };
    }

    logger?.warn?.(
      { provider, platform },
      'Push credentials set, but external push SDK transport is not wired',
    );
    return {
      delivered: false,
      blocked: true,
      unverified: true,
      invalidToken: false,
      code: 'PUSH_TRANSPORT_UNAVAILABLE',
      message: 'Push credentials supplied, but transport driver is not initialized.',
    };
  }

  return {
    isConfigured,
    sendPush,
  };
}
