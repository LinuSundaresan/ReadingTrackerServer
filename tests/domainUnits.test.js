import { describe, expect, it } from 'vitest';
import {
  CYCLE_COMPLETION_XP,
  DAILY_CYCLE_BONUS_CAP,
  DAILY_SESSION_XP_CAP,
  MAX_CYCLE_BONUSES_PER_BOOK,
  SINGLE_SESSION_XP_CAP,
} from '../src/modules/achievements/achievementsConsumer.service.js';
import {
  LEVEL_DEFINITIONS,
  computeLevelProgress,
} from '../src/modules/achievements/levelUtils.js';
import {
  buildPlanSchedule,
  enumerateSelectedReadingDates,
} from '../src/modules/goals/plannerCalculator.js';
import {
  computeLiveElapsedSeconds,
  formatLocalCalendarDate,
  splitSegmentsByLocalDay,
} from '../src/modules/reading/sessionTime.js';
import {
  computeSafeSpeedPagesPerHour,
  computeStreaks,
  resolveDateRange,
} from '../src/modules/stats/streakUtils.js';

describe('Step 28 Domain Unit Tests — Timer, Streaks, Goals & Rewards', () => {
  it('timer: splits segments cleanly across non-UTC midnight and DST boundaries without losing seconds', () => {
    // 2026-11-01 in America/New_York is fall-back DST day (UTC-4 -> UTC-5 at 06:00 UTC)
    const dstStart = '2026-11-01T04:30:00.000Z'; // 00:30 EDT
    const dstEnd = '2026-11-01T07:30:00.000Z'; // 02:30 EST (3 hours wall/UTC elapsed)
    const dstSplit = splitSegmentsByLocalDay(
      [{ startedAt: dstStart, endedAt: dstEnd }],
      'America/New_York',
    );
    expect(dstSplit.totalSeconds).toBe(10800);
    expect(dstSplit.dailyBuckets).toEqual([
      { date: '2026-11-01', seconds: 10800, timezone: 'America/New_York' },
    ]);

    // Asia/Kolkata (+05:30) crosses local midnight at 18:30 UTC
    expect(formatLocalCalendarDate('2026-12-06T18:29:59.000Z', 'Asia/Kolkata')).toBe('2026-12-06');
    expect(formatLocalCalendarDate('2026-12-06T18:30:00.000Z', 'Asia/Kolkata')).toBe('2026-12-07');

    const midnightSplit = splitSegmentsByLocalDay(
      [
        {
          startedAt: '2026-12-06T18:20:00.000Z',
          endedAt: '2026-12-06T18:45:00.000Z',
        },
      ],
      'Asia/Kolkata',
    );
    expect(midnightSplit.totalSeconds).toBe(1500);
    expect(midnightSplit.dailyBuckets).toHaveLength(2);
    expect(midnightSplit.dailyBuckets[0].date).toBe('2026-12-06');
    expect(midnightSplit.dailyBuckets[0].seconds).toBeGreaterThanOrEqual(600);
    expect(midnightSplit.dailyBuckets[0].seconds).toBeLessThanOrEqual(601);
    expect(midnightSplit.dailyBuckets[1].date).toBe('2026-12-07');
    expect(midnightSplit.dailyBuckets[0].seconds + midnightSplit.dailyBuckets[1].seconds).toBe(
      1500,
    );

    // Live elapsed respects paused vs active segments strictly from UTC timestamps
    const pausedElapsed = computeLiveElapsedSeconds(
      {
        status: 'paused',
        accumulatedActiveSeconds: 325,
        activeSegmentStartedAt: new Date('2026-12-06T10:00:00.000Z'),
      },
      new Date('2026-12-06T10:10:00.000Z'),
    );
    expect(pausedElapsed).toBe(325);

    const activeElapsed = computeLiveElapsedSeconds(
      {
        status: 'active',
        accumulatedActiveSeconds: 325,
        activeSegmentStartedAt: new Date('2026-12-06T10:00:00.000Z'),
      },
      new Date('2026-12-06T10:02:00.000Z'),
    );
    expect(activeElapsed).toBe(445);
  });

  it('streaks & stats: enforces thresholdMinutes, consecutive day continuity, date presets, and safe speed math', () => {
    const streaks = computeStreaks(
      [
        { date: '2026-12-01', activeSeconds: 900 }, // 15m (qualifies)
        { date: '2026-12-02', activeSeconds: 1200 }, // 20m (qualifies)
        { date: '2026-12-03', activeSeconds: 1000 }, // 16.6m (qualifies -> longest = 3)
        { date: '2026-12-04', activeSeconds: 300 }, // 5m (< 15m -> breaks streak!)
        { date: '2026-12-05', activeSeconds: 950 }, // 15.8m (qualifies)
        { date: '2026-12-06', activeSeconds: 900 }, // 15m (qualifies -> current = 2)
      ],
      { thresholdMinutes: 15, todayLocal: '2026-12-06' },
    );

    expect(streaks).toEqual({
      currentStreak: 2,
      longestStreak: 3,
      qualifyingDays: 5,
    });

    expect(computeSafeSpeedPagesPerHour(30, 1800)).toBe(60);
    expect(computeSafeSpeedPagesPerHour(50, 0)).toBe(0);
    expect(computeSafeSpeedPagesPerHour(0, 3600)).toBe(0);

    const weeklyRange = resolveDateRange({
      preset: 'weekly',
      timeZone: 'UTC',
      now: new Date('2026-12-06T12:00:00.000Z'),
    });
    expect(weeklyRange).toEqual({
      preset: 'weekly',
      fromDate: '2026-11-30',
      toDate: '2026-12-06',
      todayLocal: '2026-12-06',
    });
  });

  it('goals & planner: enumerates selected weekdays and distributes remaining pages evenly without rounding loss', () => {
    // 2026-12-07 (Mon=1) through 2026-12-13 (Sun=0) -> pick Mon(1), Wed(3), Fri(5)
    const dates = enumerateSelectedReadingDates({
      startDate: '2026-12-07',
      endDate: '2026-12-13',
      readingDaysOfWeek: [1, 3, 5],
    });
    expect(dates).toEqual(['2026-12-07', '2026-12-09', '2026-12-11']);

    const pagePlan = buildPlanSchedule({
      mode: 'pages',
      remainingPages: 100,
      readingDates: dates,
    });
    expect(pagePlan.remainingAmount).toBe(100);
    expect(pagePlan.perDayTarget).toBe(34);
    expect(pagePlan.needsDeadlineExtension).toBe(false);
    expect(pagePlan.schedule.map((s) => s.plannedAmount)).toEqual([34, 33, 33]);

    const exhaustedPlan = buildPlanSchedule({
      mode: 'pages',
      remainingPages: 50,
      readingDates: [],
    });
    expect(exhaustedPlan.needsDeadlineExtension).toBe(true);

    const minutesPlan = buildPlanSchedule({
      mode: 'minutes',
      dailyMinutesTarget: 25,
      readingDates: dates,
    });
    expect(minutesPlan.remainingAmount).toBe(75);
    expect(minutesPlan.perDayTarget).toBe(25);
  });

  it('rewards & levels: evaluates XP ladder boundaries, clamping, and canonical reward caps cleanly', () => {
    expect(LEVEL_DEFINITIONS.map((d) => d.minXp)).toEqual([0, 500, 1500, 3000, 6000, 10000]);
    expect(SINGLE_SESSION_XP_CAP).toBe(90);
    expect(DAILY_SESSION_XP_CAP).toBe(180);
    expect(CYCLE_COMPLETION_XP).toBe(50);
    expect(MAX_CYCLE_BONUSES_PER_BOOK).toBe(2);
    expect(DAILY_CYCLE_BONUS_CAP).toBe(3);

    expect(computeLevelProgress(-40)).toMatchObject({
      totalXp: 0,
      level: 1,
      title: 'Apprentice Reader',
      xpToNextLevel: 500,
      progressPercent: 0,
      isMaxLevel: false,
    });

    expect(computeLevelProgress(500)).toMatchObject({
      totalXp: 500,
      level: 2,
      title: 'Story Seeker',
      nextLevelMinXp: 1500,
      xpIntoCurrentLevel: 0,
      xpToNextLevel: 1000,
      progressPercent: 0,
    });

    expect(computeLevelProgress(12500)).toMatchObject({
      totalXp: 12500,
      level: 6,
      title: 'Master Bibliophile',
      nextLevelMinXp: null,
      xpToNextLevel: 0,
      progressPercent: 100,
      isMaxLevel: true,
    });
  });
});
