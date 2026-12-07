import { AppError } from '../../shared/utils/errors.js';
import { buildPaginationMeta } from '../../shared/utils/response.js';
import { Author, sanitizeAuthor } from '../catalogue/author.model.js';
import { Book, sanitizeBook } from '../catalogue/book.model.js';
import { BookEdition, sanitizeBookEdition } from '../catalogue/bookEdition.model.js';
import { ReadingCycle, sanitizeReadingCycle } from '../reading/readingCycle.model.js';
import { ReadingSession } from '../reading/readingSession.model.js';
import { UserBook, sanitizeUserBook } from '../shelves/userBook.model.js';
import {
  MAX_QUOTE_EXCERPT_CHARS,
  dedupeJournalTags,
  sanitizePlainText,
  serializeJournalToCsv,
} from './journalSanitizer.js';
import { Note, sanitizeNote } from './note.model.js';
import { Quote, sanitizeQuote } from './quote.model.js';

function cleanRequiredText(raw, fallbackLabel = '[sanitized text]') {
  const sanitized = sanitizePlainText(raw);
  if (!sanitized && String(raw || '').trim()) {
    return fallbackLabel;
  }
  return sanitized;
}

function cleanOptionalText(raw) {
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  const sanitized = sanitizePlainText(raw);
  return sanitized || null;
}

