import type { HabitFrequency, HabitItem } from '../types/canvas';
import { formatLocalDateKey, parseDateKey, shiftDateKey } from './journalAnalytics';

export const HABIT_COLORS = [
  '#10b981', // Emerald
  '#6366f1', // Indigo
  '#0ea5e9', // Sky
  '#f59e0b', // Amber
  '#f43f5e', // Rose
  '#a855f7', // Violet
] as const;

export type HabitDayStatus = 'done' | 'partial' | 'frozen' | 'rest' | 'missed';

export interface HabitDaySlot {
  key: string;
  label: string;
  dayNum: number;
  isToday: boolean;
  dayOfWeek: number; // 0 = Sun ... 6 = Sat
}

export interface HabitHeatmapCell {
  dateKey: string;
  doneCount: number;
  frozenCount: number;
  dueCount: number;
  ratio: number; // 0..1
  level: 0 | 1 | 2 | 3 | 4;
}

export interface HabitComputedStats {
  currentStreak: number;
  bestStreak: number;
  strengthPct: number;
  totalCompletedDays: number;
  totalFrozenDays: number;
  weeklyDone: number;
  weeklyTarget: number;
}

export function getLastNDays(n: number, endDateKey?: string): HabitDaySlot[] {
  const safeN = Math.max(1, Math.round(n));
  const anchorKey = endDateKey ?? formatLocalDateKey(new Date());
  const days: HabitDaySlot[] = [];

  for (let i = safeN - 1; i >= 0; i--) {
    const key = shiftDateKey(anchorKey, -i);
    const parsed = parseDateKey(key) ?? new Date();
    days.push({
      key,
      label: parsed.toLocaleDateString('en-US', { weekday: 'short' }),
      dayNum: parsed.getDate(),
      isToday: i === 0,
      dayOfWeek: parsed.getDay(),
    });
  }

  return days;
}

export function getNormalizedHabitColor(habit: Pick<HabitItem, 'color'>): string {
  if (typeof habit.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(habit.color.trim())) {
    return habit.color.trim();
  }
  return HABIT_COLORS[0];
}

export function getHabitFrequency(habit: Pick<HabitItem, 'frequency'>): HabitFrequency {
  if (habit.frequency === 'weekdays' || habit.frequency === 'weekly_target') {
    return habit.frequency;
  }
  return 'daily';
}

export function getHabitTargetCount(habit: Pick<HabitItem, 'targetCount'>): number {
  const n = Number(habit.targetCount);
  if (!Number.isFinite(n) || n <= 1) return 1;
  return Math.min(99, Math.round(n));
}

export function getHabitWeeklyTarget(habit: Pick<HabitItem, 'frequency' | 'weeklyTarget'>): number {
  const freq = getHabitFrequency(habit);
  if (freq === 'weekdays') return 5;
  if (freq === 'weekly_target') {
    const t = Number(habit.weeklyTarget);
    return Number.isFinite(t) ? Math.max(1, Math.min(7, Math.round(t))) : 5;
  }
  return 7;
}

export function isHabitDueOnDate(habit: Pick<HabitItem, 'frequency'>, dateKey: string): boolean {
  const freq = getHabitFrequency(habit);
  if (freq !== 'weekdays') return true;
  const parsed = parseDateKey(dateKey);
  if (!parsed) return true;
  const day = parsed.getDay();
  return day >= 1 && day <= 5;
}

export function getHabitCountOnDate(habit: Pick<HabitItem, 'days' | 'counts' | 'targetCount'>, dateKey: string): number {
  const target = getHabitTargetCount(habit);
  const rawCount = habit.counts?.[dateKey];
  if (typeof rawCount === 'number' && Number.isFinite(rawCount) && rawCount >= 0) {
    return Math.round(rawCount);
  }
  return habit.days?.[dateKey] ? target : 0;
}

