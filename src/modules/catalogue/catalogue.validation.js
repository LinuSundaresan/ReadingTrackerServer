import { z } from 'zod';
import { BOOK_MOODS } from './book.model.js';

const objectIdPattern = /^[a-f\d]{24}$/i;

export const idParamsSchema = z
  .object({
    id: z.string().regex(objectIdPattern, 'Invalid identifier.'),
  })
  .strict();

export const searchBooksQuerySchema = z
  .object({
    q: z.string().trim().max(200).default(''),
    language: z.string().trim().max(60).optional(),
    genre: z.string().trim().max(60).optional(),
    mood: z.enum(BOOK_MOODS).optional(),
    source: z.enum(['all', 'local']).default('all'),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();

export const createBookSchema = z
  .object({
    title: z.string().trim().min(1, 'Book title is required.').max(300),
    subtitle: z.string().trim().max(300).optional().nullable(),
    authors: z
      .array(z.string().trim().min(1).max(160))
      .min(1, 'At least one author is required.')
      .max(10),
    description: z.string().trim().max(10000).optional().nullable(),
    language: z.string().trim().min(1).max(60).default('English'),
    languages: z.array(z.string().trim().min(1).max(60)).max(10).optional(),
    genres: z.array(z.string().trim().min(1).max(60)).max(15).default([]),
    moods: z.array(z.enum(BOOK_MOODS)).max(6).default([]),
    authorCountry: z.string().trim().min(2).max(80).optional().nullable(),
    authorNationalityVerified: z.boolean().optional().default(false),
    publishedYear: z.coerce.number().int().min(1000).max(2100).optional().nullable(),
    isbn: z.string().trim().max(32).optional().nullable(),
    publisher: z.string().trim().max(200).optional().nullable(),
    publishedDate: z.string().trim().max(40).optional().nullable(),
    pageCount: z.coerce.number().int().min(1).max(50000).optional().nullable(),
    format: z
      .enum(['hardcover', 'paperback', 'ebook', 'audiobook', 'unknown'])
      .default('paperback'),
    audioDurationSeconds: z.coerce.number().int().min(1).optional().nullable(),
    cover: z
      .object({
        url: z.string().trim().url('Cover URL must be a valid URL.').optional().nullable(),
        source: z.string().trim().max(100).optional(),
        license: z.string().trim().max(100).optional(),
        attribution: z.string().trim().max(200).optional(),
      })
      .strict()
      .optional(),
    source: z.enum(['manual', 'google_books', 'open_library']).default('manual'),
    externalIds: z
      .object({
        googleBooksVolumeId: z.string().trim().max(120).optional().nullable(),
        openLibraryWorkKey: z.string().trim().max(120).optional().nullable(),
      })
      .strict()
      .optional(),
    attribution: z
      .object({
        provider: z.string().trim().max(120).optional(),
        externalUrl: z.string().trim().url().optional().nullable(),
      })
      .strict()
      .optional(),
    isRegionalSubmission: z.boolean().default(false),
  })
  .strict();

export const reviewBookSchema = z
  .object({
    reviewStatus: z.enum(['approved', 'rejected', 'pending_review']),
    reviewNote: z.string().trim().max(500).optional().nullable(),
  })
  .strict();
