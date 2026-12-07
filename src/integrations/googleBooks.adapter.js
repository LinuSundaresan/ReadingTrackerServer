import { tryNormalizeIsbn } from '../modules/catalogue/isbn.js';
import { createProviderClient } from './providerClient.js';

const GOOGLE_BOOKS_BASE = 'https://www.googleapis.com/books/v1/volumes';

function mapGoogleVolume(item) {
  const info = item?.volumeInfo || {};
  const identifiers = Array.isArray(info.industryIdentifiers)
    ? info.industryIdentifiers
    : [];

  let parsedIsbn = null;
  for (const idObj of identifiers) {
    const candidate = tryNormalizeIsbn(idObj?.identifier);
    if (candidate) {
      parsedIsbn = candidate;
      if (candidate.isbn13) break;
    }
  }

  const rawCoverUrl =
    info.imageLinks?.thumbnail || info.imageLinks?.smallThumbnail || null;
  const coverUrl = rawCoverUrl
    ? rawCoverUrl.replace(/^http:\/\//i, 'https://')
    : null;

  const yearMatch = String(info.publishedDate || '').match(/^(\d{4})/);

  return {
    source: 'google_books',
    title: info.title || 'Untitled',
    subtitle: info.subtitle || null,
    authors: Array.isArray(info.authors) && info.authors.length ? info.authors : ['Unknown Author'],
    description: info.description || null,
    languages: info.language ? [info.language] : ['English'],
    genres: Array.isArray(info.categories) ? info.categories.slice(0, 5) : [],
    publishedYear: yearMatch ? Number(yearMatch[1]) : null,
    isbn10: parsedIsbn?.isbn10 ?? null,
    isbn13: parsedIsbn?.isbn13 ?? null,
    normalizedIsbn: parsedIsbn?.normalizedIsbn ?? null,
    publisher: info.publisher || null,
    publishedDate: info.publishedDate || null,
    pageCount: Number.isInteger(info.pageCount) && info.pageCount > 0 ? info.pageCount : null,
    format: info.printType === 'BOOK' ? 'paperback' : 'unknown',
    cover: {
      url: coverUrl,
      source: coverUrl ? 'google_books' : 'readora_fallback',
      license: coverUrl ? 'google_books_thumbnail' : 'original_fallback',
      attribution: coverUrl
        ? 'Cover metadata via Google Books'
        : 'Readora Original Fallback Cover',
      isFallback: !coverUrl,
    },
    externalIds: {
      googleBooksVolumeId: item.id || null,
      openLibraryWorkKey: null,
    },
    attribution: {
      provider: 'Google Books',
      externalUrl: info.infoLink || null,
      fetchedAt: new Date().toISOString(),
    },
  };
}

export function createGoogleBooksAdapter({ envConfig, fetchImpl = globalThis.fetch } = {}) {
  const client = createProviderClient({
    providerName: 'google_books',
    timeoutMs: envConfig?.PROVIDER_TIMEOUT_MS ?? 4000,
    cacheTtlMs: envConfig?.PROVIDER_CACHE_TTL_MS ?? 300000,
    rateLimitMax: envConfig?.PROVIDER_RATE_LIMIT_MAX ?? 30,
    async fetchFn({ q, maxResults }, signal) {
      const params = new URLSearchParams({
        q,
        maxResults: String(maxResults),
      });
      if (envConfig?.GOOGLE_BOOKS_API_KEY) {
        params.set('key', envConfig.GOOGLE_BOOKS_API_KEY);
      }

      const response = await fetchImpl(`${GOOGLE_BOOKS_BASE}?${params.toString()}`, {
        signal,
        headers: { Accept: 'application/json' },
      });

      if (!response.ok) {
        throw new Error(`Google Books responded with status ${response.status}`);
      }

      const data = await response.json();
      const items = Array.isArray(data?.items) ? data.items : [];
      return items.map(mapGoogleVolume);
    },
  });

  return {
    search({ q, isIsbn = false, limit = 10 }) {
      const queryValue = isIsbn ? `isbn:${q}` : q;
      const cacheKey = `gb:${queryValue}:${limit}`;
      return client.query(cacheKey, { q: queryValue, maxResults: Math.min(20, limit) });
    },
    clearCache: client.clearCache,
  };
}
