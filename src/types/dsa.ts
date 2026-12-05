export type DsaDifficulty = 'Easy' | 'Medium' | 'Hard';
export type DsaAttemptType = 'first' | 'revision';
export type DsaResult = 'alone' | 'hint' | 'solution' | 'failed';
export type DsaConfidence = 1 | 2 | 3 | 4 | 5;
export type DsaAiTool = 'chatgpt' | 'gemini' | 'claude' | 'other';
export type DsaAppliedPrevious = 'yes' | 'partly' | 'no';

export interface DsaImproveItem {
  id: string;
  text: string;
  done: boolean;
}

export interface DsaProblemEntry {
  id: string;
  /** Calendar date formatted as YYYY-MM-DD (local time) */
  date: string;
  lcNumber?: number;
  title: string;
  url?: string;
  difficulty?: DsaDifficulty;
  topics: string[];
  attemptType: DsaAttemptType;
  result?: DsaResult;
  minutes?: number;
  confidence?: DsaConfidence;
  claimedTime?: string;
  claimedSpace?: string;
  mistakeTags: string[];
  audioFilePath?: string;
  aiTool?: DsaAiTool;
  aiReport: string;
  aiScore?: number;
  improveNext: string;
  improveItems: DsaImproveItem[];
  appliedPrevious?: DsaAppliedPrevious;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface DsaConfig {
  weeklyGoal: number;
  customTopics: string[];
  reviewIntervals: number[];
}

export interface DsaStore {
  config: DsaConfig;
  entries: Record<string, DsaProblemEntry[]>;
}

export type DsaLoadResponse =
  | (DsaStore & { recoveredFrom?: string; recoveredDate?: string })
  | { error: true; filePath?: string }
  | null;

export const DSA_PRESET_TOPICS = [
  'Array',
  'String',
  'Hash Map',
  'Two Pointers',
  'Sliding Window',
  'Stack',
  'Queue',
  'Linked List',
  'Tree',
  'BST',
  'Heap',
  'Graph',
  'DP',
  'Greedy',
  'Backtracking',
  'Binary Search',
  'Sorting',
  'Math',
  'Bit Manipulation',
  'Recursion',
] as const;

export const DSA_PRESET_MISTAKE_TAGS = [
  'Edge cases missed',
  'Wrong pattern',
  'Off-by-one',
  'Complexity wrong',
  'Explained unclearly',
  'Too many pauses/filler words',
  'Slow start',
  'Gave up early',
] as const;

export const DEFAULT_DSA_CONFIG: DsaConfig = {
  weeklyGoal: 5,
  customTopics: [],
  reviewIntervals: [1, 3, 7, 21],
};

export function createDefaultDsaStore(): DsaStore {
  return {
    config: {
      weeklyGoal: DEFAULT_DSA_CONFIG.weeklyGoal,
      customTopics: [],
      reviewIntervals: [...DEFAULT_DSA_CONFIG.reviewIntervals],
    },
    entries: {},
  };
}

export function createDsaEntryId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `dsa-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export function createEmptyDsaProblemEntry(
  dateKey: string,
  overrides?: Partial<DsaProblemEntry>
): DsaProblemEntry {
  const now = new Date().toISOString();
  return {
    id: createDsaEntryId(),
    date: dateKey,
    title: '',
    topics: [],
    attemptType: 'first',
    mistakeTags: [],
    aiReport: '',
    improveNext: '',
    improveItems: [],
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}
