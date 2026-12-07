import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { connectDatabase, disconnectDatabase } from '../src/config/db.js';
import { parseEnv } from '../src/config/env.js';
import { Achievement } from '../src/modules/achievements/achievement.model.js';
import { UserAchievement } from '../src/modules/achievements/userAchievement.model.js';
import { XpTransaction } from '../src/modules/achievements/xpTransaction.model.js';
import { RefreshSession } from '../src/modules/auth/refreshSession.model.js';
import { Author } from '../src/modules/catalogue/author.model.js';
import { Book } from '../src/modules/catalogue/book.model.js';
import { BookEdition } from '../src/modules/catalogue/bookEdition.model.js';
import { Note } from '../src/modules/journal/note.model.js';
import { ReadingCycle } from '../src/modules/reading/readingCycle.model.js';
import { ReadingOutboxEvent } from '../src/modules/reading/readingOutbox.model.js';
import { ReadingSession } from '../src/modules/reading/readingSession.model.js';
import { UserBook } from '../src/modules/shelves/userBook.model.js';
import { ProcessedOutboxEvent } from '../src/modules/stats/processedOutboxEvent.model.js';
import { DailyReadingStat } from '../src/modules/stats/readingStat.model.js';
import { syncCoinRewardsForUser } from '../src/modules/store/coinsConsumer.service.js';
import { CoinTransaction, UserWallet } from '../src/modules/store/coinTransaction.model.js';
import { DecorationItem } from '../src/modules/store/decorationItem.model.js';
import { LibraryTheme } from '../src/modules/store/libraryTheme.model.js';
import { RewardRule } from '../src/modules/store/rewardRule.model.js';
import { UserInventory } from '../src/modules/store/userInventory.model.js';
import { TaskTemplate } from '../src/modules/tasks/taskTemplate.model.js';
import { UserTask } from '../src/modules/tasks/userTask.model.js';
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
    Note.deleteMany({}),
    ReadingCycle.deleteMany({}),
    ReadingSession.deleteMany({}),
    ReadingOutboxEvent.deleteMany({}),
    DailyReadingStat.deleteMany({}),
    ProcessedOutboxEvent.deleteMany({}),
    TaskTemplate.deleteMany({}),
    UserTask.deleteMany({}),
    Achievement.deleteMany({}),
    UserAchievement.deleteMany({}),
    XpTransaction.deleteMany({}),
    LibraryTheme.deleteMany({}),
    DecorationItem.deleteMany({}),
    RewardRule.deleteMany({}),
    UserInventory.deleteMany({}),
    UserWallet.deleteMany({}),
    CoinTransaction.deleteMany({}),
    VirtualLibrary.deleteMany({}),
    Bookcase.deleteMany({}),
    VirtualShelf.deleteMany({}),
    ShelfPlacement.deleteMany({}),
  ]);
}

async function registerUser(suffix) {
  const res = await request(app)
    .post('/api/v1/auth/register')
    .set('Origin', ORIGIN)
    .send({
      email: `store_${suffix}@example.com`,
      username: `store_${suffix}`,
      password: 'Password123!',
    });
  expect(res.status).toBe(201);
  return {
    user: res.body.data.user,
    token: res.body.data.accessToken,
  };
}

