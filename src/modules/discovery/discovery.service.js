import { AppError } from '../../shared/utils/errors.js';
import { sanitizeAuthor } from '../catalogue/author.model.js';
import { Book, sanitizeBook } from '../catalogue/book.model.js';
import { BookEdition, sanitizeBookEdition } from '../catalogue/bookEdition.model.js';
import { Shelf } from '../shelves/shelf.model.js';
import { ShelfItem } from '../shelves/shelfItem.model.js';
import { UserBook } from '../shelves/userBook.model.js';
import { User } from '../users/user.model.js';
import { ShelfPlacement } from '../virtualLibrary/shelfPlacement.model.js';
import { VirtualLibrary } from '../virtualLibrary/virtualLibrary.model.js';
import { MOOD_DEFINITIONS, matchesBookMood } from './moodMappings.js';

function isBookMatchedByFilters(book, { mood, genre, language }) {
  if (mood && !matchesBookMood(book, mood)) return false;
  if (genre) {
    const gLower = genre.trim().toLowerCase();
    const hasGenre = (book.genres || []).some((g) => g.toLowerCase() === gLower);
    if (!hasGenre) return false;
  }
  if (language) {
    const lLower = language.trim().toLowerCase();
    const hasLang = (book.languages || []).some((l) => l.toLowerCase() === lLower);
    if (!hasLang) return false;
  }
  return true;
}

function hasExcludedGenre(book, excludedGenresLower) {
  if (!excludedGenresLower || excludedGenresLower.size === 0) return false;
  return (book.genres || []).some((g) => excludedGenresLower.has(String(g || '').toLowerCase()));
}

