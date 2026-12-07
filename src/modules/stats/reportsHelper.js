import { formatLocalCalendarDate } from '../reading/sessionTime.js';
import { escapeCsvCell } from '../shelves/csvHelper.js';
import { computeSafeSpeedPagesPerHour } from './streakUtils.js';

/**
 * Aggregate canonical DailyReadingStat rows by YYYY-MM month chronologically.
 * Never fabricates empty historical months outside recorded data.
 * @param {Array<object>} dailyRows
 */
export function buildMonthlySeries(dailyRows = []) {
  const byMonth = new Map();

  for (const row of dailyRows) {
    const month = String(row.date || '').slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(month)) continue;

    if (!byMonth.has(month)) {
      byMonth.set(month, {
        month,
        booksCompleted: 0,
        activeSeconds: 0,
        audioSeconds: 0,
        pageDeltas: 0,
        eligibleSpeedSeconds: 0,
        eligibleSpeedPages: 0,
        sessions: 0,
        uniqueBookIds: new Set(),
      });
    }

    const bucket = byMonth.get(month);
    bucket.booksCompleted += Number(row.completedCyclesCount || 0);
    bucket.activeSeconds += Number(row.activeSeconds || 0);
    bucket.audioSeconds += Number(row.audioSeconds || 0);
    bucket.pageDeltas += Number(row.pageDelta || 0);
    bucket.eligibleSpeedSeconds += Number(row.eligibleSpeedSeconds || 0);
    bucket.eligibleSpeedPages += Number(row.eligibleSpeedPages || 0);
    bucket.sessions += Number(row.sessionCount || 0);
    for (const bookId of row.uniqueBookIds || []) {
      bucket.uniqueBookIds.add(String(bookId));
    }
  }

  return Array.from(byMonth.values())
    .sort((a, b) => a.month.localeCompare(b.month))
    .map((m) => ({
      month: m.month,
      booksCompleted: m.booksCompleted,
      activeSeconds: m.activeSeconds,
      activeMinutes: Number((m.activeSeconds / 60).toFixed(2)),
      audioSeconds: m.audioSeconds,
      audioMinutes: Number((m.audioSeconds / 60).toFixed(2)),
      pageDeltas: m.pageDeltas,
      sessions: m.sessions,
      uniqueTitles: m.uniqueBookIds.size,
      averagePagesPerHour: computeSafeSpeedPagesPerHour(
        m.eligibleSpeedPages,
        m.eligibleSpeedSeconds,
      ),
    }));
}

export function isDateInRange(dateStr, range) {
  if (!dateStr) return false;
  if (range?.fromDate && dateStr < range.fromDate) return false;
  if (range?.toDate && dateStr > range.toDate) return false;
  return true;
}

/**
 * Compute completion vs DNF counts from ReadingCycle outcomes in range plus non-archived library status totals.
 */
export function computeCompletionStats({ cycles = [], userBooks = [], range, timeZone = 'UTC' }) {
  let completedCycles = 0;
  let abandonedCycles = 0;
  let activeCycles = 0;

  for (const cycle of cycles) {
    if (cycle.status === 'active') {
      activeCycles += 1;
      continue;
    }

    const outcomeDate = formatLocalCalendarDate(
      cycle.endedAt || cycle.updatedAt || cycle.startedAt,
      timeZone,
    );
    if (!isDateInRange(outcomeDate, range)) continue;

    if (cycle.status === 'completed') {
      completedCycles += 1;
    } else if (cycle.status === 'abandoned') {
      abandonedCycles += 1;
    }
  }

  const totalFinishedOrDnf = completedCycles + abandonedCycles;
  const completionRatePercent =
    totalFinishedOrDnf > 0 ? Number(((completedCycles / totalFinishedOrDnf) * 100).toFixed(1)) : 0;

  const libraryStatusCounts = {
    want_to_read: 0,
    reading: 0,
    completed: 0,
    paused: 0,
    dnf: 0,
  };
  for (const ub of userBooks) {
    if (ub.isArchived) continue;
    if (Object.hasOwn(libraryStatusCounts, ub.status)) {
      libraryStatusCounts[ub.status] += 1;
    }
  }

  return {
    completedCycles,
    abandonedCycles,
    activeCycles,
    totalFinishedOrDnf,
    completionRatePercent,
    libraryStatusCounts,
  };
}

