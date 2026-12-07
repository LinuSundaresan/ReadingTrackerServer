import { Book } from '../catalogue/book.model.js';
import { getGoalPeriodWindow, getIsoWeekday, getTodayForGoal } from '../goals/goalPeriodUtils.js';
import { Note } from '../journal/note.model.js';
import { ReadingCycle } from '../reading/readingCycle.model.js';
import { ReadingOutboxEvent } from '../reading/readingOutbox.model.js';
import { ReadingSession } from '../reading/readingSession.model.js';
import { ProcessedOutboxEvent } from '../stats/processedOutboxEvent.model.js';
import { DailyReadingStat } from '../stats/readingStat.model.js';
import { consumePendingOutboxEvents } from '../stats/statsConsumer.service.js';
import { User } from '../users/user.model.js';
import { evaluateCriterionProgress } from './taskEvaluator.js';
import { DEFAULT_TASK_TEMPLATES, TaskTemplate } from './taskTemplate.model.js';
import { UserTask } from './userTask.model.js';

export const TASKS_OUTBOX_CONSUMER = 'task_engine';

export async function ensureDefaultTaskTemplates() {
  const ops = DEFAULT_TASK_TEMPLATES.map((tpl) => ({
    updateOne: {
      filter: { key: tpl.key },
      update: { $setOnInsert: tpl },
      upsert: true,
    },
  }));
  if (ops.length > 0) {
    await TaskTemplate.bulkWrite(ops, { ordered: false });
  }
  return TaskTemplate.find({ active: true }).sort({ period: 1, createdAt: 1 });
}

function computePercent(progressValue, targetValue) {
  if (!targetValue || targetValue <= 0) return 0;
  return Math.min(100, Math.round((Number(progressValue || 0) / Number(targetValue)) * 100));
}

/**
 * Claim pending ReadingOutboxEvent records for `task_engine` idempotently,
 * expire concluded open tasks, assign missing current-window tasks honoring
 * timezone, difficulty, rest days, and opt-outs, and evaluate canonical progress.
 */
