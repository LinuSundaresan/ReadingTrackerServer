import { sendSuccess } from '../../shared/utils/response.js';

export function createAchievementsController({ achievementsService }) {
  async function getMyAchievements(req, res) {
    const result = await achievementsService.getMyAchievements(req.user.id);
    return sendSuccess(res, { data: result });
  }

  async function getXpHistory(req, res) {
    const result = await achievementsService.getXpHistory(
      req.user.id,
      res.locals.validated.query,
    );
    return sendSuccess(res, {
      data: {
        transactions: result.transactions,
        summary: result.summary,
      },
      meta: {
        pagination: result.pagination,
      },
    });
  }

  async function getMyLevel(req, res) {
    const result = await achievementsService.getMyLevel(req.user.id);
    return sendSuccess(res, { data: result });
  }

  return {
    getMyAchievements,
    getXpHistory,
    getMyLevel,
  };
}
