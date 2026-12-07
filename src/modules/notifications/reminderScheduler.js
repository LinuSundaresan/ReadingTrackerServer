/**
 * DST-safe IANA timezone & quiet-hours scheduling utilities.
 */

const formatterCache = new Map();

function getDateTimeFormatter(timeZone) {
  const safeTz = timeZone || 'UTC';
  if (!formatterCache.has(safeTz)) {
    formatterCache.set(
      safeTz,
      new Intl.DateTimeFormat('en-US', {
        timeZone: safeTz,
        hourCycle: 'h23',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        weekday: 'short',
      }),
    );
  }
  return formatterCache.get(safeTz);
}

const WEEKDAY_MAP = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

export function parseHHMM(raw = '20:00') {
  const match = /^(\d{2}):(\d{2})$/.exec(String(raw || '').trim());
  if (!match) return { hour: 20, minute: 0, totalMinutes: 1200 };
  const hour = Math.min(23, Math.max(0, Number(match[1])));
  const minute = Math.min(59, Math.max(0, Number(match[2])));
  return { hour, minute, totalMinutes: hour * 60 + minute };
}

/**
 * Extract local calendar date (`YYYY-MM-DD`), weekday (`0..6`), hour & minute in `timeZone`.
 */
export function getLocalDateTimeParts(dateInput, timeZone = 'UTC') {
  const date = dateInput instanceof Date ? dateInput : new Date(dateInput);
  const parts = getDateTimeFormatter(timeZone).formatToParts(date);
  const map = {};
  for (const part of parts) {
    if (part.type !== 'literal') map[part.type] = part.value;
  }

  const hour = Number(map.hour) % 24;
  const minute = Number(map.minute);
  return {
    dateStr: `${map.year}-${map.month}-${map.day}`,
    weekday: WEEKDAY_MAP[map.weekday] ?? 0,
    hour,
    minute,
    totalMinutes: hour * 60 + minute,
  };
}

export function isLocalTimeInQuietHours(totalMinutes, quietHours) {
  if (!quietHours?.enabled) return false;
  const start = parseHHMM(quietHours.startTime || '22:00').totalMinutes;
  const end = parseHHMM(quietHours.endTime || '07:00').totalMinutes;
  if (start === end) return false;
  if (start < end) {
    return totalMinutes >= start && totalMinutes < end;
  }
  // Overnight quiet hours window (e.g., 22:00 -> 07:00)
  return totalMinutes >= start || totalMinutes < end;
}

/**
 * Given a candidate UTC send timestamp, shift it forward to the first moment
 * outside quiet hours in `timeZone`, handling DST spring-forward/fall-back cleanly.
 */
export function computeEffectiveSendTime({ candidateUtc, quietHours, timeZone = 'UTC' }) {
  const startDate = candidateUtc instanceof Date ? candidateUtc : new Date(candidateUtc);
  if (!quietHours?.enabled) return startDate;

  const initialParts = getLocalDateTimeParts(startDate, timeZone);
  if (!isLocalTimeInQuietHours(initialParts.totalMinutes, quietHours)) {
    return startDate;
  }

  // Step forward in 15-minute increments up to 26 hours, then refine to the minute
  const maxMs = startDate.getTime() + 26 * 60 * 60 * 1000;
  let prevMs = startDate.getTime();
  let probeMs = prevMs + 15 * 60 * 1000;

  while (probeMs <= maxMs) {
    const p = getLocalDateTimeParts(probeMs, timeZone);
    if (!isLocalTimeInQuietHours(p.totalMinutes, quietHours)) {
      break;
    }
    prevMs = probeMs;
    probeMs += 15 * 60 * 1000;
  }

  let cursorMs = prevMs;
  const refineCap = Math.min(maxMs, probeMs);
  while (cursorMs <= refineCap) {
    const p = getLocalDateTimeParts(cursorMs, timeZone);
    if (!isLocalTimeInQuietHours(p.totalMinutes, quietHours)) {
      return new Date(cursorMs);
    }
    cursorMs += 60 * 1000;
  }

  return new Date(probeMs);
}