export function getHabitDayStatus(habit: HabitItem, dateKey: string): HabitDayStatus {
  if (habit.frozenDays?.[dateKey]) {
    return 'frozen';
  }
  const target = getHabitTargetCount(habit);
  const count = getHabitCountOnDate(habit, dateKey);
  if (count >= target) {
    return 'done';
  }
  if (count > 0) {
    return 'partial';
  }
  if (!isHabitDueOnDate(habit, dateKey)) {
    return 'rest';
  }
  return 'missed';
}

function getAllTrackedDates(habit: HabitItem, todayKey: string): string[] {
  const dateSet = new Set<string>();
  for (const key of Object.keys(habit.days || {})) {
    if (habit.days[key]) dateSet.add(key);
  }
  for (const key of Object.keys(habit.counts || {})) {
    if ((habit.counts?.[key] ?? 0) > 0) dateSet.add(key);
  }
  for (const key of Object.keys(habit.frozenDays || {})) {
    if (habit.frozenDays?.[key]) dateSet.add(key);
  }
  const validSorted = Array.from(dateSet)
    .filter((k) => Boolean(parseDateKey(k)) && k <= todayKey)
    .sort((a, b) => a.localeCompare(b));

  return validSorted;
}

function daysBetweenInclusive(startKey: string, endKey: string): number {
  const s = parseDateKey(startKey);
  const e = parseDateKey(endKey);
  if (!s || !e) return 0;
  const utcS = Date.UTC(s.getFullYear(), s.getMonth(), s.getDate());
  const utcE = Date.UTC(e.getFullYear(), e.getMonth(), e.getDate());
  return Math.max(0, Math.floor((utcE - utcS) / 86_400_000) + 1);
}

/**
 * Computes full-history streak (not capped at 7 days!), personal best streak,
 * 30-day rolling Habit Strength %, and current week target progress.
 * Frozen days & scheduled rest days preserve streaks instead of resetting them.
 */
export function computeHabitStats(habit: HabitItem, todayKey: string): HabitComputedStats {
  const trackedDates = getAllTrackedDates(habit, todayKey);
  const earliestKey = trackedDates[0];

  let bestStreak = 0;
  let running = 0;

  if (earliestKey) {
    const span = Math.min(1825, daysBetweenInclusive(earliestKey, todayKey));
    for (let offset = span - 1; offset >= 0; offset--) {
      const dateKey = shiftDateKey(todayKey, -offset);
      const status = getHabitDayStatus(habit, dateKey);

      if (status === 'done') {
        running += 1;
        if (running > bestStreak) bestStreak = running;
      } else if (status === 'frozen' || status === 'rest') {
        // Streak Freeze and non-scheduled rest days preserve momentum
      } else if (dateKey !== todayKey) {
        // Missed prior day breaks the chain (still-open today does not prematurely zero yesterday's streak)
        running = 0;
      }
    }
  }

  // Current active streak walks backward cleanly starting from todayKey (or yesterday if today is open)
  let currentStreak = 0;
  const todayStatus = getHabitDayStatus(habit, todayKey);
  let cursor = todayStatus === 'done' ? todayKey : shiftDateKey(todayKey, -1);

  if (earliestKey) {
    const maxLookback = Math.min(1825, daysBetweenInclusive(earliestKey, cursor) + 1);
    for (let step = 0; step < maxLookback; step++) {
      const status = getHabitDayStatus(habit, cursor);
      if (status === 'done') {
        currentStreak += 1;
      } else if (status === 'frozen' || status === 'rest') {
        // Preserves streak across rest/frozen days, provided an active streak exists after or before
        if (cursor < earliestKey) break;
      } else {
        break;
      }
      cursor = shiftDateKey(cursor, -1);
    }
  }

  // Rolling 30-day Habit Strength %
  const target = getHabitTargetCount(habit);
  let scoreSum = 0;
  let eligibleDays = 0;
  for (let i = 0; i < 30; i++) {
    const dateKey = shiftDateKey(todayKey, -i);
    const status = getHabitDayStatus(habit, dateKey);
    if (status === 'rest' || status === 'frozen') continue;
    eligibleDays += 1;
    if (status === 'done') {
      scoreSum += 1;
    } else if (status === 'partial') {
      scoreSum += Math.min(0.85, getHabitCountOnDate(habit, dateKey) / target);
    }
  }
  const strengthPct =
    eligibleDays > 0 ? Math.min(100, Math.round((scoreSum / eligibleDays) * 100)) : 0;

  // Weekly progress (Mon..Sun containing todayKey)
  const parsedToday = parseDateKey(todayKey) ?? new Date();
  const mondayOffset = (parsedToday.getDay() + 6) % 7; // Mon=0 .. Sun=6
  const weekStartKey = shiftDateKey(todayKey, -mondayOffset);
  let weeklyDone = 0;
  for (let i = 0; i < 7; i++) {
    const k = shiftDateKey(weekStartKey, i);
    if (k > todayKey) break;
    if (getHabitDayStatus(habit, k) === 'done') {
      weeklyDone += 1;
    }
  }

  let totalCompletedDays = 0;
  let totalFrozenDays = 0;
  for (const k of trackedDates) {
    const status = getHabitDayStatus(habit, k);
    if (status === 'done') totalCompletedDays += 1;
    else if (status === 'frozen') totalFrozenDays += 1;
  }

  return {
    currentStreak,
    bestStreak: Math.max(bestStreak, currentStreak),
    strengthPct,
    totalCompletedDays,
    totalFrozenDays,
    weeklyDone,
    weeklyTarget: getHabitWeeklyTarget(habit),
  };
}

