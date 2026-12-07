import { z } from 'zod';
import { isValidIanaTimeZone } from '../users/user.validation.js';
import { TASK_DIFFICULTIES, TASK_PERIODS } from './taskTemplate.model.js';
import { USER_TASK_STATUSES } from './userTask.model.js';

const objectIdPattern = /^[a-f\d]{24}$/i;

export const todayTasksQuerySchema = z
  .object({
    timezone: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .refine(isValidIanaTimeZone, 'Invalid IANA time zone identifier.')
      .optional(),
  })
  .strict();

export const historyTasksQuerySchema = z
  .object({
    period: z.enum(TASK_PERIODS).optional(),
    status: z.enum(USER_TASK_STATUSES).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(24),
  })
  .strict();

export const taskPrefParamsSchema = z
  .object({
    id: z.string().trim().min(1).refine(
      (val) => val === 'global' || val === 'me' || objectIdPattern.test(val),
      'Task id must be a valid identifier, "global", or "me".',
    ),
  })
  .strict();

export const updateTaskPreferencesSchema = z
  .object({
    action: z
      .enum(['skip', 'unskip', 'opt_out', 'opt_in', 'mark_rest_day'])
      .optional(),
    skipReason: z.string().trim().max(200).optional().nullable(),
    enabled: z.boolean().optional(),
    difficulty: z.enum(TASK_DIFFICULTIES).optional(),
    restDays: z.array(z.coerce.number().int().min(0).max(6)).max(7).optional(),
    optedOutTemplateKeys: z.array(z.string().trim().min(1).max(80)).max(50).optional(),
  })
  .strict()
  .refine((val) => Object.keys(val).length > 0, {
    message: 'At least one task preference or action field must be provided.',
  });
