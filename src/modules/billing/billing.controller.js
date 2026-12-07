import { sendSuccess } from '../../shared/utils/response.js';

export function createBillingController(billingService) {
  async function getBillingMe(req, res) {
    const result = await billingService.getEntitlementSummary(req.user.id);
    return sendSuccess(res, { data: result });
  }

  async function checkoutSandbox(req, res) {
    const result = await billingService.checkoutSandbox(req.user.id, res.locals.validated.body);
    return sendSuccess(res, {
      statusCode: result.idempotentReplay ? 200 : 201,
      data: result,
    });
  }

  async function cancelSandbox(req, res) {
    const result = await billingService.cancelSandbox(req.user.id, res.locals.validated.body);
    return sendSuccess(res, { data: result });
  }

  async function refundSandbox(req, res) {
    const result = await billingService.refundSandbox(req.user.id, res.locals.validated.body);
    return sendSuccess(res, { data: result });
  }

  async function handleWebhook(req, res) {
    const signatureHeader = req.get('x-readora-signature');
    const timestampHeader = req.get('x-readora-timestamp');
    const rawBody = req.rawBody || JSON.stringify(res.locals.validated.body);

    const result = await billingService.processSignedWebhook({
      signatureHeader,
      timestampHeader,
      rawBody,
      body: res.locals.validated.body,
    });
    return sendSuccess(res, { data: result });
  }

  return {
    getBillingMe,
    checkoutSandbox,
    cancelSandbox,
    refundSandbox,
    handleWebhook,
  };
}
