import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { connectDatabase, disconnectDatabase } from '../src/config/db.js';
import { parseEnv } from '../src/config/env.js';
import { createPaymentAdapter } from '../src/integrations/payment.adapter.js';
import { AiUsageDaily } from '../src/modules/ai/aiUsageDaily.model.js';
import { RefreshSession } from '../src/modules/auth/refreshSession.model.js';
import { BillingWebhookEvent } from '../src/modules/billing/billingWebhookEvent.model.js';
import { SubscriptionEntitlement } from '../src/modules/billing/subscriptionEntitlement.model.js';
import { Author } from '../src/modules/catalogue/author.model.js';
import { Book } from '../src/modules/catalogue/book.model.js';
import { BookEdition } from '../src/modules/catalogue/bookEdition.model.js';
import { Note } from '../src/modules/journal/note.model.js';
import { Quote } from '../src/modules/journal/quote.model.js';
import { ReadingCycle } from '../src/modules/reading/readingCycle.model.js';
import { Shelf } from '../src/modules/shelves/shelf.model.js';
import { UserBook } from '../src/modules/shelves/userBook.model.js';
import { CoinTransaction, UserWallet } from '../src/modules/store/coinTransaction.model.js';
import { LibraryTheme } from '../src/modules/store/libraryTheme.model.js';
import { UserInventory } from '../src/modules/store/userInventory.model.js';
import { User } from '../src/modules/users/user.model.js';
import { VirtualLibrary } from '../src/modules/virtualLibrary/virtualLibrary.model.js';

const ORIGIN = 'http://localhost:5173';
const WEBHOOK_SECRET = 'whsec_test_secret_32_characters_long';

const disabledEnv = parseEnv({
  ...process.env,
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  CORS_ORIGINS: ORIGIN,
  RATE_LIMIT_MAX: '500',
  JWT_ACCESS_SECRET: 'test-suite-jwt-access-secret-key-32-chars',
});

const sandboxEnv = parseEnv({
  ...process.env,
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  CORS_ORIGINS: ORIGIN,
  RATE_LIMIT_MAX: '500',
  JWT_ACCESS_SECRET: 'test-suite-jwt-access-secret-key-32-chars',
  AI_PROVIDER: 'openai_compatible',
  AI_API_KEY: 'sk-test-sandbox-key',
  AI_MODEL: 'gpt-4o-mini',
  AI_DAILY_REQUEST_LIMIT: '2',
  AI_DAILY_TOKEN_BUDGET: '5000',
  PAYMENT_PROVIDER: 'sandbox_hmac',
  PAYMENT_WEBHOOK_SECRET: WEBHOOK_SECRET,
  MONETIZATION_SANDBOX_ENABLED: 'true',
  AFFILIATE_TAG: 'readora-test-20',
});

