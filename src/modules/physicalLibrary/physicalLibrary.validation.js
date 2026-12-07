import { z } from 'zod';
import { ITEM_CONDITIONS, OWNERSHIP_TYPES } from './libraryItem.model.js';

const objectIdPattern = /^[a-f\d]{24}$/i;
const objectIdSchema = z.string().regex(objectIdPattern, 'Invalid identifier.');
const currencySchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/, 'Currency must be a 3-letter ISO code (e.g., INR, USD).');

const isoDateOptional = z
  .string()
  .trim()
  .refine((val) => !Number.isNaN(new Date(val).getTime()), 'Invalid date value.')
  .optional()
  .nullable();

export const idParamSchema = z.object({ id: objectIdSchema }).strict();

export const listLibraryItemsQuerySchema = z
  .object({
    q: z.string().trim().max(150).optional(),
    ownershipType: z.enum(OWNERSHIP_TYPES).optional(),
    condition: z.enum(ITEM_CONDITIONS).optional(),
    onLoan: z.enum(['true', 'false']).optional(),
    editionId: objectIdSchema.optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(24),
  })
  .strict();

export const createLibraryItemSchema = z
  .object({
    editionId: objectIdSchema,
    ownershipType: z.enum(OWNERSHIP_TYPES).default('owned'),
    copyLabel: z.string().trim().max(80).optional().nullable(),
    condition: z.enum(ITEM_CONDITIONS).default('good'),
    purchaseDate: isoDateOptional,
    purchasePrice: z.coerce.number().min(0).max(1_000_000).optional().nullable(),
    currency: currencySchema.optional().nullable(),
    seller: z.string().trim().max(120).optional().nullable(),
    physicalLocation: z.string().trim().max(120).optional().nullable(),
    barcode: z.string().trim().max(64).optional().nullable(),
    notes: z.string().trim().max(1000).optional().nullable(),
  })
  .strict()
  .refine(
    (val) =>
      val.purchasePrice === undefined ||
      val.purchasePrice === null ||
      Boolean(val.currency),
    {
      message: 'Currency is required when purchasePrice is provided.',
      path: ['currency'],
    },
  );

export const updateLibraryItemSchema = z
  .object({
    ownershipType: z.enum(OWNERSHIP_TYPES).optional(),
    copyLabel: z.string().trim().max(80).optional().nullable(),
    condition: z.enum(ITEM_CONDITIONS).optional(),
    purchaseDate: isoDateOptional,
    purchasePrice: z.coerce.number().min(0).max(1_000_000).optional().nullable(),
    currency: currencySchema.optional().nullable(),
    seller: z.string().trim().max(120).optional().nullable(),
    physicalLocation: z.string().trim().max(120).optional().nullable(),
    barcode: z.string().trim().max(64).optional().nullable(),
    notes: z.string().trim().max(1000).optional().nullable(),
  })
  .strict()
  .refine((val) => Object.keys(val).length > 0, {
    message: 'At least one field must be provided for update.',
  });

export const listLoansQuerySchema = z
  .object({
    status: z.enum(['active', 'returned', 'overdue']).optional(),
    libraryItemId: objectIdSchema.optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(24),
  })
  .strict();

export const createLoanSchema = z
  .object({
    libraryItemId: objectIdSchema,
    borrowerAlias: z.string().trim().min(1, 'Borrower alias is required.').max(100),
    borrowerContact: z.string().trim().max(200).optional().nullable(),
    loanedAt: isoDateOptional,
    dueDate: isoDateOptional,
    reminderEnabled: z.boolean().default(true),
    notes: z.string().trim().max(500).optional().nullable(),
  })
  .strict();

export const updateLoanSchema = z
  .object({
    borrowerAlias: z.string().trim().min(1).max(100).optional(),
    borrowerContact: z.string().trim().max(200).optional().nullable(),
    dueDate: isoDateOptional,
    reminderEnabled: z.boolean().optional(),
    notes: z.string().trim().max(500).optional().nullable(),
  })
  .strict()
  .refine((val) => Object.keys(val).length > 0, {
    message: 'At least one field must be provided for update.',
  });
