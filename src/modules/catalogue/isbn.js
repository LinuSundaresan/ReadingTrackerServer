import { AppError } from '../../shared/utils/errors.js';

function cleanIsbnInput(raw) {
  return String(raw || '')
    .replace(/[\s-]+/g, '')
    .toUpperCase();
}

function computeIsbn13CheckDigit(first12Digits) {
  let sum = 0;
  for (let i = 0; i < 12; i += 1) {
    const digit = Number(first12Digits[i]);
    sum += i % 2 === 0 ? digit : digit * 3;
  }
  return String((10 - (sum % 10)) % 10);
}

function computeIsbn10CheckDigit(first9Digits) {
  let sum = 0;
  for (let i = 0; i < 9; i += 1) {
    sum += Number(first9Digits[i]) * (10 - i);
  }
  const remainder = (11 - (sum % 11)) % 11;
  return remainder === 10 ? 'X' : String(remainder);
}

export function isValidIsbn10(cleaned) {
  if (!/^\d{9}[\dX]$/.test(cleaned)) return false;
  return computeIsbn10CheckDigit(cleaned.slice(0, 9)) === cleaned[9];
}

export function isValidIsbn13(cleaned) {
  if (!/^(978|979)\d{10}$/.test(cleaned)) return false;
  return computeIsbn13CheckDigit(cleaned.slice(0, 12)) === cleaned[12];
}

/**
 * Normalize and validate an ISBN-10 or ISBN-13 string.
 * Throws AppError(400, 'INVALID_ISBN') when non-empty and invalid.
 * @param {string | null | undefined} rawIsbn
 */
export function normalizeIsbn(rawIsbn) {
  if (rawIsbn === undefined || rawIsbn === null) {
    return null;
  }

  const trimmed = String(rawIsbn).trim();
  if (!trimmed) {
    return null;
  }

  const cleaned = cleanIsbnInput(trimmed);

  if (isValidIsbn13(cleaned)) {
    const isbn10 = cleaned.startsWith('978')
      ? `${cleaned.slice(3, 12)}${computeIsbn10CheckDigit(cleaned.slice(3, 12))}`
      : null;

    return {
      isbn10,
      isbn13: cleaned,
      normalizedIsbn: cleaned,
    };
  }

  if (isValidIsbn10(cleaned)) {
    const core12 = `978${cleaned.slice(0, 9)}`;
    const isbn13 = `${core12}${computeIsbn13CheckDigit(core12)}`;

    return {
      isbn10: cleaned,
      isbn13,
      normalizedIsbn: isbn13,
    };
  }

  throw new AppError(400, 'INVALID_ISBN', `Invalid ISBN value: ${trimmed}`, [
    { field: 'isbn', value: trimmed },
  ]);
}

/**
 * Safely attempt ISBN normalization without throwing; returns null if invalid.
 * @param {string | null | undefined} rawIsbn
 */
export function tryNormalizeIsbn(rawIsbn) {
  try {
    return normalizeIsbn(rawIsbn);
  } catch {
    return null;
  }
}

/**
 * Normalize plain text for case-insensitive matching.
 * @param {string} value
 */
export function normalizeText(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}
