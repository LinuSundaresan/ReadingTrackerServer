import { runInTransaction } from '../../config/db.js';
import { AppError } from '../../shared/utils/errors.js';
import { assertUserHasPremium } from '../billing/billing.service.js';
import { sanitizeAuthor } from '../catalogue/author.model.js';
import { Book, sanitizeBook } from '../catalogue/book.model.js';
import { BookEdition, sanitizeBookEdition } from '../catalogue/bookEdition.model.js';
import { ReadingCycle, sanitizeReadingCycle } from '../reading/readingCycle.model.js';
import { Shelf, sanitizeShelf } from '../shelves/shelf.model.js';
import { ShelfItem } from '../shelves/shelfItem.model.js';
import { UserBook, sanitizeUserBook } from '../shelves/userBook.model.js';
import { DEFAULT_AMBIENT_SETTINGS, DEFAULT_DECORATION_ITEMS } from '../store/catalogConstants.js';
import { ensureStarterEntitlements, ensureStoreCatalog } from '../store/coinsConsumer.service.js';
import { DecorationItem } from '../store/decorationItem.model.js';
import { LibraryTheme } from '../store/libraryTheme.model.js';
import { UserInventory } from '../store/userInventory.model.js';
import { Bookcase, sanitizeBookcase } from './bookcase.model.js';
import { validateRoomLayout } from './layoutValidator.js';
import { ShelfPlacement, sanitizeShelfPlacement } from './shelfPlacement.model.js';
import { VirtualLibrary, sanitizeVirtualLibrary } from './virtualLibrary.model.js';
import { VirtualShelf, sanitizeVirtualShelf } from './virtualShelf.model.js';

const DEFAULT_DECORATIONS = [
  {
    key: 'dec-lamp',
    type: 'reading_lamp',
    x: 1090,
    y: 632,
    width: 82,
    height: 104,
    label: 'Warm Brass Lamp',
  },
  {
    key: 'dec-fern',
    type: 'potted_fern',
    x: 24,
    y: 634,
    width: 84,
    height: 108,
    label: 'Potted Fern',
  },
  {
    key: 'dec-bookend-top',
    type: 'oak_bookends',
    x: 966,
    y: 194,
    width: 44,
    height: 72,
    label: 'Oak Bookend',
  },
];

const DEFAULT_SHELVES_LAYOUT = [
  {
    label: 'Top Alcove Shelf',
    x: 190,
    y: 274,
    width: 820,
    baselineY: 266,
    maxCapacity: 9,
    orderIndex: 0,
  },
  {
    label: 'Middle Reading Shelf',
    x: 190,
    y: 484,
    width: 820,
    baselineY: 476,
    maxCapacity: 9,
    orderIndex: 1,
  },
  {
    label: 'Lower Oak Shelf',
    x: 190,
    y: 694,
    width: 820,
    baselineY: 686,
    maxCapacity: 9,
    orderIndex: 2,
  },
];

