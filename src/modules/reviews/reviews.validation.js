import { z } from 'zod';
import { REVIEW_REPORT_REASONS } from './reviewReport.model.js';

const objectIdPattern = /^[a-f\d]{24}$/i;
const objectIdSchema = z.string().regex(objectIdPattern, 'Invalid identifier.');

export const idParamSchema = z
  .object({
    id: objectIdSchema,
  })
  .strict();

export const userIdParamSchema = z
  .object({
    userId: objectIdSchema,
  })
  .strict();

export const listBookReviewsQuerySchema = z
  .object({
    sort: z.enum(['newest', 'highest', 'lowest', 'helpful']).default('newest'),
    cursor: z.string().trim().max(500).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(10),
    hideSpoilers: z.enum(['true', 'false']).optional(),
  })
  .strict();

export const listUserReviewsQuerySchema = z
  .object({
    cursor: z.string().trim().max(500).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(12),
  })
  .strict();

export const createReviewSchema = z
  .object({
    rating: z
      .number({ message: 'Rating must be an integer between 1 and 5.' })
      .int('Rating must be a whole number between 1 and 5.')
      .min(1, 'Rating must be at least 1.')
      .max(5, 'Rating cannot exceed 5.'),
    text: z.string().trim().max(5000).optional().nullable(),
    containsSpoiler: z.boolean().default(false),
  })
  .strict();

export const updateReviewSchema = z
  .object({
    rating: z
      .number({ message: 'Rating must be an integer between 1 and 5.' })
      .int('Rating must be a whole number between 1 and 5.')
      .min(1, 'Rating must be at least 1.')
      .max(5, 'Rating cannot exceed 5.')
      .optional(),
    text: z.string().trim().max(5000).optional().nullable(),
    containsSpoiler: z.boolean().optional(),
  })
  .strict()
  .refine((val) => Object.keys(val).length > 0, {
    message: 'At least one field must be provided to update the review.',
  });

export const reportReviewSchema = z
  .object({
    reason: z.enum(REVIEW_REPORT_REASONS),
    details: z.string().trim().max(1000).optional().nullable(),
  })
  .strict();

export const blockUserSchema = z
  .object({
    blockedUserId: objectIdSchema,
  })
  .strict();
