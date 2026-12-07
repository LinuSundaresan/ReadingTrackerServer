import { z } from 'zod';
import { POST_AUDIENCES } from './post.model.js';
import { REACTION_TYPES } from './postReaction.model.js';
import { SOCIAL_REPORT_REASONS } from './socialReport.model.js';

const objectIdPattern = /^[a-f\d]{24}$/i;
const objectIdSchema = z.string().regex(objectIdPattern, 'Invalid identifier.');

function isSafeAttachmentUrl(rawUrl) {
  const val = String(rawUrl || '').trim();
  if (!val) return false;
  if (val.startsWith('/assets/')) return true;
  try {
    const parsed = new URL(val);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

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

export const discoverReadersQuerySchema = z
  .object({
    q: z.string().trim().max(80).optional(),
    limit: z.coerce.number().int().min(1).max(30).default(15),
  })
  .strict();

export const followListQuerySchema = z
  .object({
    cursor: z.string().trim().max(500).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();

export const feedQuerySchema = z
  .object({
    scope: z.enum(['following', 'explore', 'saved', 'mine']).default('following'),
    cursor: z.string().trim().max(500).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(10),
  })
  .strict();

export const commentsQuerySchema = z
  .object({
    cursor: z.string().trim().max(500).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();

const attachmentSchema = z
  .object({
    url: z
      .string()
      .trim()
      .min(1)
      .max(1000)
      .refine(isSafeAttachmentUrl, 'Attachment URL must be http(s) or a valid /assets/ path.'),
    alt: z.string().trim().max(200).optional().default(''),
    mimeType: z
      .enum(['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'])
      .optional()
      .default('image/jpeg'),
    sizeBytes: z.coerce
      .number()
      .int()
      .min(0)
      .max(2 * 1024 * 1024, 'Attachment exceeds 2 MB limit.')
      .optional()
      .default(0),
  })
  .strict();

export const createPostSchema = z
  .object({
    text: z.string().trim().max(3000).optional().nullable(),
    audience: z.enum(POST_AUDIENCES).default('public'),
    bookId: objectIdSchema.optional().nullable(),
    attachments: z
      .array(attachmentSchema)
      .max(4, 'At most 4 attachments are allowed per post.')
      .optional()
      .default([]),
  })
  .strict()
  .refine(
    (val) => Boolean((val.text && val.text.trim().length > 0) || (val.attachments && val.attachments.length > 0)),
    { message: 'Post text or at least one attachment is required.' },
  );

export const updatePostSchema = z
  .object({
    text: z.string().trim().max(3000).optional().nullable(),
    audience: z.enum(POST_AUDIENCES).optional(),
    attachments: z
      .array(attachmentSchema)
      .max(4, 'At most 4 attachments are allowed per post.')
      .optional(),
  })
  .strict()
  .refine((val) => Object.keys(val).length > 0, {
    message: 'At least one field must be provided to update the post.',
  });

export const createCommentSchema = z
  .object({
    text: z.string().trim().min(1, 'Comment cannot be empty.').max(1500),
  })
  .strict();

export const reactPostSchema = z
  .object({
    type: z.enum(REACTION_TYPES).default('like'),
  })
  .strict();

export const reportSocialSchema = z
  .object({
    reason: z.enum(SOCIAL_REPORT_REASONS),
    details: z.string().trim().max(1000).optional().nullable(),
  })
  .strict();

export const muteUserSchema = z
  .object({
    mutedUserId: objectIdSchema,
  })
  .strict();

export const publicLibraryQuerySchema = z
  .object({
    libraryId: objectIdSchema.optional(),
  })
  .strict();