export function createVirtualLibraryService() {
  const defaultLibraryInitLocks = new Map();

  async function runSerializedLibraryInit(ownerId, fn) {
    const key = String(ownerId);
    const prev = defaultLibraryInitLocks.get(key) || Promise.resolve();
    let nextPromise;
    nextPromise = prev
      .catch(() => {})
      .then(fn)
      .finally(() => {
        if (defaultLibraryInitLocks.get(key) === nextPromise) {
          defaultLibraryInitLocks.delete(key);
        }
      });
    defaultLibraryInitLocks.set(key, nextPromise);
    return nextPromise;
  }

  async function seedBookcaseAndShelves({ ownerId, library, title = 'Main Arched Bookcase' }) {
    const bookcase = await Bookcase.create({
      ownerId,
      virtualLibraryId: library._id,
      title,
      x: 130,
      y: 44,
      width: 940,
      height: 692,
      style: 'arched_oak',
      orderIndex: 0,
    });

    const shelves = await VirtualShelf.insertMany(
      DEFAULT_SHELVES_LAYOUT.map((def) => ({
        ownerId,
        virtualLibraryId: library._id,
        bookcaseId: bookcase._id,
        ...def,
      })),
    );

    return { bookcase, shelves };
  }

  async function ensureDefaultLibrary(ownerId) {
    return runSerializedLibraryInit(ownerId, async () => {
      let library = await VirtualLibrary.findOne({ ownerId, isDefault: true });
      if (!library) {
        try {
          library = await VirtualLibrary.create({
            ownerId,
            name: 'My Cozy Bookcase',
            roomTheme: 'cozy_corner',
            visibility: 'private',
            isDefault: true,
            logicalWidth: 1200,
            logicalHeight: 820,
            decorations: DEFAULT_DECORATIONS,
            revision: 1,
          });
        } catch (error) {
          if (error?.code === 11000) {
            library = await VirtualLibrary.findOne({ ownerId, isDefault: true });
          } else {
            throw error;
          }
        }
      }

      let bookcases = await Bookcase.find({ virtualLibraryId: library._id }).sort({ orderIndex: 1 });
      let shelves = await VirtualShelf.find({ virtualLibraryId: library._id }).sort({ orderIndex: 1 });

      if (!bookcases.length) {
        const seeded = await seedBookcaseAndShelves({ ownerId, library });
        bookcases = [seeded.bookcase];
        shelves = seeded.shelves;
      } else if (!shelves.length) {
        shelves = await VirtualShelf.insertMany(
          DEFAULT_SHELVES_LAYOUT.map((def) => ({
            ownerId,
            virtualLibraryId: library._id,
            bookcaseId: bookcases[0]._id,
            ...def,
          })),
        );
      }

      return { library, bookcases, shelves };
    });
  }

  async function syncInitialDefaultPlacements({ ownerId, library, shelves, userBooks }) {
    const activeBookIds = new Set(userBooks.map((ub) => String(ub._id)));
    const existingPlacements = await ShelfPlacement.find({ virtualLibraryId: library._id }).sort({
      slotIndex: 1,
    });

    const staleIds = existingPlacements
      .filter((p) => !activeBookIds.has(String(p.userBookId)))
      .map((p) => p._id);
    if (staleIds.length) {
      await ShelfPlacement.deleteMany({ _id: { $in: staleIds } });
    }

    const validPlacements = existingPlacements.filter((p) =>
      activeBookIds.has(String(p.userBookId)),
    );

    // Only auto-place books on untouched initial default rooms (revision === 1)
    if (!library.isDefault || library.revision > 1 || !shelves.length) {
      return validPlacements;
    }

    const placedUserBookIds = new Set(validPlacements.map((p) => String(p.userBookId)));
    const unplacedBooks = userBooks.filter((ub) => !placedUserBookIds.has(String(ub._id)));

    if (!unplacedBooks.length) {
      return validPlacements;
    }

    const shelfLoadMap = new Map(shelves.map((s) => [String(s._id), 0]));
    for (const p of validPlacements) {
      const sid = String(p.virtualShelfId);
      shelfLoadMap.set(sid, (shelfLoadMap.get(sid) || 0) + 1);
    }

    const toCreate = [];
    for (let i = 0; i < unplacedBooks.length; i += 1) {
      const ub = unplacedBooks[i];
      const targetShelf =
        shelves.find((s) => (shelfLoadMap.get(String(s._id)) || 0) < s.maxCapacity) ||
        shelves[shelves.length - 1];
      const sid = String(targetShelf._id);
      const slotIndex = shelfLoadMap.get(sid) || 0;
      shelfLoadMap.set(sid, slotIndex + 1);

      const globalIdx = validPlacements.length + i;
      let displayMode = 'spine';
      if (ub.status === 'reading' || globalIdx % 4 === 0) {
        displayMode = 'cover';
      } else if (globalIdx % 5 === 4) {
        displayMode = 'stack';
      }

      const tiltDegrees = displayMode === 'spine' && globalIdx % 6 === 3 ? -6 : 0;

      toCreate.push({
        ownerId,
        virtualLibraryId: library._id,
        virtualShelfId: targetShelf._id,
        userBookId: ub._id,
        slotIndex,
        displayMode,
        tiltDegrees,
        stackGroupId: displayMode === 'stack' ? `stack-${sid}` : null,
        zIndex: slotIndex,
      });
    }

    for (const item of toCreate) {
      try {
        const created = await ShelfPlacement.create(item);
        validPlacements.push(created);
      } catch (error) {
        if (error?.code === 11000) {
          const existing = await ShelfPlacement.findOne({
            virtualLibraryId: item.virtualLibraryId,
            userBookId: item.userBookId,
          });
          if (existing) validPlacements.push(existing);
        } else {
          throw error;
        }
      }
    }

    return validPlacements;
  }

  async function buildHydratedRenderPayload({ ownerId, library, bookcases, shelves, q = '' }) {
    const userBooks = await UserBook.find({ userId: ownerId, isArchived: false }).sort({
      updatedAt: -1,
    });
    const placements = await syncInitialDefaultPlacements({
      ownerId,
      library,
      shelves,
      userBooks,
    });

    const userBookMap = new Map(userBooks.map((ub) => [String(ub._id), sanitizeUserBook(ub)]));
    const bookIds = Array.from(new Set(userBooks.map((ub) => String(ub.bookId))));
    const editionIds = Array.from(
      new Set(
        userBooks
          .map((ub) => (ub.selectedEditionId ? String(ub.selectedEditionId) : null))
          .filter(Boolean),
      ),
    );
    const userBookIds = userBooks.map((ub) => ub._id);

    const [books, selectedEditions, fallbackEditions, activeCycles, shelfItems, userShelves] =
      await Promise.all([
        bookIds.length ? Book.find({ _id: { $in: bookIds } }).populate('authors') : [],
        editionIds.length ? BookEdition.find({ _id: { $in: editionIds } }) : [],
        bookIds.length ? BookEdition.find({ bookId: { $in: bookIds } }).sort({ createdAt: 1 }) : [],
        userBookIds.length
          ? ReadingCycle.find({ userBookId: { $in: userBookIds }, isActive: true })
          : [],
        userBookIds.length ? ShelfItem.find({ userBookId: { $in: userBookIds } }) : [],
        Shelf.find({ userId: ownerId }),
      ]);

    const bookMap = new Map(
      books.map((b) => [String(b._id), sanitizeBook(b, { sanitizeAuthorFn: sanitizeAuthor })]),
    );
    const editionMap = new Map();
    for (const ed of fallbackEditions) {
      const bid = String(ed.bookId);
      if (!editionMap.has(`book:${bid}`)) {
        editionMap.set(`book:${bid}`, sanitizeBookEdition(ed));
      }
    }
    for (const ed of selectedEditions) {
      editionMap.set(`id:${String(ed._id)}`, sanitizeBookEdition(ed));
    }

    const cycleMap = new Map(
      activeCycles.map((c) => [String(c.userBookId), sanitizeReadingCycle(c)]),
    );
    const shelfById = new Map(userShelves.map((s) => [String(s._id), sanitizeShelf(s)]));
    const shelvesByUserBook = new Map();
    for (const si of shelfItems) {
      const ubId = String(si.userBookId);
      const shelf = shelfById.get(String(si.shelfId));
      if (!shelf) continue;
      if (!shelvesByUserBook.has(ubId)) shelvesByUserBook.set(ubId, []);
      shelvesByUserBook.get(ubId).push(shelf);
    }

    function hydrateUserBookEntry(ub) {
      const book = bookMap.get(ub.bookId) || null;
      const edition =
        (ub.selectedEditionId && editionMap.get(`id:${ub.selectedEditionId}`)) ||
        editionMap.get(`book:${ub.bookId}`) ||
        null;
      const activeCycle = cycleMap.get(ub.id) || null;
      const customShelves = shelvesByUserBook.get(ub.id) || [];
      return {
        userBook: ub,
        book,
        edition,
        shelves: customShelves,
        activeCycle,
        isCurrentlyReading: ub.status === 'reading' || Boolean(activeCycle),
      };
    }

    const normalizedSearch = q.trim().toLowerCase();
    function matchesSearch(hydratedEntry) {
      if (!normalizedSearch) return true;
      const title = (hydratedEntry.book?.title || '').toLowerCase();
      const authorsText = (hydratedEntry.book?.authors || [])
        .map((a) => a.name.toLowerCase())
        .join(' ');
      const tagsText = (hydratedEntry.userBook.tags || []).join(' ').toLowerCase();
      const shelvesText = hydratedEntry.shelves.map((s) => s.name.toLowerCase()).join(' ');
      return (
        title.includes(normalizedSearch) ||
        authorsText.includes(normalizedSearch) ||
        tagsText.includes(normalizedSearch) ||
        shelvesText.includes(normalizedSearch)
      );
    }

    const hydratedPlacements = [];
    const placedUserBookIds = new Set();

    for (const raw of placements) {
      const p = sanitizeShelfPlacement(raw);
      placedUserBookIds.add(p.userBookId);
      const ub = userBookMap.get(p.userBookId);
      if (!ub) continue;

      const entry = hydrateUserBookEntry(ub);
      if (!matchesSearch(entry)) continue;

      hydratedPlacements.push({
        ...p,
        ...entry,
      });
    }

    hydratedPlacements.sort((a, b) => a.slotIndex - b.slotIndex || a.zIndex - b.zIndex);

    const unshelvedBooks = [];
    for (const ub of userBookMap.values()) {
      if (placedUserBookIds.has(ub.id)) continue;
      const entry = hydrateUserBookEntry(ub);
      if (matchesSearch(entry)) {
        unshelvedBooks.push(entry);
      }
    }

    return {
      library: sanitizeVirtualLibrary(library),
      bookcases: bookcases.map(sanitizeBookcase),
      shelves: shelves.map(sanitizeVirtualShelf),
      placements: hydratedPlacements,
      unshelvedBooks,
      summary: {
        totalPlaced: hydratedPlacements.length,
        totalUnshelved: unshelvedBooks.length,
        currentlyReadingCount: hydratedPlacements.filter((p) => p.isCurrentlyReading).length,
      },
    };
  }

  async function assertOwnedLibrary(ownerId, libraryId, { session = null } = {}) {
    const query = VirtualLibrary.findById(libraryId);
    if (session) query.session(session);
    const library = await query;
    if (!library) {
      throw new AppError(404, 'NOT_FOUND', 'Virtual library room was not found.');
    }
    if (String(library.ownerId) !== String(ownerId)) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have access to this virtual library.');
    }
    return library;
  }

  async function getDefaultLibrary(ownerId, { q = '' } = {}) {
    const seeded = await ensureDefaultLibrary(ownerId);
    return buildHydratedRenderPayload({ ownerId, ...seeded, q });
  }

  async function getLibraryById(viewerId, libraryId, { q = '' } = {}) {
    const library = await VirtualLibrary.findById(libraryId);
    if (!library) {
      throw new AppError(404, 'NOT_FOUND', 'Virtual library was not found.');
    }
    if (String(library.ownerId) !== String(viewerId) && library.visibility === 'private') {
      throw new AppError(403, 'FORBIDDEN', 'You do not have access to this private library.');
    }

    const [bookcases, shelves] = await Promise.all([
      Bookcase.find({ virtualLibraryId: library._id }).sort({ orderIndex: 1 }),
      VirtualShelf.find({ virtualLibraryId: library._id }).sort({ orderIndex: 1 }),
    ]);

    return buildHydratedRenderPayload({
      ownerId: library.ownerId,
      library,
      bookcases,
      shelves,
      q,
    });
  }

  async function listLibraries(ownerId) {
    await ensureDefaultLibrary(ownerId);
    const libraries = await VirtualLibrary.find({ ownerId }).sort({ isDefault: -1, createdAt: 1 });
    const libIds = libraries.map((l) => l._id);

    const [bookcases, shelves, placements] = await Promise.all([
      Bookcase.find({ virtualLibraryId: { $in: libIds } }).select('virtualLibraryId'),
      VirtualShelf.find({ virtualLibraryId: { $in: libIds } }).select('virtualLibraryId'),
      ShelfPlacement.find({ virtualLibraryId: { $in: libIds } }).select('virtualLibraryId'),
    ]);

    const countBy = (docs) => {
      const map = new Map();
      for (const d of docs) {
        const key = String(d.virtualLibraryId);
        map.set(key, (map.get(key) || 0) + 1);
      }
      return map;
    };

    const bcCounts = countBy(bookcases);
    const shCounts = countBy(shelves);
    const plCounts = countBy(placements);

    return {
      libraries: libraries.map((lib) => {
        const sanitized = sanitizeVirtualLibrary(lib);
        return {
          ...sanitized,
          bookcaseCount: bcCounts.get(sanitized.id) || 0,
          shelfCount: shCounts.get(sanitized.id) || 0,
          placedBookCount: plCounts.get(sanitized.id) || 0,
        };
      }),
    };
  }

  async function assertOwnedTheme(ownerId, themeKey) {
    if (!themeKey) return;
    await ensureStoreCatalog();
    await ensureStarterEntitlements(ownerId);
    const themeDoc = await LibraryTheme.findOne({ key: themeKey, active: true });
    if (themeDoc?.isPremiumOnly) {
      await assertUserHasPremium(ownerId, `Theme "${themeDoc.name}"`);
      return;
    }
    const owned = await UserInventory.findOne({
      userId: ownerId,
      itemType: 'theme',
      itemKey: themeKey,
    });
    if (!owned || owned.quantity < 1) {
      throw new AppError(
        403,
        'LOCKED_ASSET',
        `Theme "${themeKey}" is locked. Unlock it in the Decor Store first.`,
        [{ itemType: 'theme', itemKey: themeKey }],
      );
    }
  }

  async function assertOwnedDecorations(ownerId, decorations) {
    if (!Array.isArray(decorations) || decorations.length === 0) return;
    await ensureStoreCatalog();
    await ensureStarterEntitlements(ownerId);

    const [inventoryDocs, catalogDocs] = await Promise.all([
      UserInventory.find({ userId: ownerId, itemType: 'decoration' }),
      DecorationItem.find({ active: true }),
    ]);

    const ownedQtyByKey = new Map(inventoryDocs.map((d) => [d.itemKey, Number(d.quantity || 0)]));
    const catalogByKey = new Map(
      (catalogDocs.length ? catalogDocs : DEFAULT_DECORATION_ITEMS).map((d) => [d.key, d]),
    );

    const requestedByType = new Map();
    for (const decor of decorations) {
      requestedByType.set(decor.type, (requestedByType.get(decor.type) || 0) + 1);
    }

    for (const [decorType, count] of requestedByType.entries()) {
      const ownedQty = ownedQtyByKey.get(decorType) || 0;
      const catalogItem = catalogByKey.get(decorType);
      if (ownedQty <= 0) {
        throw new AppError(
          403,
          'LOCKED_ASSET',
          `Decoration "${catalogItem?.name || decorType}" is locked. Unlock it in the Decor Store before placing it.`,
          [{ itemType: 'decoration', itemKey: decorType }],
        );
      }

      const effectiveAllowed = catalogItem?.isStarter
        ? Math.max(ownedQty, Number(catalogItem.maxOwned || 4))
        : ownedQty;

      if (count > effectiveAllowed) {
        throw new AppError(
          403,
          'LOCKED_ASSET',
          `You own ${effectiveAllowed} of "${catalogItem?.name || decorType}", cannot place ${count}.`,
          [{ itemType: 'decoration', itemKey: decorType, ownedQuantity: effectiveAllowed, requestedQuantity: count }],
        );
      }
    }
  }

  async function createLibrary(ownerId, payload) {
    await ensureDefaultLibrary(ownerId);
    const requestedTheme = payload.roomTheme ?? 'cozy_corner';
    await assertOwnedTheme(ownerId, requestedTheme);

    const library = await VirtualLibrary.create({
      ownerId,
      name: payload.name,
      roomTheme: requestedTheme,
      ambientSettings: {
        ...DEFAULT_AMBIENT_SETTINGS,
        ...(payload.ambientSettings || {}),
      },
      visibility: payload.visibility ?? 'private',
      isDefault: false,
      logicalWidth: 1200,
      logicalHeight: 820,
      decorations: DEFAULT_DECORATIONS,
      revision: 1,
    });

    const seeded = await seedBookcaseAndShelves({
      ownerId,
      library,
      title: `${payload.name} Bookcase`,
    });

    const hydrated = await buildHydratedRenderPayload({
      ownerId,
      library,
      bookcases: [seeded.bookcase],
      shelves: seeded.shelves,
    });

    return hydrated;
  }

  async function updateLibraryMetadata(ownerId, libraryId, updates) {
    const library = await assertOwnedLibrary(ownerId, libraryId);
    if (
      updates.expectedRevision !== undefined &&
      Number(updates.expectedRevision) !== Number(library.revision)
    ) {
      throw new AppError(
        409,
        'REVISION_CONFLICT',
        'Library settings changed in another session. Reload and retry.',
        [{ serverRevision: library.revision }],
      );
    }

    if (updates.roomTheme !== undefined) {
      await assertOwnedTheme(ownerId, updates.roomTheme);
      library.roomTheme = updates.roomTheme;
    }
    if (updates.name !== undefined) library.name = updates.name;
    if (updates.visibility !== undefined) library.visibility = updates.visibility;
    if (updates.ambientSettings !== undefined) {
      library.ambientSettings = {
        ...DEFAULT_AMBIENT_SETTINGS,
        ...(library.ambientSettings?.toObject
          ? library.ambientSettings.toObject()
          : library.ambientSettings || {}),
        ...updates.ambientSettings,
      };
    }
    library.revision += 1;

    await library.save();
    return { library: sanitizeVirtualLibrary(library) };
  }

  async function getLibraryLayout(ownerId, libraryId, { q = '' } = {}) {
    const library = await assertOwnedLibrary(ownerId, libraryId);
    const [bookcases, shelves] = await Promise.all([
      Bookcase.find({ virtualLibraryId: library._id }).sort({ orderIndex: 1 }),
      VirtualShelf.find({ virtualLibraryId: library._id }).sort({ orderIndex: 1 }),
    ]);
    return buildHydratedRenderPayload({ ownerId, library, bookcases, shelves, q });
  }

  async function saveLibraryLayout(ownerId, libraryId, payload) {
    const existing = await assertOwnedLibrary(ownerId, libraryId);
    if (Number(payload.expectedRevision) !== Number(existing.revision)) {
      throw new AppError(
        409,
        'REVISION_CONFLICT',
        `Stale layout revision (${payload.expectedRevision}). Current server revision is ${existing.revision}. Reload to see the latest changes.`,
        [{ serverRevision: existing.revision }],
      );
    }

    const userBooks = await UserBook.find({ userId: ownerId, isArchived: false }).select('_id');
    const ownedUserBookIds = new Set(userBooks.map((ub) => String(ub._id)));

    validateRoomLayout({
      logicalWidth: existing.logicalWidth,
      logicalHeight: existing.logicalHeight,
      bookcases: payload.bookcases,
      shelves: payload.shelves,
      placements: payload.placements,
      ownedUserBookIds,
    });

    if (payload.decorations !== undefined) {
      await assertOwnedDecorations(ownerId, payload.decorations);
    }

    await Promise.all([
      VirtualLibrary.createCollection().catch(() => {}),
      Bookcase.createCollection().catch(() => {}),
      VirtualShelf.createCollection().catch(() => {}),
      ShelfPlacement.createCollection().catch(() => {}),
    ]);

    await runInTransaction(async (mongoSession) => {
      const updatedLibrary = await VirtualLibrary.findOneAndUpdate(
        { _id: existing._id, ownerId, revision: payload.expectedRevision },
        {
          $set: {
            ...(payload.decorations !== undefined ? { decorations: payload.decorations } : {}),
          },
          $inc: { revision: 1 },
        },
        { returnDocument: 'after', session: mongoSession },
      );

      if (!updatedLibrary) {
        const latest = await VirtualLibrary.findById(existing._id).session(mongoSession);
        throw new AppError(
          409,
          'REVISION_CONFLICT',
          'Layout was modified concurrently in another tab. Reload and retry.',
          [{ serverRevision: latest?.revision ?? null }],
        );
      }

      // Replace room's bookcases, shelves, and visual placements atomically
      await Promise.all([
        ShelfPlacement.deleteMany({ virtualLibraryId: existing._id }, { session: mongoSession }),
        VirtualShelf.deleteMany({ virtualLibraryId: existing._id }, { session: mongoSession }),
        Bookcase.deleteMany({ virtualLibraryId: existing._id }, { session: mongoSession }),
      ]);

      const bookcaseIdByKey = new Map();
      for (const bc of payload.bookcases) {
        const key = String(bc.id || bc.clientKey);
        const doc = new Bookcase({
          ...(bc.id ? { _id: bc.id } : {}),
          ownerId,
          virtualLibraryId: existing._id,
          title: bc.title,
          x: bc.x,
          y: bc.y,
          width: bc.width,
          height: bc.height,
          style: bc.style,
          orderIndex: bc.orderIndex,
        });
        await doc.save({ session: mongoSession });
        bookcaseIdByKey.set(key, doc._id);
      }

      const shelfIdByKey = new Map();
      for (const shelf of payload.shelves) {
        const key = String(shelf.id || shelf.clientKey);
        const bcRef = String(shelf.bookcaseId || shelf.bookcaseKey);
        const resolvedBookcaseId = bookcaseIdByKey.get(bcRef);
        const doc = new VirtualShelf({
          ...(shelf.id ? { _id: shelf.id } : {}),
          ownerId,
          virtualLibraryId: existing._id,
          bookcaseId: resolvedBookcaseId,
          label: shelf.label,
          x: shelf.x,
          y: shelf.y,
          width: shelf.width,
          baselineY: shelf.baselineY,
          maxCapacity: shelf.maxCapacity,
          orderIndex: shelf.orderIndex,
        });
        await doc.save({ session: mongoSession });
        shelfIdByKey.set(key, doc._id);
      }

      if (payload.placements.length) {
        const docs = payload.placements.map((p) => ({
          ownerId,
          virtualLibraryId: existing._id,
          virtualShelfId: shelfIdByKey.get(String(p.virtualShelfId || p.shelfKey)),
          userBookId: p.userBookId,
          slotIndex: p.slotIndex,
          displayMode: p.displayMode,
          tiltDegrees: p.displayMode === 'stack' ? 0 : p.tiltDegrees ?? 0,
          stackGroupId: p.stackGroupId ?? null,
          zIndex: p.zIndex ?? p.slotIndex,
        }));
        await ShelfPlacement.insertMany(docs, { session: mongoSession });
      }
    });

    return getLibraryLayout(ownerId, existing._id);
  }

  return {
    ensureDefaultLibrary,
    getDefaultLibrary,
    getLibraryById,
    listLibraries,
    createLibrary,
    updateLibraryMetadata,
    getLibraryLayout,
    saveLibraryLayout,
  };
}