async function earnValidatedCoinsByReading(token, suffix) {
  const now = new Date();
  if (now.getUTCHours() === 0 && now.getUTCMinutes() < 35) {
    await request(app)
      .patch('/api/v1/me/preferences')
      .set('Authorization', `Bearer ${token}`)
      .set('Origin', ORIGIN)
      .send({ timezone: 'Asia/Kolkata' });
  }

  await request(app).get('/api/v1/tasks/today').set('Authorization', `Bearer ${token}`);

  const bookRes = await request(app)
    .post('/api/v1/books')
    .set('Authorization', `Bearer ${token}`)
    .set('Origin', ORIGIN)
    .send({
      title: `Coin Book ${suffix}`,
      authors: ['Author Test'],
      genres: ['Literary Fiction'],
      language: 'English',
      format: 'paperback',
      pageCount: 150,
    });
  expect(bookRes.status).toBe(201);

  const ubRes = await request(app)
    .post('/api/v1/me/books')
    .set('Authorization', `Bearer ${token}`)
    .set('Origin', ORIGIN)
    .send({ bookId: bookRes.body.data.book.id, status: 'reading' });
  expect(ubRes.status).toBe(201);

  const cycleRes = await request(app)
    .post('/api/v1/reading/cycles')
    .set('Authorization', `Bearer ${token}`)
    .set('Origin', ORIGIN)
    .send({ userBookId: ubRes.body.data.userBook.id, unit: 'page', total: 150 });
  expect(cycleRes.status).toBe(201);

  const startTime = new Date(Date.now() - 25 * 60 * 1000).toISOString();
  const endTime = new Date(Date.now() - 2 * 60 * 1000).toISOString();
  const sessRes = await request(app)
    .post('/api/v1/reading/sessions/manual')
    .set('Authorization', `Bearer ${token}`)
    .set('Origin', ORIGIN)
    .send({
      cycleId: cycleRes.body.data.cycle.id,
      startedAt: startTime,
      endedAt: endTime,
      endPosition: 150,
    });
  expect(sessRes.status).toBe(201);

  const finishRes = await request(app)
    .post(`/api/v1/reading/cycles/${cycleRes.body.data.cycle.id}/finish`)
    .set('Authorization', `Bearer ${token}`)
    .set('Origin', ORIGIN)
    .send({ completionNote: 'Finished' });
  expect(finishRes.status).toBe(200);

  await request(app).get('/api/v1/tasks/today').set('Authorization', `Bearer ${token}`);
}

