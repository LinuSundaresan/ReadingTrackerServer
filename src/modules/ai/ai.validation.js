import { z } from 'zod';

const objectIdPattern = /^[a-f\d]{24}$/i;
const objectIdSchema = z.string().regex(objectIdPattern, 'Invalid identifier.');

export const updateAiPreferencesSchema = z
  .object({
    optInEnabled: z.boolean().optional(),
    allowUserNotesContext: z.boolean().optional(),
    allowMetadataContext: z.boolean().optional(),
    hideSpoilers: z.boolean().optional(),
    acceptPrivacyNotice: z.boolean().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, {
    message: 'Provide at least one AI preference field.',
  });

export const aiReadingPlanSchema = z
  .object({
    targetDays: z.coerce.number().int().min(1).max(365).default(14),
    targetMinutesPerDay: z.coerce.number().int().min(5).max(300).default(25),
    focusBookId: objectIdSchema.optional().nullable(),
    userNotesPrompt: z.string().trim().max(600).optional().nullable(),
  })
  .strict();

export const aiDiscussionSchema = z
  .object({
    bookId: objectIdSchema,
    question: z.string().trim().min(3, 'Enter a discussion question or prompt.').max(600),
    spoilerMaxPercent: z.coerce.number().int().min(0).max(100).optional(),
    includeMyNotes: z.boolean().default(true),
  })
  .strict();
