import { runInTransaction } from '../../config/db.js';
import { AppError } from '../../shared/utils/errors.js';
import { User } from '../users/user.model.js';
import { Follow } from './follow.model.js';
import { FollowRequest, sanitizeFollowRequest } from './followRequest.model.js';
import {
  assertProfileViewable,
  decodeDateIdCursor,
  encodeDateIdCursor,
  getBidirectionalBlockedIds,
  isBlockedBetween,
} from './socialPrivacy.helper.js';
import { UserMute } from './userMute.model.js';

function sanitizeReaderSummary(userDoc, { relationship = null } = {}) {
  const src = typeof userDoc.toObject === 'function' ? userDoc.toObject() : userDoc;
  return {
    id: String(src._id ?? src.id),
    username: src.username,
    profileVisibility: src.preferences?.privacy?.profileVisibility || 'private',
    ...(relationship ? { relationship } : {}),
  };
}

export function createSocialGraphService() {
  async function discoverReaders(viewerId, { q = '', limit = 15 } = {}) {
    const blockedIds = await getBidirectionalBlockedIds(viewerId);
    const excludeIds = Array.from(new Set([String(viewerId), ...blockedIds]));

    const mongoFilter = {
      _id: { $nin: excludeIds },
    };

    const trimmed = String(q || '').trim();
    if (trimmed) {
      const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      mongoFilter.username = { $regex: escaped, $options: 'i' };
    }

    const users = await User.find(mongoFilter)
      .select('username preferences.privacy.profileVisibility createdAt')
      .sort({ createdAt: -1 })
      .limit(limit);

    const targetIds = users.map((u) => u._id);
    const [follows, pendingReqs, mutes] = await Promise.all([
      targetIds.length
        ? Follow.find({ followerId: viewerId, followeeId: { $in: targetIds } }).select('followeeId')
        : [],
      targetIds.length
        ? FollowRequest.find({
            requesterId: viewerId,
            targetId: { $in: targetIds },
            status: 'pending',
          }).select('targetId')
        : [],
      targetIds.length
        ? UserMute.find({ muterId: viewerId, mutedId: { $in: targetIds } }).select('mutedId')
        : [],
    ]);

    const followingSet = new Set(follows.map((f) => String(f.followeeId)));
    const requestedSet = new Set(pendingReqs.map((r) => String(r.targetId)));
    const mutedSet = new Set(mutes.map((m) => String(m.mutedId)));

    return {
      readers: users.map((u) => {
        const uid = String(u._id);
        return sanitizeReaderSummary(u, {
          relationship: {
            isFollowing: followingSet.has(uid),
            isRequested: requestedSet.has(uid),
            isMuted: mutedSet.has(uid),
          },
        });
      }),
    };
  }

  async function followUser(followerId, targetUserId) {
    if (String(followerId) === String(targetUserId)) {
      throw new AppError(400, 'INVALID_ACTION', 'You cannot follow yourself.');
    }

    const targetUser = await User.findById(targetUserId).select(
      'username preferences.privacy.profileVisibility',
    );
    if (!targetUser) {
      throw new AppError(404, 'NOT_FOUND', 'Reader was not found.');
    }

    if (await isBlockedBetween(followerId, targetUserId)) {
      throw new AppError(
        403,
        'CONTENT_HIDDEN',
        'Cannot follow this reader due to block settings.',
      );
    }

    const existingFollow = await Follow.findOne({
      followerId,
      followeeId: targetUser._id,
    });
    if (existingFollow) {
      return {
        status: 'following',
        follow: {
          id: String(existingFollow._id),
          followerId: String(followerId),
          followeeId: String(targetUser._id),
        },
        followRequest: null,
      };
    }

    const visibility = targetUser.preferences?.privacy?.profileVisibility || 'private';
    if (visibility === 'public') {
      try {
        const created = await Follow.create({
          followerId,
          followeeId: targetUser._id,
        });
        await FollowRequest.deleteMany({
          requesterId: followerId,
          targetId: targetUser._id,
          status: 'pending',
        });
        return {
          status: 'following',
          follow: {
            id: String(created._id),
            followerId: String(followerId),
            followeeId: String(targetUser._id),
          },
          followRequest: null,
        };
      } catch (err) {
        if (err?.code === 11000) {
          const raceExisting = await Follow.findOne({
            followerId,
            followeeId: targetUser._id,
          });
          return {
            status: 'following',
            follow: raceExisting ? { id: String(raceExisting._id) } : null,
            followRequest: null,
          };
        }
        throw err;
      }
    }

    const existingReq = await FollowRequest.findOne({
      requesterId: followerId,
      targetId: targetUser._id,
      status: 'pending',
    }).populate([
      { path: 'requesterId', select: 'username preferences.privacy.profileVisibility' },
      { path: 'targetId', select: 'username preferences.privacy.profileVisibility' },
    ]);

    if (existingReq) {
      return {
        status: 'requested',
        follow: null,
        followRequest: sanitizeFollowRequest(existingReq),
      };
    }

    try {
      const reqDoc = await FollowRequest.create({
        requesterId: followerId,
        targetId: targetUser._id,
        status: 'pending',
      });
      await reqDoc.populate([
        { path: 'requesterId', select: 'username preferences.privacy.profileVisibility' },
        { path: 'targetId', select: 'username preferences.privacy.profileVisibility' },
      ]);
      return {
        status: 'requested',
        follow: null,
        followRequest: sanitizeFollowRequest(reqDoc),
      };
    } catch (err) {
      if (err?.code === 11000) {
        const raceReq = await FollowRequest.findOne({
          requesterId: followerId,
          targetId: targetUser._id,
          status: 'pending',
        });
        return {
          status: 'requested',
          follow: null,
          followRequest: raceReq ? sanitizeFollowRequest(raceReq) : null,
        };
      }
      throw err;
    }
  }

  async function unfollowUser(followerId, targetUserId) {
    const [followDel, reqDel] = await Promise.all([
      Follow.deleteOne({ followerId, followeeId: targetUserId }),
      FollowRequest.deleteMany({
        requesterId: followerId,
        targetId: targetUserId,
        status: 'pending',
      }),
    ]);

    return {
      status: 'none',
      unfollowed: followDel.deletedCount > 0,
      cancelledRequest: reqDel.deletedCount > 0,
    };
  }

  async function listFollowRequests(userId) {
    const blockedIds = await getBidirectionalBlockedIds(userId);
    const [incoming, outgoing] = await Promise.all([
      FollowRequest.find({
        targetId: userId,
        status: 'pending',
        requesterId: { $nin: blockedIds },
      })
        .populate({ path: 'requesterId', select: 'username preferences.privacy.profileVisibility' })
        .sort({ createdAt: -1 }),
      FollowRequest.find({
        requesterId: userId,
        status: 'pending',
        targetId: { $nin: blockedIds },
      })
        .populate({ path: 'targetId', select: 'username preferences.privacy.profileVisibility' })
        .sort({ createdAt: -1 }),
    ]);

    return {
      incoming: incoming.map((r) => sanitizeFollowRequest(r)),
      outgoing: outgoing.map((r) => sanitizeFollowRequest(r)),
    };
  }

  async function respondToFollowRequest(targetUserId, requestId, action) {
    const reqDoc = await FollowRequest.findById(requestId);
    if (!reqDoc) {
      throw new AppError(404, 'NOT_FOUND', 'Follow request was not found.');
    }
    if (String(reqDoc.targetId) !== String(targetUserId)) {
      throw new AppError(403, 'FORBIDDEN', 'Only the recipient can respond to this request.');
    }
    if (reqDoc.status !== 'pending') {
      throw new AppError(409, 'REQUEST_ALREADY_HANDLED', 'This follow request was already handled.');
    }

    if (await isBlockedBetween(reqDoc.requesterId, reqDoc.targetId)) {
      throw new AppError(
        403,
        'CONTENT_HIDDEN',
        'Cannot accept request due to block settings.',
      );
    }

    if (action === 'reject') {
      reqDoc.status = 'rejected';
      reqDoc.respondedAt = new Date();
      await reqDoc.save();
      return {
        status: 'rejected',
        followRequest: sanitizeFollowRequest(reqDoc),
        follow: null,
      };
    }

    await Promise.all([
      Follow.createCollection().catch(() => {}),
      FollowRequest.createCollection().catch(() => {}),
    ]);

    return runInTransaction(async (mongoSession) => {
      const updatedReq = await FollowRequest.findOneAndUpdate(
        { _id: reqDoc._id, targetId: targetUserId, status: 'pending' },
        { $set: { status: 'accepted', respondedAt: new Date() } },
        { returnDocument: 'after', session: mongoSession },
      );
      if (!updatedReq) {
        throw new AppError(409, 'REQUEST_ALREADY_HANDLED', 'This follow request was already handled.');
      }

      let follow = await Follow.findOne({
        followerId: updatedReq.requesterId,
        followeeId: updatedReq.targetId,
      }).session(mongoSession);

      if (!follow) {
        const [created] = await Follow.create(
          [
            {
              followerId: updatedReq.requesterId,
              followeeId: updatedReq.targetId,
            },
          ],
          { session: mongoSession },
        );
        follow = created;
      }

      return {
        status: 'following',
        followRequest: sanitizeFollowRequest(updatedReq),
        follow: {
          id: String(follow._id),
          followerId: String(follow.followerId),
          followeeId: String(follow.followeeId),
        },
      };
    });
  }

  async function listFollowConnections(targetUserId, viewerId, mode, query = {}) {
    const targetUser = await User.findById(targetUserId).select('username preferences.privacy');
    if (!targetUser) {
      throw new AppError(404, 'NOT_FOUND', 'Reader was not found.');
    }

    await assertProfileViewable({ viewerId, targetUser, allowSelf: true });

    const limit = query.limit || 20;
    const cursorData = decodeDateIdCursor(query.cursor, mode);
    const blockedIds = await getBidirectionalBlockedIds(viewerId);

    const baseFilter =
      mode === 'followers'
        ? { followeeId: targetUser._id, followerId: { $nin: blockedIds } }
        : { followerId: targetUser._id, followeeId: { $nin: blockedIds } };

    const mongoFilter = cursorData
      ? {
          $and: [
            baseFilter,
            {
              $or: [
                { createdAt: { $lt: cursorData.createdAt } },
                { createdAt: cursorData.createdAt, _id: { $lt: cursorData.id } },
              ],
            },
          ],
        }
      : baseFilter;

    const populatePath = mode === 'followers' ? 'followerId' : 'followeeId';
    const docs = await Follow.find(mongoFilter)
      .populate({ path: populatePath, select: 'username preferences.privacy.profileVisibility' })
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit + 1);

    const hasMore = docs.length > limit;
    const pageDocs = hasMore ? docs.slice(0, limit) : docs;
    const nextCursor = hasMore
      ? encodeDateIdCursor(pageDocs[pageDocs.length - 1], { scope: mode })
      : null;

    const users = pageDocs
      .map((d) => d[populatePath])
      .filter(Boolean)
      .map((u) => sanitizeReaderSummary(u));

    return {
      profile: sanitizeReaderSummary(targetUser),
      users,
      pagination: { limit, nextCursor, hasMore },
    };
  }

  async function listMutes(muterId) {
    const mutes = await UserMute.find({ muterId })
      .populate({ path: 'mutedId', select: 'username preferences.privacy.profileVisibility' })
      .sort({ createdAt: -1 });

    return {
      mutes: mutes.map((m) => ({
        id: String(m._id),
        mutedUserId: String(m.mutedId?._id ?? m.mutedId),
        mutedUser: m.mutedId?.username ? sanitizeReaderSummary(m.mutedId) : null,
        createdAt: m.createdAt ? new Date(m.createdAt).toISOString() : null,
      })),
    };
  }

  async function muteUser(muterId, mutedUserId) {
    if (String(muterId) === String(mutedUserId)) {
      throw new AppError(400, 'INVALID_ACTION', 'You cannot mute yourself.');
    }
    const target = await User.findById(mutedUserId).select(
      'username preferences.privacy.profileVisibility',
    );
    if (!target) {
      throw new AppError(404, 'NOT_FOUND', 'Reader was not found.');
    }

    const existing = await UserMute.findOne({ muterId, mutedId: target._id });
    if (existing) {
      return {
        muted: true,
        mute: {
          id: String(existing._id),
          mutedUserId: String(target._id),
          mutedUser: sanitizeReaderSummary(target),
        },
      };
    }

    const created = await UserMute.create({ muterId, mutedId: target._id });
    return {
      muted: true,
      mute: {
        id: String(created._id),
        mutedUserId: String(target._id),
        mutedUser: sanitizeReaderSummary(target),
      },
    };
  }

  async function unmuteUser(muterId, mutedUserId) {
    const res = await UserMute.deleteOne({ muterId, mutedId: mutedUserId });
    return {
      unmuted: res.deletedCount > 0,
      mutedUserId: String(mutedUserId),
    };
  }

  async function severFollowEdgesOnBlock(userAId, userBId) {
    await Promise.all([
      Follow.deleteMany({
        $or: [
          { followerId: userAId, followeeId: userBId },
          { followerId: userBId, followeeId: userAId },
        ],
      }),
      FollowRequest.deleteMany({
        status: 'pending',
        $or: [
          { requesterId: userAId, targetId: userBId },
          { requesterId: userBId, targetId: userAId },
        ],
      }),
    ]);
  }

  return {
    discoverReaders,
    followUser,
    unfollowUser,
    listFollowRequests,
    respondToFollowRequest,
    listFollowConnections,
    listMutes,
    muteUser,
    unmuteUser,
    severFollowEdgesOnBlock,
  };
}