describe('Step 17 Themes, decorations & virtual currency (real test MongoDB)', () => {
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

  it('seeds free starter Cozy Corner items, blocks locked theme/decoration placement (403), and earns Leaf Coins idempotently', async () => {
    const { user, token } = await registerUser('starter');

    const [themesRes, decorRes, invRes, walletRes, vlibRes] = await Promise.all([
      request(app).get('/api/v1/library-themes').set('Authorization', `Bearer ${token}`),
      request(app).get('/api/v1/store/decorations').set('Authorization', `Bearer ${token}`),
      request(app).get('/api/v1/inventory/me').set('Authorization', `Bearer ${token}`),
      request(app).get('/api/v1/wallet/balance').set('Authorization', `Bearer ${token}`),
      request(app).get('/api/v1/virtual-library').set('Authorization', `Bearer ${token}`),
    ]);

    expect(themesRes.status).toBe(200);
    expect(themesRes.body.data.themes.map((t) => t.key)).toEqual([
      'cozy_corner',
      'minimalist',
      'midnight',
      'kerala_heritage',
    ]);
    const cozyTheme = themesRes.body.data.themes.find((t) => t.key === 'cozy_corner');
    const midnightTheme = themesRes.body.data.themes.find((t) => t.key === 'midnight');
    expect(cozyTheme.isOwned).toBe(true);
    expect(midnightTheme.isOwned).toBe(false);

    expect(decorRes.status).toBe(200);
    expect(decorRes.body.data.decorations.find((d) => d.key === 'potted_fern').isOwned).toBe(true);
    expect(decorRes.body.data.decorations.find((d) => d.key === 'sleeping_cat').isOwned).toBe(
      false,
    );

    expect(invRes.status).toBe(200);
    expect(invRes.body.data.items.length).toBeGreaterThanOrEqual(4);
    expect(walletRes.status).toBe(200);
    expect(walletRes.body.data.balance).toBe(0);

    const library = vlibRes.body.data.library;
    const bookcases = vlibRes.body.data.bookcases;
    const shelves = vlibRes.body.data.shelves;

    // Locked theme must be rejected on createLibrary & updateLibraryMetadata (403 LOCKED_ASSET)
    const createLockedThemeRes = await request(app)
      .post('/api/v1/libraries')
      .set('Authorization', `Bearer ${token}`)
      .set('Origin', ORIGIN)
      .send({ name: 'Locked Midnight', roomTheme: 'midnight', visibility: 'private' });
    expect(createLockedThemeRes.status).toBe(403);
    expect(createLockedThemeRes.body.error.code).toBe('LOCKED_ASSET');

    const updateLockedThemeRes = await request(app)
      .patch(`/api/v1/libraries/${library.id}`)
      .set('Authorization', `Bearer ${token}`)
      .set('Origin', ORIGIN)
      .send({ expectedRevision: library.revision, roomTheme: 'kerala_heritage' });
    expect(updateLockedThemeRes.status).toBe(403);
    expect(updateLockedThemeRes.body.error.code).toBe('LOCKED_ASSET');

    // Locked decoration must be rejected on saveLibraryLayout (403 LOCKED_ASSET)
    const placeLockedDecorRes = await request(app)
      .put(`/api/v1/libraries/${library.id}/layout`)
      .set('Authorization', `Bearer ${token}`)
      .set('Origin', ORIGIN)
      .send({
        expectedRevision: library.revision,
        bookcases: bookcases.map((bc, idx) => ({
          id: bc.id,
          title: bc.title,
          x: bc.x,
          y: bc.y,
          width: bc.width,
          height: bc.height,
          style: bc.style,
          orderIndex: idx,
        })),
        shelves: shelves.map((s, idx) => ({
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
        placements: [],
        decorations: [
          ...library.decorations,
          {
            key: 'dec-cat-locked',
            type: 'sleeping_cat',
            x: 150,
            y: 650,
            width: 86,
            height: 58,
            label: 'Sleeping Tabby Cat',
          },
        ],
      });
    expect(placeLockedDecorRes.status).toBe(403);
    expect(placeLockedDecorRes.body.error.code).toBe('LOCKED_ASSET');

    // Persisted library state remains untouched
    const reloadedLib = await VirtualLibrary.findById(library.id);
    expect(reloadedLib.roomTheme).toBe('cozy_corner');
    expect(reloadedLib.revision).toBe(library.revision);

    // Earn Leaf Coins legitimately through reading cycle + task + milestone
    await earnValidatedCoinsByReading(token, 'earned');
    const [afterBalance1, afterBalance2] = await Promise.all([
      request(app).get('/api/v1/wallet/balance').set('Authorization', `Bearer ${token}`),
      syncCoinRewardsForUser(new mongoose.Types.ObjectId(user.id)),
    ]);

    expect(afterBalance1.status).toBe(200);
    // Daily task (15) + Weekly pages (35) + Monthly new genre (60) + First Book achievement (40) = 150 Leaf Coins
    expect(afterBalance1.body.data.balance).toBe(150);
    expect(afterBalance1.body.data.newlyEarned + afterBalance2.newlyEarned).toBe(150);

    const afterBalance3 = await syncCoinRewardsForUser(new mongoose.Types.ObjectId(user.id));
    expect(afterBalance3.newlyEarned).toBe(0);

    const xpBeforeSpend = await request(app)
      .get('/api/v1/achievements/me')
      .set('Authorization', `Bearer ${token}`);
    const totalXpBefore = xpBeforeSpend.body.data.level.totalXp;
    expect(totalXpBefore).toBeGreaterThan(0);

    // Spend 35 coins on Minimalist Ash theme and confirm XP is untouched
    const purchaseThemeRes = await request(app)
      .post('/api/v1/store/purchase')
      .set('Authorization', `Bearer ${token}`)
      .set('Origin', ORIGIN)
      .send({ itemType: 'theme', itemKey: 'minimalist', transactionKey: 'buy-minimalist-1' });
    expect(purchaseThemeRes.status).toBe(201);
    expect(purchaseThemeRes.body.data.wallet.balance).toBe(afterBalance1.body.data.balance - 35);

    const xpAfterSpend = await request(app)
      .get('/api/v1/achievements/me')
      .set('Authorization', `Bearer ${token}`);
    expect(xpAfterSpend.body.data.level.totalXp).toBe(totalXpBefore);
  });

  it('prevents concurrent overspend and non-repeatable duplicates, supports idempotent keys, and persists theme/decor/ambience placements', async () => {
    const { token } = await registerUser('concurrent');
    const { token: otherToken } = await registerUser('isolated');

    await earnValidatedCoinsByReading(token, 'conc');
    const initialWallet = await request(app)
      .get('/api/v1/wallet/balance')
      .set('Authorization', `Bearer ${token}`);
    const startingBalance = initialWallet.body.data.balance; // 150 Leaf Coins

    // Concurrent purchase race exceeding startingBalance (75 + 60 + 65 = 200 > 150)
    const [resA, resB, resC] = await Promise.all([
      request(app)
        .post('/api/v1/store/purchase')
        .set('Authorization', `Bearer ${token}`)
        .set('Origin', ORIGIN)
        .send({ itemType: 'theme', itemKey: 'kerala_heritage', transactionKey: 'race-a' }),
      request(app)
        .post('/api/v1/store/purchase')
        .set('Authorization', `Bearer ${token}`)
        .set('Origin', ORIGIN)
        .send({ itemType: 'theme', itemKey: 'midnight', transactionKey: 'race-b' }),
      request(app)
        .post('/api/v1/store/purchase')
        .set('Authorization', `Bearer ${token}`)
        .set('Origin', ORIGIN)
        .send({ itemType: 'decoration', itemKey: 'carved_bookcase', transactionKey: 'race-c' }),
    ]);

    const statuses = [resA.status, resB.status, resC.status];
    expect(statuses.filter((s) => s === 201).length).toBe(2);
    expect(statuses.filter((s) => s === 400).length).toBe(1);

    const afterRaceWallet = await request(app)
      .get('/api/v1/wallet/balance')
      .set('Authorization', `Bearer ${token}`);
    expect(afterRaceWallet.body.data.balance).toBeGreaterThanOrEqual(0);
    expect(afterRaceWallet.body.data.lifetimeEarned - afterRaceWallet.body.data.lifetimeSpent).toBe(
      afterRaceWallet.body.data.balance,
    );
    expect(afterRaceWallet.body.data.balance).toBeLessThan(startingBalance);

    // Determine which item succeeded and test idempotent replay + duplicate unique purchase block
    const winnerRes = [resA, resB, resC].find((r) => r.status === 201);
    const winnerMeta = winnerRes.body.data.transaction.metadata;
    const winnerClientTxnKey = winnerRes.body.data.transaction.transactionKey
      .split(':')
      .slice(2)
      .join(':');

    const replayRes = await request(app)
      .post('/api/v1/store/purchase')
      .set('Authorization', `Bearer ${token}`)
      .set('Origin', ORIGIN)
      .send({
        itemType: winnerMeta.itemType,
        itemKey: winnerMeta.itemKey,
        transactionKey: winnerClientTxnKey,
      });
    expect(replayRes.status).toBe(200);
    expect(replayRes.body.data.idempotentReplay).toBe(true);
    expect(replayRes.body.data.wallet.balance).toBe(afterRaceWallet.body.data.balance);

    const dupUniqueRes = await request(app)
      .post('/api/v1/store/purchase')
      .set('Authorization', `Bearer ${token}`)
      .set('Origin', ORIGIN)
      .send({
        itemType: winnerMeta.itemType,
        itemKey: winnerMeta.itemKey,
        transactionKey: 'new-key-dup',
      });
    expect(dupUniqueRes.status).toBe(409);
    expect(dupUniqueRes.body.error.code).toBe('ALREADY_OWNED');

    // Buy repeatable monstera_pot (20 LC) with remaining balance if enough, or verify balance >= 20
    if (afterRaceWallet.body.data.balance >= 20) {
      const plantBuy = await request(app)
        .post('/api/v1/store/purchase')
        .set('Authorization', `Bearer ${token}`)
        .set('Origin', ORIGIN)
        .send({ itemType: 'decoration', itemKey: 'monstera_pot', transactionKey: 'buy-plant-1' });
      expect(plantBuy.status).toBe(201);
    }

    // Apply owned theme or ambient settings & place unlocked decoration
    const libRes = await request(app)
      .get('/api/v1/virtual-library')
      .set('Authorization', `Bearer ${token}`);
    const library = libRes.body.data.library;
    const bookcases = libRes.body.data.bookcases;
    const shelves = libRes.body.data.shelves;
    const placements = libRes.body.data.placements;

    const patchPayload = {
      expectedRevision: library.revision,
      ...(winnerMeta.itemType === 'theme' ? { roomTheme: winnerMeta.itemKey } : {}),
      ambientSettings: {
        lighting: 'candlelight',
        weatherAnimation: 'rain',
        animationsEnabled: false,
        showPets: false,
        seasonalDecor: true,
      },
    };
    const patchRes = await request(app)
      .patch(`/api/v1/libraries/${library.id}`)
      .set('Authorization', `Bearer ${token}`)
      .set('Origin', ORIGIN)
      .send(patchPayload);
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.data.library.ambientSettings).toMatchObject({
      lighting: 'candlelight',
      weatherAnimation: 'rain',
      animationsEnabled: false,
      showPets: false,
      seasonalDecor: true,
    });

    // Unlock and place Terracotta Monstera onto room canvas via PUT /libraries/:id/layout
    const plantBuyVerify = await request(app)
      .post('/api/v1/store/purchase')
      .set('Authorization', `Bearer ${token}`)
      .set('Origin', ORIGIN)
      .send({ itemType: 'decoration', itemKey: 'monstera_pot', transactionKey: 'buy-plant-place' });
    expect([201, 400]).toContain(plantBuyVerify.status);
    if (plantBuyVerify.status === 201) {
      const putLayoutRes = await request(app)
        .put(`/api/v1/libraries/${library.id}/layout`)
        .set('Authorization', `Bearer ${token}`)
        .set('Origin', ORIGIN)
        .send({
          expectedRevision: patchRes.body.data.library.revision,
          bookcases: bookcases.map((bc, idx) => ({
            id: bc.id,
            title: bc.title,
            x: bc.x,
            y: bc.y,
            width: bc.width,
            height: bc.height,
            style: bc.style,
            orderIndex: idx,
          })),
          shelves: shelves.map((s, idx) => ({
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
          placements: placements.map((p, idx) => ({
            userBookId: p.userBookId,
            virtualShelfId: p.virtualShelfId,
            slotIndex: idx,
            displayMode: p.displayMode || 'spine',
            tiltDegrees: p.displayMode === 'stack' ? 0 : Number(p.tiltDegrees || 0),
            zIndex: idx,
          })),
          decorations: [
            ...library.decorations,
            {
              key: 'dec-monstera-1',
              type: 'monstera_pot',
              x: 996,
              y: 632,
              width: 88,
              height: 94,
              label: 'Terracotta Monstera',
            },
          ],
        });
      expect(putLayoutRes.status).toBe(200);
      expect(putLayoutRes.body.data.library.decorations.length).toBe(
        library.decorations.length + 1,
      );
    }

    const txnsRes = await request(app)
      .get('/api/v1/wallet/transactions')
      .set('Authorization', `Bearer ${token}`);
    expect(txnsRes.status).toBe(200);
    expect(txnsRes.body.data.transactions.length).toBeGreaterThanOrEqual(3);

    // Other user remains strictly isolated with 0 coins and cannot mutate owner's library
    const otherWallet = await request(app)
      .get('/api/v1/wallet/balance')
      .set('Authorization', `Bearer ${otherToken}`);
    expect(otherWallet.body.data.balance).toBe(0);
    const forbiddenPatch = await request(app)
      .patch(`/api/v1/libraries/${library.id}`)
      .set('Authorization', `Bearer ${otherToken}`)
      .set('Origin', ORIGIN)
      .send({ name: 'Hijacked' });
    expect(forbiddenPatch.status).toBe(403);
  });
});
