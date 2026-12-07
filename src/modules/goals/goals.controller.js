import { sendSuccess } from '../../shared/utils/response.js';

export function createGoalsController({ goalsService }) {
  async function listGoals(req, res) {
    const result = await goalsService.listGoals(req.user.id, res.locals.validated.query);
    return sendSuccess(res, { data: result });
  }

  async function createGoal(req, res) {
    const result = await goalsService.createGoal(req.user.id, res.locals.validated.body);
    return sendSuccess(res, { statusCode: 201, data: result });
  }

  async function updateGoal(req, res) {
    const { id } = res.locals.validated.params;
    const result = await goalsService.updateGoal(
      req.user.id,
      id,
      res.locals.validated.body,
    );
    return sendSuccess(res, { data: result });
  }

  async function archiveGoal(req, res) {
    const { id } = res.locals.validated.params;
    const result = await goalsService.archiveGoal(req.user.id, id);
    return sendSuccess(res, { data: result });
  }

  async function getGoalsProgress(req, res) {
    const result = await goalsService.getGoalsProgress(
      req.user.id,
      res.locals.validated.query,
    );
    return sendSuccess(res, { data: result });
  }

  async function listPlans(req, res) {
    const result = await goalsService.listReadingPlans(req.user.id);
    return sendSuccess(res, { data: result });
  }

  async function previewPlan(req, res) {
    const result = await goalsService.previewReadingPlan(
      req.user.id,
      res.locals.validated.body,
    );
    return sendSuccess(res, { data: result });
  }

  async function createPlan(req, res) {
    const result = await goalsService.createReadingPlan(
      req.user.id,
      res.locals.validated.body,
    );
    return sendSuccess(res, { statusCode: 201, data: result });
  }

  async function updatePlan(req, res) {
    const { id } = res.locals.validated.params;
    const result = await goalsService.updateReadingPlan(
      req.user.id,
      id,
      res.locals.validated.body,
    );
    return sendSuccess(res, { data: result });
  }

  return {
    listGoals,
    createGoal,
    updateGoal,
    archiveGoal,
    getGoalsProgress,
    listPlans,
    previewPlan,
    createPlan,
    updatePlan,
  };
}
