import { Router } from 'express';
import { createRateLimiter } from '../../shared/middleware/rateLimit.js';
import { createBuddyReadsService } from './buddyReads.service.js';
import { createClubsController } from './clubs.controller.js';
import { createClubsService } from './clubs.service.js';
import { createRoomsAndMessagesService } from './roomsAndMessages.service.js';

export function createClubsRoutes({
  authMiddleware,
  getRoomActiveCount = () => 0,
  dmRateLimitMax = 30,
  dmRateLimitWindowMs = 60 * 1000,
}) {
  const router = Router();
  const clubsService = createClubsService();
  const buddyReadsService = createBuddyReadsService();
  const roomsAndMessagesService = createRoomsAndMessagesService({ getRoomActiveCount });
  const controller = createClubsController({
    clubsService,
    buddyReadsService,
    roomsAndMessagesService,
  });

  const { requireAuth, optionalAuth, requireTrustedOrigin, requireNotRestricted } = authMiddleware;
  const dmLimiter = createRateLimiter({
    windowMs: dmRateLimitWindowMs,
    max: dmRateLimitMax,
    keyGenerator: (req) => String(req.user?.id || 'anonymous'),
  });

  // Invitations
  router.get('/clubs/invitations', requireAuth, controller.listMyInvitations);
  router.post(
    '/clubs/invitations/:inviteId/respond',
    requireAuth,
    requireTrustedOrigin,
    controller.respondInvitation,
  );

  // Book Clubs CRUD & Schedule
  router.get('/clubs', optionalAuth, controller.listClubs);
  router.post('/clubs', requireAuth, requireTrustedOrigin, controller.createClub);
  router.get('/clubs/:id', optionalAuth, controller.getClubById);
  router.patch('/clubs/:id', requireAuth, requireTrustedOrigin, controller.updateClub);
  router.delete('/clubs/:id', requireAuth, requireTrustedOrigin, controller.archiveClub);
  router.patch('/clubs/:id/schedule', requireAuth, requireTrustedOrigin, controller.updateSchedule);

  // Club Membership & Moderation
  router.get('/clubs/:id/members', optionalAuth, controller.listMembers);
  router.post('/clubs/:id/members/join', requireAuth, requireTrustedOrigin, controller.joinClub);
  router.post('/clubs/:id/members/leave', requireAuth, requireTrustedOrigin, controller.leaveClub);
  router.post('/clubs/:id/invitations', requireAuth, requireTrustedOrigin, controller.inviteMember);
  router.patch(
    '/clubs/:id/members/:userId',
    requireAuth,
    requireTrustedOrigin,
    controller.updateMember,
  );

  // Club Discussions & Chapter Spoiler Boundaries
  router.get('/clubs/:id/discussions', optionalAuth, controller.listDiscussions);
  router.post(
    '/clubs/:id/discussions',
    requireAuth,
    requireNotRestricted,
    requireTrustedOrigin,
    controller.createDiscussion,
  );
  router.post(
    '/clubs/:id/discussions/:discussionId/replies',
    requireAuth,
    requireNotRestricted,
    requireTrustedOrigin,
    controller.addDiscussionReply,
  );
  router.patch(
    '/clubs/:id/discussions/:discussionId/moderate',
    requireAuth,
    requireTrustedOrigin,
    controller.moderateDiscussion,
  );

  // Club Meetings
  router.get('/clubs/:id/meetings', optionalAuth, controller.listMeetings);
  router.post('/clubs/:id/meetings', requireAuth, requireTrustedOrigin, controller.createMeeting);
  router.patch(
    '/clubs/:id/meetings/:meetingId',
    requireAuth,
    requireTrustedOrigin,
    controller.updateMeeting,
  );
  router.delete(
    '/clubs/:id/meetings/:meetingId',
    requireAuth,
    requireTrustedOrigin,
    controller.cancelMeeting,
  );

  // Buddy Reads
  router.get('/buddy-reads', requireAuth, controller.listBuddyReads);
  router.post('/buddy-reads', requireAuth, requireTrustedOrigin, controller.createBuddyRead);
  router.post('/buddy-reads/:id/join', requireAuth, requireTrustedOrigin, controller.joinBuddyRead);
  router.post('/buddy-reads/:id/leave', requireAuth, requireTrustedOrigin, controller.leaveBuddyRead);
  router.patch(
    '/buddy-reads/:id/preferences',
    requireAuth,
    requireTrustedOrigin,
    controller.updateBuddyPreferences,
  );
  router.post('/buddy-reads/:id/notes', requireAuth, requireTrustedOrigin, controller.addBuddyNote);

  // Silent Reading Rooms
  router.get('/rooms', requireAuth, controller.listRooms);
  router.post('/rooms', requireAuth, requireTrustedOrigin, controller.createRoom);
  router.post('/rooms/:id/close', requireAuth, requireTrustedOrigin, controller.closeRoom);

  // Direct Messaging (opt-in, blocked/reported, rate-limited)
  router.get('/messages/threads', requireAuth, controller.listMessageThreads);
  router.get('/messages/with/:userId', requireAuth, controller.getConversation);
  router.post(
    '/messages',
    requireAuth,
    requireNotRestricted,
    requireTrustedOrigin,
    dmLimiter,
    controller.sendMessage,
  );
  router.post('/messages/:id/report', requireAuth, requireTrustedOrigin, controller.reportMessage);

  return router;
}