export function createDiscoveryService() {
  async function attachEditionsToBooks(books) {
    if (!books.length) return [];
    const bookIds = books.map((b) => b._id);
    const editions = await BookEdition.find({ bookId: { $in: bookIds } }).sort({ createdAt: 1 });

    const editionByBook = new Map();
    for (const ed of editions) {
      const key = String(ed.bookId);
      if (!editionByBook.has(key)) {
        editionByBook.set(key, []);
      }
      editionByBook.get(key).push(sanitizeBookEdition(ed));
    }

    return books.map((b) => {
      const sanitized = sanitizeBook(b, { sanitizeAuthorFn: sanitizeAuthor });
      const bookEditions = editionByBook.get(sanitized.id) || [];
      return {
        ...sanitized,
        primaryEdition: bookEditions[0] || null,
        editionCount: bookEditions.length,
      };
    });
  }

  async function computePublicBookSignals() {
    // Only aggregate signals from explicitly public shelves, public virtual libraries,
    // and public opted-in users. Private users/shelves/libraries/DNF/archived are strictly excluded.
    const optedOutUsers = await User.find({
      'discoverySettings.excludeFromPublicAggregates': true,
    }).select('_id');
    const optedOutUserIds = new Set(optedOutUsers.map((u) => String(u._id)));

    const [publicShelves, publicLibraries, publicActivityUsers] = await Promise.all([
      Shelf.find({ visibility: 'public' }).select('_id userId'),
      VirtualLibrary.find({ visibility: 'public' }).select('_id ownerId'),
      User.find({
        'preferences.privacy.profileVisibility': 'public',
        'preferences.privacy.showReadingActivity': true,
        'discoverySettings.excludeFromPublicAggregates': { $ne: true },
      }).select('_id'),
    ]);

    const eligiblePublicShelfIds = publicShelves
      .filter((s) => !optedOutUserIds.has(String(s.userId)))
      .map((s) => s._id);
    const eligiblePublicLibraryIds = publicLibraries
      .filter((l) => !optedOutUserIds.has(String(l.ownerId)))
      .map((l) => l._id);
    const publicUserIds = publicActivityUsers.map((u) => u._id);

    const [publicShelfItems, publicPlacements, publicUserBooks] = await Promise.all([
      eligiblePublicShelfIds.length
        ? ShelfItem.find({ shelfId: { $in: eligiblePublicShelfIds } }).select('userId userBookId')
        : [],
      eligiblePublicLibraryIds.length
        ? ShelfPlacement.find({ virtualLibraryId: { $in: eligiblePublicLibraryIds } }).select(
            'ownerId userBookId',
          )
        : [],
      publicUserIds.length
        ? UserBook.find({
            userId: { $in: publicUserIds },
            isArchived: false,
            status: { $in: ['want_to_read', 'reading', 'completed'] },
          }).select('userId bookId')
        : [],
    ]);

    const shelfAndPlacementUbIds = Array.from(
      new Set([
        ...publicShelfItems.map((si) => String(si.userBookId)),
        ...publicPlacements.map((p) => String(p.userBookId)),
      ]),
    );

    const referencedUserBooks = shelfAndPlacementUbIds.length
      ? await UserBook.find({
          _id: { $in: shelfAndPlacementUbIds },
          isArchived: false,
          status: { $ne: 'dnf' },
        }).select('_id userId bookId')
      : [];
    const ubMap = new Map(referencedUserBooks.map((ub) => [String(ub._id), ub]));

    // Count distinct non-excluded public users per bookId
    const usersPerBook = new Map();
    const recordSignal = (bookId, userId) => {
      if (!bookId || !userId || optedOutUserIds.has(String(userId))) return;
      const bKey = String(bookId);
      if (!usersPerBook.has(bKey)) {
        usersPerBook.set(bKey, new Set());
      }
      usersPerBook.get(bKey).add(String(userId));
    };

    for (const si of publicShelfItems) {
      const ub = ubMap.get(String(si.userBookId));
      if (ub) recordSignal(ub.bookId, ub.userId);
    }
    for (const pl of publicPlacements) {
      const ub = ubMap.get(String(pl.userBookId));
      if (ub) recordSignal(ub.bookId, ub.userId);
    }
    for (const ub of publicUserBooks) {
      recordSignal(ub.bookId, ub.userId);
    }

    const signalCounts = new Map();
    for (const [bookId, userSet] of usersPerBook.entries()) {
      signalCounts.set(bookId, userSet.size);
    }
    return signalCounts;
  }

  async function loadUserDiscoveryContext(userId) {
    if (!userId) {
      return {
        user: null,
        prefs: { genres: [], languages: [] },
        discoverySettings: {
          personalizedEnabled: true,
          excludeFromPublicAggregates: false,
          excludedBookIds: [],
          excludedGenres: [],
        },
        userBooks: [],
        unwantedBookIds: new Set(),
        alreadyInLibraryBookIds: new Set(),
        excludedGenresLower: new Set(),
        likedGenresLower: new Map(),
        likedAuthorIds: new Set(),
      };
    }

    const [user, userBooks] = await Promise.all([
      User.findById(userId).select('preferences discoverySettings'),
      UserBook.find({ userId, isArchived: false }).populate({
        path: 'bookId',
        populate: { path: 'authors' },
      }),
    ]);

    const discoverySettings = {
      personalizedEnabled: Boolean(user?.discoverySettings?.personalizedEnabled ?? true),
      excludeFromPublicAggregates: Boolean(
        user?.discoverySettings?.excludeFromPublicAggregates ?? false,
      ),
      excludedBookIds: Array.isArray(user?.discoverySettings?.excludedBookIds)
        ? user.discoverySettings.excludedBookIds.map((id) => String(id))
        : [],
      excludedGenres: Array.isArray(user?.discoverySettings?.excludedGenres)
        ? [...user.discoverySettings.excludedGenres]
        : [],
    };

    const unwantedBookIds = new Set(discoverySettings.excludedBookIds);
    const alreadyInLibraryBookIds = new Set();
    const excludedGenresLower = new Set(
      discoverySettings.excludedGenres.map((g) => String(g).toLowerCase()),
    );
    const likedGenresLower = new Map();
    const likedAuthorIds = new Set();

    for (const ub of userBooks) {
      const bookDoc = ub.bookId;
      if (!bookDoc || !bookDoc._id) continue;
      const bId = String(bookDoc._id);

      if (ub.status === 'dnf') {
        unwantedBookIds.add(bId);
        continue;
      }

      alreadyInLibraryBookIds.add(bId);

      const weight = ub.favourite || ub.status === 'completed' ? 2 : 1;
      for (const g of bookDoc.genres || []) {
        const key = String(g || '').toLowerCase();
        if (!key || excludedGenresLower.has(key)) continue;
        likedGenresLower.set(key, (likedGenresLower.get(key) || 0) + weight);
      }
      for (const a of bookDoc.authors || []) {
        if (a?._id) likedAuthorIds.add(String(a._id));
      }
    }

    return {
      user,
      prefs: {
        genres: Array.isArray(user?.preferences?.genres) ? [...user.preferences.genres] : [],
        languages: Array.isArray(user?.preferences?.languages)
          ? [...user.preferences.languages]
          : [],
      },
      discoverySettings,
      userBooks,
      unwantedBookIds,
      alreadyInLibraryBookIds,
      excludedGenresLower,
      likedGenresLower,
      likedAuthorIds,
    };
  }

  async function getDiscoveryFeed(userId, query = {}) {
    const limit = query.limit || 12;
    const { mood, genre, language } = query;

    const [ctx, signalCounts, rawApprovedBooks, editionsWithPublishedDate] = await Promise.all([
      loadUserDiscoveryContext(userId),
      computePublicBookSignals(),
      Book.find({ reviewStatus: 'approved' }).populate('authors').sort({ createdAt: -1 }).limit(250),
      BookEdition.find({ publishedDate: { $nin: [null, ''] } }).select('bookId publishedDate'),
    ]);

    const editionPublishedYearMap = new Map();
    for (const ed of editionsWithPublishedDate) {
      const match = String(ed.publishedDate || '').match(/(1\d{3}|20\d{2}|2100)/);
      if (match) {
        const yr = Number(match[1]);
        const key = String(ed.bookId);
        if (!editionPublishedYearMap.has(key) || yr > editionPublishedYearMap.get(key)) {
          editionPublishedYearMap.set(key, yr);
        }
      }
    }

    const hydratedBooks = await attachEditionsToBooks(rawApprovedBooks);
    const eligibleBooks = hydratedBooks.filter(
      (b) =>
        !ctx.unwantedBookIds.has(b.id) &&
        !hasExcludedGenre(b, ctx.excludedGenresLower) &&
        isBookMatchedByFilters(b, { mood, genre, language }),
    );

    // 1. Trending (strictly based on aggregated public signals; zero invented counts)
    const trendingItems = eligibleBooks
      .map((b) => ({
        ...b,
        publicSignalsCount: signalCounts.get(b.id) || 0,
      }))
      .filter((b) => b.publicSignalsCount > 0)
      .sort(
        (a, b) =>
          b.publicSignalsCount - a.publicSignalsCount ||
          String(a.title).localeCompare(String(b.title)),
      )
      .slice(0, limit)
      .map((b) => ({
        ...b,
        reasons: [
          `Trending across ${b.publicSignalsCount} public reader shelf/library ${b.publicSignalsCount === 1 ? 'entry' : 'entries'}`,
        ],
      }));

    // 2. New books where publication metadata is genuinely available (never invent missing years)
    const newBooks = eligibleBooks
      .map((b) => ({
        ...b,
        effectivePublishedYear: b.publishedYear ?? editionPublishedYearMap.get(b.id) ?? null,
      }))
      .filter((b) => b.effectivePublishedYear !== null)
      .sort(
        (a, b) =>
          b.effectivePublishedYear - a.effectivePublishedYear ||
          new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime(),
      )
      .slice(0, limit)
      .map((b) => ({
        ...b,
        reasons: [`Published ${b.effectivePublishedYear}`],
      }));

    // 3. Personalized explainable suggestions (or opt-out / cold-start handling)
    const optedOut = !ctx.discoverySettings.personalizedEnabled;
    const prefGenresLower = new Set(
      ctx.prefs.genres
        .map((g) => g.toLowerCase())
        .filter((g) => !ctx.excludedGenresLower.has(g)),
    );
    const prefLangsLower = new Set(ctx.prefs.languages.map((l) => l.toLowerCase()));

    const hasExplicitSignals =
      prefGenresLower.size > 0 ||
      prefLangsLower.size > 0 ||
      ctx.likedGenresLower.size > 0 ||
      ctx.likedAuthorIds.size > 0;
    const isColdStart = !optedOut && !hasExplicitSignals;

    let personalized = [];
    if (!optedOut) {
      const candidates = eligibleBooks.filter((b) => !ctx.alreadyInLibraryBookIds.has(b.id));
      const pool = candidates.length > 0 ? candidates : eligibleBooks;

      personalized = pool
        .map((book) => {
          let score = 0;
          const reasons = [];

          for (const lang of book.languages || []) {
            if (prefLangsLower.has(lang.toLowerCase())) {
              score += 3;
              reasons.push(`Matches your ${lang} language preference`);
            }
          }

          for (const g of book.genres || []) {
            const gKey = g.toLowerCase();
            if (prefGenresLower.has(gKey)) {
              score += 3;
              reasons.push(`Matches your ${g} genre preference`);
            } else if (ctx.likedGenresLower.has(gKey)) {
              score += 2;
              reasons.push(`Because you read ${g}`);
            }
          }

          for (const author of book.authors || []) {
            if (ctx.likedAuthorIds.has(author.id)) {
              score += 4;
              reasons.push(`More by ${author.name}`);
            }
          }

          if (mood && matchesBookMood(book, mood)) {
            score += 2;
            reasons.push(`Fits ${MOOD_DEFINITIONS[mood]?.label || mood} mood`);
          }

          const pubCount = signalCounts.get(book.id) || 0;
          if (pubCount > 0) {
            score += Math.min(3, pubCount);
            reasons.push('Popular in public shelves & libraries');
          }

          if (isColdStart && reasons.length === 0) {
            reasons.push('Starter pick for new readers — personalize genres & languages anytime');
          } else if (reasons.length === 0) {
            reasons.push('Selected from verified Readora catalogue');
          }

          return {
            ...book,
            score,
            publicSignalsCount: pubCount,
            reasons: Array.from(new Set(reasons)),
          };
        })
        .sort(
          (a, b) =>
            b.score - a.score ||
            b.publicSignalsCount - a.publicSignalsCount ||
            (b.publishedYear || 0) - (a.publishedYear || 0) ||
            String(a.title).localeCompare(String(b.title)),
        )
        .slice(0, limit);
    }

    return {
      optedOut,
      isColdStart,
      activeFilters: {
        mood: mood || null,
        genre: genre || null,
        language: language || null,
      },
      moodsCatalog: Object.values(MOOD_DEFINITIONS).map((m) => ({
        key: m.key,
        label: m.label,
        description: m.description,
      })),
      personalized,
      trending: trendingItems,
      newBooks,
      discoverySettings: ctx.discoverySettings,
    };
  }

  async function getSimilarBooks(bookId, userId, query = {}) {
    const seedBook = await Book.findById(bookId).populate('authors');
    if (!seedBook || seedBook.reviewStatus === 'rejected') {
      throw new AppError(404, 'NOT_FOUND', 'Seed book was not found.');
    }
    if (
      seedBook.reviewStatus === 'pending_review' &&
      (!userId || String(seedBook.createdBy) !== String(userId))
    ) {
      throw new AppError(404, 'NOT_FOUND', 'Seed book was not found.');
    }

    const ctx = await loadUserDiscoveryContext(userId);
    const limit = query.limit || 8;
    const { mood } = query;

    const visibilityQuery = userId
      ? {
          _id: { $ne: seedBook._id },
          $or: [
            { reviewStatus: 'approved' },
            { createdBy: userId, reviewStatus: { $ne: 'rejected' } },
          ],
        }
      : { _id: { $ne: seedBook._id }, reviewStatus: 'approved' };

    const rawCandidates = await Book.find(visibilityQuery).populate('authors').limit(200);
    const hydrated = await attachEditionsToBooks(rawCandidates);

    const seedAuthorIds = new Set((seedBook.authors || []).map((a) => String(a._id)));
    const seedAuthorNames = new Set(
      (seedBook.authors || []).map((a) => String(a.name || '').trim().toLowerCase()).filter(Boolean),
    );
    const seedGenresLower = new Map(
      (seedBook.genres || []).map((g) => [String(g).toLowerCase(), g]),
    );
    const seedLangsLower = new Map(
      (seedBook.languages || []).map((l) => [String(l).toLowerCase(), l]),
    );
    const seedMoods = new Set(seedBook.moods || []);

    const scored = hydrated
      .filter(
        (b) =>
          !ctx.unwantedBookIds.has(b.id) &&
          !hasExcludedGenre(b, ctx.excludedGenresLower) &&
          isBookMatchedByFilters(b, { mood }),
      )
      .map((candidate) => {
        let score = 0;
        const reasons = [];

        for (const a of candidate.authors || []) {
          const nameKey = String(a.name || '').trim().toLowerCase();
          if (seedAuthorIds.has(a.id) || (nameKey && seedAuthorNames.has(nameKey))) {
            score += 5;
            reasons.push(`Same author: ${a.name || 'shared author'}`);
          }
        }
        for (const g of candidate.genres || []) {
          const orig = seedGenresLower.get(g.toLowerCase());
          if (orig) {
            score += 3;
            reasons.push(`Similar genre: ${g}`);
          }
        }
        for (const m of candidate.moods || []) {
          if (seedMoods.has(m)) {
            score += 2;
            reasons.push(`Shared mood: ${MOOD_DEFINITIONS[m]?.label || m}`);
          }
        }
        for (const l of candidate.languages || []) {
          if (seedLangsLower.has(l.toLowerCase())) {
            score += 1;
            reasons.push(`Same language: ${l}`);
          }
        }

        return {
          ...candidate,
          score,
          reasons: Array.from(new Set(reasons)),
        };
      })
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score || String(a.title).localeCompare(String(b.title)))
      .slice(0, limit);

    return {
      seedBookId: String(seedBook._id),
      items: scored,
    };
  }

  async function spinUnreadRoulette(userId, query = {}) {
    const ctx = await loadUserDiscoveryContext(userId);
    const unreadUserBooks = await UserBook.find({
      userId,
      status: 'want_to_read',
      isArchived: false,
    }).populate({
      path: 'bookId',
      populate: { path: 'authors' },
    });

    const filteredUnread = unreadUserBooks.filter((ub) => {
      const bookDoc = ub.bookId;
      if (!bookDoc || bookDoc.reviewStatus === 'rejected') return false;
      const bId = String(bookDoc._id);
      if (ctx.unwantedBookIds.has(bId)) return false;
      if (hasExcludedGenre(bookDoc, ctx.excludedGenresLower)) return false;
      return isBookMatchedByFilters(bookDoc, {
        mood: query.mood,
        genre: query.genre,
        language: query.language,
      });
    });

    if (filteredUnread.length === 0) {
      return {
        picked: null,
        eligibleCount: 0,
        activeFilters: {
          mood: query.mood || null,
          genre: query.genre || null,
          language: query.language || null,
        },
      };
    }

    const pool =
      filteredUnread.length > 1 && query.excludeUserBookId
        ? filteredUnread.filter((ub) => String(ub._id) !== String(query.excludeUserBookId))
        : filteredUnread;
    const effectivePool = pool.length ? pool : filteredUnread;

    const pickedUb = effectivePool[Math.floor(Math.random() * effectivePool.length)];
    const [hydratedBook] = await attachEditionsToBooks([pickedUb.bookId]);

    return {
      picked: {
        userBookId: String(pickedUb._id),
        status: pickedUb.status,
        selectedEditionId: pickedUb.selectedEditionId
          ? String(pickedUb.selectedEditionId)
          : hydratedBook?.primaryEdition?.id || null,
        book: hydratedBook,
      },
      eligibleCount: filteredUnread.length,
      activeFilters: {
        mood: query.mood || null,
        genre: query.genre || null,
        language: query.language || null,
      },
    };
  }

  async function getReadingPassport(userId) {
    const completedUserBooks = await UserBook.find({
      userId,
      status: 'completed',
      isArchived: false,
    }).populate({
      path: 'bookId',
      populate: { path: 'authors' },
    });

    const countriesMap = new Map();
    let totalCompletedBooks = 0;
    let verifiedBooksCount = 0;
    let unverifiedAuthorBooksCount = 0;

    for (const ub of completedUserBooks) {
      const bookDoc = ub.bookId;
      if (!bookDoc) continue;
      totalCompletedBooks += 1;

      const authors = Array.isArray(bookDoc.authors) ? bookDoc.authors : [];
      const verifiedCountriesForBook = new Set();

      for (const author of authors) {
        if (author?.nationalityVerified === true && author?.country) {
          verifiedCountriesForBook.add(String(author.country).trim());
        }
      }

      if (verifiedCountriesForBook.size === 0) {
        unverifiedAuthorBooksCount += 1;
        continue;
      }

      verifiedBooksCount += 1;
      for (const countryName of verifiedCountriesForBook) {
        const key = countryName.toLowerCase();
        if (!countriesMap.has(key)) {
          countriesMap.set(key, {
            country: countryName,
            booksCount: 0,
            authors: new Set(),
            books: [],
          });
        }
        const entry = countriesMap.get(key);
        entry.booksCount += 1;
        for (const author of authors) {
          if (
            author?.nationalityVerified === true &&
            String(author.country || '').trim().toLowerCase() === key
          ) {
            entry.authors.add(author.name);
          }
        }
        entry.books.push({
          bookId: String(bookDoc._id),
          title: bookDoc.title,
        });
      }
    }

    const countries = Array.from(countriesMap.values())
      .map((entry) => ({
        country: entry.country,
        booksCount: entry.booksCount,
        authors: Array.from(entry.authors),
        books: entry.books,
      }))
      .sort((a, b) => b.booksCount - a.booksCount || a.country.localeCompare(b.country));

    return {
      totalCompletedBooks,
      countriesCount: countries.length,
      verifiedBooksCount,
      unverifiedAuthorBooksCount,
      countries,
      metadataIntegrityNote:
        'Only completed books with explicitly verified author country metadata appear in your Reading Passport. Author nationalities are never inferred or fabricated.',
    };
  }

  async function addBookExclusion(userId, bookId) {
    const bookExists = await Book.exists({ _id: bookId });
    if (!bookExists) {
      throw new AppError(404, 'NOT_FOUND', 'Book was not found.');
    }

    const updated = await User.findByIdAndUpdate(
      userId,
      { $addToSet: { 'discoverySettings.excludedBookIds': bookId } },
      { returnDocument: 'after' },
    ).select('discoverySettings');

    return {
      excludedBookIds: (updated?.discoverySettings?.excludedBookIds || []).map((id) => String(id)),
    };
  }

  async function removeBookExclusion(userId, bookId) {
    const updated = await User.findByIdAndUpdate(
      userId,
      { $pull: { 'discoverySettings.excludedBookIds': bookId } },
      { returnDocument: 'after' },
    ).select('discoverySettings');

    return {
      excludedBookIds: (updated?.discoverySettings?.excludedBookIds || []).map((id) => String(id)),
    };
  }

  async function updateDiscoveryPreferences(userId, payload) {
    const user = await User.findById(userId);
    if (!user) {
      throw new AppError(404, 'NOT_FOUND', 'User account was not found.');
    }
    if (!user.discoverySettings) {
      user.discoverySettings = {
        personalizedEnabled: true,
        excludeFromPublicAggregates: false,
        excludedBookIds: [],
        excludedGenres: [],
      };
    }

    if (payload.personalizedEnabled !== undefined) {
      user.discoverySettings.personalizedEnabled = payload.personalizedEnabled;
    }
    if (payload.excludeFromPublicAggregates !== undefined) {
      user.discoverySettings.excludeFromPublicAggregates = payload.excludeFromPublicAggregates;
    }
    if (payload.excludedGenres !== undefined) {
      const seen = new Set();
      const cleaned = [];
      for (const g of payload.excludedGenres) {
        const trimmed = g.trim();
        const k = trimmed.toLowerCase();
        if (!trimmed || seen.has(k)) continue;
        seen.add(k);
        cleaned.push(trimmed);
      }
      user.discoverySettings.excludedGenres = cleaned;
    }

    await user.save();
    return {
      discoverySettings: {
        personalizedEnabled: Boolean(user.discoverySettings.personalizedEnabled),
        excludeFromPublicAggregates: Boolean(user.discoverySettings.excludeFromPublicAggregates),
        excludedBookIds: (user.discoverySettings.excludedBookIds || []).map((id) => String(id)),
        excludedGenres: [...(user.discoverySettings.excludedGenres || [])],
      },
    };
  }

  return {
    getDiscoveryFeed,
    getSimilarBooks,
    spinUnreadRoulette,
    getReadingPassport,
    addBookExclusion,
    removeBookExclusion,
    updateDiscoveryPreferences,
  };
}
