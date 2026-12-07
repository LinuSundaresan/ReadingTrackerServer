/**
 * Pure UTC timestamp, IANA calendar-day splitting, and DST-safe elapsed utilities.
 */

const dateFormatterCache = new Map();

function getLocalDateFormatter(timeZone) {
  if (!dateFormatterCache.has(timeZone)) {
    dateFormatterCache.set(
      timeZone,
      new Intl.DateTimeFormat('en-CA', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }),
    );
  }
  return dateFormatterCache.get(timeZone);
}

/**
 * Format a UTC Date/timestamp as `YYYY-MM-DD` in the specified IANA timezone.
 */
export function formatLocalCalendarDate(dateInput, timeZone = 'UTC') {
  const date = dateInput instanceof Date ? dateInput : new Date(dateInput);
  return getLocalDateFormatter(timeZone).format(date);
}

/**
 * Find the exact UTC epoch ms when local calendar date changes away from `startDate`.
 * Uses coarse 1-hour steps + binary search down to 1 second so half-hour offsets and DST shifts work accurately.
 */
function findNextCalendarTransitionMs(startMs, maxMs, startDate, timeZone) {
  const stepMs = 60 * 60 * 1000;
  let prevMs = startMs;
  let probeMs = Math.min(maxMs, startMs + stepMs);

  while (probeMs < maxMs && formatLocalCalendarDate(probeMs, timeZone) === startDate) {
    prevMs = probeMs;
    probeMs = Math.min(maxMs, probeMs + stepMs);
  }

  let lo = prevMs;
  let hi = probeMs;
  while (hi - lo > 1000) {
    const mid = Math.floor((lo + hi) / 2);
    if (formatLocalCalendarDate(mid, timeZone) === startDate) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  // Refine to the exact second boundary
  return hi;
}

/**
 * Split UTC active segments `[startedAt, endedAt)` across local calendar days in `timeZone`.
 * Preserves total elapsed integer seconds accurately across midnights and DST shifts.
 */
export function splitSegmentsByLocalDay(segments = [], timeZone = 'UTC') {
  const bucketTotals = new Map();

  for (const seg of segments) {
    const startMs = new Date(seg.startedAt).getTime();
    const endMs = new Date(seg.endedAt).getTime();
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
      continue;
    }

    let cursorMs = startMs;
    while (cursorMs < endMs) {
      const currentDate = formatLocalCalendarDate(cursorMs, timeZone);
      const endDate = formatLocalCalendarDate(endMs - 1, timeZone);

      if (currentDate === endDate) {
        const seconds = Math.round((endMs - cursorMs) / 1000);
        if (seconds > 0) {
          bucketTotals.set(currentDate, (bucketTotals.get(currentDate) || 0) + seconds);
        }
        break;
      }

      const boundaryMs = findNextCalendarTransitionMs(cursorMs, endMs, currentDate, timeZone);
      const sliceSeconds = Math.round((boundaryMs - cursorMs) / 1000);
      if (sliceSeconds > 0) {
        bucketTotals.set(currentDate, (bucketTotals.get(currentDate) || 0) + sliceSeconds);
      }
      cursorMs = boundaryMs;
    }
  }

  const buckets = Array.from(bucketTotals.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, seconds]) => ({ date, seconds, timezone: timeZone }));

  // Reconcile rounding residuals if multiple slices rounded slightly away from total UTC segment seconds
  const exactTotalSeconds = segments.reduce((acc, seg) => {
    const diff = new Date(seg.endedAt).getTime() - new Date(seg.startedAt).getTime();
    return acc + (diff > 0 ? Math.floor(diff / 1000) : 0);
  }, 0);

  if (buckets.length > 0) {
    const sum = buckets.reduce((acc, b) => acc + b.seconds, 0);
    const delta = exactTotalSeconds - sum;
    if (delta !== 0) {
      const last = buckets[buckets.length - 1];
      last.seconds = Math.max(0, last.seconds + delta);
    }
  }

  return {
    totalSeconds: exactTotalSeconds,
    dailyBuckets: buckets.filter((b) => b.seconds > 0),
  };
}

/**
 * Compute elapsed active seconds from UTC timestamps cleanly, ignoring interval ticks.
 */
export function computeLiveElapsedSeconds(sessionDoc, now = new Date()) {
  const base = Number(sessionDoc.accumulatedActiveSeconds || 0);
  if (sessionDoc.status !== 'active' || !sessionDoc.activeSegmentStartedAt) {
    return Math.max(0, Math.floor(base));
  }
  const deltaMs = now.getTime() - new Date(sessionDoc.activeSegmentStartedAt).getTime();
  return Math.max(0, Math.floor(base + Math.max(0, deltaMs / 1000)));
}