export function createJournalService() {
  async function assertOwnedRefs(userId, { userBookId, readingCycleId, readingSessionId }) {
    const userBook = await UserBook.findById(userBookId);
    if (!userBook) {
      throw new AppError(404, 'NOT_FOUND', 'Library book entry was not found.');
    }
    if (String(userBook.userId) !== String(userId)) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have access to this library book entry.');
    }

    if (readingCycleId) {
      const cycle = await ReadingCycle.findById(readingCycleId);
      if (!cycle) {
        throw new AppError(404, 'NOT_FOUND', 'Reading cycle was not found.');
      }
      if (String(cycle.userId) !== String(userId)) {
        throw new AppError(403, 'FORBIDDEN', 'You do not have access to this reading cycle.');
      }
      if (String(cycle.userBookId) !== String(userBookId)) {
        throw new AppError(
          400,
          'INVALID_REFERENCE',
          'Reading cycle does not belong to the specified library book.',
        );
      }
    }

    if (readingSessionId) {
      const session = await ReadingSession.findById(readingSessionId);
      if (!session) {
        throw new AppError(404, 'NOT_FOUND', 'Reading session was not found.');
      }
      if (String(session.userId) !== String(userId)) {
        throw new AppError(403, 'FORBIDDEN', 'You do not have access to this reading session.');
      }
      if (String(session.userBookId) !== String(userBookId)) {
        throw new AppError(
          400,
          'INVALID_REFERENCE',
          'Reading session does not belong to the specified library book.',
        );
      }
    }

    return userBook;
  }

  async function hydrateJournalDocs(docs, serializer) {
    if (!docs.length) return [];

    const sanitizedList = docs.map((d) => serializer(d));
    const userBookIds = Array.from(new Set(sanitizedList.map((d) => d.userBookId)));
    const bookIds = Array.from(new Set(sanitizedList.map((d) => d.bookId)));
    const cycleIds = Array.from(
      new Set(sanitizedList.map((d) => d.readingCycleId).filter(Boolean)),
    );
    const sessionIds = Array.from(
      new Set(sanitizedList.map((d) => d.readingSessionId).filter(Boolean)),
    );

    const [userBooks, books, editions, cycles, sessions] = await Promise.all([
      UserBook.find({ _id: { $in: userBookIds } }),
      Book.find({ _id: { $in: bookIds } }).populate('authors'),
      BookEdition.find({ bookId: { $in: bookIds } }).sort({ createdAt: 1 }),
      cycleIds.length ? ReadingCycle.find({ _id: { $in: cycleIds } }) : [],
      sessionIds.length ? ReadingSession.find({ _id: { $in: sessionIds } }) : [],
    ]);

    const userBookMap = new Map(userBooks.map((ub) => [String(ub._id), sanitizeUserBook(ub)]));
    const bookMap = new Map(
      books.map((b) => [String(b._id), sanitizeBook(b, { sanitizeAuthorFn: sanitizeAuthor })]),
    );
    const editionById = new Map();
    const fallbackEditionByBook = new Map();
    for (const ed of editions) {
      const cleanEd = sanitizeBookEdition(ed);
      editionById.set(cleanEd.id, cleanEd);
      if (!fallbackEditionByBook.has(cleanEd.bookId)) {
        fallbackEditionByBook.set(cleanEd.bookId, cleanEd);
      }
    }
    const cycleMap = new Map(cycles.map((c) => [String(c._id), sanitizeReadingCycle(c)]));
    const sessionMap = new Map(
      sessions.map((s) => [
        String(s._id),
        {
          id: String(s._id),
          startedAt: s.startedAt instanceof Date ? s.startedAt.toISOString() : s.startedAt,
          endedAt: s.endedAt instanceof Date ? s.endedAt.toISOString() : s.endedAt,
          durationSeconds: s.durationSeconds ?? 0,
        },
      ]),
    );

    // Ensure Author model remains registered even if no books matched populate
    void Author;

    return sanitizedList.map((entry) => {
      const ub = userBookMap.get(entry.userBookId) || null;
      const edition =
        (ub?.selectedEditionId && editionById.get(ub.selectedEditionId)) ||
        fallbackEditionByBook.get(entry.bookId) ||
        null;

      return {
        ...entry,
        book: bookMap.get(entry.bookId) || null,
        edition,
        userBook: ub ? { id: ub.id, status: ub.status } : null,
        readingCycle: entry.readingCycleId ? cycleMap.get(entry.readingCycleId) || null : null,
        readingSession: entry.readingSessionId
          ? sessionMap.get(entry.readingSessionId) || null
          : null,
      };
    });
  }

  function applyJournalFilters(hydratedItems, query = {}) {
    let filtered = hydratedItems;

    if (query.tag) {
      const needleTag = query.tag.trim().toLowerCase();
      filtered = filtered.filter((item) =>
        (item.tags || []).some((t) => t.toLowerCase() === needleTag),
      );
    }

    if (query.q) {
      const needle = query.q.trim().toLowerCase();
      filtered = filtered.filter((item) => {
        const haystacks = [
          item.title,
          item.content,
          item.excerpt,
          item.personalNote,
          item.chapter,
          item.book?.title,
          ...(item.book?.authors || []).map((a) => a.name),
          ...(item.tags || []),
        ];
        return haystacks.some((h) => h && String(h).toLowerCase().includes(needle));
      });
    }

    return filtered;
  }

  async function createNote(userId, payload) {
    const userBook = await assertOwnedRefs(userId, {
      userBookId: payload.userBookId,
      readingCycleId: payload.readingCycleId,
      readingSessionId: payload.readingSessionId,
    });

    const content = cleanRequiredText(payload.content, '[sanitized note]');
    if (!content) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Note content cannot be empty.');
    }

    const doc = await Note.create({
      userId,
      userBookId: userBook._id,
      bookId: userBook.bookId,
      readingCycleId: payload.readingCycleId || null,
      readingSessionId: payload.readingSessionId || null,
      noteType: payload.noteType || 'note',
      title: cleanOptionalText(payload.title) ?? null,
      content,
      chapter: cleanOptionalText(payload.chapter) ?? null,
      page: payload.page ?? null,
      tags: dedupeJournalTags(payload.tags),
      visibility: payload.visibility || 'private',
    });

    const [hydrated] = await hydrateJournalDocs([doc], sanitizeNote);
    return { note: hydrated };
  }

  async function listNotes(userId, query = {}) {
    const mongoFilter = { userId };
    if (query.userBookId) mongoFilter.userBookId = query.userBookId;
    if (query.bookId) mongoFilter.bookId = query.bookId;
    if (query.readingCycleId) mongoFilter.readingCycleId = query.readingCycleId;
    if (query.readingSessionId) mongoFilter.readingSessionId = query.readingSessionId;
    if (query.noteType) mongoFilter.noteType = query.noteType;
    if (query.visibility) mongoFilter.visibility = query.visibility;

    const docs = await Note.find(mongoFilter).sort({ createdAt: -1 });
    const hydrated = await hydrateJournalDocs(docs, sanitizeNote);
    const filtered = applyJournalFilters(hydrated, query);

    const page = query.page || 1;
    const limit = query.limit || 24;
    const total = filtered.length;
    const start = (page - 1) * limit;
    const items = filtered.slice(start, start + limit);

    return {
      notes: items,
      pagination: buildPaginationMeta({ page, limit, total }),
    };
  }

  async function getNoteById(viewerId, noteId) {
    const doc = await Note.findById(noteId);
    if (!doc) {
      throw new AppError(404, 'NOT_FOUND', 'Journal note was not found.');
    }
    if (doc.visibility === 'private' && String(doc.userId) !== String(viewerId)) {
      throw new AppError(403, 'FORBIDDEN', 'This note is private.');
    }
    const [hydrated] = await hydrateJournalDocs([doc], sanitizeNote);
    return { note: hydrated };
  }

  async function updateNote(userId, noteId, updates) {
    const doc = await Note.findById(noteId);
    if (!doc) {
      throw new AppError(404, 'NOT_FOUND', 'Journal note was not found.');
    }
    if (String(doc.userId) !== String(userId)) {
      throw new AppError(403, 'FORBIDDEN', 'You can only edit your own journal notes.');
    }

    if (updates.readingCycleId !== undefined || updates.readingSessionId !== undefined) {
      await assertOwnedRefs(userId, {
        userBookId: String(doc.userBookId),
        readingCycleId:
          updates.readingCycleId !== undefined ? updates.readingCycleId : doc.readingCycleId,
        readingSessionId:
          updates.readingSessionId !== undefined ? updates.readingSessionId : doc.readingSessionId,
      });
    }

    if (updates.readingCycleId !== undefined) doc.readingCycleId = updates.readingCycleId || null;
    if (updates.readingSessionId !== undefined) {
      doc.readingSessionId = updates.readingSessionId || null;
    }
    if (updates.noteType !== undefined) doc.noteType = updates.noteType;
    if (updates.title !== undefined) doc.title = cleanOptionalText(updates.title);
    if (updates.content !== undefined) {
      const nextContent = cleanRequiredText(updates.content, '[sanitized note]');
      if (!nextContent) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Note content cannot be empty.');
      }
      doc.content = nextContent;
    }
    if (updates.chapter !== undefined) doc.chapter = cleanOptionalText(updates.chapter);
    if (updates.page !== undefined) doc.page = updates.page;
    if (updates.tags !== undefined) doc.tags = dedupeJournalTags(updates.tags);
    if (updates.visibility !== undefined) doc.visibility = updates.visibility;

    await doc.save();
    const [hydrated] = await hydrateJournalDocs([doc], sanitizeNote);
    return { note: hydrated };
  }

  async function deleteNote(userId, noteId) {
    const doc = await Note.findById(noteId);
    if (!doc) {
      throw new AppError(404, 'NOT_FOUND', 'Journal note was not found.');
    }
    if (String(doc.userId) !== String(userId)) {
      throw new AppError(403, 'FORBIDDEN', 'You can only delete your own journal notes.');
    }
    await Note.deleteOne({ _id: doc._id });
    return { deletedId: String(doc._id) };
  }

  function validateShortExcerpt(rawExcerpt) {
    const cleaned = cleanRequiredText(rawExcerpt, '[sanitized excerpt]');
    if (!cleaned) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Quote excerpt cannot be empty.');
    }
    if (cleaned.length > MAX_QUOTE_EXCERPT_CHARS) {
      throw new AppError(
        400,
        'EXCERPT_TOO_LONG',
        `Quote excerpts are limited to ${MAX_QUOTE_EXCERPT_CHARS} characters to allow short permitted excerpts without bulk copyrighted text reproduction.`,
      );
    }
    return cleaned;
  }

  async function createQuote(userId, payload) {
    const userBook = await assertOwnedRefs(userId, {
      userBookId: payload.userBookId,
      readingCycleId: payload.readingCycleId,
      readingSessionId: payload.readingSessionId,
    });

    const excerpt = validateShortExcerpt(payload.excerpt);
    const doc = await Quote.create({
      userId,
      userBookId: userBook._id,
      bookId: userBook.bookId,
      readingCycleId: payload.readingCycleId || null,
      readingSessionId: payload.readingSessionId || null,
      excerpt,
      personalNote: cleanOptionalText(payload.personalNote) ?? null,
      chapter: cleanOptionalText(payload.chapter) ?? null,
      page: payload.page ?? null,
      tags: dedupeJournalTags(payload.tags),
      cardTheme: payload.cardTheme || 'cozy_plaster',
      visibility: payload.visibility || 'private',
    });

    const [hydrated] = await hydrateJournalDocs([doc], sanitizeQuote);
    return { quote: hydrated };
  }

  async function listQuotes(userId, query = {}) {
    const mongoFilter = { userId };
    if (query.userBookId) mongoFilter.userBookId = query.userBookId;
    if (query.bookId) mongoFilter.bookId = query.bookId;
    if (query.readingCycleId) mongoFilter.readingCycleId = query.readingCycleId;
    if (query.readingSessionId) mongoFilter.readingSessionId = query.readingSessionId;
    if (query.visibility) mongoFilter.visibility = query.visibility;

    const docs = await Quote.find(mongoFilter).sort({ createdAt: -1 });
    const hydrated = await hydrateJournalDocs(docs, sanitizeQuote);
    const filtered = applyJournalFilters(hydrated, query);

    const page = query.page || 1;
    const limit = query.limit || 24;
    const total = filtered.length;
    const start = (page - 1) * limit;
    const items = filtered.slice(start, start + limit);

    return {
      quotes: items,
      pagination: buildPaginationMeta({ page, limit, total }),
    };
  }

  async function getQuoteById(viewerId, quoteId) {
    const doc = await Quote.findById(quoteId);
    if (!doc) {
      throw new AppError(404, 'NOT_FOUND', 'Quote was not found.');
    }
    if (doc.visibility === 'private' && String(doc.userId) !== String(viewerId)) {
      throw new AppError(403, 'FORBIDDEN', 'This quote is private.');
    }
    const [hydrated] = await hydrateJournalDocs([doc], sanitizeQuote);
    return { quote: hydrated };
  }

  async function updateQuote(userId, quoteId, updates) {
    const doc = await Quote.findById(quoteId);
    if (!doc) {
      throw new AppError(404, 'NOT_FOUND', 'Quote was not found.');
    }
    if (String(doc.userId) !== String(userId)) {
      throw new AppError(403, 'FORBIDDEN', 'You can only edit your own quotes.');
    }

    if (updates.readingCycleId !== undefined || updates.readingSessionId !== undefined) {
      await assertOwnedRefs(userId, {
        userBookId: String(doc.userBookId),
        readingCycleId:
          updates.readingCycleId !== undefined ? updates.readingCycleId : doc.readingCycleId,
        readingSessionId:
          updates.readingSessionId !== undefined ? updates.readingSessionId : doc.readingSessionId,
      });
    }

    if (updates.readingCycleId !== undefined) doc.readingCycleId = updates.readingCycleId || null;
    if (updates.readingSessionId !== undefined) {
      doc.readingSessionId = updates.readingSessionId || null;
    }
    if (updates.excerpt !== undefined) doc.excerpt = validateShortExcerpt(updates.excerpt);
    if (updates.personalNote !== undefined) {
      doc.personalNote = cleanOptionalText(updates.personalNote);
    }
    if (updates.chapter !== undefined) doc.chapter = cleanOptionalText(updates.chapter);
    if (updates.page !== undefined) doc.page = updates.page;
    if (updates.tags !== undefined) doc.tags = dedupeJournalTags(updates.tags);
    if (updates.cardTheme !== undefined) doc.cardTheme = updates.cardTheme;
    if (updates.visibility !== undefined) doc.visibility = updates.visibility;

    await doc.save();
    const [hydrated] = await hydrateJournalDocs([doc], sanitizeQuote);
    return { quote: hydrated };
  }

  async function deleteQuote(userId, quoteId) {
    const doc = await Quote.findById(quoteId);
    if (!doc) {
      throw new AppError(404, 'NOT_FOUND', 'Quote was not found.');
    }
    if (String(doc.userId) !== String(userId)) {
      throw new AppError(403, 'FORBIDDEN', 'You can only delete your own quotes.');
    }
    await Quote.deleteOne({ _id: doc._id });
    return { deletedId: String(doc._id) };
  }

  async function exportJournal(userId, query = {}) {
    const filter = { userId };
    if (query.userBookId) filter.userBookId = query.userBookId;
    if (query.visibility) filter.visibility = query.visibility;

    const includeNotes = query.include !== 'quotes';
    const includeQuotes = query.include !== 'notes';

    const [noteDocs, quoteDocs] = await Promise.all([
      includeNotes ? Note.find(filter).sort({ createdAt: -1 }).limit(2000) : [],
      includeQuotes ? Quote.find(filter).sort({ createdAt: -1 }).limit(2000) : [],
    ]);

    const [notes, quotes] = await Promise.all([
      hydrateJournalDocs(noteDocs, sanitizeNote),
      hydrateJournalDocs(quoteDocs, sanitizeQuote),
    ]);

    if (query.format === 'csv') {
      return {
        contentType: 'text/csv',
        csv: serializeJournalToCsv({ notes, quotes }),
      };
    }

    return {
      contentType: 'application/json',
      exportedAt: new Date().toISOString(),
      notes,
      quotes,
    };
  }

  return {
    createNote,
    listNotes,
    getNoteById,
    updateNote,
    deleteNote,
    createQuote,
    listQuotes,
    getQuoteById,
    updateQuote,
    deleteQuote,
    exportJournal,
  };
}
