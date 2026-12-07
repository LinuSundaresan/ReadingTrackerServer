import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { connectDatabase, disconnectDatabase } from '../src/config/db.js';
import { parseEnv } from '../src/config/env.js';
import { RefreshSession } from '../src/modules/auth/refreshSession.model.js';
import { Author } from '../src/modules/catalogue/author.model.js';
import { Book } from '../src/modules/catalogue/book.model.js';
import { BookEdition } from '../src/modules/catalogue/bookEdition.model.js';
import { LibraryItem } from '../src/modules/physicalLibrary/libraryItem.model.js';
import { Loan } from '../src/modules/physicalLibrary/loan.model.js';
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
    LibraryItem.deleteMany({}),
    Loan.deleteMany({}),
  ]);
}

describe('Step 06 physical library copies and lending (real test MongoDB)', () => {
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

  it('tracks multiple copies per edition independently, prevents double lending, protects borrowerContact, groups spend by currency, and keeps UserBook.status untouched on return', async () => {
    const regA = await request(app).post('/api/v1/auth/register').send({
      email: 'physA@example.com',
      username: 'phys_reader_a',
      password: 'ReaderPassword123!',
    });
    expect(regA.status).toBe(201);
    const tokenA = regA.body.data.accessToken;

    const regB = await request(app).post('/api/v1/auth/register').send({
      email: 'physB@example.com',
      username: 'phys_reader_b',
      password: 'ReaderPassword123!',
    });
    expect(regB.status).toBe(201);
    const tokenB = regB.body.data.accessToken;

    // Create a catalogue book & edition, and add it to User A's digital reading library
    const createBookRes = await request(app)
      .post('/api/v1/books')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        title: 'Randamoozham',
        authors: ['M. T. Vasudevan Nair'],
        language: 'ml',
        publisher: 'Current Books',
        format: 'hardcover',
      });
    expect(createBookRes.status).toBe(201);
    const bookId = createBookRes.body.data.book.id;
    const editionId = createBookRes.body.data.edition.id;

    const addUserBookRes = await request(app)
      .post('/api/v1/me/books')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ bookId, selectedEditionId: editionId, status: 'reading' });
    expect(addUserBookRes.status).toBe(201);

    // Create two physical copies of the same edition in different currencies + one wishlist item
    const copy1Res = await request(app)
      .post('/api/v1/library/items')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        editionId,
        ownershipType: 'owned',
        copyLabel: 'Signed Hardcover',
        condition: 'like_new',
        purchasePrice: 550,
        currency: 'INR',
        seller: 'DC Books Kochi',
        physicalLocation: 'Shelf A1',
        barcode: '9788126400010',
      });
    expect(copy1Res.status).toBe(201);
    const copy1Id = copy1Res.body.data.item.id;

    const copy2Res = await request(app)
      .post('/api/v1/library/items')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        editionId,
        ownershipType: 'owned',
        copyLabel: 'Reading Copy',
        condition: 'good',
        purchasePrice: 14.5,
        currency: 'USD',
        physicalLocation: 'Desk',
      });
    expect(copy2Res.status).toBe(201);
    const copy2Id = copy2Res.body.data.item.id;

    const wishlistRes = await request(app)
      .post('/api/v1/library/items')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        editionId,
        ownershipType: 'wishlist',
        copyLabel: 'Collector Edition',
      });
    expect(wishlistRes.status).toBe(201);
    const wishlistId = wishlistRes.body.data.item.id;

    // Collection summary groups spend by currency cleanly
    const listItemsRes = await request(app)
      .get('/api/v1/library/items')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(listItemsRes.status).toBe(200);
    expect(listItemsRes.body.data.items).toHaveLength(3);
    expect(listItemsRes.body.data.summary.counts).toMatchObject({
      totalCopies: 3,
      owned: 2,
      borrowed: 0,
      wishlist: 1,
      activeLoans: 0,
    });
    expect(listItemsRes.body.data.summary.spendByCurrency).toEqual(
      expect.arrayContaining([
        { currency: 'INR', totalSpend: 550, itemCount: 1 },
        { currency: 'USD', totalSpend: 14.5, itemCount: 1 },
      ]),
    );

    // Lend Copy 1 with private borrowerContact and overdue dueDate
    const overdueIso = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();
    const loan1Res = await request(app)
      .post('/api/v1/library/loans')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        libraryItemId: copy1Id,
        borrowerAlias: 'Ananya',
        borrowerContact: '+91-9876543210',
        dueDate: overdueIso,
        reminderEnabled: true,
      });
    expect(loan1Res.status).toBe(201);
    const loan1Id = loan1Res.body.data.loan.id;
    expect(loan1Res.body.data.loan.borrowerContact).toBeUndefined();
    expect(loan1Res.body.data.loan.hasPrivateContact).toBe(true);

    // Double lending Copy 1 must fail with 409 COPY_ALREADY_LENT
    const doubleLoanRes = await request(app)
      .post('/api/v1/library/loans')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        libraryItemId: copy1Id,
        borrowerAlias: 'Karthik',
      });
    expect(doubleLoanRes.status).toBe(409);
    expect(doubleLoanRes.body.error.code).toBe('COPY_ALREADY_LENT');

    // Lending a wishlist copy must fail
    const wishlistLoanRes = await request(app)
      .post('/api/v1/library/loans')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        libraryItemId: wishlistId,
        borrowerAlias: 'Karthik',
      });
    expect(wishlistLoanRes.status).toBe(400);
    expect(wishlistLoanRes.body.error.code).toBe('CANNOT_LEND_WISHLIST');

    // Copy 2 remains independently lendable
    const loan2Res = await request(app)
      .post('/api/v1/library/loans')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        libraryItemId: copy2Id,
        borrowerAlias: 'Rohan',
        dueDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
      });
    expect(loan2Res.status).toBe(201);

    // List endpoints must not leak private borrowerContact
    const listLoansRes = await request(app)
      .get('/api/v1/library/loans?status=active')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(listLoansRes.status).toBe(200);
    expect(listLoansRes.body.data.loans).toHaveLength(2);
    for (const loan of listLoansRes.body.data.loans) {
      expect(loan.borrowerContact).toBeUndefined();
    }

    const overdueLoansRes = await request(app)
      .get('/api/v1/library/loans?status=overdue')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(overdueLoansRes.status).toBe(200);
    expect(overdueLoansRes.body.data.loans).toHaveLength(1);
    expect(overdueLoansRes.body.data.loans[0].id).toBe(loan1Id);

    // Owner-only detail endpoint reveals private contact
    const loanDetailA = await request(app)
      .get(`/api/v1/library/loans/${loan1Id}`)
      .set('Authorization', `Bearer ${tokenA}`);
    expect(loanDetailA.status).toBe(200);
    expect(loanDetailA.body.data.loan.borrowerContact).toBe('+91-9876543210');

    // Cross-user isolation check
    const crossItemGet = await request(app)
      .get(`/api/v1/library/items/${copy1Id}`)
      .set('Authorization', `Bearer ${tokenB}`);
    expect(crossItemGet.status).toBe(403);

    const crossLoanGet = await request(app)
      .get(`/api/v1/library/loans/${loan1Id}`)
      .set('Authorization', `Bearer ${tokenB}`);
    expect(crossLoanGet.status).toBe(403);

    // Deleting Copy 1 while on loan must fail
    const blockedDeleteRes = await request(app)
      .delete(`/api/v1/library/items/${copy1Id}`)
      .set('Authorization', `Bearer ${tokenA}`);
    expect(blockedDeleteRes.status).toBe(409);

    // Returning Copy 1 marks loan returned, leaves Copy 2 active, and preserves UserBook.status
    const returnRes = await request(app)
      .post(`/api/v1/library/loans/${loan1Id}/return`)
      .set('Authorization', `Bearer ${tokenA}`);
    expect(returnRes.status).toBe(200);
    expect(returnRes.body.data.loan.isActive).toBe(false);
    expect(returnRes.body.data.loan.returnedAt).toBeTruthy();

    const returnedFilterRes = await request(app)
      .get('/api/v1/library/loans?status=returned')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(returnedFilterRes.status).toBe(200);
    expect(returnedFilterRes.body.data.loans).toHaveLength(1);
    expect(returnedFilterRes.body.data.loans[0].id).toBe(loan1Id);

    const myBooksAfterReturn = await request(app)
      .get('/api/v1/me/books')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(myBooksAfterReturn.status).toBe(200);
    expect(myBooksAfterReturn.body.data.items[0].status).toBe('reading');
  });
});
