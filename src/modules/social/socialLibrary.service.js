import { AppError } from '../../shared/utils/errors.js';
import { sanitizeAuthor } from '../catalogue/author.model.js';
import { Book, sanitizeBook } from '../catalogue/book.model.js';
import { BookEdition, sanitizeBookEdition } from '../catalogue/bookEdition.model.js';
import { Shelf, sanitizeShelf } from '../shelves/shelf.model.js';
import { ShelfItem } from '../shelves/shelfItem.model.js';
import { UserBook } from '../shelves/userBook.model.js';
import { User } from '../users/user.model.js';
import { Bookcase, sanitizeBookcase } from '../virtualLibrary/bookcase.model.js';
import { ShelfPlacement, sanitizeShelfPlacement } from '../virtualLibrary/shelfPlacement.model.js';
import { VirtualLibrary, sanitizeVirtualLibrary } from '../virtualLibrary/virtualLibrary.model.js';
import { VirtualShelf, sanitizeVirtualShelf } from '../virtualLibrary/virtualShelf.model.js';
import { assertProfileViewable } from './socialPrivacy.helper.js';
import { VirtualLibraryLike } from './virtualLibraryLike.model.js';

function toSafePublicUserBook(ub) {
  return {
    id: String(ub._id),
    bookId: String(ub.bookId),
    selectedEditionId: ub.selectedEditionId ? String(ub.selectedEditionId) : null,
    status: ub.status,
  };
}

