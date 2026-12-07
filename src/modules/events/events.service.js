import crypto from 'node:crypto';
import { runInTransaction } from '../../config/db.js';
import { AppError } from '../../shared/utils/errors.js';
import { computeLevelProgress } from '../achievements/levelUtils.js';
import { XpTransaction } from '../achievements/xpTransaction.model.js';
import { Book } from '../catalogue/book.model.js';
import { sanitizePlainText } from '../journal/journalSanitizer.js';
import { ReadingCycle } from '../reading/readingCycle.model.js';
import { ReadingSession } from '../reading/readingSession.model.js';
import { formatLocalCalendarDate } from '../reading/sessionTime.js';
import { Follow } from '../social/follow.model.js';
import {
  getBidirectionalBlockedIds,
  isAcceptedFollower,
  isBlockedBetween,
} from '../social/socialPrivacy.helper.js';
import { CoinTransaction, UserWallet } from '../store/coinTransaction.model.js';
import { ensureStarterEntitlements } from '../store/coinsConsumer.service.js';
import { User } from '../users/user.model.js';
import { evaluateParticipantEventProgress } from './eventEvaluator.js';
import { EventParticipant, sanitizeParticipant } from './eventParticipant.model.js';
import { EVENT_PRESET_TEMPLATES } from './eventPresets.js';
import {
  computeEffectiveEventStatus,
  ReadingEvent,
  sanitizeReadingEvent,
} from './readingEvent.model.js';

const userEventProgressLocks = new Map();

async function runSerializedEventEval(userId, eventId, fn) {
  const key = `${String(userId)}:${String(eventId)}`;
  const prev = userEventProgressLocks.get(key) || Promise.resolve();
  let nextPromise;
  nextPromise = prev
    .catch(() => {})
    .then(fn)
    .finally(() => {
      if (userEventProgressLocks.get(key) === nextPromise) {
        userEventProgressLocks.delete(key);
      }
    });
  userEventProgressLocks.set(key, nextPromise);
  return nextPromise;
}

function buildRuleSnapshot(eventDoc) {
  return {
    title: eventDoc.title,
    category: eventDoc.category,
    timezone: eventDoc.timezone,
    startsAt: new Date(eventDoc.startsAt),
    endsAt: new Date(eventDoc.endsAt),
    countPreJoinActivity: Boolean(eventDoc.countPreJoinActivity),
    criterionType: eventDoc.metricCriteria.criterionType,
    targetValue: Number(eventDoc.metricCriteria.targetValue),
    languageFilter: eventDoc.metricCriteria.languageFilter ?? null,
    genreFilters: Array.isArray(eventDoc.metricCriteria.genreFilters)
      ? [...eventDoc.metricCriteria.genreFilters]
      : [],
    bingoSquares: Array.isArray(eventDoc.metricCriteria.bingoSquares)
      ? eventDoc.metricCriteria.bingoSquares.map((sq) => ({
          key: sq.key,
          label: sq.label,
          ruleType: sq.ruleType,
          value: sq.value || '',
          threshold: Number(sq.threshold || 1),
        }))
      : [],
    reward: {
      xpAmount: Number(eventDoc.reward?.xpAmount ?? 0),
      coinAmount: Number(eventDoc.reward?.coinAmount ?? 0),
      certificateTitle: eventDoc.reward?.certificateTitle || `${eventDoc.title} Finisher`,
    },
  };
}

function generateCertificateCode(eventId, userId) {
  const digest = crypto
    .createHash('sha256')
    .update(`${String(eventId)}:${String(userId)}:${Date.now()}`)
    .digest('hex')
    .slice(0, 10)
    .toUpperCase();
  return `READORA-${digest}`;
}

