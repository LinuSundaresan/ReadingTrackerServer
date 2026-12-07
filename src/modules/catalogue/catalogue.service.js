import { AppError } from '../../shared/utils/errors.js';
import { buildPaginationMeta } from '../../shared/utils/response.js';
import { Author, sanitizeAuthor } from './author.model.js';
import { Book, sanitizeBook } from './book.model.js';
import { BookEdition, sanitizeBookEdition } from './bookEdition.model.js';
import { buildMoodMongoQuery } from '../discovery/moodMappings.js';
import { normalizeIsbn, normalizeText, tryNormalizeIsbn } from './isbn.js';

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildVisibilityQuery(viewer) {
  if (viewer?.role === 'admin') {
    return { reviewStatus: { $ne: 'rejected' } };
  }
  if (viewer?.id) {
    return {
      $or: [
        { reviewStatus: 'approved' },
        { createdBy: viewer.id, reviewStatus: { $ne: 'rejected' } },
      ],
    };
  }
  return { reviewStatus: 'approved' };
}

function canViewBook(bookDoc, viewer) {
  if (!bookDoc) return false;
  if (viewer?.role === 'admin') return true;
  if (bookDoc.reviewStatus === 'approved') return true;
  if (
    bookDoc.reviewStatus === 'pending_review' &&
    viewer?.id &&
    String(bookDoc.createdBy) === String(viewer.id)
  ) {
    return true;
  }
  return false;
}

