import http from 'node:http';
import request from 'supertest';
import { io as createSocketClient } from 'socket.io-client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { connectDatabase, disconnectDatabase } from '../src/config/db.js';
import { parseEnv } from '../src/config/env.js';
import { RefreshSession } from '../src/modules/auth/refreshSession.model.js';
import { Author } from '../src/modules/catalogue/author.model.js';
import { Book } from '../src/modules/catalogue/book.model.js';
import { BookEdition } from '../src/modules/catalogue/bookEdition.model.js';
import { BookClub } from '../src/modules/clubs/bookClub.model.js';
import { BuddyRead } from '../src/modules/clubs/buddyRead.model.js';
import { ClubDiscussion, ClubDiscussionReply } from '../src/modules/clubs/clubDiscussion.model.js';
import { ClubInvitation } from '../src/modules/clubs/clubInvitation.model.js';
import { ClubMeeting } from '../src/modules/clubs/clubMeeting.model.js';
import { ClubMember } from '../src/modules/clubs/clubMember.model.js';
import { attachClubsSocketServer, createRoomPresenceStore } from '../src/modules/clubs/clubs.socket.js';
import { DirectMessage, DirectMessageReport } from '../src/modules/clubs/directMessage.model.js';
import { ReadingRoom } from '../src/modules/clubs/readingRoom.model.js';
import { ReadingCycle } from '../src/modules/reading/readingCycle.model.js';
import { UserBlock } from '../src/modules/reviews/userBlock.model.js';
import { UserBook } from '../src/modules/shelves/userBook.model.js';
import { User } from '../src/modules/users/user.model.js';

const testEnv = parseEnv({
  ...process.env,
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  CORS_ORIGINS: 'http://localhost:5173',
  RATE_LIMIT_WINDOW_MS: '60000',
  RATE_LIMIT_MAX: '500',
  JWT_ACCESS_SECRET: 'test-suite-jwt-access-secret-key-32-chars',
});

const roomPresenceStore = createRoomPresenceStore();
const app = createApp({
  envConfig: testEnv,
  getRoomActiveCount: (id) => roomPresenceStore.getActiveCount(id),
  dmRateLimitMax: 3,
  dmRateLimitWindowMs: 60000,
});
const ORIGIN = 'http://localhost:5173';

let httpServer;
let socketRuntime;
let serverUrl;

async function cleanupCollections() {
  await Promise.all([
    User.deleteMany({}),
    RefreshSession.deleteMany({}),
    Author.deleteMany({}),
    Book.deleteMany({}),
    BookEdition.deleteMany({}),
    UserBook.deleteMany({}),
    ReadingCycle.deleteMany({}),
    UserBlock.deleteMany({}),
    BookClub.deleteMany({}),
    ClubMember.deleteMany({}),
    ClubInvitation.deleteMany({}),
    ClubDiscussion.deleteMany({}),
    ClubDiscussionReply.deleteMany({}),
    ClubMeeting.deleteMany({}),
    BuddyRead.deleteMany({}),
    ReadingRoom.deleteMany({}),
    DirectMessage.deleteMany({}),
    DirectMessageReport.deleteMany({}),
  ]);
}

async function registerUser(suffix) {
  const res = await request(app)
    .post('/api/v1/auth/register')
    .set('Origin', ORIGIN)
    .send({
      email: `club_${suffix}@example.com`,
      username: `club_${suffix}`,
      password: 'Password123!',
    });
  return {
    token: res.body.data.accessToken,
    user: res.body.data.user,
  };
}

function connectSocket(token) {
  return new Promise((resolve, reject) => {
    const client = createSocketClient(serverUrl, {
      auth: token ? { token } : undefined,
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
    });
    const timer = setTimeout(() => {
      client.close();
      reject(new Error('Socket connect timeout'));
    }, 5000);
    client.on('connect', () => {
      clearTimeout(timer);
      resolve(client);
    });
    client.on('connect_error', (err) => {
      clearTimeout(timer);
      client.close();
      reject(err);
    });
  });
}

function emitWithAck(socket, event, payload) {
  return new Promise((resolve) => {
    socket.emit(event, payload, (res) => resolve(res));
  });
}

