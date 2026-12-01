export interface SleepEnergyRatings {
  morning: number;
  afternoon: number;
  evening: number;
  night: number;
}

export interface SleepEntry {
  /** ISO calendar date key formatted as YYYY-MM-DD (local time) */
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
  /** Once submitted & locked, this day becomes permanently read-only */
  locked?: boolean;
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
  goalVersions?: SleepGoalVersion[];
}

export interface SleepStore {
  config: SleepConfig;
  entries: Record<string, SleepEntry>;
}

export type SleepLoadResponse =
  | (SleepStore & { recoveredFrom?: string })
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
