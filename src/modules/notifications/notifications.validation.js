import { z } from 'zod';
import { isValidIanaTimeZone } from '../users/user.validation.js';
import { NOTIFICATION_CATEGORIES } from './notification.model.js';
import { DEVICE_PLATFORMS, DEVICE_PROVIDERS } from './notificationDevice.model.js';

const objectIdPattern = /^[a-f\d]{24}$/i;
const objectIdSchema = z.string().regex(objectIdPattern, 'Invalid identifier.');
const hhmmSchema = z
  .string()
  .trim()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Time must use HH:MM (24h) format.');

export const idParamSchema = z.object({ id: objectIdSchema }).strict();

export const listNotificationsQuerySchema = z
  .object({
    category: z.enum(NOTIFICATION_CATEGORIES).optional(),
    unreadOnly: z.enum(['true', 'false']).default('false'),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();

export const registerDeviceSchema = z
  .object({
    token: z.string().trim().min(8).max(1000),
    platform: z.enum(DEVICE_PLATFORMS).default('web'),
    provider: z.enum(DEVICE_PROVIDERS).default('webpush'),
    label: z.string().trim().max(120).optional().nullable(),
  })
  .strict();

export const updateNotificationPreferencesSchema = z
  .object({
    channels: z
      .object({
        inApp: z.boolean().optional(),
        push: z.boolean().optional(),
        email: z.boolean().optional(),
      })
      .strict()
      .optional(),
    categories: z
      .object({
        goal: z.boolean().optional(),
        loan: z.boolean().optional(),
        event: z.boolean().optional(),
        club: z.boolean().optional(),
        system: z.boolean().optional(),
      })
      .strict()
      .optional(),
    quietHours: z
      .object({
        enabled: z.boolean().optional(),
        startTime: hhmmSchema.optional(),
        endTime: hhmmSchema.optional(),
      })
      .strict()
      .optional(),
    timezone: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .refine(isValidIanaTimeZone, 'Invalid IANA timezone identifier.')
      .optional(),
    browserPermission: z.enum(['default', 'granted', 'denied']).optional(),
  })
  .strict();
