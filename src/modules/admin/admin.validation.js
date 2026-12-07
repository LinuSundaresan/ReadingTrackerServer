import { z } from 'zod';
import { ACHIEVEMENT_CATEGORIES, ACHIEVEMENT_METRIC_TYPES, ACHIEVEMENT_TIERS } from '../achievements/achievement.model.js';
import { TASK_CRITERION_TYPES, TASK_PERIODS } from '../tasks/taskTemplate.model.js';

const objectIdPattern = /^[a-f\d]{24}$/i;
const objectIdSchema = z.string().regex(objectIdPattern, 'Invalid identifier.');

export const idParamSchema = z.object({ id: objectIdSchema }).strict();

export const adminUsersQuerySchema = z
  .object({
    q: z.string().trim().max(80).optional(),
    restrictionStatus: z.enum(['all', 'active', 'restricted', 'suspended']).default('all'),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();

export const updateUserRestrictionSchema = z
  .object({
    status: z.enum(['active', 'restricted', 'suspended']),
    reason: z.string().trim().max(500).optional().nullable(),
    restrictedUntil: z
      .string()
      .trim()
      .refine((v) => !Number.isNaN(new Date(v).getTime()), 'Invalid ISO date.')
      .optional()
      .nullable(),
  })
  .strict();

export const catalogueMergeSchema = z
  .object({
    sourceBookId: objectIdSchema,
    targetBookId: objectIdSchema,
    dryRun: z.boolean().default(true),
  })
  .strict()
  .refine((val) => val.sourceBookId !== val.targetBookId, {
    message: 'Source and target books must be different.',
    path: ['targetBookId'],
  });

export const reportsQuerySchema = z
  .object({
    type: z.enum(['all', 'review', 'post', 'comment', 'message']).default('all'),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();

export const moderateTargetSchema = z
  .object({
    targetType: z.enum(['review', 'post', 'comment', 'message']),
    targetId: objectIdSchema,
    action: z.enum(['hide', 'restore']),
    reason: z.string().trim().max(500).optional().nullable(),
  })
  .strict();

export const createTaskTemplateSchema = z
  .object({
    key: z
      .string()
      .trim()
      .min(3)
      .max(80)
      .regex(/^[a-z0-9_]+$/i, 'Key must use alphanumeric/underscore characters.'),
    title: z.string().trim().min(2).max(140),
    description: z.string().trim().min(2).max(400),
    criterionType: z.enum(TASK_CRITERION_TYPES),
    period: z.enum(TASK_PERIODS),
    difficultyTargets: z
      .object({
        easy: z.coerce.number().int().min(1).max(10000),
        standard: z.coerce.number().int().min(1).max(10000),
        intense: z.coerce.number().int().min(1).max(10000),
      })
      .strict(),
    rewardXp: z.coerce.number().int().min(0).max(5000),
    active: z.boolean().default(true),
  })
  .strict();

export const updateTaskTemplateSchema = z
  .object({
    title: z.string().trim().min(2).max(140).optional(),
    description: z.string().trim().min(2).max(400).optional(),
    difficultyTargets: z
      .object({
        easy: z.coerce.number().int().min(1).max(10000),
        standard: z.coerce.number().int().min(1).max(10000),
        intense: z.coerce.number().int().min(1).max(10000),
      })
      .strict()
      .optional(),
    rewardXp: z.coerce.number().int().min(0).max(5000).optional(),
    active: z.boolean().optional(),
  })
  .strict();

export const createAchievementSchema = z
  .object({
    key: z
      .string()
      .trim()
      .min(3)
      .max(80)
      .regex(/^[a-z0-9_]+$/i),
    title: z.string().trim().min(2).max(140),
    description: z.string().trim().min(2).max(400),
    category: z.enum(ACHIEVEMENT_CATEGORIES),
    tier: z.enum(ACHIEVEMENT_TIERS).default('bronze'),
    metricType: z.enum(ACHIEVEMENT_METRIC_TYPES),
    threshold: z.coerce.number().int().min(1).max(100000),
    xpReward: z.coerce.number().int().min(0).max(5000),
    active: z.boolean().default(true),
  })
  .strict();

export const updateAchievementSchema = z
  .object({
    title: z.string().trim().min(2).max(140).optional(),
    description: z.string().trim().min(2).max(400).optional(),
    threshold: z.coerce.number().int().min(1).max(100000).optional(),
    xpReward: z.coerce.number().int().min(0).max(5000).optional(),
    active: z.boolean().optional(),
  })
  .strict();

export const updateRewardRuleSchema = z
  .object({
    title: z.string().trim().min(2).max(120).optional(),
    coins: z.coerce.number().int().min(1).max(1000).optional(),
    description: z.string().trim().min(2).max(400).optional(),
    active: z.boolean().optional(),
  })
  .strict();

export const updateThemeSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    description: z.string().trim().min(2).max(400).optional(),
    priceCoins: z.coerce.number().int().min(0).max(10000).optional(),
    active: z.boolean().optional(),
  })
  .strict();

export const updateAdminEventSchema = z
  .object({
    status: z.enum(['active', 'cancelled']).optional(),
    visibility: z.enum(['public', 'followers', 'private']).optional(),
  })
  .strict();

export const createCampaignSchema = z
  .object({
    title: z.string().trim().min(3).max(140),
    body: z.string().trim().min(3).max(1000),
    category: z.enum(['system', 'event', 'club']).default('system'),
    actionUrl: z.string().trim().max(300).optional().nullable(),
    targetAudience: z
      .object({
        scope: z.enum(['all_active', 'language']).default('all_active'),
        language: z.string().trim().max(60).optional().nullable(),
      })
      .strict()
      .default({ scope: 'all_active', language: null }),
  })
  .strict();

export const auditLogsQuerySchema = z
  .object({
    action: z.string().trim().max(80).optional(),
    targetType: z.string().trim().max(80).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(25),
  })
  .strict();
