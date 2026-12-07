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
import { Quote } from '../src/modules/journal/quote.model.js';
import { ReadingCycle } from '../src/modules/reading/readingCycle.model.js';
import { ReadingOutboxEvent } from '../src/modules/reading/readingOutbox.model.js';
import { ReadingSession } from '../src/modules/reading/readingSession.model.js';
import { Shelf } from '../src/modules/shelves/shelf.model.js';
import { ShelfItem } from '../src/modules/shelves/shelfItem.model.js';
import { UserBook } from '../src/modules/shelves/userBook.model.js';
import { User } from '../src/modules/users/user.model.js';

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
    ReadingSession.deleteMany({}),
    ReadingOutboxEvent.deleteMany({}),
    Note.deleteMany({}),
    Quote.deleteMany({}),
  ]);
}

describe('Step 11 journal, notes, quotes & export integration (real test MongoDB)', () => {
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

  it('supports private-default notes/quotes CRUD, XSS sanitization, excerpt limits, search, privacy isolation, and safe CSV/JSON export', async () => {
    const regA = await request(app).post('/api/v1/auth/register').send({
      email: 'journalA@example.com',
      username: 'journal_reader_a',
      password: 'ReaderPassword123!',
    });
    expect(regA.status).toBe(201);
    const tokenA = regA.body.data.accessToken;

    const regB = await request(app).post('/api/v1/auth/register').send({
      email: 'journalB@example.com',
      username: 'journal_reader_b',
      password: 'ReaderPassword123!',
    });
    expect(regB.status).toBe(201);
    const tokenB = regB.body.data.accessToken;

    // Create book + add to library + start cycle & manual session for User A
    const bookRes = await request(app)
      .post('/api/v1/books')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        title: 'ആടുജീവിതം',
        authors: ['Benyamin'],
        language: 'ml',
        pageCount: 240,
      });
    expect(bookRes.status).toBe(201);
    const bookId = bookRes.body.data.book.id;

    const ubRes = await request(app)
      .post('/api/v1/me/books')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ bookId, status: 'reading' });
    expect(ubRes.status).toBe(201);
    const userBookId = ubRes.body.data.userBook.id;

    const cycleRes = await request(app)
      .post('/api/v1/reading/cycles')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ bookId, currentPosition: 45 });
    expect(cycleRes.status).toBe(201);
    const cycleId = cycleRes.body.data.cycle.id;

    const manualStart = new Date(Date.now() - 40 * 60 * 1000).toISOString();
    const manualEnd = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const sessionRes = await request(app)
      .post('/api/v1/reading/sessions/manual')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        cycleId,
        startedAt: manualStart,
        endedAt: manualEnd,
        timezone: 'Asia/Kolkata',
      });
    expect(sessionRes.status).toBe(201);
    const sessionId = sessionRes.body.data.session.id;

    // 1. Create private note with XSS payload & formula prefix
    const createNoteRes = await request(app)
      .post('/api/v1/notes')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        userBookId,
        readingCycleId: cycleId,
        readingSessionId: sessionId,
        noteType: 'reflection',
        title: '<script>alert("xss")</script>Desert chapter reflection',
        content: '=CMD("calc") Opening reflection <img src=x onerror=alert(1)> about survival.',
        chapter: 'Chapter 2',
        page: 45,
        tags: ['malayalam', 'desert', 'Malayalam'],
      });
    expect(createNoteRes.status).toBe(201);
    const note = createNoteRes.body.data.note;
    expect(note.visibility).toBe('private');
    expect(note.title).toBe('Desert chapter reflection');
    expect(note.content).not.toContain('<script>');
    expect(note.content).not.toContain('<img');
    expect(note.content).not.toContain('onerror=');
    expect(note.tags).toEqual(['malayalam', 'desert']);
    expect(note.readingCycle.id).toBe(cycleId);
    expect(note.readingSession.id).toBe(sessionId);

    // 2. Reject oversized quote excerpt (> 600 chars) to prevent bulk copyrighted reproduction
    const longQuoteRes = await request(app)
      .post('/api/v1/quotes')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        userBookId,
        excerpt: 'A'.repeat(605),
      });
    expect(longQuoteRes.status).toBe(400);
    expect(longQuoteRes.body.error.code).toBe('EXCERPT_TOO_LONG');

    // 3. Create short permitted quote
    const createQuoteRes = await request(app)
      .post('/api/v1/quotes')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        userBookId,
        readingCycleId: cycleId,
        excerpt: 'നമ്മൾ അനുഭവിക്കാത്ത ജീവിതങ്ങളെല്ലാം നമുക്ക് വെറും കെട്ടുകഥകളാണ്.',
        personalNote: 'Strong reminder of empathy.',
        chapter: 'Chapter 3',
        page: 62,
        cardTheme: 'forest_ink',
        tags: ['empathy'],
      });
    expect(createQuoteRes.status).toBe(201);
    const quote = createQuoteRes.body.data.quote;
    expect(quote.visibility).toBe('private');
    expect(quote.cardTheme).toBe('forest_ink');

    // 4. Privacy isolation: User B blocked from private note/quote, list, and foreign ref
    const unauthNoteGet = await request(app)
      .get(`/api/v1/notes/${note.id}`)
      .set('Authorization', `Bearer ${tokenB}`);
    expect(unauthNoteGet.status).toBe(403);

    const unauthQuoteGet = await request(app)
      .get(`/api/v1/quotes/${quote.id}`)
      .set('Authorization', `Bearer ${tokenB}`);
    expect(unauthQuoteGet.status).toBe(403);

    const bNotesList = await request(app)
      .get('/api/v1/notes')
      .set('Authorization', `Bearer ${tokenB}`);
    expect(bNotesList.status).toBe(200);
    expect(bNotesList.body.data.notes).toHaveLength(0);

    const bForeignCreate = await request(app)
      .post('/api/v1/notes')
      .set('Authorization', `Bearer ${tokenB}`)
      .send({
        userBookId,
        content: 'Trying to attach to User A book',
      });
    expect(bForeignCreate.status).toBe(403);

    // 5. Make note shareable ('public'): User B can read, still blocked from editing/deleting
    const sharePatch = await request(app)
      .patch(`/api/v1/notes/${note.id}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ visibility: 'public', noteType: 'summary' });
    expect(sharePatch.status).toBe(200);
    expect(sharePatch.body.data.note.visibility).toBe('public');
    expect(sharePatch.body.data.note.noteType).toBe('summary');

    const bSharedRead = await request(app)
      .get(`/api/v1/notes/${note.id}`)
      .set('Authorization', `Bearer ${tokenB}`);
    expect(bSharedRead.status).toBe(200);

    const bMutateShared = await request(app)
      .patch(`/api/v1/notes/${note.id}`)
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ content: 'Tampered' });
    expect(bMutateShared.status).toBe(403);

    // 6. Search notes & quotes by Malayalam text, chapter, or tag
    const searchNotes = await request(app)
      .get('/api/v1/notes?q=Desert')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(searchNotes.status).toBe(200);
    expect(searchNotes.body.data.notes).toHaveLength(1);

    const searchQuotes = await request(app)
      .get('/api/v1/quotes?q=ജീവിതങ്ങളെല്ലാം')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(searchQuotes.status).toBe(200);
    expect(searchQuotes.body.data.quotes).toHaveLength(1);

    // 7. Export JSON & CSV with CSV formula neutralization
    const jsonExport = await request(app)
      .get('/api/v1/exports/journal?format=json')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(jsonExport.status).toBe(200);
    expect(jsonExport.body.data.notes).toHaveLength(1);
    expect(jsonExport.body.data.quotes).toHaveLength(1);

    const csvExport = await request(app)
      .get('/api/v1/exports/journal?format=csv')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(csvExport.status).toBe(200);
    expect(csvExport.headers['content-type']).toContain('text/csv');
    expect(csvExport.text).toContain("'=CMD");
    expect(csvExport.text).toContain('Strong reminder of empathy.');

    // User B export must never contain User A entries
    const bExport = await request(app)
      .get('/api/v1/exports/journal?format=json')
      .set('Authorization', `Bearer ${tokenB}`);
    expect(bExport.status).toBe(200);
    expect(bExport.body.data.notes).toHaveLength(0);
    expect(bExport.body.data.quotes).toHaveLength(0);

    // 8. Delete quote & note cleanly
    const delQuote = await request(app)
      .delete(`/api/v1/quotes/${quote.id}`)
      .set('Authorization', `Bearer ${tokenA}`);
    expect(delQuote.status).toBe(200);

    const delNote = await request(app)
      .delete(`/api/v1/notes/${note.id}`)
      .set('Authorization', `Bearer ${tokenA}`);
    expect(delNote.status).toBe(200);

    const afterDelete = await request(app)
      .get('/api/v1/notes')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(afterDelete.body.data.notes).toHaveLength(0);
  });
});
