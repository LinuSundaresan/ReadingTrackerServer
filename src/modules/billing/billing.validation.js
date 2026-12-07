import { z } from 'zod';

const objectIdPattern = /^[a-f\d]{24}$/i;
const objectIdSchema = z.string().regex(objectIdPattern, 'Invalid identifier.');

export const sandboxCheckoutSchema = z
  .object({
    planKey: z.enum(['premium_monthly', 'premium_yearly']).default('premium_monthly'),
    idempotencyKey: z.string().trim().min(4).max(128).optional(),
  })
  .strict();

export const cancelSubscriptionSchema = z
  .object({
    immediate: z.boolean().default(true),
  })
  .strict()
  .default({ immediate: true });

export const refundSubscriptionSchema = z
  .object({
    reason: z.string().trim().max(300).optional().nullable(),
  })
  .strict()
  .default({});

export const signedWebhookSchema = z
  .object({
    eventId: z.string().trim().min(4).max(140),
    eventType: z.enum(['checkout.completed', 'subscription.cancelled', 'charge.refunded']),
    userId: objectIdSchema,
    planKey: z.enum(['premium_monthly', 'premium_yearly']).optional(),
    externalSubscriptionId: z.string().trim().max(140).optional().nullable(),
    checkoutSessionId: z.string().trim().max(140).optional().nullable(),
  })
  .strict();
