import { AppError } from '../../shared/utils/errors.js';
import { Book } from '../catalogue/book.model.js';
import { sanitizePlainText } from '../journal/journalSanitizer.js';
import { ReadingCycle } from '../reading/readingCycle.model.js';
import { getBidirectionalBlockedIds, isBlockedBetween } from '../social/socialPrivacy.helper.js';
import { BuddyRead, sanitizeBuddyRead } from './buddyRead.model.js';

export function createBuddyReadsService() {
  async function computeCanonicalCycleSnapshot(userId, bookId) {
    const cycle = await ReadingCycle.findOne({
      userId,
      bookId,
      status: { $in: ['active', 'completed'] },
    }).sort({ isActive: -1, updatedAt: -1 });

    if (!cycle) {
      return {
        sharedProgressPercent: 0,
        sharedUnit: null,
        sharedPosition: 0,
        progressUpdatedAt: new Date(),
      };
    }

    let pct = 0;
    if (cycle.status === 'completed') {
      pct = 100;
    } else if (cycle.unit === 'percentage') {
      pct = Math.min(100, Math.max(0, Math.round(Number(cycle.currentPosition || 0))));
    } else if (Number(cycle.total || 0) > 0) {
      pct = Math.min(
        100,
        Math.max(0, Math.round((Number(cycle.currentPosition || 0) / Number(cycle.total)) * 100)),
      );
    }

    return {
      sharedProgressPercent: pct,
      sharedUnit: cycle.unit || 'page',
      sharedPosition: Number(cycle.currentPosition || 0),
      progressUpdatedAt: new Date(),
    };
  }

  async function syncOptedInParticipants(buddyRead) {
    let changed = false;
    for (const p of buddyRead.participants || []) {
      if (p.status === 'joined' && p.shareProgress) {
        const snap = await computeCanonicalCycleSnapshot(p.userId, buddyRead.bookId);
        p.sharedProgressPercent = snap.sharedProgressPercent;
        p.sharedUnit = snap.sharedUnit;
        p.sharedPosition = snap.sharedPosition;
        p.progressUpdatedAt = snap.progressUpdatedAt;
        changed = true;
      } else if (!p.shareProgress && p.sharedProgressPercent !== null) {
        p.sharedProgressPercent = null;
        p.sharedUnit = null;
        p.sharedPosition = null;
        p.progressUpdatedAt = null;
        changed = true;
      }
    }
    if (changed) {
      await buddyRead.save();
    }
  }

  async function listBuddyReads(userId) {
    const docs = await BuddyRead.find({
      'participants.userId': userId,
    })
      .populate({ path: 'bookId', select: 'title' })
      .populate({ path: 'participants.userId', select: 'username' })
      .populate({ path: 'notes.authorId', select: 'username' })
      .sort({ updatedAt: -1 });

    for (const doc of docs) {
      await syncOptedInParticipants(doc);
    }

    return {
      buddyReads: docs.map((d) => sanitizeBuddyRead(d, { viewerId: userId })),
    };
  }

  async function createBuddyRead(userId, payload) {
    const book = await Book.findById(payload.bookId);
    if (!book) {
      throw new AppError(404, 'BOOK_NOT_FOUND', 'Book was not found.');
    }

    const blockedIds = new Set(await getBidirectionalBlockedIds(userId));
    const partnerIds = Array.from(
      new Set((payload.partnerIds || []).filter((id) => String(id) !== String(userId))),
    );
    for (const pid of partnerIds) {
      if (blockedIds.has(String(pid))) {
        throw new AppError(403, 'CONTENT_HIDDEN', 'Cannot invite a blocked user to a buddy read.');
      }
    }

    const creatorSnap = payload.shareProgress
      ? await computeCanonicalCycleSnapshot(userId, book._id)
      : { sharedProgressPercent: null, sharedUnit: null, sharedPosition: null, progressUpdatedAt: null };

    const participants = [
      {
        userId,
        status: 'joined',
        shareProgress: Boolean(payload.shareProgress),
        spoilerChapter: Number(payload.spoilerChapter ?? 0),
        ...creatorSnap,
        joinedAt: new Date(),
      },
      ...partnerIds.map((pid) => ({
        userId: pid,
        status: 'invited',
        shareProgress: false,
        spoilerChapter: 0,
        sharedProgressPercent: null,
        sharedUnit: null,
        sharedPosition: null,
        joinedAt: null,
      })),
    ];

    const created = await BuddyRead.create({
      title: sanitizePlainText(payload.title),
      creatorId: userId,
      bookId: book._id,
      targetFinishDate: payload.targetFinishDate ? new Date(payload.targetFinishDate) : null,
      participants,
    });

    await created.populate([
      { path: 'bookId', select: 'title' },
      { path: 'participants.userId', select: 'username' },
    ]);

    return {
      buddyRead: sanitizeBuddyRead(created, { viewerId: userId }),
    };
  }

  async function joinBuddyRead(buddyReadId, userId) {
    const doc = await BuddyRead.findById(buddyReadId);
    if (!doc) {
      throw new AppError(404, 'NOT_FOUND', 'Buddy read was not found.');
    }
    if (await isBlockedBetween(userId, doc.creatorId)) {
      throw new AppError(403, 'CONTENT_HIDDEN', 'Cannot join this buddy read due to a user block.');
    }

    let participant = (doc.participants || []).find((p) => String(p.userId) === String(userId));
    if (participant) {
      if (participant.status !== 'joined') {
        participant.status = 'joined';
        participant.joinedAt = new Date();
      }
    } else {
      doc.participants.push({
        userId,
        status: 'joined',
        shareProgress: false,
        spoilerChapter: 0,
        joinedAt: new Date(),
      });
    }

    await doc.save();
    await doc.populate([
      { path: 'bookId', select: 'title' },
      { path: 'participants.userId', select: 'username' },
      { path: 'notes.authorId', select: 'username' },
    ]);
    return { buddyRead: sanitizeBuddyRead(doc, { viewerId: userId }) };
  }

  async function leaveBuddyRead(buddyReadId, userId) {
    const doc = await BuddyRead.findById(buddyReadId);
    if (!doc) {
      throw new AppError(404, 'NOT_FOUND', 'Buddy read was not found.');
    }
    const participant = (doc.participants || []).find((p) => String(p.userId) === String(userId));
    if (!participant || participant.status === 'left') {
      throw new AppError(404, 'NOT_PARTICIPATING', 'You are not participating in this buddy read.');
    }
    participant.status = 'left';
    participant.shareProgress = false;
    participant.sharedProgressPercent = null;
    participant.sharedUnit = null;
    participant.sharedPosition = null;
    await doc.save();
    return { left: true };
  }

  async function updateBuddyPreferences(buddyReadId, userId, updates) {
    const doc = await BuddyRead.findById(buddyReadId);
    if (!doc) {
      throw new AppError(404, 'NOT_FOUND', 'Buddy read was not found.');
    }
    const participant = (doc.participants || []).find(
      (p) => String(p.userId) === String(userId) && p.status === 'joined',
    );
    if (!participant) {
      throw new AppError(403, 'NOT_PARTICIPATING', 'Join this buddy read first.');
    }

    if (updates.shareProgress !== undefined) {
      participant.shareProgress = Boolean(updates.shareProgress);
    }
    if (updates.spoilerChapter !== undefined) {
      participant.spoilerChapter = Number(updates.spoilerChapter);
    }

    await syncOptedInParticipants(doc);
    await doc.save();
    await doc.populate([
      { path: 'bookId', select: 'title' },
      { path: 'participants.userId', select: 'username' },
      { path: 'notes.authorId', select: 'username' },
    ]);

    return { buddyRead: sanitizeBuddyRead(doc, { viewerId: userId }) };
  }

  async function addBuddyNote(buddyReadId, userId, payload) {
    const doc = await BuddyRead.findById(buddyReadId);
    if (!doc) {
      throw new AppError(404, 'NOT_FOUND', 'Buddy read was not found.');
    }
    const participant = (doc.participants || []).find(
      (p) => String(p.userId) === String(userId) && p.status === 'joined',
    );
    if (!participant) {
      throw new AppError(403, 'NOT_PARTICIPATING', 'Join this buddy read before adding notes.');
    }

    doc.notes.push({
      authorId: userId,
      body: sanitizePlainText(payload.body),
      chapterNumber: Number(payload.chapterNumber ?? 0),
    });
    await doc.save();
    await doc.populate([
      { path: 'bookId', select: 'title' },
      { path: 'participants.userId', select: 'username' },
      { path: 'notes.authorId', select: 'username' },
    ]);

    return { buddyRead: sanitizeBuddyRead(doc, { viewerId: userId }) };
  }

  return {
    listBuddyReads,
    createBuddyRead,
    joinBuddyRead,
    leaveBuddyRead,
    updateBuddyPreferences,
    addBuddyNote,
  };
}
