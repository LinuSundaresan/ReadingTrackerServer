/**
 * Shared provider client helper providing timeout, in-memory TTL caching,
 * sliding-window rate limiting, and graceful outage fallback.
 */
export function createProviderClient({
  providerName,
  timeoutMs = 4000,
  cacheTtlMs = 300000,
  rateLimitMax = 30,
  rateWindowMs = 60000,
  fetchFn,
}) {
  const cache = new Map();
  let requestTimestamps = [];

  async function query(cacheKey, requestArgs) {
    const now = Date.now();
    const cached = cache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return {
        ...cached.value,
        cached: true,
      };
    }

    requestTimestamps = requestTimestamps.filter((ts) => now - ts < rateWindowMs);
    if (requestTimestamps.length >= rateLimitMax) {
      return {
        ok: false,
        provider: providerName,
        status: 'rate_limited',
        error: `${providerName} rate limit reached.`,
        items: [],
      };
    }
    requestTimestamps.push(now);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const items = await fetchFn(requestArgs, controller.signal);
      const result = {
        ok: true,
        provider: providerName,
        status: 'ok',
        items,
      };
      cache.set(cacheKey, {
        value: result,
        expiresAt: now + cacheTtlMs,
      });
      return result;
    } catch (error) {
      const timedOut = error?.name === 'AbortError';
      return {
        ok: false,
        provider: providerName,
        status: timedOut ? 'timeout' : 'unavailable',
        error: timedOut
          ? `${providerName} timed out after ${timeoutMs}ms.`
          : error?.message || `${providerName} is unavailable.`,
        items: [],
      };
    } finally {
      clearTimeout(timer);
    }
  }

  function clearCache() {
    cache.clear();
    requestTimestamps = [];
  }

  return { query, clearCache };
}
