import { tryNormalizeIsbn } from '../modules/catalogue/isbn.js';
import { createProviderClient } from './providerClient.js';

const OPEN_LIBRARY_SEARCH_BASE = 'https://openlibrary.org/search.json';

function mapOpenLibraryDoc(doc) {
  const isbnCandidates = Array.isArray(doc.isbn) ? doc.isbn : [];
  let parsedIsbn = null;
  for (const raw of isbnCandidates) {
    const candidate = tryNormalizeIsbn(raw);
    if (candidate) {
      parsedIsbn = candidate;
      if (candidate.isbn13) break;
    }
  }

  const coverUrl = doc.cover_i
    ? `https://covers.openlibrary.org/b/id/${doc.cover_i}-M.jpg`
    : null;

  return {
    source: 'open_library',
    title: doc.title || 'Untitled',
    subtitle: doc.subtitle || null,
    authors:
      Array.isArray(doc.author_name) && doc.author_name.length
        ? doc.author_name.slice(0, 5)
        : ['Unknown Author'],
    description: null,
    languages:
      Array.isArray(doc.language) && doc.language.length
        ? doc.language.slice(0, 3)
        : ['English'],
    genres: Array.isArray(doc.subject) ? doc.subject.slice(0, 5) : [],
    publishedYear:
      Number.isInteger(doc.first_publish_year) ? doc.first_publish_year : null,
    isbn10: parsedIsbn?.isbn10 ?? null,
    isbn13: parsedIsbn?.isbn13 ?? null,
    normalizedIsbn: parsedIsbn?.normalizedIsbn ?? null,
    publisher: Array.isArray(doc.publisher) ? doc.publisher[0] || null : null,
    publishedDate: doc.first_publish_year ? String(doc.first_publish_year) : null,
    pageCount:
      Number.isInteger(doc.number_of_pages_median) && doc.number_of_pages_median > 0
        ? doc.number_of_pages_median
        : null,
    format: 'paperback',
    cover: {
      url: coverUrl,
      source: coverUrl ? 'open_library' : 'readora_fallback',
      license: coverUrl ? 'open_library_covers' : 'original_fallback',
      attribution: coverUrl
        ? 'Cover metadata via Open Library'
        : 'Readora Original Fallback Cover',
      isFallback: !coverUrl,
    },
    externalIds: {
      googleBooksVolumeId: null,
      openLibraryWorkKey: doc.key || null,
    },
    attribution: {
      provider: 'Open Library',
      externalUrl: doc.key ? `https://openlibrary.org${doc.key}` : 'https://openlibrary.org',
      fetchedAt: new Date().toISOString(),
    },
  };
}

export function createOpenLibraryAdapter({ envConfig, fetchImpl = globalThis.fetch } = {}) {
  const client = createProviderClient({
    providerName: 'open_library',
    timeoutMs: envConfig?.PROVIDER_TIMEOUT_MS ?? 4000,
    cacheTtlMs: envConfig?.PROVIDER_CACHE_TTL_MS ?? 300000,
    rateLimitMax: envConfig?.PROVIDER_RATE_LIMIT_MAX ?? 30,
    async fetchFn({ q, isIsbn, limit }, signal) {
      const params = new URLSearchParams({
        limit: String(Math.min(20, limit)),
      });
      if (isIsbn) {
        params.set('isbn', q);
      } else {
        params.set('q', q);
      }

      const response = await fetchImpl(
        `${OPEN_LIBRARY_SEARCH_BASE}?${params.toString()}`,
        {
          signal,
          headers: { Accept: 'application/json' },
        },
      );

      if (!response.ok) {
        throw new Error(`Open Library responded with status ${response.status}`);
      }

      const data = await response.json();
      const docs = Array.isArray(data?.docs) ? data.docs : [];
      return docs.map(mapOpenLibraryDoc);
    },
  });

  return {
    search({ q, isIsbn = false, limit = 10 }) {
      const cacheKey = `ol:${isIsbn ? 'isbn:' : ''}${q}:${limit}`;
      return client.query(cacheKey, { q, isIsbn, limit });
    },
    clearCache: client.clearCache,
  };
}
