import { AppError } from '../../shared/utils/errors.js';
import { assertUserHasPremium, createBillingService } from '../billing/billing.service.js';
import { SubscriptionEntitlement, isEntitlementActive } from '../billing/subscriptionEntitlement.model.js';
import { Book } from '../catalogue/book.model.js';
import { Note } from '../journal/note.model.js';
import { Quote } from '../journal/quote.model.js';
import { ReadingCycle } from '../reading/readingCycle.model.js';
import { DailyReadingStat } from '../stats/readingStat.model.js';
import { User } from '../users/user.model.js';
import { AiUsageDaily } from './aiUsageDaily.model.js';

function getUtcDateKey(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

function isSpoilerTaggedNote(noteDoc) {
  const tags = Array.isArray(noteDoc?.tags) ? noteDoc.tags : [];
  return tags.some((t) => {
    const lower = String(t).toLowerCase();
    return lower === 'spoiler' || lower === 'spoilers';
  });
}

function filterNotesBySpoilerCeiling(notes, { hideSpoilers, spoilerMaxPercent = 100, bookPageCount = null }) {
  return (notes || []).filter((n) => {
    if (hideSpoilers && isSpoilerTaggedNote(n)) {
      return false;
    }
    if (spoilerMaxPercent < 100) {
      if (isSpoilerTaggedNote(n)) return false;
      if (
        typeof n.page === 'number' &&
        typeof bookPageCount === 'number' &&
        bookPageCount > 0 &&
        n.page > Math.floor((spoilerMaxPercent / 100) * bookPageCount)
      ) {
        return false;
      }
    }
    return true;
  });
}

export function createAiService({ aiAdapter, paymentAdapter }) {
  const billingHelper = createBillingService({ paymentAdapter });

  async function reserveDailyQuota(userId) {
    const status = aiAdapter.getStatus();
    if (!status.enabled) {
      throw new AppError(
        503,
        'AI_DISABLED',
        'AI assistant is safely disabled because no AI provider key is configured.',
      );
    }

    const dateUtc = getUtcDateKey();
    const usage = await AiUsageDaily.findOneAndUpdate(
      { userId, dateUtc },
      { $setOnInsert: { userId, dateUtc, requestsCount: 0, tokensUsed: 0 } },
      { upsert: true, returnDocument: 'after' },
    );

    if (usage.tokensUsed >= status.dailyTokenBudget) {
      throw new AppError(
        429,
        'AI_BUDGET_EXCEEDED',
        `Daily AI token budget (${status.dailyTokenBudget}) reached. Try again tomorrow UTC.`,
      );
    }

    const incremented = await AiUsageDaily.findOneAndUpdate(
      {
        userId,
        dateUtc,
        requestsCount: { $lt: status.dailyRequestLimit },
      },
      { $inc: { requestsCount: 1 } },
      { returnDocument: 'after' },
    );

    if (!incremented) {
      throw new AppError(
        429,
        'AI_BUDGET_EXCEEDED',
        `Daily AI request limit (${status.dailyRequestLimit}) reached. Try again tomorrow UTC.`,
      );
    }

    return { dateUtc, usageDoc: incremented, limits: status };
  }

  async function recordTokensUsed(userId, dateUtc, tokensUsed) {
    await AiUsageDaily.updateOne(
      { userId, dateUtc },
      { $inc: { tokensUsed: Math.max(0, Number(tokensUsed || 0)) } },
    );
  }

  async function getAiStatus(userId) {
    const dateUtc = getUtcDateKey();
    const [user, entitlementDoc, usageDoc, billingSummary] = await Promise.all([
      User.findById(userId).select('aiSettings'),
      SubscriptionEntitlement.findOne({ userId }),
      AiUsageDaily.findOne({ userId, dateUtc }),
      billingHelper.getEntitlementSummary(userId),
    ]);

    const adapterStatus = aiAdapter.getStatus();
    const isPremium = isEntitlementActive(entitlementDoc);

    return {
      adapter: adapterStatus,
      isPremium,
      tier: billingSummary.tier,
      aiSettings: {
        optInEnabled: Boolean(user?.aiSettings?.optInEnabled ?? false),
        allowUserNotesContext: Boolean(user?.aiSettings?.allowUserNotesContext ?? false),
        allowMetadataContext: Boolean(user?.aiSettings?.allowMetadataContext ?? true),
        hideSpoilers: Boolean(user?.aiSettings?.hideSpoilers ?? true),
        privacyAcceptedAt: user?.aiSettings?.privacyAcceptedAt
          ? new Date(user.aiSettings.privacyAcceptedAt).toISOString()
          : null,
      },
      quota: {
        dateUtc,
        requestsUsed: Number(usageDoc?.requestsCount || 0),
        dailyRequestLimit: adapterStatus.dailyRequestLimit,
        tokensUsed: Number(usageDoc?.tokensUsed || 0),
        dailyTokenBudget: adapterStatus.dailyTokenBudget,
      },
    };
  }

  async function updateAiPreferences(userId, payload) {
    const user = await User.findById(userId);
    if (!user) {
      throw new AppError(404, 'NOT_FOUND', 'User not found.');
    }

    const prev = user.aiSettings || {};
    const nextOptIn = payload.optInEnabled ?? Boolean(prev.optInEnabled);
    user.aiSettings = {
      optInEnabled: nextOptIn,
      allowUserNotesContext: payload.allowUserNotesContext ?? Boolean(prev.allowUserNotesContext),
      allowMetadataContext: payload.allowMetadataContext ?? Boolean(prev.allowMetadataContext ?? true),
      hideSpoilers: payload.hideSpoilers ?? Boolean(prev.hideSpoilers ?? true),
      privacyAcceptedAt:
        payload.acceptPrivacyNotice || (nextOptIn && !prev.privacyAcceptedAt)
          ? new Date()
          : prev.privacyAcceptedAt || null,
    };
    await user.save();

    return getAiStatus(userId);
  }

  async function assertOptInAndKeyAndPremium(userId, featureName) {
    await assertUserHasPremium(userId, featureName);

    const status = aiAdapter.getStatus();
    if (!status.enabled) {
      throw new AppError(
        503,
        'AI_DISABLED',
        'AI assistant is safely disabled because no AI provider API key is configured.',
      );
    }

    const user = await User.findById(userId).select('aiSettings');
    if (!user?.aiSettings?.optInEnabled) {
      throw new AppError(
        403,
        'AI_OPT_IN_REQUIRED',
        'Enable the explicit AI privacy opt-in toggle before invoking the AI assistant.',
      );
    }
    return user;
  }

  async function generateReadingPlan(userId, payload) {
    const user = await assertOptInAndKeyAndPremium(userId, 'AI Reading Planner');
    const reservation = await reserveDailyQuota(userId);

    const activeCycles = await ReadingCycle.find({
      userId,
      isActive: true,
      ...(payload.focusBookId ? { bookId: payload.focusBookId } : {}),
    }).limit(6);

    const bookIds = Array.from(new Set(activeCycles.map((c) => String(c.bookId))));
    const books = bookIds.length ? await Book.find({ _id: { $in: bookIds } }).populate('authors') : [];
    const bookMap = new Map(books.map((b) => [String(b._id), b]));

    const citations = [];
    const cycleContext = activeCycles.map((c) => {
      const b = bookMap.get(String(c.bookId));
      if (b) {
        citations.push({
          type: 'book_metadata',
          id: String(b._id),
          label: `Book metadata: ${b.title}`,
        });
      }
      return {
        title: b?.title || 'Untitled Book',
        authors: (b?.authors || []).map((a) => a.name),
        unit: c.unit,
        currentPosition: c.currentPosition,
        total: c.total ?? null,
      };
    });

    let notesContext = [];
    if (user.aiSettings.allowUserNotesContext && bookIds.length) {
      const rawNotes = await Note.find({
        userId,
        bookId: { $in: bookIds },
      })
        .sort({ createdAt: -1 })
        .limit(10);
      const safeNotes = filterNotesBySpoilerCeiling(rawNotes, {
        hideSpoilers: Boolean(user.aiSettings.hideSpoilers),
        spoilerMaxPercent: user.aiSettings.hideSpoilers ? 0 : 100,
      }).slice(0, 5);
      notesContext = safeNotes.map((n) => {
        citations.push({
          type: 'user_note',
          id: String(n._id),
          label: `Your note: ${n.title || 'Reading reflection'}`,
        });
        return { title: n.title || 'Note', excerpt: String(n.content || '').slice(0, 220) };
      });
    }

    const systemPrompt = [
      'You are Readora Reading Planner.',
      'Rules: Only reference the supplied cycle metadata and user notes.',
      'Never invent book facts, plot points, chapters, or external references.',
      'If context is insufficient, state "Insufficient source notes or metadata to verify."',
    ].join(' ');

    const userPrompt = JSON.stringify({
      targetDays: payload.targetDays,
      targetMinutesPerDay: payload.targetMinutesPerDay,
      userGoalNote: payload.userNotesPrompt || null,
      activeCycles: cycleContext,
      userNotes: notesContext,
    });

    const aiRes = await aiAdapter.generateStructured({ systemPrompt, userPrompt, maxTokens: 600 });
    await recordTokensUsed(userId, reservation.dateUtc, aiRes.tokensUsed);

    const updatedStatus = await getAiStatus(userId);
    return {
      planText: aiRes.text,
      citations,
      groundingNotice:
        'Generated only from your active reading cycles, permitted catalog metadata, and opted-in non-spoiler notes. No external facts invented.',
      tokensUsed: aiRes.tokensUsed,
      quota: updatedStatus.quota,
    };
  }

  async function generateBookDiscussion(userId, payload) {
    const user = await assertOptInAndKeyAndPremium(userId, 'AI Book Discussions');
    const reservation = await reserveDailyQuota(userId);

    const book = await Book.findById(payload.bookId).populate('authors');
    if (!book || book.reviewStatus === 'rejected') {
      throw new AppError(404, 'NOT_FOUND', 'Book was not found.');
    }
    if (book.reviewStatus === 'pending_review' && String(book.createdBy) !== String(userId)) {
      throw new AppError(404, 'NOT_FOUND', 'Book was not found.');
    }

    const hideSpoilers = Boolean(user.aiSettings.hideSpoilers);
    const spoilerMaxPercent =
      payload.spoilerMaxPercent !== undefined
        ? payload.spoilerMaxPercent
        : hideSpoilers
          ? 0
          : 100;

    const citations = [];
    const metadataAllowed = Boolean(user.aiSettings.allowMetadataContext);
    if (metadataAllowed) {
      citations.push({
        type: 'book_metadata',
        id: String(book._id),
        label: `Book metadata: ${book.title}`,
      });
    }

    let userNotes = [];
    let userQuotes = [];
    if (payload.includeMyNotes && user.aiSettings.allowUserNotesContext) {
      const [rawNotesDocs, quoteDocs] = await Promise.all([
        Note.find({ userId, bookId: book._id }).sort({ createdAt: -1 }).limit(12),
        Quote.find({ userId, bookId: book._id }).sort({ createdAt: -1 }).limit(5),
      ]);

      const safeNotes = filterNotesBySpoilerCeiling(rawNotesDocs, {
        hideSpoilers,
        spoilerMaxPercent,
        bookPageCount: book.pageCount,
      }).slice(0, 8);

      userNotes = safeNotes.map((n) => {
        citations.push({
          type: 'user_note',
          id: String(n._id),
          label: `Your note: ${n.title || 'Untitled note'}`,
        });
        return { title: n.title || 'Note', content: String(n.content || '').slice(0, 320) };
      });
      userQuotes = quoteDocs.map((q) => {
        citations.push({
          type: 'user_quote',
          id: String(q._id),
          label: `Your quote${q.pageNumber ? ` (p.${q.pageNumber})` : ''}`,
        });
        return { excerpt: q.excerpt, pageNumber: q.pageNumber ?? null };
      });
    }

    const systemPrompt = [
      'You are Readora Spoiler-Safe Reading Companion.',
      `Spoiler ceiling: ${hideSpoilers ? 'STRICT_NO_SPOILERS' : `${spoilerMaxPercent}%`}.`,
      'Rules: Base every statement strictly on the provided user notes, quotes, and permitted metadata.',
      'Do NOT invent plot details or facts not present in the context. Cite provided sources explicitly.',
      'If information is missing, answer: "Insufficient source notes or metadata to verify."',
    ].join(' ');

    const userPrompt = JSON.stringify({
      question: payload.question,
      permittedMetadata: metadataAllowed
        ? {
            title: book.title,
            authors: (book.authors || []).map((a) => a.name),
            genres: book.genres,
            languages: book.languages,
            description: hideSpoilers ? null : book.description,
          }
        : null,
      userNotes,
      userQuotes,
    });

    const aiRes = await aiAdapter.generateStructured({ systemPrompt, userPrompt, maxTokens: 650 });
    await recordTokensUsed(userId, reservation.dateUtc, aiRes.tokensUsed);

    const updatedStatus = await getAiStatus(userId);
    return {
      answer: aiRes.text,
      citations,
      spoilerShieldApplied: hideSpoilers || spoilerMaxPercent < 100,
      groundingNotice:
        'Grounded strictly in your opted-in notes/quotes and permitted catalog metadata; no invented book facts.',
      tokensUsed: aiRes.tokensUsed,
      quota: updatedStatus.quota,
    };
  }

  async function getPremiumAdvancedInsights(userId) {
    await assertUserHasPremium(userId, 'Advanced Pacing Insights');

    const [statsDocs, activeCycles] = await Promise.all([
      DailyReadingStat.find({ userId }).sort({ date: -1 }).limit(30),
      ReadingCycle.find({ userId, isActive: true }).limit(10),
    ]);

    const totalSeconds30d = statsDocs.reduce((s, d) => s + Number(d.activeSeconds || 0), 0);
    const totalPages30d = statsDocs.reduce((s, d) => s + Number(d.pageDelta || 0), 0);
    const activeDaysCount = statsDocs.filter((d) => Number(d.activeSeconds || 0) > 0).length;
    const avgMinutesPerActiveDay =
      activeDaysCount > 0 ? Math.round(totalSeconds30d / 60 / activeDaysCount) : 0;
    const avgPagesPerActiveDay =
      activeDaysCount > 0 ? Number((totalPages30d / activeDaysCount).toFixed(1)) : 0;

    const cycleProjections = activeCycles.map((c) => {
      const remaining =
        typeof c.total === 'number' && c.unit === 'page'
          ? Math.max(0, c.total - Number(c.currentPosition || 0))
          : null;
      const estimatedDays =
        remaining !== null && avgPagesPerActiveDay > 0
          ? Math.ceil(remaining / avgPagesPerActiveDay)
          : null;
      return {
        cycleId: String(c._id),
        bookId: String(c.bookId),
        unit: c.unit,
        currentPosition: c.currentPosition,
        total: c.total ?? null,
        remainingUnits: remaining,
        estimatedDaysToFinish: estimatedDays,
      };
    });

    return {
      tier: 'premium',
      windowDays: 30,
      activeDaysCount,
      avgMinutesPerActiveDay,
      avgPagesPerActiveDay,
      cycleProjections,
    };
  }

  return {
    getAiStatus,
    updateAiPreferences,
    generateReadingPlan,
    generateBookDiscussion,
    getPremiumAdvancedInsights,
  };
}
