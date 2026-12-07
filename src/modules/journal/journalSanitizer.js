import { escapeCsvCell } from '../shelves/csvHelper.js';

export const MAX_QUOTE_EXCERPT_CHARS = 600;

/**
 * Strip active HTML, script/style blocks, event handlers, and unsafe URI schemes
 * while preserving readable Unicode (including Malayalam) and line breaks.
 * @param {unknown} rawValue
 */
export function sanitizePlainText(rawValue) {
  if (rawValue === null || rawValue === undefined) return '';
  let text = String(rawValue).replace(/\r\n?/g, '\n');

  // Remove high-risk embedded blocks together with their contents
  text = text.replace(/<\s*(script|style|iframe|object|embed|svg|math)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, ' ');
  // Strip any remaining HTML/XML tags
  text = text.replace(/<[^>]+>/g, ' ');
  // Neutralize inline JS URI schemes & event handler tokens
  text = text.replace(/\b(?:javascript|vbscript|data)\s*:/gi, '');
  text = text.replace(/\bon[a-z]+\s*=/gi, '');

  // Collapse excess spaces/tabs per line without destroying line breaks
  return text
    .split('\n')
    .map((line) => line.replace(/[ \t]{2,}/g, ' ').trimEnd())
    .join('\n')
    .trim();
}

export function dedupeJournalTags(tags = []) {
  const seen = new Set();
  const out = [];
  for (const tag of tags) {
    const clean = sanitizePlainText(tag).slice(0, 40);
    const key = clean.toLowerCase();
    if (!clean || seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= 20) break;
  }
  return out;
}

export function serializeJournalToCsv({ notes = [], quotes = [] }) {
  const headers = [
    'Kind',
    'ID',
    'Book Title',
    'Authors',
    'Note Type',
    'Title',
    'Content / Excerpt',
    'Personal Reflection',
    'Chapter',
    'Page',
    'Tags',
    'Visibility',
    'Card Theme',
    'Reading Cycle ID',
    'Reading Session ID',
    'Created At',
  ];

  const lines = [headers.map(escapeCsvCell).join(',')];

  for (const note of notes) {
    const row = [
      'note',
      note.id,
      note.book?.title || '',
      (note.book?.authors || []).map((a) => a.name).join(', '),
      note.noteType,
      note.title || '',
      note.content,
      '',
      note.chapter || '',
      note.page ?? '',
      (note.tags || []).join('; '),
      note.visibility,
      '',
      note.readingCycleId || '',
      note.readingSessionId || '',
      note.createdAt || '',
    ];
    lines.push(row.map(escapeCsvCell).join(','));
  }

  for (const quote of quotes) {
    const row = [
      'quote',
      quote.id,
      quote.book?.title || '',
      (quote.book?.authors || []).map((a) => a.name).join(', '),
      'quote',
      '',
      quote.excerpt,
      quote.personalNote || '',
      quote.chapter || '',
      quote.page ?? '',
      (quote.tags || []).join('; '),
      quote.visibility,
      quote.cardTheme || 'cozy_plaster',
      quote.readingCycleId || '',
      quote.readingSessionId || '',
      quote.createdAt || '',
    ];
    lines.push(row.map(escapeCsvCell).join(','));
  }

  return lines.join('\r\n');
}
