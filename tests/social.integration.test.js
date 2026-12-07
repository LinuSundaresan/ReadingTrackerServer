import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { connectDatabase, disconnectDatabase } from '../src/config/db.js';
import { parseEnv } from '../src/config/env.js';
import { RefreshSession } from '../src/modules/auth/refreshSession.model.js';
import { Author } from '../src/modules/catalogue/author.model.js';
import { Book } from '../src/modules/catalogue/book.model.js';
import { BookEdition } from '../src/modules/catalogue/bookEdition.model.js';
import { Note } from '../src/modules/journal/note.model.js';
import { LibraryItem } from '../src/modules/physicalLibrary/libraryItem.model.js';
import { Loan } from '../src/modules/physicalLibrary/loan.model.js';
import { ReadingCycle } from '../src/modules/reading/readingCycle.model.js';
import { ReadingOutboxEvent } from '../src/modules/reading/readingOutbox.model.js';
import { Review } from '../src/modules/reviews/review.model.js';
import { UserBlock } from '../src/modules/reviews/userBlock.model.js';
import { Shelf } from '../src/modules/shelves/shelf.model.js';
import { ShelfItem } from '../src/modules/shelves/shelfItem.model.js';
import { UserBook } from '../src/modules/shelves/userBook.model.js';
import { Follow } from '../src/modules/social/follow.model.js';
import { FollowRequest } from '../src/modules/social/followRequest.model.js';
import { Post } from '../src/modules/social/post.model.js';
import { PostComment } from '../src/modules/social/postComment.model.js';
import { PostReaction } from '../src/modules/social/postReaction.model.js';
import { SavedPost } from '../src/modules/social/savedPost.model.js';
import { SocialReport } from '../src/modules/social/socialReport.model.js';
import { UserMute } from '../src/modules/social/userMute.model.js';
import { VirtualLibraryLike } from '../src/modules/social/virtualLibraryLike.model.js';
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
  RATE_LIMIT_MAX: '500',
  JWT_ACCESS_SECRET: 'test-suite-jwt-access-secret-key-32-chars',
});

const app = createApp({ envConfig: testEnv });
const ORIGIN = 'http://localhost:5173';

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
    LibraryItem.deleteMany({}),
    Loan.deleteMany({}),
    Note.deleteMany({}),
    ReadingCycle.deleteMany({}),
    ReadingOutboxEvent.deleteMany({}),
    Review.deleteMany({}),
    UserBlock.deleteMany({}),
    Follow.deleteMany({}),
    FollowRequest.deleteMany({}),
    UserMute.deleteMany({}),
    Post.deleteMany({}),
    PostComment.deleteMany({}),
    PostReaction.deleteMany({}),
    SavedPost.deleteMany({}),
    SocialReport.deleteMany({}),
    VirtualLibrary.deleteMany({}),
    Bookcase.deleteMany({}),
    VirtualShelf.deleteMany({}),
    ShelfPlacement.deleteMany({}),
    VirtualLibraryLike.deleteMany({}),
  ]);
}

async function registerUser(
  suffix,
  { profileVisibility = 'private', showReadingActivity = false } = {},
) {
  const res = await request(app)
    .post('/api/v1/auth/register')
    .set('Origin', ORIGIN)
    .send({
      email: `soc_${suffix}@example.com`,
      username: `soc_${suffix}`,
      password: 'Password123!',
    });
  expect(res.status).toBe(201);

  if (profileVisibility !== 'private' || showReadingActivity) {
    const prefRes = await request(app)
      .patch('/api/v1/me/preferences')
      .set('Origin', ORIGIN)
      .set('Authorization', `Bearer ${res.body.data.accessToken}`)
      .send({
        privacy: {
          profileVisibility,
          showReadingActivity,
        },
      });
    expect(prefRes.status).toBe(200);
  }

  return {
    user: res.body.data.user,
    accessToken: res.body.data.accessToken,
  };
}

