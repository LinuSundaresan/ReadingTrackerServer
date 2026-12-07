import { AppError } from '../../shared/utils/errors.js';
import { Book } from '../catalogue/book.model.js';
import { BookEdition } from '../catalogue/bookEdition.model.js';
import { NotificationOutboxJob } from '../notifications/notificationOutbox.model.js';
import { ReadingCycle } from '../reading/readingCycle.model.js';
import { ReadingSession } from '../reading/readingSession.model.js';
import { UserBook } from '../shelves/userBook.model.js';
import { User } from '../users/user.model.js';
import { ReadingGoal, sanitizeReadingGoal } from './goal.model.js';
import { GoalPeriodSnapshot, sanitizeGoalPeriodSnapshot } from './goalPeriodSnapshot.model.js';
import { getTodayForGoal } from './goalPeriodUtils.js';
import { evaluateGoalWindowSnapshots, syncGoalsAndPlansFromOutbox } from './goalsConsumer.service.js';
import {
  buildPlanSchedule,
  computeNonPunitiveRevision,
  enumerateSelectedReadingDates,
} from './plannerCalculator.js';
import { ReadingPlan, sanitizeReadingPlan } from './readingPlan.model.js';

export function createGoalsService() {
  async function getUserContext(userId) {
    const user = await User.findById(userId).select(
      'preferences.timezone preferences.dailyMinutesGoal preferences.yearlyBooksGoal statsSettings reminderSettings',
    );
    if (!user) {
      throw new AppError(404, 'NOT_FOUND', 'User account was not found.');
    }
    return user;
  }

  /**
   * Idempotently create onboarding default goals (Daily Reading Minutes & Yearly Book Goal)
   * unless already seeded previously.
   */
  async function ensureOnboardingDefaultGoals(userId) {
    const user = await getUserContext(userId);
    const tz = user.preferences?.timezone || 'UTC';
    const dailyTarget = Math.max(1, Number(user.preferences?.dailyMinutesGoal ?? 20));
    const yearlyTarget = Math.max(1, Number(user.preferences?.yearlyBooksGoal ?? 12));
    const today = getTodayForGoal(tz);

    const defaults = [
      {
        onboardingDefaultKey: 'daily_minutes',
        title: 'Daily Reading Time',
        metric: 'minutes',
        period: 'daily',
        target: dailyTarget,
      },
      {
        onboardingDefaultKey: 'yearly_books',
        title: `Yearly Book Goal (${today.slice(0, 4)})`,
        metric: 'books',
        period: 'yearly',
        target: yearlyTarget,
      },
    ];

    for (const def of defaults) {
      const existing = await ReadingGoal.findOne({
        userId,
        onboardingDefaultKey: def.onboardingDefaultKey,
      });

      if (!existing) {
        try {
          await ReadingGoal.create({
            userId,
            title: def.title,
            metric: def.metric,
            period: def.period,
            target: def.target,
            scheduleDays: [0, 1, 2, 3, 4, 5, 6],
            timezone: tz,
            status: 'active',
            isOnboardingDefault: true,
            onboardingDefaultKey: def.onboardingDefaultKey,
            history: [
              {
                action: 'created',
                newTarget: def.target,
                newStatus: 'active',
                effectiveDate: today,
                note: 'Created from onboarding preferences',
              },
            ],
          });
        } catch (err) {
          if (err?.code !== 11000) throw err;
        }
      } else if (
        existing.status === 'active' &&
        existing.history.length === 1 &&
        existing.target !== def.target
      ) {
        const prevTarget = existing.target;
        existing.target = def.target;
        existing.timezone = tz;
        existing.history.push({
          action: 'edited',
          previousTarget: prevTarget,
          newTarget: def.target,
          previousStatus: existing.status,
          newStatus: existing.status,
          effectiveDate: today,
          note: 'Synced from updated onboarding preferences',
        });
        await existing.save();
      }
    }
  }

  async function listGoals(userId, query = {}) {
    await ensureOnboardingDefaultGoals(userId);
    await syncGoalsAndPlansFromOutbox(userId, { asOfDate: query.asOfDate });

    const goals = await ReadingGoal.find({
      userId,
      status: { $ne: 'archived' },
    }).sort({ createdAt: 1 });

    const evaluated = [];
    for (const goal of goals) {
      const evalInfo = await evaluateGoalWindowSnapshots(goal, { asOfDate: query.asOfDate });
      evaluated.push({
        ...sanitizeReadingGoal(goal),
        ...evalInfo,
      });
    }

    return { goals: evaluated };
  }

  async function createGoal(userId, payload) {
    const user = await getUserContext(userId);
    const timezone = payload.timezone || user.preferences?.timezone || 'UTC';
    const today = getTodayForGoal(timezone);

    const goal = await ReadingGoal.create({
      userId,
      title: payload.title,
      metric: payload.metric,
      period: payload.period,
      target: payload.target,
      scheduleDays: Array.from(new Set(payload.scheduleDays)).sort((a, b) => a - b),
      timezone,
      customStartDate: payload.period === 'custom' ? payload.customStartDate : null,
      customEndDate: payload.period === 'custom' ? payload.customEndDate : null,
      status: 'active',
      history: [
        {
          action: 'created',
          newTarget: payload.target,
          newStatus: 'active',
          effectiveDate: today,
          note: 'Custom goal created',
        },
      ],
    });

    const evalInfo = await evaluateGoalWindowSnapshots(goal);
    return {
      goal: {
        ...sanitizeReadingGoal(goal),
        ...evalInfo,
      },
    };
  }

  async function assertOwnedGoal(userId, goalId) {
    const goal = await ReadingGoal.findById(goalId);
    if (!goal || goal.status === 'archived') {
      throw new AppError(404, 'NOT_FOUND', 'Reading goal was not found.');
    }
    if (String(goal.userId) !== String(userId)) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have access to this reading goal.');
    }
    return goal;
  }

  async function updateGoal(userId, goalId, updates) {
    const goal = await assertOwnedGoal(userId, goalId);
    const today = getTodayForGoal(updates.timezone || goal.timezone || 'UTC');

    const prevTarget = goal.target;
    const prevStatus = goal.status;
    let recordedAction = null;

    if (updates.title !== undefined) goal.title = updates.title;
    if (updates.scheduleDays !== undefined) {
      goal.scheduleDays = Array.from(new Set(updates.scheduleDays)).sort((a, b) => a - b);
    }
    if (updates.timezone !== undefined) goal.timezone = updates.timezone;
    if (updates.customStartDate !== undefined) goal.customStartDate = updates.customStartDate;
    if (updates.customEndDate !== undefined) goal.customEndDate = updates.customEndDate;

    if (updates.target !== undefined && updates.target !== prevTarget) {
      goal.target = updates.target;
      recordedAction = 'edited';
    }

    if (updates.action === 'pause' && goal.status !== 'paused') {
      goal.status = 'paused';
      goal.pausedAt = new Date();
      recordedAction = 'paused';
    } else if (updates.action === 'resume' && goal.status === 'paused') {
      goal.status = 'active';
      goal.pausedAt = null;
      recordedAction = 'resumed';
    } else if (updates.action === 'complete') {
      goal.status = 'completed';
      recordedAction = 'period_completed';
    }

    if (recordedAction || updates.scheduleDays || updates.timezone) {
      goal.history.push({
        action: recordedAction || 'edited',
        previousTarget: prevTarget,
        newTarget: goal.target,
        previousStatus: prevStatus,
        newStatus: goal.status,
        effectiveDate: today,
        note:
          updates.note ||
          (recordedAction === 'paused'
            ? 'Goal paused; historical period snapshots remain preserved.'
            : recordedAction === 'resumed'
              ? 'Goal resumed from today onward.'
              : `Goal updated (prior target ${prevTarget} preserved for concluded periods).`),
      });
    }

    await goal.save();
    if (
      recordedAction ||
      updates.scheduleDays !== undefined ||
      updates.timezone !== undefined ||
      updates.customStartDate !== undefined ||
      updates.customEndDate !== undefined
    ) {
      await NotificationOutboxJob.updateMany(
        {
          userId,
          sourceType: 'ReadingGoal',
          sourceId: String(goal._id),
          status: 'pending',
        },
        {
          $set: {
            status: 'cancelled',
            deadLetterReason: 'Goal parameters or status updated',
            processedAt: new Date(),
          },
        },
      );
    }
    const evalInfo = await evaluateGoalWindowSnapshots(goal);
    return {
      goal: {
        ...sanitizeReadingGoal(goal),
        ...evalInfo,
      },
    };
  }

  async function archiveGoal(userId, goalId) {
    const goal = await assertOwnedGoal(userId, goalId);
    const prevStatus = goal.status;
    goal.status = 'archived';
    goal.history.push({
      action: 'archived',
      previousTarget: goal.target,
      newTarget: goal.target,
      previousStatus: prevStatus,
      newStatus: 'archived',
      effectiveDate: getTodayForGoal(goal.timezone || 'UTC'),
      note: 'Goal archived',
    });
    await goal.save();
    await NotificationOutboxJob.updateMany(
      {
        userId,
        sourceType: 'ReadingGoal',
        sourceId: String(goal._id),
        status: 'pending',
      },
      {
        $set: {
          status: 'cancelled',
          deadLetterReason: 'Goal archived',
          processedAt: new Date(),
        },
      },
    );
    return { archivedId: String(goal._id) };
  }

  async function getGoalsProgress(userId, query = {}) {
    const user = await getUserContext(userId);
    const { goals } = await listGoals(userId, query);

    const todayGoal =
      goals.find((g) => g.period === 'daily' && g.status !== 'paused' && g.metric === 'minutes') ||
      goals.find((g) => g.period === 'daily' && g.status !== 'paused') ||
      goals.find((g) => g.period === 'daily') ||
      null;

    const annualGoal =
      goals.find((g) => g.period === 'yearly' && g.metric === 'books' && g.status !== 'paused') ||
      goals.find((g) => g.period === 'yearly') ||
      null;

    const historySnapshots = await GoalPeriodSnapshot.find({ userId })
      .sort({ windowStartDate: -1, updatedAt: -1 })
      .limit(30);

    return {
      todaySummary: todayGoal
        ? {
            goalId: todayGoal.id,
            title: todayGoal.title,
            metric: todayGoal.metric,
            target: todayGoal.currentPeriod?.targetAtWindow ?? todayGoal.target,
            achieved: todayGoal.currentPeriod?.achievedValue ?? 0,
            percentComplete: todayGoal.currentPeriod?.percentComplete ?? 0,
            isCompleted: Boolean(todayGoal.currentPeriod?.isCompleted),
            status: todayGoal.status,
            timezone: todayGoal.timezone,
          }
        : null,
      annualSummary: annualGoal
        ? {
            goalId: annualGoal.id,
            title: annualGoal.title,
            metric: annualGoal.metric,
            target: annualGoal.currentPeriod?.targetAtWindow ?? annualGoal.target,
            achieved: annualGoal.currentPeriod?.achievedValue ?? 0,
            percentComplete: annualGoal.currentPeriod?.percentComplete ?? 0,
            isCompleted: Boolean(annualGoal.currentPeriod?.isCompleted),
            status: annualGoal.status,
            year: (annualGoal.currentPeriod?.windowStartDate || '').slice(0, 4),
          }
        : null,
      goals,
      periodHistory: historySnapshots.map((s) => sanitizeGoalPeriodSnapshot(s)),
      reminderSettings: {
        enabled: Boolean(user.reminderSettings?.enabled ?? false),
        preferredTime: user.reminderSettings?.preferredTime || '20:00',
        daysOfWeek: user.reminderSettings?.daysOfWeek || [0, 1, 2, 3, 4, 5, 6],
        channel: user.reminderSettings?.channel || 'in_app',
        goalDeadlineAlert: Boolean(user.reminderSettings?.goalDeadlineAlert ?? true),
      },
    };
  }

  async function resolvePlannerBookAndCycle(userId, { userBookId, readingCycleId }) {
    const userBook = await UserBook.findById(userBookId);
    if (!userBook) {
      throw new AppError(404, 'NOT_FOUND', 'Library book entry was not found.');
    }
    if (String(userBook.userId) !== String(userId)) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have access to this book.');
    }

    const [book, selectedEdition] = await Promise.all([
      Book.findById(userBook.bookId).select('title'),
      userBook.selectedEditionId ? BookEdition.findById(userBook.selectedEditionId) : null,
    ]);

    let cycle;
    if (readingCycleId) {
      cycle = await ReadingCycle.findById(readingCycleId);
      if (!cycle || String(cycle.userId) !== String(userId)) {
        throw new AppError(403, 'FORBIDDEN', 'Invalid reading cycle reference.');
      }
      if (String(cycle.userBookId) !== String(userBook._id)) {
        throw new AppError(400, 'INVALID_REFERENCE', 'Cycle does not belong to this library book.');
      }
    } else {
      cycle = await ReadingCycle.findOne({ userId, userBookId: userBook._id, isActive: true });
    }

    // Determine whether total pages are reliably known vs unknown-length / audiobook
    const knownPagesTotal =
      cycle?.unit === 'page' && typeof cycle.total === 'number' && cycle.total > 0
        ? cycle.total
        : selectedEdition?.format !== 'audiobook' &&
            selectedEdition?.pageCount &&
            selectedEdition.pageCount > 0 &&
            cycle?.unit !== 'percentage' &&
            cycle?.unit !== 'audio_seconds'
          ? selectedEdition.pageCount
          : null;

    const currentPages =
      cycle?.unit === 'page' ? Math.max(0, Number(cycle.currentPosition || 0)) : 0;

    return {
      userBook,
      book,
      cycle,
      knownPagesTotal,
      currentPages,
      isUnknownLength: knownPagesTotal === null,
    };
  }

  async function previewReadingPlan(userId, payload) {
    const user = await getUserContext(userId);
    const timezone = payload.timezone || user.preferences?.timezone || 'UTC';
    const startDate = payload.startDate || getTodayForGoal(timezone);
    const deadlineDate = payload.deadlineDate;

    if (deadlineDate < startDate) {
      throw new AppError(
        400,
        'INVALID_DATE_RANGE',
        'Plan deadline date cannot precede the start date.',
      );
    }

    const context = await resolvePlannerBookAndCycle(userId, payload);
    const mode = context.knownPagesTotal !== null ? 'pages' : 'minutes';
    const remainingPages =
      mode === 'pages' ? Math.max(0, context.knownPagesTotal - context.currentPages) : 0;
    const dailyMinutesTarget =
      payload.dailyMinutesTarget ?? user.preferences?.dailyMinutesGoal ?? 20;

    const readingDates = enumerateSelectedReadingDates({
      startDate,
      endDate: deadlineDate,
      readingDaysOfWeek: payload.readingDaysOfWeek,
    });

    const computed = buildPlanSchedule({
      mode,
      remainingPages,
      dailyMinutesTarget,
      readingDates,
    });

    if (computed.needsDeadlineExtension && !computed.zeroRemaining) {
      throw new AppError(
        400,
        'NO_READING_DAYS',
        'None of your selected reading weekdays occur between the start date and deadline.',
      );
    }

    return {
      preview: {
        userBookId: String(context.userBook._id),
        bookId: String(context.userBook.bookId),
        bookTitle: context.book?.title || 'Untitled Book',
        readingCycleId: context.cycle ? String(context.cycle._id) : null,
        mode,
        isUnknownLength: context.isUnknownLength,
        totalTargetPages: context.knownPagesTotal,
        startPositionPages: context.currentPages,
        dailyMinutesTarget,
        startDate,
        deadlineDate,
        readingDaysOfWeek: Array.from(new Set(payload.readingDaysOfWeek)).sort((a, b) => a - b),
        timezone,
        readingDaysCount: readingDates.length,
        ...computed,
      },
    };
  }

  async function createReadingPlan(userId, payload) {
    const { preview } = await previewReadingPlan(userId, payload);

    const plan = await ReadingPlan.create({
      userId,
      userBookId: preview.userBookId,
      bookId: preview.bookId,
      readingCycleId: preview.readingCycleId,
      title: payload.title || `Plan: ${preview.bookTitle}`,
      mode: preview.mode,
      isUnknownLength: preview.isUnknownLength,
      totalTargetPages: preview.totalTargetPages,
      startPositionPages: preview.startPositionPages,
      dailyMinutesTarget: preview.dailyMinutesTarget,
      startDate: preview.startDate,
      deadlineDate: preview.deadlineDate,
      readingDaysOfWeek: preview.readingDaysOfWeek,
      timezone: preview.timezone,
      status: preview.zeroRemaining ? 'completed' : 'active',
      activeSchedule: preview.schedule,
      pendingRevision: null,
      lastAcceptedAt: new Date(),
    });

    return { plan: sanitizeReadingPlan(plan) };
  }

  async function listReadingPlans(userId) {
    await syncGoalsAndPlansFromOutbox(userId);
    const plans = await ReadingPlan.find({ userId }).sort({ createdAt: -1 });
    return { plans: plans.map((p) => sanitizeReadingPlan(p)) };
  }

  async function updateReadingPlan(userId, planId, payload) {
    const plan = await ReadingPlan.findById(planId);
    if (!plan) {
      throw new AppError(404, 'NOT_FOUND', 'Reading plan was not found.');
    }
    if (String(plan.userId) !== String(userId)) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have access to this reading plan.');
    }

    if (payload.deadlineDate !== undefined) {
      if (payload.deadlineDate < plan.startDate) {
        throw new AppError(
          400,
          'INVALID_DATE_RANGE',
          'Plan deadline cannot precede the plan start date.',
        );
      }
      plan.deadlineDate = payload.deadlineDate;
    }
    if (payload.readingDaysOfWeek !== undefined) {
      plan.readingDaysOfWeek = Array.from(new Set(payload.readingDaysOfWeek)).sort((a, b) => a - b);
    }
    if (payload.dailyMinutesTarget !== undefined) {
      plan.dailyMinutesTarget = payload.dailyMinutesTarget;
    }
    if (payload.timezone !== undefined) {
      plan.timezone = payload.timezone;
    }

    if (payload.action === 'pause') {
      plan.status = 'paused';
    } else if (payload.action === 'resume') {
      plan.status = 'active';
    } else if (payload.action === 'complete') {
      plan.status = 'completed';
      plan.pendingRevision = null;
    } else if (payload.action === 'dismiss_revision') {
      plan.pendingRevision = null;
    } else if (payload.action === 'accept_revision') {
      if (!plan.pendingRevision) {
        throw new AppError(400, 'NO_PENDING_REVISION', 'No revised plan is awaiting approval.');
      }
      plan.activeSchedule = plan.pendingRevision.schedule || [];
      if (plan.mode === 'pages' && plan.pendingRevision.remainingAmount === 0) {
        plan.status = 'completed';
      }
      plan.pendingRevision = null;
      plan.lastAcceptedAt = new Date();
    } else if (
      payload.action === 'recalculate' ||
      payload.deadlineDate !== undefined ||
      payload.readingDaysOfWeek !== undefined ||
      payload.dailyMinutesTarget !== undefined
    ) {
      const asOfDate = payload.asOfDate || getTodayForGoal(plan.timezone || 'UTC');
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

      plan.pendingRevision = computeNonPunitiveRevision({
        plan,
        currentPositionPages: currentPos,
        currentTotalPages: currentTotal,
        readActivityDates: readDates,
        asOfDate,
      });
    }

    await plan.save();
    return { plan: sanitizeReadingPlan(plan) };
  }

  return {
    listGoals,
    createGoal,
    updateGoal,
    archiveGoal,
    getGoalsProgress,
    previewReadingPlan,
    createReadingPlan,
    listReadingPlans,
    updateReadingPlan,
  };
}
