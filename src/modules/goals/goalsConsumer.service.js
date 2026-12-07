import { ReadingCycle } from '../reading/readingCycle.model.js';
import { ReadingOutboxEvent } from '../reading/readingOutbox.model.js';
import { ReadingSession } from '../reading/readingSession.model.js';
import { ProcessedOutboxEvent } from '../stats/processedOutboxEvent.model.js';
import { DailyReadingStat } from '../stats/readingStat.model.js';
import { consumePendingOutboxEvents } from '../stats/statsConsumer.service.js';
import { ReadingGoal } from './goal.model.js';
import { GoalPeriodSnapshot, sanitizeGoalPeriodSnapshot } from './goalPeriodSnapshot.model.js';
import {
  computeGoalPercent,
  extractGoalMetricValue,
  getGoalPeriodWindow,
  getPreviousPeriodAnchor,
  getTodayForGoal,
} from './goalPeriodUtils.js';
import { computeNonPunitiveRevision } from './plannerCalculator.js';
import { ReadingPlan } from './readingPlan.model.js';

export const GOALS_OUTBOX_CONSUMER = 'reading_goals';

async function getDailyRowsInWindow(userId, startDate, endDate) {
  return DailyReadingStat.find({
    userId,
    date: { $gte: startDate, $lte: endDate },
  }).sort({ date: 1 });
}

/**
 * Evaluate and persist GoalPeriodSnapshot for both the active window and immediately
 * preceding concluded period (freezing historical target values once concluded).
 */
export async function evaluateGoalWindowSnapshots(goal, { asOfDate = null } = {}) {
  const todayLocal = asOfDate || getTodayForGoal(goal.timezone || 'UTC');
  const currentWindow = getGoalPeriodWindow(goal.period, todayLocal, {
    customStartDate: goal.customStartDate,
    customEndDate: goal.customEndDate,
  });

  // Finalize prior concluded period if not already frozen so target edits never rewrite history
  const prevAnchor = getPreviousPeriodAnchor(goal.period, currentWindow.startDate);
  if (prevAnchor) {
    const prevWindow = getGoalPeriodWindow(goal.period, prevAnchor);
    const existingPrev = await GoalPeriodSnapshot.findOne({
      goalId: goal._id,
      windowStartDate: prevWindow.startDate,
    });

    if (existingPrev && !existingPrev.finalizedAt) {
      const prevRows = await getDailyRowsInWindow(
        goal.userId,
        prevWindow.startDate,
        prevWindow.endDate,
      );
      const prevAchieved = extractGoalMetricValue(prevRows, goal.metric);
      existingPrev.achievedValue = prevAchieved;
      existingPrev.percentComplete = computeGoalPercent(
        prevAchieved,
        existingPrev.targetAtWindow,
      );
      existingPrev.isCompleted = prevAchieved >= existingPrev.targetAtWindow;
      existingPrev.finalizedAt = new Date();
      await existingPrev.save();
    }
  }

  const currentRows = await getDailyRowsInWindow(
    goal.userId,
    currentWindow.startDate,
    currentWindow.endDate,
  );
  const achievedValue = extractGoalMetricValue(currentRows, goal.metric);

  let currentSnapshot = await GoalPeriodSnapshot.findOne({
    goalId: goal._id,
    windowStartDate: currentWindow.startDate,
  });

  if (!currentSnapshot) {
    currentSnapshot = await GoalPeriodSnapshot.create({
      goalId: goal._id,
      userId: goal.userId,
      metric: goal.metric,
      period: goal.period,
      windowStartDate: currentWindow.startDate,
      windowEndDate: currentWindow.endDate,
      targetAtWindow: goal.target,
      achievedValue,
      percentComplete: computeGoalPercent(achievedValue, goal.target),
      isCompleted: achievedValue >= goal.target,
      wasPaused: goal.status === 'paused',
      finalizedAt: null,
    });
  } else if (!currentSnapshot.finalizedAt) {
    // Only update active open window metrics when goal is not paused (paused freezes target/state cleanly)
    if (goal.status !== 'paused') {
      currentSnapshot.targetAtWindow = goal.target;
      currentSnapshot.achievedValue = achievedValue;
      currentSnapshot.percentComplete = computeGoalPercent(achievedValue, goal.target);
      currentSnapshot.isCompleted = achievedValue >= goal.target;
      currentSnapshot.wasPaused = false;
    } else {
      currentSnapshot.wasPaused = true;
    }
    await currentSnapshot.save();
  }

  const recentSnapshots = await GoalPeriodSnapshot.find({ goalId: goal._id })
    .sort({ windowStartDate: -1 })
    .limit(12);

  return {
    currentPeriod: sanitizeGoalPeriodSnapshot(currentSnapshot),
    recentPeriods: recentSnapshots.map((s) => sanitizeGoalPeriodSnapshot(s)),
  };
}

/**
 * Consume pending ReadingOutboxEvent records idempotently for Step 13 Goals & Plans.
 */
export async function syncGoalsAndPlansFromOutbox(userId, { asOfDate = null } = {}) {
  // Ensure canonical DailyReadingStat is up-to-date first
  await consumePendingOutboxEvents({ userId });

  const processed = await ProcessedOutboxEvent.find({
    consumerName: GOALS_OUTBOX_CONSUMER,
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
        consumerName: GOALS_OUTBOX_CONSUMER,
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

  // Re-evaluate all active/paused goals and check active plans when outbox events arrived
  const goals = await ReadingGoal.find({
    userId,
    status: { $in: ['active', 'paused', 'completed'] },
  });
  for (const goal of goals) {
    await evaluateGoalWindowSnapshots(goal, { asOfDate });
  }

  if (newlyClaimed > 0) {
    const activePlans = await ReadingPlan.find({ userId, status: 'active' });
    for (const plan of activePlans) {
      const todayLocal = asOfDate || getTodayForGoal(plan.timezone || 'UTC');
      const [cycle, sessions] = await Promise.all([
        plan.readingCycleId
          ? ReadingCycle.findById(plan.readingCycleId)
          : ReadingCycle.findOne({ userId, userBookId: plan.userBookId, isActive: true }),
        ReadingSession.find({
          userId,
          userBookId: plan.userBookId,
          status: 'completed',
          isDeleted: false,
        }),
      ]);

      const readDates = new Set();
      for (const s of sessions) {
        if (s.progressAttributedDate) readDates.add(s.progressAttributedDate);
        for (const b of s.dailyBuckets || []) {
          if (b.seconds > 0 && b.date) readDates.add(b.date);
        }
      }

      const currentPos = cycle?.unit === 'page' ? Number(cycle.currentPosition || 0) : 0;
      const currentTotal =
        cycle?.unit === 'page' && typeof cycle.total === 'number'
          ? cycle.total
          : plan.totalTargetPages;

      if (plan.mode === 'pages' && currentTotal !== null && currentPos >= currentTotal) {
        plan.pendingRevision = computeNonPunitiveRevision({
          plan,
          currentPositionPages: currentPos,
          currentTotalPages: currentTotal,
          readActivityDates: readDates,
          asOfDate: todayLocal,
        });
        await plan.save();
      }
    }
  }

  return { newlyClaimed };
}
