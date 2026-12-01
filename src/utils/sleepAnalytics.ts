import {
  DEFAULT_SLEEP_CONFIG,
  type SleepConfig,
  type SleepEnergyRatings,
  type SleepEntry,
  type SleepGoalVersion,
  type SleepStore,
} from '../types/sleep';
import {
  formatReadableDate,
  parseDateKey,
  shiftDateKey,
  type HistoryRange,
} from './journalAnalytics';

export interface SleepEntryMetrics {
  mainSleepMinutes: number;
  napMinutes: number;
  totalMinutes: number;
  goalMinutes: number;
  deficitMinutes: number;
  avgEnergy: number;
  score: number;
}

export interface SleepHistoryReportData {
  range: HistoryRange;
  rangeStartKey: string | null;
  rangeEndKey: string;
  totalDaysInRange: number;
  loggedCount: number;
  currentStreak: number;
  longestStreak: number;
  consistencyPct: number;
  avgSleepMinutes: number;
  avgEnergy: number;
  avgScore: number;
  loggedEntries: SleepEntry[];
}

export function parseTimeToMinutes(hhmm: string): number {
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) return 0;
  const hours = Math.max(0, Math.min(23, Number(match[1])));
  const mins = Math.max(0, Math.min(59, Number(match[2])));
  return hours * 60 + mins;
}

/**
 * Computes elapsed minutes from `startHHMM` to `endHHMM`, wrapping cleanly past midnight.
 */
export function computeSegmentMinutes(startHHMM: string, endHHMM: string): number {
  const start = parseTimeToMinutes(startHHMM);
  const end = parseTimeToMinutes(endHHMM);
  if (end >= start) return end - start;
  return 1440 - start + end;
}

export function formatDurationMinutes(minutes: number): string {
  const safe = Math.max(0, Math.round(minutes));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  return `${h}h ${m}m`;
}

export function formatSignedDurationMinutes(diffMinutes: number): string {
  const rounded = Math.round(diffMinutes);
  if (rounded === 0) return 'On goal';
  const sign = rounded > 0 ? '+' : '-';
  const abs = Math.abs(rounded);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  if (h === 0) return `${sign}${m}m`;
  return `${sign}${h}h ${m}m`;
}

