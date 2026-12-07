import 'dotenv/config';
import { z } from 'zod';

const DEV_TEST_FALLBACK_JWT_SECRET = 'local-dev-only-readora-jwt-access-secret-32chars';

const optionalNonEmptyString = z.preprocess(
  (val) => (typeof val === 'string' && val.trim() === '' ? undefined : val),
  z.string().trim().min(1).optional(),
);

const optionalPositiveInt = z.preprocess(
  (val) => (val === '' || val === undefined || val === null ? undefined : val),
  z.coerce.number().int().positive().optional(),
);

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(5000),
  MONGODB_URI: z.string().trim().min(1).default('mongodb://127.0.0.1:27017/readora_dev'),
  MONGODB_TEST_URI: z.string().trim().min(1).default('mongodb://127.0.0.1:27017/readora_test'),
  CORS_ORIGINS: z.string().trim().default('http://localhost:5173,http://127.0.0.1:5173'),
  FRONTEND_APP_URL: z.string().trim().url().default('http://localhost:5173'),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(15 * 60 * 1000),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(100),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(20),
  BODY_LIMIT: z.string().trim().min(1).default('100kb'),
  JWT_ACCESS_SECRET: optionalNonEmptyString,
  JWT_ACCESS_TTL: z.string().trim().min(1).default('15m'),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(7),
  REFRESH_COOKIE_NAME: z.string().trim().min(1).default('readora_refresh'),
  COOKIE_SECURE: z.enum(['auto', 'true', 'false']).default('auto'),
  COOKIE_SAME_SITE: z.enum(['lax', 'strict', 'none']).default('lax'),
  PASSWORD_RESET_TTL_MINUTES: z.coerce.number().int().min(5).max(1440).default(30),
  EMAIL_VERIFICATION_TTL_HOURS: z.coerce.number().int().min(1).max(168).default(24),
  SMTP_HOST: optionalNonEmptyString,
  SMTP_PORT: optionalPositiveInt,
  SMTP_USER: optionalNonEmptyString,
  SMTP_PASS: optionalNonEmptyString,
  MAIL_FROM: optionalNonEmptyString,
  PROVIDER_TIMEOUT_MS: z.coerce.number().int().min(200).max(30000).default(4000),
  PROVIDER_CACHE_TTL_MS: z.coerce.number().int().min(1000).max(3600000).default(300000),
  PROVIDER_RATE_LIMIT_MAX: z.coerce.number().int().min(1).max(1000).default(30),
  GOOGLE_BOOKS_API_KEY: optionalNonEmptyString,
  REDIS_URL: optionalNonEmptyString,
  FCM_SERVER_KEY: optionalNonEmptyString,
  WEB_PUSH_VAPID_PUBLIC_KEY: optionalNonEmptyString,
  WEB_PUSH_VAPID_PRIVATE_KEY: optionalNonEmptyString,
  AI_PROVIDER: z.enum(['none', 'openai_compatible']).default('none'),
  AI_API_KEY: optionalNonEmptyString,
  AI_BASE_URL: optionalNonEmptyString,
  AI_MODEL: z.string().trim().min(1).default('gpt-4o-mini'),
  AI_DAILY_REQUEST_LIMIT: z.coerce.number().int().min(1).max(200).default(15),
  AI_DAILY_TOKEN_BUDGET: z.coerce.number().int().min(100).max(500000).default(12000),
  PAYMENT_PROVIDER: z.enum(['none', 'sandbox_hmac']).default('none'),
  PAYMENT_WEBHOOK_SECRET: optionalNonEmptyString,
  MONETIZATION_SANDBOX_ENABLED: z.enum(['true', 'false']).default('false'),
  AFFILIATE_TAG: optionalNonEmptyString,
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .optional(),
});

/**
 * Parse and validate process environment variables.
 * @param {Record<string, string | undefined>} rawEnv
 */
export function parseEnv(rawEnv = process.env) {
  const parsed = envSchema.safeParse(rawEnv);
  if (!parsed.success) {
    const formatted = parsed.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${formatted}`);
  }

  const data = parsed.data;
  const corsOrigins = data.CORS_ORIGINS.split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  if (data.NODE_ENV === 'production' && corsOrigins.includes('*')) {
    throw new Error('Wildcard CORS origin (*) is not allowed in production');
  }

  if (data.NODE_ENV === 'production' && (!data.JWT_ACCESS_SECRET || data.JWT_ACCESS_SECRET.length < 32)) {
    throw new Error('JWT_ACCESS_SECRET must be at least 32 characters in production');
  }

  const cookieSecure =
    data.COOKIE_SECURE === 'auto'
      ? data.NODE_ENV === 'production'
      : data.COOKIE_SECURE === 'true';

  if (data.COOKIE_SAME_SITE === 'none' && !cookieSecure) {
    throw new Error('COOKIE_SAME_SITE=none requires COOKIE_SECURE=true');
  }

  const mailConfigured = Boolean(
    data.SMTP_HOST && data.SMTP_PORT && data.SMTP_USER && data.SMTP_PASS && data.MAIL_FROM,
  );
  const pushConfigured = Boolean(
    data.FCM_SERVER_KEY || (data.WEB_PUSH_VAPID_PUBLIC_KEY && data.WEB_PUSH_VAPID_PRIVATE_KEY),
  );
  const redisConfigured = Boolean(data.REDIS_URL);
  const aiConfigured = Boolean(data.AI_API_KEY);
  const monetizationSandboxEnabled =
    data.MONETIZATION_SANDBOX_ENABLED === 'true' && data.PAYMENT_PROVIDER !== 'none';

  return {
    ...data,
    corsOrigins,
    jwtAccessSecret: data.JWT_ACCESS_SECRET ?? DEV_TEST_FALLBACK_JWT_SECRET,
    cookieSecure,
    mailConfigured,
    pushConfigured,
    redisConfigured,
    aiConfigured,
    monetizationSandboxEnabled,
    activeMongoUri: data.NODE_ENV === 'test' ? data.MONGODB_TEST_URI : data.MONGODB_URI,
    logLevel: data.LOG_LEVEL ?? (data.NODE_ENV === 'test' ? 'silent' : 'info'),
  };
}

export const env = parseEnv(process.env);
