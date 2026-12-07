import { shiftIsoDate } from '../stats/streakUtils.js';
import { getIsoWeekday } from './goalPeriodUtils.js';

/**
 * List calendar dates `[startDate .. endDate]` matching `readingDaysOfWeek` (`0=Sun..6=Sat`).
 */
export function enumerateSelectedReadingDates({ startDate, endDate, readingDaysOfWeek = [] }) {
  if (!startDate || !endDate || startDate > endDate) return [];
  const allowed = new Set(readingDaysOfWeek.map(Number));
  if (allowed.size === 0) return [];

  const dates = [];
  let cursor = startDate;
  let guard = 0;
  while (cursor <= endDate && guard < 1100) {
    guard += 1;
    if (allowed.has(getIsoWeekday(cursor))) {
      dates.push(cursor);
    }
    cursor = shiftIsoDate(cursor, 1);
  }
  return dates;
}

/**
 * Evenly distribute remaining pages across selected reading days without rounding loss,
 * or plan by fixed daily minutes when total length is unknown / non-page tracked.
 */
export function buildPlanSchedule({
  mode = 'pages',
  remainingPages = 0,
  dailyMinutesTarget = 20,
  readingDates = [],
}) {
  if (mode === 'pages') {
    const safeRemaining = Math.max(0, Math.round(remainingPages));
    if (safeRemaining === 0) {
      return {
        remainingAmount: 0,
        perDayTarget: 0,
        zeroRemaining: true,
        needsDeadlineExtension: false,
        schedule: [],
      };
    }

    if (readingDates.length === 0) {
      return {
        remainingAmount: safeRemaining,
        perDayTarget: safeRemaining,
        zeroRemaining: false,
        needsDeadlineExtension: true,
        schedule: [],
      };
    }

    const base = Math.floor(safeRemaining / readingDates.length);
    const extraCount = safeRemaining % readingDates.length;
    const schedule = readingDates.map((date, idx) => ({
      date,
      plannedAmount: base + (idx < extraCount ? 1 : 0),
      unit: 'pages',
    }));

    return {
      remainingAmount: safeRemaining,
      perDayTarget: Math.ceil(safeRemaining / readingDates.length),
      zeroRemaining: false,
      needsDeadlineExtension: false,
      schedule,
    };
  }

  const mins = Math.max(1, Math.round(dailyMinutesTarget || 20));
  if (readingDates.length === 0) {
    return {
      remainingAmount: 0,
      perDayTarget: mins,
      zeroRemaining: false,
      needsDeadlineExtension: true,
      schedule: [],
    };
  }

  const schedule = readingDates.map((date) => ({
    date,
    plannedAmount: mins,
    unit: 'minutes',
  }));

  return {
    remainingAmount: schedule.length * mins,
    perDayTarget: mins,
    zeroRemaining: false,
    needsDeadlineExtension: false,
    schedule,
  };
}

/**
 * Evaluate missed scheduled days strictly before `asOfDate` and construct a gentle,
 * non-punitive revision proposal requiring explicit user approval before activating.
 */
export function computeNonPunitiveRevision({
  plan,
  currentPositionPages = 0,
  currentTotalPages = null,
  readActivityDates = new Set(),
  asOfDate,
}) {
  const missedDates = (plan.activeSchedule || [])
    .filter((entry) => entry.date < asOfDate && entry.plannedAmount > 0 && !readActivityDates.has(entry.date))
    .map((entry) => entry.date);

  const effectiveTotal = currentTotalPages ?? plan.totalTargetPages;
  const remainingPages =
    plan.mode === 'pages' && typeof effectiveTotal === 'number'
      ? Math.max(0, effectiveTotal - Number(currentPositionPages || 0))
      : 0;

  const futureStart = asOfDate >= plan.startDate ? asOfDate : plan.startDate;
  const remainingDates = enumerateSelectedReadingDates({
    startDate: futureStart,
    endDate: plan.deadlineDate,
    readingDaysOfWeek: plan.readingDaysOfWeek,
  });

  const rebuilt = buildPlanSchedule({
    mode: plan.mode,
    remainingPages,
    dailyMinutesTarget: plan.dailyMinutesTarget,
    readingDates: remainingDates,
  });

  if (plan.mode === 'pages' && remainingPages === 0) {
    return {
      reason: 'zero_remaining',
      generatedAt: new Date(),
      missedDates,
      remainingAmount: 0,
      remainingDaysCount: remainingDates.length,
      perDayTarget: 0,
      needsDeadlineExtension: false,
      message: 'All planned pages are complete (0 remaining pages). You can mark this plan finished.',
      schedule: [],
    };
  }

  const reason = missedDates.length > 0 ? 'missed_days' : 'progress_sync';
  const unitLabel = plan.mode === 'pages' ? 'pages/day' : 'min/day';
  let message;

  if (rebuilt.needsDeadlineExtension) {
    message =
      missedDates.length > 0
        ? `No problem missing ${missedDates.length} day(s) — your deadline has no upcoming reading days left. Extend your deadline whenever you feel ready.`
        : 'No scheduled reading days remain before your current deadline. Extend your deadline whenever ready.';
  } else if (missedDates.length > 0) {
    message = `No stress about ${missedDates.length} missed reading day(s). We gently re-balanced ${rebuilt.remainingAmount} ${plan.mode} across your next ${remainingDates.length} reading day(s) (~${rebuilt.perDayTarget} ${unitLabel}) without catch-up penalties.`;
  } else {
    message = `Updated pace ready based on your latest progress: ~${rebuilt.perDayTarget} ${unitLabel} over ${remainingDates.length} reading day(s).`;
  }

  return {
    reason,
    generatedAt: new Date(),
    missedDates,
    remainingAmount: rebuilt.remainingAmount,
    remainingDaysCount: remainingDates.length,
    perDayTarget: rebuilt.perDayTarget,
    needsDeadlineExtension: rebuilt.needsDeadlineExtension,
    message,
    schedule: rebuilt.schedule,
  };
}
