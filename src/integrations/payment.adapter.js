import crypto from 'node:crypto';
import { AppError } from '../shared/utils/errors.js';

export const SANDBOX_PLANS = {
  premium_monthly: {
    key: 'premium_monthly',
    name: 'Readora Studio Monthly',
    priceDisplay: '$4.99 / month (Sandbox)',
    durationDays: 30,
  },
  premium_yearly: {
    key: 'premium_yearly',
    name: 'Readora Studio Annual',
    priceDisplay: '$44.99 / year (Sandbox)',
    durationDays: 365,
  },
};

export function createPaymentAdapter({ envConfig } = {}) {
  const provider = envConfig?.PAYMENT_PROVIDER || 'none';
  const sandboxEnabled = Boolean(
    envConfig?.MONETIZATION_SANDBOX_ENABLED === 'true' && provider !== 'none',
  );
  const webhookSecret = envConfig?.PAYMENT_WEBHOOK_SECRET || null;

  function getStatus() {
    return {
      provider,
      sandboxEnabled,
      liveChargesDisabled: true,
      webhookVerificationConfigured: Boolean(webhookSecret),
      plans: Object.values(SANDBOX_PLANS),
    };
  }

  function assertSandboxAvailable() {
    if (!sandboxEnabled) {
      throw new AppError(
        503,
        'BILLING_DISABLED',
        'Monetization sandbox is disabled until an approved payment provider and sandbox flag are configured.',
      );
    }
  }

  function computeWebhookSignature(timestampSec, rawBodyBufferOrString) {
    if (!webhookSecret) return null;
    const rawText = Buffer.isBuffer(rawBodyBufferOrString)
      ? rawBodyBufferOrString.toString('utf8')
      : String(rawBodyBufferOrString || '');
    return crypto
      .createHmac('sha256', webhookSecret)
      .update(`${timestampSec}.${rawText}`)
      .digest('hex');
  }

  function verifySignedWebhook({ signatureHeader, timestampHeader, rawBody, nowMs = Date.now() }) {
    if (!webhookSecret) {
      throw new AppError(
        503,
        'WEBHOOK_SECRET_MISSING',
        'Payment webhook verification secret is not configured.',
      );
    }

    if (!signatureHeader || !timestampHeader) {
      throw new AppError(401, 'INVALID_WEBHOOK_SIGNATURE', 'Missing webhook signature or timestamp.');
    }

    const parsedTs = Number(timestampHeader);
    if (!Number.isFinite(parsedTs) || Math.abs(nowMs / 1000 - parsedTs) > 300) {
      throw new AppError(401, 'INVALID_WEBHOOK_SIGNATURE', 'Webhook timestamp is expired or invalid.');
    }

    const expectedHex = computeWebhookSignature(String(timestampHeader), rawBody);
    const cleanedSig = String(signatureHeader).replace(/^v1=/i, '').trim().toLowerCase();

    if (!expectedHex || cleanedSig.length !== expectedHex.length) {
      throw new AppError(401, 'INVALID_WEBHOOK_SIGNATURE', 'Webhook signature verification failed.');
    }

    const expectedBuf = Buffer.from(expectedHex, 'hex');
    const providedBuf = Buffer.from(cleanedSig, 'hex');
    if (
      expectedBuf.length !== providedBuf.length ||
      !crypto.timingSafeEqual(expectedBuf, providedBuf)
    ) {
      throw new AppError(401, 'INVALID_WEBHOOK_SIGNATURE', 'Webhook signature verification failed.');
    }

    return true;
  }

  async function createSandboxCheckout({ userId, planKey, checkoutSessionId }) {
    assertSandboxAvailable();
    const plan = SANDBOX_PLANS[planKey];
    if (!plan) {
      throw new AppError(400, 'INVALID_PLAN', 'Unknown subscription plan key.');
    }
    return {
      provider,
      sandbox: true,
      checkoutSessionId:
        checkoutSessionId || `sbx_${String(userId).slice(-6)}_${crypto.randomUUID()}`,
      externalSubscriptionId: `sub_sbx_${crypto.randomUUID()}`,
      planKey: plan.key,
      durationDays: plan.durationDays,
    };
  }

  return {
    getStatus,
    assertSandboxAvailable,
    computeWebhookSignature,
    verifySignedWebhook,
    createSandboxCheckout,
  };
}
