import { AppError } from '../../shared/utils/errors.js';
import { sanitizePlainText } from '../journal/journalSanitizer.js';
import { getBidirectionalBlockedIds, isBlockedBetween } from '../social/socialPrivacy.helper.js';
import { User } from '../users/user.model.js';
import { BookClub } from './bookClub.model.js';
import { ClubMember } from './clubMember.model.js';
import {
  DirectMessage,
  DirectMessageReport,
  DM_AUTO_HIDE_REPORT_THRESHOLD,
  makeConversationKey,
  sanitizeDirectMessage,
} from './directMessage.model.js';
import { ReadingRoom, sanitizeReadingRoom } from './readingRoom.model.js';

export function createRoomsAndMessagesService({ getRoomActiveCount = () => 0 } = {}) {
  async function assertUserCanAccessRoom(roomId, userId) {
    const room = await ReadingRoom.findById(roomId).populate({ path: 'hostId', select: 'username' });
    if (!room) {
      throw new AppError(404, 'NOT_FOUND', 'Reading room was not found.');
    }
    if (room.status === 'closed') {
      throw new AppError(409, 'ROOM_CLOSED', 'This reading room has been closed.');
    }

    const hostId = String(room.hostId?._id ?? room.hostId);
    if (await isBlockedBetween(userId, hostId)) {
      throw new AppError(403, 'CONTENT_HIDDEN', 'Room is unavailable due to a user block.');
    }

    if (room.scope === 'club') {
      const isClubMember = await ClubMember.exists({
        clubId: room.clubId,
        userId,
        status: 'active',
      });
      if (!isClubMember) {
        throw new AppError(403, 'ROOM_MEMBERS_ONLY', 'Active club membership is required for this room.');
      }
    } else if (room.scope === 'invite_only') {
      const allowed =
        hostId === String(userId) ||
        (room.allowedUserIds || []).some((id) => String(id) === String(userId));
      if (!allowed) {
        throw new AppError(403, 'ROOM_INVITE_ONLY', 'Invitation is required to enter this private reading room.');
      }
    }

    return room;
  }

  async function listRooms(userId) {
    const blockedIds = await getBidirectionalBlockedIds(userId);
    const activeClubs = await ClubMember.find({ userId, status: 'active' }).select('clubId');
    const clubIds = activeClubs.map((m) => m.clubId);

    const docs = await ReadingRoom.find({
      status: 'open',
      ...(blockedIds.length ? { hostId: { $nin: blockedIds } } : {}),
      $or: [
        { scope: 'public' },
        { hostId: userId },
        ...(clubIds.length ? [{ scope: 'club', clubId: { $in: clubIds } }] : []),
        { scope: 'invite_only', allowedUserIds: userId },
      ],
    })
      .populate({ path: 'hostId', select: 'username' })
      .sort({ createdAt: -1 });

    return {
      rooms: docs.map((doc) =>
        sanitizeReadingRoom(doc, { activeCount: getRoomActiveCount(String(doc._id)) }),
      ),
    };
  }

  async function createRoom(userId, payload) {
    if (payload.scope === 'club') {
      if (!payload.clubId) {
        throw new AppError(400, 'CLUB_REQUIRED', 'Specify clubId for a club reading room.');
      }
      const club = await BookClub.findById(payload.clubId);
      if (!club) throw new AppError(404, 'CLUB_NOT_FOUND', 'Book club was not found.');
      const membership = await ClubMember.findOne({
        clubId: club._id,
        userId,
        status: 'active',
      });
      if (!membership) {
        throw new AppError(403, 'CLUB_MEMBERS_ONLY', 'Active club membership is required to host a club room.');
      }
    }

    const created = await ReadingRoom.create({
      name: sanitizePlainText(payload.name),
      description: payload.description ? sanitizePlainText(payload.description) : null,
      scope: payload.scope,
      clubId: payload.scope === 'club' ? payload.clubId : null,
      hostId: userId,
      ambientPreset: payload.ambientPreset || 'rain_soft',
      maxCapacity: Number(payload.maxCapacity ?? 40),
      allowedUserIds: Array.from(new Set([String(userId), ...(payload.allowedUserIds || [])])),
      status: 'open',
    });

    await created.populate({ path: 'hostId', select: 'username' });
    return {
      room: sanitizeReadingRoom(created, { activeCount: getRoomActiveCount(String(created._id)) }),
    };
  }

  async function closeRoom(roomId, userId) {
    const room = await ReadingRoom.findById(roomId).populate({ path: 'hostId', select: 'username' });
    if (!room) {
      throw new AppError(404, 'NOT_FOUND', 'Reading room was not found.');
    }
    const hostId = String(room.hostId?._id ?? room.hostId);
    if (hostId !== String(userId)) {
      throw new AppError(403, 'FORBIDDEN', 'Only the room host can close this room.');
    }
    room.status = 'closed';
    await room.save();
    return {
      room: sanitizeReadingRoom(room, { activeCount: 0 }),
    };
  }

  async function listMessageThreads(userId) {
    const blockedSet = new Set(await getBidirectionalBlockedIds(userId));
    const messages = await DirectMessage.find({
      moderationStatus: 'active',
      $or: [{ senderId: userId }, { recipientId: userId }],
    })
      .populate({ path: 'senderId', select: 'username' })
      .populate({ path: 'recipientId', select: 'username' })
      .sort({ createdAt: -1 })
      .limit(200);

    const threadsMap = new Map();
    for (const msg of messages) {
      const sId = String(msg.senderId?._id ?? msg.senderId);
      const rId = String(msg.recipientId?._id ?? msg.recipientId);
      const peerId = sId === String(userId) ? rId : sId;
      if (blockedSet.has(peerId)) continue;
      if (threadsMap.has(peerId)) continue;

      const peerObj = sId === String(userId) ? msg.recipientId : msg.senderId;
      threadsMap.set(peerId, {
        peerId,
        peerUsername: peerObj?.username || 'Reader',
        lastMessage: sanitizeDirectMessage(msg),
      });
    }

    return {
      threads: Array.from(threadsMap.values()),
    };
  }

  async function getConversation(userId, peerUserId) {
    if (String(userId) === String(peerUserId)) {
      throw new AppError(400, 'INVALID_PEER', 'Cannot open a message thread with yourself.');
    }
    if (await isBlockedBetween(userId, peerUserId)) {
      throw new AppError(403, 'CONTENT_HIDDEN', 'Messages with this user are blocked.');
    }

    const peer = await User.findById(peerUserId).select('username');
    if (!peer) {
      throw new AppError(404, 'USER_NOT_FOUND', 'Recipient user was not found.');
    }

    const conversationKey = makeConversationKey(userId, peerUserId);
    const docs = await DirectMessage.find({
      conversationKey,
      moderationStatus: 'active',
    })
      .populate({ path: 'senderId', select: 'username' })
      .populate({ path: 'recipientId', select: 'username' })
      .sort({ createdAt: 1 })
      .limit(100);

    return {
      peer: { id: String(peer._id), username: peer.username },
      messages: docs.map(sanitizeDirectMessage),
    };
  }

  async function sendMessage(senderId, { recipientId, body }) {
    if (String(senderId) === String(recipientId)) {
      throw new AppError(400, 'SELF_MESSAGE_NOT_ALLOWED', 'You cannot send a private message to yourself.');
    }

    const recipient = await User.findById(recipientId).select('username');
    if (!recipient) {
      throw new AppError(404, 'USER_NOT_FOUND', 'Recipient user was not found.');
    }

    if (await isBlockedBetween(senderId, recipientId)) {
      throw new AppError(403, 'CONTENT_HIDDEN', 'Cannot send messages due to a user block.');
    }

    const created = await DirectMessage.create({
      conversationKey: makeConversationKey(senderId, recipientId),
      senderId,
      recipientId,
      body: sanitizePlainText(body),
    });

    await created.populate([
      { path: 'senderId', select: 'username' },
      { path: 'recipientId', select: 'username' },
    ]);

    return { message: sanitizeDirectMessage(created) };
  }

  async function reportMessage(reporterId, messageId, { reason, details }) {
    const msg = await DirectMessage.findById(messageId);
    if (!msg) {
      throw new AppError(404, 'NOT_FOUND', 'Message was not found.');
    }

    const isParticipant =
      String(msg.senderId) === String(reporterId) ||
      String(msg.recipientId) === String(reporterId);
    if (!isParticipant) {
      throw new AppError(403, 'FORBIDDEN', 'You can only report messages in your own conversations.');
    }
    if (String(msg.senderId) === String(reporterId)) {
      throw new AppError(400, 'SELF_REPORT_NOT_ALLOWED', 'You cannot report your own message.');
    }

    try {
      await DirectMessageReport.create({
        messageId: msg._id,
        reporterId,
        reason,
        details: details ? sanitizePlainText(details) : null,
      });
    } catch (err) {
      if (err?.code === 11000) {
        throw new AppError(409, 'DUPLICATE_REPORT', 'You have already reported this message.');
      }
      throw err;
    }

    const reportsCount = await DirectMessageReport.countDocuments({ messageId: msg._id });
    msg.reportsCount = reportsCount;
    if (reportsCount >= DM_AUTO_HIDE_REPORT_THRESHOLD) {
      msg.moderationStatus = 'hidden';
    }
    await msg.save();

    return {
      reported: true,
      reportsCount,
      moderationStatus: msg.moderationStatus,
    };
  }

  return {
    assertUserCanAccessRoom,
    listRooms,
    createRoom,
    closeRoom,
    listMessageThreads,
    getConversation,
    sendMessage,
    reportMessage,
  };
}
