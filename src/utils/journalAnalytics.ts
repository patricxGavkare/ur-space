import {
  DEFAULT_JOURNAL_CONFIG,
  type JournalConfig,
  type JournalEntry,
  type JournalHabitConfig,
  type JournalHabitVersion,
  type JournalPillarConfig,
  type JournalStore,
} from '../types/journal';

export type HeatmapLevel = 'none' | 'partial' | 'good' | 'great';
export type HistoryRange = '7d' | '30d' | '90d' | 'all';

export interface MonthCell {
  dateKey: string | null;
  dayOfMonth: number | null;
  level: HeatmapLevel;
  pillarsDone: number;
  totalPillars: number;
  isToday: boolean;
  isLogged: boolean;
}

export interface TrendPoint {
  dateKey: string;
  dayLabel: string;
  pillarsDone: number;
  totalPillars: number;
  isLogged: boolean;
}

export interface RecentEntrySummary {
  dateKey: string;
  summary: string;
  pillarsDone: number;
  totalPillars: number;
}

export interface HabitCompletionStat {
  id: string;
  name: string;
  completedCount: number;
  totalDays: number;
  pct: number;
}

export interface PillarFrequencyStat {
  id: string;
  name: string;
  count: number;
}

export interface HistoryReportData {
  range: HistoryRange;
  rangeStartKey: string | null;
  rangeEndKey: string;
  totalDaysInRange: number;
  loggedCount: number;
  currentStreak: number;
  longestStreak: number;
  consistencyPct: number;
  avgPillarsPerLoggedDay: number;
  habitStats: HabitCompletionStat[];
  pillarStats: PillarFrequencyStat[];
  loggedEntries: JournalEntry[];
}

export function formatLocalDateKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getTodayDateKey(): string {
  return formatLocalDateKey(new Date());
}

export function parseDateKey(dateKey: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(year, month - 1, day);
  if (
    parsed.getFullYear() !== year ||
    parsed.getMonth() !== month - 1 ||
    parsed.getDate() !== day
  ) {
    return null;
  }
  return parsed;
}

export function shiftDateKey(dateKey: string, deltaDays: number): string {
  const parsed = parseDateKey(dateKey);
  if (!parsed) return getTodayDateKey();
  return formatLocalDateKey(
    new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate() + deltaDays)
  );
}

export function formatReadableDate(dateKey: string): string {
  const parsed = parseDateKey(dateKey);
  if (!parsed) return dateKey;
  return parsed.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function formatShortDate(dateKey: string): string {
  const parsed = parseDateKey(dateKey);
  if (!parsed) return dateKey;
  return parsed.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });
}

export function formatMonthYearLabel(year: number, monthIndex0: number): string {
  return new Date(year, monthIndex0, 1).toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
  });
}

/**
 * A day is "logged" if its saved entry has any non-empty answer OR any ticked habit OR any ticked pillar.
 */
export function isEntryLogged(entry: JournalEntry | undefined): boolean {
  if (!entry) return false;
  const hasAnswer = Object.values(entry.answers ?? {}).some((val) => val.trim().length > 0);
  if (hasAnswer) return true;
  const hasHabit = Object.values(entry.habits ?? {}).some(Boolean);
  if (hasHabit) return true;
  return Object.values(entry.pillars ?? {}).some(Boolean);
}

export function countPillarsDone(entry: JournalEntry | undefined, config: JournalConfig): number {
  if (!entry) return 0;
  return config.pillars.reduce(
    (sum, pillar) => (entry.pillars?.[pillar.id] ? sum + 1 : sum),
    0
  );
}

/**
 * Heatmap level:
 * - No entry / not logged = "none"
 * - 1-3 pillars (out of 8) = "partial"
 * - 4-5 pillars (out of 8) = "good"
 * - 6+ pillars (out of 8) = "great"
 * Scales proportionally when pillar count !== 8.
 */