async function createBook(accessToken, title) {
  const res = await request(app)
    .post('/api/v1/books')
    .set('Origin', ORIGIN)
    .set('Authorization', `Bearer ${accessToken}`)
    .send({
      title,
      authors: ['Social Test Author'],
      language: 'English',
      genres: ['Fiction'],
      pageCount: 240,
      source: 'open_library',
    });
  expect(res.status).toBe(201);
  return {
    book: res.body.data.book,
    edition: res.body.data.edition,
  };
}

describe('Step 20 Social graph, activity feed & public virtual library (real test MongoDB)', () => {
  beforeAll(async () => {
    await connectDatabase(testEnv.activeMongoUri);
    await cleanupCollections();
  });

  beforeEach(async () => {
    await cleanupCollections();
  });

  afterAll(async () => {
    await cleanupCollections();
    await disconnectDatabase();
  });

  it('handles public follows & private follow requests, sanitized posts/comments, unique reactions/saves, cursor pagination, and automated activity opt-in vs suppression', async () => {
    const readerA = await registerUser('alpha', { profileVisibility: 'private' });
    const readerB = await registerUser('beta', {
      profileVisibility: 'public',
      showReadingActivity: true,
    });
    const readerC = await registerUser('gamma', { profileVisibility: 'public' });

    // Reader B sends follow to private Reader A -> creates pending FollowRequest idempotently
    const req1 = await request(app)
      .post(`/api/v1/users/${readerA.user.id}/follow`)
      .set('Origin', ORIGIN)
      .set('Authorization', `Bearer ${readerB.accessToken}`)
      .send({});
    expect(req1.status).toBe(201);
    expect(req1.body.data.status).toBe('requested');

    const reqDup = await request(app)
      .post(`/api/v1/users/${readerA.user.id}/follow`)
      .set('Origin', ORIGIN)
      .set('Authorization', `Bearer ${readerB.accessToken}`)
      .send({});
    expect([200, 201]).toContain(reqDup.status);
    expect(reqDup.body.data.status).toBe('requested');

    const incomingRes = await request(app)
      .get('/api/v1/follow-requests')
      .set('Authorization', `Bearer ${readerA.accessToken}`);
    expect(incomingRes.status).toBe(200);
    expect(incomingRes.body.data.incoming).toHaveLength(1);
    const requestId = incomingRes.body.data.incoming[0].id;

    // Non-recipient cannot accept
    const forbiddenAccept = await request(app)
      .post(`/api/v1/follow-requests/${requestId}/accept`)
      .set('Origin', ORIGIN)
      .set('Authorization', `Bearer ${readerC.accessToken}`)
      .send({});
    expect(forbiddenAccept.status).toBe(403);

    const acceptRes = await request(app)
      .post(`/api/v1/follow-requests/${requestId}/accept`)
      .set('Origin', ORIGIN)
      .set('Authorization', `Bearer ${readerA.accessToken}`)
      .send({});
    expect(acceptRes.status).toBe(200);
    expect(acceptRes.body.data.status).toBe('following');

    // Reader A follows public Reader B -> immediate following
    const followPublicRes = await request(app)
      .post(`/api/v1/users/${readerB.user.id}/follow`)
      .set('Origin', ORIGIN)
      .set('Authorization', `Bearer ${readerA.accessToken}`)
      .send({});
    expect(followPublicRes.status).toBe(201);
    expect(followPublicRes.body.data.status).toBe('following');

    // Rejects invalid attachment URL & >4 attachments
    const badAttachment = await request(app)
      .post('/api/v1/posts')
      .set('Origin', ORIGIN)
      .set('Authorization', `Bearer ${readerB.accessToken}`)
      .send({
        text: 'Hello',
        attachments: [{ url: 'javascript:alert(1)' }],
      });
    expect(badAttachment.status).toBe(400);

    const tooManyAttachments = await request(app)
      .post('/api/v1/posts')
      .set('Origin', ORIGIN)
      .set('Authorization', `Bearer ${readerB.accessToken}`)
      .send({
        text: 'Photos',
        attachments: Array.from({ length: 5 }, (_, i) => ({
          url: `https://example.com/img-${i}.jpg`,
        })),
      });
    expect(tooManyAttachments.status).toBe(400);

    // Reader B posts XSS text (followers audience), private note post, and 2 public posts for pagination
    const postFollowers = await request(app)
      .post('/api/v1/posts')
      .set('Origin', ORIGIN)
      .set('Authorization', `Bearer ${readerB.accessToken}`)
      .send({
        audience: 'followers',
        text: '<script>alert(99)</script>Reading a quiet Malayalam novel.',
        attachments: [{ url: '/assets/store/cozy-corner.svg', alt: 'Cozy corner' }],
      });
    expect(postFollowers.status).toBe(201);
    expect(postFollowers.body.data.post.text).not.toContain('<script>');
    expect(postFollowers.body.data.post.text).toContain('Reading a quiet Malayalam novel.');
    const followerPostId = postFollowers.body.data.post.id;

    const postPrivate = await request(app)
      .post('/api/v1/posts')
      .set('Origin', ORIGIN)
      .set('Authorization', `Bearer ${readerB.accessToken}`)
      .send({ audience: 'private', text: 'Private reading draft note' });
    expect(postPrivate.status).toBe(201);

    // Reader C (not following B) cannot read followers-only or private posts
    const forbiddenFollowerPost = await request(app)
      .get(`/api/v1/posts/${followerPostId}`)
      .set('Authorization', `Bearer ${readerC.accessToken}`);
    expect(forbiddenFollowerPost.status).toBe(403);

    const feedCExplore = await request(app)
      .get('/api/v1/feed?scope=explore')
      .set('Authorization', `Bearer ${readerC.accessToken}`);
    expect(feedCExplore.status).toBe(200);
    expect(feedCExplore.body.data.posts.some((p) => p.text?.includes('Private reading draft'))).toBe(
      false,
    );

    // Reader A reacts & switches reaction -> unique per user/post, saves, and comments cleanly
    const react1 = await request(app)
      .post(`/api/v1/posts/${followerPostId}/reactions`)
      .set('Origin', ORIGIN)
      .set('Authorization', `Bearer ${readerA.accessToken}`)
      .send({ type: 'like' });
    expect(react1.status).toBe(200);
    expect(react1.body.data.reactionsCount).toBe(1);

    const reactSwitch = await request(app)
      .post(`/api/v1/posts/${followerPostId}/reactions`)
      .set('Origin', ORIGIN)
      .set('Authorization', `Bearer ${readerA.accessToken}`)
      .send({ type: 'celebrate' });
    expect(reactSwitch.status).toBe(200);
    expect(reactSwitch.body.data.reactionsCount).toBe(1);
    expect(reactSwitch.body.data.reactionBreakdown.celebrate).toBe(1);

    const save1 = await request(app)
      .post(`/api/v1/posts/${followerPostId}/save`)
      .set('Origin', ORIGIN)
      .set('Authorization', `Bearer ${readerA.accessToken}`)
      .send({});
    expect(save1.status).toBe(200);
    expect(save1.body.data.savedByMe).toBe(true);

    const commentRes = await request(app)
      .post(`/api/v1/posts/${followerPostId}/comments`)
      .set('Origin', ORIGIN)
      .set('Authorization', `Bearer ${readerA.accessToken}`)
      .send({ text: '<img src=x onerror=alert(1)>Loved chapter 3!' });
    expect(commentRes.status).toBe(201);
    expect(commentRes.body.data.comment.text).not.toContain('<img');
    expect(commentRes.body.data.commentsCount).toBe(1);

    // Automated activity: Reader B publishes a review & finishes a cycle -> auto feed posts appear for Reader A
    const { book } = await createBook(readerB.accessToken, 'Automated Feed Book');
    const reviewRes = await request(app)
      .post(`/api/v1/books/${book.id}/reviews`)
      .set('Origin', ORIGIN)
      .set('Authorization', `Bearer ${readerB.accessToken}`)
      .send({ rating: 5, text: 'Wonderful atmosphere', containsSpoiler: true });
    expect(reviewRes.status).toBe(201);

    const addShelfRes = await request(app)
      .post('/api/v1/me/books')
      .set('Origin', ORIGIN)
      .set('Authorization', `Bearer ${readerB.accessToken}`)
      .send({ bookId: book.id, status: 'reading' });
    expect(addShelfRes.status).toBe(201);

    const cycleRes = await request(app)
      .post('/api/v1/reading/cycles')
      .set('Origin', ORIGIN)
      .set('Authorization', `Bearer ${readerB.accessToken}`)
      .send({ userBookId: addShelfRes.body.data.userBook.id, unit: 'page', total: 240 });
    expect(cycleRes.status).toBe(201);

    const finishRes = await request(app)
      .post(`/api/v1/reading/cycles/${cycleRes.body.data.cycle.id}/finish`)
      .set('Origin', ORIGIN)
      .set('Authorization', `Bearer ${readerB.accessToken}`)
      .send({});
    expect(finishRes.status).toBe(200);

    // Check cursor pagination on Reader A's following feed (total eligible B posts = followerPost + review + finished_book = 3)
    const page1 = await request(app)
      .get('/api/v1/feed?scope=following&limit=2')
      .set('Authorization', `Bearer ${readerA.accessToken}`);
    expect(page1.status).toBe(200);
    expect(page1.body.data.posts).toHaveLength(2);
    expect(page1.body.meta.pagination.hasMore).toBe(true);
    expect(page1.body.data.posts.some((p) => p.type === 'finished_book')).toBe(true);
    expect(page1.body.data.posts.some((p) => p.type === 'review')).toBe(true);
    // Spoiler text never leaked into automated activity post text
    const reviewPost = page1.body.data.posts.find((p) => p.type === 'review');
    expect(reviewPost.text).not.toContain('Wonderful atmosphere');

    const page2 = await request(app)
      .get(`/api/v1/feed?scope=following&limit=2&cursor=${page1.body.meta.pagination.nextCursor}`)
      .set('Authorization', `Bearer ${readerA.accessToken}`);
    expect(page2.status).toBe(200);
    expect(page2.body.data.posts).toHaveLength(1);
    expect(page2.body.meta.pagination.hasMore).toBe(false);

    // Suppress automated activity -> automated posts immediately disappear from Reader A's feed
    const suppressRes = await request(app)
      .patch('/api/v1/me/preferences')
      .set('Origin', ORIGIN)
      .set('Authorization', `Bearer ${readerB.accessToken}`)
      .send({ socialSettings: { suppressAutomatedActivity: true } });
    expect(suppressRes.status).toBe(200);

    const afterSuppress = await request(app)
      .get('/api/v1/feed?scope=following&limit=10')
      .set('Authorization', `Bearer ${readerA.accessToken}`);
    expect(afterSuppress.status).toBe(200);
    expect(afterSuppress.body.data.posts.every((p) => p.type === 'text')).toBe(true);
    expect(afterSuppress.body.data.posts).toHaveLength(1);
  });

  it('enforces report moderation hiding, mute & bidirectional block isolation across all paths, and prevents private leaks in public library visits & likes', async () => {
    const owner = await registerUser('owner', { profileVisibility: 'public' });
    const visitor = await registerUser('visitor', { profileVisibility: 'public' });
    const modRep2 = await registerUser('rep2', { profileVisibility: 'public' });
    const modRep3 = await registerUser('rep3', { profileVisibility: 'public' });

    // Owner creates two books: Public Book & Private Book
    const { book: pubBook, edition: pubEd } = await createBook(
      owner.accessToken,
      'Visible Public Shelf Book',
    );
    const { book: privBook, edition: privEd } = await createBook(
      owner.accessToken,
      'Hidden Private Book',
    );

    const ubPubRes = await request(app)
      .post('/api/v1/me/books')
      .set('Origin', ORIGIN)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ bookId: pubBook.id, selectedEditionId: pubEd.id, status: 'reading' });
    const ubPrivRes = await request(app)
      .post('/api/v1/me/books')
      .set('Origin', ORIGIN)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ bookId: privBook.id, selectedEditionId: privEd.id, status: 'reading' });
    expect(ubPubRes.status).toBe(201);
    expect(ubPrivRes.status).toBe(201);

    // Owner creates 1 public shelf + 1 private shelf
    const pubShelfRes = await request(app)
      .post('/api/v1/shelves')
      .set('Origin', ORIGIN)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ name: 'Public Showcase', visibility: 'public' });
    const privShelfRes = await request(app)
      .post('/api/v1/shelves')
      .set('Origin', ORIGIN)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ name: 'Secret Diary Shelf', visibility: 'private' });

    await request(app)
      .post(`/api/v1/shelves/${pubShelfRes.body.data.shelf.id}/books`)
      .set('Origin', ORIGIN)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ userBookId: ubPubRes.body.data.userBook.id });

    await request(app)
      .post(`/api/v1/shelves/${privShelfRes.body.data.shelf.id}/books`)
      .set('Origin', ORIGIN)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ userBookId: ubPrivRes.body.data.userBook.id });

    // Owner also records purchasePrice, active Loan, and private Note
    const libItemRes = await request(app)
      .post('/api/v1/library/items')
      .set('Origin', ORIGIN)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({
        editionId: pubEd.id,
        purchasePrice: 499,
        currency: 'INR',
      });
    expect(libItemRes.status).toBe(201);

    const createdItemId = libItemRes.body.data.item?.id ?? libItemRes.body.data.libraryItem?.id;
    const loanRes = await request(app)
      .post('/api/v1/library/loans')
      .set('Origin', ORIGIN)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({
        libraryItemId: createdItemId,
        borrowerAlias: 'Private Friend',
        borrowerContact: 'secret-phone-999@example.com',
      });
    expect(loanRes.status).toBe(201);

    const noteRes = await request(app)
      .post('/api/v1/notes')
      .set('Origin', ORIGIN)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({
        userBookId: ubPubRes.body.data.userBook.id,
        content: 'Top secret personal reading reflection',
      });
    expect(noteRes.status).toBe(201);

    // Owner seeds Virtual Library, makes default room public (containing both auto-placed books!), plus a private second room
    const defLibRes = await request(app)
      .get('/api/v1/virtual-library')
      .set('Authorization', `Bearer ${owner.accessToken}`);
    expect(defLibRes.status).toBe(200);
    const publicRoom = defLibRes.body.data.library;

    const makePubRoom = await request(app)
      .patch(`/api/v1/libraries/${publicRoom.id}`)
      .set('Origin', ORIGIN)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ expectedRevision: publicRoom.revision, visibility: 'public' });
    expect(makePubRoom.status).toBe(200);

    const privRoomRes = await request(app)
      .post('/api/v1/libraries')
      .set('Origin', ORIGIN)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ name: 'Private Attic', visibility: 'private' });
    expect(privRoomRes.status).toBe(201);

    // Visitor inspects owner's public library -> sees ONLY public room, public shelf, and pubBook! Zero private data!
    const visitRes = await request(app)
      .get(`/api/v1/users/${owner.user.id}/library`)
      .set('Authorization', `Bearer ${visitor.accessToken}`);
    expect(visitRes.status).toBe(200);
    const bodyText = JSON.stringify(visitRes.body);
    expect(visitRes.body.data.rooms).toHaveLength(1);
    expect(visitRes.body.data.publicShelves).toHaveLength(1);
    expect(visitRes.body.data.placements).toHaveLength(1);
    expect(visitRes.body.data.placements[0].book.title).toBe('Visible Public Shelf Book');
    expect(bodyText).not.toContain('Hidden Private Book');
    expect(bodyText).not.toContain('Private Attic');
    expect(bodyText).not.toContain('Secret Diary Shelf');
    expect(bodyText).not.toContain('499');
    expect(bodyText).not.toContain('secret-phone-999');
    expect(bodyText).not.toContain('Top secret personal reading reflection');

    // Visitor likes public room, blocked from liking private room
    const likePub = await request(app)
      .post(`/api/v1/libraries/${publicRoom.id}/like`)
      .set('Origin', ORIGIN)
      .set('Authorization', `Bearer ${visitor.accessToken}`)
      .send({});
    expect(likePub.status).toBe(200);
    expect(likePub.body.data.likesCount).toBe(1);

    const likePriv = await request(app)
      .post(`/api/v1/libraries/${privRoomRes.body.data.library.id}/like`)
      .set('Origin', ORIGIN)
      .set('Authorization', `Bearer ${visitor.accessToken}`)
      .send({});
    expect(likePriv.status).toBe(403);

    // Report auto-hide threshold (3 reports hide post from explore & owner feed queries for others)
    const spamPost = await request(app)
      .post('/api/v1/posts')
      .set('Origin', ORIGIN)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ audience: 'public', text: 'Spammy broadcast post' });
    const spamId = spamPost.body.data.post.id;

    for (const reporter of [visitor, modRep2, modRep3]) {
      const rep = await request(app)
        .post(`/api/v1/posts/${spamId}/report`)
        .set('Origin', ORIGIN)
        .set('Authorization', `Bearer ${reporter.accessToken}`)
        .send({ reason: 'spam' });
      expect(rep.status).toBe(201);
    }

    const exploreAfterMod = await request(app)
      .get('/api/v1/feed?scope=explore')
      .set('Authorization', `Bearer ${visitor.accessToken}`);
    expect(exploreAfterMod.body.data.posts.some((p) => p.id === spamId)).toBe(false);

    // Follow -> Block severs follow & hides all social + public library + review endpoints bidirectionally
    await request(app)
      .post(`/api/v1/users/${owner.user.id}/follow`)
      .set('Origin', ORIGIN)
      .set('Authorization', `Bearer ${visitor.accessToken}`)
      .send({});

    const cleanPost = await request(app)
      .post('/api/v1/posts')
      .set('Origin', ORIGIN)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ audience: 'public', text: 'Normal reader discussion' });
    const cleanPostId = cleanPost.body.data.post.id;

    // Mute test: visitor mutes owner -> post hidden in feed without blocking
    await request(app)
      .post('/api/v1/mutes')
      .set('Origin', ORIGIN)
      .set('Authorization', `Bearer ${visitor.accessToken}`)
      .send({ mutedUserId: owner.user.id });

    const mutedFeed = await request(app)
      .get('/api/v1/feed?scope=following')
      .set('Authorization', `Bearer ${visitor.accessToken}`);
    expect(mutedFeed.body.data.posts.some((p) => p.id === cleanPostId)).toBe(false);

    await request(app)
      .delete(`/api/v1/mutes/${owner.user.id}`)
      .set('Origin', ORIGIN)
      .set('Authorization', `Bearer ${visitor.accessToken}`);

    // Now visitor blocks owner -> severs follow & rejects post, follow, library, like, reviews bidirectionally
    const blockRes = await request(app)
      .post('/api/v1/blocks')
      .set('Origin', ORIGIN)
      .set('Authorization', `Bearer ${visitor.accessToken}`)
      .send({ blockedUserId: owner.user.id });
    expect(blockRes.status).toBe(201);

    expect(
      (
        await request(app)
          .get(`/api/v1/posts/${cleanPostId}`)
          .set('Authorization', `Bearer ${visitor.accessToken}`)
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .post(`/api/v1/users/${visitor.user.id}/follow`)
          .set('Origin', ORIGIN)
          .set('Authorization', `Bearer ${owner.accessToken}`)
          .send({})
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .get(`/api/v1/users/${owner.user.id}/library`)
          .set('Authorization', `Bearer ${visitor.accessToken}`)
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .post(`/api/v1/libraries/${publicRoom.id}/like`)
          .set('Origin', ORIGIN)
          .set('Authorization', `Bearer ${visitor.accessToken}`)
          .send({})
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .get(`/api/v1/users/${visitor.user.id}/reviews`)
          .set('Authorization', `Bearer ${owner.accessToken}`)
      ).status,
    ).toBe(403);
  });
});
