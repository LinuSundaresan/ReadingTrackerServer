import { z } from 'zod';

const objectIdPattern = /^[a-f\d]{24}$/i;

export function isValidIanaTimeZone(timeZone) {
  try {
    Intl.DateTimeFormat(undefined, { timeZone });
    return true;
  } catch {
    return false;
  }
}

export const sessionIdParamsSchema = z
  .object({
    sessionId: z.string().regex(objectIdPattern, 'Invalid session identifier.'),
  })
  .strict();

export const deleteAccountSchema = z
  .object({
    password: z.string().min(1, 'Current password is required.').max(200),
    confirmText: z.literal('DELETE', {
      errorMap: () => ({ message: 'Type DELETE exactly to confirm account deletion.' }),
    }),
  })
  .strict();

export const updatePreferencesSchema = z
  .object({
    languages: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
    genres: z.array(z.string().trim().min(1).max(40)).max(25).optional(),
    timezone: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .refine(isValidIanaTimeZone, 'Invalid IANA time zone identifier.')
      .optional(),
    dailyMinutesGoal: z.number().int().min(5).max(600).optional(),
    yearlyBooksGoal: z.number().int().min(1).max(500).optional(),
    streakThresholdMinutes: z.coerce.number().int().min(1).max(240).optional(),
    reminderSettings: z
      .object({
        enabled: z.boolean().optional(),
        preferredTime: z
          .string()
          .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Time must be formatted as HH:MM (24-hour).')
          .optional(),
        daysOfWeek: z.array(z.coerce.number().int().min(0).max(6)).max(7).optional(),
        channel: z.enum(['in_app', 'email']).optional(),
        goalDeadlineAlert: z.boolean().optional(),
      })
      .strict()
      .optional(),
    taskSettings: z
      .object({
        enabled: z.boolean().optional(),
        difficulty: z.enum(['easy', 'standard', 'intense']).optional(),
        restDays: z.array(z.coerce.number().int().min(0).max(6)).max(7).optional(),
        optedOutTemplateKeys: z.array(z.string().trim().min(1).max(80)).max(50).optional(),
      })
      .strict()
      .optional(),
    discoverySettings: z
      .object({
        personalizedEnabled: z.boolean().optional(),
        excludeFromPublicAggregates: z.boolean().optional(),
        excludedGenres: z.array(z.string().trim().min(1).max(60)).max(25).optional(),
      })
      .strict()
      .optional(),
    privacy: z
      .object({
        profileVisibility: z.enum(['public', 'followers', 'private']).optional(),
        showReadingActivity: z.boolean().optional(),
      })
      .strict()
      .optional(),
    socialSettings: z
      .object({
        suppressAutomatedActivity: z.boolean().optional(),
        automatedActivitySettings: z
          .object({
            finishedBook: z.boolean().optional(),
            milestone: z.boolean().optional(),
            review: z.boolean().optional(),
          })
          .strict()
          .optional(),
      })
      .strict()
      .optional(),
    appearance: z
      .object({
        theme: z.enum(['light', 'dark', 'system']).optional(),
        reducedMotion: z.enum(['system', 'reduce', 'no-preference']).optional(),
      })
      .strict()
      .optional(),
    completeOnboarding: z.boolean().optional(),
  })
  .strict();
