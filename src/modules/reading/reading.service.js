import { AppError } from '../../shared/utils/errors.js';
import { buildPaginationMeta } from '../../shared/utils/response.js';
import { sanitizeAuthor } from '../catalogue/author.model.js';
import { Book, sanitizeBook } from '../catalogue/book.model.js';
import { BookEdition, sanitizeBookEdition } from '../catalogue/bookEdition.model.js';
import { UserBook, sanitizeUserBook } from '../shelves/userBook.model.js';
import { maybePublishCycleCompletedActivity } from '../social/socialActivity.service.js';
import { ReadingCycle, sanitizeReadingCycle } from './readingCycle.model.js';
import { ReadingOutboxEvent } from './readingOutbox.model.js';

function buildEditionSnapshot(edition) {
  if (!edition) {
    return {
      editionId: null,
      title: null,
      format: 'unknown',
      isbn13: null,
      language: null,
      pageCount: null,
      audioDurationSeconds: null,
    };
  }
  return {
    editionId: edition._id,
    title: edition.title ?? null,
    format: edition.format ?? 'unknown',
    isbn13: edition.isbn13 ?? null,
    language: edition.language ?? null,
    pageCount: edition.pageCount ?? null,
    audioDurationSeconds: edition.audioDurationSeconds ?? null,
  };
}

export function resolveCycleBounds({ unit, currentPosition, total, edition }) {
  const pos = Number(currentPosition);
  if (!Number.isFinite(pos) || pos < 0) {
    throw new AppError(400, 'INVALID_PROGRESS', 'Progress position must be a non-negative number.');
  }

  let resolvedTotal = total;
  if (unit === 'percentage') {
    resolvedTotal = 100;
  } else if (resolvedTotal === undefined) {
    if (unit === 'page') {
      resolvedTotal = edition?.pageCount ?? null;
    } else if (unit === 'audio_seconds') {
      resolvedTotal = edition?.audioDurationSeconds ?? null;
    } else {
      resolvedTotal = null;
    }
  }

  if (unit === 'page' && !Number.isInteger(pos)) {
    throw new AppError(400, 'INVALID_PROGRESS', 'Page progress must be a whole page number.');
  }
  if (unit === 'audio_seconds' && !Number.isInteger(pos)) {
    throw new AppError(400, 'INVALID_PROGRESS', 'Audio progress must be in whole seconds.');
  }

  if (resolvedTotal !== null && resolvedTotal !== undefined) {
    const totalNum = Number(resolvedTotal);
    if (!Number.isFinite(totalNum) || totalNum <= 0) {
      throw new AppError(400, 'INVALID_PROGRESS', 'Total length must be greater than zero.');
    }
    if (unit === 'page' && !Number.isInteger(totalNum)) {
      throw new AppError(400, 'INVALID_PROGRESS', 'Total page count must be a whole number.');
    }
    if (unit === 'audio_seconds' && !Number.isInteger(totalNum)) {
      throw new AppError(
        400,
        'INVALID_PROGRESS',
        'Total audio duration must be in whole seconds.',
      );
    }
    if (pos > totalNum) {
      throw new AppError(
        400,
        'INVALID_PROGRESS',
        `Progress position (${pos}) cannot exceed total (${totalNum}).`,
      );
    }
    resolvedTotal = totalNum;
  } else {
    resolvedTotal = null;
  }

  return {
    unit,
    currentPosition: pos,
    total: resolvedTotal,
  };
}

