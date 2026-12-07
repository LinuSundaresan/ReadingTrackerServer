import { z } from 'zod';
import { isValidIanaTimeZone } from '../users/user.validation.js';

const isoDatePattern = /^\d{4}-\d{2}-\d{2}$/;
const isoDateSchema = z.string().regex(isoDatePattern, 'Date must be formatted as YYYY-MM-DD.');

export const STATS_PRESETS = [
  'daily',
  'weekly',
  'monthly',
  'yearly',
  '7d',
  '30d',
  '90d',
  'ytd',
  'all',
];

const timezoneSchema = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .refine(isValidIanaTimeZone, 'Invalid IANA time zone identifier.')
  .optional();

export const statsFilterQuerySchema = z
  .object({
    preset: z.enum(STATS_PRESETS).default('30d'),
    from: isoDateSchema.optional(),
    to: isoDateSchema.optional(),
    timezone: timezoneSchema,
  })
  .strict()
  .refine((val) => !(val.from && val.to && val.from > val.to), {
    message: '`from` date cannot be after `to` date.',
  });

export const statsHeatmapQuerySchema = z
  .object({
    year: z.coerce.number().int().min(2000).max(2100).optional(),
    from: isoDateSchema.optional(),
    to: isoDateSchema.optional(),
    timezone: timezoneSchema,
  })
  .strict()
  .refine((val) => !(val.from && val.to && val.from > val.to), {
    message: '`from` date cannot be after `to` date.',
  });

export const statsWrappedQuerySchema = z
  .object({
    year: z.coerce.number().int().min(2000).max(2100).optional(),
    timezone: timezoneSchema,
  })
  .strict();

export const statsExportQuerySchema = z
  .object({
    report: z.enum(['daily', 'monthly', 'breakdown', 'goals', 'records']).default('daily'),
    preset: z.enum(STATS_PRESETS).default('30d'),
    from: isoDateSchema.optional(),
    to: isoDateSchema.optional(),
    timezone: timezoneSchema,
  })
  .strict()
  .refine((val) => !(val.from && val.to && val.from > val.to), {
    message: '`from` date cannot be after `to` date.',
  });