/**
 * Compute personal records strictly from real canonical reading records (no invented defaults).
 */
export function computePersonalRecords({
  allDailyRows = [],
  completedSessions = [],
  bookTitleMap = new Map(),
  streaks = { currentStreak: 0, longestStreak: 0, qualifyingDays: 0 },
  timeZone = 'UTC',
}) {
  let bestDay = null;
  let mostPagesDay = null;
  let fastestSpeedDay = null;

  for (const row of allDailyRows) {
    const secs = Number(row.activeSeconds || 0);
    if (secs > 0 && (!bestDay || secs > bestDay.activeSeconds)) {
      bestDay = {
        date: row.date,
        activeSeconds: secs,
        activeMinutes: Number((secs / 60).toFixed(2)),
      };
    }

    const pages = Number(row.pageDelta || 0);
    if (pages > 0 && (!mostPagesDay || pages > mostPagesDay.pageDelta)) {
      mostPagesDay = {
        date: row.date,
        pageDelta: pages,
      };
    }

    const eligSecs = Number(row.eligibleSpeedSeconds || 0);
    const eligPages = Number(row.eligibleSpeedPages || 0);
    if (eligSecs >= 60 && eligPages > 0) {
      const speed = computeSafeSpeedPagesPerHour(eligPages, eligSecs);
      if (speed > 0 && (!fastestSpeedDay || speed > fastestSpeedDay.pagesPerHour)) {
        fastestSpeedDay = {
          date: row.date,
          pagesPerHour: speed,
          pages: eligPages,
          minutes: Number((eligSecs / 60).toFixed(2)),
        };
      }
    }
  }

  let longestSession = null;
  for (const session of completedSessions) {
    const secs = Number(session.activeSeconds || 0);
    if (secs <= 0) continue;
    if (!longestSession || secs > longestSession.activeSeconds) {
      const date = formatLocalCalendarDate(
        session.endedAt || session.startedAt || session.createdAt,
        session.timezone || timeZone,
      );
      longestSession = {
        sessionId: String(session._id ?? session.id),
        date,
        activeSeconds: secs,
        activeMinutes: Number((secs / 60).toFixed(2)),
        bookTitle: bookTitleMap.get(String(session.bookId)) || null,
      };
    }
  }

  return {
    bestDay: bestDay
      ? { date: bestDay.date, activeMinutes: bestDay.activeMinutes }
      : null,
    mostPagesDay,
    longestSession: longestSession
      ? {
          sessionId: longestSession.sessionId,
          date: longestSession.date,
          activeMinutes: longestSession.activeMinutes,
          bookTitle: longestSession.bookTitle,
        }
      : null,
    fastestSpeedDay,
    longestStreak: streaks.longestStreak || 0,
    currentStreak: streaks.currentStreak || 0,
    qualifyingDays: streaks.qualifyingDays || 0,
  };
}

/**
 * Serialize requested report slice into a formula-neutralized RFC-4180 CSV file.
 */
