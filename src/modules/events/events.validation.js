import { z } from 'zod';
import { isValidIanaTimeZone } from '../users/user.validation.js';
import {
  BINGO_SQUARE_RULE_TYPES,
  EVENT_CATEGORIES,
  EVENT_CRITERION_TYPES,
  EVENT_VISIBILITIES,
} from './readingEvent.model.js';

const objectIdPattern = /^[a-f\d]{24}$/i;
const objectIdSchema = z.string().regex(objectIdPattern, 'Invalid identifier.');

const isoDateSchema = z
  .string()
  .trim()
  .refine((v) => !Number.isNaN(new Date(v).getTime()), 'Invalid ISO date.');

export const idParamSchema = z
  .object({
    id: objectIdSchema,
  })
  .strict();

export const listEventsQuerySchema = z
  .object({
    scope: z.enum(['all', 'active', 'upcoming', 'past', 'joined', 'mine']).default('all'),
    category: z.enum(EVENT_CATEGORIES).optional(),
    from: isoDateSchema.optional(),
    to: isoDateSchema.optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
    page: z.coerce.number().int().min(1).default(1),
  })
  .strict();

const bingoSquareInputSchema = z
  .object({
    key: z.string().trim().min(1).max(40),
    label: z.string().trim().min(1).max(100),
    ruleType: z.enum(BINGO_SQUARE_RULE_TYPES),
    value: z.string().trim().max(80).optional().default(''),
    threshold: z.coerce.number().int().min(1).max(1000).optional().default(1),
  })
  .strict();

export const createEventSchema = z
  .object({
    title: z.string().trim().min(3, 'Title must be at least 3 characters.').max(140),
    description: z.string().trim().max(2000).optional().nullable(),
    category: z.enum(EVENT_CATEGORIES).default('custom'),
    visibility: z.enum(EVENT_VISIBILITIES).default('public'),
    eligibility: z
      .object({
        minLevel: z.coerce.number().int().min(1).max(6).default(1),
        requiredLanguages: z.array(z.string().trim().min(1).max(40)).max(10).default([]),
        followersOnly: z.boolean().default(false),
      })
      .strict()
      .optional(),
    timezone: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .refine(isValidIanaTimeZone, 'Invalid IANA timezone identifier.')
      .default('UTC'),
    startsAt: isoDateSchema,
    endsAt: isoDateSchema,
    allowLateJoin: z.boolean().default(true),
    countPreJoinActivity: z.boolean().default(false),
    metricCriteria: z
      .object({
        criterionType: z.enum(EVENT_CRITERION_TYPES),
        targetValue: z.coerce.number().positive().max(100000),
        languageFilter: z.string().trim().max(60).optional().nullable(),
        genreFilters: z.array(z.string().trim().min(1).max(50)).max(15).optional().default([]),
        bingoSquares: z.array(bingoSquareInputSchema).max(25).optional().default([]),
      })
      .strict(),
    capacity: z.coerce.number().int().min(1).max(50000).optional().nullable(),
    leaderboardEnabled: z.boolean().default(true),
    reminderEnabled: z.boolean().default(true),
    reward: z
      .object({
        xpAmount: z.coerce.number().int().min(0).max(500).default(50),
        coinAmount: z.coerce.number().int().min(0).max(250).default(25),
        certificateTitle: z.string().trim().max(140).optional().nullable(),
      })
      .strict()
      .optional(),
  })
  .strict()
  .refine((val) => new Date(val.endsAt).getTime() > new Date(val.startsAt).getTime(), {
    message: 'Event end date must be after start date.',
    path: ['endsAt'],
  });

export const updateEventSchema = z
  .object({
    title: z.string().trim().min(3).max(140).optional(),
    description: z.string().trim().max(2000).optional().nullable(),
    visibility: z.enum(EVENT_VISIBILITIES).optional(),
    allowLateJoin: z.boolean().optional(),
    capacity: z.coerce.number().int().min(1).max(50000).optional().nullable(),
    leaderboardEnabled: z.boolean().optional(),
    reminderEnabled: z.boolean().optional(),
  })
  .strict()
  .refine((val) => Object.keys(val).length > 0, {
    message: 'At least one field must be provided for update.',
  });

export const cancelEventSchema = z
  .object({
    reason: z.string().trim().max(400).optional().nullable(),
  })
  .strict();

export const joinEventSchema = z
  .object({
    leaderboardOptIn: z.boolean().optional().default(false),
    reminderSettings: z
      .object({
        enabled: z.boolean().default(true),
        notifyBeforeEndHours: z.coerce.number().int().min(1).max(168).default(12),
      })
      .strict()
      .optional(),
  })
  .strict();

export const updateParticipationSchema = z
  .object({
    leaderboardOptIn: z.boolean().optional(),
    reminderSettings: z
      .object({
        enabled: z.boolean().optional(),
        notifyBeforeEndHours: z.coerce.number().int().min(1).max(168).optional(),
      })
      .strict()
      .optional(),
  })
  .strict()
  .refine((val) => Object.keys(val).length > 0, {
    message: 'At least one field must be provided.',
  });
