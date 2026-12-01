export interface JournalEntry {
  /** ISO calendar date key formatted as YYYY-MM-DD (local time) */
  date: string;
  answers: Record<string, string>;
  habits: Record<string, boolean>;
  pillars: Record<string, boolean>;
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
      keywords: ['dsa', 'coding', 'leetcode', 'codeforces', 'algorithm', 'problem'],
    },
    {
      id: 'p-fitness',
      name: 'Fitness / Health',
      keywords: ['fitness', 'health', 'gym', 'run', 'workout', 'exercise'],
    },
    {
      id: 'p-reading',
      name: 'Reading / Learning',
      keywords: ['read', 'reading', 'book', 'learn', 'learned', 'course'],
    },
    {
      id: 'p-discipline',
      name: 'Discipline / Growth',
      keywords: ['discipline', 'growth', 'focus', 'routine', 'sleep', 'habit'],
    },
    {
      id: 'p-project',
      name: 'Project / Build',
      keywords: ['project', 'build', 'feature', 'ship', 'debug', 'codebase'],
    },
    {
      id: 'p-college',
      name: 'College / Study',
      keywords: ['college', 'study', 'lecture', 'exam', 'assignment', 'notes'],
    },
    {
      id: 'p-comm',
      name: 'Communication',
      keywords: ['communication', 'meeting', 'talk', 'presentation', 'network', 'write'],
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
