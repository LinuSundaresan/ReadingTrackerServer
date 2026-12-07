import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { connectDatabase, disconnectDatabase } from '../src/config/db.js';
import { parseEnv } from '../src/config/env.js';
import { RefreshSession } from '../src/modules/auth/refreshSession.model.js';
import { Author } from '../src/modules/catalogue/author.model.js';
import { Book } from '../src/modules/catalogue/book.model.js';
import { BookEdition } from '../src/modules/catalogue/bookEdition.model.js';
import { ReadingCycle } from '../src/modules/reading/readingCycle.model.js';
import { Shelf } from '../src/modules/shelves/shelf.model.js';
import { ShelfItem } from '../src/modules/shelves/shelfItem.model.js';
import { UserBook } from '../src/modules/shelves/userBook.model.js';
import { User } from '../src/modules/users/user.model.js';
import { Bookcase } from '../src/modules/virtualLibrary/bookcase.model.js';
import { ShelfPlacement } from '../src/modules/virtualLibrary/shelfPlacement.model.js';
import { VirtualLibrary } from '../src/modules/virtualLibrary/virtualLibrary.model.js';
import { VirtualShelf } from '../src/modules/virtualLibrary/virtualShelf.model.js';

const testEnv = parseEnv({
  ...process.env,
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  CORS_ORIGINS: 'http://localhost:5173',
  RATE_LIMIT_WINDOW_MS: '60000',
  RATE_LIMIT_MAX: '300',
  JWT_ACCESS_SECRET: 'test-suite-jwt-access-secret-key-32-chars',
});

const app = createApp({ envConfig: testEnv });

async function cleanupCollections() {
  await Promise.all([
    User.deleteMany({}),
    RefreshSession.deleteMany({}),
    Author.deleteMany({}),
    Book.deleteMany({}),
    BookEdition.deleteMany({}),
    UserBook.deleteMany({}),
    Shelf.deleteMany({}),
    ShelfItem.deleteMany({}),
    ReadingCycle.deleteMany({}),
    VirtualLibrary.deleteMany({}),
    Bookcase.deleteMany({}),
    VirtualShelf.deleteMany({}),
    ShelfPlacement.deleteMany({}),
  ]);
}

