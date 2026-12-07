import { describe, expect, it } from 'vitest';
import { normalizeIsbn, tryNormalizeIsbn } from '../src/modules/catalogue/isbn.js';

describe('ISBN normalization & validation', () => {
  it('normalizes valid ISBN-10 and converts to ISBN-13', () => {
    expect(normalizeIsbn('0-14-044913-2')).toEqual({
      isbn10: '0140449132',
      isbn13: '9780140449136',
      normalizedIsbn: '9780140449136',
    });

    expect(normalizeIsbn('080442957x')).toEqual({
      isbn10: '080442957X',
      isbn13: '9780804429573',
      normalizedIsbn: '9780804429573',
    });
  });

  it('normalizes valid ISBN-13 and computes ISBN-10 for 978 prefix', () => {
    expect(normalizeIsbn('978-0-14-044913-6')).toEqual({
      isbn10: '0140449132',
      isbn13: '9780140449136',
      normalizedIsbn: '9780140449136',
    });

    // 979 prefix has no ISBN-10 equivalent
    expect(normalizeIsbn('979-10-90636-07-1')).toEqual({
      isbn10: null,
      isbn13: '9791090636071',
      normalizedIsbn: '9791090636071',
    });
  });

  it('rejects invalid ISBN checksums and malformed strings', () => {
    expect(() => normalizeIsbn('9780140449139')).toThrow(/Invalid ISBN/);
    expect(() => normalizeIsbn('0140449139')).toThrow(/Invalid ISBN/);
    expect(() => normalizeIsbn('not-an-isbn')).toThrow(/Invalid ISBN/);
    expect(tryNormalizeIsbn('bad-isbn')).toBeNull();
    expect(normalizeIsbn('')).toBeNull();
  });
});
