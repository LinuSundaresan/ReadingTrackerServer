import { sendSuccess } from '../../shared/utils/response.js';
import {
  clubDiscussionParamSchema,
  clubMeetingParamSchema,
  clubUserParamSchema,
  createBuddyNoteSchema,
  createBuddyReadSchema,
  createClubSchema,
  createDiscussionSchema,
  createMeetingSchema,
  createReplySchema,
  createRoomSchema,
  idParamSchema,
  inviteMemberSchema,
  inviteParamSchema,
  listClubsQuerySchema,
  listDiscussionsQuerySchema,
  moderateDiscussionSchema,
  reportMessageSchema,
  respondInviteSchema,
  sendMessageSchema,
  updateBuddyPreferencesSchema,
  updateClubSchema,
  updateMeetingSchema,
  updateMemberSchema,
  updateScheduleSchema,
  userIdParamSchema,
} from './clubs.validation.js';

export function createClubsController({
  clubsService,
  buddyReadsService,
  roomsAndMessagesService,
}) {
  return {
    // --- Clubs ---
    async listClubs(req, res) {
      const query = listClubsQuerySchema.parse(req.query);
      const data = await clubsService.listClubs(req.user?.id ?? null, query);
      sendSuccess(res, {
        data: { clubs: data.clubs },
        meta: { pagination: data.pagination },
      });
    },

    async getClubById(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const data = await clubsService.getClubById(id, req.user?.id ?? null);
      sendSuccess(res, { data });
    },

    async createClub(req, res) {
      const payload = createClubSchema.parse(req.body);
      const data = await clubsService.createClub(req.user.id, payload);
      sendSuccess(res, { statusCode: 201, message: 'Book club created.', data });
    },

    async updateClub(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const updates = updateClubSchema.parse(req.body);
      const data = await clubsService.updateClub(id, req.user.id, updates);
      sendSuccess(res, { message: 'Book club updated.', data });
    },

    async archiveClub(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const data = await clubsService.deleteOrArchiveClub(id, req.user.id);
      sendSuccess(res, { message: 'Book club archived.', data });
    },

    async updateSchedule(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const body = updateScheduleSchema.parse(req.body);
      const data = await clubsService.updateSchedule(id, req.user.id, body.readingSchedule);
      sendSuccess(res, { message: 'Reading schedule updated.', data });
    },

    // --- Members & Invitations ---
    async listMembers(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const data = await clubsService.listMembers(id, req.user?.id ?? null);
      sendSuccess(res, { data });
    },

    async joinClub(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const data = await clubsService.joinClub(id, req.user.id);
      sendSuccess(res, {
        statusCode: data.joined ? 200 : 202,
        message: data.joined ? 'Joined book club.' : 'Join request submitted for approval.',
        data,
      });
    },

    async leaveClub(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const data = await clubsService.leaveClub(id, req.user.id);
      sendSuccess(res, { message: 'Left book club.', data });
    },

    async updateMember(req, res) {
      const { id, userId } = clubUserParamSchema.parse(req.params);
      const body = updateMemberSchema.parse(req.body);
      const data = await clubsService.updateMember(id, req.user.id, userId, body);
      sendSuccess(res, { message: 'Membership updated.', data });
    },

    async listMyInvitations(req, res) {
      const data = await clubsService.listMyInvitations(req.user.id);
      sendSuccess(res, { data });
    },

    async inviteMember(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const body = inviteMemberSchema.parse(req.body);
      const data = await clubsService.inviteToClub(id, req.user.id, body);
      sendSuccess(res, { statusCode: 201, message: 'Club invitation sent.', data });
    },

    async respondInvitation(req, res) {
      const { inviteId } = inviteParamSchema.parse(req.params);
      const body = respondInviteSchema.parse(req.body);
      const data = await clubsService.respondToInvitation(inviteId, req.user.id, body.decision);
      sendSuccess(res, { message: 'Invitation updated.', data });
    },

    // --- Discussions & Spoiler Boundaries ---
    async listDiscussions(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const query = listDiscussionsQuerySchema.parse(req.query);
      const data = await clubsService.listDiscussions(id, req.user?.id ?? null, query);
      sendSuccess(res, {
        data: { discussions: data.discussions },
        meta: { pagination: data.pagination },
      });
    },

    async createDiscussion(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const body = createDiscussionSchema.parse(req.body);
      const data = await clubsService.createDiscussion(id, req.user.id, body);
      sendSuccess(res, { statusCode: 201, message: 'Discussion thread posted.', data });
    },

    async addDiscussionReply(req, res) {
      const { id, discussionId } = clubDiscussionParamSchema.parse(req.params);
      const body = createReplySchema.parse(req.body);
      const data = await clubsService.addDiscussionReply(id, discussionId, req.user.id, body);
      sendSuccess(res, { statusCode: 201, message: 'Reply posted.', data });
    },

    async moderateDiscussion(req, res) {
      const { id, discussionId } = clubDiscussionParamSchema.parse(req.params);
      const body = moderateDiscussionSchema.parse(req.body);
      const data = await clubsService.moderateDiscussion(id, discussionId, req.user.id, body.action);
      sendSuccess(res, { message: 'Discussion moderated.', data });
    },

    // --- Meetings ---
    async listMeetings(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const data = await clubsService.listMeetings(id, req.user?.id ?? null);
      sendSuccess(res, { data });
    },

    async createMeeting(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const body = createMeetingSchema.parse(req.body);
      const data = await clubsService.createMeeting(id, req.user.id, body);
      sendSuccess(res, { statusCode: 201, message: 'Club meeting scheduled.', data });
    },

    async updateMeeting(req, res) {
      const { id, meetingId } = clubMeetingParamSchema.parse(req.params);
      const updates = updateMeetingSchema.parse(req.body);
      const data = await clubsService.updateMeeting(id, meetingId, req.user.id, updates);
      sendSuccess(res, { message: 'Club meeting updated.', data });
    },

    async cancelMeeting(req, res) {
      const { id, meetingId } = clubMeetingParamSchema.parse(req.params);
      const data = await clubsService.cancelMeeting(id, meetingId, req.user.id);
      sendSuccess(res, { message: 'Club meeting cancelled.', data });
    },

    // --- Buddy Reads ---
    async listBuddyReads(req, res) {
      const data = await buddyReadsService.listBuddyReads(req.user.id);
      sendSuccess(res, { data });
    },

    async createBuddyRead(req, res) {
      const body = createBuddyReadSchema.parse(req.body);
      const data = await buddyReadsService.createBuddyRead(req.user.id, body);
      sendSuccess(res, { statusCode: 201, message: 'Buddy read started.', data });
    },

    async joinBuddyRead(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const data = await buddyReadsService.joinBuddyRead(id, req.user.id);
      sendSuccess(res, { message: 'Joined buddy read.', data });
    },

    async leaveBuddyRead(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const data = await buddyReadsService.leaveBuddyRead(id, req.user.id);
      sendSuccess(res, { message: 'Left buddy read.', data });
    },

    async updateBuddyPreferences(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const updates = updateBuddyPreferencesSchema.parse(req.body);
      const data = await buddyReadsService.updateBuddyPreferences(id, req.user.id, updates);
      sendSuccess(res, { message: 'Buddy read preferences saved.', data });
    },

    async addBuddyNote(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const body = createBuddyNoteSchema.parse(req.body);
      const data = await buddyReadsService.addBuddyNote(id, req.user.id, body);
      sendSuccess(res, { statusCode: 201, message: 'Buddy note added.', data });
    },

    // --- Silent Reading Rooms ---
    async listRooms(req, res) {
      const data = await roomsAndMessagesService.listRooms(req.user.id);
      sendSuccess(res, { data });
    },

    async createRoom(req, res) {
      const body = createRoomSchema.parse(req.body);
      const data = await roomsAndMessagesService.createRoom(req.user.id, body);
      sendSuccess(res, { statusCode: 201, message: 'Silent reading room opened.', data });
    },

    async closeRoom(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const data = await roomsAndMessagesService.closeRoom(id, req.user.id);
      sendSuccess(res, { message: 'Reading room closed.', data });
    },

    // --- Optional Private Messaging ---
    async listMessageThreads(req, res) {
      const data = await roomsAndMessagesService.listMessageThreads(req.user.id);
      sendSuccess(res, { data });
    },

    async getConversation(req, res) {
      const { userId } = userIdParamSchema.parse(req.params);
      const data = await roomsAndMessagesService.getConversation(req.user.id, userId);
      sendSuccess(res, { data });
    },

    async sendMessage(req, res) {
      const body = sendMessageSchema.parse(req.body);
      const data = await roomsAndMessagesService.sendMessage(req.user.id, body);
      sendSuccess(res, { statusCode: 201, message: 'Message sent.', data });
    },

    async reportMessage(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const body = reportMessageSchema.parse(req.body);
      const data = await roomsAndMessagesService.reportMessage(req.user.id, id, body);
      sendSuccess(res, { statusCode: 201, message: 'Message report submitted.', data });
    },
  };
}
