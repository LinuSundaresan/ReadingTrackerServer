import { z } from 'zod';
import { READING_STATUSES } from './userBook.model.js';

const objectIdPattern = /^[a-f\d]{24}$/i;
const objectIdSchema = z.string().regex(objectIdPattern, 'Invalid identifier.');

export const idParamSchema = z.object({ id: objectIdSchema }).strict();

export const shelfBookParamsSchema = z
  .object({
    id: objectIdSchema,
    userBookId: objectIdSchema,
  })
  .strict();

export const listUserBooksQuerySchema = z
  .object({
    status: z.enum(READING_STATUSES).optional(),
    shelfId: objectIdSchema.optional(),
    favourite: z.enum(['true', 'false']).optional(),
    tag: z.string().trim().max(50).optional(),
    q: z.string().trim().max(150).optional(),
    includeArchived: z.enum(['true', 'false']).default('false'),
    sort: z.enum(['updatedAt', 'createdAt', 'title']).default('updatedAt'),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(24),
  })
  .strict();

export const createUserBookSchema = z
  .object({
    bookId: objectIdSchema,
    selectedEditionId: objectIdSchema.optional().nullable(),
    status: z.enum(READING_STATUSES).default('want_to_read'),
    favourite: z.boolean().default(false),
    tags: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
    shelfIds: z.array(objectIdSchema).max(20).default([]),
  })
  .strict();

export const updateUserBookSchema = z
  .object({
    selectedEditionId: objectIdSchema.optional().nullable(),
    status: z.enum(READING_STATUSES).optional(),
    favourite: z.boolean().optional(),
    tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
    isArchived: z.boolean().optional(),
  })
  .strict()
  .refine((val) => Object.keys(val).length > 0, {
    message: 'At least one field must be provided for update.',
  });

export const createShelfSchema = z
  .object({
    name: z.string().trim().min(1, 'Shelf name is required.').max(80),
    description: z.string().trim().max(300).optional().nullable(),
    visibility: z.enum(['private', 'public']).default('private'),
    sortOrder: z.coerce.number().int().min(0).max(10000).default(0),
  })
  .strict();

export const updateShelfSchema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    description: z.string().trim().max(300).optional().nullable(),
    visibility: z.enum(['private', 'public']).optional(),
    sortOrder: z.coerce.number().int().min(0).max(10000).optional(),
  })
  .strict()
  .refine((val) => Object.keys(val).length > 0, {
    message: 'At least one field must be provided for update.',
  });

export const addShelfBookSchema = z
  .object({
    userBookId: objectIdSchema,
  })
  .strict();

export const reorderShelfBooksSchema = z
  .object({
    userBookIds: z.array(objectIdSchema).min(1).max(500),
  })
  .strict();

export const importBooksSchema = z
  .object({
    csvContent: z.string().min(1, 'CSV content is required.').max(2_000_000),
    mode: z.enum(['preview', 'commit']).default('preview'),
  })
  .strict();

export const exportBooksQuerySchema = z
  .object({
    format: z.enum(['csv', 'json']).default('csv'),
    includeArchived: z.enum(['true', 'false']).default('false'),
  })
  .strict();
