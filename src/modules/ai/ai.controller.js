import { sendSuccess } from '../../shared/utils/response.js';

export function createAiController(aiService) {
  async function getStatus(req, res) {
    const result = await aiService.getAiStatus(req.user.id);
    return sendSuccess(res, { data: result });
  }

  async function updatePreferences(req, res) {
    const result = await aiService.updateAiPreferences(req.user.id, res.locals.validated.body);
    return sendSuccess(res, { data: result });
  }

  async function createReadingPlan(req, res) {
    const result = await aiService.generateReadingPlan(req.user.id, res.locals.validated.body);
    return sendSuccess(res, { data: result });
  }

  async function createDiscussion(req, res) {
    const result = await aiService.generateBookDiscussion(req.user.id, res.locals.validated.body);
    return sendSuccess(res, { data: result });
  }

  async function getPremiumInsights(req, res) {
    const result = await aiService.getPremiumAdvancedInsights(req.user.id);
    return sendSuccess(res, { data: result });
  }

  return {
    getStatus,
    updatePreferences,
    createReadingPlan,
    createDiscussion,
    getPremiumInsights,
  };
}
