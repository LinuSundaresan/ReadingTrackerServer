import { z } from 'zod';
import { isValidIanaTimeZone } from '../users/user.validation.js';
import { CYCLE_STATUSES, PROGRESS_UNITS } from './readingCycle.model.js';
import {
  AMBIENT_SOUNDS,
  SESSION_MODES,
  SESSION_MOODS,
  SESSION_STATUSES,
} from './readingSession.model.js';

const objectIdPattern = /^[a-f\d]{24}$/i;
const objectIdSchema = z.string().regex(objectIdPattern, 'Invalid identifier.');

const isoDateOptional = z
  .string()
  .trim()
  .refine((val) => !Number.isNaN(new Date(val).getTime()), 'Invalid date value.')
  .optional()
  .nullable();

const isoDateRequired = z
  .string()
  .trim()
  .refine((val) => !Number.isNaN(new Date(val).getTime()), 'Invalid date value.');

const ianaTimezoneOptional = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .refine(isValidIanaTimeZone, 'Invalid IANA time zone identifier.')
  .optional();

export const idParamSchema = z.object({ id: objectIdSchema }).strict();

export const listReadingCyclesQuerySchema = z
  .object({
    status: z.enum(CYCLE_STATUSES).optional(),
    userBookId: objectIdSchema.optional(),
    bookId: objectIdSchema.optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(24),
  })
  .strict();

export const startCycleSchema = z
  .object({
    userBookId: objectIdSchema.optional(),
    bookId: objectIdSchema.optional(),
    editionId: objectIdSchema.optional().nullable(),
    unit: z.enum(PROGRESS_UNITS).optional(),
    currentPosition: z.coerce.number().min(0).default(0),
    total: z.coerce.number().min(1).max(50_000_000).optional().nullable(),
    startedAt: isoDateOptional,
    isReread: z.boolean().optional(),
  })
  .strict()
  .refine((val) => Boolean(val.userBookId || val.bookId), {
    message: 'Either userBookId or bookId must be provided.',
    path: ['userBookId'],
  });

export const updateProgressSchema = z
  .object({
    currentPosition: z.coerce.number().min(0).optional(),
    total: z.coerce.number().min(1).max(50_000_000).optional().nullable(),
    unit: z.enum(PROGRESS_UNITS).optional(),
    editionId: objectIdSchema.optional().nullable(),
    note: z.string().trim().max(300).optional().nullable(),
  })
  .strict()
  .refine((val) => Object.keys(val).length > 0, {
    message: 'At least one progress or edition field must be provided.',
  });

export const finishCycleSchema = z
  .object({
    endedAt: isoDateOptional,
    completionNote: z.string().trim().max(500).optional().nullable(),
    setToTotal: z.boolean().default(true),
  })
  .strict();

export const abandonCycleSchema = z
  .object({
    endedAt: isoDateOptional,
    reason: z.string().trim().max(500).optional().nullable(),
  })
  .strict();

export const startSessionSchema = z
  .object({
    cycleId: objectIdSchema,
    mode: z.enum(SESSION_MODES).default('stopwatch'),
    pomodoroConfig: z
      .object({
        focusMinutes: z.coerce.number().int().min(5).max(120).default(25),
        breakMinutes: z.coerce.number().int().min(1).max(30).default(5),
      })
      .strict()
      .optional(),
    ambientSound: z.enum(AMBIENT_SOUNDS).default('none'),
    isMuted: z.boolean().default(false),
    timezone: ianaTimezoneOptional,
    startedAt: isoDateOptional,
    note: z.string().trim().max(1000).optional().nullable(),
  })
  .strict();

export const sessionTransitionSchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1).optional(),
    at: isoDateOptional,
    ambientSound: z.enum(AMBIENT_SOUNDS).optional(),
    isMuted: z.boolean().optional(),
  })
  .strict()
  .default({});

export const finishSessionSchema = z
  .object({
    idempotencyKey: z.string().trim().min(1, 'idempotencyKey is required.').max(128),
    expectedVersion: z.coerce.number().int().min(1).optional(),
    endedAt: isoDateOptional,
    endPosition: z.coerce.number().min(0).optional(),
    unit: z.enum(PROGRESS_UNITS).optional(),
    total: z.coerce.number().min(1).max(50_000_000).optional().nullable(),
    markCycleCompleted: z.boolean().default(false),
    mood: z.enum(SESSION_MOODS).optional().nullable(),
    note: z.string().trim().max(1000).optional().nullable(),
    ambientSound: z.enum(AMBIENT_SOUNDS).optional(),
    isMuted: z.boolean().optional(),
  })
  .strict();

export const listSessionsQuerySchema = z
  .object({
    cycleId: objectIdSchema.optional(),
    status: z.enum(SESSION_STATUSES).optional(),
    includeDeleted: z.enum(['true', 'false']).default('false'),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(24),
  })
  .strict();

export const createManualSessionSchema = z
  .object({
    cycleId: objectIdSchema,
    startedAt: isoDateRequired,
    endedAt: isoDateRequired,
    timezone: ianaTimezoneOptional,
    endPosition: z.coerce.number().min(0).optional(),
    unit: z.enum(PROGRESS_UNITS).optional(),
    total: z.coerce.number().min(1).max(50_000_000).optional().nullable(),
    mood: z.enum(SESSION_MOODS).optional().nullable(),
    note: z.string().trim().max(1000).optional().nullable(),
    reason: z.string().trim().max(300).optional().nullable(),
  })
  .strict();

export const updateSessionSchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1).optional(),
    startedAt: isoDateOptional,
    endedAt: isoDateOptional,
    timezone: ianaTimezoneOptional,
    mood: z.enum(SESSION_MOODS).optional().nullable(),
    note: z.string().trim().max(1000).optional().nullable(),
    reason: z.string().trim().max(300).optional().nullable(),
  })
  .strict()
  .refine((val) => Object.keys(val).length > 0, {
    message: 'At least one session field must be provided.',
  });

export const deleteSessionSchema = z
  .object({
    reason: z.string().trim().max(300).optional().nullable(),
  })
  .strict()
  .default({});

const offlineSegmentSchema = z
  .object({
    startedAt: isoDateRequired,
    endedAt: isoDateRequired,
  })
  .strict();

export const offlineSyncSessionSchema = z
  .object({
    idempotencyKey: z.string().trim().min(1, 'idempotencyKey is required.').max(128),
    cycleId: objectIdSchema,
    startedAt: isoDateRequired,
    endedAt: isoDateRequired,
    segments: z.array(offlineSegmentSchema).max(200).optional(),
    mode: z.enum(SESSION_MODES).default('stopwatch'),
    pomodoroConfig: z
      .object({
        focusMinutes: z.coerce.number().int().min(5).max(120).default(25),
        breakMinutes: z.coerce.number().int().min(1).max(30).default(5),
      })
      .strict()
      .optional(),
    ambientSound: z.enum(AMBIENT_SOUNDS).default('none'),
    isMuted: z.boolean().default(false),
    timezone: ianaTimezoneOptional,
    endPosition: z.coerce.number().min(0).optional(),
    unit: z.enum(PROGRESS_UNITS).optional(),
    total: z.coerce.number().min(1).max(50_000_000).optional().nullable(),
    markCycleCompleted: z.boolean().default(false),
    mood: z.enum(SESSION_MOODS).optional().nullable(),
    note: z.string().trim().max(1000).optional().nullable(),
    serverSessionId: objectIdSchema.optional().nullable(),
    expectedVersion: z.coerce.number().int().min(1).optional().nullable(),
  })
  .strict();
