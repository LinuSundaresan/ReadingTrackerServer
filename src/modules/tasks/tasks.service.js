import { AppError } from '../../shared/utils/errors.js';
import { buildPaginationMeta } from '../../shared/utils/response.js';
import { User } from '../users/user.model.js';
import { syncTasksForUser } from './tasksConsumer.service.js';
import { TaskTemplate, sanitizeTaskTemplate } from './taskTemplate.model.js';
import { UserTask, sanitizeUserTask } from './userTask.model.js';

const PERIOD_SORT_RANK = { daily: 1, weekly: 2, monthly: 3 };

function sortTasksForDashboard(tasks) {
  return [...tasks].sort(
    (a, b) =>
      (PERIOD_SORT_RANK[a.period] || 9) - (PERIOD_SORT_RANK[b.period] || 9) ||
      String(a.templateKey).localeCompare(String(b.templateKey)),
  );
}

function summarizeTodayTasks(tasks) {
  let completed = 0;
  let active = 0;
  let skipped = 0;
  let restDay = 0;
  let optedOut = 0;
  let xpEarnedThisWindow = 0;

  for (const t of tasks) {
    if (t.status === 'completed') {
      completed += 1;
      if (t.rewardClaimed) {
        xpEarnedThisWindow += Number(t.ruleSnapshot?.rewardXp || 0);
      }
    } else if (t.status === 'active') {
      active += 1;
    } else if (t.status === 'skipped') {
      skipped += 1;
    } else if (t.status === 'rest_day') {
      restDay += 1;
    } else if (t.status === 'opted_out') {
      optedOut += 1;
    }
  }

  return {
    total: tasks.length,
    completed,
    active,
    skipped,
    restDay,
    optedOut,
    xpEarnedThisWindow,
  };
}

export function createTasksService() {
  async function getTodayTasks(userId, query = {}, options = {}) {
    const syncResult = await syncTasksForUser(userId, {
      timezoneOverride: query.timezone || null,
      asOfDate: options.asOfDate || null,
      assignCurrentWindow: true,
    });

    const [windowTasks, templates] = await Promise.all([
      UserTask.find({
        userId,
        windowStartDate: { $lte: syncResult.todayLocal },
        windowEndDate: { $gte: syncResult.todayLocal },
      }),
      TaskTemplate.find({ active: true }).sort({ period: 1, createdAt: 1 }),
    ]);

    const sanitizedTasks = sortTasksForDashboard(windowTasks.map((t) => sanitizeUserTask(t)));

    return {
      todayLocal: syncResult.todayLocal,
      timezone: syncResult.timezone,
      isRestDayToday: syncResult.isRestDayToday,
      preferences: syncResult.taskSettings,
      templates: templates.map((tpl) => sanitizeTaskTemplate(tpl)),
      tasks: sanitizedTasks,
      summary: summarizeTodayTasks(sanitizedTasks),
    };
  }

  async function getTaskHistory(userId, query = {}, options = {}) {
    await syncTasksForUser(userId, {
      asOfDate: options.asOfDate || null,
      assignCurrentWindow: false,
    });

    const filter = { userId };
    if (query.period) filter.period = query.period;
    if (query.status) filter.status = query.status;

    const page = query.page || 1;
    const limit = query.limit || 24;
    const skip = (page - 1) * limit;

    const [total, rawTasks, allCompleted] = await Promise.all([
      UserTask.countDocuments(filter),
      UserTask.find(filter)
        .sort({ windowStartDate: -1, createdAt: -1 })
        .skip(skip)
        .limit(limit),
      UserTask.find({ userId, status: 'completed' }).select('ruleSnapshot rewardClaimed'),
    ]);

    let totalXpEarned = 0;
    for (const c of allCompleted) {
      if (c.rewardClaimed) {
        totalXpEarned += Number(c.ruleSnapshot?.rewardXp || 0);
      }
    }

    return {
      tasks: rawTasks.map((t) => sanitizeUserTask(t)),
      summary: {
        totalCompleted: allCompleted.length,
        totalXpEarned,
      },
      pagination: buildPaginationMeta({ page, limit, total }),
    };
  }

  async function updateTaskPreferences(userId, taskIdOrGlobal, payload = {}) {
    const user = await User.findById(userId);
    if (!user) {
      throw new AppError(404, 'NOT_FOUND', 'User account was not found.');
    }
    if (!user.taskSettings) {
      user.taskSettings = {
        enabled: true,
        difficulty: 'standard',
        restDays: [],
        optedOutTemplateKeys: [],
      };
    }

    let updatedTask = null;

    if (taskIdOrGlobal !== 'global' && taskIdOrGlobal !== 'me') {
      const task = await UserTask.findById(taskIdOrGlobal);
      if (!task) {
        throw new AppError(404, 'NOT_FOUND', 'User task was not found.');
      }
      if (String(task.userId) !== String(userId)) {
        throw new AppError(403, 'FORBIDDEN', 'You do not have access to this task.');
      }

      if (payload.action === 'skip') {
        if (task.status === 'completed') {
          throw new AppError(
            400,
            'VALIDATION_ERROR',
            'Completed tasks cannot be skipped retroactively.',
          );
        }
        task.status = 'skipped';
        task.skippedAt = new Date();
        task.skipReason = payload.skipReason ?? null;
      } else if (payload.action === 'unskip') {
        if (task.status === 'skipped') {
          task.status = 'active';
          task.skippedAt = null;
          task.skipReason = null;
        }
      } else if (payload.action === 'opt_out') {
        const opted = new Set(user.taskSettings.optedOutTemplateKeys || []);
        opted.add(task.templateKey);
        user.taskSettings.optedOutTemplateKeys = Array.from(opted);
        if (task.status === 'active' || task.status === 'rest_day') {
          task.status = 'opted_out';
        }
      } else if (payload.action === 'opt_in') {
        user.taskSettings.optedOutTemplateKeys = (
          user.taskSettings.optedOutTemplateKeys || []
        ).filter((key) => key !== task.templateKey);
        if (task.status === 'opted_out') {
          task.status = 'active';
        }
      } else if (payload.action === 'mark_rest_day') {
        if (task.status === 'completed') {
          throw new AppError(
            400,
            'VALIDATION_ERROR',
            'Completed tasks cannot be converted into rest days retroactively.',
          );
        }
        task.status = 'rest_day';
        task.isRestDay = true;
      }

      await task.save();
      updatedTask = sanitizeUserTask(task);
    }

    if (payload.enabled !== undefined) {
      user.taskSettings.enabled = payload.enabled;
    }
    if (payload.difficulty !== undefined) {
      user.taskSettings.difficulty = payload.difficulty;
    }
    if (payload.restDays !== undefined) {
      user.taskSettings.restDays = Array.from(new Set(payload.restDays)).sort((a, b) => a - b);
    }
    if (payload.optedOutTemplateKeys !== undefined) {
      user.taskSettings.optedOutTemplateKeys = Array.from(
        new Set(payload.optedOutTemplateKeys),
      );
    }

    await user.save();

    if (payload.enabled === false) {
      await UserTask.updateMany(
        { userId, status: { $in: ['active', 'rest_day'] } },
        { $set: { status: 'opted_out' } },
      );
    } else if (payload.enabled === true && user.taskSettings.enabled) {
      await syncTasksForUser(userId, { assignCurrentWindow: true });
    }

    const refreshed = await getTodayTasks(userId);
    return {
      updatedTask,
      ...refreshed,
    };
  }

  return {
    getTodayTasks,
    getTaskHistory,
    updateTaskPreferences,
  };
}
