export interface JournalEntry {
  /** ISO calendar date key formatted as YYYY-MM-DD (local time) */
  date: string;
  answers: Record<string, string>;
  habits: Record<string, boolean>;
  pillars: Record<string, boolean>;
  /** Pillar IDs currently marked as auto-detected from journal text */
  autoPillars?: Record<string, boolean>;
  /** Pillar IDs manually unticked by the user so auto-detect will not re-tick them for this day */
  dismissedAutoPillars?: Record<string, boolean>;
  /** Once submitted & locked, this day becomes permanently read-only */
  locked?: boolean;
  updatedAt: string;
}

export interface JournalQuestionConfig {
  id: string;
  title: string;
  maxChars: number;
}

export interface JournalHabitConfig {
  id: string;
  name: string;
}

export interface JournalHabitVersion {
  /** ISO date key (YYYY-MM-DD) from which this habit list takes effect (>= effectiveFrom) */
  effectiveFrom: string;
  habits: JournalHabitConfig[];
}

export interface JournalPillarConfig {
  id: string;
  name: string;
  keywords: string[];
}

export interface JournalConfig {
  questions: JournalQuestionConfig[];
  habits: JournalHabitConfig[];
  habitVersions?: JournalHabitVersion[];
  pillars: JournalPillarConfig[];
}

export interface JournalStore {
  config: JournalConfig;
  entries: Record<string, JournalEntry>;
}

export type JournalLoadResponse =
  | (JournalStore & { recoveredFrom?: string; recoveredDate?: string })
  | { error: true; filePath?: string }
  | null;

export const DEFAULT_JOURNAL_CONFIG: JournalConfig = {
  questions: [
    { id: 'q-accomplish', title: 'What did I accomplish today?', maxChars: 500 },
    { id: 'q-wasted', title: 'What did I waste time on?', maxChars: 500 },
    { id: 'q-learned', title: 'What did I learn?', maxChars: 500 },
    { id: 'q-how', title: 'How was my day?', maxChars: 500 },
    { id: 'q-priorities', title: "Tomorrow's 3 priorities", maxChars: 500 },
  ],
  pillars: [
    {
      id: 'p-dsa',
      name: 'DSA Mastery',
      keywords: ['dsa', 'leetcode', 'codeforces', 'code', 'coding', 'algorithm', 'algorithms'],
    },
    {
      id: 'p-core-cs',
      name: 'Core CS Knowledge',
      keywords: ['os', 'dbms', 'cn', 'networks', 'oops', 'sql', 'core', 'computer'],
    },
    {
      id: 'p-project',
      name: 'Project Engineering',
      keywords: ['project', 'build', 'built', 'feature', 'commit', 'engineering', 'deploy'],
    },
    {
      id: 'p-tools',
      name: 'Engineering Tools',
      keywords: ['git', 'github', 'docker', 'linux', 'vscode', 'cli', 'terminal', 'tool', 'tools'],
    },
    {
      id: 'p-internship',
      name: 'Internship Readiness',
      keywords: ['internship', 'resume', 'interview', 'apply', 'applied', 'mock', 'portfolio'],
    },
    {
      id: 'p-comm',
      name: 'Communication & Networking',
      keywords: ['presented', 'spoke', 'discussed', 'call', 'meeting', 'communication', 'networking', 'linkedin'],
    },
    {
      id: 'p-perf',
      name: 'Physical & Mental Performance',
      keywords: ['gym', 'run', 'running', 'walk', 'workout', 'exercise', 'fitness', 'meditation', 'health'],
    },
    {
      id: 'p-discipline',
      name: 'Character & Discipline',
      keywords: ['discipline', 'routine', 'woke', 'early', 'character', 'consistency', 'focus'],
    },
  ],
  habits: [
    { id: 'h-dsa', name: 'DSA >= 1 hr' },
    { id: 'h-exercise', name: 'Exercise / Run / Gym' },
    { id: 'h-read', name: 'Read >= 10 pages' },
    { id: 'h-project', name: 'Project Work' },
    { id: 'h-sleep', name: 'Sleep before 12:30 AM' },
    { id: 'h-study', name: 'College / Study >= 1 hr' },
  ],
};

export function createDefaultJournalStore(): JournalStore {
  return {
    config: {
      questions: DEFAULT_JOURNAL_CONFIG.questions.map((q) => ({ ...q })),
      pillars: DEFAULT_JOURNAL_CONFIG.pillars.map((p) => ({
        ...p,
        keywords: [...p.keywords],
      })),
      habits: DEFAULT_JOURNAL_CONFIG.habits.map((h) => ({ ...h })),
    },
    entries: {},
  };
}
