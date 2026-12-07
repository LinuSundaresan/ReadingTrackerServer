const BINGO_LINES_3X3 = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6],
];

function bookMatchesLanguage(book, langFilter) {
  if (!langFilter) return true;
  if (!book) return false;
  const target = langFilter.trim().toLowerCase();
  return (book.languages || []).some((l) => String(l || '').trim().toLowerCase() === target);
}

function bookMatchesGenreFilters(book, genreFilters = []) {
  if (!genreFilters || genreFilters.length === 0) return true;
  if (!book) return false;
  const wanted = new Set(genreFilters.map((g) => String(g || '').trim().toLowerCase()).filter(Boolean));
  if (wanted.size === 0) return true;
  return (book.genres || []).some((g) => wanted.has(String(g || '').trim().toLowerCase()));
}

function evaluateBingoSquare(square, { sessions, cycles, bookById }) {
  const ruleType = square.ruleType;
  const valLower = String(square.value || '').trim().toLowerCase();
  const threshold = Number(square.threshold || 1);

  switch (ruleType) {
    case 'finished_book':
      return cycles.length >= threshold;

    case 'language':
      return (
        sessions.some((s) => {
          const book = bookById.get(String(s.bookId));
          return bookMatchesLanguage(book, valLower);
        }) ||
        cycles.some((c) => {
          const book = bookById.get(String(c.bookId));
          return bookMatchesLanguage(book, valLower);
        })
      );

    case 'genre':
      return (
        sessions.some((s) => {
          const book = bookById.get(String(s.bookId));
          return bookMatchesGenreFilters(book, valLower ? [valLower] : []);
        }) ||
        cycles.some((c) => {
          const book = bookById.get(String(c.bookId));
          return bookMatchesGenreFilters(book, valLower ? [valLower] : []);
        })
      );

    case 'minutes_session':
      return sessions.some((s) => Number(s.activeSeconds || 0) >= threshold * 60);

    case 'pages_session':
      return sessions.some(
        (s) => s.progressUnit === 'page' && Number(s.progressDelta || 0) >= threshold,
      );

    default:
      return false;
  }
}

/**
 * Compute verified event progress strictly from canonical completed sessions & cycles
 * falling inside `[effectiveStart, endsAt]`. Never trusts client-submitted progress.
 */
export function evaluateParticipantEventProgress({
  ruleSnapshot,
  joinedAt,
  sessions = [],
  completedCycles = [],
  bookById = new Map(),
  now = new Date(),
}) {
  const startBoundMs = new Date(
    ruleSnapshot.countPreJoinActivity
      ? ruleSnapshot.startsAt
      : Math.max(new Date(ruleSnapshot.startsAt).getTime(), new Date(joinedAt).getTime()),
  ).getTime();
  const endBoundMs = Math.min(new Date(ruleSnapshot.endsAt).getTime(), now.getTime());

  const qualifyingSessions = [];
  for (const s of sessions) {
    if (!s || s.isDeleted || s.status !== 'completed') continue;
    const secs = Number(s.activeSeconds || 0);
    if (secs <= 0) continue;

    // Exclude implausibly fast print speed entries (>15 pages/minute on <120s sessions)
    if (s.progressUnit === 'page' && Number(s.progressDelta || 0) > 0 && secs > 0) {
      const pagesPerMin = (Number(s.progressDelta) / secs) * 60;
      if (pagesPerMin > 15 && secs < 120) continue;
    }

    const ts = new Date(s.endedAt || s.startedAt || s.createdAt).getTime();
    if (Number.isNaN(ts) || ts < startBoundMs || ts > endBoundMs) continue;

    const book = bookById.get(String(s.bookId));
    if (!bookMatchesLanguage(book, ruleSnapshot.languageFilter)) continue;
    if (!bookMatchesGenreFilters(book, ruleSnapshot.genreFilters)) continue;

    qualifyingSessions.push(s);
  }

  const qualifyingCycles = [];
  for (const c of completedCycles) {
    if (!c || c.status !== 'completed') continue;
    const ts = new Date(c.endedAt || c.updatedAt || c.startedAt).getTime();
    if (Number.isNaN(ts) || ts < startBoundMs || ts > endBoundMs) continue;

    const book = bookById.get(String(c.bookId));
    if (!bookMatchesLanguage(book, ruleSnapshot.languageFilter)) continue;
    if (!bookMatchesGenreFilters(book, ruleSnapshot.genreFilters)) continue;

    qualifyingCycles.push(c);
  }

  const targetValue = Math.max(1, Number(ruleSnapshot.targetValue || 1));
  let progressValue;
  const bingoCompletedKeys = [];

  switch (ruleSnapshot.criterionType) {
    case 'minutes': {
      const totalSeconds = qualifyingSessions.reduce(
        (acc, s) => acc + Number(s.activeSeconds || 0),
        0,
      );
      progressValue = Number((totalSeconds / 60).toFixed(2));
      break;
    }

    case 'pages': {
      progressValue = Math.round(
        qualifyingSessions.reduce(
          (acc, s) =>
            s.progressUnit === 'page' ? acc + Math.max(0, Number(s.progressDelta || 0)) : acc,
          0,
        ),
      );
      break;
    }

    case 'sessions': {
      progressValue = qualifyingSessions.length;
      break;
    }

    case 'finished_books': {
      progressValue = qualifyingCycles.length;
      break;
    }

    case 'languages_books': {
      const distinctLangBooks = new Set();
      for (const s of qualifyingSessions) {
        if (s.bookId) distinctLangBooks.add(String(s.bookId));
      }
      for (const c of qualifyingCycles) {
        if (c.bookId) distinctLangBooks.add(String(c.bookId));
      }
      progressValue = distinctLangBooks.size;
      break;
    }

    case 'genres_explored': {
      const genres = new Set();
      for (const s of qualifyingSessions) {
        const book = bookById.get(String(s.bookId));
        for (const g of book?.genres || []) {
          const clean = String(g || '').trim().toLowerCase();
          if (clean) genres.add(clean);
        }
      }
      for (const c of qualifyingCycles) {
        const book = bookById.get(String(c.bookId));
        for (const g of book?.genres || []) {
          const clean = String(g || '').trim().toLowerCase();
          if (clean) genres.add(clean);
        }
      }
      progressValue = genres.size;
      break;
    }

    case 'bingo_lines': {
      const squares = Array.isArray(ruleSnapshot.bingoSquares) ? ruleSnapshot.bingoSquares : [];
      const doneFlags = squares.map((sq) => {
        const done = evaluateBingoSquare(sq, {
          sessions: qualifyingSessions,
          cycles: qualifyingCycles,
          bookById,
        });
        if (done) bingoCompletedKeys.push(sq.key);
        return done;
      });

      if (squares.length >= 9) {
        let lines = 0;
        for (const line of BINGO_LINES_3X3) {
          if (line.every((idx) => Boolean(doneFlags[idx]))) {
            lines += 1;
          }
        }
        progressValue = lines;
      } else {
        progressValue = bingoCompletedKeys.length;
      }
      break;
    }

    default:
      progressValue = 0;
  }

  const progressPercent = Math.min(100, Math.round((progressValue / targetValue) * 100));
  return {
    progressValue,
    targetValue,
    progressPercent,
    completed: progressValue >= targetValue,
    bingoCompletedKeys,
    qualifyingSessionsCount: qualifyingSessions.length,
    effectiveWindowStart: new Date(startBoundMs).toISOString(),
    effectiveWindowEnd: new Date(endBoundMs).toISOString(),
  };
}
