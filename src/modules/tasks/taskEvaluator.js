import { AppError } from '../../shared/utils/errors.js';
import { formatLocalCalendarDate } from '../reading/sessionTime.js';

/**
 * Evaluate a single typed allowlisted task criterion over `[windowStartDate, windowEndDate]`.
 * Never parses or executes arbitrary rule strings.
 *
 * @param {string} criterionType
 * @param {{
 *   windowStartDate: string,
 *   windowEndDate: string,
 *   timezone: string,
 *   dailyStats: Array<object>,
 *   completedCycles: Array<object>,
 *   completedSessions: Array<object>,
 *   bookGenresMap: Map<string, string[]>,
 *   notes: Array<object>,
 * }} context
 */
export function evaluateCriterionProgress(criterionType, context) {
  const {
    windowStartDate,
    windowEndDate,
    timezone = 'UTC',
    dailyStats = [],
    completedCycles = [],
    completedSessions = [],
    bookGenresMap = new Map(),
    notes = [],
  } = context;

  const inWindow = (dateStr) =>
    Boolean(dateStr && dateStr >= windowStartDate && dateStr <= windowEndDate);

  switch (criterionType) {
    case 'minutes': {
      let totalSeconds = 0;
      for (const row of dailyStats) {
        if (inWindow(row.date)) {
          totalSeconds += Number(row.activeSeconds || 0);
        }
      }
      return Number((totalSeconds / 60).toFixed(2));
    }

    case 'pages': {
      let totalPages = 0;
      for (const row of dailyStats) {
        if (inWindow(row.date)) {
          totalPages += Number(row.pageDelta || 0);
        }
      }
      return Math.round(totalPages);
    }

    case 'sessions': {
      let totalSessions = 0;
      for (const row of dailyStats) {
        if (inWindow(row.date)) {
          totalSessions += Number(row.sessionCount || 0);
        }
      }
      return Math.round(totalSessions);
    }

    case 'finished_books': {
      let count = 0;
      for (const cycle of completedCycles) {
        if (cycle.status !== 'completed') continue;
        const doneDate = formatLocalCalendarDate(
          cycle.endedAt || cycle.updatedAt || cycle.startedAt,
          timezone,
        );
        if (inWindow(doneDate)) {
          count += 1;
        }
      }
      return count;
    }

    case 'genres_explored': {
      // Collect genres read strictly BEFORE windowStartDate, then count distinct NEW genres touched in window
      const priorGenres = new Set();
      const windowNewGenres = new Set();

      const recordGenresForBook = (bookId, targetSet) => {
        const genres = bookGenresMap.get(String(bookId)) || [];
        for (const g of genres) {
          const clean = String(g || '').trim().toLowerCase();
          if (clean) targetSet.add(clean);
        }
      };

      const sessionDatesBefore = [];
      const sessionDatesInWindow = [];

      for (const session of completedSessions) {
        if (session.isDeleted || session.status !== 'completed') continue;
        const sessTz = session.timezone || timezone;
        const fallbackDate = formatLocalCalendarDate(
          session.endedAt || session.startedAt || session.createdAt,
          sessTz,
        );
        const buckets =
          Array.isArray(session.dailyBuckets) && session.dailyBuckets.length > 0
            ? session.dailyBuckets
            : [{ date: fallbackDate, seconds: Number(session.activeSeconds || 0) }];

        for (const b of buckets) {
          if (Number(b.seconds || 0) <= 0) continue;
          const d = b.date || fallbackDate;
          if (d < windowStartDate) {
            sessionDatesBefore.push(session.bookId);
          } else if (inWindow(d)) {
            sessionDatesInWindow.push(session.bookId);
          }
        }
      }

      for (const cycle of completedCycles) {
        if (cycle.status !== 'completed') continue;
        const doneDate = formatLocalCalendarDate(
          cycle.endedAt || cycle.updatedAt || cycle.startedAt,
          timezone,
        );
        if (doneDate < windowStartDate) {
          sessionDatesBefore.push(cycle.bookId);
        } else if (inWindow(doneDate)) {
          sessionDatesInWindow.push(cycle.bookId);
        }
      }

      for (const bookId of sessionDatesBefore) {
        recordGenresForBook(bookId, priorGenres);
      }
      for (const bookId of sessionDatesInWindow) {
        const genres = bookGenresMap.get(String(bookId)) || [];
        for (const g of genres) {
          const clean = String(g || '').trim().toLowerCase();
          if (clean && !priorGenres.has(clean)) {
            windowNewGenres.add(clean);
          }
        }
      }

      return windowNewGenres.size;
    }

    case 'notes': {
      let noteCount = 0;
      for (const note of notes) {
        const noteDate = formatLocalCalendarDate(note.createdAt || new Date(), timezone);
        if (inWindow(noteDate)) {
          noteCount += 1;
        }
      }
      return noteCount;
    }

    default:
      throw new AppError(400, 'INVALID_CRITERION', `Unsupported task criterion type: ${criterionType}`);
  }
}