export function computeTodaySummary(
  habits: HabitItem[],
  todayKey: string
): { doneCount: number; dueCount: number; pct: number } {
  if (habits.length === 0) {
    return { doneCount: 0, dueCount: 0, pct: 0 };
  }

  let doneCount = 0;
  let dueCount = 0;
  for (const habit of habits) {
    const status = getHabitDayStatus(habit, todayKey);
    if (status === 'rest' || status === 'frozen') continue;
    dueCount += 1;
    if (status === 'done') doneCount += 1;
  }

  const pct = dueCount > 0 ? Math.round((doneCount / dueCount) * 100) : 100;
  return { doneCount, dueCount, pct };
}

/**
 * Builds an aligned Mon-Sun matrix of `weeks * 7` cells ending on the week containing `todayKey`.
 */
export function buildHabitHeatmap(
  habits: HabitItem[],
  todayKey: string,
  weeks = 10
): HabitHeatmapCell[] {
  const safeWeeks = Math.max(1, Math.min(52, Math.round(weeks)));
  const parsedToday = parseDateKey(todayKey) ?? new Date();
  const mondayOffset = (parsedToday.getDay() + 6) % 7;
  const currentWeekMonday = shiftDateKey(todayKey, -mondayOffset);
  const startKey = shiftDateKey(currentWeekMonday, -(safeWeeks - 1) * 7);

  const cells: HabitHeatmapCell[] = [];
  const totalCells = safeWeeks * 7;

  for (let i = 0; i < totalCells; i++) {
    const dateKey = shiftDateKey(startKey, i);
    if (dateKey > todayKey || habits.length === 0) {
      cells.push({
        dateKey,
        doneCount: 0,
        frozenCount: 0,
        dueCount: 0,
        ratio: 0,
        level: 0,
      });
      continue;
    }

    let doneCount = 0;
    let frozenCount = 0;
    let dueCount = 0;

    for (const habit of habits) {
      const status = getHabitDayStatus(habit, dateKey);
      if (status === 'frozen') {
        frozenCount += 1;
        continue;
      }
      if (status === 'rest') continue;
      dueCount += 1;
      if (status === 'done') doneCount += 1;
    }

    const ratio = dueCount > 0 ? doneCount / dueCount : 0;
    let level: 0 | 1 | 2 | 3 | 4 = 0;
    if (doneCount > 0) {
      if (ratio >= 1) level = 4;
      else if (ratio >= 0.7) level = 3;
      else if (ratio >= 0.35) level = 2;
      else level = 1;
    }

    cells.push({
      dateKey,
      doneCount,
      frozenCount,
      dueCount,
      ratio,
      level,
    });
  }

  return cells;
}

