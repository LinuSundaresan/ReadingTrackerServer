import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { connectDatabase, disconnectDatabase } from '../src/config/db.js';
import { parseEnv } from '../src/config/env.js';
import { RefreshSession } from '../src/modules/auth/refreshSession.model.js';
import { Book } from '../src/modules/catalogue/book.model.js';
import { BookEdition } from '../src/modules/catalogue/bookEdition.model.js';
import { BookClub } from '../src/modules/clubs/bookClub.model.js';
import { ClubMeeting } from '../src/modules/clubs/clubMeeting.model.js';
import { ClubMember } from '../src/modules/clubs/clubMember.model.js';
import { EventParticipant } from '../src/modules/events/eventParticipant.model.js';
import { ReadingEvent } from '../src/modules/events/readingEvent.model.js';
import { ReadingGoal } from '../src/modules/goals/goal.model.js';
import { Notification } from '../src/modules/notifications/notification.model.js';
import { NotificationDevice } from '../src/modules/notifications/notificationDevice.model.js';
import { NotificationOutboxJob } from '../src/modules/notifications/notificationOutbox.model.js';
import {
  computeEffectiveSendTime,
  getLocalDateTimeParts,
} from '../src/modules/notifications/reminderScheduler.js';
import { LibraryItem } from '../src/modules/physicalLibrary/libraryItem.model.js';
import { Loan } from '../src/modules/physicalLibrary/loan.model.js';
import { User } from '../src/modules/users/user.model.js';

const testEnv = parseEnv({
  ...process.env,
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  CORS_ORIGINS: 'http://localhost:5173',
  RATE_LIMIT_WINDOW_MS: '60000',
  RATE_LIMIT_MAX: '500',
  JWT_ACCESS_SECRET: 'test-suite-jwt-access-secret-key-32-chars',
});

const ORIGIN = 'http://localhost:5173';

// Default app without SMTP or FCM credentials
const unconfiguredApp = createApp({ envConfig: testEnv });

// Controllable custom transport app for testing retries, invalid token removal, and dead letters
let pushTransportMode = 'fail_transient';
let mailTransportMode = 'deliver';
const customPushTransport = {
  async send({ token }) {
    if (token.startsWith('stale_token')) {
      return { delivered: false, invalidToken: true, message: 'UNREGISTERED' };
    }
    if (pushTransportMode === 'fail_transient') {
      return { delivered: false, blocked: false, message: 'FCM 503 temporary outage' };
    }
    return { delivered: true };
  },
};
const customMailTransport = {
  async send() {
    if (mailTransportMode === 'fail') {
      return { delivered: false, blocked: false, message: 'SMTP relay timeout' };
    }
    return { delivered: true };
  },
};

const customApp = createApp({
  envConfig: testEnv,
  pushAdapter: {
    isConfigured: () => true,
    sendPush: (args) => customPushTransport.send(args),
  },
  mailAdapter: {
    isConfigured: () => true,
    sendMail: (args) => customMailTransport.send(args),
    sendVerificationEmail: () => ({ delivered: true }),
    sendPasswordResetEmail: () => ({ delivered: true }),
  },
});

async function cleanupCollections() {
  await Promise.all([
    User.deleteMany({}),
    RefreshSession.deleteMany({}),
    Book.deleteMany({}),
    BookEdition.deleteMany({}),
    LibraryItem.deleteMany({}),
    Loan.deleteMany({}),
    ReadingGoal.deleteMany({}),
    ReadingEvent.deleteMany({}),
    EventParticipant.deleteMany({}),
    BookClub.deleteMany({}),
    ClubMember.deleteMany({}),
    ClubMeeting.deleteMany({}),
    Notification.deleteMany({}),
    NotificationDevice.deleteMany({}),
    NotificationOutboxJob.deleteMany({}),
  ]);
}

async function registerUser(appInstance, suffix) {
  const res = await request(appInstance)
    .post('/api/v1/auth/register')
    .set('Origin', ORIGIN)
    .send({
      email: `notif_${suffix}@example.com`,
      username: `notif_${suffix}`,
      password: 'Password123!',
    });
  return {
    token: res.body.data.accessToken,
    user: res.body.data.user,
  };
}

