import {
  createDefaultDailyChecklistStore,
  DEFAULT_DAILY_CHECKLIST_SETTINGS,
  type DailyChecklistStore,
} from '../types/dailyChecklist';
import { computeDailyChecklistHistory } from '../utils/dailyChecklistLogic';
import {
  DEFAULT_DSA_CONFIG,
  DSA_PRESET_TOPICS,
  type DsaAiTool,
  type DsaAppliedPrevious,
  type DsaAttemptType,
  type DsaConfidence,
  type DsaDifficulty,
  type DsaImproveItem,
  type DsaProblemEntry,
  type DsaResult,
  type DsaStore,
} from '../types/dsa';
import {
  computeDsaStreakAndGoal,
  computeDueForRevision,
  getDsaProblemKey,
} from '../utils/dsaAnalytics';
import type { HabitItem } from '../types/canvas';
import {
  DEFAULT_JOURNAL_CONFIG,
  type JournalEntry,
  type JournalStore,
} from '../types/journal';
import {
  DEFAULT_SLEEP_CONFIG,
  DEFAULT_SLEEP_TRIGGERS,
  type SleepConfig,
  type SleepEnergyRatings,
  type SleepEntry,
  type SleepStore,
  type SleepTriggers,
} from '../types/sleep';
import type { ExportedHabitTrackerEntry } from '../services/fullBackup';
import { loadUserName } from '../services/storage';
import {
  getHabitCountOnDate,
  getHabitDayStatus,
  getHabitTargetCount,
  type HabitDayStatus,
} from '../utils/habitAnalytics';
import {
  computeCurrentStreak,
  computeLongestStreak,
  countPillarsDone,
  formatLocalDateKey,
  getEntryOneLineSummary,
  getHabitsForDate,
  getTodayDateKey,
  isEntryLogged,
  parseDateKey,
  shiftDateKey,
} from '../utils/journalAnalytics';
import {
  circularTimeDiffMinutes,
  compute7DaySleepDebt,
  computeSleepCurrentStreak,
  computeSleepEntryMetrics,
  computeSleepLongestStreak,
  computeSocialJetlagMinutes,
  getGoalMinutesForDate,
  isSleepEntryLogged,
  type SleepScoreBreakdown,
} from '../utils/sleepAnalytics';

export interface StatementInclude {
  sleep: boolean;
  journal: boolean;
  habits: boolean;
  dsa?: boolean;
  dailyChecklist?: boolean;
}

export interface BuildStatementParams {
  sleepStore?: SleepStore | null;
  journalStore?: JournalStore | null;
  habitData?: ExportedHabitTrackerEntry[] | null;
  dsaStore?: DsaStore | null;
  dailyChecklistStore?: DailyChecklistStore | null;
  from: string;
  to: string;
  include: StatementInclude;
  includeEmptyDays: boolean;
  shareSafe: boolean;
  holderName?: string;
  generatedAt?: string;
  appVersion?: string;
}

export type StatementDayStatus = 'Logged' | 'Locked' | 'No log';

export interface StatementSleepDay {
  sleepAt: string;
  wakeAt: string;
  napEnabled: boolean;
  napMinutes: number;
  mainSleepMinutes: number;
  timeInBedMinutes: number;
  timeAsleepMinutes: number;
  totalMinutes: number;
  effectiveRecoveryMinutes: number;
  goalMinutes: number;
  deficitMinutes: number;
  runningDebtMinutes: number;
  avgEnergy: number;
  energy: SleepEnergyRatings;
  score: number;
  scoreBreakdown: SleepScoreBreakdown;
  latencyMinutes?: number;
  nightWakeCount?: number;
  nightAwakeMinutes?: number;
  restedRating?: number;
  triggers: SleepTriggers;
  customTrigger: string;
  locked: boolean;
}

export interface StatementJournalDay {
  pillarsDone: number;
  pillarsTotal: number;
  pillarIds: string[];
  pillarNames: string[];
  habitsDone: number;
  habitsTotal: number;
  habits: Record<string, boolean>;
  habitConfigs: Array<{ id: string; name: string }>;
  answersCount: number;
  answers: Record<string, string>;
  answerSummary: string;
  locked: boolean;
}

export interface StatementHabitColumn {
  key: string; // `${nodeId}:${habitId}`
  trackerId: string;
  trackerTitle: string;
  workspaceName: string;
  habitId: string;
  habitName: string;
  targetCount: number;
  unit?: string;
}

export interface StatementHabitsDay {
  dueCount: number;
  doneCount: number;
  partialCount: number;
  frozenCount: number;
  restCount: number;
  missedCount: number;
  statuses: Record<string, HabitDayStatus>;
  counts: Record<string, number>;
  notes: Record<string, string>;
}

export interface StatementDsaEntry {
  id: string;
  date: string;
  lcNumber: number | null;
  title: string;
  url: string;
  difficulty: DsaDifficulty | null;
  topics: string[];
  attemptType: DsaAttemptType;
  result: DsaResult | null;
  minutes: number | null;
  confidence: DsaConfidence | null;
  claimedTime: string;
  claimedSpace: string;
  mistakeTags: string[];
  audioFilePath: string;
  aiTool: DsaAiTool | null;
  aiScore: number | null;
  appliedPrevious: DsaAppliedPrevious | null;
  improveDoneCount: number;
  improveTotalCount: number;
  improveNext: string;
  improveItems: DsaImproveItem[];
  aiReport: string;
  notes: string;
}

export interface StatementDsaDay {
  problemsCount: number;
  revisionsCount: number;
  minutes: number;
  avgConfidence: number | null;
}

export interface StatementDsaTopicSummary {
  topic: string;
  count: number;
  avgConfidence: number | null;
  ratedConfidenceCount: number;
  failSolutionCount: number;
  resultCount: number;
  failSolutionRatePct: number;
  weaknessScore: number;
}

export interface StatementDsaWeeklyRollup {
  key: string;
  label: string;
  from: string;
  to: string;
  problems: number;
  revisions: number;
  minutes: number;
  avgConfidence: number | null;
  weeklyGoal: number;
  metGoal: boolean;
}

export interface StatementDsaDailyPoint {
  date: string;
  problems: number;
  revisions: number;
  minutes: number;
  avgConfidence: number | null;
}

export interface StatementDsaTotals {
  problems: number;
  uniqueProblems: number;
  revisions: number;
  firstAttempts: number;
  loggedDays: number;
  emptyDays: number;
  totalMinutes: number;
  avgMinutes: number | null;
  timedCount: number;
  avgConfidence: number | null;
  ratedConfidenceCount: number;
  difficultySplit: {
    Easy: number;
    Medium: number;
    Hard: number;
    Unspecified: number;
  };
  resultSplit: {
    alone: number;
    hint: number;
    solution: number;
    failed: number;
    unspecified: number;
  };
  avgAiScore: number | null;
  aiScoredCount: number;
  adviceAppliedRatePct: number | null;
  adviceAnsweredCount: number;
  currentStreak: number;
  longestStreak: number;
  weeklyGoal: number;
  weeklyGoalHitRatePct: number | null;
  weeksMetGoal: number;
  weeksEvaluated: number;
  weakTopics: StatementDsaTopicSummary[];
  allTopics: StatementDsaTopicSummary[];
  revisionsDueCount: number;
}

export interface StatementDailyChecklistDayTask {
  text: string;
  done: boolean;
  doneBy: 'manual' | 'auto' | null;
  oneOff: boolean;
  carried: boolean;
}

export interface StatementDailyChecklistDay {
  date: string;
  doneCount: number;
  totalCount: number;
  pct: number;
  autoCount: number;
  carriedCount: number;
  completedTexts: string[];
  missedTexts: string[];
  tasks: StatementDailyChecklistDayTask[];
}

export interface StatementDailyChecklistTaskStat {
  key: string;
  text: string;
  scheduledCount: number;
  doneCount: number;
  missedCount: number;
  completionPct: number;
  missRatePct: number;
}

export interface StatementDailyChecklistTotals {
  loggedDays: number;
  emptyDays: number;
  totalTasks: number;
  completedTasks: number;
  autoCompletedTasks: number;
  avgCompletionPct: number | null;
  currentStreak: number;
  bestStreak: number;
  thresholdPct: number;
  goalMetDays: number;
}

export interface StatementDailyRow {
  date: string;
  dayOfWeek: string;
  status: StatementDayStatus;
  locked: boolean;
  sleepLogged: boolean;
  journalLogged: boolean;
  habitsLogged: boolean;
  dsaLogged: boolean;
  dailyChecklistLogged: boolean;
  runningSleepDebtMinutes: number | null;
  sleep: StatementSleepDay | null;
  journal: StatementJournalDay | null;
  habits: StatementHabitsDay | null;
  dsa: StatementDsaDay | null;
  dailyChecklist: StatementDailyChecklistDay | null;
}

export interface StatementOpeningClosing {
  sleepDebtMinutes: number;
  sevenDaySleepDebtMinutes: number;
  journalStreakDays: number;
}

export interface StatementSleepTotals {
  loggedDays: number;
  emptyDays: number;
  totalAsleepMinutes: number;
  avgAsleepMinutes: number | null;
  avgMainSleepMinutes: number | null;
  avgTimeInBedMinutes: number | null;
  totalNapMinutes: number;
  avgNapMinutes: number | null;
  napDays: number;
  avgGoalMinutes: number | null;
  totalDeficitMinutes: number;
  avgScore: number | null;
  minScore: number | null;
  maxScore: number | null;
  avgEnergy: number | null;
  consistencyPct: number;
  currentStreak: number;
  longestStreak: number;
  socialJetlagMinutes: number | null;
  triggerCounts: {
    lateCaffeine: number;
    screensBeforeBed: number;
    lateWorkout: number;
    heavyLateMeal: number;
  };
}

export interface StatementJournalTotals {
  loggedDays: number;
  emptyDays: number;
  totalPillarsDone: number;
  avgPillarsDone: number | null;
  avgHabitsPct: number | null;
  totalAnswersCount: number;
  currentStreak: number;
  longestStreak: number;
  consistencyPct: number;
  lockedDays: number;
}

export interface StatementHabitsTotals {
  activeTrackersCount: number;
  totalHabitsCount: number;
  trackedDays: number;
  totalDoneMarks: number;
  totalPartialMarks: number;
  totalFrozenMarks: number;
  overallCompletionPct: number | null;
}

export interface StatementRollup {
  key: string;
  label: string;
  from: string;
  to: string;
  calendarDays: number;
  loggedDays: number;
  sleepLoggedDays: number;
  totalSleepMinutes: number;
  avgSleepMinutes: number | null;
  avgSleepScore: number | null;
  avgEnergy: number | null;
  netDeficitMinutes: number;
  closingDebtMinutes: number | null;
  scheduleRegularityMinutes: number | null;
  journalLoggedDays: number;
  avgPillarsDone: number | null;
  avgJournalHabitsPct: number | null;
  habitDoneMarks: number;
  habitCompletionPct: number | null;
}

export interface StatementMetricDelta {
  current: number | null;
  previous: number | null;
  delta: number | null;
}

