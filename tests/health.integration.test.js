import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { connectDatabase, disconnectDatabase } from '../src/config/db.js';
import { parseEnv } from '../src/config/env.js';

const testEnv = parseEnv({
  ...process.env,
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  CORS_ORIGINS: 'http://localhost:5173',
  RATE_LIMIT_WINDOW_MS: '60000',
  RATE_LIMIT_MAX: '50',
  BODY_LIMIT: '1kb',
});

const app = createApp({ envConfig: testEnv });

describe('Step 01 foundation API integration (real test MongoDB)', () => {
  beforeAll(async () => {
    await connectDatabase(testEnv.activeMongoUri);
  });

  afterAll(async () => {
    await disconnectDatabase();
  });

  it('GET /api/v1/health returns 200 with standardized { data, meta } envelope and ISO timestamp', async () => {
    const res = await request(app).get('/api/v1/health');

    expect(res.status).toBe(200);
    expect(res.headers['x-request-id']).toBeTruthy();
    expect(res.body.data.status).toBe('ok');
    expect(res.body.data.service).toBe('readora-api');
    expect(res.body.data.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(res.body.meta.requestId).toBe(res.headers['x-request-id']);
  });

  it('GET /api/v1/ready returns 200 when MongoDB is connected', async () => {
    const res = await request(app).get('/api/v1/ready');

    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('ready');
    expect(res.body.data.checks.database).toBe('up');
  });

  it('distinguishes outages: /health stays 200 while /ready returns 503 when MongoDB disconnects', async () => {
    await disconnectDatabase();

    try {
      const healthRes = await request(app).get('/api/v1/health');
      expect(healthRes.status).toBe(200);
      expect(healthRes.body.data.status).toBe('ok');

      const readyRes = await request(app).get('/api/v1/ready');
      expect(readyRes.status).toBe(503);
      expect(readyRes.body).toEqual({
        error: {
          code: 'SERVICE_UNAVAILABLE',
          message: expect.any(String),
          details: [
            expect.objectContaining({
              component: 'database',
              status: 'down',
            }),
          ],
          requestId: readyRes.headers['x-request-id'],
        },
      });
    } finally {
      await connectDatabase(testEnv.activeMongoUri);
    }
  });

  it('returns standardized 404 error envelope for unknown routes', async () => {
    const res = await request(app).get('/api/v1/does-not-exist');

    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      error: {
        code: 'NOT_FOUND',
        message: expect.stringContaining('/api/v1/does-not-exist'),
        details: [],
        requestId: res.headers['x-request-id'],
      },
    });
  });

  it('enforces exact CORS origin allowlist', async () => {
    const allowedRes = await request(app)
      .get('/api/v1/health')
      .set('Origin', 'http://localhost:5173');
    expect(allowedRes.status).toBe(200);
    expect(allowedRes.headers['access-control-allow-origin']).toBe('http://localhost:5173');

    const deniedRes = await request(app)
      .get('/api/v1/health')
      .set('Origin', 'https://untrusted.example.com');
    expect(deniedRes.status).toBe(403);
    expect(deniedRes.body.error.code).toBe('CORS_ORIGIN_DENIED');
  });

  it('rejects oversized JSON payloads with 413 PAYLOAD_TOO_LARGE', async () => {
    const largePayload = { data: 'x'.repeat(2500) };
    const res = await request(app)
      .post('/api/v1/health')
      .send(largePayload);

    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('enforces rate limiting with standardized 429 error envelope', async () => {
    const strictApp = createApp({
      envConfig: parseEnv({
        ...process.env,
        NODE_ENV: 'test',
        RATE_LIMIT_WINDOW_MS: '60000',
        RATE_LIMIT_MAX: '2',
      }),
    });

    await request(strictApp).get('/api/v1/health').expect(200);
    await request(strictApp).get('/api/v1/health').expect(200);
    const limited = await request(strictApp).get('/api/v1/health');

    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe('RATE_LIMIT_EXCEEDED');
    expect(limited.body.error.requestId).toBeTruthy();
  });
});
