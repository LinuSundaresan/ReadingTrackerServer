import { Book } from '../catalogue/book.model.js';
import { Note } from '../journal/note.model.js';
import { LibraryItem } from '../physicalLibrary/libraryItem.model.js';
import { formatLocalCalendarDate } from '../reading/sessionTime.js';
import { computeStreaks } from '../stats/streakUtils.js';

export async function computeCanonicalAchievementMetrics(
  userId,
  {
    dailyStats = [],
    completedCycles = [],
    activeSessions = [],
    timezone = 'UTC',
    streakThresholdMinutes = 5,
    mongoSession = null,
  } = {},
) {
  const todayLocal = formatLocalCalendarDate(new Date(), timezone);
  const streaks = computeStreaks(dailyStats, {
    thresholdMinutes: streakThresholdMinutes,
    todayLocal,
  });

  let totalActiveSeconds = 0;
  for (const row of dailyStats) {
    totalActiveSeconds += Number(row.activeSeconds || 0);
  }
  const readingHours = Number((totalActiveSeconds / 3600).toFixed(2));

  const touchedBookIds = Array.from(
    new Set([
      ...completedCycles.map((c) => String(c.bookId)),
      ...activeSessions.filter((s) => Number(s.activeSeconds || 0) > 0).map((s) => String(s.bookId)),
    ]),
  );

  const books = touchedBookIds.length
    ? await Book.find({ _id: { $in: touchedBookIds } }).select('genres').session(mongoSession)
    : [];
  const ownedCopies = await LibraryItem.countDocuments({
    ownerId: userId,
    ownershipType: 'owned',
  }).session(mongoSession);
  const notesWritten = await Note.countDocuments({ userId }).session(mongoSession);

  const genreSet = new Set();
  for (const book of books) {
    for (const g of book.genres || []) {
      const clean = String(g || '').trim().toLowerCase();
      if (clean) genreSet.add(clean);
    }
  }

  return {
    completed_books: completedCycles.length,
    longest_streak: streaks.longestStreak || 0,
    current_streak: streaks.currentStreak || 0,
    reading_hours: readingHours,
    distinct_genres: genreSet.size,
    owned_copies: ownedCopies,
    notes_written: notesWritten,
  };
}
