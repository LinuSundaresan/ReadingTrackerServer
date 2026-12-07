import { AppError } from '../../shared/utils/errors.js';
import { buildPaginationMeta } from '../../shared/utils/response.js';
import { ClubMeeting } from '../clubs/clubMeeting.model.js';
import { ClubMember } from '../clubs/clubMember.model.js';
import { EventParticipant } from '../events/eventParticipant.model.js';
import { ReadingGoal } from '../goals/goal.model.js';
import { sanitizePlainText } from '../journal/journalSanitizer.js';
import { Loan } from '../physicalLibrary/loan.model.js';
import { User } from '../users/user.model.js';
import { Notification, sanitizeNotification } from './notification.model.js';
import { NotificationDevice, sanitizeDevice } from './notificationDevice.model.js';
import { NotificationOutboxJob } from './notificationOutbox.model.js';
import {
  computeEffectiveSendTime,
  getLocalDateTimeParts,
  parseHHMM,
} from './reminderScheduler.js';

export function createNotificationsService({
  mailAdapter,
  pushAdapter,
  queueAdapter = null,
  logger = null,
} = {}) {
  function resolvePrefs(user) {
    const raw = user?.notificationPreferences || {};
    const tz = raw.timezone || user?.preferences?.timezone || 'UTC';
    return {
      channels: {
        inApp: Boolean(raw.channels?.inApp ?? true),
        push: Boolean(raw.channels?.push ?? false),
        email: Boolean(raw.channels?.email ?? false),
      },
      categories: {
        goal: Boolean(raw.categories?.goal ?? true),
        loan: Boolean(raw.categories?.loan ?? true),
        event: Boolean(raw.categories?.event ?? true),
        club: Boolean(raw.categories?.club ?? true),
        system: Boolean(raw.categories?.system ?? true),
      },
      quietHours: {
        enabled: Boolean(raw.quietHours?.enabled ?? false),
        startTime: raw.quietHours?.startTime || '22:00',
        endTime: raw.quietHours?.endTime || '07:00',
      },
      timezone: tz,
      browserPermission: raw.browserPermission || 'default',
    };
  }

  async function enqueueNotification({
    userId,
    category,
    sourceType = null,
    sourceId = null,
    dedupKey,
    title,
    body,
    actionUrl = null,
    scheduledFor = new Date(),
    maxAttempts = 3,
  }) {
    const user = await User.findById(userId).select(
      'email username preferences.timezone notificationPreferences',
    );
    if (!user) return { skipped: true, reason: 'USER_NOT_FOUND' };

    const prefs = resolvePrefs(user);
    if (prefs.categories[category] === false) {
      return { skipped: true, reason: 'CATEGORY_DISABLED' };
    }

    const effectiveSendAt = computeEffectiveSendTime({
      candidateUtc: scheduledFor,
      quietHours: prefs.quietHours,
      timeZone: prefs.timezone,
    });

    const existing = await NotificationOutboxJob.findOne({ dedupKey });
    if (existing) {
      return { enqueued: false, deduplicated: true, job: existing };
    }

    let job;
    try {
      job = await NotificationOutboxJob.create({
        userId: user._id,
        category,
        sourceType,
        sourceId: sourceId ? String(sourceId) : null,
        dedupKey,
        payload: {
          title: sanitizePlainText(title),
          body: sanitizePlainText(body),
          actionUrl,
        },
        channelsRequested: prefs.channels,
        scheduledFor: effectiveSendAt,
        status: 'pending',
        maxAttempts,
      });
    } catch (err) {
      if (err?.code === 11000) {
        const dup = await NotificationOutboxJob.findOne({ dedupKey });
        return { enqueued: false, deduplicated: true, job: dup };
      }
      throw err;
    }

    if (queueAdapter?.isRedisEnabled?.()) {
      const delayMs = Math.max(0, effectiveSendAt.getTime() - Date.now());
      await queueAdapter.enqueueOutboxDispatch(job._id, { delayMs }).catch((err) => {
        logger?.warn?.({ err: err?.message }, 'BullMQ enqueue failed; Mongo outbox remains authoritative');
      });
    }

    return { enqueued: true, deduplicated: false, job };
  }

  async function upsertNotificationRecord({
    userId,
    category,
    sourceType,
    sourceId,
    dedupKey,
    payload,
    deliveryChannels,
    externalDeliveryUnverified,
  }) {
    const existing = await Notification.findOne({ dedupKey });
    if (existing) {
      existing.deliveryChannels = deliveryChannels;
      existing.externalDeliveryUnverified = externalDeliveryUnverified;
      await existing.save();
      return existing;
    }

    try {
      return await Notification.create({
        userId,
        category,
        sourceType,
        sourceId,
        dedupKey,
        title: payload.title,
        body: payload.body,
        actionUrl: payload.actionUrl ?? null,
        deliveryChannels,
        externalDeliveryUnverified,
      });
    } catch (err) {
      if (err?.code === 11000) {
        const dup = await Notification.findOne({ dedupKey });
        if (dup) {
          dup.deliveryChannels = deliveryChannels;
          dup.externalDeliveryUnverified = externalDeliveryUnverified;
          await dup.save();
          return dup;
        }
      }
      throw err;
    }
  }

  async function processOutboxJobById(jobId, { now = new Date() } = {}) {
    const claimed = await NotificationOutboxJob.findOneAndUpdate(
      {
        _id: jobId,
        status: 'pending',
        scheduledFor: { $lte: now },
        $or: [{ nextRetryAt: null }, { nextRetryAt: { $lte: now } }],
      },
      {
        $set: { status: 'processing' },
        $inc: { attempts: 1 },
      },
      { returnDocument: 'after' },
    );

    if (!claimed) return null;

    const user = await User.findById(claimed.userId).select(
      'email username preferences.timezone notificationPreferences',
    );
    if (!user) {
      claimed.status = 'dead_letter';
      claimed.deadLetterReason = 'User account no longer exists.';
      claimed.processedAt = now;
      await claimed.save();
      return { status: 'dead_letter', job: claimed };
    }

    const prefs = resolvePrefs(user);
    if (prefs.categories[claimed.category] === false) {
      claimed.status = 'cancelled';
      claimed.deadLetterReason = 'Category disabled before dispatch.';
      claimed.processedAt = now;
      await claimed.save();
      return { status: 'cancelled', job: claimed };
    }

    const deliveryChannels = {
      inApp: prefs.channels.inApp
        ? { status: 'delivered', deliveredAt: now, error: null }
        : { status: 'disabled', deliveredAt: null, error: null },
      push: { status: 'disabled', deliveredAt: null, error: null },
      email: { status: 'disabled', deliveredAt: null, error: null },
    };

    let transientFailure = null;
    let externalDeliveryUnverified = false;

    // --- Push channel ---
    if (prefs.channels.push) {
      const devices = await NotificationDevice.find({ userId: user._id });
      if (devices.length === 0) {
        deliveryChannels.push = {
          status: 'skipped',
          deliveredAt: null,
          error: 'No registered push devices.',
        };
      } else {
        let deliveredCount = 0;
        let blockedMsg = null;
        let transientMsg = null;

        for (const dev of devices) {
          try {
            const res = await pushAdapter.sendPush({
              token: dev.token,
              platform: dev.platform,
              provider: dev.provider,
              title: claimed.payload.title,
              body: claimed.payload.body,
              actionUrl: claimed.payload.actionUrl,
            });
            if (res?.invalidToken) {
              // Automatically purge invalid or unregistered device tokens
              await NotificationDevice.deleteOne({ _id: dev._id });
              continue;
            }
            if (res?.delivered) {
              deliveredCount += 1;
            } else if (res?.blocked || res?.unverified) {
              blockedMsg = res.message || 'Push provider credentials missing.';
            } else {
              transientMsg = res?.message || 'Push provider delivery failed.';
            }
          } catch (err) {
            transientMsg = err?.message || 'Push adapter exception.';
          }
        }

        if (deliveredCount > 0 && !transientMsg) {
          deliveryChannels.push = { status: 'delivered', deliveredAt: now, error: null };
        } else if (transientMsg) {
          deliveryChannels.push = { status: 'failed', deliveredAt: null, error: transientMsg };
          transientFailure = transientMsg;
        } else if (blockedMsg) {
          deliveryChannels.push = { status: 'unverified', deliveredAt: null, error: blockedMsg };
          externalDeliveryUnverified = true;
        } else {
          // Only invalid tokens existed and were purged
          deliveryChannels.push = {
            status: 'skipped',
            deliveredAt: null,
            error: 'Invalid device tokens removed; no valid devices left.',
          };
        }
      }
    }

    // --- Email channel ---
    if (prefs.channels.email) {
      try {
        const res = await mailAdapter.sendMail({
          to: user.email,
          template: `notification-${claimed.category}`,
          subject: claimed.payload.title,
          text: claimed.payload.body,
        });
        if (res?.delivered) {
          deliveryChannels.email = { status: 'delivered', deliveredAt: now, error: null };
        } else if (res?.blocked) {
          deliveryChannels.email = {
            status: 'unverified',
            deliveredAt: null,
            error: res.message || 'SMTP credentials are not configured.',
          };
          externalDeliveryUnverified = true;
        } else {
          const errMsg = res?.message || 'Email provider delivery failed.';
          deliveryChannels.email = { status: 'failed', deliveredAt: null, error: errMsg };
          transientFailure = transientFailure || errMsg;
        }
      } catch (err) {
        const errMsg = err?.message || 'Mail adapter error.';
        deliveryChannels.email = { status: 'failed', deliveredAt: null, error: errMsg };
        transientFailure = transientFailure || errMsg;
      }
    }

    // Upsert inbox notification idempotently by dedupKey when in-app is enabled or failure visibility is needed
    let notificationDoc = null;
    if (prefs.channels.inApp || transientFailure || externalDeliveryUnverified) {
      notificationDoc = await upsertNotificationRecord({
        userId: user._id,
        category: claimed.category,
        sourceType: claimed.sourceType,
        sourceId: claimed.sourceId,
        dedupKey: claimed.dedupKey,
        payload: claimed.payload,
        deliveryChannels,
        externalDeliveryUnverified,
      });
    }

    if (transientFailure) {
      claimed.lastError = transientFailure;
      if (claimed.attempts >= claimed.maxAttempts) {
        claimed.status = 'dead_letter';
        claimed.deadLetterReason = transientFailure;
        claimed.processedAt = now;
      } else {
        const backoffMs = Math.pow(2, claimed.attempts) * 30 * 1000;
        claimed.status = 'pending';
        claimed.nextRetryAt = new Date(now.getTime() + backoffMs);
      }
      await claimed.save();
      return { status: claimed.status, job: claimed, notification: notificationDoc };
    }

    claimed.status = 'delivered';
    claimed.lastError = null;
    claimed.processedAt = now;
    await claimed.save();

    return { status: 'delivered', job: claimed, notification: notificationDoc };
  }

  async function processOutboxBatch({ userId = null, limit = 25, now = new Date() } = {}) {
    const query = {
      status: 'pending',
      scheduledFor: { $lte: now },
      $or: [{ nextRetryAt: null }, { nextRetryAt: { $lte: now } }],
      ...(userId ? { userId } : {}),
    };
    const jobs = await NotificationOutboxJob.find(query)
      .sort({ scheduledFor: 1 })
      .limit(limit)
      .select('_id');

    const results = [];
    for (const j of jobs) {
      const outcome = await processOutboxJobById(j._id, { now });
      if (outcome) results.push(outcome);
    }
    return results;
  }

  async function syncAndDispatchUserReminders(userId, { now = new Date() } = {}) {
    const user = await User.findById(userId).select(
      'preferences.timezone reminderSettings notificationPreferences',
    );
    if (!user) {
      throw new AppError(404, 'NOT_FOUND', 'User account was not found.');
    }

    const prefs = resolvePrefs(user);
    const tz = prefs.timezone || 'UTC';
    const localNow = getLocalDateTimeParts(now, tz);

    // 1. Reading Goal reminders
    if (user.reminderSettings?.enabled) {
      const activeGoals = await ReadingGoal.find({ userId, status: 'active' });
      const prefMins = parseHHMM(user.reminderSettings.preferredTime || '20:00').totalMinutes;
      const days = user.reminderSettings.daysOfWeek || [0, 1, 2, 3, 4, 5, 6];

      if (days.includes(localNow.weekday) && localNow.totalMinutes >= prefMins) {
        for (const goal of activeGoals) {
          await enqueueNotification({
            userId,
            category: 'goal',
            sourceType: 'ReadingGoal',
            sourceId: String(goal._id),
            dedupKey: `goal:${String(goal._id)}:${localNow.dateStr}:t${goal.target}`,
            title: `Reading Goal Reminder: ${goal.title}`,
            body: `Time for today's reading session toward your ${goal.target} ${goal.metric} goal.`,
            actionUrl: '/goals',
            scheduledFor: now,
          });
        }
      }
    }

    // 2. Physical Loan due/overdue reminders (within next 24h or overdue)
    const next24h = new Date(now.getTime() + 24 * 60 * 60 * 1000);
    const dueLoans = await Loan.find({
      ownerId: userId,
      isActive: true,
      reminderEnabled: true,
      dueDate: { $ne: null, $lte: next24h },
    });
    for (const loan of dueLoans) {
      const dueStr = new Date(loan.dueDate).toISOString().slice(0, 10);
      const isOverdue = new Date(loan.dueDate).getTime() < now.getTime();
      await enqueueNotification({
        userId,
        category: 'loan',
        sourceType: 'Loan',
        sourceId: String(loan._id),
        dedupKey: `loan:${String(loan._id)}:due:${dueStr}:${localNow.dateStr}`,
        title: isOverdue
          ? `Overdue Book Loan (${loan.borrowerAlias})`
          : `Loan Due Soon (${loan.borrowerAlias})`,
        body: isOverdue
          ? `Loan to ${loan.borrowerAlias} was due on ${dueStr}.`
          : `Loan to ${loan.borrowerAlias} is due on ${dueStr}.`,
        actionUrl: '/library/physical',
        scheduledFor: now,
      });
    }

    // 3. Reading Event reminders
    const participants = await EventParticipant.find({
      userId,
      status: 'joined',
      'reminderSettings.enabled': true,
    });
    for (const part of participants) {
      const endsAt = new Date(part.ruleSnapshot?.endsAt);
      const notifyHrs = Number(part.reminderSettings?.notifyBeforeEndHours ?? 12);
      const thresholdMs = notifyHrs * 60 * 60 * 1000;
      const diffMs = endsAt.getTime() - now.getTime();
      if (diffMs > 0 && diffMs <= thresholdMs) {
        await enqueueNotification({
          userId,
          category: 'event',
          sourceType: 'ReadingEvent',
          sourceId: String(part.eventId),
          dedupKey: `event:${String(part.eventId)}:${String(userId)}:ending`,
          title: `Challenge Ending Soon: ${part.ruleSnapshot?.title || 'Reading Event'}`,
          body: `Your event finishes within ${notifyHrs} hours (${part.progressValue}/${part.ruleSnapshot?.targetValue}).`,
          actionUrl: `/events/${String(part.eventId)}`,
          scheduledFor: now,
        });
      }
    }

    // 4. Club Meeting reminders (within next 24h)
    const activeMemberships = await ClubMember.find({ userId, status: 'active' }).select('clubId');
    if (activeMemberships.length > 0) {
      const clubIds = activeMemberships.map((m) => m.clubId);
      const upcomingMeetings = await ClubMeeting.find({
        clubId: { $in: clubIds },
        status: 'scheduled',
        scheduledAt: { $gte: now, $lte: next24h },
      });
      for (const meeting of upcomingMeetings) {
        await enqueueNotification({
          userId,
          category: 'club',
          sourceType: 'ClubMeeting',
          sourceId: String(meeting._id),
          dedupKey: `club_meeting:${String(meeting._id)}:${String(userId)}`,
          title: `Upcoming Club Meeting: ${meeting.title}`,
          body: `Scheduled for ${new Date(meeting.scheduledAt).toLocaleString()} (${meeting.timezone}).`,
          actionUrl: `/clubs/${String(meeting.clubId)}`,
          scheduledFor: now,
        });
      }
    }

    const processed = await processOutboxBatch({ userId, now });
    return { syncedAt: now.toISOString(), dispatchedCount: processed.length };
  }

  async function listNotifications(
    userId,
    { category, unreadOnly = 'false', page = 1, limit = 20 } = {},
  ) {
    const filter = {
      userId,
      ...(category ? { category } : {}),
      ...(unreadOnly === 'true' ? { isRead: false } : {}),
    };

    const [total, unreadCount, docs, deadLetterCount, pendingCount] = await Promise.all([
      Notification.countDocuments(filter),
      Notification.countDocuments({ userId, isRead: false }),
      Notification.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit),
      NotificationOutboxJob.countDocuments({ userId, status: 'dead_letter' }),
      NotificationOutboxJob.countDocuments({ userId, status: 'pending' }),
    ]);

    return {
      notifications: docs.map(sanitizeNotification),
      unreadCount,
      outboxSummary: {
        pendingCount,
        deadLetterCount,
        redisEnabled: Boolean(queueAdapter?.isRedisEnabled?.()),
        emailConfigured: Boolean(mailAdapter?.isConfigured?.()),
        pushConfigured: Boolean(pushAdapter?.isConfigured?.()),
      },
      pagination: buildPaginationMeta({ page, limit, total }),
    };
  }

  async function markNotificationRead(notificationId, userId) {
    const doc = await Notification.findById(notificationId);
    if (!doc) {
      throw new AppError(404, 'NOT_FOUND', 'Notification was not found.');
    }
    if (String(doc.userId) !== String(userId)) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have access to this notification.');
    }
    if (!doc.isRead) {
      doc.isRead = true;
      doc.readAt = new Date();
      await doc.save();
    }
    const unreadCount = await Notification.countDocuments({ userId, isRead: false });
    return { notification: sanitizeNotification(doc), unreadCount };
  }

  async function markAllNotificationsRead(userId) {
    const now = new Date();
    const res = await Notification.updateMany(
      { userId, isRead: false },
      { $set: { isRead: true, readAt: now } },
    );
    return { markedCount: res.modifiedCount || 0, unreadCount: 0 };
  }

  async function listDevices(userId) {
    const docs = await NotificationDevice.find({ userId }).sort({ createdAt: -1 });
    return { devices: docs.map(sanitizeDevice) };
  }

  async function registerDevice(userId, payload) {
    const existing = await NotificationDevice.findOne({ userId, token: payload.token });
    if (existing) {
      existing.platform = payload.platform;
      existing.provider = payload.provider;
      existing.label = payload.label ?? existing.label;
      existing.lastSeenAt = new Date();
      await existing.save();
      return { device: sanitizeDevice(existing), created: false };
    }

    const created = await NotificationDevice.create({
      userId,
      token: payload.token,
      platform: payload.platform,
      provider: payload.provider,
      label: payload.label ? sanitizePlainText(payload.label) : null,
      lastSeenAt: new Date(),
    });
    return { device: sanitizeDevice(created), created: true };
  }

  async function removeDevice(deviceId, userId) {
    const device = await NotificationDevice.findById(deviceId);
    if (!device) {
      throw new AppError(404, 'NOT_FOUND', 'Registered device was not found.');
    }
    if (String(device.userId) !== String(userId)) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have access to remove this device.');
    }
    await NotificationDevice.deleteOne({ _id: device._id });
    return { deletedId: String(device._id) };
  }

  async function getNotificationPreferences(userId) {
    const user = await User.findById(userId).select(
      'preferences.timezone notificationPreferences',
    );
    if (!user) {
      throw new AppError(404, 'NOT_FOUND', 'User account was not found.');
    }
    return {
      preferences: resolvePrefs(user),
      providerStatus: {
        emailConfigured: Boolean(mailAdapter?.isConfigured?.()),
        pushConfigured: Boolean(pushAdapter?.isConfigured?.()),
        redisConfigured: Boolean(queueAdapter?.isRedisEnabled?.()),
      },
    };
  }

  async function updateNotificationPreferences(userId, updates) {
    const user = await User.findById(userId);
    if (!user) {
      throw new AppError(404, 'NOT_FOUND', 'User account was not found.');
    }

    const current = resolvePrefs(user);
    const next = {
      channels: {
        inApp: updates.channels?.inApp ?? current.channels.inApp,
        push: updates.channels?.push ?? current.channels.push,
        email: updates.channels?.email ?? current.channels.email,
      },
      categories: {
        goal: updates.categories?.goal ?? current.categories.goal,
        loan: updates.categories?.loan ?? current.categories.loan,
        event: updates.categories?.event ?? current.categories.event,
        club: updates.categories?.club ?? current.categories.club,
        system: updates.categories?.system ?? current.categories.system,
      },
      quietHours: {
        enabled: updates.quietHours?.enabled ?? current.quietHours.enabled,
        startTime: updates.quietHours?.startTime ?? current.quietHours.startTime,
        endTime: updates.quietHours?.endTime ?? current.quietHours.endTime,
      },
      timezone: updates.timezone ?? current.timezone,
      browserPermission: updates.browserPermission ?? current.browserPermission,
    };

    user.notificationPreferences = next;
    await user.save();
    return getNotificationPreferences(userId);
  }

  return {
    enqueueNotification,
    processOutboxJobById,
    processOutboxBatch,
    syncAndDispatchUserReminders,
    listNotifications,
    markNotificationRead,
    markAllNotificationsRead,
    listDevices,
    registerDevice,
    removeDevice,
    getNotificationPreferences,
    updateNotificationPreferences,
  };
}
