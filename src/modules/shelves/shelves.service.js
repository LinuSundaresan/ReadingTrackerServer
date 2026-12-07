import { AppError } from '../../shared/utils/errors.js';
import { buildPaginationMeta } from '../../shared/utils/response.js';
import { Author, sanitizeAuthor } from '../catalogue/author.model.js';
import { Book, sanitizeBook } from '../catalogue/book.model.js';
import { BookEdition, sanitizeBookEdition } from '../catalogue/bookEdition.model.js';
import { normalizeText } from '../catalogue/isbn.js';
import { parseBookImportCsv, serializeBooksToCsv } from './csvHelper.js';
import { Shelf, sanitizeShelf } from './shelf.model.js';
import { ShelfItem } from './shelfItem.model.js';
import { READING_STATUSES, UserBook, sanitizeUserBook } from './userBook.model.js';

function dedupeTags(tags = []) {
  const seen = new Set();
  const out = [];
  for (const tag of tags) {
    const trimmed = String(tag || '').trim();
    const key = trimmed.toLowerCase();
    if (!trimmed || seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

export function createShelvesService() {
  async function assertOwnedUserBook(userId, userBookId) {
    const doc = await UserBook.findById(userBookId);
    if (!doc) {
      throw new AppError(404, 'NOT_FOUND', 'Library book entry was not found.');
    }
    if (String(doc.userId) !== String(userId)) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have access to this library entry.');
    }
    return doc;
  }

  async function assertOwnedShelf(userId, shelfId) {
    const shelf = await Shelf.findById(shelfId);
    if (!shelf) {
      throw new AppError(404, 'NOT_FOUND', 'Shelf was not found.');
    }
    if (String(shelf.userId) !== String(userId)) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have access to this shelf.');
    }
    return shelf;
  }

  async function hydrateUserBooks(userBooks) {
    if (!userBooks.length) return [];

    const bookIds = Array.from(new Set(userBooks.map((ub) => String(ub.bookId))));
    const userBookIds = userBooks.map((ub) => ub._id);

    const [books, editions, shelfItems] = await Promise.all([
      Book.find({ _id: { $in: bookIds } }).populate('authors'),
      BookEdition.find({ bookId: { $in: bookIds } }).sort({ createdAt: 1 }),
      ShelfItem.find({ userBookId: { $in: userBookIds } }).populate('shelfId'),
    ]);

    const bookMap = new Map(
      books.map((b) => [String(b._id), sanitizeBook(b, { sanitizeAuthorFn: sanitizeAuthor })]),
    );

    const editionsByBook = new Map();
    const editionById = new Map();
    for (const ed of editions) {
      const sanitized = sanitizeBookEdition(ed);
      editionById.set(sanitized.id, sanitized);
      const key = sanitized.bookId;
      if (!editionsByBook.has(key)) editionsByBook.set(key, []);
      editionsByBook.get(key).push(sanitized);
    }

    const shelvesByUserBook = new Map();
    for (const item of shelfItems) {
      if (!item.shelfId) continue;
      const ubKey = String(item.userBookId);
      if (!shelvesByUserBook.has(ubKey)) shelvesByUserBook.set(ubKey, []);
      shelvesByUserBook.get(ubKey).push({
        id: String(item.shelfId._id ?? item.shelfId),
        name: item.shelfId.name,
        visibility: item.shelfId.visibility,
        position: item.position ?? 0,
      });
    }

    return userBooks.map((ub) => {
      const base = sanitizeUserBook(ub);
      const book = bookMap.get(base.bookId) || null;
      const availableEditions = editionsByBook.get(base.bookId) || [];
      const selectedEdition =
        (base.selectedEditionId && editionById.get(base.selectedEditionId)) ||
        availableEditions[0] ||
        null;

      return {
        ...base,
        book,
        edition: selectedEdition,
        availableEditions,
        shelves: shelvesByUserBook.get(base.id) || [],
      };
    });
  }

  async function computeStatusCounts(userId) {
    const counts = {
      all: 0,
      want_to_read: 0,
      reading: 0,
      completed: 0,
      paused: 0,
      dnf: 0,
      favourites: 0,
    };

    const activeBooks = await UserBook.find({ userId, isArchived: false }).select(
      'status favourite',
    );

    for (const entry of activeBooks) {
      counts.all += 1;
      if (READING_STATUSES.includes(entry.status)) {
        counts[entry.status] += 1;
      }
      if (entry.favourite) {
        counts.favourites += 1;
      }
    }

    return counts;
  }

  async function listUserBooks(
    userId,
    {
      status,
      shelfId,
      favourite,
      tag,
      q,
      includeArchived = 'false',
      sort = 'updatedAt',
      page = 1,
      limit = 24,
    } = {},
  ) {
    const filter = { userId };

    if (includeArchived !== 'true') {
      filter.isArchived = false;
    }

    if (status) {
      filter.status = status;
    }

    if (favourite === 'true') {
      filter.favourite = true;
    } else if (favourite === 'false') {
      filter.favourite = false;
    }

    if (tag) {
      filter.tags = new RegExp(`^${tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
    }

    let shelfPositionMap = null;
    if (shelfId) {
      await assertOwnedShelf(userId, shelfId);
      const items = await ShelfItem.find({ shelfId }).sort({ position: 1, createdAt: 1 });
      shelfPositionMap = new Map(items.map((i) => [String(i.userBookId), i.position ?? 0]));
      filter._id = { $in: items.map((i) => i.userBookId) };
    }

    const rawEntries = await UserBook.find(filter).sort({
      [sort === 'createdAt' ? 'createdAt' : 'updatedAt']: -1,
    });

    let hydrated = await hydrateUserBooks(rawEntries);

    if (q) {
      const needle = q.trim().toLowerCase();
      hydrated = hydrated.filter((entry) => {
        const titleMatch = entry.book?.title?.toLowerCase().includes(needle);
        const authorMatch = entry.book?.authors?.some((a) =>
          a.name?.toLowerCase().includes(needle),
        );
        const tagMatch = entry.tags?.some((t) => t.toLowerCase().includes(needle));
        return Boolean(titleMatch || authorMatch || tagMatch);
      });
    }

    if (shelfPositionMap) {
      hydrated.sort(
        (a, b) =>
          (shelfPositionMap.get(a.id) ?? 0) - (shelfPositionMap.get(b.id) ?? 0),
      );
    } else if (sort === 'title') {
      hydrated.sort((a, b) =>
        (a.book?.title || '').localeCompare(b.book?.title || ''),
      );
    }

    const total = hydrated.length;
    const start = (page - 1) * limit;
    const items = hydrated.slice(start, start + limit);
    const statusCounts = await computeStatusCounts(userId);

    return {
      items,
      statusCounts,
      pagination: buildPaginationMeta({ page, limit, total }),
    };
  }

  async function addUserBook(userId, payload) {
    const book = await Book.findById(payload.bookId);
    if (!book) {
      throw new AppError(404, 'NOT_FOUND', 'Book was not found in catalogue.');
    }

    let selectedEditionId = payload.selectedEditionId || null;
    if (selectedEditionId) {
      const ed = await BookEdition.findOne({
        _id: selectedEditionId,
        bookId: book._id,
      });
      if (!ed) {
        throw new AppError(
          400,
          'INVALID_EDITION',
          'Selected edition does not belong to this book.',
        );
      }
    } else {
      const firstEdition = await BookEdition.findOne({ bookId: book._id }).sort({
        createdAt: 1,
      });
      selectedEditionId = firstEdition?._id ?? null;
    }

    let userBook = await UserBook.findOne({ userId, bookId: book._id });
    if (userBook) {
      userBook.selectedEditionId = selectedEditionId;
      userBook.status = payload.status;
      userBook.favourite = payload.favourite;
      if (payload.tags?.length) {
        userBook.tags = dedupeTags([...userBook.tags, ...payload.tags]);
      }
      userBook.isArchived = false;
      userBook.archivedAt = null;
      await userBook.save();
    } else {
      userBook = await UserBook.create({
        userId,
        bookId: book._id,
        selectedEditionId,
        status: payload.status,
        favourite: payload.favourite,
        tags: dedupeTags(payload.tags),
      });
    }

    if (payload.shelfIds?.length) {
      for (const shelfId of payload.shelfIds) {
        await addBookToShelf(userId, shelfId, String(userBook._id));
      }
    }

    const [hydrated] = await hydrateUserBooks([userBook]);
    return { userBook: hydrated };
  }

  async function updateUserBook(userId, userBookId, updates) {
    const userBook = await assertOwnedUserBook(userId, userBookId);

    if (updates.selectedEditionId !== undefined) {
      if (updates.selectedEditionId === null) {
        userBook.selectedEditionId = null;
      } else {
        const ed = await BookEdition.findOne({
          _id: updates.selectedEditionId,
          bookId: userBook.bookId,
        });
        if (!ed) {
          throw new AppError(
            400,
            'INVALID_EDITION',
            'Selected edition does not belong to this book.',
          );
        }
        userBook.selectedEditionId = ed._id;
      }
    }

    if (updates.status !== undefined) {
      userBook.status = updates.status;
    }
    if (updates.favourite !== undefined) {
      userBook.favourite = updates.favourite;
    }
    if (updates.tags !== undefined) {
      userBook.tags = dedupeTags(updates.tags);
    }
    if (updates.isArchived !== undefined) {
      userBook.isArchived = updates.isArchived;
      userBook.archivedAt = updates.isArchived ? new Date() : null;
    }

    await userBook.save();
    const [hydrated] = await hydrateUserBooks([userBook]);
    return { userBook: hydrated };
  }

  async function archiveUserBook(userId, userBookId) {
    const userBook = await assertOwnedUserBook(userId, userBookId);
    userBook.isArchived = true;
    userBook.archivedAt = new Date();
    await userBook.save();

    const [hydrated] = await hydrateUserBooks([userBook]);
    return { archived: true, userBook: hydrated };
  }

  async function listShelves(userId) {
    const shelves = await Shelf.find({ userId }).sort({ sortOrder: 1, createdAt: 1 });
    const shelfIds = shelves.map((s) => s._id);

    const items = await ShelfItem.find({ shelfId: { $in: shelfIds } }).populate({
      path: 'userBookId',
      select: 'isArchived',
    });

    const countByShelf = new Map();
    for (const item of items) {
      if (item.userBookId && item.userBookId.isArchived) continue;
      const key = String(item.shelfId);
      countByShelf.set(key, (countByShelf.get(key) || 0) + 1);
    }

    return {
      shelves: shelves.map((s) =>
        sanitizeShelf(s, { itemCount: countByShelf.get(String(s._id)) || 0 }),
      ),
    };
  }

  async function getShelfById(viewerId, shelfId) {
    const shelf = await Shelf.findById(shelfId);
    if (!shelf) {
      throw new AppError(404, 'NOT_FOUND', 'Shelf was not found.');
    }

    const isOwner = viewerId && String(shelf.userId) === String(viewerId);
    if (shelf.visibility === 'private' && !isOwner) {
      throw new AppError(
        viewerId ? 403 : 401,
        viewerId ? 'FORBIDDEN' : 'UNAUTHORIZED',
        'This shelf is private.',
      );
    }

    const shelfItems = await ShelfItem.find({ shelfId: shelf._id }).sort({
      position: 1,
      createdAt: 1,
    });
    const userBookIds = shelfItems.map((si) => si.userBookId);
    const userBooks = await UserBook.find({
      _id: { $in: userBookIds },
      isArchived: false,
    });

    const hydrated = await hydrateUserBooks(userBooks);
    const positionMap = new Map(
      shelfItems.map((si) => [String(si.userBookId), si.position ?? 0]),
    );
    hydrated.sort((a, b) => (positionMap.get(a.id) ?? 0) - (positionMap.get(b.id) ?? 0));

    return {
      shelf: sanitizeShelf(shelf, { itemCount: hydrated.length }),
      books: hydrated,
    };
  }

  async function createShelf(userId, payload) {
    const nameNormalized = normalizeText(payload.name);
    const existing = await Shelf.findOne({ userId, nameNormalized });
    if (existing) {
      throw new AppError(
        409,
        'SHELF_EXISTS',
        `A shelf named "${payload.name.trim()}" already exists.`,
      );
    }

    const shelf = await Shelf.create({
      userId,
      name: payload.name.trim(),
      nameNormalized,
      description: payload.description ?? null,
      visibility: payload.visibility ?? 'private',
      sortOrder: payload.sortOrder ?? 0,
    });

    return { shelf: sanitizeShelf(shelf, { itemCount: 0 }) };
  }

  async function updateShelf(userId, shelfId, updates) {
    const shelf = await assertOwnedShelf(userId, shelfId);

    if (updates.name !== undefined) {
      const nextNorm = normalizeText(updates.name);
      const conflict = await Shelf.findOne({
        userId,
        nameNormalized: nextNorm,
        _id: { $ne: shelf._id },
      });
      if (conflict) {
        throw new AppError(
          409,
          'SHELF_EXISTS',
          `A shelf named "${updates.name.trim()}" already exists.`,
        );
      }
      shelf.name = updates.name.trim();
      shelf.nameNormalized = nextNorm;
    }

    if (updates.description !== undefined) shelf.description = updates.description;
    if (updates.visibility !== undefined) shelf.visibility = updates.visibility;
    if (updates.sortOrder !== undefined) shelf.sortOrder = updates.sortOrder;

    await shelf.save();
    return { shelf: sanitizeShelf(shelf) };
  }

  async function deleteShelf(userId, shelfId) {
    const shelf = await assertOwnedShelf(userId, shelfId);
    await ShelfItem.deleteMany({ shelfId: shelf._id });
    await shelf.deleteOne();
    return { deleted: true, shelfId: String(shelf._id) };
  }

  async function addBookToShelf(userId, shelfId, userBookId) {
    await Promise.all([
      assertOwnedShelf(userId, shelfId),
      assertOwnedUserBook(userId, userBookId),
    ]);

    const existing = await ShelfItem.findOne({ shelfId, userBookId });
    if (existing) {
      return {
        added: true,
        alreadyMember: true,
        shelfId,
        userBookId,
      };
    }

    const maxItem = await ShelfItem.findOne({ shelfId }).sort({ position: -1 });
    const nextPosition = maxItem ? (maxItem.position ?? 0) + 1 : 0;

    await ShelfItem.findOneAndUpdate(
      { shelfId, userBookId },
      {
        $setOnInsert: {
          userId,
          shelfId,
          userBookId,
          position: nextPosition,
        },
      },
      { upsert: true, returnDocument: 'after' },
    );

    return {
      added: true,
      alreadyMember: false,
      shelfId,
      userBookId,
    };
  }

  async function reorderShelfBooks(userId, shelfId, userBookIds) {
    await assertOwnedShelf(userId, shelfId);

    const existingItems = await ShelfItem.find({ shelfId });
    const existingSet = new Set(existingItems.map((i) => String(i.userBookId)));

    for (const id of userBookIds) {
      if (!existingSet.has(String(id))) {
        throw new AppError(
          400,
          'INVALID_SHELF_ORDER',
          `Book ${id} is not a member of this shelf.`,
        );
      }
    }

    await Promise.all(
      userBookIds.map((ubId, index) =>
        ShelfItem.updateOne({ shelfId, userBookId: ubId }, { $set: { position: index } }),
      ),
    );

    return { reordered: true, shelfId, order: userBookIds };
  }

  async function removeBookFromShelf(userId, shelfId, userBookId) {
    await Promise.all([
      assertOwnedShelf(userId, shelfId),
      assertOwnedUserBook(userId, userBookId),
    ]);

    await ShelfItem.deleteOne({ shelfId, userBookId });
    return { removed: true, shelfId, userBookId };
  }

  async function findMatchingBookForImport(userId, row) {
    if (row.isbn13) {
      const ed = await BookEdition.findOne({
        $or: [{ normalizedIsbn: row.isbn13 }, { isbn13: row.isbn13 }],
      });
      if (ed) {
        const book = await Book.findById(ed.bookId);
        if (book) return { book, edition: ed };
      }
    }

    // Match user's existing library book with exact title + first author to keep repeated imports idempotent
    const titleNorm = normalizeText(row.title);
    const firstAuthorNorm = normalizeText(row.authors[0]);
    const userBooks = await UserBook.find({ userId }).select('bookId');
    if (userBooks.length) {
      const candidateBooks = await Book.find({
        _id: { $in: userBooks.map((ub) => ub.bookId) },
        titleNormalized: titleNorm,
      }).populate('authors');

      for (const candidate of candidateBooks) {
        const authorMatches = candidate.authors?.some(
          (a) => a.nameNormalized === firstAuthorNorm,
        );
        if (authorMatches) {
          const ed = await BookEdition.findOne({ bookId: candidate._id });
          return { book: candidate, edition: ed };
        }
      }
    }

    return null;
  }

  async function importBooks(userId, { csvContent, mode = 'preview' }) {
    const { rows, errors } = parseBookImportCsv(csvContent);

    if (mode === 'preview') {
      const previewRows = [];
      let toCreateCount = 0;
      let alreadyInLibraryCount = 0;

      for (const row of rows) {
        const match = await findMatchingBookForImport(userId, row);
        let inLibrary = false;
        if (match?.book) {
          const existingUb = await UserBook.findOne({
            userId,
            bookId: match.book._id,
            isArchived: false,
          });
          inLibrary = Boolean(existingUb);
        }

        if (inLibrary) alreadyInLibraryCount += 1;
        else toCreateCount += 1;

        previewRows.push({
          ...row,
          action: inLibrary ? 'update_existing' : 'create',
        });
      }

      return {
        mode: 'preview',
        summary: {
          totalParsedRows: rows.length,
          toCreateCount,
          alreadyInLibraryCount,
          errorCount: errors.length,
        },
        rows: previewRows,
        errors,
      };
    }

    let createdInLibraryCount = 0;
    let updatedOrExistingCount = 0;
    const importedUserBookIds = [];

    for (const row of rows) {
      let match = await findMatchingBookForImport(userId, row);

      if (!match) {
        const authorIds = [];
        for (const authorName of row.authors) {
          const nameNormalized = normalizeText(authorName);
          let author = await Author.findOne({ nameNormalized });
          if (!author) {
            author = await Author.create({
              name: authorName,
              nameNormalized,
              source: 'manual',
              reviewStatus: 'approved',
              createdBy: userId,
            });
          }
          authorIds.push(author._id);
        }

        const book = await Book.create({
          title: row.title,
          titleNormalized: normalizeText(row.title),
          authors: authorIds,
          languages: [row.language],
          publishedYear: row.publishedYear,
          source: 'manual',
          attribution: {
            provider: 'Readora CSV Import',
            fetchedAt: new Date(),
          },
          reviewStatus: 'approved',
          createdBy: userId,
        });

        const edData = {
          bookId: book._id,
          title: row.title,
          language: row.language,
          publisher: row.publisher,
          pageCount: row.pageCount,
          format: 'paperback',
          source: 'manual',
          reviewStatus: 'approved',
          createdBy: userId,
        };
        if (row.isbn13) {
          edData.isbn13 = row.isbn13;
          edData.normalizedIsbn = row.isbn13;
          if (row.isbn10) edData.isbn10 = row.isbn10;
        }
        const edition = await BookEdition.create(edData);
        match = { book, edition };
      }

      let userBook = await UserBook.findOne({ userId, bookId: match.book._id });
      if (userBook) {
        userBook.status = row.status;
        userBook.favourite = row.favourite || userBook.favourite;
        if (row.tags.length) {
          userBook.tags = dedupeTags([...userBook.tags, ...row.tags]);
        }
        userBook.isArchived = false;
        userBook.archivedAt = null;
        await userBook.save();
        updatedOrExistingCount += 1;
      } else {
        userBook = await UserBook.create({
          userId,
          bookId: match.book._id,
          selectedEditionId: match.edition?._id ?? null,
          status: row.status,
          favourite: row.favourite,
          tags: dedupeTags(row.tags),
        });
        createdInLibraryCount += 1;
      }

      for (const shelfName of row.shelves) {
        const nameNormalized = normalizeText(shelfName);
        let shelf = await Shelf.findOne({ userId, nameNormalized });
        if (!shelf) {
          shelf = await Shelf.create({
            userId,
            name: shelfName,
            nameNormalized,
            visibility: 'private',
          });
        }
        await addBookToShelf(userId, String(shelf._id), String(userBook._id));
      }

      importedUserBookIds.push(String(userBook._id));
    }

    return {
      mode: 'commit',
      summary: {
        createdInLibraryCount,
        updatedOrExistingCount,
        errorCount: errors.length,
      },
      importedUserBookIds,
      errors,
    };
  }

  async function exportBooks(userId, { format = 'csv', includeArchived = 'false' } = {}) {
    const filter = { userId };
    if (includeArchived !== 'true') {
      filter.isArchived = false;
    }

    const rawEntries = await UserBook.find(filter).sort({ createdAt: 1 });
    const entries = await hydrateUserBooks(rawEntries);

    if (format === 'json') {
      const { shelves } = await listShelves(userId);
      return {
        contentType: 'application/json',
        books: entries,
        shelves,
      };
    }

    return {
      contentType: 'text/csv; charset=utf-8',
      csv: serializeBooksToCsv(entries),
    };
  }

  return {
    listUserBooks,
    addUserBook,
    updateUserBook,
    archiveUserBook,
    listShelves,
    getShelfById,
    createShelf,
    updateShelf,
    deleteShelf,
    addBookToShelf,
    reorderShelfBooks,
    removeBookFromShelf,
    importBooks,
    exportBooks,
  };
}