export function formatTime12Hour(hhmm: string): string {
  const mins = parseTimeToMinutes(hhmm);
  const h24 = Math.floor(mins / 60);
  const m = mins % 60;
  const suffix = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${String(h12).padStart(2, '0')}:${String(m).padStart(2, '0')} ${suffix}`;
}

export function isSleepEntryLogged(entry: SleepEntry | undefined): boolean {
  return Boolean(entry && entry.updatedAt);
}

/**
 * Resolves the sleep goal (minutes) active on `dateKey` (`>= effectiveFrom`).
 */
export function getGoalMinutesForDate(config: SleepConfig, dateKey: string): number {
  const versions = config.goalVersions;
  if (!versions || versions.length === 0) {
    return config.goalMinutes;
  }

  let matched = versions[0];
  for (const version of versions) {
    if (version.effectiveFrom <= dateKey) {
      matched = version;
    } else {
      break;
    }
  }
  return matched.goalMinutes;
}

/**
 * Updates the sleep goal effective from `effectiveFrom` forward (affecting `effectiveFrom`,
 * tomorrow, and all future days) while preserving earlier days (< effectiveFrom).
 */
export function applyGoalMinutesForward(
  store: SleepStore,
  effectiveFrom: string,
  nextGoalMinutes: number
): SleepStore {
  const clampedGoal = Math.max(60, Math.min(960, Math.round(nextGoalMinutes)));
  const existingVersions = store.config.goalVersions;

  let priorVersions: SleepGoalVersion[];
  if (!existingVersions || existingVersions.length === 0) {
    priorVersions = [
      {
        effectiveFrom: '0000-01-01',
        goalMinutes: store.config.goalMinutes,
      },
    ];
  } else {
    priorVersions = existingVersions
      .filter((v) => v.effectiveFrom < effectiveFrom)
      .map((v) => ({ ...v }));

    if (priorVersions.length === 0) {
      priorVersions = [
        {
          effectiveFrom: '0000-01-01',
          goalMinutes: existingVersions[0].goalMinutes,
        },
      ];
    }
  }

  const nextVersions: SleepGoalVersion[] = [
    ...priorVersions,
    { effectiveFrom, goalMinutes: clampedGoal },
  ].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));

  return {
    ...store,
    config: {
      ...store.config,
      goalMinutes: clampedGoal,
      goalVersions: nextVersions,
    },
  };
}

export function computeAverageEnergy(energy: SleepEnergyRatings): number {
  const values = [energy.morning, energy.afternoon, energy.evening, energy.night].map((n) =>
    Math.max(0, Math.min(10, Number.isFinite(n) ? n : 0))
  );
  const sum = values.reduce((a, b) => a + b, 0);
  return Number((sum / 4).toFixed(1));
}

/**
 * Computes total sleep, deficit vs goal, average energy, and 0-100 score:
 * 60% from sleep duration vs goal + 40% from average daily energy.
 */
export function computeSleepEntryMetrics(
  entry: Pick<SleepEntry, 'sleepAt' | 'wakeAt' | 'napEnabled' | 'napStart' | 'napEnd' | 'energy'>,
  goalMinutes: number
): SleepEntryMetrics {
  const safeGoal = Math.max(1, Math.round(goalMinutes));
  const mainSleepMinutes = computeSegmentMinutes(entry.sleepAt, entry.wakeAt);
  const napMinutes = entry.napEnabled ? computeSegmentMinutes(entry.napStart, entry.napEnd) : 0;
  const totalMinutes = mainSleepMinutes + napMinutes;
  const deficitMinutes = totalMinutes - safeGoal;
  const avgEnergy = computeAverageEnergy(entry.energy);

  const sleepScore = Math.min(1, totalMinutes / safeGoal) * 60;
  const energyScore = (avgEnergy / 10) * 40;
  const score = Math.max(0, Math.min(100, Math.round(sleepScore + energyScore)));

  return {
    mainSleepMinutes,
    napMinutes,
    totalMinutes,
    goalMinutes: safeGoal,
    deficitMinutes,
    avgEnergy,
    score,
  };
}

export function computeSleepCurrentStreak(store: SleepStore, todayKey: string): number {
  const startKey = isSleepEntryLogged(store.entries[todayKey])
    ? todayKey
    : shiftDateKey(todayKey, -1);

  let streak = 0;
  let cursor = startKey;
  while (isSleepEntryLogged(store.entries[cursor])) {
    streak++;
    cursor = shiftDateKey(cursor, -1);
  }
  return streak;
}

export function computeSleepLongestStreak(store: SleepStore): number {
  const loggedDates = Object.keys(store.entries)
    .filter((k) => Boolean(parseDateKey(k)) && isSleepEntryLogged(store.entries[k]))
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

export function computeSleepConsistency30Days(store: SleepStore, todayKey: string): number {
  let count = 0;
  for (let i = 0; i < 30; i++) {
    const key = shiftDateKey(todayKey, -i);
    if (isSleepEntryLogged(store.entries[key])) {
      count++;
    }
  }
  return Math.round((count / 30) * 100);
}

export function getTotalLoggedSleepEntriesCount(store: SleepStore): number {
  return Object.values(store.entries).filter((e) => isSleepEntryLogged(e)).length;
}

function getDaysBetweenInclusive(startKey: string, endKey: string): number {
  const start = parseDateKey(startKey);
  const end = parseDateKey(endKey);
  if (!start || !end) return 1;
  const utcStart = Date.UTC(start.getFullYear(), start.getMonth(), start.getDate());
  const utcEnd = Date.UTC(end.getFullYear(), end.getMonth(), end.getDate());
  return Math.max(1, Math.floor((utcEnd - utcStart) / 86_400_000) + 1);
}

export function computeSleepHistoryReport(
  store: SleepStore,
  range: HistoryRange,
  todayKey: string,
  searchQuery = ''
): SleepHistoryReportData {
  const allLoggedSorted = Object.values(store.entries)
    .filter((entry) => Boolean(parseDateKey(entry.date)) && isSleepEntryLogged(entry))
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
  let totalSleepSum = 0;
  let avgEnergySum = 0;
  let scoreSum = 0;

  for (const entry of entriesInRange) {
    const goal = getGoalMinutesForDate(store.config, entry.date);
    const metrics = computeSleepEntryMetrics(entry, goal);
    totalSleepSum += metrics.totalMinutes;
    avgEnergySum += metrics.avgEnergy;
    scoreSum += metrics.score;
  }

  const avgSleepMinutes = loggedCount > 0 ? Math.round(totalSleepSum / loggedCount) : 0;
  const avgEnergy = loggedCount > 0 ? Number((avgEnergySum / loggedCount).toFixed(1)) : 0;
  const avgScore = loggedCount > 0 ? Math.round(scoreSum / loggedCount) : 0;

  const consistencyPct =
    range === 'all'
      ? computeSleepConsistency30Days(store, todayKey)
      : totalDaysInRange > 0
        ? Math.min(100, Math.round((loggedCount / totalDaysInRange) * 100))
        : 0;

  const q = searchQuery.trim().toLowerCase();
  const matchingEntries = q
    ? entriesInRange.filter((entry) => {
        const readable = formatReadableDate(entry.date).toLowerCase();
        return (
          entry.date.toLowerCase().includes(q) ||
          readable.includes(q) ||
          formatTime12Hour(entry.sleepAt).toLowerCase().includes(q) ||
          formatTime12Hour(entry.wakeAt).toLowerCase().includes(q)
        );
      })
    : entriesInRange;

  return {
    range,
    rangeStartKey,
    rangeEndKey: todayKey,
    totalDaysInRange,
    loggedCount,
    currentStreak: computeSleepCurrentStreak(store, todayKey),
    longestStreak: computeSleepLongestStreak(store),
    consistencyPct,
    avgSleepMinutes,
    avgEnergy,
    avgScore,
    loggedEntries: matchingEntries,
  };
}

export function buildSleepMarkdownReport(
  report: SleepHistoryReportData,
  store: SleepStore
): string {
  const rangeLabels: Record<HistoryRange, string> = {
    '7d': 'Last 7 Days',
    '30d': 'Last 30 Days',
    '90d': 'Last 90 Days',
    all: 'All Time',
  };

  const lines: string[] = [
    `# UR_SPACE Sleep & Energy Report (${rangeLabels[report.range]})`,
    `Generated: ${new Date().toLocaleString()}`,
    '',
    '## Summary',
    `- **Logged days:** ${report.loggedCount}`,
    `- **Current streak:** ${report.currentStreak} day(s)`,
    `- **Longest streak:** ${report.longestStreak} day(s)`,
    `- **Consistency:** ${report.consistencyPct}%`,
    `- **Average sleep:** ${formatDurationMinutes(report.avgSleepMinutes)}`,
    `- **Average energy:** ${report.avgEnergy}/10`,
    `- **Average score:** ${report.avgScore}/100`,
    '',
    '## Daily Sleep & Energy Logs',
  ];

  if (report.loggedEntries.length === 0) {
    lines.push('_No matching sleep logs in this range._');
  } else {
    for (const entry of report.loggedEntries) {
      const goal = getGoalMinutesForDate(store.config, entry.date);
      const m = computeSleepEntryMetrics(entry, goal);
      lines.push('');
      lines.push(
        `### ${entry.date} — Score ${m.score}/100 (${formatDurationMinutes(m.totalMinutes)} vs ${formatDurationMinutes(m.goalMinutes)} goal, ${formatSignedDurationMinutes(m.deficitMinutes)})`
      );
      lines.push(
        `- **Schedule:** Sleep ${formatTime12Hour(entry.sleepAt)} → Wake ${formatTime12Hour(entry.wakeAt)}${
          entry.napEnabled
            ? ` + Nap ${formatTime12Hour(entry.napStart)}–${formatTime12Hour(entry.napEnd)} (${formatDurationMinutes(m.napMinutes)})`
            : ''
        }`
      );
      lines.push(
        `- **Energy:** Morning ${entry.energy.morning}/10, Afternoon ${entry.energy.afternoon}/10, Evening ${entry.energy.evening}/10, Night ${entry.energy.night}/10 (Avg ${m.avgEnergy}/10)`
      );
    }
  }

  return lines.join('\n');
}

