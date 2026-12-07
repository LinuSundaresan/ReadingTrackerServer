import jwt from 'jsonwebtoken';
import { Server } from 'socket.io';
import { User } from '../users/user.model.js';
import { createRoomsAndMessagesService } from './roomsAndMessages.service.js';

const OBJECT_ID_RE = /^[a-f\d]{24}$/i;
const VALID_PRESENCE_STATUSES = new Set(['reading', 'break']);

export function createRoomPresenceStore() {
  const rosters = new Map();

  function getParticipantsList(roomId) {
    const roomMap = rosters.get(roomId);
    if (!roomMap) return [];
    return Array.from(roomMap.values()).map((entry) => ({
      userId: entry.userId,
      username: entry.username,
      status: entry.status,
      updatedAt: entry.updatedAt,
    }));
  }

  function getActiveCount(roomId) {
    return rosters.get(roomId)?.size || 0;
  }

  function addSocket(roomId, user, socketId, status = 'reading') {
    if (!rosters.has(roomId)) {
      rosters.set(roomId, new Map());
    }
    const roomMap = rosters.get(roomId);
    const existing = roomMap.get(user.id);
    const safeStatus = VALID_PRESENCE_STATUSES.has(status) ? status : 'reading';
    if (existing) {
      existing.socketIds.add(socketId);
      existing.status = safeStatus;
      existing.updatedAt = new Date().toISOString();
    } else {
      roomMap.set(user.id, {
        userId: user.id,
        username: user.username,
        status: safeStatus,
        socketIds: new Set([socketId]),
        updatedAt: new Date().toISOString(),
      });
    }
  }

  function updateStatus(roomId, userId, status) {
    const roomMap = rosters.get(roomId);
    const existing = roomMap?.get(userId);
    if (!existing) return false;
    existing.status = VALID_PRESENCE_STATUSES.has(status) ? status : 'reading';
    existing.updatedAt = new Date().toISOString();
    return true;
  }

  function removeSocket(roomId, userId, socketId) {
    const roomMap = rosters.get(roomId);
    if (!roomMap) return false;
    const existing = roomMap.get(userId);
    if (!existing) return false;
    existing.socketIds.delete(socketId);
    if (existing.socketIds.size === 0) {
      roomMap.delete(userId);
    }
    if (roomMap.size === 0) {
      rosters.delete(roomId);
    }
    return true;
  }

  function removeSocketEverywhere(userId, socketId) {
    const affectedRoomIds = [];
    for (const roomId of Array.from(rosters.keys())) {
      if (removeSocket(roomId, userId, socketId)) {
        affectedRoomIds.push(roomId);
      }
    }
    return affectedRoomIds;
  }

  return {
    getParticipantsList,
    getActiveCount,
    addSocket,
    updateStatus,
    removeSocket,
    removeSocketEverywhere,
  };
}

function extractSocketToken(socket) {
  const authToken = socket.handshake.auth?.token;
  if (typeof authToken === 'string' && authToken.trim()) {
    return authToken.trim();
  }
  const authHeader = socket.handshake.headers?.authorization || '';
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    return authHeader.slice('Bearer '.length).trim();
  }
  return null;
}

/**
 * Attach authenticated Socket.IO server for silent reading rooms.
 * Personal timers remain authoritative in canonical ReadingSessions; sockets carry only
 * authenticated room presence state and reconnect snapshots.
 */
