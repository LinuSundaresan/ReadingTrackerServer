import { sendSuccess } from '../../shared/utils/response.js';

export function createReadingController({ readingService, readingSessionService }) {
  async function listCycles(req, res) {
    const result = await readingService.listCycles(req.user.id, res.locals.validated.query);
    return sendSuccess(res, {
      data: { cycles: result.cycles },
      meta: { pagination: result.pagination },
    });
  }

  async function startCycle(req, res) {
    const result = await readingService.startCycle(req.user.id, res.locals.validated.body);
    return sendSuccess(res, { statusCode: 201, data: result });
  }

  async function updateProgress(req, res) {
    const { id } = res.locals.validated.params;
    const result = await readingService.updateProgress(
      req.user.id,
      id,
      res.locals.validated.body,
    );
    return sendSuccess(res, { data: result });
  }

  async function finishCycle(req, res) {
    const { id } = res.locals.validated.params;
    const result = await readingService.finishCycle(
      req.user.id,
      id,
      res.locals.validated.body,
    );
    return sendSuccess(res, { data: result });
  }

  async function abandonCycle(req, res) {
    const { id } = res.locals.validated.params;
    const result = await readingService.abandonCycle(
      req.user.id,
      id,
      res.locals.validated.body,
    );
    return sendSuccess(res, { data: result });
  }

  async function getActiveSession(req, res) {
    const result = await readingSessionService.getActiveSession(req.user.id);
    return sendSuccess(res, { data: result });
  }

  async function listSessions(req, res) {
    const result = await readingSessionService.listSessions(
      req.user.id,
      res.locals.validated.query,
    );
    return sendSuccess(res, {
      data: { sessions: result.sessions },
      meta: { pagination: result.pagination },
    });
  }

  async function startSession(req, res) {
    const result = await readingSessionService.startSession(
      req.user.id,
      res.locals.validated.body,
    );
    return sendSuccess(res, { statusCode: 201, data: result });
  }

  async function pauseSession(req, res) {
    const { id } = res.locals.validated.params;
    const result = await readingSessionService.pauseSession(
      req.user.id,
      id,
      res.locals.validated.body,
    );
    return sendSuccess(res, { data: result });
  }

  async function resumeSession(req, res) {
    const { id } = res.locals.validated.params;
    const result = await readingSessionService.resumeSession(
      req.user.id,
      id,
      res.locals.validated.body,
    );
    return sendSuccess(res, { data: result });
  }

  async function cancelSession(req, res) {
    const { id } = res.locals.validated.params;
    const result = await readingSessionService.cancelSession(
      req.user.id,
      id,
      res.locals.validated.body,
    );
    return sendSuccess(res, { data: result });
  }

  async function finishSession(req, res) {
    const { id } = res.locals.validated.params;
    const result = await readingSessionService.finishSession(
      req.user.id,
      id,
      res.locals.validated.body,
    );
    return sendSuccess(res, { data: result });
  }

  async function syncOfflineSession(req, res) {
    const result = await readingSessionService.syncOfflineSession(
      req.user.id,
      res.locals.validated.body,
    );
    return sendSuccess(res, {
      statusCode: result.idempotentReplay ? 200 : 201,
      data: result,
    });
  }

  async function createManualSession(req, res) {
    const result = await readingSessionService.createManualSession(
      req.user.id,
      res.locals.validated.body,
    );
    return sendSuccess(res, { statusCode: 201, data: result });
  }

  async function updateSession(req, res) {
    const { id } = res.locals.validated.params;
    const result = await readingSessionService.updateSession(
      req.user.id,
      id,
      res.locals.validated.body,
    );
    return sendSuccess(res, { data: result });
  }

  async function deleteSession(req, res) {
    const { id } = res.locals.validated.params;
    const result = await readingSessionService.deleteSession(
      req.user.id,
      id,
      res.locals.validated.body,
    );
    return sendSuccess(res, { data: result });
  }

  return {
    listCycles,
    startCycle,
    updateProgress,
    finishCycle,
    abandonCycle,
    getActiveSession,
    listSessions,
    startSession,
    pauseSession,
    resumeSession,
    cancelSession,
    finishSession,
    syncOfflineSession,
    createManualSession,
    updateSession,
    deleteSession,
  };
}