export interface StatementPeriodComparison {
  previousFrom: string;
  previousTo: string;
  sleep: {
    loggedDays: StatementMetricDelta;
    avgAsleepMinutes: StatementMetricDelta;
    avgScore: StatementMetricDelta;
    avgEnergy: StatementMetricDelta;
    closingDebtMinutes: StatementMetricDelta;
    consistencyPct: StatementMetricDelta;
  };
  journal: {
    loggedDays: StatementMetricDelta;
    avgPillarsDone: StatementMetricDelta;
    avgHabitsPct: StatementMetricDelta;
    consistencyPct: StatementMetricDelta;
  };
  habits: {
    trackedDays: StatementMetricDelta;
    overallCompletionPct: StatementMetricDelta;
  };
  dsa: {
    problems: StatementMetricDelta;
    uniqueProblems: StatementMetricDelta;
    revisions: StatementMetricDelta;
    totalMinutes: StatementMetricDelta;
    avgMinutes: StatementMetricDelta;
    avgConfidence: StatementMetricDelta;
    avgAiScore: StatementMetricDelta;
    adviceAppliedRatePct: StatementMetricDelta;
  };
  dailyChecklist: {
    loggedDays: StatementMetricDelta;
    avgCompletionPct: StatementMetricDelta;
  };
}

export interface StatementBestWeekHighlight {
  key: string;
  label: string;
  from: string;
  to: string;
  avgSleepScore: number | null;
  avgSleepMinutes: number | null;
  avgPillarsDone: number | null;
  habitCompletionPct: number | null;
  metricLabel: string;
}

export interface StatementStreakHighlight {
  days: number;
  from: string;
  to: string;
  domain: 'sleep' | 'journal' | 'overall';
}

export interface StatementWorstSleepHighlight {
  date: string;
  score: number;
  totalMinutes: number;
  goalMinutes: number;
  deficitMinutes: number;
  avgEnergy: number;
}

export interface StatementRegularWeekHighlight {
  key: string;
  label: string;
  from: string;
  to: string;
  avgShiftMinutes: number;
  sleepLoggedDays: number;
}

export interface StatementHighlights {
  bestWeek: StatementBestWeekHighlight | null;
  longestStreak: StatementStreakHighlight | null;
  worstSleepNight: StatementWorstSleepHighlight | null;
  mostRegularWeek: StatementRegularWeekHighlight | null;
}

export interface StatementCorrelationMetric {
  id: 'asleep_vs_next_day_pillars' | 'asleep_vs_avg_energy';
  label: string;
  xLabel: string;
  yLabel: string;
  n: number;
  r: number | null;
  hidden: boolean;
  pairs: Array<{ date: string; x: number; y: number }>;
}

export interface StatementCorrelations {
  hidden: boolean;
  asleepVsNextDayPillars: StatementCorrelationMetric;
  asleepVsAvgEnergy: StatementCorrelationMetric;
}

export interface StatementPeriod {
  from: string;
  to: string;
  totalDays: number;
  loggedDays: number;
  emptyDays: number;
  previousFrom: string;
  previousTo: string;
  label: string;
}

export interface Statement {
  statementId: string;
  generatedAt: string;
  appVersion: string;
  holderName: string;
  shareSafe: boolean;
  includeEmptyDays: boolean;
  include: StatementInclude;
  period: StatementPeriod;
  opening: StatementOpeningClosing;
  closing: StatementOpeningClosing;
  dailyRows: StatementDailyRow[];
  habitColumns: StatementHabitColumn[];
  journalQuestions: Array<{ id: string; title: string }>;
  journalPillars: Array<{ id: string; name: string }>;
  sleepGoalMinutes: number;
  totals: {
    sleep: StatementSleepTotals;
    journal: StatementJournalTotals;
    habits: StatementHabitsTotals;
    dsa: StatementDsaTotals;
    dailyChecklist: StatementDailyChecklistTotals;
  };
  dsa: {
    entries: StatementDsaEntry[];
    weekly: StatementDsaWeeklyRollup[];
    dailySeries: StatementDsaDailyPoint[];
  };
  dailyChecklist: {
    days: StatementDailyChecklistDay[];
    tasks: StatementDailyChecklistTaskStat[];
    thresholdPct: number;
  };
  weekly: StatementRollup[];
  monthly: StatementRollup[];
  comparison: StatementPeriodComparison;
  highlights: StatementHighlights;
  correlations: StatementCorrelations;
}

interface InternalComputedDay {
  date: string;
  dayOfWeek: string;
  status: StatementDayStatus;
  locked: boolean;
  anyLogged: boolean;
  sleepLogged: boolean;
  journalLogged: boolean;
  habitsLogged: boolean;
  dsaLogged: boolean;
  dailyChecklistLogged: boolean;
  runningSleepDebtMinutes: number | null;
  sleep: StatementSleepDay | null;
  journal: StatementJournalDay | null;
  habits: StatementHabitsDay | null;
  dsa: StatementDsaDay | null;
  dailyChecklist: StatementDailyChecklistDay | null;
}

const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export function enumerateDateKeys(from: string, to: string): string[] {
  const start = parseDateKey(from);
  const end = parseDateKey(to);
  if (!start || !end || from > to) return [];

  const keys: string[] = [];
  const cursor = new Date(start.getFullYear(), start.getMonth(), start.getDate());
  const endMs = new Date(end.getFullYear(), end.getMonth(), end.getDate()).getTime();

  while (cursor.getTime() <= endMs) {
    keys.push(formatLocalDateKey(cursor));
    cursor.setDate(cursor.getDate() + 1);
  }
  return keys;
}

export function formatStatementDateRangeLabel(from: string, to: string): string {
  const fmt = (key: string) => {
    const parsed = parseDateKey(key);
    if (!parsed) return key;
    const day = String(parsed.getDate()).padStart(2, '0');
    const month = parsed.toLocaleDateString('en-US', { month: 'short' });
    const year = parsed.getFullYear();
    return `${day} ${month} ${year}`;
  };
  return `${fmt(from)} - ${fmt(to)}`;
}

/**
 * Produces deterministic canonical JSON (object keys sorted alphabetically, undefined omitted)
 * for computing stable SHA-256 statement fingerprints.
 */
export function canonicalJsonStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? 'null' : canonicalJsonStringify(item))).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort((a, b) => a.localeCompare(b));
  const entries = keys.map((k) => `${JSON.stringify(k)}:${canonicalJsonStringify(obj[k])}`);
  return `{${entries.join(',')}}`;
}

export async function computeShortSha256Hex(canonicalPayload: string, length = 10): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('Web Crypto crypto.subtle is unavailable for statementId generation.');
  }
  const encoded = new TextEncoder().encode(canonicalPayload);
  const digest = await subtle.digest('SHA-256', encoded);
  const bytes = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex.slice(0, length);
}

function resolveDefaultHolderName(): string {
  try {
    if (typeof localStorage !== 'undefined') {
      const saved = loadUserName().trim();
      if (saved) return saved;
    }
  } catch {
    // Ignore storage read failures in headless / SSR checks
  }
  return 'UR_SPACE User';
}

function sanitizeSleepEntryForShareSafe(entry: SleepEntry): SleepEntry {
  const cleaned: SleepEntry = {
    date: entry.date,
    sleepAt: entry.sleepAt,
    wakeAt: entry.wakeAt,
    napEnabled: entry.napEnabled,
    napStart: entry.napStart,
    napEnd: entry.napEnd,
    energy: { ...entry.energy },
    sleepLatencyMinutes: entry.sleepLatencyMinutes,
    nightWakeCount: entry.nightWakeCount,
    nightAwakeMinutes: entry.nightAwakeMinutes,
    restedRating: entry.restedRating,
    triggers: entry.triggers ? { ...entry.triggers } : undefined,
    customTrigger: '',
    locked: entry.locked,
    scoreVersion: entry.scoreVersion,
    updatedAt: entry.updatedAt,
  };
  return cleaned;
}

function sanitizeJournalEntryForShareSafe(entry: JournalEntry): JournalEntry {
  return {
    date: entry.date,
    answers: {},
    habits: { ...(entry.habits ?? {}) },
    pillars: { ...(entry.pillars ?? {}) },
    autoPillars: entry.autoPillars ? { ...entry.autoPillars } : undefined,
    dismissedAutoPillars: entry.dismissedAutoPillars ? { ...entry.dismissedAutoPillars } : undefined,
    locked: entry.locked,
    updatedAt: entry.updatedAt,
  };
}

function sanitizeHabitItemForShareSafe(habit: HabitItem): HabitItem {
  const cloned: HabitItem & { note?: unknown; notes?: unknown } = {
    ...habit,
    days: { ...(habit.days ?? {}) },
    counts: habit.counts ? { ...habit.counts } : undefined,
    frozenDays: habit.frozenDays ? { ...habit.frozenDays } : undefined,
  };
  delete cloned.note;
  delete cloned.notes;
  return cloned;
}

function sanitizeDsaEntryForShareSafe(entry: DsaProblemEntry): DsaProblemEntry {
  return {
    ...entry,
    url: '',
    audioFilePath: '',
    aiReport: '',
    improveNext: '',
    improveItems: [],
    notes: '',
  };
}

export function isDsaProblemEntryNonBlank(entry: DsaProblemEntry | null | undefined): boolean {
  if (!entry) return false;
  if (typeof entry.lcNumber === 'number' && Number.isFinite(entry.lcNumber)) return true;
  if (entry.title && entry.title.trim().length > 0) return true;
  if (entry.url && entry.url.trim().length > 0) return true;
  if (entry.difficulty !== undefined) return true;
  if (Array.isArray(entry.topics) && entry.topics.some((t) => t.trim().length > 0)) return true;
  if (entry.result !== undefined) return true;
  if (typeof entry.minutes === 'number' && Number.isFinite(entry.minutes)) return true;
  if (typeof entry.confidence === 'number' && Number.isFinite(entry.confidence)) return true;
  if (entry.claimedTime && entry.claimedTime.trim().length > 0) return true;
  if (entry.claimedSpace && entry.claimedSpace.trim().length > 0) return true;
  if (Array.isArray(entry.mistakeTags) && entry.mistakeTags.some((t) => t.trim().length > 0)) return true;
  if (entry.audioFilePath && entry.audioFilePath.trim().length > 0) return true;
  if (entry.aiTool !== undefined) return true;
  if (entry.aiReport && entry.aiReport.trim().length > 0) return true;
  if (typeof entry.aiScore === 'number' && Number.isFinite(entry.aiScore)) return true;
  if (entry.improveNext && entry.improveNext.trim().length > 0) return true;
  if (Array.isArray(entry.improveItems) && entry.improveItems.length > 0) return true;
  if (entry.appliedPrevious !== undefined) return true;
  if (entry.notes && entry.notes.trim().length > 0) return true;
  return false;
}

function buildFilteredNonBlankDsaStore(store: DsaStore, maxDateKey?: string): DsaStore {
  const filteredEntries: Record<string, DsaProblemEntry[]> = {};
  for (const [dateKey, list] of Object.entries(store.entries)) {
    if (!parseDateKey(dateKey)) continue;
    if (maxDateKey && dateKey > maxDateKey) continue;
    const valid = (list ?? []).filter(
      (e) =>
        isDsaProblemEntryNonBlank(e) &&
        Boolean(parseDateKey(e.date)) &&
        (!maxDateKey || e.date <= maxDateKey)
    );
    if (valid.length > 0) {
      filteredEntries[dateKey] = valid;
    }
  }
  return { config: store.config, entries: filteredEntries };
}

