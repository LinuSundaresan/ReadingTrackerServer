import { z } from 'zod';
import { isValidIanaTimeZone } from '../users/user.validation.js';
import { GOAL_METRICS, GOAL_PERIODS } from './goal.model.js';

const objectIdPattern = /^[a-f\d]{24}$/i;
const objectIdSchema = z.string().regex(objectIdPattern, 'Invalid identifier.');
const isoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD.');

export const goalIdParamSchema = z.object({ id: objectIdSchema }).strict();

export const createGoalSchema = z
  .object({
    title: z.string().trim().min(1, 'Goal title is required.').max(120),
    metric: z.enum(GOAL_METRICS),
    period: z.enum(GOAL_PERIODS),
    target: z.coerce.number().int().min(1).max(100000),
    scheduleDays: z.array(z.coerce.number().int().min(0).max(6)).min(1).max(7).default([0, 1, 2, 3, 4, 5, 6]),
    timezone: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .refine(isValidIanaTimeZone, 'Invalid IANA time zone identifier.')
      .optional(),
    customStartDate: isoDateSchema.optional().nullable(),
    customEndDate: isoDateSchema.optional().nullable(),
  })
  .strict()
  .refine(
    (val) => {
      if (val.period !== 'custom') return true;
      return Boolean(val.customStartDate && val.customEndDate && val.customStartDate <= val.customEndDate);
    },
    { message: 'Custom period requires valid customStartDate <= customEndDate.' },
  );

export const updateGoalSchema = z
  .object({
    title: z.string().trim().min(1).max(120).optional(),
    target: z.coerce.number().int().min(1).max(100000).optional(),
    scheduleDays: z.array(z.coerce.number().int().min(0).max(6)).min(1).max(7).optional(),
    timezone: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .refine(isValidIanaTimeZone, 'Invalid IANA time zone identifier.')
      .optional(),
    customStartDate: isoDateSchema.optional().nullable(),
    customEndDate: isoDateSchema.optional().nullable(),
    action: z.enum(['pause', 'resume', 'complete']).optional(),
    note: z.string().trim().max(300).optional().nullable(),
  })
  .strict()
  .refine((val) => Object.keys(val).length > 0, {
    message: 'At least one update field or action must be provided.',
  });

export const goalsProgressQuerySchema = z
  .object({
    asOfDate: isoDateSchema.optional(),
  })
  .strict();

export const previewPlanSchema = z
  .object({
    userBookId: objectIdSchema,
    readingCycleId: objectIdSchema.optional().nullable(),
    startDate: isoDateSchema.optional(),
    deadlineDate: isoDateSchema,
    readingDaysOfWeek: z
      .array(z.coerce.number().int().min(0).max(6))
      .min(1, 'Select at least one reading day.')
      .max(7)
      .default([0, 1, 2, 3, 4, 5, 6]),
    dailyMinutesTarget: z.coerce.number().int().min(5).max(600).optional(),
    timezone: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .refine(isValidIanaTimeZone, 'Invalid IANA time zone identifier.')
      .optional(),
  })
  .strict();

export const createPlanSchema = previewPlanSchema.extend({
  title: z.string().trim().min(1).max(140).optional(),
});

export const updatePlanSchema = z
  .object({
    action: z
      .enum(['recalculate', 'accept_revision', 'dismiss_revision', 'pause', 'resume', 'complete'])
      .optional(),
    asOfDate: isoDateSchema.optional(),
    deadlineDate: isoDateSchema.optional(),
    readingDaysOfWeek: z.array(z.coerce.number().int().min(0).max(6)).min(1).max(7).optional(),
    dailyMinutesTarget: z.coerce.number().int().min(5).max(600).optional(),
    timezone: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .refine(isValidIanaTimeZone, 'Invalid IANA time zone identifier.')
      .optional(),
  })
  .strict()
  .refine((val) => Object.keys(val).length > 0, {
    message: 'At least one plan update field or action must be provided.',
  });
