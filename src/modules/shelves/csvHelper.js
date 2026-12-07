import { tryNormalizeIsbn } from '../catalogue/isbn.js';
import { READING_STATUSES } from './userBook.model.js';

const GOODREADS_SHELF_STATUS_MAP = {
  'to-read': 'want_to_read',
  want_to_read: 'want_to_read',
  'want-to-read': 'want_to_read',
  'currently-reading': 'reading',
  reading: 'reading',
  read: 'completed',
  completed: 'completed',
  paused: 'paused',
  'on-hold': 'paused',
  dnf: 'dnf',
  'did-not-finish': 'dnf',
};

/**
 * Parse RFC-4180 CSV text into an array of row arrays.
 * @param {string} csvText
 */
export function parseCsvMatrix(csvText) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  const text = String(csvText || '').replace(/^\uFEFF/, '');

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      i += 1;
    } else if (ch === '\n' || ch === '\r') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows.filter((r) => r.some((cell) => cell.trim() !== ''));
}

function cleanGoodreadsIsbnCell(raw) {
  if (!raw) return '';
  const trimmed = String(raw).trim();
  const match = trimmed.match(/^="?([^"]*)"?$/);
  return (match ? match[1] : trimmed).trim();
}

function mapStatusValue(rawStatus) {
  const key = String(rawStatus || '').trim().toLowerCase();
  if (!key) return 'want_to_read';
  if (GOODREADS_SHELF_STATUS_MAP[key]) return GOODREADS_SHELF_STATUS_MAP[key];
  if (READING_STATUSES.includes(key)) return key;
  return null;
}

function parseShelfNames(rawShelves, rawStatus) {
  const statusKey = String(rawStatus || '').trim().toLowerCase();
  const items = String(rawShelves || '')
    .split(/[,;|]/)
    .map((s) => s.trim())
    .filter(Boolean);

  const unique = [];
  const seen = new Set();
  for (const name of items) {
    const norm = name.toLowerCase();
    if (norm === statusKey || GOODREADS_SHELF_STATUS_MAP[norm]) continue;
    if (seen.has(norm)) continue;
    seen.add(norm);
    unique.push(name.slice(0, 80));
  }
  return unique;
}

/**
 * Parse Goodreads or generic Readora CSV rows into normalized import candidates + row errors.
 * @param {string} csvContent
 */
