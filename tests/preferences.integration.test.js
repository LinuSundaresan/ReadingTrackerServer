import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { connectDatabase, disconnectDatabase } from '../src/config/db.js';
import { parseEnv } from '../src/config/env.js';
import { RefreshSession } from '../src/modules/auth/refreshSession.model.js';
import { User } from '../src/modules/users/user.model.js';

const testEnv = parseEnv({
  ...process.env,
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  CORS_ORIGINS: 'http://localhost:5173',
  RATE_LIMIT_WINDOW_MS: '60000',
  RATE_LIMIT_MAX: '200',
  AUTH_RATE_LIMIT_MAX: '100',
  JWT_ACCESS_SECRET: 'test-suite-jwt-access-secret-key-32-chars',
});

const app = createApp({ envConfig: testEnv });

describe('Step 03 preferences & onboarding API integration (real test MongoDB)', () => {
  beforeAll(async () => {
    await connectDatabase(testEnv.activeMongoUri);
  });

  beforeEach(async () => {
    await Promise.all([User.deleteMany({}), RefreshSession.deleteMany({})]);
  });

  afterAll(async () => {
    await Promise.all([User.deleteMany({}), RefreshSession.deleteMany({})]);
    await disconnectDatabase();
  });

  it('requires authentication for preferences and onboarding endpoints', async () => {
    await request(app).get('/api/v1/me/preferences').expect(401);
    await request(app).patch('/api/v1/me/preferences').send({ dailyMinutesGoal: 30 }).expect(401);
    await request(app).post('/api/v1/me/onboarding/skip').expect(401);
  });

  it('persists onboarding preferences, validates IANA timezone & bounds, and isolates two users', async () => {
    const regA = await request(app).post('/api/v1/auth/register').send({
      email: 'prefs_a@example.com',
      username: 'prefs_alice',
      password: 'Password123!',
    });
    const regB = await request(app).post('/api/v1/auth/register').send({
      email: 'prefs_b@example.com',
      username: 'prefs_bob',
      password: 'Password123!',
    });

    const tokenA = regA.body.data.accessToken;
    const tokenB = regB.body.data.accessToken;

    // Initial defaults
    const initialA = await request(app)
      .get('/api/v1/me/preferences')
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect(initialA.body.data.preferences).toEqual({
      languages: [],
      genres: [],
      timezone: 'UTC',
      dailyMinutesGoal: 20,
      yearlyBooksGoal: 12,
      privacy: {
        profileVisibility: 'private',
        showReadingActivity: false,
      },
      appearance: {
        theme: 'light',
        reducedMotion: 'system',
      },
    });
    expect(initialA.body.data.onboarding.status).toBe('pending');

    // Invalid timezone and out-of-range values rejected
    await request(app)
      .patch('/api/v1/me/preferences')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ timezone: 'Mars/Olympus' })
      .expect(400);

    await request(app)
      .patch('/api/v1/me/preferences')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ dailyMinutesGoal: 2 })
      .expect(400);

    // Valid onboarding save persists across requests and fresh login
    const updatedA = await request(app)
      .patch('/api/v1/me/preferences')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        languages: ['Malayalam', 'English', 'malayalam'],
        genres: ['Literary Fiction', 'Poetry'],
        timezone: 'Asia/Kolkata',
        dailyMinutesGoal: 45,
        yearlyBooksGoal: 30,
        privacy: {
          profileVisibility: 'followers',
          showReadingActivity: true,
        },
        appearance: {
          theme: 'dark',
          reducedMotion: 'reduce',
        },
        completeOnboarding: true,
      })
      .expect(200);

    expect(updatedA.body.data.preferences).toEqual({
      languages: ['Malayalam', 'English'],
      genres: ['Literary Fiction', 'Poetry'],
      timezone: 'Asia/Kolkata',
      dailyMinutesGoal: 45,
      yearlyBooksGoal: 30,
      privacy: {
        profileVisibility: 'followers',
        showReadingActivity: true,
      },
      appearance: {
        theme: 'dark',
        reducedMotion: 'reduce',
      },
    });
    expect(updatedA.body.data.onboarding.status).toBe('completed');
    expect(updatedA.body.data.onboarding.completedAt).toBeTruthy();

    // Bob's preferences remain untouched (isolated per user)
    const prefsB = await request(app)
      .get('/api/v1/me/preferences')
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(200);
    expect(prefsB.body.data.preferences.timezone).toBe('UTC');
    expect(prefsB.body.data.preferences.appearance.theme).toBe('light');
    expect(prefsB.body.data.onboarding.status).toBe('pending');

    // Bob skips onboarding
    const skippedB = await request(app)
      .post('/api/v1/me/onboarding/skip')
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(200);
    expect(skippedB.body.data.onboarding.status).toBe('skipped');
    expect(skippedB.body.data.onboarding.skippedAt).toBeTruthy();

    // Fresh login for Alice still returns persisted preferences
    const loginA = await request(app)
      .post('/api/v1/auth/login')
      .send({ identifier: 'prefs_a@example.com', password: 'Password123!' })
      .expect(200);
    expect(loginA.body.data.user.preferences.dailyMinutesGoal).toBe(45);
    expect(loginA.body.data.user.preferences.appearance.theme).toBe('dark');
  });
});