export async function syncTasksForUser(
  userId,
  { timezoneOverride = null, asOfDate = null, assignCurrentWindow = true } = {},
) {
  await ensureDefaultTaskTemplates();
  await consumePendingOutboxEvents({ userId });

  const processed = await ProcessedOutboxEvent.find({
    consumerName: TASKS_OUTBOX_CONSUMER,
    userId,
  }).select('outboxEventId');
  const seenIds = new Set(processed.map((p) => String(p.outboxEventId)));

  const pendingEvents = await ReadingOutboxEvent.find({
    userId,
    _id: { $nin: Array.from(seenIds) },
  }).sort({ createdAt: 1 });

  let newlyClaimed = 0;
  for (const evt of pendingEvents) {
    try {
      await ProcessedOutboxEvent.create({
        consumerName: TASKS_OUTBOX_CONSUMER,
        outboxEventId: evt._id,
        userId: evt.userId,
        eventType: evt.eventType,
        idempotencyKey: evt.idempotencyKey || null,
        processedAt: new Date(),
      });
      newlyClaimed += 1;
    } catch (err) {
      if (err?.code === 11000) continue;
      throw err;
    }
  }

  const user = await User.findById(userId).select('preferences.timezone taskSettings');
  const timezone = timezoneOverride || user?.preferences?.timezone || 'UTC';
  const taskSettings = {
    enabled: Boolean(user?.taskSettings?.enabled ?? true),
    difficulty: user?.taskSettings?.difficulty || 'standard',
    restDays: Array.isArray(user?.taskSettings?.restDays) ? user.taskSettings.restDays : [],
    optedOutTemplateKeys: Array.isArray(user?.taskSettings?.optedOutTemplateKeys)
      ? user.taskSettings.optedOutTemplateKeys
      : [],
  };

  const todayLocal = asOfDate || getTodayForGoal(timezone);
  const weekdayToday = getIsoWeekday(todayLocal);
  const isRestDayToday = taskSettings.restDays.includes(weekdayToday);

  // Close concluded prior-period tasks that remained active/rest_day without modifying completed/skipped rules
  await UserTask.updateMany(
    {
      userId,
      windowEndDate: { $lt: todayLocal },
      status: { $in: ['active', 'rest_day'] },
    },
    { $set: { status: 'expired' } },
  );

  const activeTemplates = await TaskTemplate.find({ active: true }).sort({ period: 1, createdAt: 1 });
  const optedOutSet = new Set(taskSettings.optedOutTemplateKeys);

  // Assign current-window tasks idempotently if task engine is enabled
  if (assignCurrentWindow && taskSettings.enabled) {
    for (const tpl of activeTemplates) {
      if (optedOutSet.has(tpl.key)) continue;

      const win = getGoalPeriodWindow(tpl.period, todayLocal);
      const difficulty = taskSettings.difficulty;
      const target = tpl.difficultyTargets?.[difficulty] ?? tpl.difficultyTargets?.standard ?? 1;
      const isDailyRest = tpl.period === 'daily' && isRestDayToday;

      try {
        await UserTask.updateOne(
          {
            userId,
            templateKey: tpl.key,
            windowStartDate: win.startDate,
            period: tpl.period,
          },
          {
            $setOnInsert: {
              userId,
              templateId: tpl._id,
              templateKey: tpl.key,
              templateVersion: tpl.version,
              difficulty,
              period: tpl.period,
              windowStartDate: win.startDate,
              windowEndDate: win.endDate,
              timezone,
              ruleSnapshot: {
                title: tpl.title,
                description: tpl.description,
                criterionType: tpl.criterionType,
                period: tpl.period,
                target,
                difficulty,
                rewardXp: tpl.rewardXp,
                templateVersion: tpl.version,
              },
              progressValue: 0,
              targetValue: target,
              percentComplete: 0,
              status: isDailyRest ? 'rest_day' : 'active',
              isRestDay: isDailyRest,
              rewardClaimed: false,
              rewardEventKey: null,
            },
          },
          { upsert: true },
        );
      } catch (err) {
        if (err?.code !== 11000) throw err;
      }
    }
  }

  // Evaluate all open current-window tasks against canonical sources
  const currentWindowTasks = await UserTask.find({
    userId,
    windowStartDate: { $lte: todayLocal },
    windowEndDate: { $gte: todayLocal },
  }).sort({ period: 1, createdAt: 1 });

  if (currentWindowTasks.length > 0) {
    const [dailyStats, completedCycles, completedSessions, notes] = await Promise.all([
      DailyReadingStat.find({ userId }).sort({ date: 1 }),
      ReadingCycle.find({ userId, status: 'completed' }),
      ReadingSession.find({ userId, status: 'completed', isDeleted: false }),
      Note.find({ userId }).select('createdAt'),
    ]);

    const bookIds = Array.from(
      new Set([
        ...completedCycles.map((c) => String(c.bookId)),
        ...completedSessions.map((s) => String(s.bookId)),
      ]),
    );
    const books = bookIds.length
      ? await Book.find({ _id: { $in: bookIds } }).select('genres')
      : [];
    const bookGenresMap = new Map(books.map((b) => [String(b._id), b.genres || []]));

    for (const task of currentWindowTasks) {
      // Preserve explicit user skip, rest_day, and opt-out states without forcing completion
      if (['skipped', 'rest_day', 'opted_out', 'expired'].includes(task.status)) {
        continue;
      }

      const criterionType = task.ruleSnapshot?.criterionType;
      const targetValue = task.ruleSnapshot?.target ?? task.targetValue;
      const newProgress = evaluateCriterionProgress(criterionType, {
        windowStartDate: task.windowStartDate,
        windowEndDate: task.windowEndDate,
        timezone: task.timezone || timezone,
        dailyStats,
        completedCycles,
        completedSessions,
        bookGenresMap,
        notes,
      });

      const prevProgress = task.progressValue;
      const prevStatus = task.status;
      const newPercent = computePercent(newProgress, targetValue);
      const meetsTarget = newProgress >= targetValue;

      if (meetsTarget) {
        task.progressValue = newProgress;
        task.percentComplete = 100;
        task.status = 'completed';
        if (!task.completedAt) {
          task.completedAt = new Date();
        }
        // Idempotent single reward claim key (never awards twice even across retries or retroactive re-completion)
        if (!task.rewardEventKey) {
          task.rewardEventKey = `task:${String(userId)}:${task.templateKey}:${task.windowStartDate}:${task.period}`;
          task.rewardClaimed = true;
        }
      } else {
        task.progressValue = newProgress;
        task.percentComplete = newPercent;
        if (prevStatus === 'completed') {
          // Retroactive edit/deletion dropped canonical metric below target during open window
          task.status = 'active';
          task.completedAt = null;
        }
      }

      if (prevProgress !== newProgress || prevStatus !== task.status) {
        task.evaluationHistory.push({
          previousProgress: prevProgress,
          newProgress,
          previousStatus: prevStatus,
          newStatus: task.status,
          note:
            prevStatus === 'completed' && task.status === 'active'
              ? 'Retroactive reading/session edit lowered progress below task target.'
              : 'Evaluated from canonical domain activity.',
        });
      }

      await task.save();
    }
  }

  return {
    todayLocal,
    timezone,
    isRestDayToday,
    taskSettings,
    newlyClaimedOutboxCount: newlyClaimed,
  };
}