export function getHeatmapLevel(entry: JournalEntry | undefined, config: JournalConfig): HeatmapLevel {
  if (!isEntryLogged(entry)) return 'none';
  const total = config.pillars.length;
  const done = countPillarsDone(entry, config);
  if (total <= 0) return 'partial';
  if (done <= 0) return 'partial';

  const goodMin = Math.max(1, Math.round((4 / 8) * total));
  const greatMin = Math.max(goodMin + 1, Math.round((6 / 8) * total));

  if (done >= greatMin) return 'great';
  if (done >= goodMin) return 'good';
  return 'partial';
}

/**
 * Current streak = consecutive logged days ending today;
 * if today is not logged yet, count back from yesterday.
 */
export function computeCurrentStreak(store: JournalStore, todayKey: string): number {
  const startKey = isEntryLogged(store.entries[todayKey])
    ? todayKey
    : shiftDateKey(todayKey, -1);

  let streak = 0;
  let cursor = startKey;
  while (isEntryLogged(store.entries[cursor])) {
    streak++;
    cursor = shiftDateKey(cursor, -1);
  }
  return streak;
}

/**
 * Longest streak = longest run of consecutive logged days ever.
 */
export function computeLongestStreak(store: JournalStore): number {
  const loggedDates = Object.keys(store.entries)
    .filter((dateKey) => Boolean(parseDateKey(dateKey)) && isEntryLogged(store.entries[dateKey]))
    .sort((a, b) => a.localeCompare(b));

  if (loggedDates.length === 0) return 0;

  let longest = 1;
  let current = 1;
  for (let i = 1; i < loggedDates.length; i++) {
    if (shiftDateKey(loggedDates[i - 1], 1) === loggedDates[i]) {
      current++;
      if (current > longest) longest = current;
    } else {
      current = 1;
    }
  }
  return longest;
}

/**
 * Consistency = logged days in the last 30 days / 30, as a rounded %.
 */
export function computeConsistency30Days(store: JournalStore, todayKey: string): number {
  let count = 0;
  for (let i = 0; i < 30; i++) {
    const key = shiftDateKey(todayKey, -i);
    if (isEntryLogged(store.entries[key])) {
      count++;
    }
  }
  return Math.round((count / 30) * 100);
}

export function getTotalLoggedEntriesCount(store: JournalStore): number {
  return Object.values(store.entries).filter((entry) => isEntryLogged(entry)).length;
}

/**
 * Generates Mon-Sun calendar cells (leading nulls + days of month) for Monthly Overview heatmap.
 */
export function getMonthCalendarCells(
  year: number,
  monthIndex0: number,
  store: JournalStore,
  todayKey: string
): MonthCell[] {
  const firstOfMonth = new Date(year, monthIndex0, 1);
  const daysInMonth = new Date(year, monthIndex0 + 1, 0).getDate();
  const leadingEmpty = (firstOfMonth.getDay() + 6) % 7; // Mon = 0 .. Sun = 6
  const totalPillars = store.config.pillars.length;

  const cells: MonthCell[] = [];
  for (let i = 0; i < leadingEmpty; i++) {
    cells.push({
      dateKey: null,
      dayOfMonth: null,
      level: 'none',
      pillarsDone: 0,
      totalPillars,
      isToday: false,
      isLogged: false,
    });
  }

  for (let day = 1; day <= daysInMonth; day++) {
    const dateKey = formatLocalDateKey(new Date(year, monthIndex0, day));
    const entry = store.entries[dateKey];
    const logged = isEntryLogged(entry);
    cells.push({
      dateKey,
      dayOfMonth: day,
      level: getHeatmapLevel(entry, store.config),
      pillarsDone: countPillarsDone(entry, store.config),
      totalPillars,
      isToday: dateKey === todayKey,
      isLogged: logged,
    });
  }

  return cells;
}

export function getLast7DaysTrend(store: JournalStore, todayKey: string): TrendPoint[] {
  const totalPillars = store.config.pillars.length;
  const points: TrendPoint[] = [];

  for (let offset = 6; offset >= 0; offset--) {
    const dateKey = shiftDateKey(todayKey, -offset);
    const parsed = parseDateKey(dateKey);
    const dayLabel = parsed
      ? parsed.toLocaleDateString('en-US', { weekday: 'short' }).slice(0, 3)
      : dateKey.slice(5);
    const entry = store.entries[dateKey];
    points.push({
      dateKey,
      dayLabel,
      pillarsDone: countPillarsDone(entry, store.config),
      totalPillars,
      isLogged: isEntryLogged(entry),
    });
  }

  return points;
}

