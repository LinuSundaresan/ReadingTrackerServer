import { AppError } from '../../shared/utils/errors.js';
import { buildPaginationMeta } from '../../shared/utils/response.js';
import { sanitizeAuthor } from '../catalogue/author.model.js';
import { Book, sanitizeBook } from '../catalogue/book.model.js';
import { BookEdition, sanitizeBookEdition } from '../catalogue/bookEdition.model.js';
import { LibraryItem, sanitizeLibraryItem } from './libraryItem.model.js';
import { Loan, sanitizeLoan } from './loan.model.js';

export function createPhysicalLibraryService() {
  async function assertOwnedItem(ownerId, itemId) {
    const item = await LibraryItem.findById(itemId);
    if (!item) {
      throw new AppError(404, 'NOT_FOUND', 'Physical library copy was not found.');
    }
    if (String(item.ownerId) !== String(ownerId)) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have access to this physical copy.');
    }
    return item;
  }

  async function assertOwnedLoan(ownerId, loanId, { selectContact = false } = {}) {
    const query = Loan.findById(loanId);
    if (selectContact) {
      query.select('+borrowerContact');
    }
    const loan = await query;
    if (!loan) {
      throw new AppError(404, 'NOT_FOUND', 'Loan record was not found.');
    }
    if (String(loan.ownerId) !== String(ownerId)) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have access to this loan record.');
    }
    return loan;
  }

  async function hydrateItems(items) {
    if (!items.length) return [];

    const editionIds = Array.from(new Set(items.map((i) => String(i.editionId))));
    const bookIds = Array.from(new Set(items.map((i) => String(i.bookId))));
    const itemIds = items.map((i) => i._id);

    const [editions, books, activeLoans] = await Promise.all([
      BookEdition.find({ _id: { $in: editionIds } }),
      Book.find({ _id: { $in: bookIds } }).populate('authors'),
      Loan.find({ libraryItemId: { $in: itemIds }, isActive: true }),
    ]);

    const editionMap = new Map(editions.map((e) => [String(e._id), sanitizeBookEdition(e)]));
    const bookMap = new Map(
      books.map((b) => [String(b._id), sanitizeBook(b, { sanitizeAuthorFn: sanitizeAuthor })]),
    );
    const activeLoanMap = new Map(
      activeLoans.map((l) => [
        String(l.libraryItemId),
        sanitizeLoan(l, { includePrivateContact: false }),
      ]),
    );

    return items.map((item) => {
      const base = sanitizeLibraryItem(item);
      return {
        ...base,
        edition: editionMap.get(base.editionId) || null,
        book: bookMap.get(base.bookId) || null,
        activeLoan: activeLoanMap.get(base.id) || null,
      };
    });
  }

  async function computeCollectionSummary(ownerId) {
    const [allItems, activeLoanCount, overdueLoanCount] = await Promise.all([
      LibraryItem.find({ ownerId }).select('ownershipType purchasePrice currency'),
      Loan.countDocuments({ ownerId, isActive: true }),
      Loan.countDocuments({ ownerId, isActive: true, dueDate: { $lt: new Date() } }),
    ]);

    const counts = {
      totalCopies: allItems.length,
      owned: 0,
      borrowed: 0,
      wishlist: 0,
      activeLoans: activeLoanCount,
      overdueLoans: overdueLoanCount,
    };

    const spendMap = new Map();
    for (const item of allItems) {
      if (item.ownershipType === 'owned') counts.owned += 1;
      else if (item.ownershipType === 'borrowed') counts.borrowed += 1;
      else if (item.ownershipType === 'wishlist') counts.wishlist += 1;

      if (
        item.ownershipType === 'owned' &&
        typeof item.purchasePrice === 'number' &&
        item.purchasePrice > 0 &&
        item.currency
      ) {
        const curr = item.currency.toUpperCase();
        const current = spendMap.get(curr) || { currency: curr, totalSpend: 0, itemCount: 0 };
        current.totalSpend = Number((current.totalSpend + item.purchasePrice).toFixed(2));
        current.itemCount += 1;
        spendMap.set(curr, current);
      }
    }

    return {
      counts,
      spendByCurrency: Array.from(spendMap.values()).sort((a, b) =>
        a.currency.localeCompare(b.currency),
      ),
    };
  }

  async function listItems(
    ownerId,
    { q, ownershipType, condition, onLoan, editionId, page = 1, limit = 24 } = {},
  ) {
    const filter = { ownerId };
    if (ownershipType) filter.ownershipType = ownershipType;
    if (condition) filter.condition = condition;
    if (editionId) filter.editionId = editionId;

    const rawItems = await LibraryItem.find(filter).sort({ createdAt: -1 });
    let hydrated = await hydrateItems(rawItems);

    if (onLoan === 'true') {
      hydrated = hydrated.filter((item) => Boolean(item.activeLoan));
    } else if (onLoan === 'false') {
      hydrated = hydrated.filter((item) => !item.activeLoan);
    }

    if (q) {
      const needle = q.trim().toLowerCase();
      hydrated = hydrated.filter((item) => {
        const titleMatch = item.book?.title?.toLowerCase().includes(needle);
        const authorMatch = item.book?.authors?.some((a) =>
          a.name?.toLowerCase().includes(needle),
        );
        const isbnMatch =
          item.edition?.isbn13?.toLowerCase().includes(needle) ||
          item.edition?.isbn10?.toLowerCase().includes(needle);
        const copyMatch =
          item.copyLabel?.toLowerCase().includes(needle) ||
          item.physicalLocation?.toLowerCase().includes(needle) ||
          item.barcode?.toLowerCase().includes(needle) ||
          item.seller?.toLowerCase().includes(needle);
        return Boolean(titleMatch || authorMatch || isbnMatch || copyMatch);
      });
    }

    const total = hydrated.length;
    const start = (page - 1) * limit;
    const items = hydrated.slice(start, start + limit);
    const summary = await computeCollectionSummary(ownerId);

    return {
      items,
      summary,
      pagination: buildPaginationMeta({ page, limit, total }),
    };
  }

  async function getItemById(ownerId, itemId) {
    const item = await assertOwnedItem(ownerId, itemId);
    const [hydrated] = await hydrateItems([item]);
    return { item: hydrated };
  }

  async function createItem(ownerId, payload) {
    const edition = await BookEdition.findById(payload.editionId);
    if (!edition) {
      throw new AppError(404, 'NOT_FOUND', 'Book edition was not found.');
    }

    const item = await LibraryItem.create({
      ownerId,
      editionId: edition._id,
      bookId: edition.bookId,
      ownershipType: payload.ownershipType,
      copyLabel: payload.copyLabel ?? null,
      condition: payload.condition,
      purchaseDate: payload.purchaseDate ? new Date(payload.purchaseDate) : null,
      purchasePrice: payload.purchasePrice ?? null,
      currency: payload.currency ?? null,
      seller: payload.seller ?? null,
      physicalLocation: payload.physicalLocation ?? null,
      barcode: payload.barcode ?? edition.isbn13 ?? null,
      notes: payload.notes ?? null,
    });

    const [hydrated] = await hydrateItems([item]);
    return { item: hydrated };
  }

  async function updateItem(ownerId, itemId, updates) {
    const item = await assertOwnedItem(ownerId, itemId);

    if (updates.ownershipType !== undefined) item.ownershipType = updates.ownershipType;
    if (updates.copyLabel !== undefined) item.copyLabel = updates.copyLabel;
    if (updates.condition !== undefined) item.condition = updates.condition;
    if (updates.purchaseDate !== undefined) {
      item.purchaseDate = updates.purchaseDate ? new Date(updates.purchaseDate) : null;
    }
    if (updates.purchasePrice !== undefined) item.purchasePrice = updates.purchasePrice;
    if (updates.currency !== undefined) item.currency = updates.currency;
    if (updates.seller !== undefined) item.seller = updates.seller;
    if (updates.physicalLocation !== undefined) {
      item.physicalLocation = updates.physicalLocation;
    }
    if (updates.barcode !== undefined) item.barcode = updates.barcode;
    if (updates.notes !== undefined) item.notes = updates.notes;

    if (
      item.purchasePrice !== null &&
      item.purchasePrice !== undefined &&
      !item.currency
    ) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'Currency is required when purchasePrice is set.',
      );
    }

    await item.save();
    const [hydrated] = await hydrateItems([item]);
    return { item: hydrated };
  }

  async function deleteItem(ownerId, itemId) {
    const item = await assertOwnedItem(ownerId, itemId);
    const activeLoan = await Loan.findOne({ libraryItemId: item._id, isActive: true });
    if (activeLoan) {
      throw new AppError(
        409,
        'ACTIVE_LOAN_EXISTS',
        'Return the active loan before deleting this copy.',
      );
    }

    await Loan.deleteMany({ libraryItemId: item._id });
    await item.deleteOne();
    return { deleted: true, id: String(item._id) };
  }

  async function hydrateLoans(loans, { includePrivateContact = false } = {}) {
    if (!loans.length) return [];
    const itemIds = Array.from(new Set(loans.map((l) => String(l.libraryItemId))));
    const items = await LibraryItem.find({ _id: { $in: itemIds } });
    const hydratedItems = await hydrateItems(items);
    const itemMap = new Map(hydratedItems.map((i) => [i.id, i]));

    return loans.map((loan) => {
      const sanitized = sanitizeLoan(loan, { includePrivateContact });
      return {
        ...sanitized,
        libraryItem: itemMap.get(sanitized.libraryItemId) || null,
      };
    });
  }

  async function listLoans(ownerId, { status, libraryItemId, page = 1, limit = 24 } = {}) {
    const filter = { ownerId };
    if (libraryItemId) filter.libraryItemId = libraryItemId;

    if (status === 'active') {
      filter.isActive = true;
    } else if (status === 'returned') {
      filter.isActive = false;
    } else if (status === 'overdue') {
      filter.isActive = true;
      filter.dueDate = { $lt: new Date() };
    }

    const total = await Loan.countDocuments(filter);
    const loans = await Loan.find(filter)
      .sort({ isActive: -1, dueDate: 1, loanedAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit);

    // List endpoint never exposes restricted borrowerContact
    const hydrated = await hydrateLoans(loans, { includePrivateContact: false });

    return {
      loans: hydrated,
      pagination: buildPaginationMeta({ page, limit, total }),
    };
  }

  async function getLoanById(ownerId, loanId) {
    const loan = await assertOwnedLoan(ownerId, loanId, { selectContact: true });
    const [hydrated] = await hydrateLoans([loan], { includePrivateContact: true });
    return { loan: hydrated };
  }

  async function createLoan(ownerId, payload) {
    const item = await assertOwnedItem(ownerId, payload.libraryItemId);
    if (item.ownershipType === 'wishlist') {
      throw new AppError(
        400,
        'CANNOT_LEND_WISHLIST',
        'Wishlist items cannot be checked out on loan.',
      );
    }

    const existingActive = await Loan.findOne({
      libraryItemId: item._id,
      isActive: true,
    });
    if (existingActive) {
      throw new AppError(
        409,
        'COPY_ALREADY_LENT',
        'This physical copy already has an active loan.',
      );
    }

    let loan;
    try {
      loan = await Loan.create({
        ownerId,
        libraryItemId: item._id,
        borrowerAlias: payload.borrowerAlias,
        borrowerContact: payload.borrowerContact ?? null,
        loanedAt: payload.loanedAt ? new Date(payload.loanedAt) : new Date(),
        dueDate: payload.dueDate ? new Date(payload.dueDate) : null,
        returnedAt: null,
        isActive: true,
        reminderEnabled: payload.reminderEnabled ?? true,
        notes: payload.notes ?? null,
      });
    } catch (error) {
      if (error?.code === 11000) {
        throw new AppError(
          409,
          'COPY_ALREADY_LENT',
          'This physical copy already has an active loan.',
        );
      }
      throw error;
    }

    const [hydrated] = await hydrateLoans([loan], { includePrivateContact: false });
    return { loan: hydrated };
  }

  async function updateLoan(ownerId, loanId, updates) {
    const loan = await assertOwnedLoan(ownerId, loanId, { selectContact: true });

    if (updates.borrowerAlias !== undefined) loan.borrowerAlias = updates.borrowerAlias;
    if (updates.borrowerContact !== undefined) loan.borrowerContact = updates.borrowerContact;
    if (updates.dueDate !== undefined) {
      loan.dueDate = updates.dueDate ? new Date(updates.dueDate) : null;
    }
    if (updates.reminderEnabled !== undefined) {
      loan.reminderEnabled = updates.reminderEnabled;
    }
    if (updates.notes !== undefined) loan.notes = updates.notes;

    await loan.save();
    const [hydrated] = await hydrateLoans([loan], { includePrivateContact: false });
    return { loan: hydrated };
  }

  async function returnLoan(ownerId, loanId) {
    const loan = await assertOwnedLoan(ownerId, loanId);
    if (!loan.isActive) {
      throw new AppError(409, 'LOAN_ALREADY_RETURNED', 'This loan has already been returned.');
    }

    loan.returnedAt = new Date();
    loan.isActive = false;
    await loan.save();

    const [hydrated] = await hydrateLoans([loan], { includePrivateContact: false });
    return { loan: hydrated };
  }

  return {
    listItems,
    getItemById,
    createItem,
    updateItem,
    deleteItem,
    listLoans,
    getLoanById,
    createLoan,
    updateLoan,
    returnLoan,
  };
}
