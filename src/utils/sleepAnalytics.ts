import type { JournalEntry } from '../types/journal';
import {
  DEFAULT_SLEEP_CONFIG,
  DEFAULT_SLEEP_TRIGGERS,
  type SleepConfig,
  type SleepEnergyRatings,
  type SleepEntry,
  type SleepGoalVersion,
  type SleepStore,
} from '../types/sleep';
import {
  formatReadableDate,
  formatShortDate,
  parseDateKey,
  shiftDateKey,
  type HistoryRange,
} from './journalAnalytics';

export type SleepSuggestionSeverity = 'critical' | 'warn' | 'tip' | 'good';

export interface SleepSuggestion {
  id: string;
  severity: SleepSuggestionSeverity;
  tag: string;
  title: string;
  reason: string;
  action: string;
}

export interface SleepScoreBreakdown {
  durationPts: number;
  durationMax: number;
  regularityPts: number;
  regularityMax: number;
  qualityPts: number;
  qualityMax: number;
  wakeTargetPts: number;
  wakeTargetMax: number;
  habitsPts: number;
  habitsMax: number;
  energyPts: number;
  energyMax: number;
  qualityRedistributed: boolean;
  wakeTargetRedistributed: boolean;
  scoreVersion: 2;
}

export interface SleepMetricsContext {
  dateKey?: string;
  storeEntries?: Record<string, SleepEntry>;
  config?: SleepConfig;
  journalEntry?: JournalEntry;
}

export interface SleepEntryMetrics {
  mainSleepMinutes: number;
  timeInBedMinutes: number;
  timeAsleepMinutes: number;
  napMinutes: number;
  totalMinutes: number;
  effectiveRecoveryMinutes: number;
  goalMinutes: number;
  deficitMinutes: number;
  avgEnergy: number;
  score: number;
  scoreBreakdown: SleepScoreBreakdown;
  suggestions: SleepSuggestion[];
}

export interface SevenDaySleepDebtResult {
  debtMinutes: number;
  loggedDays: number;
  isCapped: boolean;
  capMinutes: number;
}

export interface Sleep14DayChartPoint {
  dateKey: string;
  shortLabel: string;
  logged: boolean;
  hoursAsleep: number;
  goalHours: number;
  sleepOffsetHours: number | null;
  wakeOffsetHours: number | null;
  sleepAtLabel: string;
  wakeAtLabel: string;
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
  sevenDayDebt: SevenDaySleepDebtResult;
  socialJetlagMinutes: number | null;
  chart14Days: Sleep14DayChartPoint[];
  loggedEntries: SleepEntry[];
}