export function getEntryOneLineSummary(entry: JournalEntry, config: JournalConfig): string {
  for (const q of config.questions) {
    const text = (entry.answers?.[q.id] ?? '').trim();
    if (text.length > 0) {
      return text.replace(/\s+/g, ' ');
    }
  }
  for (const val of Object.values(entry.answers ?? {})) {
    const text = val.trim();
    if (text.length > 0) {
      return text.replace(/\s+/g, ' ');
    }
  }
  return 'Habits / pillars checked';
}

export function getRecentLoggedEntries(
  store: JournalStore,
  limit = 5
): RecentEntrySummary[] {
  const totalPillars = store.config.pillars.length;
  return Object.values(store.entries)
    .filter((entry) => Boolean(parseDateKey(entry.date)) && isEntryLogged(entry))
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, limit)
    .map((entry) => ({
      dateKey: entry.date,
      summary: getEntryOneLineSummary(entry, store.config),
      pillarsDone: countPillarsDone(entry, store.config),
      totalPillars,
    }));
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Matches pillar keywords case-insensitively as whole words against combined answer text.
 */
export function detectMatchingPillarIds(
  answers: Record<string, string>,
  pillars: JournalPillarConfig[]
): string[] {
  const combined = Object.values(answers)
    .map((text) => text.trim())
    .filter(Boolean)
    .join('\n');

  if (!combined) return [];

  const matchedIds: string[] = [];
  for (const pillar of pillars) {
    const hit = pillar.keywords.some((rawKeyword) => {
      const kw = rawKeyword.trim();
      if (!kw) return false;
      const pattern = new RegExp(`(?:^|[^a-z0-9_])${escapeRegExp(kw)}(?=$|[^a-z0-9_])`, 'i');
      return pattern.test(combined);
    });
    if (hit) {
      matchedIds.push(pillar.id);
    }
  }
  return matchedIds;
}

/**
 * Resolves the active habit list for a given calendar date (YYYY-MM-DD).
 * Versions apply on and after their `effectiveFrom` date; dates earlier than any version
 * fall back to the earliest baseline version so past logs keep their original habit names.
 */
export function getHabitsForDate(
  config: JournalConfig,
  dateKey: string
): JournalHabitConfig[] {
  const versions = config.habitVersions;
  if (!versions || versions.length === 0) {
    return config.habits;
  }

  let matched = versions[0];
  for (const version of versions) {
    if (version.effectiveFrom <= dateKey) {
      matched = version;
    } else {
      break;
    }
  }
  return matched.habits;
}

/**
 * Updates habits effective from `effectiveFrom` forward (affecting `effectiveFrom`,
 * tomorrow, and all future dates) while preserving snapshots for earlier dates (< effectiveFrom).
 */
export function applyHabitsForDateForward(
  store: JournalStore,
  effectiveFrom: string,
  nextHabits: JournalHabitConfig[]
): JournalStore {
  const clonedNext = nextHabits.map((h) => ({ ...h }));
  const existingVersions = store.config.habitVersions;

  let priorVersions: JournalHabitVersion[];
  if (!existingVersions || existingVersions.length === 0) {
    priorVersions = [
      {
        effectiveFrom: '0000-01-01',
        habits: store.config.habits.map((h) => ({ ...h })),
      },
    ];
  } else {
    priorVersions = existingVersions
      .filter((v) => v.effectiveFrom < effectiveFrom)
      .map((v) => ({
        effectiveFrom: v.effectiveFrom,
        habits: v.habits.map((h) => ({ ...h })),
      }));

    if (priorVersions.length === 0) {
      priorVersions = [
        {
          effectiveFrom: '0000-01-01',
          habits: existingVersions[0].habits.map((h) => ({ ...h })),
        },
      ];
    }
  }

  const nextVersions: JournalHabitVersion[] = [
    ...priorVersions,
    { effectiveFrom, habits: clonedNext },
  ].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));

  return {
    ...store,
    config: {
      ...store.config,
      habits: clonedNext,
      habitVersions: nextVersions,
    },
  };
}