function computeDsaTopicsForEntries(
  entries: StatementDsaEntry[],
  customTopics: string[]
): { allTopics: StatementDsaTopicSummary[]; weakTopics: StatementDsaTopicSummary[] } {
  const accumulators = new Map<
    string,
    {
      topic: string;
      count: number;
      confSum: number;
      ratedConfidenceCount: number;
      failSolutionCount: number;
      resultCount: number;
    }
  >();

  const canonicalByLower = new Map<string, string>();
  for (const preset of DSA_PRESET_TOPICS) {
    canonicalByLower.set(preset.toLowerCase(), preset);
  }
  for (const custom of customTopics) {
    const trimmed = custom.trim();
    if (trimmed && !canonicalByLower.has(trimmed.toLowerCase())) {
      canonicalByLower.set(trimmed.toLowerCase(), trimmed);
    }
  }

  for (const entry of entries) {
    const seenInEntry = new Set<string>();
    for (const rawTopic of entry.topics) {
      const trimmed = rawTopic.trim();
      if (!trimmed) continue;
      const lower = trimmed.toLowerCase();
      if (seenInEntry.has(lower)) continue;
      seenInEntry.add(lower);

      const canonicalName = canonicalByLower.get(lower) ?? trimmed;
      let bucket = accumulators.get(lower);
      if (!bucket) {
        bucket = {
          topic: canonicalName,
          count: 0,
          confSum: 0,
          ratedConfidenceCount: 0,
          failSolutionCount: 0,
          resultCount: 0,
        };
        accumulators.set(lower, bucket);
      }

      bucket.count += 1;
      if (entry.confidence !== null && Number.isFinite(entry.confidence)) {
        bucket.confSum += entry.confidence;
        bucket.ratedConfidenceCount += 1;
      }
      if (entry.result !== null) {
        bucket.resultCount += 1;
        if (entry.result === 'failed' || entry.result === 'solution') {
          bucket.failSolutionCount += 1;
        }
      }
    }
  }

  const allTopics: StatementDsaTopicSummary[] = Array.from(accumulators.values()).map((b) => {
    const avgConfidence =
      b.ratedConfidenceCount > 0 ? Number((b.confSum / b.ratedConfidenceCount).toFixed(2)) : null;
    const failSolutionRatePct =
      b.resultCount > 0 ? Math.round((b.failSolutionCount / b.resultCount) * 100) : 0;
    const confWeakness = avgConfidence !== null ? ((5 - avgConfidence) / 4) * 100 : 50;
    const weaknessScore = Math.max(
      0,
      Math.min(100, Math.round(0.55 * failSolutionRatePct + 0.45 * confWeakness))
    );

    return {
      topic: b.topic,
      count: b.count,
      avgConfidence,
      ratedConfidenceCount: b.ratedConfidenceCount,
      failSolutionCount: b.failSolutionCount,
      resultCount: b.resultCount,
      failSolutionRatePct,
      weaknessScore,
    };
  });

  allTopics.sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    if (b.weaknessScore !== a.weaknessScore) return b.weaknessScore - a.weaknessScore;
    return a.topic.localeCompare(b.topic);
  });

  const weakTopics = allTopics
    .filter((t) => t.count >= 2)
    .sort((a, b) => {
      const aConf = a.avgConfidence ?? 99;
      const bConf = b.avgConfidence ?? 99;
      if (aConf !== bConf) return aConf - bConf;
      if (b.failSolutionRatePct !== a.failSolutionRatePct) {
        return b.failSolutionRatePct - a.failSolutionRatePct;
      }
      return b.count - a.count;
    });

  return { allTopics, weakTopics };
}

function extractHabitDayNote(habit: HabitItem, dateKey: string): string {
  const raw = habit as HabitItem & {
    note?: unknown;
    notes?: Record<string, unknown> | unknown;
  };
  if (raw.notes && typeof raw.notes === 'object' && !Array.isArray(raw.notes)) {
    const val = (raw.notes as Record<string, unknown>)[dateKey];
    if (typeof val === 'string' && val.trim()) return val.trim();
  }
  if (typeof raw.note === 'string' && raw.note.trim()) {
    return raw.note.trim();
  }
  return '';
}

function hasHabitActivityOnDate(habits: HabitItem[], dateKey: string): boolean {
  return habits.some(
    (h) =>
      Boolean(h.days?.[dateKey]) ||
      (typeof h.counts?.[dateKey] === 'number' && (h.counts?.[dateKey] ?? 0) > 0) ||
      Boolean(h.frozenDays?.[dateKey])
  );
}

/**
 * Applies the exact UR_SPACE sleep debt update rule for a single logged night:
 * deficit adds to debt, while surplus repays 50% of excess credit (floored at 0).
 */
function applySleepDebtStep(currentDebtMinutes: number, totalAsleepMinutes: number, goalMinutes: number): number {
  const delta = goalMinutes - totalAsleepMinutes;
  if (delta > 0) {
    return Math.max(0, Math.round(currentDebtMinutes + delta));
  }
  if (delta < 0) {
    return Math.max(0, Math.round(currentDebtMinutes - Math.round(Math.abs(delta) * 0.5)));
  }
  return Math.max(0, Math.round(currentDebtMinutes));
}

function computeHistoricalJournalStreakEndingAt(store: JournalStore, anchorDateKey: string): number {
  const todayKey = getTodayDateKey();
  if (anchorDateKey >= todayKey) {
    return computeCurrentStreak(store, anchorDateKey);
  }
  let streak = 0;
  let cursor = anchorDateKey;
  while (isEntryLogged(store.entries[cursor])) {
    streak += 1;
    cursor = shiftDateKey(cursor, -1);
  }
  return streak;
}

function computeHistoricalSleepStreakEndingAt(store: SleepStore, anchorDateKey: string): number {
  const todayKey = getTodayDateKey();
  if (anchorDateKey >= todayKey) {
    return computeSleepCurrentStreak(store, anchorDateKey);
  }
  let streak = 0;
  let cursor = anchorDateKey;
  while (isSleepEntryLogged(store.entries[cursor])) {
    streak += 1;
    cursor = shiftDateKey(cursor, -1);
  }
  return streak;
}

function computeStrictLongestStreakFromDates(sortedDateKeys: string[]): {
  days: number;
  from: string;
  to: string;
} | null {
  if (sortedDateKeys.length === 0) return null;
  let bestLen = 1;
  let bestFrom = sortedDateKeys[0];
  let bestTo = sortedDateKeys[0];

  let curLen = 1;
  let curFrom = sortedDateKeys[0];

  for (let i = 1; i < sortedDateKeys.length; i++) {
    if (shiftDateKey(sortedDateKeys[i - 1], 1) === sortedDateKeys[i]) {
      curLen += 1;
      if (curLen > bestLen) {
        bestLen = curLen;
        bestFrom = curFrom;
        bestTo = sortedDateKeys[i];
      }
    } else {
      curLen = 1;
      curFrom = sortedDateKeys[i];
    }
  }

  return { days: bestLen, from: bestFrom, to: bestTo };
}