describe('Step 22 Clubs, buddy reads, silent reading rooms & private messaging (real test MongoDB)', () => {
  beforeAll(async () => {
    await connectDatabase(testEnv.MONGODB_TEST_URI);
    httpServer = http.createServer(app);
    await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
    const addr = httpServer.address();
    serverUrl = `http://127.0.0.1:${addr.port}`;
    socketRuntime = attachClubsSocketServer(httpServer, {
      envConfig: testEnv,
      presenceStore: roomPresenceStore,
    });
  });

  beforeEach(async () => {
    await cleanupCollections();
  });

  afterAll(async () => {
    if (socketRuntime?.io) {
      await new Promise((resolve) => socketRuntime.io.close(() => resolve()));
    }
    if (httpServer) {
      await new Promise((resolve) => httpServer.close(() => resolve()));
    }
    await cleanupCollections();
    await disconnectDatabase();
  });

  it('enforces private club join refusal/approval, owner/mod/member roles, invitations, meetings without location, and chapter spoiler boundaries', async () => {
    const owner = await registerUser('owner1');
    const alice = await registerUser('alice1');
    const bob = await registerUser('bob1');

    // Strict schema rejects any geolocation fields on clubs
    const rejectedLoc = await request(app)
      .post('/api/v1/clubs')
      .set('Authorization', `Bearer ${owner.token}`)
      .set('Origin', ORIGIN)
      .send({
        name: 'Strict Club',
        visibility: 'public',
        location: '12.97, 77.59',
      });
    expect(rejectedLoc.status).toBe(400);

    // Owner creates private club with reading schedule
    const createClubRes = await request(app)
      .post('/api/v1/clubs')
      .set('Authorization', `Bearer ${owner.token}`)
      .set('Origin', ORIGIN)
      .send({
        name: 'Private Malayalam Circle',
        description: '<script>alert(1)</script>Slow weekend reads.',
        visibility: 'private',
        readingSchedule: [
          { label: 'Part I', startChapter: 1, endChapter: 5 },
          { label: 'Part II', startChapter: 6, endChapter: 12 },
        ],
      });
    expect(createClubRes.status).toBe(201);
    const clubId = createClubRes.body.data.club.id;
    expect(createClubRes.body.data.club.description).not.toContain('<script>');

    // Non-member Alice cannot read private club details, members, discussions, or post
    const unauthView = await request(app)
      .get(`/api/v1/clubs/${clubId}`)
      .set('Authorization', `Bearer ${alice.token}`);
    expect(unauthView.status).toBe(403);
    expect(unauthView.body.error.code).toBe('CLUB_PRIVATE');

    const unauthPost = await request(app)
      .post(`/api/v1/clubs/${clubId}/discussions`)
      .set('Authorization', `Bearer ${alice.token}`)
      .set('Origin', ORIGIN)
      .send({ title: 'Sneak in', body: 'Blocked', chapterNumber: 1 });
    expect(unauthPost.status).toBe(403);

    // Alice requests join -> pending approval
    const joinReq = await request(app)
      .post(`/api/v1/clubs/${clubId}/members/join`)
      .set('Authorization', `Bearer ${alice.token}`)
      .set('Origin', ORIGIN);
    expect(joinReq.status).toBe(202);
    expect(joinReq.body.data.pendingApproval).toBe(true);

    // Non-mod cannot approve members
    const bobApprove = await request(app)
      .patch(`/api/v1/clubs/${clubId}/members/${alice.user.id}`)
      .set('Authorization', `Bearer ${bob.token}`)
      .set('Origin', ORIGIN)
      .send({ action: 'approve' });
    expect(bobApprove.status).toBe(403);

    // Owner approves Alice and promotes her to mod
    const approveRes = await request(app)
      .patch(`/api/v1/clubs/${clubId}/members/${alice.user.id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .set('Origin', ORIGIN)
      .send({ action: 'approve' });
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.data.member.status).toBe('active');

    const promoteRes = await request(app)
      .patch(`/api/v1/clubs/${clubId}/members/${alice.user.id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .set('Origin', ORIGIN)
      .send({ action: 'set_role', role: 'mod' });
    expect(promoteRes.status).toBe(200);
    expect(promoteRes.body.data.member.role).toBe('mod');

    // Mod cannot archive club (owner-only), but mod CAN invite Bob and schedule meetings
    const modArchive = await request(app)
      .delete(`/api/v1/clubs/${clubId}`)
      .set('Authorization', `Bearer ${alice.token}`)
      .set('Origin', ORIGIN);
    expect(modArchive.status).toBe(403);

    const inviteRes = await request(app)
      .post(`/api/v1/clubs/${clubId}/invitations`)
      .set('Authorization', `Bearer ${alice.token}`)
      .set('Origin', ORIGIN)
      .send({ inviteeId: bob.user.id });
    expect(inviteRes.status).toBe(201);
    const inviteId = inviteRes.body.data.invitation.id;

    const acceptRes = await request(app)
      .post(`/api/v1/clubs/invitations/${inviteId}/respond`)
      .set('Authorization', `Bearer ${bob.token}`)
      .set('Origin', ORIGIN)
      .send({ decision: 'accept' });
    expect(acceptRes.status).toBe(200);
    expect(acceptRes.body.data.accepted).toBe(true);

    // Plain member Bob cannot schedule meetings or pin discussions
    const bobMeeting = await request(app)
      .post(`/api/v1/clubs/${clubId}/meetings`)
      .set('Authorization', `Bearer ${bob.token}`)
      .set('Origin', ORIGIN)
      .send({
        title: 'Unauthorized Meeting',
        scheduledAt: new Date(Date.now() + 86400000).toISOString(),
        timezone: 'UTC',
      });
    expect(bobMeeting.status).toBe(403);

    // Mod creates Chapter 5 spoiler discussion + meeting
    const discRes = await request(app)
      .post(`/api/v1/clubs/${clubId}/discussions`)
      .set('Authorization', `Bearer ${alice.token}`)
      .set('Origin', ORIGIN)
      .send({
        title: 'Chapter 5 Finale Reveal',
        body: 'The hidden letter changes everything.',
        chapterNumber: 5,
      });
    expect(discRes.status).toBe(201);

    const meetingRes = await request(app)
      .post(`/api/v1/clubs/${clubId}/meetings`)
      .set('Authorization', `Bearer ${alice.token}`)
      .set('Origin', ORIGIN)
      .send({
        title: 'Sunday Check-in',
        scheduledAt: new Date(Date.now() + 86400000).toISOString(),
        timezone: 'Asia/Kolkata',
        meetingFormat: 'in_app_room',
      });
    expect(meetingRes.status).toBe(201);
    expect(meetingRes.body.data.meeting.location).toBeUndefined();

    // Spoiler boundary: Bob at maxChapter=2 gets shielded body; at maxChapter=5 gets body
    const gatedRes = await request(app)
      .get(`/api/v1/clubs/${clubId}/discussions?maxChapter=2`)
      .set('Authorization', `Bearer ${bob.token}`);
    expect(gatedRes.status).toBe(200);
    expect(gatedRes.body.data.discussions[0].spoilerLocked).toBe(true);
    expect(gatedRes.body.data.discussions[0].body).toBeNull();

    const unlockedRes = await request(app)
      .get(`/api/v1/clubs/${clubId}/discussions?maxChapter=5`)
      .set('Authorization', `Bearer ${bob.token}`);
    expect(unlockedRes.status).toBe(200);
    expect(unlockedRes.body.data.discussions[0].spoilerLocked).toBe(false);
    expect(unlockedRes.body.data.discussions[0].body).toContain('hidden letter');
  });

  it('protects buddy read progress opt-in, enforces Socket.IO room auth/membership/reconnect, and enforces DM rate limits, reports & blocks', async () => {
    const userA = await registerUser('a2');
    const userB = await registerUser('b2');
    const userC = await registerUser('c2');

    // Create book & cycle for userA (45 / 100) and userB (80 / 100)
    const bookRes = await request(app)
      .post('/api/v1/books')
      .set('Authorization', `Bearer ${userA.token}`)
      .set('Origin', ORIGIN)
      .send({
        title: 'Buddy Progress Book',
        authors: ['Author X'],
        pageCount: 100,
      });
    expect(bookRes.status).toBe(201);
    const bookId = bookRes.body.data.book.id;

    const shelfA = await request(app)
      .post('/api/v1/me/books')
      .set('Authorization', `Bearer ${userA.token}`)
      .set('Origin', ORIGIN)
      .send({ bookId, status: 'reading' });
    const cycleA = await request(app)
      .post('/api/v1/reading/cycles')
      .set('Authorization', `Bearer ${userA.token}`)
      .set('Origin', ORIGIN)
      .send({ userBookId: shelfA.body.data.userBook.id, unit: 'page', total: 100 });
    await request(app)
      .patch(`/api/v1/reading/cycles/${cycleA.body.data.cycle.id}/progress`)
      .set('Authorization', `Bearer ${userA.token}`)
      .set('Origin', ORIGIN)
      .send({ currentPosition: 45 });

    const shelfB = await request(app)
      .post('/api/v1/me/books')
      .set('Authorization', `Bearer ${userB.token}`)
      .set('Origin', ORIGIN)
      .send({ bookId, status: 'reading' });
    const cycleB = await request(app)
      .post('/api/v1/reading/cycles')
      .set('Authorization', `Bearer ${userB.token}`)
      .set('Origin', ORIGIN)
      .send({ userBookId: shelfB.body.data.userBook.id, unit: 'page', total: 100 });
    await request(app)
      .patch(`/api/v1/reading/cycles/${cycleB.body.data.cycle.id}/progress`)
      .set('Authorization', `Bearer ${userB.token}`)
      .set('Origin', ORIGIN)
      .send({ currentPosition: 80 });

    // Buddy read: default shareProgress is false -> never leaks progress
    const buddyRes = await request(app)
      .post('/api/v1/buddy-reads')
      .set('Authorization', `Bearer ${userA.token}`)
      .set('Origin', ORIGIN)
      .send({
        title: 'Quiet Duo Read',
        bookId,
        partnerIds: [userB.user.id],
        shareProgress: false,
      });
    expect(buddyRes.status).toBe(201);
    const buddyId = buddyRes.body.data.buddyRead.id;
    await request(app)
      .post(`/api/v1/buddy-reads/${buddyId}/join`)
      .set('Authorization', `Bearer ${userB.token}`)
      .set('Origin', ORIGIN);

    const beforeOptIn = await request(app)
      .get('/api/v1/buddy-reads')
      .set('Authorization', `Bearer ${userB.token}`);
    const partABefore = beforeOptIn.body.data.buddyReads[0].participants.find(
      (p) => p.userId === userA.user.id,
    );
    const partBBefore = beforeOptIn.body.data.buddyReads[0].participants.find(
      (p) => p.userId === userB.user.id,
    );
    expect(partABefore.sharedProgressPercent).toBeNull();
    expect(partBBefore.sharedProgressPercent).toBeNull();

    // UserA opts in -> UserA's canonical 45% shows while UserB remains hidden (null)
    await request(app)
      .patch(`/api/v1/buddy-reads/${buddyId}/preferences`)
      .set('Authorization', `Bearer ${userA.token}`)
      .set('Origin', ORIGIN)
      .send({ shareProgress: true });

    const afterOptIn = await request(app)
      .get('/api/v1/buddy-reads')
      .set('Authorization', `Bearer ${userB.token}`);
    const partAAfter = afterOptIn.body.data.buddyReads[0].participants.find(
      (p) => p.userId === userA.user.id,
    );
    const partBAfter = afterOptIn.body.data.buddyReads[0].participants.find(
      (p) => p.userId === userB.user.id,
    );
    expect(partAAfter.sharedProgressPercent).toBe(45);
    expect(partBAfter.sharedProgressPercent).toBeNull();

    // Socket.IO: reject unauthenticated socket
    await expect(connectSocket(null)).rejects.toThrow(/UNAUTHORIZED/);

    // Invite-only Silent Room permits UserA & UserB, refuses unauthorized UserC
    const roomRes = await request(app)
      .post('/api/v1/rooms')
      .set('Authorization', `Bearer ${userA.token}`)
      .set('Origin', ORIGIN)
      .send({
        name: 'Invite-Only Hearth',
        scope: 'invite_only',
        allowedUserIds: [userB.user.id],
      });
    expect(roomRes.status).toBe(201);
    const roomId = roomRes.body.data.room.id;

    const sockC = await connectSocket(userC.token);
    const cJoin = await emitWithAck(sockC, 'room:join', { roomId });
    expect(cJoin.ok).toBe(false);
    expect(cJoin.code).toBe('ROOM_INVITE_ONLY');
    sockC.close();

    const sockA = await connectSocket(userA.token);
    const sockB = await connectSocket(userB.token);
    const aJoin = await emitWithAck(sockA, 'room:join', { roomId, status: 'reading' });
    const bJoin = await emitWithAck(sockB, 'room:join', { roomId, status: 'reading' });
    expect(aJoin.ok).toBe(true);
    expect(bJoin.ok).toBe(true);
    expect(bJoin.state.personalTimerAuthoritative).toBe(true);
    expect(bJoin.state.participants).toHaveLength(2);

    // Reconnect recovery for UserB removes old socket and cleanly rejoins
    sockB.close();
    await new Promise((r) => setTimeout(r, 80));
    const sockBReconnected = await connectSocket(userB.token);
    const bRejoin = await emitWithAck(sockBReconnected, 'room:join', { roomId, status: 'break' });
    expect(bRejoin.ok).toBe(true);
    expect(bRejoin.state.participants).toHaveLength(2);
    expect(
      bRejoin.state.participants.find((p) => p.userId === userB.user.id)?.status,
    ).toBe('break');
    sockA.close();
    sockBReconnected.close();

    // Private Messaging: send, report, rate limit (3/min per user in test app), and bidirectional block isolation
    const dm1 = await request(app)
      .post('/api/v1/messages')
      .set('Authorization', `Bearer ${userA.token}`)
      .set('Origin', ORIGIN)
      .send({ recipientId: userB.user.id, body: '<img src=x onerror=alert(1)>Hello buddy!' });
    expect(dm1.status).toBe(201);
    expect(dm1.body.data.message.body).toContain('Hello buddy!');
    expect(dm1.body.data.message.body).not.toContain('onerror');

    const reportRes = await request(app)
      .post(`/api/v1/messages/${dm1.body.data.message.id}/report`)
      .set('Authorization', `Bearer ${userB.token}`)
      .set('Origin', ORIGIN)
      .send({ reason: 'harassment' });
    expect(reportRes.status).toBe(201);

    // UserC blocks UserA -> UserA -> UserC send & read rejected with 403 CONTENT_HIDDEN
    await request(app)
      .post('/api/v1/blocks')
      .set('Authorization', `Bearer ${userC.token}`)
      .set('Origin', ORIGIN)
      .send({ blockedUserId: userA.user.id });

    const blockedDmSend = await request(app)
      .post('/api/v1/messages')
      .set('Authorization', `Bearer ${userA.token}`)
      .set('Origin', ORIGIN)
      .send({ recipientId: userC.user.id, body: 'Blocked attempt' });
    expect(blockedDmSend.status).toBe(403);
    expect(blockedDmSend.body.error.code).toBe('CONTENT_HIDDEN');

    await request(app)
      .post('/api/v1/messages')
      .set('Authorization', `Bearer ${userA.token}`)
      .set('Origin', ORIGIN)
      .send({ recipientId: userB.user.id, body: 'Msg 2' });

    const dmRateLimited = await request(app)
      .post('/api/v1/messages')
      .set('Authorization', `Bearer ${userA.token}`)
      .set('Origin', ORIGIN)
      .send({ recipientId: userB.user.id, body: 'Msg 4 blocked by rate limit' });
    expect(dmRateLimited.status).toBe(429);
    expect(dmRateLimited.body.error.code).toBe('RATE_LIMIT_EXCEEDED');

    // UserB blocks UserA -> reading conversation fails with 403 CONTENT_HIDDEN & threads empty
    await request(app)
      .post('/api/v1/blocks')
      .set('Authorization', `Bearer ${userB.token}`)
      .set('Origin', ORIGIN)
      .send({ blockedUserId: userA.user.id });

    const blockedRead = await request(app)
      .get(`/api/v1/messages/with/${userA.user.id}`)
      .set('Authorization', `Bearer ${userB.token}`);
    expect(blockedRead.status).toBe(403);
    expect(blockedRead.body.error.code).toBe('CONTENT_HIDDEN');

    // Unblocked UserC -> UserB still permitted (independent per-user rate-limit bucket)
    const allowedCSend = await request(app)
      .post('/api/v1/messages')
      .set('Authorization', `Bearer ${userC.token}`)
      .set('Origin', ORIGIN)
      .send({ recipientId: userB.user.id, body: 'Hi B' });
    expect(allowedCSend.status).toBe(201);

    const threadsB = await request(app)
      .get('/api/v1/messages/threads')
      .set('Authorization', `Bearer ${userB.token}`);
    expect(threadsB.body.data.threads.every((t) => t.peerId !== userA.user.id)).toBe(true);
  });
});
