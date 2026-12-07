import { z } from 'zod';
import {
  AMBIENT_LIGHTING_MODES,
  DECORATION_TYPE_KEYS,
  ROOM_THEME_KEYS,
  WEATHER_ANIMATION_MODES,
} from '../store/catalogConstants.js';
import { DISPLAY_MODES } from './shelfPlacement.model.js';

const objectIdPattern = /^[a-f\d]{24}$/i;
const objectIdSchema = z.string().regex(objectIdPattern, 'Invalid identifier.');
const refKeySchema = z.string().trim().min(1).max(80);

const ambientSettingsInputSchema = z
  .object({
    lighting: z.enum(AMBIENT_LIGHTING_MODES).optional(),
    weatherAnimation: z.enum(WEATHER_ANIMATION_MODES).optional(),
    showPets: z.boolean().optional(),
    seasonalDecor: z.boolean().optional(),
    animationsEnabled: z.boolean().optional(),
  })
  .strict();

export const libraryIdParamSchema = z.object({ id: objectIdSchema }).strict();

export const virtualLibraryQuerySchema = z
  .object({
    q: z.string().trim().max(150).optional(),
  })
  .strict();

export const createLibrarySchema = z
  .object({
    name: z.string().trim().min(1, 'Room name is required.').max(100),
    roomTheme: z.enum(ROOM_THEME_KEYS).default('cozy_corner'),
    visibility: z.enum(['private', 'public']).default('private'),
    ambientSettings: ambientSettingsInputSchema.optional(),
  })
  .strict();

export const updateLibraryMetaSchema = z
  .object({
    expectedRevision: z.coerce.number().int().min(1).optional(),
    name: z.string().trim().min(1).max(100).optional(),
    visibility: z.enum(['private', 'public']).optional(),
    roomTheme: z.enum(ROOM_THEME_KEYS).optional(),
    ambientSettings: ambientSettingsInputSchema.optional(),
  })
  .strict()
  .refine((val) => Object.keys(val).length > 0, {
    message: 'At least one field must be provided for update.',
  });

const bookcaseInputSchema = z
  .object({
    id: objectIdSchema.optional(),
    clientKey: refKeySchema.optional(),
    title: z.string().trim().min(1).max(100).default('Bookcase'),
    x: z.coerce.number().min(0).max(2400),
    y: z.coerce.number().min(0).max(2000),
    width: z.coerce.number().min(200).max(2400),
    height: z.coerce.number().min(200).max(2000),
    style: z.enum(['arched_oak', 'classic_oak']).default('arched_oak'),
    orderIndex: z.coerce.number().int().min(0).default(0),
  })
  .strict()
  .refine((val) => Boolean(val.id || val.clientKey), {
    message: 'Bookcase requires id or clientKey.',
  });

const shelfInputSchema = z
  .object({
    id: objectIdSchema.optional(),
    clientKey: refKeySchema.optional(),
    bookcaseId: objectIdSchema.optional(),
    bookcaseKey: refKeySchema.optional(),
    label: z.string().trim().min(1).max(80).default('Shelf'),
    x: z.coerce.number().min(0).max(2400),
    y: z.coerce.number().min(0).max(2000),
    width: z.coerce.number().min(80).max(2400),
    baselineY: z.coerce.number().min(40).max(2000),
    maxCapacity: z.coerce.number().int().min(1).max(30).default(10),
    orderIndex: z.coerce.number().int().min(0).default(0),
  })
  .strict()
  .refine((val) => Boolean(val.id || val.clientKey), {
    message: 'Shelf requires id or clientKey.',
  })
  .refine((val) => Boolean(val.bookcaseId || val.bookcaseKey), {
    message: 'Shelf requires bookcaseId or bookcaseKey.',
  });

const placementInputSchema = z
  .object({
    userBookId: objectIdSchema,
    virtualShelfId: objectIdSchema.optional(),
    shelfKey: refKeySchema.optional(),
    slotIndex: z.coerce.number().int().min(0).max(50),
    displayMode: z.enum(DISPLAY_MODES).default('spine'),
    tiltDegrees: z.coerce.number().min(-15).max(15).default(0),
    stackGroupId: z.string().trim().max(64).optional().nullable(),
    zIndex: z.coerce.number().int().min(0).default(0),
  })
  .strict()
  .refine((val) => Boolean(val.virtualShelfId || val.shelfKey), {
    message: 'Placement requires virtualShelfId or shelfKey.',
  });

const decorationInputSchema = z
  .object({
    key: z.string().trim().min(1).max(80),
    type: z.enum(DECORATION_TYPE_KEYS),
    x: z.coerce.number().min(0).max(2400),
    y: z.coerce.number().min(0).max(2000),
    width: z.coerce.number().min(16).max(400),
    height: z.coerce.number().min(16).max(400),
    label: z.string().trim().max(100).optional().default(''),
  })
  .strict();

export const saveLayoutSchema = z
  .object({
    expectedRevision: z.coerce.number().int().min(1),
    bookcases: z.array(bookcaseInputSchema).min(1).max(10),
    shelves: z.array(shelfInputSchema).min(1).max(50),
    placements: z.array(placementInputSchema).max(500),
    decorations: z.array(decorationInputSchema).max(30).optional(),
  })
  .strict();
