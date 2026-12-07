import { sendSuccess } from '../../shared/utils/response.js';

export function createStatsController({ statsService }) {
  async function getOverview(req, res) {
    const result = await statsService.getOverview(req.user.id, res.locals.validated.query);
    return sendSuccess(res, { data: result });
  }

  async function getDaily(req, res) {
    const result = await statsService.getDaily(req.user.id, res.locals.validated.query);
    return sendSuccess(res, { data: result });
  }

  async function getHeatmap(req, res) {
    const result = await statsService.getHeatmap(req.user.id, res.locals.validated.query);
    return sendSuccess(res, { data: result });
  }

  async function getBreakdown(req, res) {
    const result = await statsService.getBreakdown(req.user.id, res.locals.validated.query);
    return sendSuccess(res, { data: result });
  }

  async function getReports(req, res) {
    const result = await statsService.getReports(req.user.id, res.locals.validated.query);
    return sendSuccess(res, { data: result });
  }

  async function getWrapped(req, res) {
    const result = await statsService.getWrapped(req.user.id, res.locals.validated.query);
    return sendSuccess(res, { data: result });
  }

  async function exportCsv(req, res) {
    const { filename, csvText } = await statsService.exportCsv(
      req.user.id,
      res.locals.validated.query,
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.status(200).send(csvText);
  }

  return {
    getOverview,
    getDaily,
    getHeatmap,
    getBreakdown,
    getReports,
    getWrapped,
    exportCsv,
  };
}
