import { runInTransaction } from '../../config/db.js';
import { AppError } from '../../shared/utils/errors.js';
import { buildPaginationMeta } from '../../shared/utils/response.js';
import { Book } from '../catalogue/book.model.js';
import { sanitizePlainText } from '../journal/journalSanitizer.js';
import { getBidirectionalBlockedIds, isBlockedBetween } from '../social/socialPrivacy.helper.js';
import { BookClub, sanitizeBookClub } from './bookClub.model.js';
import {
  ClubDiscussion,
  ClubDiscussionReply,
  sanitizeClubDiscussion,
  sanitizeClubReply,
} from './clubDiscussion.model.js';
import { ClubInvitation, sanitizeClubInvitation } from './clubInvitation.model.js';
import { ClubMeeting, sanitizeClubMeeting } from './clubMeeting.model.js';
import { ClubMember, sanitizeClubMember } from './clubMember.model.js';
import { ReadingRoom } from './readingRoom.model.js';

export function createClubsService() {
  async function assertClubExists(clubId) {
    const club = await BookClub.findById(clubId)
      .populate({ path: 'ownerId', select: 'username' })
      .populate({ path: 'featuredBookId', select: 'title' });
    if (!club) {
      throw new AppError(404, 'NOT_FOUND', 'Book club was not found.');
    }
    return club;
  }

  async function getActiveMembership(clubId, userId) {
    if (!userId) return null;
    return ClubMember.findOne({ clubId, userId, status: 'active' });
  }

  async function assertClubViewable(clubId, viewerId = null) {
    const club = await assertClubExists(clubId);
    const ownerId = String(club.ownerId?._id ?? club.ownerId);

    if (viewerId && (await isBlockedBetween(viewerId, ownerId))) {
      throw new AppError(403, 'CONTENT_HIDDEN', 'This book club is unavailable due to a block.');
    }

    const membership = viewerId ? await ClubMember.findOne({ clubId: club._id, userId: viewerId }) : null;
    const isActiveMember = Boolean(membership && membership.status === 'active');

    if (club.visibility === 'private' && !isActiveMember) {
      throw new AppError(403, 'CLUB_PRIVATE', 'Membership approval is required to view this private club.');
    }

    return { club, membership, isActiveMember };
  }

  async function assertModeratorRole(clubId, userId) {
    const club = await assertClubExists(clubId);
    const membership = await getActiveMembership(club._id, userId);
    if (!membership || !['owner', 'mod'].includes(membership.role)) {
      throw new AppError(403, 'FORBIDDEN', 'Only club owners or moderators can perform this action.');
    }
    return { club, membership };
  }

  async function listClubs(viewerId = null, { scope = 'all', q = '', page = 1, limit = 20 } = {}) {
    const blockedIds = viewerId ? await getBidirectionalBlockedIds(viewerId) : [];

    let viewerClubIds = [];
    const membershipByClub = new Map();
    if (viewerId) {
      const memberships = await ClubMember.find({
        userId: viewerId,
        status: { $in: ['active', 'pending'] },
      });
      for (const m of memberships) {
        membershipByClub.set(String(m.clubId), sanitizeClubMember(m));
        if (m.status === 'active' || m.status === 'pending') {
          viewerClubIds.push(m.clubId);
        }
      }
    }

    const filter = {
      status: 'active',
      ...(blockedIds.length ? { ownerId: { $nin: blockedIds } } : {}),
    };

    if (scope === 'mine') {
      if (!viewerId) {
        return { clubs: [], pagination: buildPaginationMeta({ page, limit, total: 0 }) };
      }
      filter._id = { $in: viewerClubIds };
    } else if (scope === 'public') {
      filter.visibility = 'public';
    } else if (viewerId && viewerClubIds.length > 0) {
      filter.$or = [{ visibility: 'public' }, { _id: { $in: viewerClubIds } }];
    } else {
      filter.visibility = 'public';
    }

    if (q && q.trim()) {
      const safeRegex = new RegExp(q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.name = safeRegex;
    }

    const total = await BookClub.countDocuments(filter);
    const docs = await BookClub.find(filter)
      .populate({ path: 'ownerId', select: 'username' })
      .populate({ path: 'featuredBookId', select: 'title' })
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit);

    return {
      clubs: docs.map((doc) =>
        sanitizeBookClub(doc, { membership: membershipByClub.get(String(doc._id)) || null }),
      ),
      pagination: buildPaginationMeta({ page, limit, total }),
    };
  }

  async function getClubById(clubId, viewerId = null) {
    const { club, membership } = await assertClubViewable(clubId, viewerId);
    return {
      club: sanitizeBookClub(club, {
        membership: membership ? sanitizeClubMember(membership) : null,
      }),
    };
  }

  async function createClub(userId, payload) {
    if (payload.featuredBookId) {
      const exists = await Book.exists({ _id: payload.featuredBookId });
      if (!exists) {
        throw new AppError(404, 'BOOK_NOT_FOUND', 'Featured book was not found.');
      }
    }

    await Promise.all([
      BookClub.createCollection().catch(() => {}),
      ClubMember.createCollection().catch(() => {}),
    ]);

    const createdClub = await runInTransaction(async (mongoSession) => {
      const [club] = await BookClub.create(
        [
          {
            name: sanitizePlainText(payload.name),
            description: payload.description ? sanitizePlainText(payload.description) : null,
            visibility: payload.visibility,
            ownerId: userId,
            featuredBookId: payload.featuredBookId || null,
            readingSchedule: (payload.readingSchedule || []).map((item) => ({
              label: sanitizePlainText(item.label),
              startChapter: Number(item.startChapter ?? 0),
              endChapter: Number(item.endChapter ?? 0),
              startDate: item.startDate ? new Date(item.startDate) : null,
              targetDate: item.targetDate ? new Date(item.targetDate) : null,
            })),
            membersCount: 1,
            status: 'active',
          },
        ],
        { session: mongoSession },
      );

      await ClubMember.create(
        [
          {
            clubId: club._id,
            userId,
            role: 'owner',
            status: 'active',
            joinedAt: new Date(),
          },
        ],
        { session: mongoSession },
      );

      return club;
    });

    return getClubById(createdClub._id, userId);
  }

  async function updateClub(clubId, userId, updates) {
    const { club, membership } = await assertModeratorRole(clubId, userId);
    if (updates.status !== undefined && membership.role !== 'owner') {
      throw new AppError(403, 'FORBIDDEN', 'Only the club owner can archive or reactivate a club.');
    }
    if (updates.visibility !== undefined && membership.role !== 'owner') {
      throw new AppError(403, 'FORBIDDEN', 'Only the club owner can change club visibility.');
    }

    if (updates.name !== undefined) club.name = sanitizePlainText(updates.name);
    if (updates.description !== undefined) {
      club.description = updates.description ? sanitizePlainText(updates.description) : null;
    }
    if (updates.visibility !== undefined) club.visibility = updates.visibility;
    if (updates.featuredBookId !== undefined) {
      if (updates.featuredBookId) {
        const exists = await Book.exists({ _id: updates.featuredBookId });
        if (!exists) throw new AppError(404, 'BOOK_NOT_FOUND', 'Featured book was not found.');
      }
      club.featuredBookId = updates.featuredBookId || null;
    }
    if (updates.status !== undefined) club.status = updates.status;

    await club.save();
    return getClubById(club._id, userId);
  }

  async function deleteOrArchiveClub(clubId, userId) {
    const club = await assertClubExists(clubId);
    const ownerId = String(club.ownerId?._id ?? club.ownerId);
    if (ownerId !== String(userId)) {
      throw new AppError(403, 'FORBIDDEN', 'Only the club owner can archive this club.');
    }
    club.status = 'archived';
    await club.save();
    return { club: sanitizeBookClub(club) };
  }

  async function updateSchedule(clubId, userId, readingSchedule) {
    const { club } = await assertModeratorRole(clubId, userId);
    club.readingSchedule = readingSchedule.map((item) => ({
      label: sanitizePlainText(item.label),
      startChapter: Number(item.startChapter ?? 0),
      endChapter: Number(item.endChapter ?? 0),
      startDate: item.startDate ? new Date(item.startDate) : null,
      targetDate: item.targetDate ? new Date(item.targetDate) : null,
    }));
    await club.save();
    return getClubById(club._id, userId);
  }

  async function joinClub(clubId, userId) {
    const club = await assertClubExists(clubId);
    if (club.status === 'archived') {
      throw new AppError(409, 'CLUB_ARCHIVED', 'Archived clubs cannot accept new members.');
    }

    const ownerId = String(club.ownerId?._id ?? club.ownerId);
    if (await isBlockedBetween(userId, ownerId)) {
      throw new AppError(403, 'CONTENT_HIDDEN', 'Cannot join this club due to a user block.');
    }

    await Promise.all([
      BookClub.createCollection().catch(() => {}),
      ClubMember.createCollection().catch(() => {}),
    ]);

    return runInTransaction(async (mongoSession) => {
      const existing = await ClubMember.findOne({ clubId: club._id, userId }).session(mongoSession);
      if (existing && existing.status === 'active') {
        return {
          joined: true,
          pendingApproval: false,
          membership: sanitizeClubMember(existing),
        };
      }
      if (existing && existing.status === 'pending') {
        return {
          joined: false,
          pendingApproval: true,
          membership: sanitizeClubMember(existing),
        };
      }

      const isPublic = club.visibility === 'public';
      const now = new Date();
      let memberDoc;

      if (existing) {
        existing.role = 'member';
        existing.status = isPublic ? 'active' : 'pending';
        existing.joinedAt = isPublic ? now : null;
        await existing.save({ session: mongoSession });
        memberDoc = existing;
      } else {
        const [created] = await ClubMember.create(
          [
            {
              clubId: club._id,
              userId,
              role: 'member',
              status: isPublic ? 'active' : 'pending',
              joinedAt: isPublic ? now : null,
            },
          ],
          { session: mongoSession },
        );
        memberDoc = created;
      }

      if (isPublic) {
        await BookClub.findByIdAndUpdate(
          club._id,
          { $inc: { membersCount: 1 } },
          { session: mongoSession },
        );
      }

      return {
        joined: isPublic,
        pendingApproval: !isPublic,
        membership: sanitizeClubMember(memberDoc),
      };
    });
  }

  async function leaveClub(clubId, userId) {
    return runInTransaction(async (mongoSession) => {
      const member = await ClubMember.findOne({
        clubId,
        userId,
        status: { $in: ['active', 'pending'] },
      }).session(mongoSession);
      if (!member) {
        throw new AppError(404, 'NOT_A_MEMBER', 'You are not a member or pending applicant of this club.');
      }
      if (member.role === 'owner') {
        throw new AppError(
          409,
          'OWNER_CANNOT_LEAVE',
          'Club owner cannot leave directly. Archive the club instead.',
        );
      }

      const wasActive = member.status === 'active';
      member.status = 'left';
      await member.save({ session: mongoSession });

      if (wasActive) {
        await BookClub.findOneAndUpdate(
          { _id: clubId, membersCount: { $gt: 0 } },
          { $inc: { membersCount: -1 } },
          { session: mongoSession },
        );
      }

      return { left: true, membership: sanitizeClubMember(member) };
    });
  }

  async function listMembers(clubId, viewerId = null) {
    const { club, membership } = await assertClubViewable(clubId, viewerId);
    const blockedIds = viewerId ? await getBidirectionalBlockedIds(viewerId) : [];

    const canSeePending = Boolean(membership && ['owner', 'mod'].includes(membership.role));
    const statusFilter = canSeePending ? ['active', 'pending'] : ['active'];

    const docs = await ClubMember.find({
      clubId: club._id,
      status: { $in: statusFilter },
      ...(blockedIds.length ? { userId: { $nin: blockedIds } } : {}),
    })
      .populate({ path: 'userId', select: 'username' })
      .sort({ role: 1, joinedAt: 1, createdAt: 1 });

    return {
      members: docs.map(sanitizeClubMember),
    };
  }

  async function updateMember(clubId, actorId, targetUserId, { action, role }) {
    const { membership: actorMembership } = await assertModeratorRole(clubId, actorId);

    return runInTransaction(async (mongoSession) => {
      const target = await ClubMember.findOne({ clubId, userId: targetUserId }).session(mongoSession);
      if (!target) {
        throw new AppError(404, 'MEMBER_NOT_FOUND', 'Target club member record was not found.');
      }

      if (action === 'approve') {
        if (target.status !== 'pending') {
          throw new AppError(409, 'INVALID_STATE', 'Only pending join requests can be approved.');
        }
        target.status = 'active';
        target.joinedAt = new Date();
        await target.save({ session: mongoSession });
        await BookClub.findByIdAndUpdate(
          clubId,
          { $inc: { membersCount: 1 } },
          { session: mongoSession },
        );
        await target.populate({ path: 'userId', select: 'username' });
        return { member: sanitizeClubMember(target) };
      }

      if (action === 'reject') {
        if (target.status !== 'pending') {
          throw new AppError(409, 'INVALID_STATE', 'Only pending join requests can be rejected.');
        }
        target.status = 'rejected';
        await target.save({ session: mongoSession });
        await target.populate({ path: 'userId', select: 'username' });
        return { member: sanitizeClubMember(target) };
      }

      if (action === 'set_role') {
        if (actorMembership.role !== 'owner') {
          throw new AppError(403, 'FORBIDDEN', 'Only the club owner can change moderator roles.');
        }
        if (target.role === 'owner') {
          throw new AppError(409, 'CANNOT_DEMOTE_OWNER', 'Owner role cannot be changed here.');
        }
        if (target.status !== 'active') {
          throw new AppError(409, 'INVALID_STATE', 'Only active members can be assigned roles.');
        }
        if (!role || !['mod', 'member'].includes(role)) {
          throw new AppError(400, 'INVALID_ROLE', 'Specify role mod or member.');
        }
        target.role = role;
        await target.save({ session: mongoSession });
        await target.populate({ path: 'userId', select: 'username' });
        return { member: sanitizeClubMember(target) };
      }

      if (action === 'remove') {
        if (target.role === 'owner') {
          throw new AppError(403, 'FORBIDDEN', 'Club owner cannot be removed.');
        }
        if (actorMembership.role === 'mod' && target.role === 'mod') {
          throw new AppError(403, 'FORBIDDEN', 'Moderators cannot remove other moderators.');
        }
        const wasActive = target.status === 'active';
        target.status = 'removed';
        await target.save({ session: mongoSession });
        if (wasActive) {
          await BookClub.findOneAndUpdate(
            { _id: clubId, membersCount: { $gt: 0 } },
            { $inc: { membersCount: -1 } },
            { session: mongoSession },
          );
        }
        await target.populate({ path: 'userId', select: 'username' });
        return { member: sanitizeClubMember(target) };
      }

      throw new AppError(400, 'UNSUPPORTED_ACTION', 'Unsupported member action.');
    });
  }

  async function listMyInvitations(userId) {
    const blockedIds = await getBidirectionalBlockedIds(userId);
    const docs = await ClubInvitation.find({
      inviteeId: userId,
      status: 'pending',
      expiresAt: { $gt: new Date() },
      ...(blockedIds.length ? { inviterId: { $nin: blockedIds } } : {}),
    })
      .populate({ path: 'clubId', select: 'name visibility' })
      .populate({ path: 'inviterId', select: 'username' })
      .sort({ createdAt: -1 });

    return { invitations: docs.map(sanitizeClubInvitation) };
  }

  async function inviteToClub(clubId, actorId, { inviteeId, expiresInDays = 7 }) {
    const { club } = await assertModeratorRole(clubId, actorId);
    if (String(actorId) === String(inviteeId)) {
      throw new AppError(400, 'INVALID_INVITE', 'You cannot invite yourself.');
    }
    if (await isBlockedBetween(actorId, inviteeId)) {
      throw new AppError(403, 'CONTENT_HIDDEN', 'Cannot invite this user due to a block.');
    }

    const existingMember = await ClubMember.findOne({ clubId: club._id, userId: inviteeId, status: 'active' });
    if (existingMember) {
      throw new AppError(409, 'ALREADY_MEMBER', 'This user is already an active member.');
    }

    const expiresAt = new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000);
    let inviteDoc;
    try {
      inviteDoc = await ClubInvitation.create({
        clubId: club._id,
        inviterId: actorId,
        inviteeId,
        status: 'pending',
        expiresAt,
      });
    } catch (err) {
      if (err?.code === 11000) {
        inviteDoc = await ClubInvitation.findOne({
          clubId: club._id,
          inviteeId,
          status: 'pending',
        });
      } else {
        throw err;
      }
    }

    await inviteDoc.populate([
      { path: 'clubId', select: 'name visibility' },
      { path: 'inviterId', select: 'username' },
      { path: 'inviteeId', select: 'username' },
    ]);
    return { invitation: sanitizeClubInvitation(inviteDoc) };
  }

  async function respondToInvitation(inviteId, userId, decision) {
    return runInTransaction(async (mongoSession) => {
      const invite = await ClubInvitation.findById(inviteId).session(mongoSession);
      if (!invite || String(invite.inviteeId) !== String(userId)) {
        throw new AppError(404, 'NOT_FOUND', 'Invitation was not found.');
      }
      if (invite.status !== 'pending') {
        throw new AppError(409, 'INVALID_STATE', 'This invitation has already been handled.');
      }
      if (new Date(invite.expiresAt).getTime() <= Date.now()) {
        invite.status = 'revoked';
        await invite.save({ session: mongoSession });
        throw new AppError(409, 'INVITE_EXPIRED', 'This club invitation has expired.');
      }

      if (decision === 'decline') {
        invite.status = 'declined';
        await invite.save({ session: mongoSession });
        return { accepted: false, invitation: sanitizeClubInvitation(invite) };
      }

      invite.status = 'accepted';
      await invite.save({ session: mongoSession });

      let member = await ClubMember.findOne({ clubId: invite.clubId, userId }).session(mongoSession);
      const wasActive = Boolean(member && member.status === 'active');

      if (member) {
        member.status = 'active';
        if (!wasActive) {
          member.joinedAt = new Date();
          member.role = 'member';
        }
        await member.save({ session: mongoSession });
      } else {
        const [created] = await ClubMember.create(
          [
            {
              clubId: invite.clubId,
              userId,
              role: 'member',
              status: 'active',
              joinedAt: new Date(),
            },
          ],
          { session: mongoSession },
        );
        member = created;
      }

      if (!wasActive) {
        await BookClub.findByIdAndUpdate(
          invite.clubId,
          { $inc: { membersCount: 1 } },
          { session: mongoSession },
        );
      }

      return {
        accepted: true,
        invitation: sanitizeClubInvitation(invite),
        membership: sanitizeClubMember(member),
      };
    });
  }

  async function listDiscussions(
    clubId,
    viewerId = null,
    { maxChapter = 0, includeSpoilers = 'false', page = 1, limit = 20 } = {},
  ) {
    const { club, membership } = await assertClubViewable(clubId, viewerId);
    const blockedIds = viewerId ? await getBidirectionalBlockedIds(viewerId) : [];
    const isMod = Boolean(membership && ['owner', 'mod'].includes(membership.role));

    const filter = {
      clubId: club._id,
      ...(isMod ? {} : { moderationStatus: 'active' }),
      ...(blockedIds.length ? { authorId: { $nin: blockedIds } } : {}),
    };

    const total = await ClubDiscussion.countDocuments(filter);
    const docs = await ClubDiscussion.find(filter)
      .populate({ path: 'authorId', select: 'username' })
      .sort({ isPinned: -1, createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit);

    const discIds = docs.map((d) => d._id);
    const replies = discIds.length
      ? await ClubDiscussionReply.find({
          discussionId: { $in: discIds },
          ...(isMod ? {} : { moderationStatus: 'active' }),
          ...(blockedIds.length ? { authorId: { $nin: blockedIds } } : {}),
        })
          .populate({ path: 'authorId', select: 'username' })
          .sort({ createdAt: 1 })
      : [];

    const repliesMap = new Map();
    for (const r of replies) {
      const k = String(r.discussionId);
      if (!repliesMap.has(k)) repliesMap.set(k, []);
      repliesMap.get(k).push(r);
    }

    const revealSpoilers = includeSpoilers === 'true';

    return {
      discussions: docs.map((d) =>
        sanitizeClubDiscussion(d, {
          viewerId,
          viewerMaxChapter: maxChapter,
          includeSpoilers: revealSpoilers,
          replies: repliesMap.get(String(d._id)) || [],
        }),
      ),
      pagination: buildPaginationMeta({ page, limit, total }),
    };
  }

  async function createDiscussion(clubId, userId, payload) {
    await assertClubExists(clubId);
    const membership = await getActiveMembership(clubId, userId);
    if (!membership) {
      throw new AppError(403, 'CLUB_MEMBERS_ONLY', 'Join this book club to post discussions.');
    }

    const created = await ClubDiscussion.create({
      clubId,
      authorId: userId,
      bookId: payload.bookId || null,
      title: sanitizePlainText(payload.title),
      body: sanitizePlainText(payload.body),
      chapterNumber: Number(payload.chapterNumber ?? 0),
    });

    await created.populate({ path: 'authorId', select: 'username' });
    return {
      discussion: sanitizeClubDiscussion(created, {
        viewerId: userId,
        viewerMaxChapter: Number(payload.chapterNumber ?? 0),
        replies: [],
      }),
    };
  }

  async function addDiscussionReply(clubId, discussionId, userId, payload) {
    const membership = await getActiveMembership(clubId, userId);
    if (!membership) {
      throw new AppError(403, 'CLUB_MEMBERS_ONLY', 'Join this book club to reply to discussions.');
    }

    const discussion = await ClubDiscussion.findOne({ _id: discussionId, clubId });
    if (!discussion || discussion.moderationStatus === 'hidden') {
      throw new AppError(404, 'NOT_FOUND', 'Discussion thread was not found.');
    }

    if (await isBlockedBetween(userId, discussion.authorId)) {
      throw new AppError(403, 'CONTENT_HIDDEN', 'Cannot reply due to a user block.');
    }

    const reply = await ClubDiscussionReply.create({
      discussionId: discussion._id,
      clubId,
      authorId: userId,
      body: sanitizePlainText(payload.body),
      chapterNumber: Number(payload.chapterNumber ?? discussion.chapterNumber ?? 0),
    });

    await ClubDiscussion.findByIdAndUpdate(discussion._id, { $inc: { repliesCount: 1 } });
    await reply.populate({ path: 'authorId', select: 'username' });

    return {
      reply: sanitizeClubReply(reply, {
        viewerId: userId,
        viewerMaxChapter: Number(reply.chapterNumber ?? 0),
      }),
    };
  }

  async function moderateDiscussion(clubId, discussionId, actorId, action) {
    await assertModeratorRole(clubId, actorId);
    const discussion = await ClubDiscussion.findOne({ _id: discussionId, clubId }).populate({
      path: 'authorId',
      select: 'username',
    });
    if (!discussion) {
      throw new AppError(404, 'NOT_FOUND', 'Discussion thread was not found.');
    }

    if (action === 'pin') discussion.isPinned = true;
    if (action === 'unpin') discussion.isPinned = false;
    if (action === 'hide') discussion.moderationStatus = 'hidden';
    if (action === 'restore') discussion.moderationStatus = 'active';
    await discussion.save();

    return {
      discussion: sanitizeClubDiscussion(discussion, {
        viewerId: actorId,
        includeSpoilers: true,
        replies: [],
      }),
    };
  }

  async function listMeetings(clubId, viewerId = null) {
    const { club } = await assertClubViewable(clubId, viewerId);
    const docs = await ClubMeeting.find({ clubId: club._id }).sort({ scheduledAt: 1 });
    return { meetings: docs.map(sanitizeClubMeeting) };
  }

  async function createMeeting(clubId, actorId, payload) {
    const { club } = await assertModeratorRole(clubId, actorId);

    if (payload.linkedRoomId) {
      const room = await ReadingRoom.findById(payload.linkedRoomId);
      if (!room) throw new AppError(404, 'ROOM_NOT_FOUND', 'Linked reading room was not found.');
    }

    const created = await ClubMeeting.create({
      clubId: club._id,
      createdBy: actorId,
      title: sanitizePlainText(payload.title),
      agenda: payload.agenda ? sanitizePlainText(payload.agenda) : null,
      scheduledAt: new Date(payload.scheduledAt),
      durationMinutes: Number(payload.durationMinutes ?? 60),
      timezone: payload.timezone || 'UTC',
      meetingFormat: payload.meetingFormat,
      meetingUrl: payload.meetingUrl || null,
      linkedRoomId: payload.linkedRoomId || null,
      status: 'scheduled',
    });

    return { meeting: sanitizeClubMeeting(created) };
  }

  async function updateMeeting(clubId, meetingId, actorId, updates) {
    await assertModeratorRole(clubId, actorId);
    const meeting = await ClubMeeting.findOne({ _id: meetingId, clubId });
    if (!meeting) {
      throw new AppError(404, 'NOT_FOUND', 'Club meeting was not found.');
    }

    if (updates.title !== undefined) meeting.title = sanitizePlainText(updates.title);
    if (updates.agenda !== undefined) {
      meeting.agenda = updates.agenda ? sanitizePlainText(updates.agenda) : null;
    }
    if (updates.scheduledAt !== undefined) meeting.scheduledAt = new Date(updates.scheduledAt);
    if (updates.durationMinutes !== undefined) meeting.durationMinutes = Number(updates.durationMinutes);
    if (updates.timezone !== undefined) meeting.timezone = updates.timezone;
    if (updates.meetingFormat !== undefined) meeting.meetingFormat = updates.meetingFormat;
    if (updates.meetingUrl !== undefined) meeting.meetingUrl = updates.meetingUrl || null;
    if (updates.status !== undefined) meeting.status = updates.status;

    await meeting.save();
    return { meeting: sanitizeClubMeeting(meeting) };
  }

  async function cancelMeeting(clubId, meetingId, actorId) {
    await assertModeratorRole(clubId, actorId);
    const meeting = await ClubMeeting.findOne({ _id: meetingId, clubId });
    if (!meeting) {
      throw new AppError(404, 'NOT_FOUND', 'Club meeting was not found.');
    }
    meeting.status = 'cancelled';
    await meeting.save();
    return { meeting: sanitizeClubMeeting(meeting) };
  }

  return {
    listClubs,
    getClubById,
    createClub,
    updateClub,
    deleteOrArchiveClub,
    updateSchedule,
    joinClub,
    leaveClub,
    listMembers,
    updateMember,
    listMyInvitations,
    inviteToClub,
    respondToInvitation,
    listDiscussions,
    createDiscussion,
    addDiscussionReply,
    moderateDiscussion,
    listMeetings,
    createMeeting,
    updateMeeting,
    cancelMeeting,
  };
}