export function runSleepAnalyticsSanityChecks(): { passed: boolean; failures: string[] } {
  const failures: string[] = [];
  const check = (cond: boolean, message: string) => {
    if (!cond) failures.push(message);
  };

  // 1. Midnight-crossing & same-morning calculations
  check(computeSegmentMinutes('02:15', '08:30') === 375, '02:15->08:30 should be 375m (6h 15m)');
  check(computeSegmentMinutes('23:30', '07:00') === 450, '23:30->07:00 should be 450m (7h 30m)');
  check(
    formatDurationMinutes(375) === '6h 15m' && formatSignedDurationMinutes(-75) === '-1h 15m',
    'Duration formatting mismatch'
  );

  // 2. Zero entries safety (no NaN / division by zero)
  const emptyStore: SleepStore = { config: DEFAULT_SLEEP_CONFIG, entries: {} };
  const emptyReport = computeSleepHistoryReport(emptyStore, 'all', '2026-12-01');
  check(
    emptyReport.loggedCount === 0 &&
      !Number.isNaN(emptyReport.avgSleepMinutes) &&
      !Number.isNaN(emptyReport.avgEnergy) &&
      !Number.isNaN(emptyReport.avgScore) &&
      emptyReport.avgScore === 0,
    'Zero entries produced NaN or non-zero stats'
  );

  // 3. Date-forward Goal versioning
  const goalStore = applyGoalMinutesForward(emptyStore, '2026-12-01', 480); // 8h goal from Dec 1
  check(
    getGoalMinutesForDate(goalStore.config, '2026-11-30') === 450,
    'Past date before Goal change should retain 7h 30m (450m)'
  );
  check(
    getGoalMinutesForDate(goalStore.config, '2026-12-01') === 480 &&
      getGoalMinutesForDate(goalStore.config, '2026-12-02') === 480,
    'Goal change should apply on edited day and future days'
  );

  // 4. Score & Nap math + month-boundary streak with today-not-logged fallback
  const metrics = computeSleepEntryMetrics(
    {
      sleepAt: '02:15',
      wakeAt: '08:30',
      napEnabled: true,
      napStart: '13:00',
      napEnd: '14:00',
      energy: { morning: 6, afternoon: 4, evening: 7, night: 5 },
    },
    450
  );
  check(
    metrics.mainSleepMinutes === 375 &&
      metrics.napMinutes === 60 &&
      metrics.totalMinutes === 435 &&
      metrics.deficitMinutes === -15 &&
      metrics.avgEnergy === 5.5 &&
      metrics.score === 80,
    `Unexpected sleep metrics calculation: ${JSON.stringify(metrics)}`
  );

  const streakStore: SleepStore = {
    config: DEFAULT_SLEEP_CONFIG,
    entries: {
      '2026-11-30': {
        date: '2026-11-30',
        sleepAt: '23:30',
        wakeAt: '07:00',
        napEnabled: false,
        napStart: '13:00',
        napEnd: '13:45',
        energy: { morning: 7, afternoon: 7, evening: 7, night: 7 },
        updatedAt: '2026-11-30T10:00:00.000Z',
      },
    },
  };
  check(
    computeSleepCurrentStreak(streakStore, '2026-12-01') === 1,
    'Today-not-logged streak across month boundary expected 1'
  );

  return { passed: failures.length === 0, failures };
}