export function createSocialLibraryService() {
  async function getPublicUserLibrary(targetUserId, viewer = null, query = {}) {
    const targetUser = await User.findById(targetUserId).select('username preferences.privacy');
    if (!targetUser) {
      throw new AppError(404, 'NOT_FOUND', 'Reader was not found.');
    }

    const viewerId = viewer?.id || null;
    await assertProfileViewable({ viewerId, targetUser, allowSelf: true });

    const publicRooms = await VirtualLibrary.find({
      ownerId: targetUser._id,
      visibility: 'public',
    }).sort({ isDefault: -1, createdAt: 1 });

    if (!publicRooms.length) {
      return {
        profile: {
          id: String(targetUser._id),
          username: targetUser.username,
          profileVisibility: targetUser.preferences?.privacy?.profileVisibility || 'private',
        },
        rooms: [],
        activeRoom: null,
        likedByMe: false,
        bookcases: [],
        virtualShelves: [],
        publicShelves: [],
        placements: [],
      };
    }

    let selectedRoom = publicRooms[0];
    if (query.libraryId) {
      const match = publicRooms.find((r) => String(r._id) === String(query.libraryId));
      if (!match) {
        throw new AppError(403, 'LIBRARY_PRIVATE', 'This virtual library room is private or unavailable.');
      }
      selectedRoom = match;
    }

    const [publicShelves, bookcases, virtualShelves, rawPlacements, myLike] = await Promise.all([
      Shelf.find({ userId: targetUser._id, visibility: 'public' }).sort({ sortOrder: 1, createdAt: 1 }),
      Bookcase.find({ virtualLibraryId: selectedRoom._id }).sort({ orderIndex: 1 }),
      VirtualShelf.find({ virtualLibraryId: selectedRoom._id }).sort({ orderIndex: 1 }),
      ShelfPlacement.find({ virtualLibraryId: selectedRoom._id }).sort({ slotIndex: 1 }),
      viewerId
        ? VirtualLibraryLike.exists({ virtualLibraryId: selectedRoom._id, userId: viewerId })
        : null,
    ]);

    const sanitizedPublicShelves = publicShelves.map((s) => sanitizeShelf(s));
    const publicShelfById = new Map(sanitizedPublicShelves.map((s) => [s.id, s]));
    const publicShelfIds = publicShelves.map((s) => s._id);

    const publicShelfItems = publicShelfIds.length
      ? await ShelfItem.find({
          userId: targetUser._id,
          shelfId: { $in: publicShelfIds },
        })
      : [];

    const shelvesByUserBook = new Map();
    const publicUserBookIds = new Set();
    for (const item of publicShelfItems) {
      const ubId = String(item.userBookId);
      const shelf = publicShelfById.get(String(item.shelfId));
      if (!shelf) continue;
      publicUserBookIds.add(ubId);
      if (!shelvesByUserBook.has(ubId)) shelvesByUserBook.set(ubId, []);
      shelvesByUserBook.get(ubId).push(shelf);
    }

    const visibleUserBooks = publicUserBookIds.size
      ? await UserBook.find({
          _id: { $in: Array.from(publicUserBookIds) },
          userId: targetUser._id,
          isArchived: false,
          status: { $ne: 'dnf' },
        })
      : [];

    const visibleUserBookMap = new Map(visibleUserBooks.map((ub) => [String(ub._id), ub]));
    const visibleBookIds = Array.from(new Set(visibleUserBooks.map((ub) => String(ub.bookId))));
    const editionIds = Array.from(
      new Set(
        visibleUserBooks
          .map((ub) => (ub.selectedEditionId ? String(ub.selectedEditionId) : null))
          .filter(Boolean),
      ),
    );

    const [books, selectedEditions, fallbackEditions] = await Promise.all([
      visibleBookIds.length
        ? Book.find({ _id: { $in: visibleBookIds }, reviewStatus: { $ne: 'rejected' } }).populate(
            'authors',
          )
        : [],
      editionIds.length ? BookEdition.find({ _id: { $in: editionIds } }) : [],
      visibleBookIds.length
        ? BookEdition.find({ bookId: { $in: visibleBookIds } }).sort({ createdAt: 1 })
        : [],
    ]);

    const visibleBookMap = new Map(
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

    const safePlacements = [];
    for (const placement of rawPlacements) {
      const ub = visibleUserBookMap.get(String(placement.userBookId));
      if (!ub) continue;
      const book = visibleBookMap.get(String(ub.bookId));
      if (!book) continue;
      const edition =
        (ub.selectedEditionId && editionMap.get(`id:${String(ub.selectedEditionId)}`)) ||
        editionMap.get(`book:${String(ub.bookId)}`) ||
        null;

      safePlacements.push({
        placement: sanitizeShelfPlacement(placement),
        userBook: toSafePublicUserBook(ub),
        book,
        edition,
        shelves: shelvesByUserBook.get(String(ub._id)) || [],
      });
    }

    return {
      profile: {
        id: String(targetUser._id),
        username: targetUser.username,
        profileVisibility: targetUser.preferences?.privacy?.profileVisibility || 'private',
      },
      rooms: publicRooms.map((r) => sanitizeVirtualLibrary(r)),
      activeRoom: sanitizeVirtualLibrary(selectedRoom),
      likedByMe: Boolean(myLike),
      bookcases: bookcases.map((bc) => sanitizeBookcase(bc)),
      virtualShelves: virtualShelves.map((vs) => sanitizeVirtualShelf(vs)),
      publicShelves: sanitizedPublicShelves,
      placements: safePlacements,
    };
  }

  async function toggleLibraryLike(libraryId, viewerId, { unlike = false } = {}) {
    const room = await VirtualLibrary.findById(libraryId);
    if (!room) {
      throw new AppError(404, 'NOT_FOUND', 'Virtual library room was not found.');
    }

    if (room.visibility !== 'public') {
      throw new AppError(403, 'LIBRARY_PRIVATE', 'Only public virtual libraries can be liked.');
    }

    const owner = await User.findById(room.ownerId).select('username preferences.privacy');
    if (!owner) {
      throw new AppError(404, 'NOT_FOUND', 'Library owner was not found.');
    }

    await assertProfileViewable({ viewerId, targetUser: owner, allowSelf: true });

    if (unlike) {
      await VirtualLibraryLike.deleteOne({ virtualLibraryId: room._id, userId: viewerId });
    } else {
      try {
        await VirtualLibraryLike.create({ virtualLibraryId: room._id, userId: viewerId });
      } catch (err) {
        if (err?.code !== 11000) throw err;
      }
    }

    const likesCount = await VirtualLibraryLike.countDocuments({ virtualLibraryId: room._id });
    room.likesCount = likesCount;
    await room.save();

    return {
      libraryId: String(room._id),
      likesCount,
      likedByMe: !unlike,
    };
  }

  return {
    getPublicUserLibrary,
    toggleLibraryLike,
  };
}
