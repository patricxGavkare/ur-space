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

export interface JournalPillarConfig {
  id: string;
  name: string;
  keywords: string[];
}

export interface JournalConfig {
  questions: JournalQuestionConfig[];
  habits: JournalHabitConfig[];
  pillars: JournalPillarConfig[];
}

export interface JournalStore {
  config: JournalConfig;
  entries: Record<string, JournalEntry>;
}

export type JournalLoadResponse =
  | (JournalStore & { recoveredFrom?: string })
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
      name: 'DSA / Coding',
      keywords: ['dsa', 'leetcode', 'code', 'coding', 'algorithm'],
    },
    {
      id: 'p-fitness',
      name: 'Fitness / Health',
      keywords: ['gym', 'run', 'running', 'walk', 'workout', 'exercise'],
    },
    {
      id: 'p-reading',
      name: 'Reading / Learning',
      keywords: ['read', 'book', 'learn', 'course'],
    },
    {
      id: 'p-discipline',
      name: 'Discipline / Growth',
      keywords: ['discipline', 'routine', 'woke', 'early'],
    },
    {
      id: 'p-project',
      name: 'Project / Build',
      keywords: ['project', 'build', 'built', 'feature', 'commit'],
    },
    {
      id: 'p-college',
      name: 'College / Study',
      keywords: ['college', 'lecture', 'assignment', 'study', 'exam'],
    },
    {
      id: 'p-comm',
      name: 'Communication',
      keywords: ['presented', 'spoke', 'discussed', 'call', 'meeting'],
    },
    {
      id: 'p-others',
      name: 'Others',
      keywords: ['others', 'family', 'errand', 'chore', 'rest'],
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
