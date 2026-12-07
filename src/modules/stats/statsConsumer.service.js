import { BookEdition } from '../catalogue/bookEdition.model.js';
import { ReadingCycle } from '../reading/readingCycle.model.js';
import { ReadingOutboxEvent } from '../reading/readingOutbox.model.js';
import { ReadingSession } from '../reading/readingSession.model.js';
import { formatLocalCalendarDate } from '../reading/sessionTime.js';
import { User } from '../users/user.model.js';
import { ProcessedOutboxEvent } from './processedOutboxEvent.model.js';
import { DailyReadingStat } from './readingStat.model.js';

export const DEFAULT_STATS_CONSUMER = 'daily_reading_stats';

const userRebuildLocks = new Map();

async function runSerializedForUser(userId, fn) {
  const key = String(userId || 'global');
  const prev = userRebuildLocks.get(key) || Promise.resolve();
  let nextPromise;
  nextPromise = prev
    .catch(() => {})
    .then(fn)
    .finally(() => {
      if (userRebuildLocks.get(key) === nextPromise) {
        userRebuildLocks.delete(key);
      }
    });
  userRebuildLocks.set(key, nextPromise);
  return nextPromise;
}

function createEmptyDayBucket(userId, date) {
  return {
    userId,
    date,
    activeSeconds: 0,
    printActiveSeconds: 0,
    audioSeconds: 0,
    pageDelta: 0,
    eligibleSpeedSeconds: 0,
    eligibleSpeedPages: 0,
    sessionCount: 0,
    completedCyclesCount: 0,
    uniqueBookIds: new Set(),
  };
}

async function performRebuildDailyStatsForUser(userId, { mongoSession = null } = {}) {
  const [userDoc, sessions, completedCycles] = await Promise.all([
    User.findById(userId).select('preferences.timezone').session(mongoSession),
    ReadingSession.find({
      userId,
      status: 'completed',
      isDeleted: false,
    }).session(mongoSession),
    ReadingCycle.find({
      userId,
      status: 'completed',
    }).session(mongoSession),
  ]);

  const userTimezone = userDoc?.preferences?.timezone || 'UTC';
  const editionIds = Array.from(
    new Set(
      [
        ...sessions.map((s) => (s.editionId ? String(s.editionId) : null)),
        ...completedCycles.map((c) => (c.editionId ? String(c.editionId) : null)),
      ].filter(Boolean),
    ),
  );
  const editions = editionIds.length
    ? await BookEdition.find({ _id: { $in: editionIds } })
        .select('format')
        .session(mongoSession)
    : [];
  const editionFormatById = new Map(editions.map((ed) => [String(ed._id), ed.format]));

  const daysMap = new Map();
  const getBucket = (dateKey) => {
    if (!daysMap.has(dateKey)) {
      daysMap.set(dateKey, createEmptyDayBucket(userId, dateKey));
    }
    return daysMap.get(dateKey);
  };

  for (const session of sessions) {
    const editionFormat = session.editionId
      ? editionFormatById.get(String(session.editionId)) || null
      : null;
    const isAudio =
      session.progressUnit === 'audio_seconds' || editionFormat === 'audiobook';
    const sessionTz = session.timezone || userTimezone;
    const fallbackDate = formatLocalCalendarDate(
      session.endedAt || session.startedAt || session.createdAt,
      sessionTz,
    );

    const buckets =
      Array.isArray(session.dailyBuckets) && session.dailyBuckets.length > 0
        ? session.dailyBuckets
        : [{ date: fallbackDate, seconds: Number(session.activeSeconds || 0) }];

    for (const bucket of buckets) {
      const secs = Math.max(0, Number(bucket.seconds || 0));
      const day = getBucket(bucket.date || fallbackDate);
      day.activeSeconds += secs;
      if (isAudio) {
        day.audioSeconds += secs;
      } else {
        day.printActiveSeconds += secs;
      }
      if (session.bookId) {
        day.uniqueBookIds.add(String(session.bookId));
      }
    }

    const attributedDate =
      session.progressAttributedDate || buckets[buckets.length - 1]?.date || fallbackDate;
    const attrDay = getBucket(attributedDate);
    attrDay.sessionCount += 1;
    if (session.bookId) {
      attrDay.uniqueBookIds.add(String(session.bookId));
    }

    if (!isAudio && session.progressUnit === 'page') {
      const delta = Math.max(0, Number(session.progressDelta || 0));
      attrDay.pageDelta += delta;
      const totalSec = Number(session.activeSeconds || 0);
      if (totalSec >= 60 && delta > 0) {
        attrDay.eligibleSpeedPages += delta;
        attrDay.eligibleSpeedSeconds += totalSec;
      }
    }
  }

  for (const cycle of completedCycles) {
    const doneDate = formatLocalCalendarDate(
      cycle.endedAt || cycle.updatedAt || cycle.startedAt,
      userTimezone,
    );
    const day = getBucket(doneDate);
    day.completedCyclesCount += 1;
    if (cycle.bookId) {
      day.uniqueBookIds.add(String(cycle.bookId));
    }
  }

  const rowsToInsert = Array.from(daysMap.values()).map((bucket) => ({
    userId: bucket.userId,
    date: bucket.date,
    activeSeconds: bucket.activeSeconds,
    printActiveSeconds: bucket.printActiveSeconds,
    audioSeconds: bucket.audioSeconds,
    pageDelta: bucket.pageDelta,
    eligibleSpeedSeconds: bucket.eligibleSpeedSeconds,
    eligibleSpeedPages: bucket.eligibleSpeedPages,
    sessionCount: bucket.sessionCount,
    completedCyclesCount: bucket.completedCyclesCount,
    uniqueBookIds: Array.from(bucket.uniqueBookIds),
  }));

  if (rowsToInsert.length === 0) {
    await DailyReadingStat.deleteMany({ userId }, { session: mongoSession });
  } else {
    const bulkOps = rowsToInsert.map((row) => ({
      updateOne: {
        filter: { userId: row.userId, date: row.date },
        update: { $set: row },
        upsert: true,
      },
    }));
    await DailyReadingStat.bulkWrite(bulkOps, {
      ordered: true,
      ...(mongoSession ? { session: mongoSession } : {}),
    });
    await DailyReadingStat.deleteMany(
      { userId, date: { $nin: rowsToInsert.map((r) => r.date) } },
      { session: mongoSession },
    );
  }

  return { userId: String(userId), daysWritten: rowsToInsert.length };
}

