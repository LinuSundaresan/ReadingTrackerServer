import { z } from 'zod';
import { JOURNAL_VISIBILITIES, NOTE_TYPES } from './note.model.js';
import { QUOTE_CARD_THEMES } from './quote.model.js';

const objectIdPattern = /^[a-f\d]{24}$/i;
const objectIdSchema = z.string().regex(objectIdPattern, 'Invalid identifier.');

export const journalIdParamSchema = z.object({ id: objectIdSchema }).strict();

export const createNoteSchema = z
  .object({
    userBookId: objectIdSchema,
    readingCycleId: objectIdSchema.optional().nullable(),
    readingSessionId: objectIdSchema.optional().nullable(),
    noteType: z.enum(NOTE_TYPES).default('note'),
    title: z.string().trim().max(160).optional().nullable(),
    content: z.string().trim().min(1, 'Note content is required.').max(8000),
    chapter: z.string().trim().max(120).optional().nullable(),
    page: z.coerce.number().int().min(0).max(100000).optional().nullable(),
    tags: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
    visibility: z.enum(JOURNAL_VISIBILITIES).default('private'),
  })
  .strict();

export const updateNoteSchema = z
  .object({
    readingCycleId: objectIdSchema.optional().nullable(),
    readingSessionId: objectIdSchema.optional().nullable(),
    noteType: z.enum(NOTE_TYPES).optional(),
    title: z.string().trim().max(160).optional().nullable(),
    content: z.string().trim().min(1, 'Note content cannot be empty.').max(8000).optional(),
    chapter: z.string().trim().max(120).optional().nullable(),
    page: z.coerce.number().int().min(0).max(100000).optional().nullable(),
    tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
    visibility: z.enum(JOURNAL_VISIBILITIES).optional(),
  })
  .strict()
  .refine((val) => Object.keys(val).length > 0, {
    message: 'At least one field must be provided for update.',
  });

export const listNotesQuerySchema = z
  .object({
    userBookId: objectIdSchema.optional(),
    bookId: objectIdSchema.optional(),
    readingCycleId: objectIdSchema.optional(),
    readingSessionId: objectIdSchema.optional(),
    noteType: z.enum(NOTE_TYPES).optional(),
    tag: z.string().trim().max(50).optional(),
    visibility: z.enum(JOURNAL_VISIBILITIES).optional(),
    q: z.string().trim().max(150).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(24),
  })
  .strict();

export const createQuoteSchema = z
  .object({
    userBookId: objectIdSchema,
    readingCycleId: objectIdSchema.optional().nullable(),
    readingSessionId: objectIdSchema.optional().nullable(),
    excerpt: z.string().trim().min(1, 'Quote excerpt is required.').max(5000),
    personalNote: z.string().trim().max(2000).optional().nullable(),
    chapter: z.string().trim().max(120).optional().nullable(),
    page: z.coerce.number().int().min(0).max(100000).optional().nullable(),
    tags: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
    cardTheme: z.enum(QUOTE_CARD_THEMES).default('cozy_plaster'),
    visibility: z.enum(JOURNAL_VISIBILITIES).default('private'),
  })
  .strict();

export const updateQuoteSchema = z
  .object({
    readingCycleId: objectIdSchema.optional().nullable(),
    readingSessionId: objectIdSchema.optional().nullable(),
    excerpt: z.string().trim().min(1, 'Quote excerpt cannot be empty.').max(5000).optional(),
    personalNote: z.string().trim().max(2000).optional().nullable(),
    chapter: z.string().trim().max(120).optional().nullable(),
    page: z.coerce.number().int().min(0).max(100000).optional().nullable(),
    tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
    cardTheme: z.enum(QUOTE_CARD_THEMES).optional(),
    visibility: z.enum(JOURNAL_VISIBILITIES).optional(),
  })
  .strict()
  .refine((val) => Object.keys(val).length > 0, {
    message: 'At least one field must be provided for update.',
  });

export const listQuotesQuerySchema = z
  .object({
    userBookId: objectIdSchema.optional(),
    bookId: objectIdSchema.optional(),
    readingCycleId: objectIdSchema.optional(),
    readingSessionId: objectIdSchema.optional(),
    tag: z.string().trim().max(50).optional(),
    visibility: z.enum(JOURNAL_VISIBILITIES).optional(),
    q: z.string().trim().max(150).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(24),
  })
  .strict();

export const exportJournalQuerySchema = z
  .object({
    format: z.enum(['json', 'csv']).default('json'),
    include: z.enum(['all', 'notes', 'quotes']).default('all'),
    userBookId: objectIdSchema.optional(),
    visibility: z.enum(JOURNAL_VISIBILITIES).optional(),
  })
  .strict();
