import { runInTransaction } from '../../config/db.js';
import { SANDBOX_PLANS } from '../../integrations/payment.adapter.js';
import { AppError } from '../../shared/utils/errors.js';
import { User } from '../users/user.model.js';
import { BillingWebhookEvent } from './billingWebhookEvent.model.js';
import {
  SubscriptionEntitlement,
  isEntitlementActive,
  sanitizeEntitlement,
} from './subscriptionEntitlement.model.js';

export const FREE_TIER_CAPABILITIES = [
  'Reading timer & offline PWA sync',
  'Unlimited personal shelves & physical library tracking',
  'Basic reading statistics, goals, tasks & achievements',
  'Community feed, reviews, clubs & silent reading rooms',
];

export const PREMIUM_TIER_CAPABILITIES = [
  'Opt-in AI reading planner & spoiler-safe note discussions',
  'Advanced pacing projections & deep report insights',
  'Exclusive Studio Virtual Library themes (Royal Botanical Sanctuary)',
];

export async function assertUserHasPremium(userId, featureName = 'This premium feature') {
  const doc = await SubscriptionEntitlement.findOne({ userId });
  if (!isEntitlementActive(doc)) {
    throw new AppError(
      403,
      'PREMIUM_REQUIRED',
      `${featureName} requires an active Readora Studio (Premium) entitlement.`,
      [{ tierRequired: 'premium' }],
    );
  }
  return sanitizeEntitlement(doc);
}

