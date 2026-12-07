import mongoose from 'mongoose';
import { AppError } from '../../shared/utils/errors.js';
import { UserBlock } from '../reviews/userBlock.model.js';
import { Follow } from './follow.model.js';
import { UserMute } from './userMute.model.js';

export function encodeDateIdCursor(doc, extra = {}) {
  if (!doc) return null;
  return Buffer.from(
    JSON.stringify({
      id: String(doc._id ?? doc.id),
      createdAt: doc.createdAt ? new Date(doc.createdAt).toISOString() : null,
      ...extra,
    }),
    'utf8',
  ).toString('base64url');
}

export function decodeDateIdCursor(rawCursor, expectedScope = null) {
  if (!rawCursor) return null;
  try {
    const parsed = JSON.parse(Buffer.from(rawCursor, 'base64url').toString('utf8'));
    if (
      !parsed ||
      !mongoose.Types.ObjectId.isValid(parsed.id) ||
      !parsed.createdAt ||
      (expectedScope && parsed.scope !== expectedScope)
    ) {
      throw new Error('Malformed cursor');
    }
    const cursorDate = new Date(parsed.createdAt);
    if (Number.isNaN(cursorDate.getTime())) {
      throw new Error('Malformed date');
    }
    return {
      id: new mongoose.Types.ObjectId(parsed.id),
      createdAt: cursorDate,
    };
  } catch {
    throw new AppError(400, 'INVALID_CURSOR', 'Invalid pagination cursor.');
  }
}

export async function getBidirectionalBlockedIds(viewerId) {
  if (!viewerId) return [];
  const blocks = await UserBlock.find({
    $or: [{ blockerId: viewerId }, { blockedId: viewerId }],
  }).select('blockerId blockedId');

  const ids = new Set();
  for (const b of blocks) {
    if (String(b.blockerId) === String(viewerId)) {
      ids.add(String(b.blockedId));
    } else {
      ids.add(String(b.blockerId));
    }
  }
  return Array.from(ids);
}

export async function isBlockedBetween(userAId, userBId) {
  if (!userAId || !userBId) return false;
  if (String(userAId) === String(userBId)) return false;
  const hit = await UserBlock.exists({
    $or: [
      { blockerId: userAId, blockedId: userBId },
      { blockerId: userBId, blockedId: userAId },
    ],
  });
  return Boolean(hit);
}

export async function getMutedUserIds(viewerId) {
  if (!viewerId) return [];
  const mutes = await UserMute.find({ muterId: viewerId }).select('mutedId');
  return mutes.map((m) => String(m.mutedId));
}

export async function isAcceptedFollower(viewerId, targetUserId) {
  if (!viewerId || !targetUserId) return false;
  if (String(viewerId) === String(targetUserId)) return false;
  const hit = await Follow.exists({
    followerId: viewerId,
    followeeId: targetUserId,
  });
  return Boolean(hit);
}

export async function assertProfileViewable({ viewerId, targetUser, allowSelf = true }) {
  const targetId = String(targetUser._id ?? targetUser.id);
  const isSelf = Boolean(viewerId && String(viewerId) === targetId);
  if (isSelf && allowSelf) {
    return { isSelf: true, isFollower: false };
  }

  if (viewerId && (await isBlockedBetween(viewerId, targetId))) {
    throw new AppError(
      403,
      'CONTENT_HIDDEN',
      'This reader profile is unavailable due to block settings.',
    );
  }

  const visibility = targetUser.preferences?.privacy?.profileVisibility || 'private';
  if (visibility === 'private') {
    throw new AppError(403, 'PROFILE_PRIVATE', 'This reader profile is private.');
  }

  if (visibility === 'followers') {
    const following = viewerId ? await isAcceptedFollower(viewerId, targetId) : false;
    if (!following) {
      throw new AppError(
        403,
        'PROFILE_PRIVATE',
        'Only approved followers can view this reader profile.',
      );
    }
    return { isSelf: false, isFollower: true };
  }

  const following = viewerId ? await isAcceptedFollower(viewerId, targetId) : false;
  return { isSelf: false, isFollower: following };
}
