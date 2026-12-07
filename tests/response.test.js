import { describe, expect, it } from 'vitest';
import { parseEnv } from '../src/config/env.js';
import { buildPaginationMeta, toIsoTimestamp } from '../src/shared/utils/response.js';

describe('response utilities', () => {
  it('formats dates as ISO-8601 UTC strings', () => {
    const iso = toIsoTimestamp('2026-11-29T12:00:00.000Z');
    expect(iso).toBe('2026-11-29T12:00:00.000Z');
    expect(iso).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  });

  it('throws on invalid dates', () => {
    expect(() => toIsoTimestamp('not-a-date')).toThrow();
  });

  it('builds consistent pagination metadata', () => {
    expect(buildPaginationMeta({ page: 2, limit: 10, total: 35 })).toEqual({
      page: 2,
      limit: 10,
      total: 35,
      totalPages: 4,
      hasNextPage: true,
      hasPrevPage: true,
    });

    expect(buildPaginationMeta({ page: 1, limit: 20, total: 0 })).toEqual({
      page: 1,
      limit: 20,
      total: 0,
      totalPages: 0,
      hasNextPage: false,
      hasPrevPage: false,
    });
  });
});

describe('environment validation', () => {
  it('selects MONGODB_TEST_URI when NODE_ENV is test', () => {
    const parsed = parseEnv({
      NODE_ENV: 'test',
      MONGODB_URI: 'mongodb://127.0.0.1:27017/readora_dev',
      MONGODB_TEST_URI: 'mongodb://127.0.0.1:27017/readora_test',
      CORS_ORIGINS: 'http://localhost:5173, http://127.0.0.1:5173',
    });

    expect(parsed.activeMongoUri).toBe('mongodb://127.0.0.1:27017/readora_test');
    expect(parsed.corsOrigins).toEqual(['http://localhost:5173', 'http://127.0.0.1:5173']);
  });

  it('rejects wildcard CORS origin in production', () => {
    expect(() =>
      parseEnv({
        NODE_ENV: 'production',
        CORS_ORIGINS: '*',
      }),
    ).toThrow(/Wildcard CORS/);
  });
});
