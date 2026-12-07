import { sendSuccess } from '../../shared/utils/response.js';

export function createTasksController({ tasksService }) {
  async function getToday(req, res) {
    const result = await tasksService.getTodayTasks(req.user.id, res.locals.validated.query);
    return sendSuccess(res, { data: result });
  }

  async function getHistory(req, res) {
    const result = await tasksService.getTaskHistory(req.user.id, res.locals.validated.query);
    return sendSuccess(res, {
      data: {
        tasks: result.tasks,
        summary: result.summary,
      },
      meta: {
        pagination: result.pagination,
      },
    });
  }

  async function updatePreferences(req, res) {
    const { id } = res.locals.validated.params;
    const result = await tasksService.updateTaskPreferences(
      req.user.id,
      id,
      res.locals.validated.body,
    );
    return sendSuccess(res, { data: result });
  }

  return {
    getToday,
    getHistory,
    updatePreferences,
  };
}