export function buildHabitMarkdownReport(
  title: string,
  habits: HabitItem[],
  todayKey: string
): string {
  const today = computeTodaySummary(habits, todayKey);
  const lines: string[] = [
    `# UR_SPACE Habit Tracker Report — ${title || 'Habit Tracker'}`,
    `Generated: ${new Date().toLocaleString()}`,
    '',
    '## Overview',
    `- **Tracked habits:** ${habits.length}`,
    `- **Today completion:** ${today.doneCount}/${today.dueCount} (${today.pct}%)`,
    '',
    '## Habit Breakdown',
  ];

  if (habits.length === 0) {
    lines.push('_No habits tracked yet._');
  } else {
    for (const habit of habits) {
      const stats = computeHabitStats(habit, todayKey);
      const freq = getHabitFrequency(habit);
      const target = getHabitTargetCount(habit);
      const scheduleLabel =
        freq === 'weekdays'
          ? 'Weekdays'
          : freq === 'weekly_target'
            ? `${stats.weeklyTarget}x / week`
            : 'Daily';
      lines.push(
        `- **${habit.name}** (${scheduleLabel}${target > 1 ? `, ${target} ${habit.unit || 'units'}/day` : ''}): Streak ${stats.currentStreak}d · Best ${stats.bestStreak}d · 30d Strength ${stats.strengthPct}% · Total ${stats.totalCompletedDays}d`
      );
    }
  }

  return lines.join('\n');
}

export function runHabitAnalyticsSanityChecks(): { passed: boolean; failures: string[] } {
  const failures: string[] = [];
  const check = (cond: boolean, message: string) => {
    if (!cond) failures.push(message);
  };

  // 1. Streak longer than 7 days must NOT cap at 7
  const today = '2026-12-02';
  const days12: Record<string, boolean> = {};
  for (let i = 0; i < 12; i++) {
    days12[shiftDateKey(today, -i)] = true;
  }
  const longHabit: HabitItem = {
    id: 'h1',
    name: 'DSA Practice',
    days: days12,
    streak: 0,
  };
  const longStats = computeHabitStats(longHabit, today);
  check(
    longStats.currentStreak === 12 && longStats.bestStreak === 12,
    `Expected 12-day streak, got ${JSON.stringify(longStats)}`
  );

  // 2. Streak Freeze preserves streak across a skipped day without inflating totalCompletedDays
  const frozenDaysMap: Record<string, boolean> = {};
  for (let i = 0; i < 5; i++) {
    if (i !== 2) frozenDaysMap[shiftDateKey(today, -i)] = true;
  }
  const frozenHabit: HabitItem = {
    id: 'h2',
    name: 'Gym',
    days: frozenDaysMap,
    frozenDays: { [shiftDateKey(today, -2)]: true },
    streak: 0,
  };
  const frozenStats = computeHabitStats(frozenHabit, today);
  check(
    frozenStats.currentStreak === 4 &&
      frozenStats.totalCompletedDays === 4 &&
      frozenStats.totalFrozenDays === 1,
    `Expected freeze-preserved 4d streak, got ${JSON.stringify(frozenStats)}`
  );

  // 3. Target-count habit tracks partial vs done properly
  const countHabit: HabitItem = {
    id: 'h3',
    name: 'Water',
    days: {},
    counts: { [today]: 2, [shiftDateKey(today, -1)]: 4 },
    targetCount: 4,
    unit: 'L',
    streak: 0,
  };
  check(
    getHabitDayStatus(countHabit, today) === 'partial' &&
      getHabitDayStatus(countHabit, shiftDateKey(today, -1)) === 'done',
    'Expected partial for 2/4 and done for 4/4'
  );

  // 4. Empty habits summary safety (zero division guard)
  const emptySummary = computeTodaySummary([], today);
  const emptyHeatmap = buildHabitHeatmap([], today, 10);
  check(
    emptySummary.pct === 0 &&
      emptySummary.dueCount === 0 &&
      emptyHeatmap.length === 70 &&
      emptyHeatmap.every((c) => c.level === 0),
    'Empty habit checks failed'
  );

  return { passed: failures.length === 0, failures };
}