describe('Step 10 virtual library editor, multi-room, bounds & optimistic concurrency (real test MongoDB)', () => {
  beforeAll(async () => {
    await connectDatabase(testEnv.activeMongoUri);
  });

  beforeEach(async () => {
    await cleanupCollections();
  });

  afterAll(async () => {
    await cleanupCollections();
    await disconnectDatabase();
  });

  async function seedUserAndBooks(email, username, count = 2) {
    const reg = await request(app).post('/api/v1/auth/register').send({
      email,
      username,
      password: 'ReaderPassword123!',
    });
    expect(reg.status).toBe(201);
    const token = reg.body.data.accessToken;

    const userBooks = [];
    for (let i = 0; i < count; i += 1) {
      const bookRes = await request(app)
        .post('/api/v1/books')
        .set('Authorization', `Bearer ${token}`)
        .send({
          title: `Editor Book ${i + 1}`,
          authors: [`Author ${i + 1}`],
          language: i === 0 ? 'ml' : 'en',
          pageCount: 220,
        });
      expect(bookRes.status).toBe(201);

      const addRes = await request(app)
        .post('/api/v1/me/books')
        .set('Authorization', `Bearer ${token}`)
        .send({
          bookId: bookRes.body.data.book.id,
          status: i === 0 ? 'reading' : 'want_to_read',
        });
      expect(addRes.status).toBe(201);
      userBooks.push(addRes.body.data.userBook.id);
    }

    return { token, userBooks };
  }

  it('supports multiple rooms, atomic layout saves, revision conflict (409), unauthorized blocks (403), and unshelved tray persistence', async () => {
    const userA = await seedUserAndBooks('editA@example.com', 'edit_reader_a', 2);
    const userB = await seedUserAndBooks('editB@example.com', 'edit_reader_b', 1);

    // 1. Fetch default room list
    const listRes = await request(app)
      .get('/api/v1/libraries')
      .set('Authorization', `Bearer ${userA.token}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.data.libraries.length).toBe(1);
    const defaultRoom = listRes.body.data.libraries[0];
    expect(defaultRoom.revision).toBe(1);

    // 2. Create a second room
    const createRoomRes = await request(app)
      .post('/api/v1/libraries')
      .set('Authorization', `Bearer ${userA.token}`)
      .send({ name: 'Study Alcove', visibility: 'private' });
    expect(createRoomRes.status).toBe(201);
    const secondRoomId = createRoomRes.body.data.library.id;
    expect(createRoomRes.body.data.library.name).toBe('Study Alcove');
    expect(createRoomRes.body.data.unshelvedBooks.length).toBe(2);

    // 3. Rename room metadata via PATCH /libraries/:id
    const patchRes = await request(app)
      .patch(`/api/v1/libraries/${secondRoomId}`)
      .set('Authorization', `Bearer ${userA.token}`)
      .send({ name: 'Malayalam Alcove', visibility: 'public', expectedRevision: 1 });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.data.library.name).toBe('Malayalam Alcove');
    expect(patchRes.body.data.library.visibility).toBe('public');
    expect(patchRes.body.data.library.revision).toBe(2);

    // 4. Unauthorized user B blocked from reading/editing user A's room
    const unauthGet = await request(app)
      .get(`/api/v1/libraries/${secondRoomId}/layout`)
      .set('Authorization', `Bearer ${userB.token}`);
    expect(unauthGet.status).toBe(403);

    const unauthPatch = await request(app)
      .patch(`/api/v1/libraries/${secondRoomId}`)
      .set('Authorization', `Bearer ${userB.token}`)
      .send({ name: 'Hijacked Room' });
    expect(unauthPatch.status).toBe(403);

    // 5. Save atomic layout on default room: add a shelf + second bookcase, move one book to tray, stack/tilt the other
    const layoutRes = await request(app)
      .get(`/api/v1/libraries/${defaultRoom.id}/layout`)
      .set('Authorization', `Bearer ${userA.token}`);
    expect(layoutRes.status).toBe(200);
    const initial = layoutRes.body.data;
    expect(initial.placements.length).toBe(2);

    const putRes = await request(app)
      .put(`/api/v1/libraries/${defaultRoom.id}/layout`)
      .set('Authorization', `Bearer ${userA.token}`)
      .send({
        expectedRevision: initial.library.revision,
        bookcases: [
          {
            id: initial.bookcases[0].id,
            title: 'Primary Oak',
            x: 30,
            y: 44,
            width: 555,
            height: 692,
            style: 'arched_oak',
            orderIndex: 0,
          },
          {
            clientKey: 'bc-side',
            title: 'Side Oak',
            x: 615,
            y: 44,
            width: 555,
            height: 692,
            style: 'classic_oak',
            orderIndex: 1,
          },
        ],
        shelves: [
          {
            id: initial.shelves[0].id,
            bookcaseId: initial.bookcases[0].id,
            label: 'Renamed Top Shelf',
            x: 55,
            y: 274,
            width: 505,
            baselineY: 266,
            maxCapacity: 8,
            orderIndex: 0,
          },
          {
            clientKey: 'shelf-side-1',
            bookcaseKey: 'bc-side',
            label: 'Side Feature Shelf',
            x: 640,
            y: 274,
            width: 505,
            baselineY: 266,
            maxCapacity: 8,
            orderIndex: 1,
          },
        ],
        placements: [
          {
            userBookId: userA.userBooks[0],
            shelfKey: 'shelf-side-1',
            slotIndex: 0,
            displayMode: 'spine',
            tiltDegrees: -8,
            zIndex: 0,
          },
        ],
      });
    expect(putRes.status).toBe(200);
    expect(putRes.body.data.library.revision).toBe(2);
    expect(putRes.body.data.bookcases.length).toBe(2);
    expect(putRes.body.data.placements.length).toBe(1);
    expect(putRes.body.data.placements[0].tiltDegrees).toBe(-8);
    // Removed placement appears in unshelvedBooks without altering reading status/ownership
    expect(putRes.body.data.unshelvedBooks.length).toBe(1);
    expect(putRes.body.data.unshelvedBooks[0].userBook.id).toBe(userA.userBooks[1]);

    // 6. Reload default room via /virtual-library: revision 2 does NOT re-auto-place unshelved book
    const reloadDefault = await request(app)
      .get('/api/v1/virtual-library')
      .set('Authorization', `Bearer ${userA.token}`);
    expect(reloadDefault.status).toBe(200);
    expect(reloadDefault.body.data.library.revision).toBe(2);
    expect(reloadDefault.body.data.placements.length).toBe(1);
    expect(reloadDefault.body.data.unshelvedBooks.length).toBe(1);

    // UserBook removed from virtual room still exists cleanly in My Books
    const myBooks = await request(app)
      .get('/api/v1/me/books')
      .set('Authorization', `Bearer ${userA.token}`);
    expect(myBooks.status).toBe(200);
    expect(myBooks.body.data.items.length).toBe(2);

    // 7. Two-tab optimistic concurrency check: stale expectedRevision=1 returns 409 REVISION_CONFLICT
    const stalePut = await request(app)
      .put(`/api/v1/libraries/${defaultRoom.id}/layout`)
      .set('Authorization', `Bearer ${userA.token}`)
      .send({
        expectedRevision: 1,
        bookcases: putRes.body.data.bookcases.map((b, idx) => ({
          id: b.id,
          title: b.title,
          x: b.x,
          y: b.y,
          width: b.width,
          height: b.height,
          style: b.style,
          orderIndex: idx,
        })),
        shelves: putRes.body.data.shelves.map((s, idx) => ({
          id: s.id,
          bookcaseId: s.bookcaseId,
          label: 'Stale Overwrite Attempt',
          x: s.x,
          y: s.y,
          width: s.width,
          baselineY: s.baselineY,
          maxCapacity: s.maxCapacity,
          orderIndex: idx,
        })),
        placements: [],
      });
    expect(stalePut.status).toBe(409);
    expect(stalePut.body.error.code).toBe('REVISION_CONFLICT');
    expect(stalePut.body.error.details[0].serverRevision).toBe(2);

    // 8. Reject foreign userBookId inside placements (403)
    const foreignRefPut = await request(app)
      .put(`/api/v1/libraries/${defaultRoom.id}/layout`)
      .set('Authorization', `Bearer ${userA.token}`)
      .send({
        expectedRevision: 2,
        bookcases: putRes.body.data.bookcases.map((b, idx) => ({
          id: b.id,
          title: b.title,
          x: b.x,
          y: b.y,
          width: b.width,
          height: b.height,
          style: b.style,
          orderIndex: idx,
        })),
        shelves: putRes.body.data.shelves.map((s, idx) => ({
          id: s.id,
          bookcaseId: s.bookcaseId,
          label: s.label,
          x: s.x,
          y: s.y,
          width: s.width,
          baselineY: s.baselineY,
          maxCapacity: s.maxCapacity,
          orderIndex: idx,
        })),
        placements: [
          {
            userBookId: userB.userBooks[0],
            virtualShelfId: putRes.body.data.shelves[0].id,
            slotIndex: 0,
            displayMode: 'spine',
            tiltDegrees: 0,
          },
        ],
      });
    expect(foreignRefPut.status).toBe(403);
  });

  it('rejects layout bounds violations, tilted stacks, excessive horizontal stacks, and preserves persisted state', async () => {
    const userA = await seedUserAndBooks('bounds@example.com', 'bounds_reader', 6);
    const layoutRes = await request(app)
      .get('/api/v1/virtual-library')
      .set('Authorization', `Bearer ${userA.token}`);
    expect(layoutRes.status).toBe(200);
    const data = layoutRes.body.data;
    const bc = data.bookcases[0];
    const shelf0 = data.shelves[0];

    // 1. Bookcase outside 1200x820 room bounds -> 400
    const badBounds = await request(app)
      .put(`/api/v1/libraries/${data.library.id}/layout`)
      .set('Authorization', `Bearer ${userA.token}`)
      .send({
        expectedRevision: 1,
        bookcases: [
          {
            id: bc.id,
            title: 'Too Wide',
            x: 500,
            y: 44,
            width: 900,
            height: 692,
            orderIndex: 0,
          },
        ],
        shelves: [
          {
            id: shelf0.id,
            bookcaseId: bc.id,
            label: shelf0.label,
            x: 520,
            y: 274,
            width: 500,
            baselineY: 266,
            maxCapacity: 8,
            orderIndex: 0,
          },
        ],
        placements: [],
      });
    expect(badBounds.status).toBe(400);
    expect(badBounds.body.error.code).toBe('LAYOUT_BOUNDS_EXCEEDED');

    // 2. Stack with non-zero tilt -> 400
    const badTiltStack = await request(app)
      .put(`/api/v1/libraries/${data.library.id}/layout`)
      .set('Authorization', `Bearer ${userA.token}`)
      .send({
        expectedRevision: 1,
        bookcases: [
          {
            id: bc.id,
            title: bc.title,
            x: bc.x,
            y: bc.y,
            width: bc.width,
            height: bc.height,
            orderIndex: 0,
          },
        ],
        shelves: [
          {
            id: shelf0.id,
            bookcaseId: bc.id,
            label: shelf0.label,
            x: shelf0.x,
            y: shelf0.y,
            width: shelf0.width,
            baselineY: shelf0.baselineY,
            maxCapacity: 8,
            orderIndex: 0,
          },
        ],
        placements: [
          {
            userBookId: userA.userBooks[0],
            virtualShelfId: shelf0.id,
            slotIndex: 0,
            displayMode: 'stack',
            tiltDegrees: 5,
            stackGroupId: 's-1',
          },
        ],
      });
    expect(badTiltStack.status).toBe(400);

    // 3. Tall stack (5 * 42 = 210px > 178px headroom) rejected -> 400
    const tallStack = await request(app)
      .put(`/api/v1/libraries/${data.library.id}/layout`)
      .set('Authorization', `Bearer ${userA.token}`)
      .send({
        expectedRevision: 1,
        bookcases: [
          {
            id: bc.id,
            title: bc.title,
            x: bc.x,
            y: bc.y,
            width: bc.width,
            height: bc.height,
            orderIndex: 0,
          },
        ],
        shelves: [
          {
            id: shelf0.id,
            bookcaseId: bc.id,
            label: shelf0.label,
            x: shelf0.x,
            y: shelf0.y,
            width: shelf0.width,
            baselineY: shelf0.baselineY,
            maxCapacity: 8,
            orderIndex: 0,
          },
        ],
        placements: userA.userBooks.slice(0, 5).map((ubId, idx) => ({
          userBookId: ubId,
          virtualShelfId: shelf0.id,
          slotIndex: idx,
          displayMode: 'stack',
          tiltDegrees: 0,
          stackGroupId: 'tall-stack',
        })),
      });
    expect(tallStack.status).toBe(400);
    expect(tallStack.body.error.code).toBe('LAYOUT_BOUNDS_EXCEEDED');

    // Persisted layout remains untouched at revision 1
    const afterCheck = await request(app)
      .get(`/api/v1/libraries/${data.library.id}/layout`)
      .set('Authorization', `Bearer ${userA.token}`);
    expect(afterCheck.status).toBe(200);
    expect(afterCheck.body.data.library.revision).toBe(1);
    expect(afterCheck.body.data.placements.length).toBe(6);
  });
});
