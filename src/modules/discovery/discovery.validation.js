import { z } from 'zod';
import { BOOK_MOODS } from '../catalogue/book.model.js';

const objectIdPattern = /^[a-f\d]{24}$/i;

export const bookIdParamSchema = z
  .object({
    bookId: z.string().regex(objectIdPattern, 'Invalid book identifier.'),
  })
  .strict();

export const discoveryFeedQuerySchema = z
  .object({
    mood: z.enum(BOOK_MOODS).optional(),
    genre: z.string().trim().max(60).optional(),
    language: z.string().trim().max(60).optional(),
    limit: z.coerce.number().int().min(1).max(30).default(12),
  })
  .strict();

export const similarBooksQuerySchema = z
  .object({
    mood: z.enum(BOOK_MOODS).optional(),
    limit: z.coerce.number().int().min(1).max(20).default(8),
  })
  .strict();

export const rouletteQuerySchema = z
  .object({
    mood: z.enum(BOOK_MOODS).optional(),
    genre: z.string().trim().max(60).optional(),
    language: z.string().trim().max(60).optional(),
    excludeUserBookId: z.string().regex(objectIdPattern, 'Invalid userBook identifier.').optional(),
  })
  .strict();

export const addExclusionSchema = z
  .object({
    bookId: z.string().regex(objectIdPattern, 'Invalid book identifier.'),
  })
  .strict();

export const updateDiscoveryPreferencesSchema = z
  .object({
    personalizedEnabled: z.boolean().optional(),
    excludeFromPublicAggregates: z.boolean().optional(),
    excludedGenres: z.array(z.string().trim().min(1).max(60)).max(25).optional(),
  })
  .strict()
  .refine((val) => Object.keys(val).length > 0, {
    message: 'At least one discovery preference field must be provided.',
  });