function getDaysBetweenInclusive(startKey: string, endKey: string): number {
  const start = parseDateKey(startKey);
  const end = parseDateKey(endKey);
  if (!start || !end) return 1;
  const utcStart = Date.UTC(start.getFullYear(), start.getMonth(), start.getDate());
  const utcEnd = Date.UTC(end.getFullYear(), end.getMonth(), end.getDate());
  const diff = Math.floor((utcEnd - utcStart) / 86_400_000) + 1;
  return Math.max(1, diff);
}

export function computeHistoryReport(
  store: JournalStore,
  range: HistoryRange,
  todayKey: string,
  searchQuery = ''
): HistoryReportData {
  const allLoggedSorted = Object.values(store.entries)
    .filter((entry) => Boolean(parseDateKey(entry.date)) && isEntryLogged(entry))
    .sort((a, b) => b.date.localeCompare(a.date));

  let rangeStartKey: string | null = null;
  let totalDaysInRange = 30;

  if (range === '7d') {
    rangeStartKey = shiftDateKey(todayKey, -6);
    totalDaysInRange = 7;
  } else if (range === '30d') {
    rangeStartKey = shiftDateKey(todayKey, -29);
    totalDaysInRange = 30;
  } else if (range === '90d') {
    rangeStartKey = shiftDateKey(todayKey, -89);
    totalDaysInRange = 90;
  } else {
    const oldestKey = allLoggedSorted[allLoggedSorted.length - 1]?.date ?? null;
    rangeStartKey = oldestKey;
    totalDaysInRange = oldestKey ? getDaysBetweenInclusive(oldestKey, todayKey) : 0;
  }

  const entriesInRange = allLoggedSorted.filter((entry) => {
    if (entry.date > todayKey) return false;
    if (rangeStartKey && entry.date < rangeStartKey) return false;
    return true;
  });

  const loggedCount = entriesInRange.length;
  const totalPillarsSum = entriesInRange.reduce(
    (sum, entry) => sum + countPillarsDone(entry, store.config),
    0
  );
  const avgPillarsPerLoggedDay =
    loggedCount > 0 ? Number((totalPillarsSum / loggedCount).toFixed(1)) : 0;

  const consistencyPct =
    range === 'all'
      ? computeConsistency30Days(store, todayKey)
      : totalDaysInRange > 0
        ? Math.min(100, Math.round((loggedCount / totalDaysInRange) * 100))
        : 0;

  const habitMap = new Map<string, JournalHabitConfig>();
  for (const h of getHabitsForDate(store.config, todayKey)) {
    habitMap.set(h.id, h);
  }
  for (const entry of entriesInRange) {
    for (const h of getHabitsForDate(store.config, entry.date)) {
      if (!habitMap.has(h.id) && entry.habits?.[h.id]) {
        habitMap.set(h.id, h);
      }
    }
  }

  const habitStats: HabitCompletionStat[] = Array.from(habitMap.values()).map((habit) => {
    const completedCount = entriesInRange.filter((e) => Boolean(e.habits?.[habit.id])).length;
    const pct =
      totalDaysInRange > 0 ? Math.min(100, Math.round((completedCount / totalDaysInRange) * 100)) : 0;
    return {
      id: habit.id,
      name: habit.name,
      completedCount,
      totalDays: totalDaysInRange,
      pct,
    };
  });

  const pillarStats: PillarFrequencyStat[] = store.config.pillars.map((pillar) => ({
    id: pillar.id,
    name: pillar.name,
    count: entriesInRange.filter((e) => Boolean(e.pillars?.[pillar.id])).length,
  }));

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const matchingEntries = normalizedQuery
    ? entriesInRange.filter((entry) =>
        Object.values(entry.answers ?? {}).some((ans) =>
          ans.toLowerCase().includes(normalizedQuery)
        )
      )
    : entriesInRange;

  return {
    range,
    rangeStartKey,
    rangeEndKey: todayKey,
    totalDaysInRange,
    loggedCount,
    currentStreak: computeCurrentStreak(store, todayKey),
    longestStreak: computeLongestStreak(store),
    consistencyPct,
    avgPillarsPerLoggedDay,
    habitStats,
    pillarStats,
    loggedEntries: matchingEntries,
  };
}