function computeIsoWeekKeyAndBounds(dateKey: string): { key: string; mondayKey: string; sundayKey: string } {
  const parsed = parseDateKey(dateKey) ?? new Date();
  const mondayOffset = (parsed.getDay() + 6) % 7;
  const mondayKey = shiftDateKey(dateKey, -mondayOffset);
  const sundayKey = shiftDateKey(mondayKey, 6);

  // ISO week number calculation
  const d = new Date(Date.UTC(parsed.getFullYear(), parsed.getMonth(), parsed.getDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((d.getTime() - yearStart.getTime()) / 86_400_000) + 1) / 7);
  const key = `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
  return { key, mondayKey, sundayKey };
}

function formatShortMonthLabel(monthKey: string): string {
  const [y, m] = monthKey.split('-').map(Number);
  if (!y || !m) return monthKey;
  return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
}

function averageOrNull(values: number[], decimals = 1): number | null {
  if (values.length === 0) return null;
  const sum = values.reduce((a, b) => a + b, 0);
  const factor = Math.pow(10, decimals);
  return Math.round((sum / values.length) * factor) / factor;
}

function computeScheduleShiftAverageMinutes(days: InternalComputedDay[]): number | null {
  const sleepDays = days.filter((d) => d.sleepLogged && d.sleep !== null);
  if (sleepDays.length < 2) return null;

  let shiftSum = 0;
  let count = 0;
  for (let i = 1; i < sleepDays.length; i++) {
    const prev = sleepDays[i - 1].sleep!;
    const curr = sleepDays[i].sleep!;
    const bedShift = circularTimeDiffMinutes(prev.sleepAt, curr.sleepAt);
    const wakeShift = circularTimeDiffMinutes(prev.wakeAt, curr.wakeAt);
    shiftSum += (bedShift + wakeShift) / 2;
    count += 1;
  }
  if (count === 0) return null;
  return Math.round(shiftSum / count);
}

function buildRollupFromDays(
  key: string,
  label: string,
  from: string,
  to: string,
  days: InternalComputedDay[]
): StatementRollup {
  const sleepDays = days.filter((d) => d.sleepLogged && d.sleep !== null);
  const journalDays = days.filter((d) => d.journalLogged && d.journal !== null);

  const sleepDurations = sleepDays.map((d) => d.sleep!.totalMinutes);
  const sleepScores = sleepDays.map((d) => d.sleep!.score);
  const sleepEnergies = sleepDays.map((d) => d.sleep!.avgEnergy);
  const totalSleepMinutes = sleepDurations.reduce((a, b) => a + b, 0);
  const netDeficitMinutes = sleepDays.reduce((sum, d) => sum + d.sleep!.deficitMinutes, 0);

  let closingDebtMinutes: number | null = null;
  for (let i = days.length - 1; i >= 0; i--) {
    if (days[i].runningSleepDebtMinutes !== null) {
      closingDebtMinutes = days[i].runningSleepDebtMinutes;
      break;
    }
  }

  const pillarValues = journalDays.map((d) => d.journal!.pillarsDone);
  const journalHabitPcts = journalDays
    .filter((d) => d.journal!.habitsTotal > 0)
    .map((d) => (d.journal!.habitsDone / d.journal!.habitsTotal) * 100);

  let habitDue = 0;
  let habitDone = 0;
  for (const d of days) {
    if (d.habits) {
      habitDue += d.habits.dueCount;
      habitDone += d.habits.doneCount;
    }
  }

  return {
    key,
    label,
    from,
    to,
    calendarDays: days.length,
    loggedDays: days.filter((d) => d.anyLogged).length,
    sleepLoggedDays: sleepDays.length,
    totalSleepMinutes,
    avgSleepMinutes:
      sleepDurations.length > 0 ? Math.round(totalSleepMinutes / sleepDurations.length) : null,
    avgSleepScore: averageOrNull(sleepScores, 1),
    avgEnergy: averageOrNull(sleepEnergies, 1),
    netDeficitMinutes,
    closingDebtMinutes,
    scheduleRegularityMinutes: computeScheduleShiftAverageMinutes(days),
    journalLoggedDays: journalDays.length,
    avgPillarsDone: averageOrNull(pillarValues, 1),
    avgJournalHabitsPct:
      journalHabitPcts.length > 0 ? Math.round(averageOrNull(journalHabitPcts, 1)!) : null,
    habitDoneMarks: habitDone,
    habitCompletionPct: habitDue > 0 ? Math.round((habitDone / habitDue) * 100) : null,
  };
}

function computePearsonCorrelation(
  id: StatementCorrelationMetric['id'],
  label: string,
  xLabel: string,
  yLabel: string,
  pairs: Array<{ date: string; x: number; y: number }>
): StatementCorrelationMetric {
  const n = pairs.length;
  const hidden = n < 14;
  if (n < 2) {
    return { id, label, xLabel, yLabel, n, r: null, hidden, pairs };
  }

  const meanX = pairs.reduce((s, p) => s + p.x, 0) / n;
  const meanY = pairs.reduce((s, p) => s + p.y, 0) / n;
  let num = 0;
  let denX = 0;
  let denY = 0;

  for (const p of pairs) {
    const dx = p.x - meanX;
    const dy = p.y - meanY;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }

  const den = Math.sqrt(denX * denY);
  const r = den > 1e-9 ? Math.round((num / den) * 1000) / 1000 : null;

  return { id, label, xLabel, yLabel, n, r, hidden, pairs };
}

function makeDelta(current: number | null, previous: number | null, decimals = 1): StatementMetricDelta {
  if (current === null || previous === null) {
    return { current, previous, delta: null };
  }
  const factor = Math.pow(10, decimals);
  return {
    current,
    previous,
    delta: Math.round((current - previous) * factor) / factor,
  };
}

interface PeriodComputationResult {
  days: InternalComputedDay[];
  opening: StatementOpeningClosing;
  closing: StatementOpeningClosing;
  totals: Statement['totals'];
  dsaEntries: StatementDsaEntry[];
  dsaWeekly: StatementDsaWeeklyRollup[];
  dsaDailySeries: StatementDsaDailyPoint[];
  dailyChecklistDays: StatementDailyChecklistDay[];
  dailyChecklistTasks: StatementDailyChecklistTaskStat[];
  dailyChecklistThresholdPct: number;
}

function computePeriodData(args: {
  sleepStore: SleepStore;
  journalStore: JournalStore;
  habitColumns: StatementHabitColumn[];
  habitTrackers: ExportedHabitTrackerEntry[];
  allFlatHabits: HabitItem[];
  dsaStore: DsaStore;
  dailyChecklistStore: DailyChecklistStore;
  from: string;
  to: string;
  include: StatementInclude;
  shareSafe: boolean;
}): PeriodComputationResult {
  const {
    sleepStore,
    journalStore,
    habitColumns,
    habitTrackers,
    allFlatHabits,
    dsaStore,
    dailyChecklistStore,
    from,
    to,
    include,
    shareSafe,
  } = args;

  const dateKeys = enumerateDateKeys(from, to);

  // Compute opening sleep debt from ALL logged sleep days strictly before `from`
  let runningDebt = 0;
  if (include.sleep) {
    const priorSleepDates = Object.keys(sleepStore.entries)
      .filter((k) => Boolean(parseDateKey(k)) && k < from && isSleepEntryLogged(sleepStore.entries[k]))
      .sort((a, b) => a.localeCompare(b));

    for (const dKey of priorSleepDates) {
      const entry = sleepStore.entries[dKey];
      const goal = getGoalMinutesForDate(sleepStore.config, dKey);
      const metrics = computeSleepEntryMetrics(entry, goal, {
        dateKey: dKey,
        storeEntries: sleepStore.entries,
        config: sleepStore.config,
      });
      runningDebt = applySleepDebtStep(runningDebt, metrics.totalMinutes, goal);
    }
  }

  const dayBeforeStart = shiftDateKey(from, -1);
  const openingSevenDayDebt = include.sleep
    ? compute7DaySleepDebt(sleepStore, dayBeforeStart).debtMinutes
    : 0;
  const openingJournalStreak = include.journal
    ? computeHistoricalJournalStreakEndingAt(journalStore, dayBeforeStart)
    : 0;

  const opening: StatementOpeningClosing = {
    sleepDebtMinutes: runningDebt,
    sevenDaySleepDebtMinutes: openingSevenDayDebt,
    journalStreakDays: openingJournalStreak,
  };

  const pillarNameById = new Map(journalStore.config.pillars.map((p) => [p.id, p.name]));

  const days: InternalComputedDay[] = [];

  for (const dateKey of dateKeys) {
    const parsed = parseDateKey(dateKey);
    const dayOfWeek = parsed ? WEEKDAY_NAMES[parsed.getDay()] : '';

    const rawSleepEntry = include.sleep ? sleepStore.entries[dateKey] : undefined;
    const sleepLogged = include.sleep && isSleepEntryLogged(rawSleepEntry);
    let sleepDay: StatementSleepDay | null = null;

    if (sleepLogged && rawSleepEntry) {
      const goalMinutes = getGoalMinutesForDate(sleepStore.config, dateKey);
      const journalForSleep = journalStore.entries[dateKey];
      const metrics = computeSleepEntryMetrics(rawSleepEntry, goalMinutes, {
        dateKey,
        storeEntries: sleepStore.entries,
        config: sleepStore.config,
        journalEntry: journalForSleep,
      });
      runningDebt = applySleepDebtStep(runningDebt, metrics.totalMinutes, goalMinutes);

      const triggers: SleepTriggers = rawSleepEntry.triggers
        ? { ...rawSleepEntry.triggers }
        : { ...DEFAULT_SLEEP_TRIGGERS };

      sleepDay = {
        sleepAt: rawSleepEntry.sleepAt,
        wakeAt: rawSleepEntry.wakeAt,
        napEnabled: rawSleepEntry.napEnabled,
        napMinutes: metrics.napMinutes,
        mainSleepMinutes: metrics.mainSleepMinutes,
        timeInBedMinutes: metrics.timeInBedMinutes,
        timeAsleepMinutes: metrics.timeAsleepMinutes,
        totalMinutes: metrics.totalMinutes,
        effectiveRecoveryMinutes: metrics.effectiveRecoveryMinutes,
        goalMinutes: metrics.goalMinutes,
        deficitMinutes: metrics.deficitMinutes,
        runningDebtMinutes: runningDebt,
        avgEnergy: metrics.avgEnergy,
        energy: { ...rawSleepEntry.energy },
        score: metrics.score,
        scoreBreakdown: metrics.scoreBreakdown,
        latencyMinutes: rawSleepEntry.sleepLatencyMinutes,
        nightWakeCount: rawSleepEntry.nightWakeCount,
        nightAwakeMinutes: rawSleepEntry.nightAwakeMinutes,
        restedRating: rawSleepEntry.restedRating,
        triggers,
        customTrigger: shareSafe ? '' : (rawSleepEntry.customTrigger ?? '').trim(),
        locked: Boolean(rawSleepEntry.locked),
      };
    }

    const rawJournalEntry = include.journal ? journalStore.entries[dateKey] : undefined;
    const journalLogged = include.journal && isEntryLogged(rawJournalEntry);
    let journalDay: StatementJournalDay | null = null;

    if (journalLogged && rawJournalEntry) {
      const activeHabits = getHabitsForDate(journalStore.config, dateKey);
      const habitsDone = activeHabits.filter((h) => Boolean(rawJournalEntry.habits?.[h.id])).length;
      const pillarsDone = countPillarsDone(rawJournalEntry, journalStore.config);
      const pillarIds = Object.entries(rawJournalEntry.pillars ?? {})
        .filter(([, ticked]) => Boolean(ticked))
        .map(([id]) => id);
      const pillarNames = pillarIds.map((id) => pillarNameById.get(id) ?? id);

      const nonEmptyAnswers = Object.values(rawJournalEntry.answers ?? {}).filter(
        (v) => v.trim().length > 0
      );

      journalDay = {
        pillarsDone,
        pillarsTotal: journalStore.config.pillars.length,
        pillarIds,
        pillarNames,
        habitsDone,
        habitsTotal: activeHabits.length,
        habits: { ...(rawJournalEntry.habits ?? {}) },
        habitConfigs: activeHabits.map((h) => ({ id: h.id, name: h.name })),
        answersCount: nonEmptyAnswers.length,
        answers: shareSafe ? {} : { ...(rawJournalEntry.answers ?? {}) },
        answerSummary: shareSafe ? '' : getEntryOneLineSummary(rawJournalEntry, journalStore.config),
        locked: Boolean(rawJournalEntry.locked),
      };
    }

    const habitsActive = include.habits && hasHabitActivityOnDate(allFlatHabits, dateKey);
    let habitsDay: StatementHabitsDay | null = null;
    if (include.habits && habitColumns.length > 0) {
      let dueCount = 0;
      let doneCount = 0;
      let partialCount = 0;
      let frozenCount = 0;
      let restCount = 0;
      let missedCount = 0;
      const statuses: Record<string, HabitDayStatus> = {};
      const counts: Record<string, number> = {};
      const notes: Record<string, string> = {};

      for (const tracker of habitTrackers) {
        for (const habit of tracker.habits) {
          const colKey = `${tracker.nodeId}:${habit.id}`;
          const st = getHabitDayStatus(habit, dateKey);
          statuses[colKey] = st;
          counts[colKey] = getHabitCountOnDate(habit, dateKey);
          if (st === 'done') {
            dueCount += 1;
            doneCount += 1;
          } else if (st === 'partial') {
            dueCount += 1;
            partialCount += 1;
          } else if (st === 'frozen') {
            frozenCount += 1;
          } else if (st === 'rest') {
            restCount += 1;
          } else {
            dueCount += 1;
            missedCount += 1;
          }
          if (!shareSafe) {
            const note = extractHabitDayNote(habit, dateKey);
            if (note) notes[colKey] = note;
          }
        }
      }

      if (habitsActive) {
        habitsDay = {
          dueCount,
          doneCount,
          partialCount,
          frozenCount,
          restCount,
          missedCount,
          statuses,
          counts,
          notes,
        };
      }
    }

    const dsaRawList = include.dsa ? dsaStore.entries[dateKey] ?? [] : [];
    const dsaValidList = include.dsa
      ? [...dsaRawList]
          .filter((e) => isDsaProblemEntryNonBlank(e))
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      : [];
    const dsaLogged = Boolean(include.dsa) && dsaValidList.length > 0;
    let dsaDay: StatementDsaDay | null = null;
    if (dsaLogged) {
      let dayMinutes = 0;
      let dayRevisions = 0;
      const dayConfidences: number[] = [];
      for (const e of dsaValidList) {
        if (e.attemptType === 'revision') dayRevisions += 1;
        if (typeof e.minutes === 'number' && Number.isFinite(e.minutes) && e.minutes >= 0) {
          dayMinutes += e.minutes;
        }
        if (typeof e.confidence === 'number' && Number.isFinite(e.confidence)) {
          dayConfidences.push(e.confidence);
        }
      }
      dsaDay = {
        problemsCount: dsaValidList.length,
        revisionsCount: dayRevisions,
        minutes: Math.round(dayMinutes),
        avgConfidence: averageOrNull(dayConfidences, 2),
      };
    }

    const rawChecklistDay = include.dailyChecklist ? dailyChecklistStore.days[dateKey] : undefined;
    const dailyChecklistLogged = Boolean(include.dailyChecklist && rawChecklistDay);
    let dailyChecklistDay: StatementDailyChecklistDay | null = null;
    if (dailyChecklistLogged && rawChecklistDay) {
      const rawTasks = Array.isArray(rawChecklistDay.tasks) ? rawChecklistDay.tasks : [];
      let doneCount = 0;
      let autoCount = 0;
      let carriedCount = 0;
      const completedTexts: string[] = [];
      const missedTexts: string[] = [];
      const mappedTasks: StatementDailyChecklistDayTask[] = rawTasks.map((t, taskIdx) => {
        const safeText = shareSafe ? `Task #${taskIdx + 1}` : t.text;
        const done = Boolean(t.done);
        const carried = Boolean(t.carried);
        if (done) {
          doneCount += 1;
          if (t.doneBy === 'auto') autoCount += 1;
          if (!shareSafe) completedTexts.push(t.text);
        } else if (!shareSafe) {
          missedTexts.push(t.text);
        }
        if (carried) carriedCount += 1;
        return {
          text: safeText,
          done,
          doneBy: done ? t.doneBy ?? 'manual' : null,
          oneOff: Boolean(t.oneOff),
          carried,
        };
      });
      const totalCount = mappedTasks.length;
      const pct = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0;
      dailyChecklistDay = {
        date: dateKey,
        doneCount,
        totalCount,
        pct,
        autoCount,
        carriedCount,
        completedTexts,
        missedTexts,
        tasks: mappedTasks,
      };
    }

    const anyLogged = sleepLogged || journalLogged || habitsActive || dsaLogged || dailyChecklistLogged;
    const locked = Boolean(sleepDay?.locked || journalDay?.locked);
    const status: StatementDayStatus = !anyLogged ? 'No log' : locked ? 'Locked' : 'Logged';

    days.push({
      date: dateKey,
      dayOfWeek,
      status,
      locked,
      anyLogged,
      sleepLogged,
      journalLogged,
      habitsLogged: habitsActive,
      dsaLogged,
      dailyChecklistLogged,
      runningSleepDebtMinutes: include.sleep ? runningDebt : null,
      sleep: sleepDay,
      journal: journalDay,
      habits: habitsDay,
      dsa: dsaDay,
      dailyChecklist: dailyChecklistDay,
    });
  }

  const closingSevenDayDebt = include.sleep ? compute7DaySleepDebt(sleepStore, to).debtMinutes : 0;
  const closingJournalStreak = include.journal
    ? computeHistoricalJournalStreakEndingAt(journalStore, to)
    : 0;

  const closing: StatementOpeningClosing = {
    sleepDebtMinutes: runningDebt,
    sevenDaySleepDebtMinutes: closingSevenDayDebt,
    journalStreakDays: closingJournalStreak,
  };

  // Totals
  const totalCalendarDays = days.length;
  const loggedSleepDays = days.filter((d) => d.sleepLogged && d.sleep !== null);
  const sleepCount = loggedSleepDays.length;

  const sleepDurations = loggedSleepDays.map((d) => d.sleep!.totalMinutes);
  const sleepMainDurations = loggedSleepDays.map((d) => d.sleep!.mainSleepMinutes);
  const sleepTimeInBed = loggedSleepDays.map((d) => d.sleep!.timeInBedMinutes);
  const sleepGoals = loggedSleepDays.map((d) => d.sleep!.goalMinutes);
  const sleepScores = loggedSleepDays.map((d) => d.sleep!.score);
  const sleepEnergies = loggedSleepDays.map((d) => d.sleep!.avgEnergy);
  const napDurations = loggedSleepDays.filter((d) => d.sleep!.napEnabled && d.sleep!.napMinutes > 0).map((d) => d.sleep!.napMinutes);

  const totalAsleepMinutes = sleepDurations.reduce((a, b) => a + b, 0);
  const totalNapMinutes = napDurations.reduce((a, b) => a + b, 0);
  const totalDeficitMinutes = loggedSleepDays.reduce((a, d) => a + d.sleep!.deficitMinutes, 0);

  const sleepTotals: StatementSleepTotals = {
    loggedDays: sleepCount,
    emptyDays: include.sleep ? Math.max(0, totalCalendarDays - sleepCount) : 0,
    totalAsleepMinutes,
    avgAsleepMinutes: sleepCount > 0 ? Math.round(totalAsleepMinutes / sleepCount) : null,
    avgMainSleepMinutes: sleepMainDurations.length > 0 ? Math.round(sleepMainDurations.reduce((a, b) => a + b, 0) / sleepMainDurations.length) : null,
    avgTimeInBedMinutes: sleepTimeInBed.length > 0 ? Math.round(sleepTimeInBed.reduce((a, b) => a + b, 0) / sleepTimeInBed.length) : null,
    totalNapMinutes,
    avgNapMinutes: napDurations.length > 0 ? Math.round(totalNapMinutes / napDurations.length) : null,
    napDays: napDurations.length,
    avgGoalMinutes: sleepGoals.length > 0 ? Math.round(sleepGoals.reduce((a, b) => a + b, 0) / sleepGoals.length) : null,
    totalDeficitMinutes,
    avgScore: averageOrNull(sleepScores, 1),
    minScore: sleepScores.length > 0 ? Math.min(...sleepScores) : null,
    maxScore: sleepScores.length > 0 ? Math.max(...sleepScores) : null,
    avgEnergy: averageOrNull(sleepEnergies, 1),
    consistencyPct:
      include.sleep && totalCalendarDays > 0 ? Math.round((sleepCount / totalCalendarDays) * 100) : 0,
    currentStreak: include.sleep ? computeHistoricalSleepStreakEndingAt(sleepStore, to) : 0,
    longestStreak: include.sleep ? computeSleepLongestStreak(sleepStore) : 0,
    socialJetlagMinutes: include.sleep
      ? computeSocialJetlagMinutes(sleepStore.entries, to, Math.max(1, Math.min(30, totalCalendarDays)))
      : null,
    triggerCounts: {
      lateCaffeine: loggedSleepDays.filter((d) => d.sleep!.triggers.lateCaffeine).length,
      screensBeforeBed: loggedSleepDays.filter((d) => d.sleep!.triggers.screensBeforeBed).length,
      lateWorkout: loggedSleepDays.filter((d) => d.sleep!.triggers.lateWorkout).length,
      heavyLateMeal: loggedSleepDays.filter((d) => d.sleep!.triggers.heavyLateMeal).length,
    },
  };

  const loggedJournalDays = days.filter((d) => d.journalLogged && d.journal !== null);
  const journalCount = loggedJournalDays.length;
  const totalPillarsDone = loggedJournalDays.reduce((s, d) => s + d.journal!.pillarsDone, 0);
  const journalHabitPcts = loggedJournalDays
    .filter((d) => d.journal!.habitsTotal > 0)
    .map((d) => (d.journal!.habitsDone / d.journal!.habitsTotal) * 100);

  const journalTotals: StatementJournalTotals = {
    loggedDays: journalCount,
    emptyDays: include.journal ? Math.max(0, totalCalendarDays - journalCount) : 0,
    totalPillarsDone,
    avgPillarsDone: averageOrNull(loggedJournalDays.map((d) => d.journal!.pillarsDone), 1),
    avgHabitsPct:
      journalHabitPcts.length > 0 ? Math.round(averageOrNull(journalHabitPcts, 1)!) : null,
    totalAnswersCount: loggedJournalDays.reduce((s, d) => s + d.journal!.answersCount, 0),
    currentStreak: closingJournalStreak,
    longestStreak: include.journal ? computeLongestStreak(journalStore) : 0,
    consistencyPct:
      include.journal && totalCalendarDays > 0
        ? Math.round((journalCount / totalCalendarDays) * 100)
        : 0,
    lockedDays: loggedJournalDays.filter((d) => d.journal!.locked).length,
  };

  const loggedHabitDays = days.filter((d) => d.habitsLogged && d.habits !== null);
  let totalDoneMarks = 0;
  let totalPartialMarks = 0;
  let totalFrozenMarks = 0;
  let totalDueMarks = 0;
  for (const d of loggedHabitDays) {
    if (!d.habits) continue;
    totalDoneMarks += d.habits.doneCount;
    totalPartialMarks += d.habits.partialCount;
    totalFrozenMarks += d.habits.frozenCount;
    totalDueMarks += d.habits.dueCount;
  }

  const habitsTotals: StatementHabitsTotals = {
    activeTrackersCount: include.habits ? habitTrackers.length : 0,
    totalHabitsCount: include.habits ? habitColumns.length : 0,
    trackedDays: loggedHabitDays.length,
    totalDoneMarks,
    totalPartialMarks,
    totalFrozenMarks,
    overallCompletionPct:
      totalDueMarks > 0 ? Math.round((totalDoneMarks / totalDueMarks) * 100) : null,
  };

  // DSA Period Entries, Rollups & Totals
  const dsaEntries: StatementDsaEntry[] = [];
  const dsaDailySeries: StatementDsaDailyPoint[] = [];
  const dsaWeekBuckets = new Map<
    string,
    {
      labelFrom: string;
      labelTo: string;
      problems: number;
      revisions: number;
      minutes: number;
      confidences: number[];
    }
  >();

  const rawGoal = dsaStore.config.weeklyGoal;
  const dsaWeeklyGoal =
    typeof rawGoal === 'number' && Number.isFinite(rawGoal) && rawGoal >= 1
      ? Math.round(rawGoal)
      : DEFAULT_DSA_CONFIG.weeklyGoal;

  for (const day of days) {
    const { key: weekKey } = computeIsoWeekKeyAndBounds(day.date);
    if (include.dsa) {
      let bucket = dsaWeekBuckets.get(weekKey);
      if (!bucket) {
        bucket = {
          labelFrom: day.date,
          labelTo: day.date,
          problems: 0,
          revisions: 0,
          minutes: 0,
          confidences: [],
        };
        dsaWeekBuckets.set(weekKey, bucket);
      } else {
        bucket.labelTo = day.date;
      }

      const rawList = [...(dsaStore.entries[day.date] ?? [])]
        .filter((e) => isDsaProblemEntryNonBlank(e))
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

      let dayMins = 0;
      let dayRevs = 0;
      const dayConfs: number[] = [];

      for (const e of rawList) {
        const improveItems = (e.improveItems ?? []).map((item) => ({
          id: item.id,
          text: item.text,
          done: Boolean(item.done),
        }));
        const improveDoneCount = improveItems.filter((item) => item.done).length;
        const improveTotalCount = improveItems.length;

        const mapped: StatementDsaEntry = {
          id: e.id,
          date: day.date,
          lcNumber:
            typeof e.lcNumber === 'number' && Number.isFinite(e.lcNumber) ? e.lcNumber : null,
          title: e.title.trim(),
          url: shareSafe ? '' : (e.url ?? '').trim(),
          difficulty: e.difficulty ?? null,
          topics: [...(e.topics ?? [])].map((t) => t.trim()).filter(Boolean),
          attemptType: e.attemptType,
          result: e.result ?? null,
          minutes:
            typeof e.minutes === 'number' && Number.isFinite(e.minutes) && e.minutes >= 0
              ? Math.round(e.minutes)
              : null,
          confidence:
            typeof e.confidence === 'number' && Number.isFinite(e.confidence) ? e.confidence : null,
          claimedTime: (e.claimedTime ?? '').trim(),
          claimedSpace: (e.claimedSpace ?? '').trim(),
          mistakeTags: [...(e.mistakeTags ?? [])].map((t) => t.trim()).filter(Boolean),
          audioFilePath: shareSafe ? '' : (e.audioFilePath ?? '').trim(),
          aiTool: e.aiTool ?? null,
          aiScore:
            typeof e.aiScore === 'number' &&
            Number.isFinite(e.aiScore) &&
            e.aiScore >= 0 &&
            e.aiScore <= 10
              ? Number(e.aiScore.toFixed(1))
              : null,
          appliedPrevious: e.appliedPrevious ?? null,
          improveDoneCount,
          improveTotalCount,
          improveNext: shareSafe ? '' : (e.improveNext ?? '').trim(),
          improveItems: shareSafe ? [] : improveItems,
          aiReport: shareSafe ? '' : (e.aiReport ?? '').trim(),
          notes: shareSafe ? '' : (e.notes ?? '').trim(),
        };
        dsaEntries.push(mapped);

        bucket.problems += 1;
        if (mapped.attemptType === 'revision') {
          dayRevs += 1;
          bucket.revisions += 1;
        }
        if (mapped.minutes !== null) {
          dayMins += mapped.minutes;
          bucket.minutes += mapped.minutes;
        }
        if (mapped.confidence !== null) {
          dayConfs.push(mapped.confidence);
          bucket.confidences.push(mapped.confidence);
        }
      }

      dsaDailySeries.push({
        date: day.date,
        problems: rawList.length,
        revisions: dayRevs,
        minutes: dayMins,
        avgConfidence: averageOrNull(dayConfs, 2),
      });
    }
  }

  const dsaWeekly: StatementDsaWeeklyRollup[] = include.dsa
    ? Array.from(dsaWeekBuckets.entries()).map(([key, bucket]) => ({
        key,
        label: formatStatementDateRangeLabel(bucket.labelFrom, bucket.labelTo),
        from: bucket.labelFrom,
        to: bucket.labelTo,
        problems: bucket.problems,
        revisions: bucket.revisions,
        minutes: bucket.minutes,
        avgConfidence: averageOrNull(bucket.confidences, 2),
        weeklyGoal: dsaWeeklyGoal,
        metGoal: bucket.problems >= dsaWeeklyGoal,
      }))
    : [];

  const uniqueProblemKeys = new Set<string>();
  let dsaRevisions = 0;
  let dsaFirstAttempts = 0;
  let dsaTotalMinutes = 0;
  let dsaTimedCount = 0;
  const dsaConfidences: number[] = [];
  const dsaAiScores: number[] = [];
  let dsaAdviceSum = 0;
  let dsaAdviceAnsweredCount = 0;
  const dsaDifficultySplit = { Easy: 0, Medium: 0, Hard: 0, Unspecified: 0 };
  const dsaResultSplit = { alone: 0, hint: 0, solution: 0, failed: 0, unspecified: 0 };

  for (const entry of dsaEntries) {
    uniqueProblemKeys.add(
      getDsaProblemKey({
        id: entry.id,
        lcNumber: entry.lcNumber ?? undefined,
        title: entry.title,
      })
    );
    if (entry.attemptType === 'revision') dsaRevisions += 1;
    else dsaFirstAttempts += 1;

    if (entry.minutes !== null) {
      dsaTotalMinutes += entry.minutes;
      dsaTimedCount += 1;
    }
    if (entry.confidence !== null) {
      dsaConfidences.push(entry.confidence);
    }
    if (entry.difficulty === 'Easy') dsaDifficultySplit.Easy += 1;
    else if (entry.difficulty === 'Medium') dsaDifficultySplit.Medium += 1;
    else if (entry.difficulty === 'Hard') dsaDifficultySplit.Hard += 1;
    else dsaDifficultySplit.Unspecified += 1;

    if (entry.result === 'alone') dsaResultSplit.alone += 1;
    else if (entry.result === 'hint') dsaResultSplit.hint += 1;
    else if (entry.result === 'solution') dsaResultSplit.solution += 1;
    else if (entry.result === 'failed') dsaResultSplit.failed += 1;
    else dsaResultSplit.unspecified += 1;

    if (entry.aiScore !== null) {
      dsaAiScores.push(entry.aiScore);
    }
    if (entry.appliedPrevious === 'yes') {
      dsaAdviceSum += 1;
      dsaAdviceAnsweredCount += 1;
    } else if (entry.appliedPrevious === 'partly') {
      dsaAdviceSum += 0.5;
      dsaAdviceAnsweredCount += 1;
    } else if (entry.appliedPrevious === 'no') {
      dsaAdviceAnsweredCount += 1;
    }
  }

  const dsaLoggedDays = days.filter((d) => d.dsaLogged).length;
  const filteredNonBlankDsaUpToTo = include.dsa
    ? buildFilteredNonBlankDsaStore(dsaStore, to)
    : { config: dsaStore.config, entries: {} };
  const dsaStreakSummary = include.dsa
    ? computeDsaStreakAndGoal(filteredNonBlankDsaUpToTo, to)
    : null;
  const dsaRevisionsDue = include.dsa
    ? computeDueForRevision(filteredNonBlankDsaUpToTo, to).length
    : 0;
  const { allTopics: dsaAllTopics, weakTopics: dsaWeakTopics } = include.dsa
    ? computeDsaTopicsForEntries(dsaEntries, dsaStore.config.customTopics)
    : { allTopics: [], weakTopics: [] };

  const weeksEvaluated = dsaWeekly.length;
  const weeksMetGoal = dsaWeekly.filter((w) => w.metGoal).length;
  const weeklyGoalHitRatePct =
    include.dsa && weeksEvaluated > 0
      ? Math.round((weeksMetGoal / weeksEvaluated) * 100)
      : null;

  const dsaTotals: StatementDsaTotals = {
    problems: dsaEntries.length,
    uniqueProblems: uniqueProblemKeys.size,
    revisions: dsaRevisions,
    firstAttempts: dsaFirstAttempts,
    loggedDays: dsaLoggedDays,
    emptyDays: include.dsa ? Math.max(0, totalCalendarDays - dsaLoggedDays) : 0,
    totalMinutes: dsaTotalMinutes,
    avgMinutes:
      dsaTimedCount > 0 ? Math.round((dsaTotalMinutes / dsaTimedCount) * 10) / 10 : null,
    timedCount: dsaTimedCount,
    avgConfidence: averageOrNull(dsaConfidences, 2),
    ratedConfidenceCount: dsaConfidences.length,
    difficultySplit: dsaDifficultySplit,
    resultSplit: dsaResultSplit,
    avgAiScore: averageOrNull(dsaAiScores, 1),
    aiScoredCount: dsaAiScores.length,
    adviceAppliedRatePct:
      dsaAdviceAnsweredCount > 0
        ? Math.round((dsaAdviceSum / dsaAdviceAnsweredCount) * 100)
        : null,
    adviceAnsweredCount: dsaAdviceAnsweredCount,
    currentStreak: dsaStreakSummary?.currentStreak ?? 0,
    longestStreak: dsaStreakSummary?.bestStreak ?? 0,
    weeklyGoal: dsaWeeklyGoal,
    weeklyGoalHitRatePct,
    weeksMetGoal,
    weeksEvaluated,
    weakTopics: dsaWeakTopics,
    allTopics: dsaAllTopics,
    revisionsDueCount: dsaRevisionsDue,
  };

  const dailyChecklistThresholdPct = Math.max(
    1,
    Math.min(100, Math.round(dailyChecklistStore.settings.streakThresholdPct ?? 80))
  );
  const dailyChecklistDays: StatementDailyChecklistDay[] = [];
  const dcTaskMap = new Map<
    string,
    { text: string; scheduledCount: number; doneCount: number; missedCount: number }
  >();
  let dcTotalTasks = 0;
  let dcCompletedTasks = 0;
  let dcAutoCompletedTasks = 0;
  let dcPctSum = 0;
  let dcPctDays = 0;
  let dcGoalMetDays = 0;

  if (include.dailyChecklist) {
    for (const day of days) {
      const dc = day.dailyChecklist;
      if (!dc) continue;
      dailyChecklistDays.push(dc);
      dcTotalTasks += dc.totalCount;
      dcCompletedTasks += dc.doneCount;
      dcAutoCompletedTasks += dc.autoCount;
      if (dc.totalCount > 0) {
        dcPctSum += dc.pct;
        dcPctDays += 1;
        if (dc.pct >= dailyChecklistThresholdPct) dcGoalMetDays += 1;
      }
      const rawDay = dailyChecklistStore.days[day.date];
      if (rawDay) {
        rawDay.tasks.forEach((task, idx) => {
          const mapKey = shareSafe
            ? task.templateId
              ? `tpl:${task.templateId}`
              : `task:${idx + 1}`
            : task.templateId
              ? `tpl:${task.templateId}`
              : `txt:${task.text.trim().toLowerCase()}`;
          const label = shareSafe
            ? task.templateId
              ? `Routine task (${task.templateId})`
              : `One-off task #${idx + 1}`
            : task.text;
          const prevStat = dcTaskMap.get(mapKey) ?? {
            text: label,
            scheduledCount: 0,
            doneCount: 0,
            missedCount: 0,
          };
          prevStat.scheduledCount += 1;
          if (task.done) prevStat.doneCount += 1;
          else prevStat.missedCount += 1;
          dcTaskMap.set(mapKey, prevStat);
        });
      }
    }
  }

  const dcHistoryUpToTo = include.dailyChecklist
    ? computeDailyChecklistHistory(
        {
          ...dailyChecklistStore,
          days: Object.fromEntries(
            Object.entries(dailyChecklistStore.days).filter(([k]) => k <= to)
          ),
        },
        to
      )
    : null;

  const dailyChecklistTasks: StatementDailyChecklistTaskStat[] = Array.from(dcTaskMap.entries())
    .map(([key, stat]) => ({
      key,
      text: stat.text,
      scheduledCount: stat.scheduledCount,
      doneCount: stat.doneCount,
      missedCount: stat.missedCount,
      completionPct:
        stat.scheduledCount > 0 ? Math.round((stat.doneCount / stat.scheduledCount) * 100) : 0,
      missRatePct:
        stat.scheduledCount > 0 ? Math.round((stat.missedCount / stat.scheduledCount) * 100) : 0,
    }))
    .sort((a, b) => {
      if (b.missRatePct !== a.missRatePct) return b.missRatePct - a.missRatePct;
      if (b.scheduledCount !== a.scheduledCount) return b.scheduledCount - a.scheduledCount;
      return a.text.localeCompare(b.text);
    });

  const dailyChecklistTotals: StatementDailyChecklistTotals = {
    loggedDays: dailyChecklistDays.length,
    emptyDays: include.dailyChecklist ? Math.max(0, totalCalendarDays - dailyChecklistDays.length) : 0,
    totalTasks: dcTotalTasks,
    completedTasks: dcCompletedTasks,
    autoCompletedTasks: dcAutoCompletedTasks,
    avgCompletionPct: include.dailyChecklist && dcPctDays > 0 ? Math.round(dcPctSum / dcPctDays) : null,
    currentStreak: dcHistoryUpToTo?.currentStreak ?? 0,
    bestStreak: dcHistoryUpToTo?.bestStreak ?? 0,
    thresholdPct: dailyChecklistThresholdPct,
    goalMetDays: dcGoalMetDays,
  };

  return {
    days,
    opening,
    closing,
    totals: {
      sleep: sleepTotals,
      journal: journalTotals,
      habits: habitsTotals,
      dsa: dsaTotals,
      dailyChecklist: dailyChecklistTotals,
    },
    dsaEntries,
    dsaWeekly,
    dsaDailySeries,
    dailyChecklistDays,
    dailyChecklistTasks,
    dailyChecklistThresholdPct,
  };
}

