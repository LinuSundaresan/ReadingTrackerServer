import { z } from 'zod';
import { isValidIanaTimeZone } from '../users/user.validation.js';
import { CLUB_VISIBILITIES } from './bookClub.model.js';
import { CLUB_MEETING_FORMATS } from './clubMeeting.model.js';
import { DM_REPORT_REASONS } from './directMessage.model.js';
import { ROOM_SCOPES } from './readingRoom.model.js';

const objectIdPattern = /^[a-f\d]{24}$/i;
const objectIdSchema = z.string().regex(objectIdPattern, 'Invalid identifier.');

const isoDateSchema = z
  .string()
  .trim()
  .refine((v) => !Number.isNaN(new Date(v).getTime()), 'Invalid ISO date.');

const safeHttpsUrlSchema = z
  .string()
  .trim()
  .max(500)
  .refine((val) => {
    try {
      const parsed = new URL(val);
      return parsed.protocol === 'https:';
    } catch {
      return false;
    }
  }, 'Meeting link must be a valid https:// URL.');

export const idParamSchema = z.object({ id: objectIdSchema }).strict();

export const clubUserParamSchema = z
  .object({
    id: objectIdSchema,
    userId: objectIdSchema,
  })
  .strict();

export const clubDiscussionParamSchema = z
  .object({
    id: objectIdSchema,
    discussionId: objectIdSchema,
  })
  .strict();

export const clubMeetingParamSchema = z
  .object({
    id: objectIdSchema,
    meetingId: objectIdSchema,
  })
  .strict();

export const inviteParamSchema = z
  .object({
    inviteId: objectIdSchema,
  })
  .strict();

export const userIdParamSchema = z
  .object({
    userId: objectIdSchema,
  })
  .strict();

export const scheduleCheckpointInputSchema = z
  .object({
    label: z.string().trim().min(1).max(120),
    startChapter: z.coerce.number().int().min(0).max(10000).default(0),
    endChapter: z.coerce.number().int().min(0).max(10000).default(0),
    startDate: isoDateSchema.optional().nullable(),
    targetDate: isoDateSchema.optional().nullable(),
  })
  .strict();

export const listClubsQuerySchema = z
  .object({
    scope: z.enum(['all', 'mine', 'public']).default('all'),
    q: z.string().trim().max(80).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();

export const createClubSchema = z
  .object({
    name: z.string().trim().min(3, 'Club name must be at least 3 characters.').max(120),
    description: z.string().trim().max(2000).optional().nullable(),
    visibility: z.enum(CLUB_VISIBILITIES).default('public'),
    featuredBookId: objectIdSchema.optional().nullable(),
    readingSchedule: z.array(scheduleCheckpointInputSchema).max(30).optional().default([]),
  })
  .strict();

export const updateClubSchema = z
  .object({
    name: z.string().trim().min(3).max(120).optional(),
    description: z.string().trim().max(2000).optional().nullable(),
    visibility: z.enum(CLUB_VISIBILITIES).optional(),
    featuredBookId: objectIdSchema.optional().nullable(),
    status: z.enum(['active', 'archived']).optional(),
  })
  .strict();

export const updateScheduleSchema = z
  .object({
    readingSchedule: z.array(scheduleCheckpointInputSchema).max(30),
  })
  .strict();

export const inviteMemberSchema = z
  .object({
    inviteeId: objectIdSchema,
    expiresInDays: z.coerce.number().int().min(1).max(30).default(7),
  })
  .strict();

export const respondInviteSchema = z
  .object({
    decision: z.enum(['accept', 'decline']),
  })
  .strict();

export const updateMemberSchema = z
  .object({
    action: z.enum(['approve', 'reject', 'set_role', 'remove']),
    role: z.enum(['mod', 'member']).optional(),
  })
  .strict();

export const listDiscussionsQuerySchema = z
  .object({
    maxChapter: z.coerce.number().int().min(0).max(10000).default(0),
    includeSpoilers: z.enum(['true', 'false']).default('false'),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();

export const createDiscussionSchema = z
  .object({
    title: z.string().trim().min(2).max(160),
    body: z.string().trim().min(1).max(4000),
    bookId: objectIdSchema.optional().nullable(),
    chapterNumber: z.coerce.number().int().min(0).max(10000).default(0),
  })
  .strict();

export const createReplySchema = z
  .object({
    body: z.string().trim().min(1).max(2000),
    chapterNumber: z.coerce.number().int().min(0).max(10000).default(0),
  })
  .strict();

export const moderateDiscussionSchema = z
  .object({
    action: z.enum(['pin', 'unpin', 'hide', 'restore']),
  })
  .strict();

export const createMeetingSchema = z
  .object({
    title: z.string().trim().min(2).max(140),
    agenda: z.string().trim().max(2000).optional().nullable(),
    scheduledAt: isoDateSchema,
    durationMinutes: z.coerce.number().int().min(10).max(480).default(60),
    timezone: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .refine(isValidIanaTimeZone, 'Invalid IANA timezone identifier.')
      .default('UTC'),
    meetingFormat: z.enum(CLUB_MEETING_FORMATS).default('in_app_room'),
    meetingUrl: safeHttpsUrlSchema.optional().nullable(),
    linkedRoomId: objectIdSchema.optional().nullable(),
  })
  .strict();

export const updateMeetingSchema = z
  .object({
    title: z.string().trim().min(2).max(140).optional(),
    agenda: z.string().trim().max(2000).optional().nullable(),
    scheduledAt: isoDateSchema.optional(),
    durationMinutes: z.coerce.number().int().min(10).max(480).optional(),
    timezone: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .refine(isValidIanaTimeZone, 'Invalid IANA timezone identifier.')
      .optional(),
    meetingFormat: z.enum(CLUB_MEETING_FORMATS).optional(),
    meetingUrl: safeHttpsUrlSchema.optional().nullable(),
    status: z.enum(['scheduled', 'cancelled', 'completed']).optional(),
  })
  .strict();

export const createBuddyReadSchema = z
  .object({
    title: z.string().trim().min(3).max(140),
    bookId: objectIdSchema,
    partnerIds: z.array(objectIdSchema).max(20).optional().default([]),
    targetFinishDate: isoDateSchema.optional().nullable(),
    shareProgress: z.boolean().default(false),
    spoilerChapter: z.coerce.number().int().min(0).max(10000).default(0),
  })
  .strict();

export const updateBuddyPreferencesSchema = z
  .object({
    shareProgress: z.boolean().optional(),
    spoilerChapter: z.coerce.number().int().min(0).max(10000).optional(),
  })
  .strict();

export const createBuddyNoteSchema = z
  .object({
    body: z.string().trim().min(1).max(2000),
    chapterNumber: z.coerce.number().int().min(0).max(10000).default(0),
  })
  .strict();

export const createRoomSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    description: z.string().trim().max(1000).optional().nullable(),
    scope: z.enum(ROOM_SCOPES).default('public'),
    clubId: objectIdSchema.optional().nullable(),
    ambientPreset: z.enum(['none', 'rain_soft', 'library_hearth', 'forest_wind']).default('rain_soft'),
    maxCapacity: z.coerce.number().int().min(2).max(200).default(40),
    allowedUserIds: z.array(objectIdSchema).max(50).optional().default([]),
  })
  .strict();

export const sendMessageSchema = z
  .object({
    recipientId: objectIdSchema,
    body: z.string().trim().min(1).max(2000),
  })
  .strict();

export const reportMessageSchema = z
  .object({
    reason: z.enum(DM_REPORT_REASONS),
    details: z.string().trim().max(1000).optional().nullable(),
  })
  .strict();
