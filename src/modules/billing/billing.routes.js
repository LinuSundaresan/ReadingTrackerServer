import { Router } from 'express';
import { validateRequest } from '../../shared/middleware/validate.js';
import { createBillingController } from './billing.controller.js';
import { createBillingService } from './billing.service.js';
import {
  cancelSubscriptionSchema,
  refundSubscriptionSchema,
  sandboxCheckoutSchema,
  signedWebhookSchema,
} from './billing.validation.js';

export function createBillingRoutes({ authMiddleware, paymentAdapter }) {
  const router = Router();
  const billingService = createBillingService({ paymentAdapter });
  const controller = createBillingController(billingService);
  const { requireAuth, requireTrustedOrigin } = authMiddleware;

  router.get('/billing/me', requireAuth, controller.getBillingMe);

  router.post(
    '/billing/sandbox/checkout',
    requireAuth,
    requireTrustedOrigin,
    validateRequest({ body: sandboxCheckoutSchema }),
    controller.checkoutSandbox,
  );
  router.post(
    '/billing/cancel',
    requireAuth,
    requireTrustedOrigin,
    validateRequest({ body: cancelSubscriptionSchema }),
    controller.cancelSandbox,
  );
  router.post(
    '/billing/refund',
    requireAuth,
    requireTrustedOrigin,
    validateRequest({ body: refundSubscriptionSchema }),
    controller.refundSandbox,
  );

  // External payment webhook endpoint: verified strictly via HMAC signature & timestamp (no browser cookie CSRF)
  router.post(
    '/billing/webhooks',
    validateRequest({ body: signedWebhookSchema }),
    controller.handleWebhook,
  );

  return router;
}
