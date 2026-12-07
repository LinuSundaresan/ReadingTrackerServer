import { Book } from '../catalogue/book.model.js';
import { BookEdition } from '../catalogue/bookEdition.model.js';
import { ReadingGoal, sanitizeReadingGoal } from '../goals/goal.model.js';
import {
  GoalPeriodSnapshot,
  sanitizeGoalPeriodSnapshot,
} from '../goals/goalPeriodSnapshot.model.js';
import { syncGoalsAndPlansFromOutbox } from '../goals/goalsConsumer.service.js';
import { ReadingCycle } from '../reading/readingCycle.model.js';
import { ReadingSession } from '../reading/readingSession.model.js';
import { formatLocalCalendarDate } from '../reading/sessionTime.js';
import { UserBook } from '../shelves/userBook.model.js';
import { User } from '../users/user.model.js';
import { DailyReadingStat } from './readingStat.model.js';
import {
  buildMonthlySeries,
  computeCompletionStats,
  computePersonalRecords,
  isDateInRange,
  serializeReportToCsv,
} from './reportsHelper.js';
import { consumePendingOutboxEvents } from './statsConsumer.service.js';
import {
  computeSafeSpeedPagesPerHour,
  computeStreaks,
  resolveDateRange,
  shiftIsoDate,
} from './streakUtils.js';

function computeIntensityLevel(activeSeconds, thresholdMinutes) {
  if (!activeSeconds || activeSeconds <= 0) return 0;
  const mins = activeSeconds / 60;
  const threshold = Math.max(1, thresholdMinutes || 5);
  if (mins < threshold) return 1;
  if (mins < threshold * 3) return 2;
  if (mins < threshold * 6) return 3;
  return 4;
}

function aggregateOverviewTotals(rangeRows = [], { allRows = [], streakThresholdMinutes = 5, todayLocal }) {
  let activeSeconds = 0;
  let printActiveSeconds = 0;
  let audioSeconds = 0;
  let pageDeltas = 0;
  let eligibleSpeedSeconds = 0;
  let eligiblePages = 0;
  let sessions = 0;
  let completedCycles = 0;
  const uniqueBookIds = new Set();

  for (const row of rangeRows) {
    activeSeconds += Number(row.activeSeconds || 0);
    printActiveSeconds += Number(row.printActiveSeconds || 0);
    audioSeconds += Number(row.audioSeconds || 0);
    pageDeltas += Number(row.pageDelta || 0);
    eligibleSpeedSeconds += Number(row.eligibleSpeedSeconds || 0);
    eligiblePages += Number(row.eligibleSpeedPages || 0);
    sessions += Number(row.sessionCount || 0);
    completedCycles += Number(row.completedCyclesCount || 0);
    for (const bid of row.uniqueBookIds || []) {
      uniqueBookIds.add(String(bid));
    }
  }

  const streaks = computeStreaks(allRows, {
    thresholdMinutes: streakThresholdMinutes,
    todayLocal,
  });

  const averagePagesPerHour = computeSafeSpeedPagesPerHour(
    eligiblePages,
    eligibleSpeedSeconds,
  );

  return {
    streaks,
    totals: {
      activeSeconds,
      activeMinutes: Number((activeSeconds / 60).toFixed(2)),
      printActiveSeconds,
      printMinutes: Number((printActiveSeconds / 60).toFixed(2)),
      audioSeconds,
      audioMinutes: Number((audioSeconds / 60).toFixed(2)),
      pageDeltas,
      sessions,
      completedCycles,
      uniqueTitles: uniqueBookIds.size,
      averagePagesPerHour,
      eligiblePages,
      eligibleSpeedMinutes: Number((eligibleSpeedSeconds / 60).toFixed(2)),
      qualifyingDays: streaks.qualifyingDays,
      currentStreak: streaks.currentStreak,
      longestStreak: streaks.longestStreak,
    },
  };
}