describe('Step 23 Notifications, quiet hours/DST, outbox retries & device management (real test MongoDB)', () => {
  beforeAll(async () => {
    await connectDatabase(testEnv.MONGODB_TEST_URI);
  });

  beforeEach(async () => {
    pushTransportMode = 'fail_transient';
    mailTransportMode = 'deliver';
    await cleanupCollections();
  });

  afterAll(async () => {
    await cleanupCollections();
    await disconnectDatabase();
  });

  it('handles quiet hours & DST transitions cleanly, keeps in-app working when credentials are absent, and cancels scheduled goal reminders on goal updates', async () => {
    // 1. Quiet hours & DST math (America/New_York 2026-03-08 spring-forward: 02:00 skipped -> 03:00 EDT)
    const springNightUtc = new Date('2026-03-08T04:30:00.000Z'); // 23:30 EST Mar 7
    const shifted = computeEffectiveSendTime({
      candidateUtc: springNightUtc,
      quietHours: { enabled: true, startTime: '22:00', endTime: '07:00' },
      timeZone: 'America/New_York',
    });
    const shiftedLocal = getLocalDateTimeParts(shifted, 'America/New_York');
    expect(shiftedLocal.dateStr).toBe('2026-03-08');
    expect(shiftedLocal.hour).toBe(7);
    expect(shifted.getTime()).toBeGreaterThan(springNightUtc.getTime());

    // Daytime outside quiet hours stays untouched
    const afternoonUtc = new Date('2026-07-10T18:00:00.000Z'); // 14:00 EDT
    const unchanged = computeEffectiveSendTime({
      candidateUtc: afternoonUtc,
      quietHours: { enabled: true, startTime: '22:00', endTime: '07:00' },
      timeZone: 'America/New_York',
    });
    expect(unchanged.getTime()).toBe(afternoonUtc.getTime());

    // 2. Unconfigured credentials: email/push enabled -> marked unverified, in-app delivered cleanly
    const { token, user } = await registerUser(unconfiguredApp, 'unconf');
    const prefRes = await request(unconfiguredApp)
      .patch('/api/v1/me/notification-preferences')
      .set('Authorization', `Bearer ${token}`)
      .set('Origin', ORIGIN)
      .send({
        channels: { inApp: true, push: true, email: true },
        categories: { goal: true, loan: true, event: true, club: false },
        quietHours: { enabled: false, startTime: '22:00', endTime: '07:00' },
        timezone: 'UTC',
      });
    expect(prefRes.status).toBe(200);
    expect(prefRes.body.data.providerStatus.emailConfigured).toBe(false);
    expect(prefRes.body.data.providerStatus.pushConfigured).toBe(false);

    // Register a device so push channel attempts & reports unverified
    await request(unconfiguredApp)
      .post('/api/v1/devices')
      .set('Authorization', `Bearer ${token}`)
      .set('Origin', ORIGIN)
      .send({ token: 'webpush_endpoint_123456', platform: 'web', provider: 'webpush' });

    // Create a due physical loan and disabled-category club meeting
    const bookRes = await request(unconfiguredApp)
      .post('/api/v1/books')
      .set('Authorization', `Bearer ${token}`)
      .set('Origin', ORIGIN)
      .send({ title: 'Lent Copy Book', authors: ['Author'], pageCount: 150 });
    const itemRes = await request(unconfiguredApp)
      .post('/api/v1/library/items')
      .set('Authorization', `Bearer ${token}`)
      .set('Origin', ORIGIN)
      .send({
        editionId: bookRes.body.data.edition.id,
        ownershipType: 'owned',
        condition: 'good',
      });
    expect(itemRes.status).toBe(201);
    await request(unconfiguredApp)
      .post('/api/v1/library/loans')
      .set('Authorization', `Bearer ${token}`)
      .set('Origin', ORIGIN)
      .send({
        libraryItemId: itemRes.body.data.item.id,
        borrowerAlias: 'Sam',
        dueDate: new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString(),
        reminderEnabled: true,
      });

    // Club meeting (disabled category 'club' -> must not notify)
    const clubRes = await request(unconfiguredApp)
      .post('/api/v1/clubs')
      .set('Authorization', `Bearer ${token}`)
      .set('Origin', ORIGIN)
      .send({ name: 'Test Mute Club', visibility: 'public' });
    await request(unconfiguredApp)
      .post(`/api/v1/clubs/${clubRes.body.data.club.id}/meetings`)
      .set('Authorization', `Bearer ${token}`)
      .set('Origin', ORIGIN)
      .send({
        title: 'Muted Club Meetup',
        scheduledAt: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
        timezone: 'UTC',
      });

    // Dispatch reminders -> Loan notification delivered in-app, email/push marked unverified, club skipped!
    const disp = await request(unconfiguredApp)
      .post('/api/v1/notifications/dispatch')
      .set('Authorization', `Bearer ${token}`)
      .set('Origin', ORIGIN);
    expect(disp.status).toBe(200);

    const inbox = await request(unconfiguredApp)
      .get('/api/v1/notifications')
      .set('Authorization', `Bearer ${token}`);
    expect(inbox.status).toBe(200);
    expect(inbox.body.data.unreadCount).toBe(1);
    const notif = inbox.body.data.notifications[0];
    expect(notif.category).toBe('loan');
    expect(notif.externalDeliveryUnverified).toBe(true);
    expect(notif.deliveryChannels.inApp.status).toBe('delivered');
    expect(notif.deliveryChannels.push.status).toBe('unverified');
    expect(notif.deliveryChannels.email.status).toBe('unverified');

    // Mark read & verify unreadCount drops cleanly
    const markRes = await request(unconfiguredApp)
      .patch(`/api/v1/notifications/${notif.id}/read`)
      .set('Authorization', `Bearer ${token}`)
      .set('Origin', ORIGIN);
    expect(markRes.status).toBe(200);
    expect(markRes.body.data.unreadCount).toBe(0);

    // 3. Goal change/pause cancels pending scheduled goal reminders cleanly
    const goalRes = await request(unconfiguredApp)
      .post('/api/v1/goals')
      .set('Authorization', `Bearer ${token}`)
      .set('Origin', ORIGIN)
      .send({ title: 'Evening Pages', metric: 'pages', period: 'daily', target: 25 });
    const goalId = goalRes.body.data.goal.id;

    await unconfiguredApp.locals.notificationsService.enqueueNotification({
      userId: user.id,
      category: 'goal',
      sourceType: 'ReadingGoal',
      sourceId: goalId,
      dedupKey: `goal:${goalId}:scheduled-test`,
      title: 'Goal Reminder',
      body: 'Read 25 pages tonight',
      scheduledFor: new Date(Date.now() + 3600000),
    });

    await request(unconfiguredApp)
      .patch(`/api/v1/goals/${goalId}`)
      .set('Authorization', `Bearer ${token}`)
      .set('Origin', ORIGIN)
      .send({ action: 'pause' });

    const cancelledJob = await NotificationOutboxJob.findOne({
      dedupKey: `goal:${goalId}:scheduled-test`,
    });
    expect(cancelledJob.status).toBe('cancelled');
  });

  it('prevents duplicate inbox notifications across retries, removes invalid tokens, honors disabled channels, and moves permanent failures to dead_letter', async () => {
    const { token, user } = await registerUser(customApp, 'retry');

    await request(customApp)
      .patch('/api/v1/me/notification-preferences')
      .set('Authorization', `Bearer ${token}`)
      .set('Origin', ORIGIN)
      .send({
        channels: { inApp: true, push: true, email: false },
      });

    // Register one stale invalid token and one valid token
    await request(customApp)
      .post('/api/v1/devices')
      .set('Authorization', `Bearer ${token}`)
      .set('Origin', ORIGIN)
      .send({ token: 'stale_token_expired_999', platform: 'android', provider: 'fcm' });
    await request(customApp)
      .post('/api/v1/devices')
      .set('Authorization', `Bearer ${token}`)
      .set('Origin', ORIGIN)
      .send({ token: 'valid_token_active_111', platform: 'web', provider: 'webpush' });

    const enq = await customApp.locals.notificationsService.enqueueNotification({
      userId: user.id,
      category: 'event',
      sourceType: 'ReadingEvent',
      sourceId: 'evt-retry-1',
      dedupKey: `event:retry:${user.id}`,
      title: 'Event Starting',
      body: 'Weekend Sprint begins soon!',
      scheduledFor: new Date(Date.now() - 1000),
      maxAttempts: 2,
    });
    expect(enq.enqueued).toBe(true);

    // Attempt 1: push transient failure -> Notification upserted once, email remains disabled, stale token removed!
    const res1 = await customApp.locals.notificationsService.processOutboxBatch({
      userId: user.id,
      now: new Date(),
    });
    expect(res1[0].status).toBe('pending');
    expect(res1[0].job.attempts).toBe(1);
    expect(res1[0].job.lastError).toContain('FCM 503');

    const devicesLeft = await NotificationDevice.find({ userId: user.id });
    expect(devicesLeft).toHaveLength(1);
    expect(devicesLeft[0].token).toBe('valid_token_active_111');

    // Attempt 2 after retry window -> maxAttempts (2) exhausted -> dead_letter, STILL only 1 inbox Notification!
    const futureRetryTime = new Date(Date.now() + 5 * 60 * 1000);
    const res2 = await customApp.locals.notificationsService.processOutboxBatch({
      userId: user.id,
      now: futureRetryTime,
    });
    expect(res2[0].status).toBe('dead_letter');
    expect(res2[0].job.deadLetterReason).toContain('FCM 503');

    const notifCount = await Notification.countDocuments({ userId: user.id });
    expect(notifCount).toBe(1);

    const inbox = await request(customApp)
      .get('/api/v1/notifications')
      .set('Authorization', `Bearer ${token}`);
    expect(inbox.body.data.notifications).toHaveLength(1);
    expect(inbox.body.data.notifications[0].deliveryChannels.push.status).toBe('failed');
    expect(inbox.body.data.notifications[0].deliveryChannels.email.status).toBe('disabled');
    expect(inbox.body.data.outboxSummary.deadLetterCount).toBe(1);
  });
});