export function attachClubsSocketServer(
  httpServer,
  { envConfig, logger = null, presenceStore = createRoomPresenceStore() } = {},
) {
  const io = new Server(httpServer, {
    cors: {
      origin: envConfig.corsOrigins,
      credentials: true,
    },
  });

  const roomsService = createRoomsAndMessagesService({
    getRoomActiveCount: (roomId) => presenceStore.getActiveCount(roomId),
  });

  io.use(async (socket, next) => {
    try {
      const token = extractSocketToken(socket);
      if (!token) {
        next(new Error('UNAUTHORIZED'));
        return;
      }

      const payload = jwt.verify(token, envConfig.jwtAccessSecret, {
        algorithms: ['HS256'],
      });
      const user = await User.findById(payload.sub).select('username');
      if (!user) {
        next(new Error('UNAUTHORIZED'));
        return;
      }

      socket.data.user = {
        id: String(user._id),
        username: user.username,
      };
      socket.data.presenceTimestamps = [];
      next();
    } catch {
      next(new Error('UNAUTHORIZED'));
    }
  });

  function buildRoomState(roomId, roomDoc = null) {
    return {
      roomId,
      participants: presenceStore.getParticipantsList(roomId),
      ambientPreset: roomDoc?.ambientPreset || null,
      hostId: roomDoc ? String(roomDoc.hostId?._id ?? roomDoc.hostId) : null,
      personalTimerAuthoritative: true,
      serverTime: new Date().toISOString(),
    };
  }

  io.on('connection', (socket) => {
    const user = socket.data.user;

    socket.on('room:join', async (payload = {}, ack) => {
      try {
        const roomId = String(payload.roomId || '').trim();
        if (!OBJECT_ID_RE.test(roomId)) {
          const errPayload = { code: 'INVALID_ROOM', message: 'Valid roomId is required.' };
          ack?.({ ok: false, ...errPayload });
          socket.emit('room:error', errPayload);
          return;
        }

        const roomDoc = await roomsService.assertUserCanAccessRoom(roomId, user.id);
        const alreadyIn = presenceStore
          .getParticipantsList(roomId)
          .some((p) => p.userId === user.id);
        if (!alreadyIn && presenceStore.getActiveCount(roomId) >= Number(roomDoc.maxCapacity || 40)) {
          const errPayload = { code: 'ROOM_FULL', message: 'Reading room is currently full.' };
          ack?.({ ok: false, ...errPayload });
          socket.emit('room:error', errPayload);
          return;
        }

        await socket.join(`room:${roomId}`);
        presenceStore.addSocket(roomId, user, socket.id, payload.status || 'reading');

        const state = buildRoomState(roomId, roomDoc);
        io.to(`room:${roomId}`).emit('room:state', state);
        ack?.({ ok: true, state });
      } catch (err) {
        const errPayload = {
          code: err?.code || 'ROOM_JOIN_FAILED',
          message: err?.message || 'Unable to join reading room.',
        };
        ack?.({ ok: false, ...errPayload });
        socket.emit('room:error', errPayload);
      }
    });

    socket.on('room:presence', (payload = {}, ack) => {
      const roomId = String(payload.roomId || '').trim();
      if (!socket.rooms.has(`room:${roomId}`)) {
        ack?.({ ok: false, code: 'NOT_IN_ROOM', message: 'Join the room before updating presence.' });
        return;
      }

      const now = Date.now();
      socket.data.presenceTimestamps = (socket.data.presenceTimestamps || []).filter(
        (ts) => now - ts < 10000,
      );
      if (socket.data.presenceTimestamps.length >= 20) {
        ack?.({ ok: false, code: 'RATE_LIMIT_EXCEEDED', message: 'Presence updates rate limited.' });
        return;
      }
      socket.data.presenceTimestamps.push(now);

      presenceStore.updateStatus(roomId, user.id, payload.status || 'reading');
      const state = buildRoomState(roomId);
      io.to(`room:${roomId}`).emit('room:state', state);
      ack?.({ ok: true, state });
    });

    socket.on('room:leave', async (payload = {}, ack) => {
      const roomId = String(payload.roomId || '').trim();
      await socket.leave(`room:${roomId}`);
      presenceStore.removeSocket(roomId, user.id, socket.id);
      const state = buildRoomState(roomId);
      io.to(`room:${roomId}`).emit('room:state', state);
      ack?.({ ok: true });
    });

    socket.on('disconnect', () => {
      const affected = presenceStore.removeSocketEverywhere(user.id, socket.id);
      for (const roomId of affected) {
        io.to(`room:${roomId}`).emit('room:state', buildRoomState(roomId));
      }
      logger?.debug?.({ userId: user.id, rooms: affected }, 'Socket disconnected from reading rooms');
    });
  });

  return {
    io,
    presenceStore,
  };
}