describe('Step 26 Optional AI assistant, premium entitlements & sandbox billing (real test MongoDB)', () => {
  const capturedPrompts = [];
  const mockAiAdapter = {
    getStatus: () => ({
      enabled: true,
      provider: 'openai_compatible',
      model: 'gpt-4o-mini',
      dailyRequestLimit: 2,
      dailyTokenBudget: 5000,
      privacyNotice: 'Opt-in privacy notice.',
    }),
    generateStructured: async ({ systemPrompt, userPrompt }) => {
      capturedPrompts.push({ systemPrompt, userPrompt });
      return {
        text: 'Grounded summary based strictly on supplied notes and book metadata.',
        tokensUsed: 120,
        provider: 'openai_compatible',
        model: 'gpt-4o-mini',
      };
    },
  };

  const disabledApp = createApp({ envConfig: disabledEnv });
  const sandboxPaymentAdapter = createPaymentAdapter({ envConfig: sandboxEnv });
  const sandboxApp = createApp({
    envConfig: sandboxEnv,
    aiAdapter: mockAiAdapter,
    paymentAdapter: sandboxPaymentAdapter,
  });

  beforeAll(async () => {
    await connectDatabase(disabledEnv.MONGODB_TEST_URI);
  });

  beforeEach(async () => {
    capturedPrompts.length = 0;
    await Promise.all([
      User.deleteMany({}),
      RefreshSession.deleteMany({}),
      SubscriptionEntitlement.deleteMany({}),
      BillingWebhookEvent.deleteMany({}),
      AiUsageDaily.deleteMany({}),
      Book.deleteMany({}),
      Author.deleteMany({}),
      BookEdition.deleteMany({}),
      UserBook.deleteMany({}),
      Shelf.deleteMany({}),
      ReadingCycle.deleteMany({}),
      Note.deleteMany({}),
      Quote.deleteMany({}),
      LibraryTheme.deleteMany({}),
      UserInventory.deleteMany({}),
      UserWallet.deleteMany({}),
      CoinTransaction.deleteMany({}),
      VirtualLibrary.deleteMany({}),
    ]);
  });

  afterAll(async () => {
    await disconnectDatabase();
  });

  async function registerReader(app, suffix) {
    const res = await request(app)
      .post('/api/v1/auth/register')
      .set('Origin', ORIGIN)
      .send({
        email: `ai_${suffix}@example.com`,
        username: `ai_${suffix}`,
        password: 'ReaderPassword123!',
      });
    return { token: res.body.data.accessToken, user: res.body.data.user };
  }

  it('safely disables AI without key, blocks unauthorized free access to premium features, preserves free tier, and exposes disclosed affiliate links', async () => {
    const freeReader = await registerReader(disabledApp, 'free1');

    // Free tier remains completely open
    const shelvesRes = await request(disabledApp)
      .get('/api/v1/shelves')
      .set('Authorization', `Bearer ${freeReader.token}`);
    expect(shelvesRes.status).toBe(200);

    // Book detail exposes disclosed affiliate links
    const bookRes = await request(disabledApp)
      .post('/api/v1/books')
      .set('Authorization', `Bearer ${freeReader.token}`)
      .set('Origin', ORIGIN)
      .send({ title: 'Affiliate Novel', authors: ['Writer F'], pageCount: 240, source: 'open_library' });
    const bookId = bookRes.body.data.book.id;
    const detailRes = await request(disabledApp).get(`/api/v1/books/${bookId}`);
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.data.affiliateLinks[0].disclosed).toBe(true);
    expect(detailRes.body.data.affiliateLinks[0].disclosureText).toMatch(/commission/i);

    // Unentitled free user blocked from AI, Premium Insights, and Premium Theme
    const aiStatus = await request(disabledApp)
      .get('/api/v1/ai/status')
      .set('Authorization', `Bearer ${freeReader.token}`);
    expect(aiStatus.status).toBe(200);
    expect(aiStatus.body.data.adapter.enabled).toBe(false);
    expect(aiStatus.body.data.isPremium).toBe(false);

    const insightsBlocked = await request(disabledApp)
      .get('/api/v1/premium/reports/insights')
      .set('Authorization', `Bearer ${freeReader.token}`);
    expect(insightsBlocked.status).toBe(403);
    expect(insightsBlocked.body.error.code).toBe('PREMIUM_REQUIRED');

    const themePurchaseBlocked = await request(disabledApp)
      .post('/api/v1/store/purchase')
      .set('Authorization', `Bearer ${freeReader.token}`)
      .set('Origin', ORIGIN)
      .send({ itemType: 'theme', itemKey: 'royal_botanical', transactionKey: 'try_prem_theme_1' });
    expect(themePurchaseBlocked.status).toBe(403);
    expect(themePurchaseBlocked.body.error.code).toBe('PREMIUM_REQUIRED');

    // Sandbox checkout disabled cleanly when monetization unapproved
    const sandboxDisabled = await request(disabledApp)
      .post('/api/v1/billing/sandbox/checkout')
      .set('Authorization', `Bearer ${freeReader.token}`)
      .set('Origin', ORIGIN)
      .send({ planKey: 'premium_monthly' });
    expect(sandboxDisabled.status).toBe(503);
    expect(sandboxDisabled.body.error.code).toBe('BILLING_DISABLED');

    // Even if granted active entitlement directly, disabledApp rejects AI calls with 503 AI_DISABLED
    await SubscriptionEntitlement.create({
      userId: freeReader.user.id,
      tier: 'premium',
      status: 'active',
      planKey: 'premium_monthly',
      provider: 'admin_grant',
    });

    const aiDisabledCall = await request(disabledApp)
      .post('/api/v1/ai/reading-plan')
      .set('Authorization', `Bearer ${freeReader.token}`)
      .set('Origin', ORIGIN)
      .send({ targetDays: 7, targetMinutesPerDay: 20 });
    expect(aiDisabledCall.status).toBe(503);
    expect(aiDisabledCall.body.error.code).toBe('AI_DISABLED');
  });

  it('rejects forged webhooks, handles idempotent signed webhooks + sandbox checkout/cancel/refund, enforces AI opt-in, spoiler controls, citations & rate budget', async () => {
    const reader = await registerReader(sandboxApp, 'sbx1');

    // 1. Forged & missing signature webhooks must be rejected with 401
    const whBodyObj = {
      eventId: 'evt_checkout_1',
      eventType: 'checkout.completed',
      userId: reader.user.id,
      planKey: 'premium_monthly',
    };
    const forgedRes = await request(sandboxApp)
      .post('/api/v1/billing/webhooks')
      .set('x-readora-timestamp', String(Math.floor(Date.now() / 1000)))
      .set('x-readora-signature', '0'.repeat(64))
      .send(whBodyObj);
    expect(forgedRes.status).toBe(401);
    expect(forgedRes.body.error.code).toBe('INVALID_WEBHOOK_SIGNATURE');

    // 2. Valid signed webhook grants premium idempotently
    const ts = String(Math.floor(Date.now() / 1000));
    const rawStr = JSON.stringify(whBodyObj);
    const sig = sandboxPaymentAdapter.computeWebhookSignature(ts, rawStr);

    const whOk1 = await request(sandboxApp)
      .post('/api/v1/billing/webhooks')
      .set('Content-Type', 'application/json')
      .set('x-readora-timestamp', ts)
      .set('x-readora-signature', `v1=${sig}`)
      .send(rawStr);
    expect(whOk1.status).toBe(200);
    expect(whOk1.body.data.entitlement.active).toBe(true);
    expect(whOk1.body.data.idempotentReplay).toBe(false);

    // Replay returns idempotentReplay: true
    const whReplay = await request(sandboxApp)
      .post('/api/v1/billing/webhooks')
      .set('Content-Type', 'application/json')
      .set('x-readora-timestamp', ts)
      .set('x-readora-signature', sig)
      .send(rawStr);
    expect(whReplay.status).toBe(200);
    expect(whReplay.body.data.idempotentReplay).toBe(true);

    // Premium insights and Studio Virtual Library theme now succeed
    const insightsOk = await request(sandboxApp)
      .get('/api/v1/premium/reports/insights')
      .set('Authorization', `Bearer ${reader.token}`);
    expect(insightsOk.status).toBe(200);
    expect(insightsOk.body.data.tier).toBe('premium');

    const vlibRes = await request(sandboxApp)
      .get('/api/v1/virtual-library')
      .set('Authorization', `Bearer ${reader.token}`);
    const libId = vlibRes.body.data.library.id;
    const applyStudioTheme = await request(sandboxApp)
      .patch(`/api/v1/libraries/${libId}`)
      .set('Authorization', `Bearer ${reader.token}`)
      .set('Origin', ORIGIN)
      .send({ roomTheme: 'royal_botanical' });
    expect(applyStudioTheme.status).toBe(200);

    // 3. AI opt-in enforcement + spoiler isolation + citations + rate budget
    const bookRes = await request(sandboxApp)
      .post('/api/v1/books')
      .set('Authorization', `Bearer ${reader.token}`)
      .set('Origin', ORIGIN)
      .send({ title: 'Cipher Chronicles', authors: ['Writer S'], pageCount: 300, source: 'open_library' });
    const bookId = bookRes.body.data.book.id;
    const ubRes = await request(sandboxApp)
      .post('/api/v1/me/books')
      .set('Authorization', `Bearer ${reader.token}`)
      .set('Origin', ORIGIN)
      .send({ bookId, status: 'reading' });
    const userBookId = ubRes.body.data.userBook.id;

    const safeNoteRes = await request(sandboxApp)
      .post('/api/v1/notes')
      .set('Authorization', `Bearer ${reader.token}`)
      .set('Origin', ORIGIN)
      .send({ userBookId, title: 'Opening Motif', content: 'Safe atmospheric opening note', page: 12, tags: ['themes'] });
    expect(safeNoteRes.status).toBe(201);

    const spoilerNoteRes = await request(sandboxApp)
      .post('/api/v1/notes')
      .set('Authorization', `Bearer ${reader.token}`)
      .set('Origin', ORIGIN)
      .send({ userBookId, title: 'Final Twist', content: 'SECRET_ENDING_DO_NOT_LEAK', page: 280, tags: ['spoiler'] });
    expect(spoilerNoteRes.status).toBe(201);

    // Before opt-in -> 403 AI_OPT_IN_REQUIRED
    const blockedNoOptIn = await request(sandboxApp)
      .post('/api/v1/ai/discussions')
      .set('Authorization', `Bearer ${reader.token}`)
      .set('Origin', ORIGIN)
      .send({ bookId, question: 'What motifs appear in chapter 1?' });
    expect(blockedNoOptIn.status).toBe(403);
    expect(blockedNoOptIn.body.error.code).toBe('AI_OPT_IN_REQUIRED');

    // Opt in with notes context + strict spoiler shield
    await request(sandboxApp)
      .patch('/api/v1/ai/preferences')
      .set('Authorization', `Bearer ${reader.token}`)
      .set('Origin', ORIGIN)
      .send({ optInEnabled: true, allowUserNotesContext: true, hideSpoilers: true, acceptPrivacyNotice: true });

    const disc1 = await request(sandboxApp)
      .post('/api/v1/ai/discussions')
      .set('Authorization', `Bearer ${reader.token}`)
      .set('Origin', ORIGIN)
      .send({ bookId, question: 'Summarize themes from my early notes', spoilerMaxPercent: 0 });
    expect(disc1.status).toBe(200);
    expect(disc1.body.data.spoilerShieldApplied).toBe(true);
    expect(disc1.body.data.citations.some((c) => c.label.includes('Opening Motif'))).toBe(true);
    expect(disc1.body.data.citations.some((c) => c.label.includes('Final Twist'))).toBe(false);
    expect(capturedPrompts[0].userPrompt).not.toContain('SECRET_ENDING_DO_NOT_LEAK');

    // Second AI request succeeds; 3rd exceeds dailyRequestLimit=2 -> 429 AI_BUDGET_EXCEEDED
    const planOk = await request(sandboxApp)
      .post('/api/v1/ai/reading-plan')
      .set('Authorization', `Bearer ${reader.token}`)
      .set('Origin', ORIGIN)
      .send({ targetDays: 10, targetMinutesPerDay: 30 });
    expect(planOk.status).toBe(200);

    const budgetHit = await request(sandboxApp)
      .post('/api/v1/ai/reading-plan')
      .set('Authorization', `Bearer ${reader.token}`)
      .set('Origin', ORIGIN)
      .send({ targetDays: 10, targetMinutesPerDay: 30 });
    expect(budgetHit.status).toBe(429);
    expect(budgetHit.body.error.code).toBe('AI_BUDGET_EXCEEDED');

    // 4. Signed webhook refund revokes premium immediately; sandbox checkout + cancel works idempotently
    const refundObj = { eventId: 'evt_refund_1', eventType: 'charge.refunded', userId: reader.user.id };
    const refundRaw = JSON.stringify(refundObj);
    const refundSig = sandboxPaymentAdapter.computeWebhookSignature(ts, refundRaw);
    const whRefund = await request(sandboxApp)
      .post('/api/v1/billing/webhooks')
      .set('Content-Type', 'application/json')
      .set('x-readora-timestamp', ts)
      .set('x-readora-signature', refundSig)
      .send(refundRaw);
    expect(whRefund.status).toBe(200);
    expect(whRefund.body.data.entitlement.active).toBe(false);

    const revokedInsights = await request(sandboxApp)
      .get('/api/v1/premium/reports/insights')
      .set('Authorization', `Bearer ${reader.token}`);
    expect(revokedInsights.status).toBe(403);

    // Direct sandbox checkout & cancel
    const co1 = await request(sandboxApp)
      .post('/api/v1/billing/sandbox/checkout')
      .set('Authorization', `Bearer ${reader.token}`)
      .set('Origin', ORIGIN)
      .send({ planKey: 'premium_yearly', idempotencyKey: 'co_idemp_1' });
    expect(co1.status).toBe(201);
    expect(co1.body.data.entitlement.active).toBe(true);

    const cancelRes = await request(sandboxApp)
      .post('/api/v1/billing/cancel')
      .set('Authorization', `Bearer ${reader.token}`)
      .set('Origin', ORIGIN)
      .send({ immediate: true });
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.data.entitlement.active).toBe(false);
    expect(cancelRes.body.data.entitlement.status).toBe('cancelled');
  });
});