export function buildJournalMarkdownReport(
  report: HistoryReportData,
  store: JournalStore
): string {
  const rangeLabels: Record<HistoryRange, string> = {
    '7d': 'Last 7 Days',
    '30d': 'Last 30 Days',
    '90d': 'Last 90 Days',
    all: 'All Time',
  };

  const lines: string[] = [
    `# UR_SPACE Daily Journal Report (${rangeLabels[report.range]})`,
    `Generated: ${new Date().toLocaleString()}`,
    '',
    '## Summary',
    `- **Entries logged:** ${report.loggedCount}`,
    `- **Current streak:** ${report.currentStreak} day(s)`,
    `- **Longest streak:** ${report.longestStreak} day(s)`,
    `- **Consistency:** ${report.consistencyPct}%`,
    `- **Avg pillars per logged day:** ${report.avgPillarsPerLoggedDay} / ${store.config.pillars.length}`,
    '',
    '## Habit Completion',
    ...report.habitStats.map(
      (h) => `- **${h.name}:** ${h.pct}% (${h.completedCount}/${h.totalDays} days)`
    ),
    '',
    '## Pillar Frequency',
    ...report.pillarStats.map((p) => `- **${p.name}:** ${p.count} day(s)`),
    '',
    '## Daily Entries',
  ];

  if (report.loggedEntries.length === 0) {
    lines.push('_No matching journal entries in this range._');
  } else {
    for (const entry of report.loggedEntries) {
      const pillarsDone = countPillarsDone(entry, store.config);
      lines.push('');
      lines.push(`### ${entry.date} (${pillarsDone}/${store.config.pillars.length} pillars)`);

      const tickedHabits = getHabitsForDate(store.config, entry.date)
        .filter((h) => entry.habits?.[h.id])
        .map((h) => h.name);
      const tickedPillars = store.config.pillars
        .filter((p) => entry.pillars?.[p.id])
        .map((p) => p.name);

      if (tickedHabits.length > 0) {
        lines.push(`- **Habits:** ${tickedHabits.join(', ')}`);
      }
      if (tickedPillars.length > 0) {
        lines.push(`- **Pillars:** ${tickedPillars.join(', ')}`);
      }
      for (const q of store.config.questions) {
        const ans = (entry.answers?.[q.id] ?? '').trim();
        if (ans) {
          lines.push(`- **${q.title}:** ${ans}`);
        }
      }
    }
  }

  return lines.join('\n');
}

/**
 * Pure sanity-check helper verifying streak boundaries, today-not-logged handling,
 * zero-entry safety (no NaN / division by zero), and whole-word pillar matching.
 */
