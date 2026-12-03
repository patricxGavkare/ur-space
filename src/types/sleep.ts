export interface SleepEnergyRatings {
  morning: number;
  afternoon: number;
  evening: number;
  night: number;
}

export interface SleepTriggers {
  lateCaffeine: boolean;
  screensBeforeBed: boolean;
  lateWorkout: boolean;
  heavyLateMeal: boolean;
}

export const DEFAULT_SLEEP_TRIGGERS: SleepTriggers = {
  lateCaffeine: false,
  screensBeforeBed: false,
  lateWorkout: false,
  heavyLateMeal: false,
};

export interface SleepEntry {
  /** Wake-up calendar date key formatted as YYYY-MM-DD (local time) */
  date: string;
  /** 24-hour HH:MM string */
  sleepAt: string;
  /** 24-hour HH:MM string */
  wakeAt: string;
  napEnabled: boolean;
  /** 24-hour HH:MM string */
  napStart: string;
  /** 24-hour HH:MM string */
  napEnd: string;
  energy: SleepEnergyRatings;
  /** Optional minutes to fall asleep (sleep onset latency) */
  sleepLatencyMinutes?: number;
  /** Optional number of night wake-ups */
  nightWakeCount?: number;
  /** Optional total minutes spent awake during night wake-ups */
  nightAwakeMinutes?: number;
  /** Optional subjective rested feeling upon waking (1-5) */
  restedRating?: number;
  /** Daily sleep-disruptor tags for science-based diagnostics */
  triggers?: SleepTriggers;
  /** Optional custom typeable factor/note for that day */
  customTrigger?: string;
  /** Once submitted & locked, this day becomes permanently read-only */
  locked?: boolean;
  /** Score formula version stored when entry was saved (scores are recomputed dynamically) */
  scoreVersion?: number;
  updatedAt: string;
}

export interface SleepGoalVersion {
  /** ISO date key (YYYY-MM-DD) from which this goal takes effect (>= effectiveFrom) */
  effectiveFrom: string;
  goalMinutes: number;
}

export interface SleepConfig {
  defaultSleepAt: string;
  defaultWakeAt: string;
  defaultNapStart: string;
  defaultNapEnd: string;
  goalMinutes: number;
  /** Target wake time (unset until the user explicitly chooses one) */
  targetWakeTime?: string;
  goalVersions?: SleepGoalVersion[];
}

export interface SleepStore {
  config: SleepConfig;
  entries: Record<string, SleepEntry>;
}

export type SleepLoadResponse =
  | (SleepStore & { recoveredFrom?: string; recoveredDate?: string })
  | { error: true; filePath?: string }
  | null;

export const DEFAULT_SLEEP_CONFIG: SleepConfig = {
  defaultSleepAt: '00:30',
  defaultWakeAt: '08:00',
  defaultNapStart: '13:00',
  defaultNapEnd: '13:45',
  goalMinutes: 450, // 7h 30m
};

export function createDefaultSleepStore(): SleepStore {
  return {
    config: { ...DEFAULT_SLEEP_CONFIG },
    entries: {},
  };
}