export function parseBookImportCsv(csvContent) {
  const matrix = parseCsvMatrix(csvContent);
  if (matrix.length < 2) {
    return {
      rows: [],
      errors: [
        {
          rowNumber: 1,
          message: 'CSV must contain a header row and at least one data row.',
        },
      ],
    };
  }

  const headers = matrix[0].map((h) => h.trim().toLowerCase());
  const colIndex = (candidates) => {
    for (const candidate of candidates) {
      const idx = headers.indexOf(candidate);
      if (idx !== -1) return idx;
    }
    return -1;
  };

  const titleIdx = colIndex(['title', 'book title']);
  const authorIdx = colIndex(['author', 'authors', 'author l-f']);
  const addAuthorsIdx = colIndex(['additional authors']);
  const isbn13Idx = colIndex(['isbn13']);
  const isbnIdx = colIndex(['isbn']);
  const statusIdx = colIndex(['exclusive shelf', 'status', 'reading status']);
  const shelvesIdx = colIndex(['bookshelves', 'shelves', 'custom shelves']);
  const tagsIdx = colIndex(['tags']);
  const languageIdx = colIndex(['language']);
  const publisherIdx = colIndex(['publisher']);
  const pagesIdx = colIndex(['number of pages', 'pagecount', 'pages']);
  const yearIdx = colIndex(['year published', 'original publication year', 'publishedyear']);
  const favouriteIdx = colIndex(['favourite', 'favorite']);

  if (titleIdx === -1 || authorIdx === -1) {
    return {
      rows: [],
      errors: [
        {
          rowNumber: 1,
          message: 'CSV header must include Title and Author columns.',
        },
      ],
    };
  }

  const parsedRows = [];
  const errors = [];

  for (let r = 1; r < matrix.length; r += 1) {
    const line = matrix[r];
    const rowNumber = r + 1;

    const title = (line[titleIdx] || '').trim();
    const primaryAuthor = (line[authorIdx] || '').trim();
    const extraAuthors =
      addAuthorsIdx !== -1
        ? String(line[addAuthorsIdx] || '')
            .split(',')
            .map((a) => a.trim())
            .filter(Boolean)
        : [];
    const authors = primaryAuthor
      ? [
          ...primaryAuthor
            .split(',')
            .map((a) => a.trim())
            .filter(Boolean),
          ...extraAuthors,
        ]
      : [];

    if (!title) {
      errors.push({ rowNumber, field: 'title', message: 'Missing book title.' });
      continue;
    }
    if (authors.length === 0) {
      errors.push({ rowNumber, field: 'author', message: `Missing author for "${title}".` });
      continue;
    }

    const rawIsbn13 = isbn13Idx !== -1 ? cleanGoodreadsIsbnCell(line[isbn13Idx]) : '';
    const rawIsbn10 = isbnIdx !== -1 ? cleanGoodreadsIsbnCell(line[isbnIdx]) : '';
    const rawIsbn = rawIsbn13 || rawIsbn10;

    let normalizedIsbn = null;
    if (rawIsbn) {
      normalizedIsbn = tryNormalizeIsbn(rawIsbn);
      if (!normalizedIsbn) {
        errors.push({
          rowNumber,
          field: 'isbn',
          message: `Invalid ISBN "${rawIsbn}" for "${title}".`,
        });
        continue;
      }
    }

    const rawStatus = statusIdx !== -1 ? line[statusIdx] : '';
    const status = mapStatusValue(rawStatus);
    if (!status) {
      errors.push({
        rowNumber,
        field: 'status',
        message: `Unsupported status "${rawStatus}" for "${title}".`,
      });
      continue;
    }

    const shelves = shelvesIdx !== -1 ? parseShelfNames(line[shelvesIdx], rawStatus) : [];
    const tags =
      tagsIdx !== -1
        ? String(line[tagsIdx] || '')
            .split(/[,;|]/)
            .map((t) => t.trim())
            .filter(Boolean)
            .slice(0, 20)
        : [];

    const pageRaw = pagesIdx !== -1 ? Number(line[pagesIdx]) : NaN;
    const pageCount = Number.isInteger(pageRaw) && pageRaw > 0 ? pageRaw : null;

    const yearRaw = yearIdx !== -1 ? Number(line[yearIdx]) : NaN;
    const publishedYear =
      Number.isInteger(yearRaw) && yearRaw >= 1000 && yearRaw <= 2100 ? yearRaw : null;

    const favRaw = favouriteIdx !== -1 ? String(line[favouriteIdx] || '').trim().toLowerCase() : '';
    const favourite = favRaw === 'true' || favRaw === '1' || favRaw === 'yes';

    parsedRows.push({
      rowNumber,
      title,
      authors,
      isbn13: normalizedIsbn?.isbn13 ?? null,
      isbn10: normalizedIsbn?.isbn10 ?? null,
      status,
      shelves,
      tags,
      favourite,
      language: languageIdx !== -1 && line[languageIdx]?.trim() ? line[languageIdx].trim() : 'English',
      publisher: publisherIdx !== -1 && line[publisherIdx]?.trim() ? line[publisherIdx].trim() : null,
      pageCount,
      publishedYear,
    });
  }

  return { rows: parsedRows, errors };
}

/**
 * Neutralize spreadsheet formula prefixes and escape CSV cells safely.
 * @param {unknown} value
 */
export function escapeCsvCell(value) {
  if (value === null || value === undefined) return '';
  let str = String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function serializeBooksToCsv(entries) {
  const headers = [
    'Title',
    'Authors',
    'ISBN13',
    'Status',
    'Favourite',
    'Tags',
    'Shelves',
    'Language',
    'Page Count',
    'Archived',
    'Added At',
  ];

  const lines = [headers.map(escapeCsvCell).join(',')];

  for (const item of entries) {
    const row = [
      item.book?.title || '',
      (item.book?.authors || []).map((a) => a.name).join(', '),
      item.edition?.isbn13 || '',
      item.status,
      item.favourite ? 'true' : 'false',
      (item.tags || []).join('; '),
      (item.shelves || []).map((s) => s.name).join('; '),
      item.edition?.language || item.book?.languages?.[0] || '',
      item.edition?.pageCount ?? '',
      item.isArchived ? 'true' : 'false',
      item.createdAt || '',
    ];
    lines.push(row.map(escapeCsvCell).join(','));
  }

  return lines.join('\r\n');
}