export function runJournalAnalyticsSanityChecks(): { passed: boolean; failures: string[] } {
  const failures: string[] = [];
  const check = (cond: boolean, message: string) => {
    if (!cond) failures.push(message);
  };

  // 1. Zero entries safety (no NaN / division by zero)
  const emptyStore: JournalStore = {
    config: DEFAULT_JOURNAL_CONFIG,
    entries: {},
  };
  const emptyReport = computeHistoryReport(emptyStore, 'all', '2026-12-01');
  check(computeCurrentStreak(emptyStore, '2026-12-01') === 0, 'Empty currentStreak !== 0');
  check(computeLongestStreak(emptyStore) === 0, 'Empty longestStreak !== 0');
  check(computeConsistency30Days(emptyStore, '2026-12-01') === 0, 'Empty consistency !== 0');
  check(
    !Number.isNaN(emptyReport.avgPillarsPerLoggedDay) &&
      emptyReport.avgPillarsPerLoggedDay === 0,
    'Empty avgPillarsPerLoggedDay failed'
  );
  check(
    emptyReport.habitStats.every((h) => !Number.isNaN(h.pct) && h.pct === 0),
    'Empty habit pct contained NaN or non-zero'
  );

  // 2. Streak across month boundary + today-not-logged case
  const makeLoggedEntry = (date: string, pillarCount: number): JournalEntry => ({
    date,
    answers: { 'q-accomplish': 'Worked on algorithms' },
    habits: {},
    pillars: Object.fromEntries(
      DEFAULT_JOURNAL_CONFIG.pillars.slice(0, pillarCount).map((p) => [p.id, true])
    ),
    updatedAt: `${date}T12:00:00.000Z`,
  });

  const streakStore: JournalStore = {
    config: DEFAULT_JOURNAL_CONFIG,
    entries: {
      '2026-11-29': makeLoggedEntry('2026-11-29', 2),
      '2026-11-30': makeLoggedEntry('2026-11-30', 5),
      // Today (2026-12-01) is NOT logged yet -> streak must still be 2 across Nov -> Dec
    },
  };
  check(
    computeCurrentStreak(streakStore, '2026-12-01') === 2,
    'Today-not-logged streak across month boundary expected 2'
  );
  // If checked on Dec 2 with neither Dec 1 nor Dec 2 logged -> resets to 0
  check(
    computeCurrentStreak(streakStore, '2026-12-02') === 0,
    'Broken streak after missing yesterday expected 0'
  );
  // Logging Dec 1 extends streak to 3 across month boundary
  streakStore.entries['2026-12-01'] = makeLoggedEntry('2026-12-01', 6);
  check(
    computeCurrentStreak(streakStore, '2026-12-01') === 3,
    'Logged today across month boundary expected 3'
  );
  check(
    getHeatmapLevel(streakStore.entries['2026-11-29'], DEFAULT_JOURNAL_CONFIG) === 'partial',
    '2 pillars heatmap should be partial'
  );
  check(
    getHeatmapLevel(streakStore.entries['2026-11-30'], DEFAULT_JOURNAL_CONFIG) === 'good',
    '5 pillars heatmap should be good'
  );
  check(
    getHeatmapLevel(streakStore.entries['2026-12-01'], DEFAULT_JOURNAL_CONFIG) === 'great',
    '6 pillars heatmap should be great'
  );

  // 3. Whole-word auto-detect matching
  const partialMatches = detectMatchingPillarIds(
    { 'q-accomplish': 'Discussed debugging strategies' },
    DEFAULT_JOURNAL_CONFIG.pillars
  );
  check(
    !partialMatches.includes('p-core-cs'),
    'Keyword "os" must not match unrelated words like "strategies"'
  );
  const directMatches = detectMatchingPillarIds(
    { 'q-accomplish': 'Solved 3 LeetCode trees, then hit the Gym and built a feature' },
    DEFAULT_JOURNAL_CONFIG.pillars
  );
  check(
    directMatches.includes('p-dsa') &&
      directMatches.includes('p-perf') &&
      directMatches.includes('p-project'),
    'Case-insensitive whole-word detection missed expected pillars'
  );

  // 4. Date-forward habit edits preserve past days and apply to edited day + future days
  const baseHabitsStore = applyHabitsForDateForward(
    emptyStore,
    '2026-12-01',
    [
      ...DEFAULT_JOURNAL_CONFIG.habits.map((h, i) =>
        i === 0 ? { ...h, name: 'DSA 2 hrs' } : h
      ),
      { id: 'h-meditate', name: 'Meditate 10 mins' },
    ]
  );
  const nov30Habits = getHabitsForDate(baseHabitsStore.config, '2026-11-30');
  const dec01Habits = getHabitsForDate(baseHabitsStore.config, '2026-12-01');
  const dec02Habits = getHabitsForDate(baseHabitsStore.config, '2026-12-02');
  const dec20Habits = getHabitsForDate(baseHabitsStore.config, '2026-12-20');
  check(
    nov30Habits[0]?.name === 'DSA >= 1 hr' && !nov30Habits.some((h) => h.id === 'h-meditate'),
    'Past date before change should retain original habits'
  );
  check(
    dec01Habits[0]?.name === 'DSA 2 hrs' && dec01Habits.some((h) => h.id === 'h-meditate'),
    'Edited date should use updated habits'
  );
  check(
    dec02Habits[0]?.name === 'DSA 2 hrs' && dec20Habits.some((h) => h.id === 'h-meditate'),
    'Tomorrow and future dates should inherit updated habits'
  );

  return { passed: failures.length === 0, failures };
}