function buildCanonicalIncludedData(args: {
  from: string;
  to: string;
  include: StatementInclude;
  includeEmptyDays: boolean;
  shareSafe: boolean;
  sleepStore: SleepStore;
  journalStore: JournalStore;
  habitTrackers: ExportedHabitTrackerEntry[];
  dsaStore: DsaStore;
  dailyChecklistStore: DailyChecklistStore;
}): Record<string, unknown> {
  const {
    from,
    to,
    include,
    includeEmptyDays,
    shareSafe,
    sleepStore,
    journalStore,
    habitTrackers,
    dsaStore,
    dailyChecklistStore,
  } = args;
  const payload: Record<string, unknown> = {
    from,
    to,
    include,
    includeEmptyDays,
    shareSafe,
  };

  if (include.sleep) {
    const entriesInPeriod: Record<string, SleepEntry> = {};
    for (const key of Object.keys(sleepStore.entries).sort()) {
      const entry = sleepStore.entries[key];
      if (key >= from && key <= to && isSleepEntryLogged(entry)) {
        entriesInPeriod[key] = shareSafe ? sanitizeSleepEntryForShareSafe(entry) : entry;
      }
    }
    payload.sleep = {
      config: sleepStore.config,
      entries: entriesInPeriod,
    };
  }

  if (include.journal) {
    const entriesInPeriod: Record<string, JournalEntry> = {};
    for (const key of Object.keys(journalStore.entries).sort()) {
      const entry = journalStore.entries[key];
      if (key >= from && key <= to && isEntryLogged(entry)) {
        entriesInPeriod[key] = shareSafe ? sanitizeJournalEntryForShareSafe(entry) : entry;
      }
    }
    payload.journal = {
      config: journalStore.config,
      entries: entriesInPeriod,
    };
  }

  if (include.habits) {
    payload.habits = habitTrackers.map((t) => ({
      nodeId: t.nodeId,
      title: t.title,
      habits: t.habits.map((h) => (shareSafe ? sanitizeHabitItemForShareSafe(h) : h)),
    }));
  }

  if (include.dsa) {
    const entriesInPeriod: Record<string, DsaProblemEntry[]> = {};
    for (const key of Object.keys(dsaStore.entries).sort()) {
      if (key >= from && key <= to) {
        const list = (dsaStore.entries[key] ?? []).filter((e) => isDsaProblemEntryNonBlank(e));
        if (list.length > 0) {
          entriesInPeriod[key] = list.map((e) =>
            shareSafe ? sanitizeDsaEntryForShareSafe(e) : e
          );
        }
      }
    }
    payload.dsa = {
      config: dsaStore.config,
      entries: entriesInPeriod,
    };
  }

  if (include.dailyChecklist) {
    const daysInPeriod: Record<string, unknown> = {};
    for (const key of Object.keys(dailyChecklistStore.days).sort()) {
      if (key >= from && key <= to) {
        const day = dailyChecklistStore.days[key];
        daysInPeriod[key] = shareSafe
          ? {
              date: day.date,
              tasks: day.tasks.map((t, idx) => ({
                id: t.id,
                text: `Task #${idx + 1}`,
                done: t.done,
                doneBy: t.doneBy,
                oneOff: t.oneOff,
                manualOverride: t.manualOverride,
              })),
            }
          : day;
      }
    }
    payload.dailyChecklist = {
      settings: dailyChecklistStore.settings,
      days: daysInPeriod,
    };
  }

  return payload;
}

