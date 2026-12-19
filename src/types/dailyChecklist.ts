export type AutoLinkKind =
  | 'dsaFirstSolves'
  | 'dsaRevisions'
  | 'dsaAudioRecorded'
  | 'dsaAny'
  | 'journalSaved'
  | 'sleepLogged'
  | 'habitsAllDone'
  | 'habitsPercent';

export interface AutoLink {
  kind: AutoLinkKind;
  min?: number;
}

export type TaskTimeOfDay = 'morning' | 'study' | 'evening' | 'anytime';
export type TaskPriority = 'normal' | 'high';

export interface TemplateTask {
  id: string;
  text: string;
  weekdays: number[]; // 0 (Sun) - 6 (Sat), default all 7
  links: AutoLink[];
  priority?: TaskPriority;
  timeOfDay?: TaskTimeOfDay;
}

export type DayTaskDoneBy = 'manual' | 'auto' | null;

export interface DayTask {
  id: string;
  templateId?: string;
  text: string;
  done: boolean;
  doneBy: DayTaskDoneBy;
  oneOff: boolean;
  manualOverride: boolean;
  carried?: boolean;
  priority?: TaskPriority;
  timeOfDay?: TaskTimeOfDay;
}

export interface DayList {
  date: string; // YYYY-MM-DD
  tasks: DayTask[];
  editedPast?: boolean;
  updatedAt?: string;
}

export interface DailyChecklistSettings {
  dayStartHour: number; // 0..6, default 0
  carryOver: boolean; // default false
  streakThresholdPct?: number; // default 80
  hideCompleted?: boolean;
  sortCompletedBottom?: boolean;
  groupByTime?: boolean;
}

export interface DailyChecklistStore {
  template: TemplateTask[];
  settings: DailyChecklistSettings;
  days: Record<string, DayList>;
}

export type DailyChecklistLoadResponse =
  | (DailyChecklistStore & { recoveredFrom?: string; recoveredDate?: string })
  | { error: true; filePath?: string }
  | null;

export const ALL_WEEKDAYS: number[] = [0, 1, 2, 3, 4, 5, 6];

export const DEFAULT_DAILY_CHECKLIST_SETTINGS: DailyChecklistSettings = {
  dayStartHour: 0,
  carryOver: false,
  streakThresholdPct: 80,
};

export function createDailyChecklistId(prefix = 'dc'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function createDefaultDailyChecklistStore(): DailyChecklistStore {
  return {
    template: [],
    settings: { ...DEFAULT_DAILY_CHECKLIST_SETTINGS },
    days: {},
  };
}