export function createStatsService() {
  async function loadUserContext(userId, overrideTimezone = null) {
    const user = await User.findById(userId).select('username preferences.timezone statsSettings');
    const timeZone = overrideTimezone || user?.preferences?.timezone || 'UTC';
    const streakThresholdMinutes = user?.statsSettings?.streakThresholdMinutes ?? 5;
    return {
      username: user?.username || 'Reader',
      timeZone,
      streakThresholdMinutes,
    };
  }

  async function queryDailyStats(userId, { fromDate = null, toDate = null } = {}) {
    const filter = { userId };
    if (fromDate || toDate) {
      filter.date = {};
      if (fromDate) filter.date.$gte = fromDate;
      if (toDate) filter.date.$lte = toDate;
    }
    return DailyReadingStat.find(filter).sort({ date: 1 });
  }

  async function getOverview(userId, query = {}) {
    const outbox = await consumePendingOutboxEvents({ userId });
    const { timeZone, streakThresholdMinutes } = await loadUserContext(userId, query.timezone);
    const range = resolveDateRange({
      preset: query.preset || '30d',
      from: query.from,
      to: query.to,
      timeZone,
    });

    const [rangeRows, allRows] = await Promise.all([
      queryDailyStats(userId, { fromDate: range.fromDate, toDate: range.toDate }),
      queryDailyStats(userId, {}),
    ]);

    const { totals } = aggregateOverviewTotals(rangeRows, {
      allRows,
      streakThresholdMinutes,
      todayLocal: range.todayLocal,
    });

    return {
      range,
      timezone: timeZone,
      streakThresholdMinutes,
      outboxProcessedCount: outbox.claimedEventsCount,
      totals,
    };
  }

  async function getDaily(userId, query = {}) {
    await consumePendingOutboxEvents({ userId });
    const { timeZone, streakThresholdMinutes } = await loadUserContext(userId, query.timezone);
    const range = resolveDateRange({
      preset: query.preset || '30d',
      from: query.from,
      to: query.to,
      timeZone,
    });

    const rows = await queryDailyStats(userId, {
      fromDate: range.fromDate,
      toDate: range.toDate,
    });
    const thresholdSeconds = streakThresholdMinutes * 60;

    return {
      range,
      timezone: timeZone,
      streakThresholdMinutes,
      days: rows.map((row) => ({
        date: row.date,
        activeSeconds: row.activeSeconds,
        activeMinutes: Number((row.activeSeconds / 60).toFixed(2)),
        printActiveSeconds: row.printActiveSeconds,
        audioSeconds: row.audioSeconds,
        audioMinutes: Number((row.audioSeconds / 60).toFixed(2)),
        pageDelta: row.pageDelta,
        sessions: row.sessionCount,
        completedCycles: row.completedCyclesCount,
        uniqueTitles: (row.uniqueBookIds || []).length,
        averagePagesPerHour: computeSafeSpeedPagesPerHour(
          row.eligibleSpeedPages,
          row.eligibleSpeedSeconds,
        ),
        qualifiesForStreak: row.activeSeconds >= thresholdSeconds,
      })),
    };
  }

  async function getHeatmap(userId, query = {}) {
    await consumePendingOutboxEvents({ userId });
    const { timeZone, streakThresholdMinutes } = await loadUserContext(userId, query.timezone);
    const todayLocal = formatLocalCalendarDate(new Date(), timeZone);
    const targetYear = query.year || Number(todayLocal.slice(0, 4));
    const fromDate = query.from || `${targetYear}-01-01`;
    const toDate = query.to || `${targetYear}-12-31`;

    const rows = await queryDailyStats(userId, { fromDate, toDate });
    const byDate = new Map(rows.map((r) => [r.date, r]));
    const thresholdSeconds = streakThresholdMinutes * 60;

    const cells = [];
    let cursor = fromDate;
    let safety = 0;
    while (cursor <= toDate && safety < 400) {
      safety += 1;
      const row = byDate.get(cursor);
      const secs = row ? row.activeSeconds : 0;
      cells.push({
        date: cursor,
        activeSeconds: secs,
        activeMinutes: Number((secs / 60).toFixed(2)),
        audioMinutes: row ? Number((row.audioSeconds / 60).toFixed(2)) : 0,
        pageDelta: row ? row.pageDelta : 0,
        sessions: row ? row.sessionCount : 0,
        qualifiesForStreak: secs >= thresholdSeconds,
        intensityLevel: computeIntensityLevel(secs, streakThresholdMinutes),
      });
      cursor = shiftIsoDate(cursor, 1);
    }

    return {
      year: targetYear,
      fromDate,
      toDate,
      timezone: timeZone,
      streakThresholdMinutes,
      cells,
    };
  }

  async function computeBreakdownData(userId, { range, timeZone }) {
    const [sessions, completedCycles] = await Promise.all([
      ReadingSession.find({ userId, status: 'completed', isDeleted: false }),
      ReadingCycle.find({ userId, status: 'completed' }),
    ]);

    const bookIds = Array.from(
      new Set([
        ...sessions.map((s) => String(s.bookId)),
        ...completedCycles.map((c) => String(c.bookId)),
      ]),
    );
    const editionIds = Array.from(
      new Set(
        [
          ...sessions.map((s) => (s.editionId ? String(s.editionId) : null)),
          ...completedCycles.map((c) => (c.editionId ? String(c.editionId) : null)),
        ].filter(Boolean),
      ),
    );

    const [books, editions] = await Promise.all([
      bookIds.length ? Book.find({ _id: { $in: bookIds } }).populate('authors') : [],
      editionIds.length ? BookEdition.find({ _id: { $in: editionIds } }) : [],
    ]);

    const bookMap = new Map(books.map((b) => [String(b._id), b]));
    const editionMap = new Map(editions.map((ed) => [String(ed._id), ed]));

    const genreMap = new Map();
    const languageMap = new Map();
    const authorMap = new Map();
    const formatMap = new Map();
    const bookStatsMap = new Map();

    const addMetric = (targetMap, key, { seconds = 0, pages = 0, sessionInc = 0, cycleInc = 0, bookId }) => {
      const label = key || 'Unspecified';
      if (!targetMap.has(label)) {
        targetMap.set(label, {
          name: label,
          activeSeconds: 0,
          pageDeltas: 0,
          sessions: 0,
          completedCycles: 0,
          uniqueBookIds: new Set(),
        });
      }
      const bucket = targetMap.get(label);
      bucket.activeSeconds += seconds;
      bucket.pageDeltas += pages;
      bucket.sessions += sessionInc;
      bucket.completedCycles += cycleInc;
      if (bookId) bucket.uniqueBookIds.add(String(bookId));
    };

    const touchBook = (bookId, book, { seconds = 0, pages = 0, cycleInc = 0 }) => {
      const id = String(bookId);
      if (!bookStatsMap.has(id)) {
        bookStatsMap.set(id, {
          bookId: id,
          title: book?.title || 'Untitled Book',
          authors: (book?.authors || []).map((a) => a.name).filter(Boolean),
          activeSeconds: 0,
          pageDeltas: 0,
          completedCycles: 0,
        });
      }
      const entry = bookStatsMap.get(id);
      entry.activeSeconds += seconds;
      entry.pageDeltas += pages;
      entry.completedCycles += cycleInc;
    };

    for (const session of sessions) {
      const sessionTz = session.timezone || timeZone;
      const fallbackDate = formatLocalCalendarDate(
        session.endedAt || session.startedAt || session.createdAt,
        sessionTz,
      );
      const buckets =
        Array.isArray(session.dailyBuckets) && session.dailyBuckets.length > 0
          ? session.dailyBuckets
          : [{ date: fallbackDate, seconds: Number(session.activeSeconds || 0) }];

      const secsInRange = buckets
        .filter((b) => isDateInRange(b.date || fallbackDate, range))
        .reduce((sum, b) => sum + Number(b.seconds || 0), 0);

      const attrDate = session.progressAttributedDate || buckets[buckets.length - 1]?.date || fallbackDate;
      const attrInRange = isDateInRange(attrDate, range);

      if (secsInRange === 0 && !attrInRange) continue;

      const book = bookMap.get(String(session.bookId));
      const edition = session.editionId ? editionMap.get(String(session.editionId)) : null;
      const pagesInRange =
        attrInRange && session.progressUnit === 'page' && edition?.format !== 'audiobook'
          ? Number(session.progressDelta || 0)
          : 0;
      const sessionInc = attrInRange ? 1 : 0;

      touchBook(session.bookId, book, { seconds: secsInRange, pages: pagesInRange });

      const genres = book?.genres?.length ? book.genres : ['Uncategorized'];
      for (const g of genres) {
        addMetric(genreMap, g, {
          seconds: secsInRange,
          pages: pagesInRange,
          sessionInc,
          bookId: session.bookId,
        });
      }

      const lang = edition?.language || book?.languages?.[0] || 'Unknown';
      addMetric(languageMap, lang, {
        seconds: secsInRange,
        pages: pagesInRange,
        sessionInc,
        bookId: session.bookId,
      });

      const authors = book?.authors?.length ? book.authors.map((a) => a.name) : ['Unknown Author'];
      for (const authorName of authors) {
        addMetric(authorMap, authorName, {
          seconds: secsInRange,
          pages: pagesInRange,
          sessionInc,
          bookId: session.bookId,
        });
      }

      const fmt = edition?.format || (session.progressUnit === 'audio_seconds' ? 'audiobook' : 'unknown');
      addMetric(formatMap, fmt, {
        seconds: secsInRange,
        pages: pagesInRange,
        sessionInc,
        bookId: session.bookId,
      });
    }

    for (const cycle of completedCycles) {
      const doneDate = formatLocalCalendarDate(
        cycle.endedAt || cycle.updatedAt || cycle.startedAt,
        timeZone,
      );
      if (!isDateInRange(doneDate, range)) continue;

      const book = bookMap.get(String(cycle.bookId));
      const edition = cycle.editionId ? editionMap.get(String(cycle.editionId)) : null;
      touchBook(cycle.bookId, book, { cycleInc: 1 });

      const genres = book?.genres?.length ? book.genres : ['Uncategorized'];
      for (const g of genres) {
        addMetric(genreMap, g, { cycleInc: 1, bookId: cycle.bookId });
      }
      const lang = edition?.language || book?.languages?.[0] || 'Unknown';
      addMetric(languageMap, lang, { cycleInc: 1, bookId: cycle.bookId });
      const authors = book?.authors?.length ? book.authors.map((a) => a.name) : ['Unknown Author'];
      for (const authorName of authors) {
        addMetric(authorMap, authorName, { cycleInc: 1, bookId: cycle.bookId });
      }
      const fmt = edition?.format || cycle.editionSnapshot?.format || 'unknown';
      addMetric(formatMap, fmt, { cycleInc: 1, bookId: cycle.bookId });
    }

    const finalize = (m) =>
      Array.from(m.values())
        .map((row) => ({
          name: row.name,
          activeSeconds: row.activeSeconds,
          activeMinutes: Number((row.activeSeconds / 60).toFixed(2)),
          pageDeltas: row.pageDeltas,
          sessions: row.sessions,
          completedCycles: row.completedCycles,
          uniqueTitles: row.uniqueBookIds.size,
        }))
        .sort(
          (a, b) =>
            b.activeSeconds - a.activeSeconds ||
            b.sessions - a.sessions ||
            b.completedCycles - a.completedCycles,
        );

    const topBooks = Array.from(bookStatsMap.values())
      .map((entry) => ({
        bookId: entry.bookId,
        title: entry.title,
        authors: entry.authors,
        activeMinutes: Number((entry.activeSeconds / 60).toFixed(2)),
        pageDeltas: entry.pageDeltas,
        completedCycles: entry.completedCycles,
      }))
      .sort(
        (a, b) =>
          b.activeMinutes - a.activeMinutes ||
          b.completedCycles - a.completedCycles ||
          b.pageDeltas - a.pageDeltas,
      );

    return {
      genres: finalize(genreMap),
      languages: finalize(languageMap),
      authors: finalize(authorMap),
      formats: finalize(formatMap),
      topBooks,
      bookMap,
    };
  }

  async function getBreakdown(userId, query = {}) {
    await consumePendingOutboxEvents({ userId });
    const { timeZone } = await loadUserContext(userId, query.timezone);
    const range = resolveDateRange({
      preset: query.preset || '30d',
      from: query.from,
      to: query.to,
      timeZone,
    });

    const { genres, languages, authors, formats } = await computeBreakdownData(userId, {
      range,
      timeZone,
    });

    return {
      range,
      timezone: timeZone,
      genres,
      languages,
      authors,
      formats,
    };
  }

  async function getReports(userId, query = {}) {
    await consumePendingOutboxEvents({ userId });
    await syncGoalsAndPlansFromOutbox(userId);

    const { timeZone, streakThresholdMinutes } = await loadUserContext(userId, query.timezone);
    const range = resolveDateRange({
      preset: query.preset || '30d',
      from: query.from,
      to: query.to,
      timeZone,
    });

    const [
      rangeRows,
      allRows,
      cycles,
      userBooks,
      completedSessions,
      goals,
      snapshots,
    ] = await Promise.all([
      queryDailyStats(userId, { fromDate: range.fromDate, toDate: range.toDate }),
      queryDailyStats(userId, {}),
      ReadingCycle.find({ userId }),
      UserBook.find({ userId, isArchived: false }),
      ReadingSession.find({ userId, status: 'completed', isDeleted: false }),
      ReadingGoal.find({ userId, status: { $ne: 'archived' } }).sort({ period: 1, createdAt: 1 }),
      GoalPeriodSnapshot.find({ userId }).sort({ windowStartDate: -1, updatedAt: -1 }).limit(60),
    ]);

    const { totals, streaks } = aggregateOverviewTotals(rangeRows, {
      allRows,
      streakThresholdMinutes,
      todayLocal: range.todayLocal,
    });

    const monthlySeries = buildMonthlySeries(rangeRows);
    const completionStats = computeCompletionStats({
      cycles,
      userBooks,
      range,
      timeZone,
    });

    const sessionBookIds = Array.from(
      new Set(completedSessions.map((s) => String(s.bookId)).filter(Boolean)),
    );
    const recordBooks = sessionBookIds.length
      ? await Book.find({ _id: { $in: sessionBookIds } }).select('title')
      : [];
    const bookTitleMap = new Map(recordBooks.map((b) => [String(b._id), b.title]));

    const records = computePersonalRecords({
      allDailyRows: allRows,
      completedSessions,
      bookTitleMap,
      streaks,
      timeZone,
    });

    const goalMap = new Map(goals.map((g) => [String(g._id), g]));
    const goalHistory = {
      goals: goals.map((g) => sanitizeReadingGoal(g)),
      snapshots: snapshots.map((snap) => {
        const clean = sanitizeGoalPeriodSnapshot(snap);
        const goal = goalMap.get(clean.goalId);
        return {
          ...clean,
          goalTitle: goal?.title || `${clean.period} ${clean.metric} goal`,
        };
      }),
    };

    return {
      range,
      timezone: timeZone,
      streakThresholdMinutes,
      totals,
      monthlySeries,
      completionStats,
      records,
      goalHistory,
    };
  }

  async function getWrapped(userId, query = {}) {
    await consumePendingOutboxEvents({ userId });
    const { username, timeZone, streakThresholdMinutes } = await loadUserContext(
      userId,
      query.timezone,
    );

    const todayLocal = formatLocalCalendarDate(new Date(), timeZone);
    const currentYear = Number(todayLocal.slice(0, 4));
    const year = query.year || currentYear;
    const periodStart = `${year}-01-01`;
    const yearEnd = `${year}-12-31`;
    const periodEnd = year === currentYear && todayLocal < yearEnd ? todayLocal : yearEnd;
    const isPartialYear = year === currentYear && todayLocal < yearEnd;

    const yearRange = {
      preset: 'wrapped',
      fromDate: periodStart,
      toDate: yearEnd,
      todayLocal,
    };

    const [yearRows, cycles, breakdown] = await Promise.all([
      queryDailyStats(userId, { fromDate: periodStart, toDate: yearEnd }),
      ReadingCycle.find({ userId }),
      computeBreakdownData(userId, { range: yearRange, timeZone }),
    ]);

    const { totals, streaks } = aggregateOverviewTotals(yearRows, {
      allRows: yearRows,
      streakThresholdMinutes,
      todayLocal: periodEnd,
    });

    const completionStats = computeCompletionStats({
      cycles,
      userBooks: [],
      range: yearRange,
      timeZone,
    });

    const monthlySeries = buildMonthlySeries(yearRows);
    const busiestMonth = monthlySeries.length
      ? [...monthlySeries].sort(
          (a, b) => b.activeMinutes - a.activeMinutes || b.booksCompleted - a.booksCompleted,
        )[0]
      : null;

    const hasActivity =
      yearRows.length > 0 ||
      totals.activeSeconds > 0 ||
      totals.sessions > 0 ||
      completionStats.completedCycles > 0;

    return {
      year,
      timezone: timeZone,
      isPartialYear,
      periodStart,
      periodEnd,
      hasActivity,
      // Strictly non-sensitive share card identifier (never email, notes, shelves, prices, or loans)
      readerLabel: username,
      privacyExclusions: [
        'private_notes',
        'private_quotes',
        'private_shelves',
        'purchase_prices',
        'borrower_loans',
        'email_address',
      ],
      totals: {
        booksCompleted: completionStats.completedCycles,
        abandonedCycles: completionStats.abandonedCycles,
        completionRatePercent: completionStats.completionRatePercent,
        activeMinutes: totals.activeMinutes,
        printMinutes: totals.printMinutes,
        audioMinutes: totals.audioMinutes,
        totalPages: totals.pageDeltas,
        sessionsCount: totals.sessions,
        uniqueTitles: totals.uniqueTitles,
        longestStreak: streaks.longestStreak,
        qualifyingDays: streaks.qualifyingDays,
        averagePagesPerHour: totals.averagePagesPerHour,
      },
      highlights: hasActivity
        ? {
            busiestMonth: busiestMonth
              ? {
                  month: busiestMonth.month,
                  activeMinutes: busiestMonth.activeMinutes,
                  booksCompleted: busiestMonth.booksCompleted,
                }
              : null,
            topGenre: breakdown.genres[0] || null,
            topLanguage: breakdown.languages[0] || null,
            topAuthor: breakdown.authors[0] || null,
            topFormat: breakdown.formats[0] || null,
            topBook: breakdown.topBooks[0] || null,
          }
        : {
            busiestMonth: null,
            topGenre: null,
            topLanguage: null,
            topAuthor: null,
            topFormat: null,
            topBook: null,
          },
    };
  }

  async function exportCsv(userId, query = {}) {
    const report = query.report || 'daily';
    const [reportsData, dailyData, breakdownData] = await Promise.all([
      report === 'monthly' || report === 'goals' || report === 'records'
        ? getReports(userId, query)
        : Promise.resolve({}),
      report === 'daily' ? getDaily(userId, query) : Promise.resolve({ days: [] }),
      report === 'breakdown'
        ? getBreakdown(userId, query)
        : Promise.resolve({ genres: [], languages: [], authors: [], formats: [] }),
    ]);

    return serializeReportToCsv({
      report,
      reportsData,
      dailyData,
      breakdownData,
    });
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
