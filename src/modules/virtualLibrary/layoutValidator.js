import { AppError } from '../../shared/utils/errors.js';

export const BOOK_SLOT_DIMENSIONS = {
  cover: { width: 100, height: 148 },
  spine: { width: 48, height: 152 },
  stack: { width: 136, height: 42 },
};

/**
 * Compute horizontal footprint and vertical height reserved by a placement.
 * Tilted spines reserve extra horizontal margin; horizontal stacks reserve width + height.
 */
export function getPlacementFootprint(placement) {
  const mode = placement.displayMode || 'spine';
  const base = BOOK_SLOT_DIMENSIONS[mode] || BOOK_SLOT_DIMENSIONS.spine;
  if (mode === 'spine' && placement.tiltDegrees) {
    const rad = (Math.abs(Number(placement.tiltDegrees)) * Math.PI) / 180;
    const extraWidth = Math.ceil(Math.sin(rad) * base.height * 0.45);
    return { width: base.width + extraWidth, height: base.height };
  }
  return base;
}

/**
 * Validate complete room layout (bookcases, shelves, placements, bounds, stacks, collisions, and capacity).
 */
export function validateRoomLayout({
  logicalWidth = 1200,
  logicalHeight = 820,
  bookcases = [],
  shelves = [],
  placements = [],
  ownedUserBookIds = new Set(),
}) {
  if (!bookcases.length) {
    throw new AppError(400, 'LAYOUT_BOUNDS_EXCEEDED', 'At least one bookcase is required.');
  }

  const bookcaseMap = new Map();
  for (let i = 0; i < bookcases.length; i += 1) {
    const bc = bookcases[i];
    const key = String(bc.id || bc.clientKey || '');
    if (!key) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Each bookcase must specify an id or clientKey.');
    }
    if (bookcaseMap.has(key)) {
      throw new AppError(400, 'VALIDATION_ERROR', `Duplicate bookcase identifier "${key}".`);
    }
    if (
      bc.x < 0 ||
      bc.y < 0 ||
      bc.width < 200 ||
      bc.height < 200 ||
      bc.x + bc.width > logicalWidth ||
      bc.y + bc.height > logicalHeight
    ) {
      throw new AppError(
        400,
        'LAYOUT_BOUNDS_EXCEEDED',
        `Bookcase "${bc.title || key}" exceeds room bounds (${logicalWidth}x${logicalHeight}).`,
      );
    }

    // Check overlap against already validated bookcases
    for (const existing of bookcaseMap.values()) {
      const xOverlap = bc.x < existing.x + existing.width && bc.x + bc.width > existing.x;
      const yOverlap = bc.y < existing.y + existing.height && bc.y + bc.height > existing.y;
      if (xOverlap && yOverlap) {
        throw new AppError(
          400,
          'LAYOUT_COLLISION',
          `Bookcase "${bc.title || key}" overlaps "${existing.title || 'another bookcase'}".`,
        );
      }
    }

    bookcaseMap.set(key, { ...bc, _resolvedKey: key });
  }

  const shelfMap = new Map();
  const shelvesByBookcase = new Map();

  for (let i = 0; i < shelves.length; i += 1) {
    const shelf = shelves[i];
    const shelfKey = String(shelf.id || shelf.clientKey || '');
    const bcKey = String(shelf.bookcaseId || shelf.bookcaseKey || '');
    if (!shelfKey || !bcKey) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'Each shelf must specify id/clientKey and bookcaseId/bookcaseKey.',
      );
    }
    if (shelfMap.has(shelfKey)) {
      throw new AppError(400, 'VALIDATION_ERROR', `Duplicate shelf identifier "${shelfKey}".`);
    }

    const parentBc = bookcaseMap.get(bcKey);
    if (!parentBc) {
      throw new AppError(400, 'INVALID_REFERENCE', `Shelf "${shelf.label}" references missing bookcase.`);
    }

    if (
      shelf.x < parentBc.x ||
      shelf.x + shelf.width > parentBc.x + parentBc.width ||
      shelf.baselineY < parentBc.y + 80 ||
      shelf.baselineY > parentBc.y + parentBc.height - 20
    ) {
      throw new AppError(
        400,
        'LAYOUT_BOUNDS_EXCEEDED',
        `Shelf "${shelf.label}" extends outside parent bookcase bounds.`,
      );
    }

    const siblings = shelvesByBookcase.get(bcKey) || [];
    for (const sib of siblings) {
      if (Math.abs(sib.baselineY - shelf.baselineY) < 90) {
        throw new AppError(
          400,
          'LAYOUT_COLLISION',
          `Shelf "${shelf.label}" is vertically too close to "${sib.label}".`,
        );
      }
    }

    const normalizedShelf = { ...shelf, _resolvedKey: shelfKey, _bookcaseKey: bcKey, _parentBc: parentBc };
    siblings.push(normalizedShelf);
    shelvesByBookcase.set(bcKey, siblings);
    shelfMap.set(shelfKey, normalizedShelf);
  }

  // Sort shelves per bookcase by baselineY to compute vertical headroom above each shelf
  const shelfHeadroom = new Map();
  for (const siblings of shelvesByBookcase.values()) {
    siblings.sort((a, b) => a.baselineY - b.baselineY);
    for (let i = 0; i < siblings.length; i += 1) {
      const current = siblings[i];
      const topLimit =
        i === 0 ? current._parentBc.y + 44 : siblings[i - 1].baselineY + 22;
      shelfHeadroom.set(current._resolvedKey, current.baselineY - topLimit);
    }
  }

  const seenUserBookIds = new Set();
  const placementsByShelf = new Map();

  for (const p of placements) {
    const ubId = String(p.userBookId || '');
    const shelfKey = String(p.virtualShelfId || p.shelfKey || '');
    if (!ownedUserBookIds.has(ubId)) {
      throw new AppError(
        403,
        'INVALID_REFERENCE',
        'Placement references a book that is missing, archived, or not owned by you.',
      );
    }
    if (seenUserBookIds.has(ubId)) {
      throw new AppError(
        400,
        'DUPLICATE_BOOK_PLACEMENT',
        'A book can only appear once inside the same virtual room.',
      );
    }
    seenUserBookIds.add(ubId);

    const targetShelf = shelfMap.get(shelfKey);
    if (!targetShelf) {
      throw new AppError(
        400,
        'INVALID_REFERENCE',
        'Placement references a shelf that does not exist in this layout.',
      );
    }

    const tilt = Number(p.tiltDegrees ?? 0);
    if (tilt < -15 || tilt > 15) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Book tilt must remain between -15° and +15°.');
    }
    if (p.displayMode === 'stack' && tilt !== 0) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'Horizontally stacked books must have 0° tilt.',
      );
    }

    if (!placementsByShelf.has(shelfKey)) placementsByShelf.set(shelfKey, []);
    placementsByShelf.get(shelfKey).push({ ...p, _shelfKey: shelfKey });
  }

  // Validate shelf capacity, slot collisions, width fit, and horizontal stack height reservation
  for (const [shelfKey, items] of placementsByShelf.entries()) {
    const shelf = shelfMap.get(shelfKey);
    if (items.length > shelf.maxCapacity) {
      throw new AppError(
        400,
        'SHELF_CAPACITY_EXCEEDED',
        `Shelf "${shelf.label}" exceeds max capacity (${shelf.maxCapacity}).`,
      );
    }

    const usedSlots = new Set();
    for (const item of items) {
      if (usedSlots.has(item.slotIndex)) {
        throw new AppError(
          400,
          'SLOT_COLLISION',
          `Shelf "${shelf.label}" has duplicate slotIndex ${item.slotIndex}.`,
        );
      }
      usedSlots.add(item.slotIndex);
    }

    const sorted = [...items].sort((a, b) => a.slotIndex - b.slotIndex);
    const usableWidth = shelf.width - 48;
    const headroom = shelfHeadroom.get(shelfKey) ?? 180;
    const gapX = 12;

    const stackGroups = new Map();
    let requiredWidth = 0;
    let slotsOccupyingHorizontalSpace = 0;

    for (const item of sorted) {
      if (item.displayMode === 'stack') {
        const groupId = item.stackGroupId || `stack-${shelfKey}-${item.slotIndex}`;
        const prev = stackGroups.get(groupId) || [];
        prev.push(item);
        stackGroups.set(groupId, prev);
        if (prev.length === 1) {
          requiredWidth += BOOK_SLOT_DIMENSIONS.stack.width;
          slotsOccupyingHorizontalSpace += 1;
        }
        const stackHeight = prev.length * BOOK_SLOT_DIMENSIONS.stack.height;
        if (stackHeight > headroom) {
          throw new AppError(
            400,
            'LAYOUT_BOUNDS_EXCEEDED',
            `Horizontal stack height (${stackHeight}px) exceeds clearance above "${shelf.label}" (${headroom}px).`,
          );
        }
      } else {
        const fp = getPlacementFootprint(item);
        if (fp.height > headroom) {
          throw new AppError(
            400,
            'LAYOUT_BOUNDS_EXCEEDED',
            `Standing book height exceeds clearance above "${shelf.label}".`,
          );
        }
        requiredWidth += fp.width;
        slotsOccupyingHorizontalSpace += 1;
      }
    }

    if (slotsOccupyingHorizontalSpace > 1) {
      requiredWidth += (slotsOccupyingHorizontalSpace - 1) * gapX;
    }

    if (requiredWidth > usableWidth) {
      throw new AppError(
        400,
        'LAYOUT_BOUNDS_EXCEEDED',
        `Books on "${shelf.label}" require ${requiredWidth}px width, exceeding shelf width (${usableWidth}px).`,
      );
    }
  }

  return { bookcaseMap, shelfMap };
}
