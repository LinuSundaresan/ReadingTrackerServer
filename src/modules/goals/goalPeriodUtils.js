import { formatLocalCalendarDate } from '../reading/sessionTime.js';
import { shiftIsoDate } from '../stats/streakUtils.js';

export function getIsoWeekday(isoDate) {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

function daysInMonth(year, monthOneBased) {
  return new Date(Date.UTC(year, monthOneBased, 0)).getUTCDate();
}

/**
 * Compute inclusive `[startDate, endDate]` (`YYYY-MM-DD`) window containing `anchorDate`.
 */
export function getGoalPeriodWindow(period, anchorDate, { customStartDate = null, customEndDate = null } = {}) {
  if (period === 'daily') {
    return { startDate: anchorDate, endDate: anchorDate };
  }

  if (period === 'weekly') {
    // ISO week Monday..Sunday
    const day = getIsoWeekday(anchorDate);
    const offsetToMonday = day === 0 ? -6 : 1 - day;
    const startDate = shiftIsoDate(anchorDate, offsetToMonday);
    const endDate = shiftIsoDate(startDate, 6);
    return { startDate, endDate };
  }

  if (period === 'monthly') {
    const [y, m] = anchorDate.split('-').map(Number);
    const mm = String(m).padStart(2, '0');
    const lastDay = String(daysInMonth(y, m)).padStart(2, '0');
    return { startDate: `${y}-${mm}-01`, endDate: `${y}-${mm}-${lastDay}` };
  }

  if (period === 'yearly') {
    const year = anchorDate.slice(0, 4);
    return { startDate: `${year}-01-01`, endDate: `${year}-12-31` };
  }

  return {
    startDate: customStartDate || anchorDate,
    endDate: customEndDate || anchorDate,
  };
}

export function getPreviousPeriodAnchor(period, currentStartDate) {
  if (period === 'custom') return null;
  return shiftIsoDate(currentStartDate, -1);
}

export function getTodayForGoal(timezone = 'UTC', now = new Date()) {
  return formatLocalCalendarDate(now, timezone || 'UTC');
}

export function extractGoalMetricValue(dailyRows = [], metric = 'minutes') {
  let total = 0;
  for (const row of dailyRows) {
    if (metric === 'minutes') {
      total += Number(row.activeSeconds || 0) / 60;
    } else if (metric === 'pages') {
      total += Number(row.pageDelta || 0);
    } else if (metric === 'books') {
      total += Number(row.completedCyclesCount || 0);
    } else if (metric === 'sessions') {
      total += Number(row.sessionCount || 0);
    }
  }
  return metric === 'minutes' ? Number(total.toFixed(2)) : Math.round(total);
}

export function computeGoalPercent(achievedValue, target) {
  if (!target || target <= 0) return 0;
  return Math.min(100, Math.round((Number(achievedValue || 0) / Number(target)) * 100));
}