export function isValidSleepTimeString(hhmm: string | undefined): boolean {
  return typeof hhmm === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(hhmm.trim());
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
  if (!isValidSleepTimeString(startHHMM) || !isValidSleepTimeString(endHHMM)) return 0;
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

export function formatSleepNightSpan(wakeDateKey: string): string {
  const sleepNightKey = shiftDateKey(wakeDateKey, -1);
  return `Night of ${formatShortDate(sleepNightKey)} → ${formatShortDate(wakeDateKey)}`;
}

export function isSleepEntryLogged(entry: SleepEntry | undefined): boolean {
  return Boolean(
    entry &&
      entry.updatedAt &&
      isValidSleepTimeString(entry.sleepAt) &&
      isValidSleepTimeString(entry.wakeAt)
  );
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

function circularTimeDiffMinutesFromMins(aMins: number, bMins: number): number {
  const diff = Math.abs(aMins - bMins) % 1440;
  return Math.min(diff, 1440 - diff);
}

export function circularTimeDiffMinutes(aHHMM: string, bHHMM: string): number {
  return circularTimeDiffMinutesFromMins(parseTimeToMinutes(aHHMM), parseTimeToMinutes(bHHMM));
}

function circularMeanMinutes(minuteValues: number[]): number | null {
  if (minuteValues.length === 0) return null;
  let sinSum = 0;
  let cosSum = 0;
  for (const mins of minuteValues) {
    const theta = ((mins % 1440) / 1440) * 2 * Math.PI;
    sinSum += Math.sin(theta);
    cosSum += Math.cos(theta);
  }
  const avgSin = sinSum / minuteValues.length;
  const avgCos = cosSum / minuteValues.length;
  if (Math.hypot(avgSin, avgCos) < 1e-6) return null;
  const angle = Math.atan2(avgSin, avgCos);
  const normalizedAngle = angle >= 0 ? angle : angle + 2 * Math.PI;
  return Math.round((normalizedAngle / (2 * Math.PI)) * 1440) % 1440;
}

/**
 * Computes social jetlag (difference in minutes between average weekday sleep midpoint
 * and average weekend sleep midpoint) across a rolling window ending at `anchorDateKey`.
 * Returns `null` when both weekday and weekend logged days are not present.
 */
export function computeSocialJetlagMinutes(
  storeEntries: Record<string, SleepEntry> | undefined,
  anchorDateKey: string,
  windowDays = 14
): number | null {
  if (!storeEntries) return null;
  const startKey = shiftDateKey(anchorDateKey, -(Math.max(1, windowDays) - 1));
  const weekdayMidpoints: number[] = [];
  const weekendMidpoints: number[] = [];

  for (const entry of Object.values(storeEntries)) {
    if (!isSleepEntryLogged(entry)) continue;
    if (entry.date < startKey || entry.date > anchorDateKey) continue;
    const parsed = parseDateKey(entry.date);
    if (!parsed) continue;
    const inBed = computeSegmentMinutes(entry.sleepAt, entry.wakeAt);
    const midpoint = (parseTimeToMinutes(entry.sleepAt) + inBed / 2) % 1440;
    const day = parsed.getDay();
    if (day === 0 || day === 6) {
      weekendMidpoints.push(midpoint);
    } else {
      weekdayMidpoints.push(midpoint);
    }
  }

  const weekdayMean = circularMeanMinutes(weekdayMidpoints);
  const weekendMean = circularMeanMinutes(weekendMidpoints);
  if (weekdayMean === null || weekendMean === null) return null;
  return Math.round(circularTimeDiffMinutesFromMins(weekdayMean, weekendMean));
}

function formatMinsTo12Hour(totalMins: number): string {
  const normalized = ((Math.round(totalMins) % 1440) + 1440) % 1440;
  const h = Math.floor(normalized / 60);
  const m = normalized % 60;
  return formatTime12Hour(`${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`);
}

const SEVERITY_RANK: Record<SleepSuggestionSeverity, number> = {
  critical: 0,
  warn: 1,
  tip: 2,
  good: 3,
};

function buildCustomTriggerSuggestion(customText: string, idealBedLabel: string): SleepSuggestion | null {
  const trimmed = customText.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();

  if (/(stress|exam|assignment|deadline|overthink|worry|anxiet|viva|submission|panic)/.test(lower)) {
    return {
      id: 'custom-stress',
      severity: 'warn',
      tag: 'Mental Load',
      title: 'Wind down before bed when feeling stressed',
      reason: `Note ("${trimmed}") reflects mental load, which can keep you alert and make it harder to fall asleep.`,
      action: 'Spend a few minutes writing tomorrow’s tasks on paper before bed, and try a calm screen-free wind-down.',
    };
  }

  if (/(noise|hostel|roommate|traffic|horn|loud|party|disturb)/.test(lower)) {
    return {
      id: 'custom-noise',
      severity: 'warn',
      tag: 'Environment',
      title: 'Reduce night noise disruptions',
      reason: `Note ("${trimmed}") points to noise, which can wake you up or lighten sleep during the night.`,
      action: 'Use comfortable earplugs or steady background fan noise if brief spikes are waking you.',
    };
  }

  if (/(hot|heat|warm|sweat|humid|summer|fan|ac|temperature)/.test(lower)) {
    return {
      id: 'custom-heat',
      severity: 'warn',
      tag: 'Comfort',
      title: 'Keep your sleeping space cool',
      reason: `Note ("${trimmed}") mentions warmth, and a hot room makes it harder to fall asleep and stay asleep comfortably.`,
      action: 'Improve airflow or take a lukewarm shower before bed to help cool down.',
    };
  }

  if (/(cod|debug|project|reel|instagram|youtube|movie|anime|game|scroll|phone|laptop|series)/.test(lower)) {
    return {
      id: 'custom-arousal',
      severity: 'warn',
      tag: 'Pre-Sleep Loop',
      title: 'Wrap up screens and active tasks earlier',
      reason: `Note ("${trimmed}") combines bright screens with engaging activity, which can delay wind-down and make it harder to fall asleep.`,
      action: `Give yourself a quiet, screen-free buffer before ${idealBedLabel}.`,
    };
  }

  if (/(tea|chai|coffee|caffeine|cola|monster|redbull|red bull|energy drink)/.test(lower)) {
    return {
      id: 'custom-caffeine',
      severity: 'warn',
      tag: 'Caffeine',
      title: 'Watch late-day caffeine',
      reason: `Note ("${trimmed}") may involve caffeine; late caffeine stays in your system into the evening and makes it harder to fall asleep.`,
      action: 'Keep coffee, strong tea, and energy drinks earlier in the afternoon.',
    };
  }

  if (/(travel|bus|train|fest|outing|hangout|late class|college)/.test(lower)) {
    return {
      id: 'custom-schedule',
      severity: 'tip',
      tag: 'Schedule Shift',
      title: 'Ease back into a steady rhythm',
      reason: `You noted "${trimmed}". Irregular schedules temporarily shift your body clock.`,
      action: 'Skip late naps today, keep your wake time consistent, and get morning daylight.',
    };
  }

  return {
    id: 'custom-general',
    severity: 'tip',
    tag: 'Personal Factor',
    title: 'Account for today’s logged sleep factor',
    reason: `You noted "${trimmed}" as a factor affecting today’s sleep or energy.`,
    action: `Keep a calm wind-down before ${idealBedLabel} and avoid late caffeine or late naps.`,
  };
}

/**
 * Computes Score v2 metrics and general, non-medical sleep guidance offline.
 */
function clampOptionalNonNegInt(val: number | undefined, max: number): number | undefined {
  if (val === undefined || val === null || !Number.isFinite(val)) return undefined;
  return Math.max(0, Math.min(max, Math.round(val)));
}

export function computeSleepEntryMetrics(
  entry: Pick<
    SleepEntry,
    | 'sleepAt'
    | 'wakeAt'
    | 'napEnabled'
    | 'napStart'
    | 'napEnd'
    | 'energy'
    | 'sleepLatencyMinutes'
    | 'nightWakeCount'
    | 'nightAwakeMinutes'
    | 'restedRating'
    | 'triggers'
    | 'customTrigger'
  >,
  goalMinutes: number,
  context?: SleepMetricsContext
): SleepEntryMetrics {
  const safeGoal = Math.max(1, Math.round(goalMinutes));
  const avgEnergy = computeAverageEnergy(entry.energy);
  const napMinutes = entry.napEnabled ? computeSegmentMinutes(entry.napStart, entry.napEnd) : 0;

  if (!isValidSleepTimeString(entry.sleepAt) || !isValidSleepTimeString(entry.wakeAt)) {
    return {
      mainSleepMinutes: 0,
      timeInBedMinutes: 0,
      timeAsleepMinutes: 0,
      napMinutes,
      totalMinutes: napMinutes,
      effectiveRecoveryMinutes: napMinutes,
      goalMinutes: safeGoal,
      deficitMinutes: 0,
      avgEnergy,
      score: 0,
      scoreBreakdown: {
        durationPts: 0,
        durationMax: 35,
        regularityPts: 0,
        regularityMax: 25,
        qualityPts: 0,
        qualityMax: 15,
        wakeTargetPts: 0,
        wakeTargetMax: 10,
        habitsPts: 0,
        habitsMax: 10,
        energyPts: 0,
        energyMax: 5,
        qualityRedistributed: false,
        wakeTargetRedistributed: false,
        scoreVersion: 2,
      },
      suggestions: [
        {
          id: 'empty-day-prompt',
          severity: 'tip',
          tag: 'New Day',
          title: 'Set sleep and wake times to log this night',
          reason:
            'New days start blank so untouched defaults are never counted toward your streak, consistency, or averages.',
          action: 'Enter Sleep at and Wake up at, or click "Same as yesterday" / "My usual times".',
        },
      ],
    };
  }

  const timeInBedMinutes = computeSegmentMinutes(entry.sleepAt, entry.wakeAt);
  const latencyMins = clampOptionalNonNegInt(entry.sleepLatencyMinutes, 300);
  const wakeCount = clampOptionalNonNegInt(entry.nightWakeCount, 30);
  const awakeMins = clampOptionalNonNegInt(entry.nightAwakeMinutes, 480);
  const restedRating =
    entry.restedRating !== undefined && Number.isFinite(entry.restedRating)
      ? Math.max(1, Math.min(5, Math.round(entry.restedRating)))
      : undefined;
  const timeAsleepMinutes = Math.max(
    0,
    timeInBedMinutes - (latencyMins ?? 0) - (awakeMins ?? 0)
  );
  const mainSleepMinutes = timeAsleepMinutes;
  const totalMinutes = timeAsleepMinutes + napMinutes;
  const deficitMinutes = totalMinutes - safeGoal;

  const wakeMins = parseTimeToMinutes(entry.wakeAt);
  const napStartMins = parseTimeToMinutes(entry.napStart);
  const napEndMins = parseTimeToMinutes(entry.napEnd);
  const triggers = entry.triggers ?? DEFAULT_SLEEP_TRIGGERS;

  const targetWakeStr = context?.config?.targetWakeTime;
  const hasWakeTarget = isValidSleepTimeString(targetWakeStr);
  const targetWakeMins = hasWakeTarget ? parseTimeToMinutes(targetWakeStr!) : 0;
  const idealSleepMins = hasWakeTarget ? ((targetWakeMins - safeGoal) % 1440 + 1440) % 1440 : 0;
  const idealBedLabel = hasWakeTarget ? formatMinsTo12Hour(idealSleepMins) : 'your target bedtime';

  const isPost3PmNap =
    entry.napEnabled &&
    isValidSleepTimeString(entry.napStart) &&
    isValidSleepTimeString(entry.napEnd) &&
    (napStartMins >= 900 || napEndMins > 930 || napEndMins < napStartMins);
  const isLongNap = entry.napEnabled && napMinutes > 45;
  const napRecoveryCredit =
    entry.napEnabled && !isPost3PmNap && !isLongNap && napMinutes > 0
      ? Math.min(20, Math.round(napMinutes * 0.5))
      : 0;
  const effectiveRecoveryMinutes = mainSleepMinutes + napRecoveryCredit;

  // Score v2 (total normalized to 0..100, redistributing skipped optional weights):
  // 1. Duration (35): full marks 7-9h asleep (420..540m), tapering below 7h and gently above 9.5h
  let durationRatio: number;
  if (timeAsleepMinutes >= 420 && timeAsleepMinutes <= 540) {
    durationRatio = 1;
  } else if (timeAsleepMinutes > 540 && timeAsleepMinutes <= 570) {
    durationRatio = 1 - ((timeAsleepMinutes - 540) / 30) * 0.05;
  } else if (timeAsleepMinutes > 570) {
    durationRatio = Math.max(0.55, 0.95 - ((timeAsleepMinutes - 570) / 180) * 0.4);
  } else {
    durationRatio = Math.pow(Math.max(0, timeAsleepMinutes) / 420, 1.6);
  }

  // 2. Regularity (25): bedtime & wake variability over last 7 logged days + weekday/weekend social jetlag
  let peerEntries: SleepEntry[] = [];
  if (context?.storeEntries) {
    const allPeers = Object.values(context.storeEntries)
      .filter((item) => isSleepEntryLogged(item) && item.date !== context.dateKey)
      .sort((a, b) => b.date.localeCompare(a.date));
    const earlierPeers = context.dateKey
      ? allPeers.filter((item) => item.date < context.dateKey!)
      : allPeers;
    peerEntries = (earlierPeers.length > 0 ? earlierPeers : allPeers).slice(0, 7);
  }

  let avgScheduleShift = 0;
  let regularityRatio: number;
  if (peerEntries.length === 0) {
    regularityRatio = 0.72;
  } else {
    let bedShiftSum = 0;
    let wakeShiftSum = 0;
    for (const peer of peerEntries) {
      bedShiftSum += circularTimeDiffMinutes(entry.sleepAt, peer.sleepAt);
      wakeShiftSum += circularTimeDiffMinutes(entry.wakeAt, peer.wakeAt);
    }
    avgScheduleShift = (bedShiftSum / peerEntries.length + wakeShiftSum / peerEntries.length) / 2;
    const shiftRatio =
      avgScheduleShift <= 15
        ? 1
        : Math.max(0, 1 - (avgScheduleShift - 15) / 105);

    let jetlagPenalty = 0;
    if (context?.storeEntries && context?.dateKey) {
      const syntheticCandidate: SleepEntry = {
        date: context.dateKey,
        sleepAt: entry.sleepAt,
        wakeAt: entry.wakeAt,
        napEnabled: entry.napEnabled,
        napStart: entry.napStart,
        napEnd: entry.napEnd,
        energy: entry.energy,
        updatedAt: 'candidate',
      };
      const jetlag = computeSocialJetlagMinutes(
        { ...context.storeEntries, [context.dateKey]: syntheticCandidate },
        context.dateKey,
        14
      );
      if (jetlag !== null && jetlag > 30) {
        jetlagPenalty = Math.min(0.25, ((jetlag - 30) / 120) * 0.25);
      }
    }
    regularityRatio = Math.max(0, shiftRatio - jetlagPenalty);
  }

  // 3. Sleep quality (15): latency, awake time / wake-ups, rested feeling; redistribute if none entered
  const qualitySubScores: number[] = [];
  if (latencyMins !== undefined) {
    if (latencyMins <= 20) qualitySubScores.push(1);
    else if (latencyMins <= 60) qualitySubScores.push(1 - ((latencyMins - 20) / 40) * 0.6);
    else qualitySubScores.push(Math.max(0.1, 0.4 - ((latencyMins - 60) / 60) * 0.3));
  }
  if (awakeMins !== undefined || wakeCount !== undefined) {
    const awakeParts: number[] = [];
    if (awakeMins !== undefined) {
      if (awakeMins <= 10) awakeParts.push(1);
      else if (awakeMins <= 60) awakeParts.push(1 - ((awakeMins - 10) / 50) * 0.7);
      else awakeParts.push(Math.max(0.1, 0.3 - ((awakeMins - 60) / 60) * 0.2));
    }
    if (wakeCount !== undefined) {
      if (wakeCount <= 1) awakeParts.push(1);
      else if (wakeCount === 2) awakeParts.push(0.7);
      else if (wakeCount === 3) awakeParts.push(0.45);
      else awakeParts.push(0.2);
    }
    qualitySubScores.push(awakeParts.reduce((a, b) => a + b, 0) / awakeParts.length);
  }
  if (restedRating !== undefined) {
    qualitySubScores.push(Math.max(0.1, Math.min(1, 0.1 + ((restedRating - 1) / 4) * 0.9)));
  }
  const hasQualityInputs = qualitySubScores.length > 0;
  const qualityRatio = hasQualityInputs
    ? qualitySubScores.reduce((a, b) => a + b, 0) / qualitySubScores.length
    : 0;

  // 4. Wake target (10): ONLY when user explicitly set targetWakeTime, otherwise redistribute
  const wakeDiffFromTarget = hasWakeTarget
    ? circularTimeDiffMinutesFromMins(wakeMins, targetWakeMins)
    : 0;
  let wakeTargetRatio = 0;
  if (hasWakeTarget) {
    if (wakeDiffFromTarget <= 15) wakeTargetRatio = 1;
    else if (wakeDiffFromTarget <= 30) wakeTargetRatio = 0.85;
    else if (wakeDiffFromTarget <= 60) wakeTargetRatio = 0.6;
    else if (wakeDiffFromTarget <= 90) wakeTargetRatio = 0.35;
    else if (wakeDiffFromTarget <= 150) wakeTargetRatio = 0.15;
  }

  // 5. Habits (10): triggers + late/long nap
  let habitsDeduction = 0;
  if (triggers.lateCaffeine) habitsDeduction += 0.3;
  if (triggers.screensBeforeBed) habitsDeduction += 0.25;
  if (triggers.lateWorkout) habitsDeduction += 0.2;
  if (triggers.heavyLateMeal) habitsDeduction += 0.2;
  if (isPost3PmNap) habitsDeduction += 0.35;
  else if (isLongNap) habitsDeduction += 0.2;
  const habitsRatio = Math.max(0, 1 - habitsDeduction);

  // 6. Energy (5)
  const isVeryShortNight = mainSleepMinutes < 360;
  const hasNightHyperarousal = isVeryShortNight && entry.energy.night >= 7;
  const hasMorningMasking = isVeryShortNight && entry.energy.morning >= 8;
  const energyPenalty = (hasNightHyperarousal ? 0.25 : 0) + (hasMorningMasking ? 0.2 : 0);
  const energyRatio = Math.max(0, Math.min(1, avgEnergy / 10 - energyPenalty));

  // Distribute weights across active components to sum to exactly 100 max pts
  const activeWeightSum =
    35 + 25 + (hasQualityInputs ? 15 : 0) + (hasWakeTarget ? 10 : 0) + 10 + 5;
  const weightScale = 100 / activeWeightSum;

  let durationMax = Math.round(35 * weightScale);
  const regularityMax = Math.round(25 * weightScale);
  const qualityMax = hasQualityInputs ? Math.round(15 * weightScale) : 0;
  const wakeTargetMax = hasWakeTarget ? Math.round(10 * weightScale) : 0;
  const habitsMax = Math.round(10 * weightScale);
  const energyMax = Math.round(5 * weightScale);
  const maxSum = durationMax + regularityMax + qualityMax + wakeTargetMax + habitsMax + energyMax;
  if (maxSum !== 100) {
    durationMax += 100 - maxSum;
  }

  const durationPts = Math.max(0, Math.min(durationMax, Math.round(durationRatio * durationMax)));
  const regularityPts = Math.max(0, Math.min(regularityMax, Math.round(regularityRatio * regularityMax)));
  const qualityPts = hasQualityInputs
    ? Math.max(0, Math.min(qualityMax, Math.round(qualityRatio * qualityMax)))
    : 0;
  const wakeTargetPts = hasWakeTarget
    ? Math.max(0, Math.min(wakeTargetMax, Math.round(wakeTargetRatio * wakeTargetMax)))
    : 0;
  const habitsPts = Math.max(0, Math.min(habitsMax, Math.round(habitsRatio * habitsMax)));
  const energyPts = Math.max(0, Math.min(energyMax, Math.round(energyRatio * energyMax)));

  const scoreBreakdown: SleepScoreBreakdown = {
    durationPts,
    durationMax,
    regularityPts,
    regularityMax,
    qualityPts,
    qualityMax,
    wakeTargetPts,
    wakeTargetMax,
    habitsPts,
    habitsMax,
    energyPts,
    energyMax,
    qualityRedistributed: !hasQualityInputs,
    wakeTargetRedistributed: !hasWakeTarget,
    scoreVersion: 2,
  };

  const score = Math.max(
    0,
    Math.min(100, durationPts + regularityPts + qualityPts + wakeTargetPts + habitsPts + energyPts)
  );

  // Personalized Offline Sleep Guidance
  const suggestions: SleepSuggestion[] = [];

  if (isPost3PmNap) {
    suggestions.push({
      id: 'post-3pm-nap',
      severity: 'critical',
      tag: 'Late Nap',
      title: `Late nap (${formatTime12Hour(entry.napStart)}) can make falling asleep harder`,
      reason:
        'Late afternoon naps reduce built-up sleep drive, making it harder to fall asleep at night.',
      action:
        'Avoid late-afternoon naps when possible, or keep any daytime nap brief and earlier in the afternoon.',
    });
  } else if (isLongNap) {
    suggestions.push({
      id: 'long-nap',
      severity: 'warn',
      tag: 'Long Nap',
      title: `${formatDurationMinutes(napMinutes)} nap may leave you groggy`,
      reason:
        'Long daytime naps can cause sleep inertia on waking and make it harder to fall asleep at bedtime.',
      action: 'Keep daytime naps brief and earlier in the day so night sleep comes more easily.',
    });
  }

  if (mainSleepMinutes < 390) {
    suggestions.push({
      id: 'short-core-sleep',
      severity: 'critical',
      tag: 'Short Sleep',
      title: `Only ${formatDurationMinutes(mainSleepMinutes)} asleep last night`,
      reason:
        'Short sleep impairs attention, reaction speed, and memory, and extra weekend sleep only partly makes up for lost sleep.',
      action: `Aim closer to ${formatDurationMinutes(safeGoal)} tonight by starting wind-down earlier.`,
    });
  } else if (mainSleepMinutes < safeGoal) {
    suggestions.push({
      id: 'mild-core-deficit',
      severity: 'tip',
      tag: 'Under Goal',
      title: `${formatDurationMinutes(safeGoal - mainSleepMinutes)} short of your sleep goal`,
      reason:
        'Repeatedly getting less sleep than your target adds to sleep debt and makes daytime focus harder.',
      action: 'Try winding down a little earlier tonight while keeping your wake time steady.',
    });
  }

  if (hasWakeTarget && wakeDiffFromTarget > 45) {
    suggestions.push({
      id: 'wake-habit-drift',
      severity: 'warn',
      tag: `${formatTime12Hour(targetWakeStr!)} Target`,
      title: `Waking at ${formatTime12Hour(entry.wakeAt)} drifts from your ${formatTime12Hour(targetWakeStr!)} target`,
      reason:
        'Irregular wake times shift your body clock and make it harder to feel sleepy at a steady time.',
      action: `Keep your ${formatTime12Hour(targetWakeStr!)} wake time steady and get morning light soon after waking to help set your body clock.`,
    });
  }

  if (peerEntries.length >= 1 && avgScheduleShift >= 60) {
    suggestions.push({
      id: 'schedule-regularity',
      severity: 'warn',
      tag: 'Irregular Schedule',
      title: `~${Math.round(avgScheduleShift)}m schedule shift vs recent days`,
      reason:
        'Irregular bed and wake times disrupt your body clock and make it harder to fall asleep consistently.',
      action: 'Keep your wake time steady across weekdays and weekends, and get morning light after waking.',
    });
  }

  if (hasNightHyperarousal || hasMorningMasking) {
    suggestions.push({
      id: 'baseline-resetting',
      severity: 'warn',
      tag: 'Alertness vs Short Sleep',
      title: `High energy (${entry.energy.morning}/${entry.energy.night}) despite short sleep`,
      reason:
        'Feeling temporarily wired after short sleep does not remove the effects of sleep loss on attention and memory.',
      action: 'Still protect a full night of sleep tonight rather than staying up late again.',
    });
  }

  if (triggers.lateCaffeine) {
    suggestions.push({
      id: 'trigger-caffeine',
      severity: 'warn',
      tag: 'Late Caffeine',
      title: 'Late caffeine makes it harder to fall asleep',
      reason:
        'Caffeine consumed later in the day stays active in the evening and makes it harder to fall asleep and sleep deeply.',
      action: 'Shift coffee, strong tea, and caffeinated drinks to earlier in the day.',
    });
  }

  if (triggers.screensBeforeBed) {
    suggestions.push({
      id: 'trigger-screens',
      severity: 'warn',
      tag: 'Pre-Bed Screens',
      title: 'Bright screens near bedtime delay wind-down',
      reason:
        'Bright screens and engaging content right before bed can push sleepiness later and delay sleep onset.',
      action: 'Dim lights and put away bright screens before trying to sleep.',
    });
  }

  if (triggers.lateWorkout) {
    suggestions.push({
      id: 'trigger-workout',
      severity: 'tip',
      tag: 'Late Workout',
      title: 'Late vigorous exercise can keep you alert',
      reason:
        'Hard exercise right before bed can keep heart rate and alertness elevated when you are trying to wind down.',
      action: 'Try finishing intense workouts earlier in the day when your schedule allows.',
    });
  }

  if (triggers.heavyLateMeal) {
    suggestions.push({
      id: 'trigger-meal',
      severity: 'tip',
      tag: 'Late Meal',
      title: 'Heavy late meal may make sleep less comfortable',
      reason:
        'Eating a heavy meal shortly before lying down can cause discomfort and restless sleep.',
      action: 'Prefer lighter evening snacks if eating close to bedtime.',
    });
  }

  const customSuggestion = buildCustomTriggerSuggestion(entry.customTrigger ?? '', idealBedLabel);
  if (customSuggestion) {
    suggestions.push(customSuggestion);
  }

  if (context?.journalEntry) {
    const je = context.journalEntry;
    const didHeavyLearning = Boolean(
      je.pillars['p-dsa'] ||
        je.pillars['p-core-cs'] ||
        je.pillars['p-project'] ||
        je.habits['h-dsa'] ||
        je.habits['h-project'] ||
        je.habits['h-study']
    );
    const didDayExercise = Boolean(je.habits['h-exercise'] || je.pillars['p-perf']);

    if (didHeavyLearning && mainSleepMinutes < 420) {
      suggestions.push({
        id: 'journal-memory-link',
        severity: 'tip',
        tag: 'Study & Sleep',
        title: 'Short sleep after heavy study',
        reason:
          'Short sleep impairs attention and memory, making it harder to retain and apply what you studied.',
        action: 'Wrap up studying earlier tonight so you can get a full night of sleep.',
      });
    } else if (didDayExercise && !triggers.lateWorkout) {
      suggestions.push({
        id: 'journal-exercise-good',
        severity: 'good',
        tag: 'Habit Synergy',
        title: 'Daytime exercise supports night sleep',
        reason:
          'Regular daytime physical activity without a very late workout supports more restful sleep.',
        action: 'Keep up daytime movement and dim lights as you wind down tonight.',
      });
    }
  }

  if (hasWakeTarget && wakeDiffFromTarget <= 20) {
    suggestions.push({
      id: 'morning-anchor-win',
      severity: 'good',
      tag: `${formatTime12Hour(targetWakeStr!)} Target`,
      title: `On-target ${formatTime12Hour(entry.wakeAt)} morning wake-up`,
      reason:
        'Waking close to your target time keeps your schedule steady, and morning light helps reinforce your body clock.',
      action: 'Get morning light soon after waking and keep your wake time consistent tomorrow.',
    });
  }

  if (suggestions.length === 0 || (score >= 85 && suggestions.every((s) => s.severity === 'good'))) {
    suggestions.push({
      id: 'optimal-alignment',
      severity: 'good',
      tag: 'Steady Night',
      title: 'Solid sleep duration and schedule alignment',
      reason:
        'Sleep duration, regularity, habits, and daytime energy all look well balanced for this night.',
      action: 'Keep a steady bed and wake window tomorrow as well.',
    });
  }

  suggestions.sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]);

  return {
    mainSleepMinutes,
    timeInBedMinutes,
    timeAsleepMinutes,
    napMinutes,
    totalMinutes,
    effectiveRecoveryMinutes,
    goalMinutes: safeGoal,
    deficitMinutes,
    avgEnergy,
    score,
    scoreBreakdown,
    suggestions: suggestions.slice(0, 5),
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

const SEVEN_DAY_DEBT_CAP_MINUTES = 900; // 15h cap

/**
 * Computes rolling 7-day sleep debt ending at `anchorDateKey`.
 * Extra catch-up sleep only partially repays prior debt (50% credit).
 */
export function compute7DaySleepDebt(
  store: SleepStore,
  anchorDateKey: string
): SevenDaySleepDebtResult {
  let debt = 0;
  let loggedDays = 0;

  for (let i = 6; i >= 0; i--) {
    const key = shiftDateKey(anchorDateKey, -i);
    const entry = store.entries[key];
    if (!isSleepEntryLogged(entry)) continue;
    loggedDays++;

    const goal = getGoalMinutesForDate(store.config, key);
    const inBed = computeSegmentMinutes(entry.sleepAt, entry.wakeAt);
    const latency = clampOptionalNonNegInt(entry.sleepLatencyMinutes, 300) ?? 0;
    const awake = clampOptionalNonNegInt(entry.nightAwakeMinutes, 480) ?? 0;
    const nap = entry.napEnabled ? computeSegmentMinutes(entry.napStart, entry.napEnd) : 0;
    const asleep = Math.max(0, inBed - latency - awake) + nap;
    const delta = goal - asleep;

    if (delta > 0) {
      debt += delta;
    } else if (delta < 0) {
      debt = Math.max(0, debt - Math.round(Math.abs(delta) * 0.5));
    }
  }

  const rounded = Math.max(0, Math.round(debt));
  return {
    debtMinutes: Math.min(SEVEN_DAY_DEBT_CAP_MINUTES, rounded),
    loggedDays,
    isCapped: rounded > SEVEN_DAY_DEBT_CAP_MINUTES,
    capMinutes: SEVEN_DAY_DEBT_CAP_MINUTES,
  };
}

export function buildSleep14DayChart(
  store: SleepStore,
  anchorDateKey: string
): Sleep14DayChartPoint[] {
  const points: Sleep14DayChartPoint[] = [];

  for (let i = 13; i >= 0; i--) {
    const dateKey = shiftDateKey(anchorDateKey, -i);
    const shortLabel = formatShortDate(dateKey);
    const goalMinutes = getGoalMinutesForDate(store.config, dateKey);
    const goalHours = Number((goalMinutes / 60).toFixed(2));
    const entry = store.entries[dateKey];

    if (!isSleepEntryLogged(entry)) {
      points.push({
        dateKey,
        shortLabel,
        logged: false,
        hoursAsleep: 0,
        goalHours,
        sleepOffsetHours: null,
        wakeOffsetHours: null,
        sleepAtLabel: '',
        wakeAtLabel: '',
      });
      continue;
    }

    const inBed = computeSegmentMinutes(entry.sleepAt, entry.wakeAt);
    const latency = clampOptionalNonNegInt(entry.sleepLatencyMinutes, 300) ?? 0;
    const awake = clampOptionalNonNegInt(entry.nightAwakeMinutes, 480) ?? 0;
    const nap = entry.napEnabled ? computeSegmentMinutes(entry.napStart, entry.napEnd) : 0;
    const asleepTotal = Math.max(0, inBed - latency - awake) + nap;
    const hoursAsleep = Number((asleepTotal / 60).toFixed(2));

    const sleepMins = parseTimeToMinutes(entry.sleepAt);
    const sleepOffsetHours = sleepMins >= 1080 ? (sleepMins - 1080) / 60 : (sleepMins + 360) / 60;
    const wakeOffsetHours = Math.min(24, sleepOffsetHours + inBed / 60);

    points.push({
      dateKey,
      shortLabel,
      logged: true,
      hoursAsleep,
      goalHours,
      sleepOffsetHours: Number(sleepOffsetHours.toFixed(2)),
      wakeOffsetHours: Number(wakeOffsetHours.toFixed(2)),
      sleepAtLabel: formatTime12Hour(entry.sleepAt),
      wakeAtLabel: formatTime12Hour(entry.wakeAt),
    });
  }

  return points;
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
    const metrics = computeSleepEntryMetrics(entry, goal, {
      dateKey: entry.date,
      storeEntries: store.entries,
      config: store.config,
    });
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
    sevenDayDebt: compute7DaySleepDebt(store, todayKey),
    socialJetlagMinutes: computeSocialJetlagMinutes(store.entries, todayKey, 14),
    chart14Days: buildSleep14DayChart(store, todayKey),
    loggedEntries: matchingEntries,
  };
}

export function getSleepTriggerLabels(
  entry: Pick<SleepEntry, 'triggers' | 'customTrigger'>
): string[] {
  const labels: string[] = [];
  const t = entry.triggers;
  if (t?.lateCaffeine) labels.push('Caffeine >2 PM');
  if (t?.screensBeforeBed) labels.push('Screens <1h');
  if (t?.lateWorkout) labels.push('Late workout');
  if (t?.heavyLateMeal) labels.push('Heavy/late meal');
  if (entry.customTrigger?.trim()) labels.push(entry.customTrigger.trim());
  return labels;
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
    `- **7-day sleep debt:** ${formatDurationMinutes(report.sevenDayDebt.debtMinutes)}${report.sevenDayDebt.isCapped ? ' (capped at 15h)' : ''} (weekend catch-up only partly helps)`,
    `- **Social jetlag (14d):** ${report.socialJetlagMinutes !== null ? formatDurationMinutes(report.socialJetlagMinutes) : 'Need weekday + weekend logs'}`,
    '',
    '## Daily Sleep & Energy Logs',
  ];

  if (report.loggedEntries.length === 0) {
    lines.push('_No matching sleep logs in this range._');
  } else {
    for (const entry of report.loggedEntries) {
      const goal = getGoalMinutesForDate(store.config, entry.date);
      const m = computeSleepEntryMetrics(entry, goal, {
        dateKey: entry.date,
        storeEntries: store.entries,
        config: store.config,
      });
      const factorLabels = getSleepTriggerLabels(entry);
      lines.push('');
      lines.push(
        `### ${entry.date} — Score ${m.score}/100 (${formatDurationMinutes(m.totalMinutes)} vs ${formatDurationMinutes(m.goalMinutes)} goal, ${formatSignedDurationMinutes(m.deficitMinutes)})`
      );
      lines.push(
        `- **Schedule:** Sleep ${formatTime12Hour(entry.sleepAt)} → Wake ${formatTime12Hour(entry.wakeAt)} (In bed ${formatDurationMinutes(m.timeInBedMinutes)}, Asleep ${formatDurationMinutes(m.timeAsleepMinutes)})${
          entry.napEnabled
            ? ` + Nap ${formatTime12Hour(entry.napStart)}–${formatTime12Hour(entry.napEnd)} (${formatDurationMinutes(m.napMinutes)})`
            : ''
        }`
      );
      if (
        entry.sleepLatencyMinutes !== undefined ||
        entry.nightWakeCount !== undefined ||
        entry.nightAwakeMinutes !== undefined ||
        entry.restedRating !== undefined
      ) {
        const parts: string[] = [];
        if (entry.sleepLatencyMinutes !== undefined) parts.push(`Latency ${entry.sleepLatencyMinutes}m`);
        if (entry.nightWakeCount !== undefined) parts.push(`Wake-ups ${entry.nightWakeCount}`);
        if (entry.nightAwakeMinutes !== undefined) parts.push(`Awake ${entry.nightAwakeMinutes}m`);
        if (entry.restedRating !== undefined) parts.push(`Rested ${entry.restedRating}/5`);
        lines.push(`- **Sleep Quality:** ${parts.join(' · ')}`);
      }
      const bd = m.scoreBreakdown;
      const parts = [
        `Duration ${bd.durationPts}/${bd.durationMax}`,
        `Regularity ${bd.regularityPts}/${bd.regularityMax}`,
        bd.qualityRedistributed
          ? 'Quality redistributed'
          : `Quality ${bd.qualityPts}/${bd.qualityMax}`,
        bd.wakeTargetRedistributed
          ? 'Wake target skipped'
          : `Wake target ${bd.wakeTargetPts}/${bd.wakeTargetMax}`,
        `Habits ${bd.habitsPts}/${bd.habitsMax}`,
        `Energy ${bd.energyPts}/${bd.energyMax}`,
      ];
      lines.push(`- **Breakdown (Score v${bd.scoreVersion}):** ${parts.join(' · ')}`);
      lines.push(
        `- **Energy:** Morning ${entry.energy.morning}/10, Afternoon ${entry.energy.afternoon}/10, Evening ${entry.energy.evening}/10, Night ${entry.energy.night}/10 (Avg ${m.avgEnergy}/10)`
      );
      if (factorLabels.length > 0) {
        lines.push(`- **Factors:** ${factorLabels.join(', ')}`);
      }
      if (m.suggestions[0]) {
        lines.push(`- **Top Guidance:** [${m.suggestions[0].tag}] ${m.suggestions[0].title} — ${m.suggestions[0].action}`);
      }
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

  // 4. Score v2 & redistribution: poor 5h night + late nap should score much lower than 7.5h clean night
  const poorMetrics = computeSleepEntryMetrics(
    {
      sleepAt: '02:30',
      wakeAt: '07:30',
      napEnabled: true,
      napStart: '18:00',
      napEnd: '18:45',
      energy: { morning: 8, afternoon: 7, evening: 6, night: 8 },
    },
    450,
    { dateKey: '2026-12-02', config: DEFAULT_SLEEP_CONFIG }
  );
  check(
    poorMetrics.mainSleepMinutes === 300 &&
      poorMetrics.napMinutes === 45 &&
      poorMetrics.totalMinutes === 345 &&
      poorMetrics.deficitMinutes === -105 &&
      poorMetrics.score < 65 &&
      poorMetrics.scoreBreakdown.qualityRedistributed &&
      poorMetrics.scoreBreakdown.wakeTargetRedistributed &&
      poorMetrics.scoreBreakdown.durationMax +
        poorMetrics.scoreBreakdown.regularityMax +
        poorMetrics.scoreBreakdown.qualityMax +
        poorMetrics.scoreBreakdown.wakeTargetMax +
        poorMetrics.scoreBreakdown.habitsMax +
        poorMetrics.scoreBreakdown.energyMax ===
        100 &&
      poorMetrics.suggestions.some((s) => s.id === 'post-3pm-nap') &&
      poorMetrics.suggestions.some((s) => s.id === 'short-core-sleep') &&
      !poorMetrics.suggestions.some((s) => s.id === 'late-bedtime'),
    `Unexpected poor sleep scoring/suggestions: ${JSON.stringify(poorMetrics)}`
  );

  const idealMetrics = computeSleepEntryMetrics(
    {
      sleepAt: '22:45',
      wakeAt: '06:15',
      napEnabled: false,
      napStart: '13:00',
      napEnd: '13:20',
      energy: { morning: 8, afternoon: 8, evening: 7, night: 6 },
      restedRating: 5,
      sleepLatencyMinutes: 10,
      nightAwakeMinutes: 0,
    },
    450,
    {
      dateKey: '2026-12-02',
      config: { ...DEFAULT_SLEEP_CONFIG, targetWakeTime: '06:15' },
    }
  );
  check(
    idealMetrics.mainSleepMinutes === 440 &&
      !idealMetrics.scoreBreakdown.qualityRedistributed &&
      !idealMetrics.scoreBreakdown.wakeTargetRedistributed &&
      idealMetrics.score >= 88 &&
      idealMetrics.suggestions.some((s) => s.id === 'morning-anchor-win'),
    `Unexpected ideal sleep Score v2: ${JSON.stringify(idealMetrics)}`
  );

  // 5. Custom typeable trigger keyword diagnosis + Sleep triggers
  const customMetrics = computeSleepEntryMetrics(
    {
      sleepAt: '23:15',
      wakeAt: '06:30',
      napEnabled: false,
      napStart: '13:00',
      napEnd: '13:25',
      energy: { morning: 6, afternoon: 6, evening: 6, night: 6 },
      triggers: {
        lateCaffeine: true,
        screensBeforeBed: false,
        lateWorkout: false,
        heavyLateMeal: false,
      },
      customTrigger: 'exam stress',
    },
    450,
    { dateKey: '2026-12-02', config: DEFAULT_SLEEP_CONFIG }
  );
  check(
    customMetrics.suggestions.some((s) => s.id === 'custom-stress') &&
      customMetrics.suggestions.some((s) => s.id === 'trigger-caffeine'),
    `Expected custom-stress & trigger-caffeine suggestions: ${JSON.stringify(customMetrics.suggestions)}`
  );

  // 6. Month-boundary streak with today-not-logged fallback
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