export function createReadingService() {
  async function assertOwnedCycle(userId, cycleId) {
    const cycle = await ReadingCycle.findById(cycleId);
    if (!cycle) {
      throw new AppError(404, 'NOT_FOUND', 'Reading cycle was not found.');
    }
    if (String(cycle.userId) !== String(userId)) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have access to this reading cycle.');
    }
    return cycle;
  }

  async function resolveEditionForBook(bookId, editionId) {
    if (editionId) {
      const edition = await BookEdition.findById(editionId);
      if (!edition) {
        throw new AppError(404, 'NOT_FOUND', 'Selected book edition was not found.');
      }
      if (String(edition.bookId) !== String(bookId)) {
        throw new AppError(
          400,
          'EDITION_BOOK_MISMATCH',
          'Selected edition does not belong to this book.',
        );
      }
      return edition;
    }

    return BookEdition.findOne({ bookId }).sort({ createdAt: 1 });
  }

  async function hydrateCycles(cycles) {
    if (!cycles.length) return [];

    const bookIds = Array.from(new Set(cycles.map((c) => String(c.bookId))));
    const editionIds = Array.from(
      new Set(cycles.map((c) => (c.editionId ? String(c.editionId) : null)).filter(Boolean)),
    );
    const userBookIds = Array.from(new Set(cycles.map((c) => String(c.userBookId))));

    const [books, editions, userBooks] = await Promise.all([
      Book.find({ _id: { $in: bookIds } }).populate('authors'),
      editionIds.length ? BookEdition.find({ _id: { $in: editionIds } }) : [],
      UserBook.find({ _id: { $in: userBookIds } }),
    ]);

    const bookMap = new Map(
      books.map((b) => [String(b._id), sanitizeBook(b, { sanitizeAuthorFn: sanitizeAuthor })]),
    );
    const editionMap = new Map(editions.map((e) => [String(e._id), sanitizeBookEdition(e)]));
    const userBookMap = new Map(userBooks.map((ub) => [String(ub._id), sanitizeUserBook(ub)]));

    return cycles.map((cycle) => {
      const base = sanitizeReadingCycle(cycle);
      return {
        ...base,
        book: bookMap.get(base.bookId) || null,
        edition: base.editionId ? editionMap.get(base.editionId) || null : null,
        userBook: userBookMap.get(base.userBookId) || null,
      };
    });
  }

  async function listCycles(userId, { status, userBookId, bookId, page = 1, limit = 24 } = {}) {
    const filter = { userId };
    if (status) filter.status = status;
    if (userBookId) filter.userBookId = userBookId;
    if (bookId) filter.bookId = bookId;

    const total = await ReadingCycle.countDocuments(filter);
    const cycles = await ReadingCycle.find(filter)
      .sort({ isActive: -1, startedAt: -1, cycleNumber: -1 })
      .skip((page - 1) * limit)
      .limit(limit);

    const hydrated = await hydrateCycles(cycles);
    return {
      cycles: hydrated,
      pagination: buildPaginationMeta({ page, limit, total }),
    };
  }

  async function startCycle(userId, payload) {
    let userBook;
    if (payload.userBookId) {
      userBook = await UserBook.findById(payload.userBookId);
      if (!userBook) {
        throw new AppError(404, 'NOT_FOUND', 'Library book entry was not found.');
      }
      if (String(userBook.userId) !== String(userId)) {
        throw new AppError(403, 'FORBIDDEN', 'You do not have access to this library book.');
      }
    } else {
      const book = await Book.findById(payload.bookId);
      if (!book) {
        throw new AppError(404, 'NOT_FOUND', 'Book was not found.');
      }
      userBook = await UserBook.findOne({ userId, bookId: book._id });
      if (!userBook) {
        const defaultEdition = await resolveEditionForBook(book._id, payload.editionId);
        userBook = await UserBook.create({
          userId,
          bookId: book._id,
          selectedEditionId: defaultEdition?._id ?? null,
          status: 'reading',
        });
      }
    }

    const existingActive = await ReadingCycle.findOne({
      userBookId: userBook._id,
      isActive: true,
    });
    if (existingActive) {
      throw new AppError(
        409,
        'ACTIVE_CYCLE_EXISTS',
        'This book already has an active reading cycle.',
      );
    }

    const edition = await resolveEditionForBook(
      userBook.bookId,
      payload.editionId ?? userBook.selectedEditionId,
    );

    const latestCycle = await ReadingCycle.findOne({ userBookId: userBook._id }).sort({
      cycleNumber: -1,
    });
    const cycleNumber = (latestCycle?.cycleNumber ?? 0) + 1;
    const isReread =
      payload.isReread ?? (cycleNumber > 1 || (userBook.completedCyclesCount ?? 0) > 0);

    let defaultUnit = 'percentage';
    if (edition?.format === 'audiobook') {
      defaultUnit = 'audio_seconds';
    } else if (edition?.pageCount) {
      defaultUnit = 'page';
    }

    const chosenUnit = payload.unit ?? defaultUnit;
    const bounds = resolveCycleBounds({
      unit: chosenUnit,
      currentPosition: payload.currentPosition ?? 0,
      total: payload.total,
      edition,
    });

    const startedAt = payload.startedAt ? new Date(payload.startedAt) : new Date();

    let cycle;
    try {
      cycle = await ReadingCycle.create({
        userId,
        userBookId: userBook._id,
        bookId: userBook.bookId,
        editionId: edition?._id ?? null,
        editionSnapshot: buildEditionSnapshot(edition),
        cycleNumber,
        isReread,
        status: 'active',
        isActive: true,
        unit: bounds.unit,
        currentPosition: bounds.currentPosition,
        total: bounds.total,
        startedAt,
        endedAt: null,
        progressAudit: [],
      });
    } catch (error) {
      if (error?.code === 11000) {
        throw new AppError(
          409,
          'ACTIVE_CYCLE_EXISTS',
          'This book already has an active reading cycle.',
        );
      }
      throw error;
    }

    userBook.status = 'reading';
    userBook.isArchived = false;
    userBook.archivedAt = null;
    if (edition) {
      userBook.selectedEditionId = edition._id;
    }
    await userBook.save();

    const [hydrated] = await hydrateCycles([cycle]);
    return { cycle: hydrated };
  }

  async function updateProgress(userId, cycleId, payload) {
    const cycle = await assertOwnedCycle(userId, cycleId);
    if (!cycle.isActive || cycle.status !== 'active') {
      throw new AppError(
        409,
        'CYCLE_NOT_ACTIVE',
        'Only active reading cycles can record progress updates.',
      );
    }

    const previousPosition = cycle.currentPosition;
    const previousUnit = cycle.unit;
    const previousTotal = cycle.total;
    const previousEditionId = cycle.editionId ? String(cycle.editionId) : null;

    let edition = null;
    let editionChanged = false;
    if (payload.editionId !== undefined) {
      const requestedEditionId = payload.editionId || null;
      if (requestedEditionId !== previousEditionId) {
        edition = requestedEditionId
          ? await resolveEditionForBook(cycle.bookId, requestedEditionId)
          : null;
        editionChanged = true;
      } else if (cycle.editionId) {
        edition = await BookEdition.findById(cycle.editionId);
      }
    } else if (cycle.editionId) {
      edition = await BookEdition.findById(cycle.editionId);
    }

    const nextUnit = payload.unit ?? cycle.unit;
    const unitChanged = nextUnit !== cycle.unit;
    const nextPosition =
      payload.currentPosition !== undefined ? payload.currentPosition : cycle.currentPosition;

    let nextTotal;
    if (payload.total !== undefined) {
      nextTotal = payload.total;
    } else if (unitChanged || editionChanged) {
      nextTotal = undefined;
    } else {
      nextTotal = cycle.total;
    }

    const bounds = resolveCycleBounds({
      unit: nextUnit,
      currentPosition: nextPosition,
      total: nextTotal,
      edition: edition || cycle.editionSnapshot,
    });

    const newEditionId = editionChanged
      ? edition
        ? String(edition._id)
        : null
      : previousEditionId;

    if (editionChanged) {
      cycle.editionId = edition ? edition._id : null;
      cycle.editionSnapshot = buildEditionSnapshot(edition);
      await UserBook.findByIdAndUpdate(cycle.userBookId, {
        selectedEditionId: edition ? edition._id : null,
      });
    }

    cycle.unit = bounds.unit;
    cycle.currentPosition = bounds.currentPosition;
    cycle.total = bounds.total;

    // Record audited correction without generating reading time or XP
    cycle.progressAudit.push({
      previousPosition,
      newPosition: bounds.currentPosition,
      previousUnit,
      newUnit: bounds.unit,
      previousTotal,
      newTotal: bounds.total,
      previousEditionId,
      newEditionId,
      note: payload.note ?? null,
      recordedAt: new Date(),
    });

    await cycle.save();
    const [hydrated] = await hydrateCycles([cycle]);
    return { cycle: hydrated };
  }

  async function finishCycle(userId, cycleId, payload = {}) {
    const cycle = await assertOwnedCycle(userId, cycleId);
    if (!cycle.isActive || cycle.status !== 'active') {
      throw new AppError(409, 'CYCLE_NOT_ACTIVE', 'This reading cycle is not active.');
    }

    const endedAt = payload.endedAt ? new Date(payload.endedAt) : new Date();
    if (endedAt.getTime() < cycle.startedAt.getTime()) {
      throw new AppError(
        400,
        'INVALID_DATE_RANGE',
        'Completion date cannot precede the cycle start date.',
      );
    }

    if (payload.setToTotal !== false) {
      if (cycle.unit === 'percentage') {
        cycle.currentPosition = 100;
        cycle.total = 100;
      } else if (typeof cycle.total === 'number' && cycle.total > 0) {
        cycle.currentPosition = cycle.total;
      }
    }

    cycle.status = 'completed';
    cycle.isActive = false;
    cycle.endedAt = endedAt;
    if (payload.completionNote !== undefined) {
      cycle.completionNote = payload.completionNote;
    }

    await cycle.save();
    await UserBook.findByIdAndUpdate(cycle.userBookId, {
      status: 'completed',
      $inc: { completedCyclesCount: 1 },
    });

    await ReadingOutboxEvent.create({
      eventType: 'ReadingCycleCompleted',
      aggregateType: 'ReadingCycle',
      aggregateId: cycle._id,
      userId,
      occurredAt: endedAt,
      payload: {
        cycleId: String(cycle._id),
        userBookId: String(cycle.userBookId),
        bookId: String(cycle.bookId),
        endedAt: endedAt.toISOString(),
      },
    });

    await maybePublishCycleCompletedActivity(userId, cycle);

    const [hydrated] = await hydrateCycles([cycle]);
    return { cycle: hydrated };
  }

  async function abandonCycle(userId, cycleId, payload = {}) {
    const cycle = await assertOwnedCycle(userId, cycleId);
    if (!cycle.isActive || cycle.status !== 'active') {
      throw new AppError(409, 'CYCLE_NOT_ACTIVE', 'This reading cycle is not active.');
    }

    const endedAt = payload.endedAt ? new Date(payload.endedAt) : new Date();
    if (endedAt.getTime() < cycle.startedAt.getTime()) {
      throw new AppError(
        400,
        'INVALID_DATE_RANGE',
        'Abandon date cannot precede the cycle start date.',
      );
    }

    cycle.status = 'abandoned';
    cycle.isActive = false;
    cycle.endedAt = endedAt;
    if (payload.reason !== undefined) {
      cycle.abandonReason = payload.reason;
    }

    await cycle.save();
    await UserBook.findByIdAndUpdate(cycle.userBookId, {
      status: 'dnf',
    });

    const [hydrated] = await hydrateCycles([cycle]);
    return { cycle: hydrated };
  }

  return {
    listCycles,
    startCycle,
    updateProgress,
    finishCycle,
    abandonCycle,
  };
}