export function createBillingService({ paymentAdapter }) {
  async function getEntitlementSummary(userId) {
    const doc = await SubscriptionEntitlement.findOne({ userId });
    const entitlement = sanitizeEntitlement(doc);
    return {
      entitlement,
      tier: entitlement.tier,
      isPremium: entitlement.active,
      freeTierCapabilities: FREE_TIER_CAPABILITIES,
      premiumCapabilities: PREMIUM_TIER_CAPABILITIES,
      billingStatus: paymentAdapter.getStatus(),
    };
  }

  async function checkoutSandbox(userId, { planKey = 'premium_monthly', idempotencyKey } = {}) {
    paymentAdapter.assertSandboxAvailable();

    const existing = await SubscriptionEntitlement.findOne({ userId });
    if (idempotencyKey && existing?.lastCheckoutId === idempotencyKey && isEntitlementActive(existing)) {
      return {
        entitlement: sanitizeEntitlement(existing),
        idempotentReplay: true,
      };
    }

    const checkout = await paymentAdapter.createSandboxCheckout({
      userId,
      planKey,
      checkoutSessionId: idempotencyKey,
    });

    const now = new Date();
    const periodEnd = new Date(now.getTime() + checkout.durationDays * 86400 * 1000);

    const updated = await SubscriptionEntitlement.findOneAndUpdate(
      { userId },
      {
        $set: {
          tier: 'premium',
          status: 'active',
          planKey: checkout.planKey,
          provider: checkout.provider,
          externalSubscriptionId: checkout.externalSubscriptionId,
          lastCheckoutId: checkout.checkoutSessionId,
          currentPeriodStart: now,
          currentPeriodEnd: periodEnd,
          cancelAtPeriodEnd: false,
          cancelledAt: null,
          refundedAt: null,
        },
      },
      { upsert: true, returnDocument: 'after' },
    );

    return {
      entitlement: sanitizeEntitlement(updated),
      checkout,
      idempotentReplay: false,
    };
  }

  async function cancelSandbox(userId, { immediate = true } = {}) {
    paymentAdapter.assertSandboxAvailable();
    const existing = await SubscriptionEntitlement.findOne({ userId });
    if (!existing || existing.status === 'inactive') {
      throw new AppError(404, 'NOT_FOUND', 'No active or cancellable subscription was found.');
    }

    const now = new Date();
    if (immediate) {
      existing.status = 'cancelled';
      existing.tier = 'free';
      existing.cancelledAt = now;
      existing.cancelAtPeriodEnd = false;
    } else {
      existing.cancelAtPeriodEnd = true;
      existing.cancelledAt = now;
    }
    await existing.save();

    return { entitlement: sanitizeEntitlement(existing) };
  }

  async function refundSandbox(userId) {
    paymentAdapter.assertSandboxAvailable();
    const existing = await SubscriptionEntitlement.findOne({ userId });
    if (!existing || existing.status === 'inactive') {
      throw new AppError(404, 'NOT_FOUND', 'No refundable sandbox subscription was found.');
    }
    if (existing.status === 'refunded') {
      return { entitlement: sanitizeEntitlement(existing), idempotentReplay: true };
    }

    existing.status = 'refunded';
    existing.tier = 'free';
    existing.refundedAt = new Date();
    existing.cancelAtPeriodEnd = false;
    await existing.save();

    return { entitlement: sanitizeEntitlement(existing), idempotentReplay: false };
  }

  async function processSignedWebhook({ signatureHeader, timestampHeader, rawBody, body }) {
    paymentAdapter.verifySignedWebhook({
      signatureHeader,
      timestampHeader,
      rawBody,
    });

    const user = await User.findById(body.userId).select('_id');
    if (!user) {
      throw new AppError(404, 'NOT_FOUND', 'Webhook target user does not exist.');
    }

    const existingEvent = await BillingWebhookEvent.findOne({ eventId: body.eventId });
    if (existingEvent) {
      const currentEnt = await SubscriptionEntitlement.findOne({ userId: body.userId });
      return {
        received: true,
        idempotentReplay: true,
        entitlement: sanitizeEntitlement(currentEnt),
      };
    }

    await Promise.all([
      BillingWebhookEvent.createCollection().catch(() => {}),
      SubscriptionEntitlement.createCollection().catch(() => {}),
    ]);

    let result;
    try {
      result = await runInTransaction(async (mongoSession) => {
        const dup = await BillingWebhookEvent.findOne({ eventId: body.eventId }).session(mongoSession);
        if (dup) {
          const currentEnt = await SubscriptionEntitlement.findOne({ userId: body.userId }).session(
            mongoSession,
          );
          return { idempotentReplay: true, entitlement: sanitizeEntitlement(currentEnt) };
        }

        const now = new Date();
        const plan = SANDBOX_PLANS[body.planKey || 'premium_monthly'] || SANDBOX_PLANS.premium_monthly;
        let entitlementDoc = null;

        if (body.eventType === 'checkout.completed') {
          const endDate = new Date(now.getTime() + plan.durationDays * 86400 * 1000);
          entitlementDoc = await SubscriptionEntitlement.findOneAndUpdate(
            { userId: body.userId },
            {
              $set: {
                tier: 'premium',
                status: 'active',
                planKey: plan.key,
                provider: paymentAdapter.getStatus().provider !== 'none'
                  ? paymentAdapter.getStatus().provider
                  : 'sandbox_hmac',
                externalSubscriptionId: body.externalSubscriptionId || `sub_wh_${body.eventId}`,
                lastCheckoutId: body.checkoutSessionId || body.eventId,
                currentPeriodStart: now,
                currentPeriodEnd: endDate,
                cancelAtPeriodEnd: false,
                cancelledAt: null,
                refundedAt: null,
              },
            },
            { upsert: true, returnDocument: 'after', session: mongoSession },
          );
        } else if (body.eventType === 'subscription.cancelled') {
          entitlementDoc = await SubscriptionEntitlement.findOneAndUpdate(
            { userId: body.userId },
            {
              $set: {
                tier: 'free',
                status: 'cancelled',
                cancelledAt: now,
                cancelAtPeriodEnd: false,
              },
            },
            { upsert: true, returnDocument: 'after', session: mongoSession },
          );
        } else if (body.eventType === 'charge.refunded') {
          entitlementDoc = await SubscriptionEntitlement.findOneAndUpdate(
            { userId: body.userId },
            {
              $set: {
                tier: 'free',
                status: 'refunded',
                refundedAt: now,
                cancelAtPeriodEnd: false,
              },
            },
            { upsert: true, returnDocument: 'after', session: mongoSession },
          );
        }

        await BillingWebhookEvent.create(
          [
            {
              eventId: body.eventId,
              provider: paymentAdapter.getStatus().provider || 'sandbox_hmac',
              eventType: body.eventType,
              userId: body.userId,
              payloadSummary: { planKey: body.planKey || null },
            },
          ],
          { session: mongoSession },
        );

        return { idempotentReplay: false, entitlement: sanitizeEntitlement(entitlementDoc) };
      });
    } catch (err) {
      if (err?.code === 11000) {
        const currentEnt = await SubscriptionEntitlement.findOne({ userId: body.userId });
        return {
          received: true,
          idempotentReplay: true,
          entitlement: sanitizeEntitlement(currentEnt),
        };
      }
      throw err;
    }

    return {
      received: true,
      idempotentReplay: result.idempotentReplay,
      entitlement: result.entitlement,
    };
  }

  return {
    getEntitlementSummary,
    checkoutSandbox,
    cancelSandbox,
    refundSandbox,
    processSignedWebhook,
  };
}
