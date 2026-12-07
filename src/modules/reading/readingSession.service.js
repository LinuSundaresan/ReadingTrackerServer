import { runInTransaction } from '../../config/db.js';
import { AppError } from '../../shared/utils/errors.js';
import { buildPaginationMeta } from '../../shared/utils/response.js';
import { sanitizeAuthor } from '../catalogue/author.model.js';
import { Book, sanitizeBook } from '../catalogue/book.model.js';
import { BookEdition, sanitizeBookEdition } from '../catalogue/bookEdition.model.js';
import { UserBook } from '../shelves/userBook.model.js';
import { maybePublishCycleCompletedActivity } from '../social/socialActivity.service.js';
import { User } from '../users/user.model.js';
import { resolveCycleBounds } from './reading.service.js';
import { ReadingCycle, sanitizeReadingCycle } from './readingCycle.model.js';
import { ReadingOutboxEvent } from './readingOutbox.model.js';
import { ReadingSession, sanitizeReadingSession } from './readingSession.model.js';
import { formatLocalCalendarDate, splitSegmentsByLocalDay } from './sessionTime.js';

export function createReadingSessionService() {
  async function assertOwnedCycle(userId, cycleId, { session = null } = {}) {
    const query = ReadingCycle.findById(cycleId);
    if (session) query.session(session);
    const cycle = await query;
    if (!cycle) {
      throw new AppError(404, 'NOT_FOUND', 'Reading cycle was not found.');
    }
    if (String(cycle.userId) !== String(userId)) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have access to this reading cycle.');
    }
    return cycle;
  }

  async function assertOwnedSession(userId, sessionId, { session = null } = {}) {
    const query = ReadingSession.findById(sessionId);
    if (session) query.session(session);
    const doc = await query;
    if (!doc || doc.isDeleted) {
      throw new AppError(404, 'NOT_FOUND', 'Reading session was not found.');
    }
    if (String(doc.userId) !== String(userId)) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have access to this reading session.');
    }
    return doc;
  }

  async function resolveUserTimezone(userId, explicitTimezone) {
    if (explicitTimezone) return explicitTimezone;
    const user = await User.findById(userId).select('preferences.timezone');
    return user?.preferences?.timezone || 'UTC';
  }

  async function hydrateSessions(docs) {
    if (!docs.length) return [];

    const bookIds = Array.from(new Set(docs.map((d) => String(d.bookId))));
    const cycleIds = Array.from(new Set(docs.map((d) => String(d.cycleId))));
    const editionIds = Array.from(
      new Set(docs.map((d) => (d.editionId ? String(d.editionId) : null)).filter(Boolean)),
    );

    const [books, cycles, editions] = await Promise.all([
      Book.find({ _id: { $in: bookIds } }).populate('authors'),
      ReadingCycle.find({ _id: { $in: cycleIds } }),
      editionIds.length ? BookEdition.find({ _id: { $in: editionIds } }) : [],
    ]);

    const bookMap = new Map(
      books.map((b) => [String(b._id), sanitizeBook(b, { sanitizeAuthorFn: sanitizeAuthor })]),
    );
    const cycleMap = new Map(cycles.map((c) => [String(c._id), sanitizeReadingCycle(c)]));
    const editionMap = new Map(editions.map((e) => [String(e._id), sanitizeBookEdition(e)]));

    return docs.map((doc) => {
      const base = sanitizeReadingSession(doc);
      return {
        ...base,
        book: bookMap.get(base.bookId) || null,
        cycle: cycleMap.get(base.cycleId) || null,
        edition: base.editionId ? editionMap.get(base.editionId) || null : null,
      };
    });
  }

  function assertExpectedVersion(doc, expectedVersion) {
    if (expectedVersion !== undefined && Number(expectedVersion) !== Number(doc.version)) {
      throw new AppError(
        409,
        'CONCURRENT_MODIFICATION',
        'Timer state changed in another tab or device. Refresh to load the latest timer state.',
      );
    }
  }

  async function getActiveSession(userId) {
    const active = await ReadingSession.findOne({ userId, isOpen: true, isDeleted: false });
    if (!active) return { session: null };
    const [hydrated] = await hydrateSessions([active]);
    return { session: hydrated };
  }

  async function listSessions(
    userId,
    { cycleId, status, includeDeleted = 'false', page = 1, limit = 24 } = {},
  ) {
    const filter = { userId };
    if (includeDeleted !== 'true') {
      filter.isDeleted = false;
    }
    if (cycleId) filter.cycleId = cycleId;
    if (status) filter.status = status;

    const total = await ReadingSession.countDocuments(filter);
    const docs = await ReadingSession.find(filter)
      .sort({ startedAt: -1, createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit);

    const hydrated = await hydrateSessions(docs);
    return {
      sessions: hydrated,
      pagination: buildPaginationMeta({ page, limit, total }),
    };
  }

  async function startSession(userId, payload) {
    const cycle = await assertOwnedCycle(userId, payload.cycleId);
    if (!cycle.isActive || cycle.status !== 'active') {
      throw new AppError(
        409,
        'CYCLE_NOT_ACTIVE',
        'Timers can only be started on an active reading cycle.',
      );
    }

    const existingOpen = await ReadingSession.findOne({ userId, isOpen: true, isDeleted: false });
    if (existingOpen) {
      throw new AppError(
        409,
        'OPEN_SESSION_EXISTS',
        'An active or paused timer is already running. Finish or cancel it before starting another.',
      );
    }

    const timezone = await resolveUserTimezone(userId, payload.timezone);
    const startedAt = payload.startedAt ? new Date(payload.startedAt) : new Date();

    let created;
    try {
      created = await ReadingSession.create({
        userId,
        cycleId: cycle._id,
        userBookId: cycle.userBookId,
        bookId: cycle.bookId,
        editionId: cycle.editionId,
        status: 'active',
        isOpen: true,
        isManual: false,
        startedAt,
        activeSegmentStartedAt: startedAt,
        pausedAt: null,
        endedAt: null,
        accumulatedActiveSeconds: 0,
        activeSeconds: 0,
        activeSegments: [],
        timezone,
        progressStart: cycle.currentPosition,
        progressUnit: cycle.unit,
        mode: payload.mode,
        pomodoroConfig: payload.pomodoroConfig,
        ambientSound: payload.ambientSound,
        isMuted: payload.isMuted,
        note: payload.note ?? null,
        version: 1,
      });
    } catch (error) {
      if (error?.code === 11000) {
        throw new AppError(
          409,
          'OPEN_SESSION_EXISTS',
          'An active or paused timer is already running.',
        );
      }
      throw error;
    }

    const [hydrated] = await hydrateSessions([created]);
    return { session: hydrated };
  }

  async function pauseSession(userId, sessionId, payload = {}) {
    const doc = await assertOwnedSession(userId, sessionId);
    assertExpectedVersion(doc, payload.expectedVersion);

    if (doc.status !== 'active' || !doc.activeSegmentStartedAt) {
      throw new AppError(409, 'INVALID_STATE_TRANSITION', 'Only an active timer can be paused.');
    }

    const pausedAt = payload.at ? new Date(payload.at) : new Date();
    const segStart = new Date(doc.activeSegmentStartedAt);
    if (pausedAt.getTime() < segStart.getTime()) {
      throw new AppError(400, 'INVALID_TIMESTAMP', 'Pause time cannot precede segment start.');
    }

    const updatedSegments = [
      ...(doc.activeSegments || []),
      { startedAt: segStart, endedAt: pausedAt },
    ];
    const { totalSeconds } = splitSegmentsByLocalDay(updatedSegments, doc.timezone || 'UTC');

    const updated = await ReadingSession.findOneAndUpdate(
      { _id: doc._id, userId, status: 'active', version: doc.version },
      {
        $set: {
          status: 'paused',
          pausedAt,
          activeSegmentStartedAt: null,
          activeSegments: updatedSegments,
          accumulatedActiveSeconds: totalSeconds,
          activeSeconds: totalSeconds,
          ...(payload.ambientSound !== undefined ? { ambientSound: payload.ambientSound } : {}),
          ...(payload.isMuted !== undefined ? { isMuted: payload.isMuted } : {}),
        },
        $inc: { version: 1 },
      },
      { returnDocument: 'after' },
    );

    if (!updated) {
      throw new AppError(
        409,
        'CONCURRENT_MODIFICATION',
        'Timer state changed concurrently. Refresh to continue.',
      );
    }

    const [hydrated] = await hydrateSessions([updated]);
    return { session: hydrated };
  }

  async function resumeSession(userId, sessionId, payload = {}) {
    const doc = await assertOwnedSession(userId, sessionId);
    assertExpectedVersion(doc, payload.expectedVersion);

    if (doc.status !== 'paused') {
      throw new AppError(409, 'INVALID_STATE_TRANSITION', 'Only a paused timer can be resumed.');
    }

    const resumedAt = payload.at ? new Date(payload.at) : new Date();
    if (doc.pausedAt && resumedAt.getTime() < new Date(doc.pausedAt).getTime()) {
      throw new AppError(400, 'INVALID_TIMESTAMP', 'Resume time cannot precede pause time.');
    }

    const updated = await ReadingSession.findOneAndUpdate(
      { _id: doc._id, userId, status: 'paused', version: doc.version },
      {
        $set: {
          status: 'active',
          activeSegmentStartedAt: resumedAt,
          pausedAt: null,
          ...(payload.ambientSound !== undefined ? { ambientSound: payload.ambientSound } : {}),
          ...(payload.isMuted !== undefined ? { isMuted: payload.isMuted } : {}),
        },
        $inc: { version: 1 },
      },
      { returnDocument: 'after' },
    );

    if (!updated) {
      throw new AppError(
        409,
        'CONCURRENT_MODIFICATION',
        'Timer state changed concurrently. Refresh to continue.',
      );
    }

    const [hydrated] = await hydrateSessions([updated]);
    return { session: hydrated };
  }

  async function cancelSession(userId, sessionId, payload = {}) {
    const doc = await assertOwnedSession(userId, sessionId);
    assertExpectedVersion(doc, payload.expectedVersion);

    if (!doc.isOpen || (doc.status !== 'active' && doc.status !== 'paused')) {
      throw new AppError(
        409,
        'INVALID_STATE_TRANSITION',
        'Only an open active or paused timer can be cancelled.',
      );
    }

    const cancelledAt = payload.at ? new Date(payload.at) : new Date();
    const updated = await ReadingSession.findOneAndUpdate(
      { _id: doc._id, userId, isOpen: true, version: doc.version },
      {
        $set: {
          status: 'cancelled',
          isOpen: false,
          endedAt: cancelledAt,
          activeSegmentStartedAt: null,
          pausedAt: null,
        },
        $inc: { version: 1 },
      },
      { returnDocument: 'after' },
    );

    if (!updated) {
      throw new AppError(
        409,
        'CONCURRENT_MODIFICATION',
        'Timer state changed concurrently. Refresh to continue.',
      );
    }

    const [hydrated] = await hydrateSessions([updated]);
    return { session: hydrated };
  }

  async function applyCycleFinishAndProgress({
    userId,
    cycle,
    endedAt,
    timezone,
    totalSeconds,
    dailyBuckets,
    payload,
    sessionDoc,
    idempotencyKey,
    mongoSession,
  }) {
    const edition = cycle.editionId
      ? await BookEdition.findById(cycle.editionId).session(mongoSession)
      : null;

    const prevPos = cycle.currentPosition;
    const prevUnit = cycle.unit;
    const prevTotal = cycle.total;
    const nextUnit = payload.unit ?? cycle.unit;
    const nextPos = payload.endPosition !== undefined ? payload.endPosition : cycle.currentPosition;

    let nextTotal;
    if (payload.total !== undefined) {
      nextTotal = payload.total;
    } else if (nextUnit !== cycle.unit) {
      nextTotal = undefined;
    } else {
      nextTotal = cycle.total;
    }

    const bounds = resolveCycleBounds({
      unit: nextUnit,
      currentPosition: nextPos,
      total: nextTotal,
      edition: edition || cycle.editionSnapshot,
    });

    const progressChanged =
      bounds.currentPosition !== prevPos ||
      bounds.unit !== prevUnit ||
      bounds.total !== prevTotal;

    cycle.unit = bounds.unit;
    cycle.currentPosition = bounds.currentPosition;
    cycle.total = bounds.total;

    if (progressChanged) {
      cycle.progressAudit.push({
        previousPosition: prevPos,
        newPosition: bounds.currentPosition,
        previousUnit: prevUnit,
        newUnit: bounds.unit,
        previousTotal: prevTotal,
        newTotal: bounds.total,
        previousEditionId: cycle.editionId ? String(cycle.editionId) : null,
        newEditionId: cycle.editionId ? String(cycle.editionId) : null,
        note: payload.note ? `Session finish: ${payload.note}` : 'Timer session completed',
        recordedAt: endedAt,
      });
    }

    if (payload.markCycleCompleted) {
      if (cycle.unit === 'percentage') {
        cycle.currentPosition = 100;
        cycle.total = 100;
      } else if (typeof cycle.total === 'number' && cycle.total > 0 && payload.endPosition === undefined) {
        cycle.currentPosition = cycle.total;
      }
      cycle.status = 'completed';
      cycle.isActive = false;
      cycle.endedAt = endedAt;
      await UserBook.findByIdAndUpdate(
        cycle.userBookId,
        { status: 'completed', $inc: { completedCyclesCount: 1 } },
        { session: mongoSession },
      );
    }

    await cycle.save({ session: mongoSession });

    const progressDelta =
      bounds.unit === prevUnit ? Math.max(0, bounds.currentPosition - prevPos) : bounds.currentPosition;
    const finishCalendarDate = formatLocalCalendarDate(endedAt, timezone);

    sessionDoc.progressStart = prevPos;
    sessionDoc.progressEnd = cycle.currentPosition;
    sessionDoc.progressDelta = progressDelta;
    sessionDoc.progressUnit = cycle.unit;
    sessionDoc.progressAttributedDate = finishCalendarDate;
    sessionDoc.finishIdempotencyKey = idempotencyKey;

    await sessionDoc.save({ session: mongoSession });

    await ReadingOutboxEvent.create(
      [
        {
          eventType: 'ReadingSessionCompleted',
          aggregateType: 'ReadingSession',
          aggregateId: sessionDoc._id,
          userId,
          idempotencyKey,
          occurredAt: endedAt,
          payload: {
            sessionId: String(sessionDoc._id),
            cycleId: String(cycle._id),
            bookId: String(cycle.bookId),
            activeSeconds: totalSeconds,
            timezone,
            dailyBuckets,
            progressDelta,
            progressUnit: cycle.unit,
            progressAttributedDate: finishCalendarDate,
            markCycleCompleted: Boolean(payload.markCycleCompleted),
          },
        },
      ],
      { session: mongoSession },
    );
  }

  async function finishSession(userId, sessionId, payload) {
    // Check idempotency key first across user's completed sessions
    const idempotentExisting = await ReadingSession.findOne({
      userId,
      finishIdempotencyKey: payload.idempotencyKey,
      isDeleted: false,
    });
    if (idempotentExisting) {
      const [hydratedSession] = await hydrateSessions([idempotentExisting]);
      return {
        session: hydratedSession,
        cycle: hydratedSession.cycle,
        idempotentReplay: true,
      };
    }

    const existing = await assertOwnedSession(userId, sessionId);
    assertExpectedVersion(existing, payload.expectedVersion);

    if (!existing.isOpen) {
      throw new AppError(
        409,
        'SESSION_NOT_OPEN',
        'This reading session has already been completed or cancelled.',
      );
    }

    // Ensure collections and indexes exist before entering a MongoDB transaction
    await Promise.all([
      ReadingCycle.createCollection().catch(() => {}),
      ReadingSession.createCollection().catch(() => {}),
      ReadingOutboxEvent.createCollection().catch(() => {}),
    ]);

    const result = await runInTransaction(async (mongoSession) => {
      const lockedSession = await ReadingSession.findOne({
        _id: existing._id,
        userId,
        isOpen: true,
        version: existing.version,
      }).session(mongoSession);

      if (!lockedSession) {
        const replay = await ReadingSession.findOne({
          userId,
          finishIdempotencyKey: payload.idempotencyKey,
        }).session(mongoSession);
        if (replay) {
          return { sessionDoc: replay, cycleDoc: null, idempotentReplay: true };
        }
        throw new AppError(
          409,
          'CONCURRENT_MODIFICATION',
          'Timer state changed concurrently. Refresh to load the latest state.',
        );
      }

      const endedAt = payload.endedAt ? new Date(payload.endedAt) : new Date();
      if (endedAt.getTime() < new Date(lockedSession.startedAt).getTime()) {
        throw new AppError(
          400,
          'INVALID_TIMESTAMP',
          'Completion timestamp cannot precede session start.',
        );
      }

      const finalSegments = [...(lockedSession.activeSegments || [])];
      if (lockedSession.status === 'active' && lockedSession.activeSegmentStartedAt) {
        const segStart = new Date(lockedSession.activeSegmentStartedAt);
        if (endedAt.getTime() < segStart.getTime()) {
          throw new AppError(
            400,
            'INVALID_TIMESTAMP',
            'Completion timestamp cannot precede active segment start.',
          );
        }
        finalSegments.push({ startedAt: segStart, endedAt });
      }

      const timezone = lockedSession.timezone || 'UTC';
      const { totalSeconds, dailyBuckets } = splitSegmentsByLocalDay(finalSegments, timezone);

      const cycle = await assertOwnedCycle(userId, lockedSession.cycleId, {
        session: mongoSession,
      });
      if (!cycle.isActive || cycle.status !== 'active') {
        throw new AppError(
          409,
          'CYCLE_NOT_ACTIVE',
          'Cannot finish a session against an inactive reading cycle.',
        );
      }

      lockedSession.status = 'completed';
      lockedSession.isOpen = false;
      lockedSession.activeSegmentStartedAt = null;
      lockedSession.pausedAt = null;
      lockedSession.endedAt = endedAt;
      lockedSession.activeSegments = finalSegments;
      lockedSession.accumulatedActiveSeconds = totalSeconds;
      lockedSession.activeSeconds = totalSeconds;
      lockedSession.dailyBuckets = dailyBuckets;
      lockedSession.version = lockedSession.version + 1;

      if (payload.mood !== undefined) lockedSession.mood = payload.mood;
      if (payload.note !== undefined) lockedSession.note = payload.note;
      if (payload.ambientSound !== undefined) lockedSession.ambientSound = payload.ambientSound;
      if (payload.isMuted !== undefined) lockedSession.isMuted = payload.isMuted;

      await applyCycleFinishAndProgress({
        userId,
        cycle,
        endedAt,
        timezone,
        totalSeconds,
        dailyBuckets,
        payload,
        sessionDoc: lockedSession,
        idempotencyKey: payload.idempotencyKey,
        mongoSession,
      });

      return { sessionDoc: lockedSession, cycleDoc: cycle, idempotentReplay: false };
    });

    if (payload.markCycleCompleted && !result.idempotentReplay && result.cycleDoc) {
      await maybePublishCycleCompletedActivity(userId, result.cycleDoc);
    }

    const [hydratedSession] = await hydrateSessions([result.sessionDoc]);
    return {
      session: hydratedSession,
      cycle: hydratedSession.cycle,
      idempotentReplay: result.idempotentReplay,
    };
  }

  function normalizeOfflineSegments(startedAt, endedAt, rawSegments) {
    if (!Array.isArray(rawSegments) || rawSegments.length === 0) {
      return [{ startedAt, endedAt }];
    }
    const normalized = rawSegments.map((seg) => {
      const segStart = new Date(seg.startedAt);
      const segEnd = new Date(seg.endedAt);
      if (segEnd.getTime() < segStart.getTime()) {
        throw new AppError(400, 'INVALID_TIMESTAMP', 'Segment end time cannot precede segment start time.');
      }
      if (segStart.getTime() < startedAt.getTime() || segEnd.getTime() > endedAt.getTime()) {
        throw new AppError(
          400,
          'INVALID_TIMESTAMP',
          'Offline session segments must fall within session start and end timestamps.',
        );
      }
      return { startedAt: segStart, endedAt: segEnd };
    });
    return normalized;
  }

  async function syncOfflineSession(userId, payload) {
    const idempotentExisting = await ReadingSession.findOne({
      userId,
      finishIdempotencyKey: payload.idempotencyKey,
      isDeleted: false,
    });
    if (idempotentExisting) {
      const [hydratedSession] = await hydrateSessions([idempotentExisting]);
      return {
        session: hydratedSession,
        cycle: hydratedSession.cycle,
        idempotentReplay: true,
      };
    }

    const startedAt = new Date(payload.startedAt);
    const endedAt = new Date(payload.endedAt);
    if (endedAt.getTime() < startedAt.getTime()) {
      throw new AppError(400, 'INVALID_TIMESTAMP', 'Completion timestamp cannot precede session start.');
    }

    const segments = normalizeOfflineSegments(startedAt, endedAt, payload.segments);
    const timezone = await resolveUserTimezone(userId, payload.timezone);
    const { totalSeconds, dailyBuckets } = splitSegmentsByLocalDay(segments, timezone);

    await Promise.all([
      ReadingCycle.createCollection().catch(() => {}),
      ReadingSession.createCollection().catch(() => {}),
      ReadingOutboxEvent.createCollection().catch(() => {}),
    ]);

    let result;
    try {
      result = await runInTransaction(async (mongoSession) => {
        const replay = await ReadingSession.findOne({
          userId,
          finishIdempotencyKey: payload.idempotencyKey,
          isDeleted: false,
        }).session(mongoSession);
        if (replay) {
          return { sessionDoc: replay, cycleDoc: null, idempotentReplay: true };
        }

        const cycle = await assertOwnedCycle(userId, payload.cycleId, { session: mongoSession });
        if (!cycle.isActive || cycle.status !== 'active') {
          throw new AppError(
            409,
            'CYCLE_NOT_ACTIVE',
            'Cannot reconcile an offline session against an inactive reading cycle.',
          );
        }

        let targetSession = null;
        if (payload.serverSessionId) {
          targetSession = await ReadingSession.findOne({
            _id: payload.serverSessionId,
            userId,
            isOpen: true,
            isDeleted: false,
          }).session(mongoSession);
        }

        if (targetSession) {
          targetSession.status = 'completed';
          targetSession.isOpen = false;
          targetSession.activeSegmentStartedAt = null;
          targetSession.pausedAt = null;
          targetSession.startedAt = startedAt;
          targetSession.endedAt = endedAt;
          targetSession.activeSegments = segments;
          targetSession.accumulatedActiveSeconds = totalSeconds;
          targetSession.activeSeconds = totalSeconds;
          targetSession.timezone = timezone;
          targetSession.dailyBuckets = dailyBuckets;
          targetSession.version += 1;
          if (payload.mood !== undefined) targetSession.mood = payload.mood;
          if (payload.note !== undefined) targetSession.note = payload.note;
          if (payload.ambientSound !== undefined) targetSession.ambientSound = payload.ambientSound;
          if (payload.isMuted !== undefined) targetSession.isMuted = payload.isMuted;
        } else {
          targetSession = new ReadingSession({
            userId,
            cycleId: cycle._id,
            userBookId: cycle.userBookId,
            bookId: cycle.bookId,
            editionId: cycle.editionId,
            status: 'completed',
            isOpen: false,
            isManual: false,
            startedAt,
            endedAt,
            activeSegments: segments,
            accumulatedActiveSeconds: totalSeconds,
            activeSeconds: totalSeconds,
            timezone,
            dailyBuckets,
            mode: payload.mode || 'stopwatch',
            pomodoroConfig: payload.pomodoroConfig || { focusMinutes: 25, breakMinutes: 5 },
            ambientSound: payload.ambientSound || 'none',
            isMuted: Boolean(payload.isMuted),
            mood: payload.mood ?? null,
            note: payload.note ?? null,
          });
        }

        await applyCycleFinishAndProgress({
          userId,
          cycle,
          endedAt,
          timezone,
          totalSeconds,
          dailyBuckets,
          payload,
          sessionDoc: targetSession,
          idempotencyKey: payload.idempotencyKey,
          mongoSession,
        });

        return { sessionDoc: targetSession, cycleDoc: cycle, idempotentReplay: false };
      });
    } catch (error) {
      if (error?.code === 11000) {
        const dup = await ReadingSession.findOne({
          userId,
          finishIdempotencyKey: payload.idempotencyKey,
          isDeleted: false,
        });
        if (dup) {
          const [hydratedSession] = await hydrateSessions([dup]);
          return {
            session: hydratedSession,
            cycle: hydratedSession.cycle,
            idempotentReplay: true,
          };
        }
      }
      throw error;
    }

    if (payload.markCycleCompleted && !result.idempotentReplay && result.cycleDoc) {
      await maybePublishCycleCompletedActivity(userId, result.cycleDoc);
    }

    const [hydratedSession] = await hydrateSessions([result.sessionDoc]);
    return {
      session: hydratedSession,
      cycle: hydratedSession.cycle,
      idempotentReplay: result.idempotentReplay,
    };
  }

  async function createManualSession(userId, payload) {
    const startedAt = new Date(payload.startedAt);
    const endedAt = new Date(payload.endedAt);
    if (endedAt.getTime() <= startedAt.getTime()) {
      throw new AppError(
        400,
        'INVALID_DATE_RANGE',
        'Manual session end time must be after start time.',
      );
    }

    const cycle = await assertOwnedCycle(userId, payload.cycleId);
    const timezone = await resolveUserTimezone(userId, payload.timezone);
    const segments = [{ startedAt, endedAt }];
    const { totalSeconds, dailyBuckets } = splitSegmentsByLocalDay(segments, timezone);
    const attributedDate = formatLocalCalendarDate(endedAt, timezone);

    const edition = cycle.editionId ? await BookEdition.findById(cycle.editionId) : null;
    const prevPos = cycle.currentPosition;
    let nextPos = prevPos;
    let nextUnit = cycle.unit;

    if (payload.endPosition !== undefined) {
      const bounds = resolveCycleBounds({
        unit: payload.unit ?? cycle.unit,
        currentPosition: payload.endPosition,
        total: payload.total !== undefined ? payload.total : cycle.total,
        edition: edition || cycle.editionSnapshot,
      });
      nextPos = bounds.currentPosition;
      nextUnit = bounds.unit;
    }

    const progressDelta = Math.max(0, nextPos - prevPos);

    const created = await ReadingSession.create({
      userId,
      cycleId: cycle._id,
      userBookId: cycle.userBookId,
      bookId: cycle.bookId,
      editionId: cycle.editionId,
      status: 'completed',
      isOpen: false,
      isManual: true,
      startedAt,
      endedAt,
      activeSegments: segments,
      accumulatedActiveSeconds: totalSeconds,
      activeSeconds: totalSeconds,
      timezone,
      dailyBuckets,
      progressStart: prevPos,
      progressEnd: nextPos,
      progressDelta,
      progressUnit: nextUnit,
      progressAttributedDate: attributedDate,
      mood: payload.mood ?? null,
      note: payload.note ?? null,
      auditLog: [
        {
          action: 'manual_create',
          previousValues: null,
          newValues: {
            startedAt: startedAt.toISOString(),
            endedAt: endedAt.toISOString(),
            activeSeconds: totalSeconds,
            progressEnd: nextPos,
          },
          reason: payload.reason ?? 'Manual reading log',
          recordedAt: new Date(),
        },
      ],
    });

    await ReadingOutboxEvent.create({
      eventType: 'ReadingSessionManualCreated',
      aggregateType: 'ReadingSession',
      aggregateId: created._id,
      userId,
      occurredAt: endedAt,
      payload: {
        sessionId: String(created._id),
        cycleId: String(cycle._id),
        activeSeconds: totalSeconds,
        dailyBuckets,
        progressAttributedDate: attributedDate,
      },
    });

    const [hydrated] = await hydrateSessions([created]);
    return { session: hydrated };
  }

  async function updateSession(userId, sessionId, payload) {
    const doc = await assertOwnedSession(userId, sessionId);
    assertExpectedVersion(doc, payload.expectedVersion);

    if (doc.isOpen) {
      throw new AppError(
        409,
        'SESSION_STILL_OPEN',
        'Pause/finish an open timer before editing historical fields.',
      );
    }

    const prevSnapshot = {
      startedAt: doc.startedAt ? new Date(doc.startedAt).toISOString() : null,
      endedAt: doc.endedAt ? new Date(doc.endedAt).toISOString() : null,
      activeSeconds: doc.activeSeconds,
      timezone: doc.timezone,
      mood: doc.mood,
      note: doc.note,
    };

    const nextStartedAt = payload.startedAt ? new Date(payload.startedAt) : new Date(doc.startedAt);
    const nextEndedAt = payload.endedAt ? new Date(payload.endedAt) : new Date(doc.endedAt);
    if (nextEndedAt.getTime() <= nextStartedAt.getTime()) {
      throw new AppError(400, 'INVALID_DATE_RANGE', 'End time must be after start time.');
    }

    const nextTimezone = payload.timezone ?? doc.timezone ?? 'UTC';
    if (payload.startedAt || payload.endedAt || payload.timezone) {
      const segments =
        payload.startedAt || payload.endedAt
          ? [{ startedAt: nextStartedAt, endedAt: nextEndedAt }]
          : doc.activeSegments?.length
            ? doc.activeSegments
            : [{ startedAt: nextStartedAt, endedAt: nextEndedAt }];
      const { totalSeconds, dailyBuckets } = splitSegmentsByLocalDay(segments, nextTimezone);
      doc.startedAt = nextStartedAt;
      doc.endedAt = nextEndedAt;
      doc.activeSegments = segments;
      doc.accumulatedActiveSeconds = totalSeconds;
      doc.activeSeconds = totalSeconds;
      doc.timezone = nextTimezone;
      doc.dailyBuckets = dailyBuckets;
      doc.progressAttributedDate = formatLocalCalendarDate(nextEndedAt, nextTimezone);
    }

    if (payload.mood !== undefined) doc.mood = payload.mood;
    if (payload.note !== undefined) doc.note = payload.note;

    doc.version += 1;
    doc.auditLog.push({
      action: 'edit',
      previousValues: prevSnapshot,
      newValues: {
        startedAt: doc.startedAt.toISOString(),
        endedAt: doc.endedAt.toISOString(),
        activeSeconds: doc.activeSeconds,
        timezone: doc.timezone,
        mood: doc.mood,
        note: doc.note,
      },
      reason: payload.reason ?? null,
      recordedAt: new Date(),
    });

    await doc.save();

    await ReadingOutboxEvent.create({
      eventType: 'ReadingSessionUpdated',
      aggregateType: 'ReadingSession',
      aggregateId: doc._id,
      userId,
      occurredAt: new Date(),
      payload: {
        sessionId: String(doc._id),
        activeSeconds: doc.activeSeconds,
        dailyBuckets: doc.dailyBuckets,
      },
    });

    const [hydrated] = await hydrateSessions([doc]);
    return { session: hydrated };
  }

  async function deleteSession(userId, sessionId, payload = {}) {
    const doc = await assertOwnedSession(userId, sessionId);
    if (doc.isOpen) {
      throw new AppError(
        409,
        'SESSION_STILL_OPEN',
        'Cancel an open timer before deleting it.',
      );
    }

    doc.isDeleted = true;
    doc.deletedAt = new Date();
    doc.version += 1;
    doc.auditLog.push({
      action: 'delete',
      previousValues: { activeSeconds: doc.activeSeconds, endedAt: doc.endedAt },
      newValues: { isDeleted: true },
      reason: payload.reason ?? null,
      recordedAt: new Date(),
    });

    await doc.save();

    await ReadingOutboxEvent.create({
      eventType: 'ReadingSessionDeleted',
      aggregateType: 'ReadingSession',
      aggregateId: doc._id,
      userId,
      occurredAt: new Date(),
      payload: {
        sessionId: String(doc._id),
        cycleId: String(doc.cycleId),
      },
    });

    return { deleted: true, id: String(doc._id) };
  }

  return {
    getActiveSession,
    listSessions,
    startSession,
    pauseSession,
    resumeSession,
    cancelSession,
    finishSession,
    syncOfflineSession,
    createManualSession,
    updateSession,
    deleteSession,
  };
}
