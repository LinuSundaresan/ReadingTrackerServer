import { z } from 'zod';
import { XP_ENTRY_TYPES } from './xpTransaction.model.js';

export const xpHistoryQuerySchema = z
  .object({
    entryType: z.enum(XP_ENTRY_TYPES).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(24),
  })
  .strict();