export function createEventsService() {
  async function assertEventViewable(eventId, viewerId = null) {
    const eventDoc = await ReadingEvent.findById(eventId).populate({
      path: 'creatorId',
      select: 'username preferences.privacy.profileVisibility',
    });
    if (!eventDoc) {
      throw new AppError(404, 'NOT_FOUND', 'Reading event was not found.');
    }

    const creatorId = String(eventDoc.creatorId?._id ?? eventDoc.creatorId);
    const isCreator = Boolean(viewerId && String(viewerId) === creatorId);

    if (viewerId && !isCreator && (await isBlockedBetween(viewerId, creatorId))) {
      throw new AppError(403, 'CONTENT_HIDDEN', 'This event is unavailable due to block settings.');
    }

    const existingParticipant = viewerId
      ? await EventParticipant.findOne({ eventId: eventDoc._id, userId: viewerId })
      : null;

    if (!isCreator) {
      if (eventDoc.visibility === 'private' && !existingParticipant) {
        throw new AppError(403, 'PROFILE_PRIVATE', 'This reading event is private.');
      }
      if (eventDoc.visibility === 'followers' && !existingParticipant) {
        const following = viewerId ? await isAcceptedFollower(viewerId, creatorId) : false;
        if (!following) {
          throw new AppError(
            403,
            'PROFILE_PRIVATE',
            'Only followers can view this reading event.',
          );
        }
      }
    }

    return { eventDoc, existingParticipant, isCreator, creatorId };
  }

  async function listEvents(viewerId = null, query = {}) {
    const now = new Date();
    const scope = query.scope || 'all';
    const limit = query.limit || 20;
    const page = query.page || 1;
    const skip = (page - 1) * limit;

    const [blockedIds, followDocs, participantDocs] = await Promise.all([
      viewerId ? getBidirectionalBlockedIds(viewerId) : [],
      viewerId ? Follow.find({ followerId: viewerId }).select('followeeId') : [],
      viewerId
        ? EventParticipant.find({ userId: viewerId, status: { $in: ['joined', 'completed'] } })
        : [],
    ]);

    const followedSet = followDocs.map((f) => f.followeeId);
    const joinedEventIds = participantDocs.map((p) => p.eventId);
    const participantByEventId = new Map(
      participantDocs.map((p) => [String(p.eventId), sanitizeParticipant(p)]),
    );

    const visibilityClauses = [{ visibility: 'public' }];
    if (viewerId) {
      visibilityClauses.push({ creatorId: viewerId });
      if (joinedEventIds.length) {
        visibilityClauses.push({ _id: { $in: joinedEventIds } });
      }
      if (followedSet.length) {
        visibilityClauses.push({ visibility: 'followers', creatorId: { $in: followedSet } });
      }
    }

    const filters = [{ $or: visibilityClauses }];
    if (blockedIds.length) {
      filters.push({ creatorId: { $nin: blockedIds } });
    }
    if (query.category) {
      filters.push({ category: query.category });
    }
    if (query.from) {
      filters.push({ endsAt: { $gte: new Date(query.from) } });
    }
    if (query.to) {
      filters.push({ startsAt: { $lte: new Date(query.to) } });
    }

    if (scope === 'mine') {
      if (!viewerId) {
        throw new AppError(401, 'UNAUTHORIZED', 'Authentication is required.');
      }
      filters.push({ creatorId: viewerId });
    } else if (scope === 'joined') {
      if (!viewerId) {
        throw new AppError(401, 'UNAUTHORIZED', 'Authentication is required.');
      }
      filters.push({ _id: { $in: joinedEventIds } });
    } else if (scope === 'active') {
      filters.push({
        status: { $ne: 'cancelled' },
        startsAt: { $lte: now },
        endsAt: { $gte: now },
      });
    } else if (scope === 'upcoming') {
      filters.push({
        status: { $ne: 'cancelled' },
        startsAt: { $gt: now },
      });
    } else if (scope === 'past') {
      filters.push({
        $or: [{ status: 'cancelled' }, { endsAt: { $lt: now } }],
      });
    }

    const mongoFilter = filters.length === 1 ? filters[0] : { $and: filters };
    const [rawEvents, total] = await Promise.all([
      ReadingEvent.find(mongoFilter)
        .populate({ path: 'creatorId', select: 'username preferences.privacy.profileVisibility' })
        .sort({ startsAt: 1, createdAt: -1 })
        .skip(skip)
        .limit(limit),
      ReadingEvent.countDocuments(mongoFilter),
    ]);

    return {
      events: rawEvents.map((ev) =>
        sanitizeReadingEvent(ev, {
          now,
          myParticipation: participantByEventId.get(String(ev._id)) || null,
        }),
      ),
      presets: EVENT_PRESET_TEMPLATES,
      pagination: {
        page,
        limit,
        total,
        hasMore: skip + rawEvents.length < total,
      },
    };
  }

  async function getEventById(eventId, viewerId = null) {
    const now = new Date();
    const { eventDoc, existingParticipant } = await assertEventViewable(eventId, viewerId);
    return {
      event: sanitizeReadingEvent(eventDoc, {
        now,
        myParticipation: existingParticipant ? sanitizeParticipant(existingParticipant) : null,
      }),
    };
  }

  async function createEvent(creatorId, payload) {
    const cleanTitle = sanitizePlainText(payload.title);
    if (!cleanTitle) {
      throw new AppError(400, 'INVALID_TITLE', 'Event title cannot be empty.');
    }
    const cleanDescription = payload.description ? sanitizePlainText(payload.description) : null;
    const now = new Date();
    const startsAt = new Date(payload.startsAt);
    const endsAt = new Date(payload.endsAt);

    const status = computeEffectiveEventStatus({ startsAt, endsAt, status: 'scheduled' }, now);
    const created = await ReadingEvent.create({
      creatorId,
      title: cleanTitle,
      description: cleanDescription,
      category: payload.category || 'custom',
      visibility: payload.visibility || 'public',
      eligibility: {
        minLevel: payload.eligibility?.minLevel ?? 1,
        requiredLanguages: payload.eligibility?.requiredLanguages ?? [],
        followersOnly: Boolean(payload.eligibility?.followersOnly ?? false),
      },
      timezone: payload.timezone || 'UTC',
      startsAt,
      endsAt,
      allowLateJoin: Boolean(payload.allowLateJoin ?? true),
      countPreJoinActivity: Boolean(payload.countPreJoinActivity ?? false),
      metricCriteria: {
        criterionType: payload.metricCriteria.criterionType,
        targetValue: Number(payload.metricCriteria.targetValue),
        languageFilter: payload.metricCriteria.languageFilter
          ? sanitizePlainText(payload.metricCriteria.languageFilter)
          : null,
        genreFilters: (payload.metricCriteria.genreFilters || []).map((g) => sanitizePlainText(g)),
        bingoSquares: (payload.metricCriteria.bingoSquares || []).map((sq) => ({
          key: sq.key,
          label: sanitizePlainText(sq.label),
          ruleType: sq.ruleType,
          value: sq.value ? sanitizePlainText(sq.value) : '',
          threshold: Number(sq.threshold || 1),
        })),
      },
      capacity: payload.capacity ?? null,
      participantsCount: 0,
      status,
      leaderboardEnabled: Boolean(payload.leaderboardEnabled ?? true),
      reminderEnabled: Boolean(payload.reminderEnabled ?? true),
      reward: {
        xpAmount: payload.reward?.xpAmount ?? 50,
        coinAmount: payload.reward?.coinAmount ?? 25,
        certificateTitle: payload.reward?.certificateTitle
          ? sanitizePlainText(payload.reward.certificateTitle)
          : `${cleanTitle} Finisher`,
      },
    });

    await created.populate({
      path: 'creatorId',
      select: 'username preferences.privacy.profileVisibility',
    });

    return { event: sanitizeReadingEvent(created, { now }) };
  }

  async function updateEvent(eventId, userId, updates) {
    const eventDoc = await ReadingEvent.findById(eventId);
    if (!eventDoc) {
      throw new AppError(404, 'NOT_FOUND', 'Reading event was not found.');
    }
    if (String(eventDoc.creatorId) !== String(userId)) {
      throw new AppError(403, 'FORBIDDEN', 'Only the event creator can update this event.');
    }
    if (eventDoc.status === 'cancelled') {
      throw new AppError(409, 'EVENT_CANCELLED', 'Cancelled events cannot be edited.');
    }

    if (updates.title !== undefined) {
      const cleanTitle = sanitizePlainText(updates.title);
      if (!cleanTitle) throw new AppError(400, 'INVALID_TITLE', 'Title cannot be empty.');
      eventDoc.title = cleanTitle;
    }
    if (updates.description !== undefined) {
      eventDoc.description = updates.description ? sanitizePlainText(updates.description) : null;
    }
    if (updates.visibility !== undefined) eventDoc.visibility = updates.visibility;
    if (updates.allowLateJoin !== undefined) eventDoc.allowLateJoin = updates.allowLateJoin;
    if (updates.capacity !== undefined) {
      if (updates.capacity !== null && updates.capacity < eventDoc.participantsCount) {
        throw new AppError(
          409,
          'CAPACITY_BELOW_PARTICIPANTS',
          'Capacity cannot be reduced below current participants count.',
        );
      }
      eventDoc.capacity = updates.capacity;
    }
    if (updates.leaderboardEnabled !== undefined) {
      eventDoc.leaderboardEnabled = updates.leaderboardEnabled;
    }
    if (updates.reminderEnabled !== undefined) {
      eventDoc.reminderEnabled = updates.reminderEnabled;
    }

    await eventDoc.save();
    await eventDoc.populate({
      path: 'creatorId',
      select: 'username preferences.privacy.profileVisibility',
    });
    return { event: sanitizeReadingEvent(eventDoc) };
  }

  async function cancelEvent(eventId, userId, reason = null) {
    const eventDoc = await ReadingEvent.findById(eventId);
    if (!eventDoc) {
      throw new AppError(404, 'NOT_FOUND', 'Reading event was not found.');
    }
    if (String(eventDoc.creatorId) !== String(userId)) {
      throw new AppError(403, 'FORBIDDEN', 'Only the event creator can cancel this event.');
    }
    if (eventDoc.status === 'cancelled') {
      await eventDoc.populate({
        path: 'creatorId',
        select: 'username preferences.privacy.profileVisibility',
      });
      return { event: sanitizeReadingEvent(eventDoc) };
    }

    const now = new Date();
    eventDoc.status = 'cancelled';
    eventDoc.cancelledAt = now;
    eventDoc.cancellationReason = reason ? sanitizePlainText(reason) : 'Cancelled by creator';
    await eventDoc.save();

    await EventParticipant.updateMany(
      { eventId: eventDoc._id, status: 'joined' },
      { $set: { status: 'cancelled' } },
    );

    await eventDoc.populate({
      path: 'creatorId',
      select: 'username preferences.privacy.profileVisibility',
    });

    return { event: sanitizeReadingEvent(eventDoc, { now }) };
  }

  async function assertEligibility(eventDoc, userId, creatorId) {
    if (eventDoc.eligibility?.followersOnly && String(userId) !== String(creatorId)) {
      const isFollowing = await isAcceptedFollower(userId, creatorId);
      if (!isFollowing) {
        throw new AppError(403, 'INELIGIBLE', 'This challenge requires following the creator.');
      }
    }

    const minLevel = Number(eventDoc.eligibility?.minLevel ?? 1);
    if (minLevel > 1) {
      const txns = await XpTransaction.find({ userId }).select('amount');
      const netXp = txns.reduce((sum, t) => sum + Number(t.amount || 0), 0);
      const levelInfo = computeLevelProgress(netXp);
      if (levelInfo.level < minLevel) {
        throw new AppError(
          403,
          'INELIGIBLE',
          `Level ${minLevel} is required to join this challenge.`,
        );
      }
    }

    const requiredLangs = eventDoc.eligibility?.requiredLanguages || [];
    if (requiredLangs.length > 0) {
      const userDoc = await User.findById(userId).select('preferences.languages');
      const userLangs = new Set(
        (userDoc?.preferences?.languages || []).map((l) => String(l || '').trim().toLowerCase()),
      );
      const matches = requiredLangs.some((reqLang) =>
        userLangs.has(String(reqLang || '').trim().toLowerCase()),
      );
      if (!matches) {
        throw new AppError(
          403,
          'INELIGIBLE',
          `Requires one of the following reading languages: ${requiredLangs.join(', ')}.`,
        );
      }
    }
  }

  async function joinEvent(eventId, userId, payload = {}) {
    const now = new Date();
    const { eventDoc, isCreator, creatorId } = await assertEventViewable(eventId, userId);

    if (eventDoc.status === 'cancelled') {
      throw new AppError(409, 'EVENT_CANCELLED', 'Cancelled events cannot be joined.');
    }
    if (now.getTime() > new Date(eventDoc.endsAt).getTime()) {
      throw new AppError(409, 'EVENT_ENDED', 'This challenge has already ended.');
    }
    if (!eventDoc.allowLateJoin && now.getTime() > new Date(eventDoc.startsAt).getTime()) {
      throw new AppError(409, 'LATE_JOIN_CLOSED', 'Late joining is closed for this challenge.');
    }

    if (!isCreator) {
      await assertEligibility(eventDoc, userId, creatorId);
    }

    await Promise.all([
      ReadingEvent.createCollection().catch(() => {}),
      EventParticipant.createCollection().catch(() => {}),
    ]);

    return runInTransaction(async (mongoSession) => {
      const existing = await EventParticipant.findOne({
        eventId: eventDoc._id,
        userId,
      }).session(mongoSession);

      if (existing && (existing.status === 'joined' || existing.status === 'completed')) {
        return {
          alreadyJoined: true,
          participant: sanitizeParticipant(existing),
        };
      }

      const freshEvent = await ReadingEvent.findById(eventDoc._id).session(mongoSession);
      if (!freshEvent || freshEvent.status === 'cancelled') {
        throw new AppError(409, 'EVENT_CANCELLED', 'Cancelled events cannot be joined.');
      }

      const capacityQuery = {
        _id: freshEvent._id,
        status: { $ne: 'cancelled' },
      };
      if (freshEvent.capacity !== null && freshEvent.capacity !== undefined) {
        capacityQuery.participantsCount = { $lt: freshEvent.capacity };
      }

      const updatedEvent = await ReadingEvent.findOneAndUpdate(
        capacityQuery,
        { $inc: { participantsCount: 1 } },
        { returnDocument: 'after', session: mongoSession },
      );

      if (!updatedEvent) {
        throw new AppError(409, 'EVENT_FULL', 'This reading event has reached capacity.');
      }

      const snapshot = buildRuleSnapshot(updatedEvent);
      let participantDoc;

      if (existing) {
        existing.status = 'joined';
        existing.joinedAt = now;
        existing.leftAt = null;
        existing.ruleSnapshot = snapshot;
        existing.leaderboardOptIn = Boolean(payload.leaderboardOptIn ?? false);
        if (payload.reminderSettings) {
          existing.reminderSettings = {
            enabled: Boolean(payload.reminderSettings.enabled ?? true),
            notifyBeforeEndHours: Number(payload.reminderSettings.notifyBeforeEndHours ?? 12),
          };
        }
        await existing.save({ session: mongoSession });
        participantDoc = existing;
      } else {
        const [createdParticipant] = await EventParticipant.create(
          [
            {
              eventId: updatedEvent._id,
              userId,
              status: 'joined',
              joinedAt: now,
              ruleSnapshot: snapshot,
              leaderboardOptIn: Boolean(payload.leaderboardOptIn ?? false),
              reminderSettings: {
                enabled: Boolean(payload.reminderSettings?.enabled ?? true),
                notifyBeforeEndHours: Number(payload.reminderSettings?.notifyBeforeEndHours ?? 12),
              },
            },
          ],
          { session: mongoSession },
        );
        participantDoc = createdParticipant;
      }

      return {
        alreadyJoined: false,
        participant: sanitizeParticipant(participantDoc),
        participantsCount: updatedEvent.participantsCount,
      };
    });
  }

  async function leaveEvent(eventId, userId) {
    return runInTransaction(async (mongoSession) => {
      const participant = await EventParticipant.findOne({ eventId, userId }).session(mongoSession);
      if (!participant || participant.status === 'left') {
        throw new AppError(404, 'NOT_PARTICIPATING', 'You are not an active participant of this event.');
      }
      if (participant.status === 'completed') {
        throw new AppError(
          409,
          'ALREADY_COMPLETED',
          'Completed challenges preserve their completion record and cannot be left.',
        );
      }

      participant.status = 'left';
      participant.leftAt = new Date();
      await participant.save({ session: mongoSession });

      const updatedEvent = await ReadingEvent.findOneAndUpdate(
        { _id: eventId, participantsCount: { $gt: 0 } },
        { $inc: { participantsCount: -1 } },
        { returnDocument: 'after', session: mongoSession },
      );

      return {
        left: true,
        participant: sanitizeParticipant(participant),
        participantsCount: updatedEvent ? updatedEvent.participantsCount : 0,
      };
    });
  }

  async function updateParticipation(eventId, userId, updates) {
    const participant = await EventParticipant.findOne({
      eventId,
      userId,
      status: { $in: ['joined', 'completed'] },
    });
    if (!participant) {
      throw new AppError(404, 'NOT_PARTICIPATING', 'Join this event first.');
    }

    if (updates.leaderboardOptIn !== undefined) {
      participant.leaderboardOptIn = Boolean(updates.leaderboardOptIn);
    }
    if (updates.reminderSettings) {
      if (updates.reminderSettings.enabled !== undefined) {
        participant.reminderSettings.enabled = Boolean(updates.reminderSettings.enabled);
      }
      if (updates.reminderSettings.notifyBeforeEndHours !== undefined) {
        participant.reminderSettings.notifyBeforeEndHours = Number(
          updates.reminderSettings.notifyBeforeEndHours,
        );
      }
    }

    await participant.save();
    return { participant: sanitizeParticipant(participant) };
  }

  async function evaluateAndSyncProgress(eventId, userId) {
    return runSerializedEventEval(userId, eventId, async () => {
      const now = new Date();
      const { eventDoc } = await assertEventViewable(eventId, userId);

      const participant = await EventParticipant.findOne({
        eventId: eventDoc._id,
        userId,
        status: { $in: ['joined', 'completed', 'cancelled'] },
      });

      if (!participant) {
        throw new AppError(404, 'NOT_PARTICIPATING', 'Join this event to track verified progress.');
      }

      if (eventDoc.status === 'cancelled' || participant.status === 'cancelled') {
        return {
          event: sanitizeReadingEvent(eventDoc, { now }),
          participant: sanitizeParticipant(participant),
          evaluation: null,
          newlyCompleted: false,
          rewardGranted: null,
        };
      }

      const [sessions, completedCycles] = await Promise.all([
        ReadingSession.find({
          userId,
          status: 'completed',
          isDeleted: false,
        }),
        ReadingCycle.find({
          userId,
          status: 'completed',
        }),
      ]);

      const touchedBookIds = Array.from(
        new Set(
          [
            ...sessions.map((s) => (s.bookId ? String(s.bookId) : null)),
            ...completedCycles.map((c) => (c.bookId ? String(c.bookId) : null)),
          ].filter(Boolean),
        ),
      );
      const books = touchedBookIds.length
        ? await Book.find({ _id: { $in: touchedBookIds } }).select('title languages genres')
        : [];
      const bookById = new Map(books.map((b) => [String(b._id), b]));

      const evalResult = evaluateParticipantEventProgress({
        ruleSnapshot: participant.ruleSnapshot,
        joinedAt: participant.joinedAt,
        sessions,
        completedCycles,
        bookById,
        now,
      });

      participant.progressValue = evalResult.progressValue;
      participant.progressPercent = evalResult.progressPercent;
      participant.bingoCompletedKeys = evalResult.bingoCompletedKeys;
      participant.qualifyingSessionsCount = evalResult.qualifyingSessionsCount;

      if (!evalResult.completed || participant.rewardClaimed) {
        await participant.save();
        return {
          event: sanitizeReadingEvent(eventDoc, { now }),
          participant: sanitizeParticipant(participant),
          evaluation: evalResult,
          newlyCompleted: false,
          rewardGranted: null,
        };
      }

      // Grant completion reward & certificate atomically at most once per (eventId, userId)
      await Promise.all([
        XpTransaction.createCollection().catch(() => {}),
        UserWallet.createCollection().catch(() => {}),
        CoinTransaction.createCollection().catch(() => {}),
      ]);

      const rewardGranted = await runInTransaction(async (mongoSession) => {
        const rewardEventKey = `event:reward:${String(eventDoc._id)}:${String(userId)}`;
        const certCode = generateCertificateCode(eventDoc._id, userId);
        const certTitle =
          participant.ruleSnapshot?.reward?.certificateTitle ||
          `${participant.ruleSnapshot?.title || 'Challenge'} Finisher`;

        const lockedParticipant = await EventParticipant.findOneAndUpdate(
          {
            _id: participant._id,
            rewardClaimed: false,
          },
          {
            $set: {
              status: 'completed',
              completedAt: now,
              progressValue: evalResult.progressValue,
              progressPercent: evalResult.progressPercent,
              bingoCompletedKeys: evalResult.bingoCompletedKeys,
              qualifyingSessionsCount: evalResult.qualifyingSessionsCount,
              rewardClaimed: true,
              rewardEventKey,
              certificate: {
                certificateCode: certCode,
                title: certTitle,
                issuedAt: now,
                completedValue: evalResult.progressValue,
                criterionType: participant.ruleSnapshot.criterionType,
              },
            },
          },
          { returnDocument: 'after', session: mongoSession },
        );

        if (!lockedParticipant) {
          return { won: false, xpAwarded: 0, coinsAwarded: 0, certificate: null };
        }

        const xpAmount = Number(participant.ruleSnapshot?.reward?.xpAmount ?? 0);
        const coinAmount = Number(participant.ruleSnapshot?.reward?.coinAmount ?? 0);

        if (xpAmount > 0) {
          const xpKey = `xp:event:${String(eventDoc._id)}:${String(userId)}`;
          try {
            await XpTransaction.create(
              [
                {
                  userId,
                  entryType: 'event',
                  amount: xpAmount,
                  rewardEventKey: xpKey,
                  sourceGroupKey: `event:${String(eventDoc._id)}`,
                  sourceType: 'ReadingEvent',
                  sourceId: String(eventDoc._id),
                  localDate: formatLocalCalendarDate(now, participant.ruleSnapshot.timezone || 'UTC'),
                  summary: `Completed challenge: ${participant.ruleSnapshot.title}`,
                },
              ],
              { session: mongoSession },
            );
          } catch (err) {
            if (err?.code !== 11000) throw err;
          }
        }

        if (coinAmount > 0) {
          await ensureStarterEntitlements(userId, mongoSession);
          const coinKey = `coin:event:${String(eventDoc._id)}:${String(userId)}`;
          const dupCoin = await CoinTransaction.exists({ transactionKey: coinKey }).session(
            mongoSession,
          );
          if (!dupCoin) {
            const wallet = await UserWallet.findOneAndUpdate(
              { userId },
              {
                $inc: {
                  balance: coinAmount,
                  lifetimeEarned: coinAmount,
                },
              },
              { returnDocument: 'after', upsert: true, session: mongoSession },
            );
            try {
              await CoinTransaction.create(
                [
                  {
                    userId,
                    type: 'earn',
                    amount: coinAmount,
                    balanceAfter: Number(wallet.balance || coinAmount),
                    sourceType: 'event',
                    sourceRefId: String(eventDoc._id),
                    rewardRuleKey: 'event_challenge_completed',
                    transactionKey: coinKey,
                    summary: `Earned ${coinAmount} Leaf Coins for finishing "${participant.ruleSnapshot.title}"`,
                    metadata: { eventId: String(eventDoc._id) },
                  },
                ],
                { session: mongoSession },
              );
            } catch (err) {
              if (err?.code !== 11000) throw err;
            }
          }
        }

        return {
          won: true,
          participantDoc: lockedParticipant,
          xpAwarded: xpAmount,
          coinsAwarded: coinAmount,
          certificate: sanitizeParticipant(lockedParticipant).certificate,
        };
      });

      const finalParticipant = rewardGranted.participantDoc || (await EventParticipant.findById(participant._id));
      return {
        event: sanitizeReadingEvent(eventDoc, { now }),
        participant: sanitizeParticipant(finalParticipant),
        evaluation: evalResult,
        newlyCompleted: Boolean(rewardGranted.won),
        rewardGranted: rewardGranted.won
          ? {
              xpAwarded: rewardGranted.xpAwarded,
              coinsAwarded: rewardGranted.coinsAwarded,
              certificate: rewardGranted.certificate,
            }
          : null,
      };
    });
  }

  async function getEventLeaderboard(eventId, viewerId = null) {
    const { eventDoc } = await assertEventViewable(eventId, viewerId);
    if (!eventDoc.leaderboardEnabled) {
      throw new AppError(403, 'LEADERBOARD_DISABLED', 'Leaderboard is disabled for this event.');
    }

    const blockedIds = viewerId ? await getBidirectionalBlockedIds(viewerId) : [];
    const participants = await EventParticipant.find({
      eventId: eventDoc._id,
      status: { $in: ['joined', 'completed'] },
      leaderboardOptIn: true,
      ...(blockedIds.length ? { userId: { $nin: blockedIds } } : {}),
    })
      .populate({ path: 'userId', select: 'username preferences.privacy.profileVisibility' })
      .sort({ progressPercent: -1, progressValue: -1, completedAt: 1, joinedAt: 1 })
      .limit(100);

    const visibleEntries = [];
    for (const p of participants) {
      const uid = String(p.userId?._id ?? p.userId);
      const vis = p.userId?.preferences?.privacy?.profileVisibility || 'private';
      const isSelf = Boolean(viewerId && uid === String(viewerId));
      // Private profile users remain excluded from others' public leaderboards
      if (vis === 'private' && !isSelf) continue;
      if (vis === 'followers' && !isSelf) {
        const following = viewerId ? await isAcceptedFollower(viewerId, uid) : false;
        if (!following) continue;
      }

      visibleEntries.push({
        rank: visibleEntries.length + 1,
        userId: uid,
        username: p.userId?.username || 'Reader',
        status: p.status,
        progressValue: Number(p.progressValue || 0),
        progressPercent: Number(p.progressPercent || 0),
        completedAt: p.completedAt ? new Date(p.completedAt).toISOString() : null,
      });
    }

    return {
      eventId: String(eventDoc._id),
      title: eventDoc.title,
      criterionType: eventDoc.metricCriteria?.criterionType,
      targetValue: Number(eventDoc.metricCriteria?.targetValue || 1),
      entries: visibleEntries,
    };
  }

  return {
    listEvents,
    getEventById,
    createEvent,
    updateEvent,
    cancelEvent,
    joinEvent,
    leaveEvent,
    updateParticipation,
    evaluateAndSyncProgress,
    getEventLeaderboard,
  };
}