function dedupeStrings(values = []) {
  const seen = new Set();
  const out = [];
  for (const item of values) {
    const trimmed = String(item || '').trim();
    const key = trimmed.toLowerCase();
    if (!trimmed || seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

export function createCatalogueService({ googleBooksAdapter, openLibraryAdapter, envConfig = null }) {
  async function resolveAuthors(
    authorNames,
    { source, userId, reviewStatus, authorCountry = null, authorNationalityVerified = false },
  ) {
    const cleanNames = dedupeStrings(authorNames);
    const authorIds = [];

    for (let i = 0; i < cleanNames.length; i += 1) {
      const name = cleanNames[i];
      const nameNormalized = normalizeText(name);
      let author = await Author.findOne({ nameNormalized });
      if (!author) {
        const verifiedCountry =
          i === 0 && authorCountry && authorNationalityVerified
            ? String(authorCountry).trim()
            : null;
        author = await Author.create({
          name,
          nameNormalized,
          country: i === 0 && authorCountry ? String(authorCountry).trim() : null,
          nationalityVerified: Boolean(verifiedCountry),
          source,
          reviewStatus,
          createdBy: userId ?? null,
        });
      }
      authorIds.push(author._id);
    }

    return authorIds;
  }

  async function attachPrimaryEditions(books) {
    if (!books.length) return [];
    const bookIds = books.map((b) => b._id);
    const editions = await BookEdition.find({ bookId: { $in: bookIds } }).sort({
      createdAt: 1,
    });

    const editionsByBook = new Map();
    for (const ed of editions) {
      const key = String(ed.bookId);
      if (!editionsByBook.has(key)) {
        editionsByBook.set(key, []);
      }
      editionsByBook.get(key).push(sanitizeBookEdition(ed));
    }

    return books.map((book) => {
      const sanitizedBook = sanitizeBook(book, { sanitizeAuthorFn: sanitizeAuthor });
      const bookEditions = editionsByBook.get(sanitizedBook.id) || [];
      return {
        ...sanitizedBook,
        primaryEdition: bookEditions[0] || null,
        editionCount: bookEditions.length,
      };
    });
  }

  async function searchBooks({
    q = '',
    language,
    genre,
    mood,
    source = 'all',
    page = 1,
    limit = 20,
    viewer = null,
  }) {
    const visibility = buildVisibilityQuery(viewer);
    const andFilters = [visibility, { mergedIntoBookId: null }];

    const parsedIsbn = q ? tryNormalizeIsbn(q) : null;
    if (q) {
      if (parsedIsbn) {
        const isbnOr = [
          { normalizedIsbn: parsedIsbn.normalizedIsbn },
          { isbn13: parsedIsbn.isbn13 },
        ];
        if (parsedIsbn.isbn10) {
          isbnOr.push({ isbn10: parsedIsbn.isbn10 });
        }
        const matchingEditions = await BookEdition.find({ $or: isbnOr }).select('bookId');
        const matchingBookIds = matchingEditions.map((ed) => ed.bookId);
        andFilters.push({ _id: { $in: matchingBookIds } });
      } else {
        const regex = new RegExp(escapeRegex(q), 'i');
        const matchingAuthors = await Author.find({
          nameNormalized: new RegExp(escapeRegex(normalizeText(q)), 'i'),
        }).select('_id');
        const authorIds = matchingAuthors.map((a) => a._id);

        andFilters.push({
          $or: [
            { title: regex },
            { subtitle: regex },
            ...(authorIds.length ? [{ authors: { $in: authorIds } }] : []),
          ],
        });
      }
    }

    if (language) {
      andFilters.push({
        languages: new RegExp(`^${escapeRegex(language)}$`, 'i'),
      });
    }

    if (genre) {
      andFilters.push({
        genres: new RegExp(`^${escapeRegex(genre)}$`, 'i'),
      });
    }

    if (mood) {
      andFilters.push(buildMoodMongoQuery(mood));
    }

    const mongoFilter = andFilters.length === 1 ? andFilters[0] : { $and: andFilters };
    const total = await Book.countDocuments(mongoFilter);
    const skip = (page - 1) * limit;

    const localBooks = await Book.find(mongoFilter)
      .populate('authors')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit);

    const localItems = await attachPrimaryEditions(localBooks);

    const providerStatus = {
      googleBooks: { status: 'skipped' },
      openLibrary: { status: 'skipped' },
    };
    let externalItems = [];

    if (source !== 'local' && q && localItems.length < limit) {
      const providerQuery = parsedIsbn ? parsedIsbn.isbn13 : q;
      const [gbRes, olRes] = await Promise.all([
        googleBooksAdapter.search({
          q: providerQuery,
          isIsbn: Boolean(parsedIsbn),
          limit,
        }),
        openLibraryAdapter.search({
          q: providerQuery,
          isIsbn: Boolean(parsedIsbn),
          limit,
        }),
      ]);

      providerStatus.googleBooks = {
        status: gbRes.status,
        cached: Boolean(gbRes.cached),
        ...(gbRes.error ? { message: gbRes.error } : {}),
      };
      providerStatus.openLibrary = {
        status: olRes.status,
        cached: Boolean(olRes.cached),
        ...(olRes.error ? { message: olRes.error } : {}),
      };

      // Deduplicate external candidates against local results & each other ONLY via confident ISBN/externalId
      const seenIsbns = new Set();
      const seenExternalIds = new Set();

      for (const item of localItems) {
        if (item.primaryEdition?.normalizedIsbn) {
          seenIsbns.add(item.primaryEdition.normalizedIsbn);
        }
        if (item.externalIds?.googleBooksVolumeId) {
          seenExternalIds.add(`gb:${item.externalIds.googleBooksVolumeId}`);
        }
        if (item.externalIds?.openLibraryWorkKey) {
          seenExternalIds.add(`ol:${item.externalIds.openLibraryWorkKey}`);
        }
      }

      const combined = [...(gbRes.items || []), ...(olRes.items || [])];
      for (const candidate of combined) {
        if (
          language &&
          !candidate.languages.some(
            (lang) => lang.toLowerCase() === language.toLowerCase(),
          )
        ) {
          continue;
        }
        if (
          genre &&
          !candidate.genres.some((g) => g.toLowerCase() === genre.toLowerCase())
        ) {
          continue;
        }

        const gbKey = candidate.externalIds?.googleBooksVolumeId
          ? `gb:${candidate.externalIds.googleBooksVolumeId}`
          : null;
        const olKey = candidate.externalIds?.openLibraryWorkKey
          ? `ol:${candidate.externalIds.openLibraryWorkKey}`
          : null;

        if (candidate.normalizedIsbn && seenIsbns.has(candidate.normalizedIsbn)) {
          continue;
        }
        if ((gbKey && seenExternalIds.has(gbKey)) || (olKey && seenExternalIds.has(olKey))) {
          continue;
        }

        if (candidate.normalizedIsbn) seenIsbns.add(candidate.normalizedIsbn);
        if (gbKey) seenExternalIds.add(gbKey);
        if (olKey) seenExternalIds.add(olKey);

        externalItems.push(candidate);
      }

      externalItems = externalItems.slice(0, Math.max(0, limit - localItems.length));
    }

    return {
      localItems,
      externalItems,
      pagination: buildPaginationMeta({ page, limit, total }),
      providers: providerStatus,
    };
  }

  async function createBook(payload, { user }) {
    const parsedIsbn = payload.isbn ? normalizeIsbn(payload.isbn) : null;

    if (parsedIsbn) {
      const existingEdition = await BookEdition.findOne({
        $or: [
          { normalizedIsbn: parsedIsbn.normalizedIsbn },
          { isbn13: parsedIsbn.isbn13 },
          ...(parsedIsbn.isbn10 ? [{ isbn10: parsedIsbn.isbn10 }] : []),
        ],
      });

      if (existingEdition) {
        throw new AppError(
          409,
          'DUPLICATE_ISBN',
          `An edition with ISBN ${parsedIsbn.isbn13} already exists in the catalogue.`,
          [
            {
              isbn13: parsedIsbn.isbn13,
              existingBookId: String(existingEdition.bookId),
              existingEditionId: String(existingEdition._id),
            },
          ],
        );
      }
    }

    const reviewStatus =
      user.role === 'admin' || payload.source !== 'manual' ? 'approved' : 'pending_review';

    const authorIds = await resolveAuthors(payload.authors, {
      source: payload.source,
      userId: user.id,
      reviewStatus,
      authorCountry: payload.authorCountry ?? null,
      authorNationalityVerified: Boolean(payload.authorNationalityVerified),
    });

    let book = null;
    if (payload.externalIds?.googleBooksVolumeId) {
      book = await Book.findOne({
        'externalIds.googleBooksVolumeId': payload.externalIds.googleBooksVolumeId,
      });
    } else if (payload.externalIds?.openLibraryWorkKey) {
      book = await Book.findOne({
        'externalIds.openLibraryWorkKey': payload.externalIds.openLibraryWorkKey,
      });
    }

    const languages = dedupeStrings([
      ...(payload.languages || []),
      payload.language,
    ]);
    const genres = dedupeStrings(payload.genres || []);

    if (!book) {
      const externalIds = {};
      if (payload.externalIds?.googleBooksVolumeId) {
        externalIds.googleBooksVolumeId = payload.externalIds.googleBooksVolumeId;
      }
      if (payload.externalIds?.openLibraryWorkKey) {
        externalIds.openLibraryWorkKey = payload.externalIds.openLibraryWorkKey;
      }

      book = await Book.create({
        title: payload.title.trim(),
        subtitle: payload.subtitle ?? null,
        titleNormalized: normalizeText(payload.title),
        authors: authorIds,
        description: payload.description ?? null,
        languages: languages.length ? languages : ['English'],
        genres,
        moods: dedupeStrings(payload.moods || []),
        publishedYear: payload.publishedYear ?? null,
        source: payload.source,
        externalIds,
        attribution: {
          provider:
            payload.attribution?.provider ||
            (payload.source === 'google_books'
              ? 'Google Books'
              : payload.source === 'open_library'
                ? 'Open Library'
                : 'Readora Community Submission'),
          externalUrl: payload.attribution?.externalUrl ?? null,
          fetchedAt: new Date(),
        },
        isRegionalSubmission: Boolean(payload.isRegionalSubmission),
        reviewStatus,
        createdBy: user.id,
      });
    }

    const hasCoverUrl = Boolean(payload.cover?.url);
    const editionData = {
      bookId: book._id,
      title: payload.title.trim(),
      publisher: payload.publisher ?? null,
      publishedDate: payload.publishedDate ?? null,
      language: payload.language || languages[0] || 'English',
      pageCount: payload.pageCount ?? null,
      format: payload.format,
      audioDurationSeconds: payload.audioDurationSeconds ?? null,
      cover: {
        url: payload.cover?.url ?? null,
        source: hasCoverUrl
          ? payload.cover?.source || payload.source
          : 'readora_fallback',
        license: hasCoverUrl
          ? payload.cover?.license || 'user_provided'
          : 'original_fallback',
        attribution: hasCoverUrl
          ? payload.cover?.attribution || 'User-provided cover attribution'
          : 'Readora Original Fallback Cover',
        isFallback: !hasCoverUrl,
      },
      source: payload.source,
      reviewStatus,
      createdBy: user.id,
    };

    if (parsedIsbn) {
      if (parsedIsbn.isbn10) editionData.isbn10 = parsedIsbn.isbn10;
      editionData.isbn13 = parsedIsbn.isbn13;
      editionData.normalizedIsbn = parsedIsbn.normalizedIsbn;
    }

    const edition = await BookEdition.create(editionData);
    await book.populate('authors');

    return {
      book: sanitizeBook(book, { sanitizeAuthorFn: sanitizeAuthor }),
      edition: sanitizeBookEdition(edition),
    };
  }

  async function getBookById(bookId, { viewer = null } = {}) {
    const book = await Book.findById(bookId).populate('authors');
    if (!canViewBook(book, viewer)) {
      throw new AppError(404, 'NOT_FOUND', 'Book was not found.');
    }

    const editions = await BookEdition.find({ bookId: book._id }).sort({ createdAt: 1 });

    const relatedCriteria = [];
    if (book.genres.length) relatedCriteria.push({ genres: { $in: book.genres } });
    if (book.authors.length) {
      relatedCriteria.push({ authors: { $in: book.authors.map((a) => a._id) } });
    }
    if (book.languages.length) {
      relatedCriteria.push({ languages: { $in: book.languages } });
    }

    let relatedBooks = [];
    if (relatedCriteria.length) {
      const rawRelated = await Book.find({
        _id: { $ne: book._id },
        reviewStatus: 'approved',
        $or: relatedCriteria,
      })
        .populate('authors')
        .limit(4);
      relatedBooks = await attachPrimaryEditions(rawRelated);
    }

    const primaryEdition = editions[0] || null;
    const isbnQuery = primaryEdition?.isbn13 || primaryEdition?.isbn10 || null;
    const searchQuery = encodeURIComponent(isbnQuery || book.title);
    const affiliateTag = envConfig?.AFFILIATE_TAG || 'readora-20';
    const affiliateLinks = [
      {
        partner: 'Bookshop.org',
        label: 'Find on Bookshop.org',
        url: `https://bookshop.org/beta-search?keywords=${searchQuery}&affiliate=${encodeURIComponent(affiliateTag)}`,
        disclosed: true,
        disclosureText:
          'Affiliate Disclosure: Readora may earn a modest commission from qualifying purchases at no additional cost to you.',
      },
    ];

    return {
      book: sanitizeBook(book, { sanitizeAuthorFn: sanitizeAuthor }),
      editions: editions.map(sanitizeBookEdition),
      relatedBooks,
      affiliateLinks,
    };
  }

  async function getBookEditions(bookId, { viewer = null } = {}) {
    const book = await Book.findById(bookId);
    if (!canViewBook(book, viewer)) {
      throw new AppError(404, 'NOT_FOUND', 'Book was not found.');
    }

    const editions = await BookEdition.find({ bookId: book._id }).sort({ createdAt: 1 });
    return {
      bookId: String(book._id),
      editions: editions.map(sanitizeBookEdition),
    };
  }

  async function getAuthorById(authorId, { viewer = null } = {}) {
    const author = await Author.findById(authorId);
    if (!author) {
      throw new AppError(404, 'NOT_FOUND', 'Author was not found.');
    }

    const visibility = buildVisibilityQuery(viewer);
    const books = await Book.find({
      authors: author._id,
      ...visibility,
    })
      .populate('authors')
      .sort({ createdAt: -1 });

    return {
      author: sanitizeAuthor(author),
      books: await attachPrimaryEditions(books),
    };
  }

  async function reviewBook(bookId, { reviewStatus, reviewNote = null }, { adminUser }) {
    const book = await Book.findById(bookId).populate('authors');
    if (!book) {
      throw new AppError(404, 'NOT_FOUND', 'Book was not found.');
    }

    book.reviewStatus = reviewStatus;
    book.reviewNote = reviewNote;
    book.reviewedBy = adminUser.id;
    book.reviewedAt = new Date();
    await book.save();

    await BookEdition.updateMany(
      { bookId: book._id },
      { $set: { reviewStatus } },
    );

    return {
      book: sanitizeBook(book, { sanitizeAuthorFn: sanitizeAuthor }),
    };
  }

  return {
    searchBooks,
    createBook,
    getBookById,
    getBookEditions,
    getAuthorById,
    reviewBook,
  };
}
