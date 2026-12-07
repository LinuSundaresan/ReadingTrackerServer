import { formatLocalCalendarDate } from '../reading/sessionTime.js';

/**
 * Shift an ISO local date string (`YYYY-MM-DD`) by `deltaDays` safely in pure calendar UTC.
 * @param {string} isoDate
 * @param {number} deltaDays
 */
export function shiftIsoDate(isoDate, deltaDays) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const year = dt.getUTCFullYear();
  const month = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const day = String(dt.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function diffIsoDays(earlierDate, laterDate) {
  const [y1, m1, d1] = earlierDate.split('-').map(Number);
  const [y2, m2, d2] = laterDate.split('-').map(Number);
  const t1 = Date.UTC(y1, m1 - 1, d1);
  const t2 = Date.UTC(y2, m2 - 1, d2);
  return Math.round((t2 - t1) / (24 * 60 * 60 * 1000));
}

export function resolveDateRange({ preset = '30d', from = null, to = null, timeZone = 'UTC', now = new Date() }) {
  const todayLocal = formatLocalCalendarDate(now, timeZone);
  if (from || to) {
    return {
      preset: 'custom',
      fromDate: from || null,
      toDate: to || todayLocal,
      todayLocal,
    };
  }

  if (preset === 'daily') {
    return { preset, fromDate: todayLocal, toDate: todayLocal, todayLocal };
  }
  if (preset === 'weekly' || preset === '7d') {
    return { preset, fromDate: shiftIsoDate(todayLocal, -6), toDate: todayLocal, todayLocal };
  }
  if (preset === 'monthly') {
    return {
      preset,
      fromDate: `${todayLocal.slice(0, 7)}-01`,
      toDate: todayLocal,
      todayLocal,
    };
  }
  if (preset === '30d') {
    return { preset, fromDate: shiftIsoDate(todayLocal, -29), toDate: todayLocal, todayLocal };
  }
  if (preset === '90d') {
    return { preset, fromDate: shiftIsoDate(todayLocal, -89), toDate: todayLocal, todayLocal };
  }
  if (preset === 'yearly' || preset === 'ytd') {
    const year = todayLocal.slice(0, 4);
    return { preset, fromDate: `${year}-01-01`, toDate: todayLocal, todayLocal };
  }

  return { preset: 'all', fromDate: null, toDate: todayLocal, todayLocal };
}

export function computeSafeSpeedPagesPerHour(eligiblePages, eligibleSeconds) {
  if (!eligibleSeconds || eligibleSeconds <= 0 || !eligiblePages || eligiblePages <= 0) {
    return 0;
  }
  return Number((eligiblePages / (eligibleSeconds / 3600)).toFixed(2));
}

/**
 * Calculate longest streak and active current streak from qualifying daily stats.
 */
export function computeStreaks(dailyRows = [], { thresholdMinutes = 5, todayLocal }) {
  const thresholdSeconds = Math.max(1, Number(thresholdMinutes) || 5) * 60;
  const qualifyingDates = Array.from(
    new Set(
      dailyRows
        .filter((row) => (row.activeSeconds || 0) >= thresholdSeconds)
        .map((row) => row.date),
    ),
  ).sort();

  if (qualifyingDates.length === 0) {
    return { currentStreak: 0, longestStreak: 0, qualifyingDays: 0 };
  }

  let longestStreak = 1;
  let running = 1;
  for (let i = 1; i < qualifyingDates.length; i += 1) {
    if (diffIsoDays(qualifyingDates[i - 1], qualifyingDates[i]) === 1) {
      running += 1;
      if (running > longestStreak) longestStreak = running;
    } else {
      running = 1;
    }
  }

  const qualifyingSet = new Set(qualifyingDates);
  const yesterdayLocal = shiftIsoDate(todayLocal, -1);
  let anchor = null;
  if (qualifyingSet.has(todayLocal)) {
    anchor = todayLocal;
  } else if (qualifyingSet.has(yesterdayLocal)) {
    anchor = yesterdayLocal;
  }

  let currentStreak = 0;
  if (anchor) {
    let cursor = anchor;
    while (qualifyingSet.has(cursor)) {
      currentStreak += 1;
      cursor = shiftIsoDate(cursor, -1);
    }
  }

  return {
    currentStreak,
    longestStreak,
    qualifyingDays: qualifyingDates.length,
  };
}
