import { z } from 'zod';

export const purchaseStoreItemSchema = z
  .object({
    itemType: z.enum(['theme', 'decoration']),
    itemKey: z.string().trim().min(1, 'Item key is required.').max(80),
    quantity: z.coerce.number().int().min(1).max(4).default(1),
    transactionKey: z.string().trim().min(4).max(120).optional(),
  })
  .strict();

export const walletTransactionsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  type: z.enum(['earn', 'spend', 'adjustment']).optional(),
});