/**
 * Rebuild all DailyReadingStat rows for a single user from canonical completed non-deleted
 * ReadingSession and completed ReadingCycle documents. Safe to invoke repeatedly (idempotent).
 * @param {string} userId
 */
export async function rebuildDailyStatsForUser(userId, { mongoSession = null } = {}) {
  return runSerializedForUser(userId, () =>
    performRebuildDailyStatsForUser(userId, { mongoSession }),
  );
}

/**
 * Idempotent outbox consumer: claims pending ReadingOutboxEvent rows uniquely by
 * `(consumerName, outboxEventId)` (and optional `idempotencyKey`) and rebuilds affected
 * users' DailyReadingStat rows cleanly so retries, edits, and deletions never inflate totals.
 */
export async function consumePendingOutboxEvents({
  userId = null,
  consumerName = DEFAULT_STATS_CONSUMER,
} = {}) {
  return runSerializedForUser(userId || 'global', async () => {
    const existingProcessed = await ProcessedOutboxEvent.find({
      consumerName,
      ...(userId ? { userId } : {}),
    }).select('outboxEventId');

    const alreadyProcessedIds = new Set(existingProcessed.map((p) => String(p.outboxEventId)));
    const pendingEvents = await ReadingOutboxEvent.find({
      ...(userId ? { userId } : {}),
      _id: { $nin: Array.from(alreadyProcessedIds) },
    }).sort({ createdAt: 1 });

    if (pendingEvents.length === 0) {
      return { claimedEventsCount: 0, rebuiltUsersCount: 0, userIds: [] };
    }

    const claimedEventIds = [];
    const touchedUserIds = new Set();

    for (const evt of pendingEvents) {
      try {
        await ProcessedOutboxEvent.create({
          consumerName,
          outboxEventId: evt._id,
          userId: evt.userId,
          eventType: evt.eventType,
          idempotencyKey: evt.idempotencyKey || null,
          processedAt: new Date(),
        });
        claimedEventIds.push(evt._id);
        touchedUserIds.add(String(evt.userId));
      } catch (error) {
        // Duplicate key error means event or idempotencyKey was already processed; skip cleanly
        if (error?.code === 11000) {
          claimedEventIds.push(evt._id);
          continue;
        }
        throw error;
      }
    }

    for (const uid of touchedUserIds) {
      await performRebuildDailyStatsForUser(uid);
    }

    if (claimedEventIds.length > 0) {
      await ReadingOutboxEvent.updateMany(
        { _id: { $in: claimedEventIds }, status: 'pending' },
        { $set: { status: 'processed' } },
      );
    }

    return {
      claimedEventsCount: claimedEventIds.length,
      rebuiltUsersCount: touchedUserIds.size,
      userIds: Array.from(touchedUserIds),
    };
  });
}