export function serializeReportToCsv({ report, reportsData, dailyData, breakdownData }) {
  if (report === 'monthly') {
    const headers = [
      'Month',
      'Books Completed',
      'Active Minutes',
      'Audio Minutes (Separate)',
      'Pages',
      'Sessions',
      'Unique Titles',
      'Avg Pages/Hr',
    ];
    const lines = [headers.map(escapeCsvCell).join(',')];
    for (const row of reportsData.monthlySeries || []) {
      lines.push(
        [
          row.month,
          row.booksCompleted,
          row.activeMinutes,
          row.audioMinutes,
          row.pageDeltas,
          row.sessions,
          row.uniqueTitles,
          row.averagePagesPerHour,
        ]
          .map(escapeCsvCell)
          .join(','),
      );
    }
    return { filename: 'readora-monthly-report.csv', csvText: lines.join('\r\n') };
  }

  if (report === 'breakdown') {
    const headers = [
      'Dimension',
      'Name',
      'Active Minutes',
      'Pages',
      'Sessions',
      'Completed Cycles',
      'Unique Titles',
    ];
    const lines = [headers.map(escapeCsvCell).join(',')];
    const dims = [
      ['Genre', breakdownData.genres || []],
      ['Language', breakdownData.languages || []],
      ['Author', breakdownData.authors || []],
      ['Format', breakdownData.formats || []],
    ];
    for (const [dimension, items] of dims) {
      for (const item of items) {
        lines.push(
          [
            dimension,
            item.name,
            item.activeMinutes,
            item.pageDeltas,
            item.sessions,
            item.completedCycles,
            item.uniqueTitles,
          ]
            .map(escapeCsvCell)
            .join(','),
        );
      }
    }
    return { filename: 'readora-breakdown-report.csv', csvText: lines.join('\r\n') };
  }

  if (report === 'goals') {
    const headers = [
      'Goal Title',
      'Metric',
      'Period',
      'Window Start',
      'Window End',
      'Target',
      'Achieved',
      'Percent Complete',
      'Completed',
      'Paused',
    ];
    const lines = [headers.map(escapeCsvCell).join(',')];
    for (const snap of reportsData.goalHistory?.snapshots || []) {
      lines.push(
        [
          snap.goalTitle,
          snap.metric,
          snap.period,
          snap.windowStartDate,
          snap.windowEndDate,
          snap.targetAtWindow,
          snap.achievedValue,
          snap.percentComplete,
          snap.isCompleted ? 'yes' : 'no',
          snap.wasPaused ? 'yes' : 'no',
        ]
          .map(escapeCsvCell)
          .join(','),
      );
    }
    return { filename: 'readora-goal-history.csv', csvText: lines.join('\r\n') };
  }

  if (report === 'records') {
    const rec = reportsData.records || {};
    const headers = ['Record', 'Value', 'Date', 'Detail'];
    const rows = [
      [
        'Best Reading Day',
        rec.bestDay ? `${rec.bestDay.activeMinutes} min` : 'None',
        rec.bestDay?.date || '',
        '',
      ],
      [
        'Most Pages in a Day',
        rec.mostPagesDay ? `${rec.mostPagesDay.pageDelta} pages` : 'None',
        rec.mostPagesDay?.date || '',
        '',
      ],
      [
        'Longest Single Session',
        rec.longestSession ? `${rec.longestSession.activeMinutes} min` : 'None',
        rec.longestSession?.date || '',
        rec.longestSession?.bookTitle || '',
      ],
      [
        'Fastest Eligible Speed Day',
        rec.fastestSpeedDay ? `${rec.fastestSpeedDay.pagesPerHour} p/hr` : 'None',
        rec.fastestSpeedDay?.date || '',
        rec.fastestSpeedDay ? `${rec.fastestSpeedDay.pages} pp in ${rec.fastestSpeedDay.minutes} min` : '',
      ],
      ['Longest Streak', `${rec.longestStreak ?? 0} days`, '', ''],
      ['Current Streak', `${rec.currentStreak ?? 0} days`, '', ''],
    ];
    const lines = [
      headers.map(escapeCsvCell).join(','),
      ...rows.map((r) => r.map(escapeCsvCell).join(',')),
    ];
    return { filename: 'readora-personal-records.csv', csvText: lines.join('\r\n') };
  }

  const headers = [
    'Date',
    'Active Minutes',
    'Audio Minutes (Separate)',
    'Pages',
    'Sessions',
    'Completed Cycles',
    'Unique Titles',
    'Avg Pages/Hr',
    'Qualifies For Streak',
  ];
  const lines = [headers.map(escapeCsvCell).join(',')];
  for (const day of dailyData.days || []) {
    lines.push(
      [
        day.date,
        day.activeMinutes,
        day.audioMinutes,
        day.pageDelta,
        day.sessions,
        day.completedCycles,
        day.uniqueTitles,
        day.averagePagesPerHour,
        day.qualifiesForStreak ? 'yes' : 'no',
      ]
        .map(escapeCsvCell)
        .join(','),
    );
  }
  return { filename: 'readora-daily-report.csv', csvText: lines.join('\r\n') };
}