export async function buildStatement(params: BuildStatementParams): Promise<Statement> {
  const from = params.from;
  const to = params.to;
  if (!parseDateKey(from) || !parseDateKey(to) || from > to) {
    throw new Error(`Invalid statement date range: "${from}" to "${to}".`);
  }

  const sleepStore: SleepStore = params.sleepStore
    ? {
        config: { ...DEFAULT_SLEEP_CONFIG, ...params.sleepStore.config },
        entries: params.sleepStore.entries ?? {},
      }
    : { config: { ...DEFAULT_SLEEP_CONFIG }, entries: {} };

  const journalStore: JournalStore = params.journalStore
    ? {
        config: { ...DEFAULT_JOURNAL_CONFIG, ...params.journalStore.config },
        entries: params.journalStore.entries ?? {},
      }
    : { config: { ...DEFAULT_JOURNAL_CONFIG }, entries: {} };

  const dsaStore: DsaStore = params.dsaStore
    ? {
        config: {
          weeklyGoal: params.dsaStore.config?.weeklyGoal ?? DEFAULT_DSA_CONFIG.weeklyGoal,
          customTopics: [...(params.dsaStore.config?.customTopics ?? [])],
          reviewIntervals:
            params.dsaStore.config?.reviewIntervals?.length
              ? [...params.dsaStore.config.reviewIntervals]
              : [...DEFAULT_DSA_CONFIG.reviewIntervals],
        },
        entries: params.dsaStore.entries ?? {},
      }
    : {
        config: {
          weeklyGoal: DEFAULT_DSA_CONFIG.weeklyGoal,
          customTopics: [],
          reviewIntervals: [...DEFAULT_DSA_CONFIG.reviewIntervals],
        },
        entries: {},
      };

  const dailyChecklistStore: DailyChecklistStore = params.dailyChecklistStore
    ? {
        template: params.dailyChecklistStore.template ?? [],
        settings: {
          ...DEFAULT_DAILY_CHECKLIST_SETTINGS,
          ...params.dailyChecklistStore.settings,
        },
        days: params.dailyChecklistStore.days ?? {},
      }
    : createDefaultDailyChecklistStore();

  const normalizedInclude: StatementInclude = {
    sleep: Boolean(params.include.sleep),
    journal: Boolean(params.include.journal),
    habits: Boolean(params.include.habits),
    dsa: Boolean(params.include.dsa),
    dailyChecklist: Boolean(params.include.dailyChecklist),
  };

  const rawHabitTrackers = (params.habitData ?? []).map((t) => ({
    ...t,
    habits: (t.habits ?? []).map((h) => (params.shareSafe ? sanitizeHabitItemForShareSafe(h) : h)),
  }));

  const habitColumns: StatementHabitColumn[] = [];
  const allFlatHabits: HabitItem[] = [];
  if (params.include.habits) {
    for (const tracker of rawHabitTrackers) {
      for (const habit of tracker.habits) {
        allFlatHabits.push(habit);
        habitColumns.push({
          key: `${tracker.nodeId}:${habit.id}`,
          trackerId: tracker.nodeId,
          trackerTitle: tracker.title,
          workspaceName: tracker.workspaceName,
          habitId: habit.id,
          habitName: habit.name,
          targetCount: getHabitTargetCount(habit),
          unit: habit.unit,
        });
      }
    }
  }

  const currentPeriod = computePeriodData({
    sleepStore,
    journalStore,
    habitColumns,
    habitTrackers: rawHabitTrackers,
    allFlatHabits,
    dsaStore,
    dailyChecklistStore,
    from,
    to,
    include: normalizedInclude,
    shareSafe: params.shareSafe,
  });

  const totalDays = currentPeriod.days.length;
  const loggedDaysCount = currentPeriod.days.filter((d) => d.anyLogged).length;
  const emptyDaysCount = Math.max(0, totalDays - loggedDaysCount);

  const previousTo = shiftDateKey(from, -1);
  const previousFrom = shiftDateKey(from, -totalDays);

  const previousPeriod = computePeriodData({
    sleepStore,
    journalStore,
    habitColumns,
    habitTrackers: rawHabitTrackers,
    allFlatHabits,
    dsaStore,
    dailyChecklistStore,
    from: previousFrom,
    to: previousTo,
    include: normalizedInclude,
    shareSafe: params.shareSafe,
  });

  // Weekly rollups (Mon-Sun ISO weeks intersected with [from..to])
  const weekBuckets = new Map<string, { labelFrom: string; labelTo: string; days: InternalComputedDay[] }>();
  for (const day of currentPeriod.days) {
    const { key } = computeIsoWeekKeyAndBounds(day.date);
    const existing = weekBuckets.get(key);
    if (!existing) {
      weekBuckets.set(key, { labelFrom: day.date, labelTo: day.date, days: [day] });
    } else {
      existing.labelTo = day.date;
      existing.days.push(day);
    }
  }

  const weekly: StatementRollup[] = Array.from(weekBuckets.entries()).map(([key, bucket]) =>
    buildRollupFromDays(
      key,
      formatStatementDateRangeLabel(bucket.labelFrom, bucket.labelTo),
      bucket.labelFrom,
      bucket.labelTo,
      bucket.days
    )
  );

  // Monthly rollups
  const monthBuckets = new Map<string, { labelFrom: string; labelTo: string; days: InternalComputedDay[] }>();
  for (const day of currentPeriod.days) {
    const monthKey = day.date.slice(0, 7);
    const existing = monthBuckets.get(monthKey);
    if (!existing) {
      monthBuckets.set(monthKey, { labelFrom: day.date, labelTo: day.date, days: [day] });
    } else {
      existing.labelTo = day.date;
      existing.days.push(day);
    }
  }

  const monthly: StatementRollup[] = Array.from(monthBuckets.entries()).map(([monthKey, bucket]) =>
    buildRollupFromDays(
      monthKey,
      formatShortMonthLabel(monthKey),
      bucket.labelFrom,
      bucket.labelTo,
      bucket.days
    )
  );

  // Comparison deltas
  const curT = currentPeriod.totals;
  const prevT = previousPeriod.totals;
  const comparison: StatementPeriodComparison = {
    previousFrom,
    previousTo,
    sleep: {
      loggedDays: makeDelta(
        params.include.sleep ? curT.sleep.loggedDays : null,
        params.include.sleep ? prevT.sleep.loggedDays : null,
        0
      ),
      avgAsleepMinutes: makeDelta(curT.sleep.avgAsleepMinutes, prevT.sleep.avgAsleepMinutes, 0),
      avgScore: makeDelta(curT.sleep.avgScore, prevT.sleep.avgScore, 1),
      avgEnergy: makeDelta(curT.sleep.avgEnergy, prevT.sleep.avgEnergy, 1),
      closingDebtMinutes: makeDelta(
        params.include.sleep ? currentPeriod.closing.sleepDebtMinutes : null,
        params.include.sleep ? previousPeriod.closing.sleepDebtMinutes : null,
        0
      ),
      consistencyPct: makeDelta(
        params.include.sleep ? curT.sleep.consistencyPct : null,
        params.include.sleep ? prevT.sleep.consistencyPct : null,
        0
      ),
    },
    journal: {
      loggedDays: makeDelta(
        params.include.journal ? curT.journal.loggedDays : null,
        params.include.journal ? prevT.journal.loggedDays : null,
        0
      ),
      avgPillarsDone: makeDelta(curT.journal.avgPillarsDone, prevT.journal.avgPillarsDone, 1),
      avgHabitsPct: makeDelta(curT.journal.avgHabitsPct, prevT.journal.avgHabitsPct, 0),
      consistencyPct: makeDelta(
        params.include.journal ? curT.journal.consistencyPct : null,
        params.include.journal ? prevT.journal.consistencyPct : null,
        0
      ),
    },
    habits: {
      trackedDays: makeDelta(
        normalizedInclude.habits ? curT.habits.trackedDays : null,
        normalizedInclude.habits ? prevT.habits.trackedDays : null,
        0
      ),
      overallCompletionPct: makeDelta(
        curT.habits.overallCompletionPct,
        prevT.habits.overallCompletionPct,
        0
      ),
    },
    dsa: {
      problems: makeDelta(
        normalizedInclude.dsa ? curT.dsa.problems : null,
        normalizedInclude.dsa ? prevT.dsa.problems : null,
        0
      ),
      uniqueProblems: makeDelta(
        normalizedInclude.dsa ? curT.dsa.uniqueProblems : null,
        normalizedInclude.dsa ? prevT.dsa.uniqueProblems : null,
        0
      ),
      revisions: makeDelta(
        normalizedInclude.dsa ? curT.dsa.revisions : null,
        normalizedInclude.dsa ? prevT.dsa.revisions : null,
        0
      ),
      totalMinutes: makeDelta(
        normalizedInclude.dsa ? curT.dsa.totalMinutes : null,
        normalizedInclude.dsa ? prevT.dsa.totalMinutes : null,
        0
      ),
      avgMinutes: makeDelta(curT.dsa.avgMinutes, prevT.dsa.avgMinutes, 1),
      avgConfidence: makeDelta(curT.dsa.avgConfidence, prevT.dsa.avgConfidence, 2),
      avgAiScore: makeDelta(curT.dsa.avgAiScore, prevT.dsa.avgAiScore, 1),
      adviceAppliedRatePct: makeDelta(
        curT.dsa.adviceAppliedRatePct,
        prevT.dsa.adviceAppliedRatePct,
        0
      ),
    },
    dailyChecklist: {
      loggedDays: makeDelta(
        normalizedInclude.dailyChecklist ? curT.dailyChecklist.loggedDays : null,
        normalizedInclude.dailyChecklist ? prevT.dailyChecklist.loggedDays : null,
        0
      ),
      avgCompletionPct: makeDelta(
        curT.dailyChecklist.avgCompletionPct,
        prevT.dailyChecklist.avgCompletionPct,
        0
      ),
    },
  };

  // Highlights
  const activeWeeks = weekly.filter((w) => w.loggedDays > 0);
  let bestWeek: StatementBestWeekHighlight | null = null;
  if (activeWeeks.length > 0) {
    const ranked = [...activeWeeks].sort((a, b) => {
      const aScore = a.avgSleepScore ?? -1;
      const bScore = b.avgSleepScore ?? -1;
      if (bScore !== aScore) return bScore - aScore;
      const aPillars = a.avgPillarsDone ?? -1;
      const bPillars = b.avgPillarsDone ?? -1;
      if (bPillars !== aPillars) return bPillars - aPillars;
      const aHab = a.habitCompletionPct ?? -1;
      const bHab = b.habitCompletionPct ?? -1;
      return bHab - aHab;
    })[0];

    const parts: string[] = [];
    if (ranked.avgSleepScore !== null) parts.push(`Sleep Score ${ranked.avgSleepScore}`);
    if (ranked.avgPillarsDone !== null) parts.push(`${ranked.avgPillarsDone} pillars/day`);
    if (ranked.habitCompletionPct !== null) parts.push(`${ranked.habitCompletionPct}% habits`);

    bestWeek = {
      key: ranked.key,
      label: ranked.label,
      from: ranked.from,
      to: ranked.to,
      avgSleepScore: ranked.avgSleepScore,
      avgSleepMinutes: ranked.avgSleepMinutes,
      avgPillarsDone: ranked.avgPillarsDone,
      habitCompletionPct: ranked.habitCompletionPct,
      metricLabel: parts.join(' · ') || `${ranked.loggedDays} logged days`,
    };
  }

  const periodLoggedDates = currentPeriod.days.filter((d) => d.anyLogged).map((d) => d.date);
  const periodSleepDates = currentPeriod.days.filter((d) => d.sleepLogged).map((d) => d.date);
  const periodJournalDates = currentPeriod.days.filter((d) => d.journalLogged).map((d) => d.date);

  const sleepStreakInPeriod = computeStrictLongestStreakFromDates(periodSleepDates);
  const journalStreakInPeriod = computeStrictLongestStreakFromDates(periodJournalDates);
  const overallStreakInPeriod = computeStrictLongestStreakFromDates(periodLoggedDates);

  let longestStreak: StatementStreakHighlight | null = null;
  const streakCandidates: StatementStreakHighlight[] = [];
  if (journalStreakInPeriod) streakCandidates.push({ ...journalStreakInPeriod, domain: 'journal' });
  if (sleepStreakInPeriod) streakCandidates.push({ ...sleepStreakInPeriod, domain: 'sleep' });
  if (overallStreakInPeriod) streakCandidates.push({ ...overallStreakInPeriod, domain: 'overall' });
  if (streakCandidates.length > 0) {
    longestStreak = streakCandidates.sort((a, b) => b.days - a.days)[0];
  }

  const sleepLoggedRows = currentPeriod.days.filter((d) => d.sleepLogged && d.sleep !== null);
  let worstSleepNight: StatementWorstSleepHighlight | null = null;
  if (sleepLoggedRows.length > 0) {
    const worst = [...sleepLoggedRows].sort((a, b) => {
      const scoreDiff = a.sleep!.score - b.sleep!.score;
      if (scoreDiff !== 0) return scoreDiff;
      return a.sleep!.totalMinutes - b.sleep!.totalMinutes;
    })[0];
    worstSleepNight = {
      date: worst.date,
      score: worst.sleep!.score,
      totalMinutes: worst.sleep!.totalMinutes,
      goalMinutes: worst.sleep!.goalMinutes,
      deficitMinutes: worst.sleep!.deficitMinutes,
      avgEnergy: worst.sleep!.avgEnergy,
    };
  }

  const regularWeeks = weekly.filter(
    (w) => w.scheduleRegularityMinutes !== null && w.sleepLoggedDays >= 2
  );
  let mostRegularWeek: StatementRegularWeekHighlight | null = null;
  if (regularWeeks.length > 0) {
    const bestReg = [...regularWeeks].sort(
      (a, b) => a.scheduleRegularityMinutes! - b.scheduleRegularityMinutes!
    )[0];
    mostRegularWeek = {
      key: bestReg.key,
      label: bestReg.label,
      from: bestReg.from,
      to: bestReg.to,
      avgShiftMinutes: bestReg.scheduleRegularityMinutes!,
      sleepLoggedDays: bestReg.sleepLoggedDays,
    };
  }

  // Correlations
  // Note: SleepEntry.date is the wake-up date (Night of d-1 -> Morning d), so journalStore.entries[d]
  // is the daytime pillars completed after waking up from that night's sleep.
  const asleepVsPillarPairs: Array<{ date: string; x: number; y: number }> = [];
  const asleepVsEnergyPairs: Array<{ date: string; x: number; y: number }> = [];

  for (const day of currentPeriod.days) {
    if (!day.sleepLogged || !day.sleep) continue;
    const asleepHours = Number((day.sleep.totalMinutes / 60).toFixed(2));
    asleepVsEnergyPairs.push({
      date: day.date,
      x: asleepHours,
      y: day.sleep.avgEnergy,
    });

    if (params.include.journal && day.journalLogged && day.journal) {
      asleepVsPillarPairs.push({
        date: day.date,
        x: asleepHours,
        y: day.journal.pillarsDone,
      });
    }
  }

  const asleepVsNextDayPillars = computePearsonCorrelation(
    'asleep_vs_next_day_pillars',
    'Sleep duration vs waking-day pillars done',
    'Asleep Hours',
    'Pillars Done',
    asleepVsPillarPairs
  );
  const asleepVsAvgEnergy = computePearsonCorrelation(
    'asleep_vs_avg_energy',
    'Sleep duration vs average daily energy',
    'Asleep Hours',
    'Avg Energy (0-10)',
    asleepVsEnergyPairs
  );

  const canonicalIncluded = buildCanonicalIncludedData({
    from,
    to,
    include: normalizedInclude,
    includeEmptyDays: params.includeEmptyDays,
    shareSafe: params.shareSafe,
    sleepStore,
    journalStore,
    habitTrackers: rawHabitTrackers,
    dsaStore,
    dailyChecklistStore,
  });
  const statementId = await computeShortSha256Hex(canonicalJsonStringify(canonicalIncluded), 10);

  const visibleDays = params.includeEmptyDays
    ? currentPeriod.days
    : currentPeriod.days.filter((d) => d.anyLogged);

  const dailyRows: StatementDailyRow[] = visibleDays.map((d) => ({
    date: d.date,
    dayOfWeek: d.dayOfWeek,
    status: d.status,
    locked: d.locked,
    sleepLogged: d.sleepLogged,
    journalLogged: d.journalLogged,
    habitsLogged: d.habitsLogged,
    dsaLogged: d.dsaLogged,
    dailyChecklistLogged: d.dailyChecklistLogged,
    runningSleepDebtMinutes: d.runningSleepDebtMinutes,
    sleep: d.sleep,
    journal: d.journal,
    habits: d.habits,
    dsa: d.dsa,
    dailyChecklist: d.dailyChecklist,
  }));

  const defaultGoalForPeriod = getGoalMinutesForDate(sleepStore.config as SleepConfig, to);

  return {
    statementId,
    generatedAt: params.generatedAt ?? new Date().toISOString(),
    appVersion: params.appVersion ?? '1.0.0',
    holderName: params.holderName?.trim() || resolveDefaultHolderName(),
    shareSafe: params.shareSafe,
    includeEmptyDays: params.includeEmptyDays,
    include: normalizedInclude,
    period: {
      from,
      to,
      totalDays,
      loggedDays: loggedDaysCount,
      emptyDays: emptyDaysCount,
      previousFrom,
      previousTo,
      label: formatStatementDateRangeLabel(from, to),
    },
    opening: currentPeriod.opening,
    closing: currentPeriod.closing,
    dailyRows,
    habitColumns,
    journalQuestions: journalStore.config.questions.map((q) => ({ id: q.id, title: q.title })),
    journalPillars: journalStore.config.pillars.map((p) => ({ id: p.id, name: p.name })),
    sleepGoalMinutes: defaultGoalForPeriod,
    totals: currentPeriod.totals,
    dsa: {
      entries: currentPeriod.dsaEntries,
      weekly: currentPeriod.dsaWeekly,
      dailySeries: currentPeriod.dsaDailySeries,
    },
    dailyChecklist: {
      days: currentPeriod.dailyChecklistDays,
      tasks: currentPeriod.dailyChecklistTasks,
      thresholdPct: currentPeriod.dailyChecklistThresholdPct,
    },
    weekly,
    monthly,
    comparison,
    highlights: {
      bestWeek,
      longestStreak,
      worstSleepNight,
      mostRegularWeek,
    },
    correlations: {
      hidden: asleepVsNextDayPillars.hidden && asleepVsAvgEnergy.hidden,
      asleepVsNextDayPillars,
      asleepVsAvgEnergy,
    },
  };
}
