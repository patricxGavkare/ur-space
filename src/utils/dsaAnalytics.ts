import {
  createDsaEntryId,
  DEFAULT_DSA_CONFIG,
  DSA_PRESET_TOPICS,
  type DsaConfidence,
  type DsaImproveItem,
  type DsaProblemEntry,
  type DsaStore,
} from '../types/dsa';
import {
  formatShortDate,
  parseDateKey,
  shiftDateKey,
  type HistoryRange,
} from './journalAnalytics';

export interface ParsedDsaAiReport {
  aiScore: number | null;
  improveItems: DsaImproveItem[];
  improveNext: string;
  drillSummary: string | null;
  found: boolean;
}

export interface CarryOverImproveContext {
  matchedProblem: boolean;
  date: string;
  confidence: DsaConfidence | null;
  improveItemsText: string;
}

export function normalizeProblemTitle(title: string): string {
  return title.trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Formats a concise problem label (`#876 Middle of the Linked List`, `#876`,
 * `Middle of the Linked List`, or `'Untitled problem'` when both are empty).
 */
export function formatDsaProblemLabel(
  entry: Pick<DsaProblemEntry, 'lcNumber' | 'title'>
): string {
  const trimmedTitle = entry.title.trim();
  if (entry.lcNumber !== undefined && trimmedTitle) {
    return `#${entry.lcNumber} ${trimmedTitle}`;
  }
  if (entry.lcNumber !== undefined) {
    return `#${entry.lcNumber}`;
  }
  if (trimmedTitle) {
    return trimmedTitle;
  }
  return 'Untitled problem';
}

function formatImproveSummary(entry: DsaProblemEntry): string {
  if (entry.improveItems.length > 0) {
    return entry.improveItems.map((item) => item.text).join(' · ');
  }
  return entry.improveNext.trim();
}

/**
 * Finds the most relevant earlier entry for carry-over coaching:
 * matches by lcNumber or normalized title first, otherwise falls back to
 * the most recent earlier entry that recorded improvement notes.
 */
export function findCarryOverImproveContext(
  entriesByDate: Record<string, DsaProblemEntry[]>,
  currentEntry: DsaProblemEntry
): CarryOverImproveContext | null {
  const earlier: DsaProblemEntry[] = [];
  for (const list of Object.values(entriesByDate)) {
    for (const item of list) {
      if (item.id === currentEntry.id) continue;
      const isEarlierDate = item.date < currentEntry.date;
      const isSameDateEarlier =
        item.date === currentEntry.date && item.createdAt < currentEntry.createdAt;
      if (isEarlierDate || isSameDateEarlier) {
        earlier.push(item);
      }
    }
  }

  if (earlier.length === 0) return null;

  earlier.sort((a, b) => {
    const dateCmp = b.date.localeCompare(a.date);
    if (dateCmp !== 0) return dateCmp;
    return b.createdAt.localeCompare(a.createdAt);
  });

  const curTitleNorm = normalizeProblemTitle(currentEntry.title);
  const matching = earlier.find((item) => {
    if (
      currentEntry.lcNumber !== undefined &&
      item.lcNumber !== undefined &&
      item.lcNumber === currentEntry.lcNumber
    ) {
      return true;
    }
    const itemTitleNorm = normalizeProblemTitle(item.title);
    return curTitleNorm !== '' && itemTitleNorm !== '' && itemTitleNorm === curTitleNorm;
  });

  if (matching) {
    const summary = formatImproveSummary(matching);
    return {
      matchedProblem: true,
      date: matching.date,
      confidence: matching.confidence ?? null,
      improveItemsText: summary || 'No improvement items recorded.',
    };
  }

  const mostRecentWithAdvice = earlier.find((item) => formatImproveSummary(item).length > 0);
  if (!mostRecentWithAdvice) return null;

  return {
    matchedProblem: false,
    date: mostRecentWithAdvice.date,
    confidence: mostRecentWithAdvice.confidence ?? null,
    improveItemsText: formatImproveSummary(mostRecentWithAdvice),
  };
}

export type DsaReportSectionKey =
  | 'SCORE'
  | 'APPROACH'
  | 'COMPLEXITY'
  | 'MISSED'
  | 'CLARITY'
  | 'IMPROVE_NEXT'
  | 'DRILL';

export type DsaReportSections = Partial<Record<DsaReportSectionKey, string>>;

const KNOWN_REPORT_HEADERS = new Set<DsaReportSectionKey>([
  'SCORE',
  'APPROACH',
  'COMPLEXITY',
  'MISSED',
  'CLARITY',
  'IMPROVE_NEXT',
  'DRILL',
]);

function normalizeHeaderKey(rawKey: string): DsaReportSectionKey | null {
  const upper = rawKey.trim().toUpperCase().replace(/\s+/g, '_');
  if (KNOWN_REPORT_HEADERS.has(upper as DsaReportSectionKey)) {
    return upper as DsaReportSectionKey;
  }
  return null;
}

/**
 * Generates the standardized interviewer critique prompt copied from the DSA card.
 */
export function buildDsaAiPrompt(
  entry: Pick<DsaProblemEntry, 'lcNumber' | 'title' | 'attemptType'>
): string {
  const numStr = entry.lcNumber !== undefined ? String(entry.lcNumber) : '?';
  const titleStr = entry.title.trim() || 'Untitled';
  const attemptLabel = entry.attemptType === 'revision' ? 'Revision' : 'First solve';
  return [
    `I attached an audio recording of me explaining my solution to LeetCode #${numStr} ${titleStr} (${attemptLabel}), spoken like in a coding interview. Do these steps in order:`,
    '1) If you cannot hear or process the audio, say so and stop. Do not invent anything.',
    '2) First write one line: the optimal approach for this problem with its time and space.',
    '3) Then judge me as a strict but fair interviewer. When you point out a mistake, quote my exact words.',
    'Reply in plain text only (no bold, tables or LaTeX), each section on its own line starting with the name in capitals:',
    'SCORE: <1-10> and one line why',
    'WHAT_I_SAID: <3-5 lines>',
    'APPROACH: <correct? optimal? what is wrong or missing>',
    'COMPLEXITY: <claimed vs actual>',
    'MISSED: <edge cases specific to this problem, bullets>',
    'CLARITY: <structure, pace, filler words, long pauses, with examples>',
    'IMPROVE_NEXT: then 3 bullet lines tied to what I said',
    'BETTER_ANSWER: <how a strong candidate would explain it in 4-5 sentences>',
    'DRILL: <one similar problem with number and why>',
    'Be specific to what I said. Do not give generic advice.',
  ].join('\n');
}

/**
 * Finds structured DSA critique headers (`SCORE`, `APPROACH`, `COMPLEXITY`,
 * `MISSED`, `CLARITY`, `IMPROVE_NEXT`, `DRILL`) anywhere in text—including
 * mid-line or wrapped in markdown emphasis—while treating unknown headers like
 * `WHAT_I_SAID` or `BETTER_ANSWER` as section boundaries and ignoring their bodies.
 */
export function splitDsaReportSections(reportText: string): DsaReportSections {
  const sections: DsaReportSections = {};
  if (!reportText || !reportText.trim()) return sections;

  const headerRe =
    /(?:(?<=^|\r?\n)[ \t]*(?:#{1,6}[ \t]+|[-*+•][ \t]+)?|(?<=[\s.,;!?)(\]]))[ \t]*[*_`"]*(?:(SCORE)[*_`"]*(?:[ \t]*:[*_`"]*|[ \t]*[-–—][ \t]*(?=[*_`"]*\d)|(?=[ \t]*(?:\r?\n|$)))|(APPROACH|COMPLEXITY|MISSED|CLARITY|IMPROVE(?:_|\s+)NEXT|DRILL|WHAT(?:_|\s+)I(?:_|\s+)SAID|BETTER(?:_|\s+)ANSWER|OPTIMAL(?:_|\s+)APPROACH|[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)[*_`"]*(?:[ \t]*:[*_`"]*|(?=[ \t]*(?:\r?\n|$))))/gi;

  const matches: Array<{
    key: DsaReportSectionKey | null;
    start: number;
    contentStart: number;
  }> = [];

  for (const m of reportText.matchAll(headerRe)) {
    const rawKey = m[1] ?? m[2];
    if (!rawKey || m.index === undefined) continue;
    matches.push({
      key: normalizeHeaderKey(rawKey),
      start: m.index,
      contentStart: m.index + m[0].length,
    });
  }

  for (let i = 0; i < matches.length; i++) {
    const cur = matches[i];
    if (!cur.key) continue;
    const nextStart = i + 1 < matches.length ? matches[i + 1].start : reportText.length;
    const rawBody = reportText.slice(cur.contentStart, nextStart).trim();
    if (sections[cur.key] === undefined) {
      sections[cur.key] = rawBody;
    }
  }

  return sections;
}

function stripMarkdownEmphasis(text: string): string {
  return text
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/(?<![\w\\])\*([^*]+)\*(?!\w)/g, '$1')
    .replace(/(?<![\w\\])_([^_]+)_(?!\w)/g, '$1')
    .replace(/\*+/g, '')
    .trim();
}

function cleanBulletText(rawLine: string): string {
  const withoutMarker = rawLine
    .trim()
    .replace(/^(?:[-*•+]|\d+[.)])\s+/, '')
    .trim();
  return stripMarkdownEmphasis(withoutMarker);
}

function splitImproveSectionItems(sectionText: string): string[] {
  if (!sectionText || !sectionText.trim()) return [];
  const rawChunks = sectionText.split(/(?:\r?\n|(?<=^|\s)(?:\*\s+|-\s+|•\s*|\d+[.)]\s+))/);
  const items: string[] = [];
  for (const chunk of rawChunks) {
    const cleaned = cleanBulletText(chunk);
    if (cleaned) items.push(cleaned);
  }
  return items;
}

function parseScoreValue(scoreSection: string): number | null {
  const cleaned = stripMarkdownEmphasis(scoreSection).replace(/[`~]/g, '').trim();
  if (!cleaned) return null;
  const scoreMatch =
    /^(?:[-–—:]\s*)?(\d+(?:\.\d+)?)\s*(?:\/\s*10|out\s+of\s+10)?\b/i.exec(cleaned);
  if (!scoreMatch) return null;
  const parsed = Number(scoreMatch[1]);
  if (!Number.isFinite(parsed)) return null;
  const rounded = Math.round(parsed * 10) / 10;
  return Math.max(1, Math.min(10, rounded));
}

function parseDrillSummary(drillSection: string): string | null {
  const cleaned = stripMarkdownEmphasis(drillSection).replace(/[`~]/g, '').replace(/\s+/g, ' ').trim();
  if (!cleaned || /^(?:none|n\/a|-|nil)$/i.test(cleaned)) return null;
  const hashNum = /#(\d+)/.exec(cleaned);
  if (hashNum) return `#${hashNum[1]}`;
  const leadingNum = /^(\d+)\b/.exec(cleaned);
  if (leadingNum) return `#${leadingNum[1]}`;
  return cleaned.length > 36 ? `${cleaned.slice(0, 35)}…` : cleaned;
}

/**
 * Parses an AI interviewer analysis report into editable `aiScore`, `improveItems`,
 * and `improveNext` fields. Case-insensitive and tolerant of markdown and inline
 * headers (`SCORE: 5 APPROACH: ...`). Returns `found=false` cleanly when no match exists.
 */
export function parseDsaAiReport(reportText: string): ParsedDsaAiReport {
  if (!reportText || !reportText.trim()) {
    return { aiScore: null, improveItems: [], improveNext: '', drillSummary: null, found: false };
  }

  const sections = splitDsaReportSections(reportText);
  const aiScore = sections.SCORE ? parseScoreValue(sections.SCORE) : null;
  const rawBullets: string[] = [];

  if (sections.IMPROVE_NEXT) {
    rawBullets.push(...splitImproveSectionItems(sections.IMPROVE_NEXT));
  }

  const improveItems: DsaImproveItem[] = rawBullets.map((text, idx) => ({
    id: `${createDsaEntryId()}-${idx}`,
    text,
    done: false,
  }));

  const improveNext = improveItems.map((item) => `- ${item.text}`).join('\n');
  const drillSummary = sections.DRILL ? parseDrillSummary(sections.DRILL) : null;

  return {
    aiScore,
    improveItems,
    improveNext,
    drillSummary,
    found: aiScore !== null || improveItems.length > 0,
  };
}

export type InlineMarkdownToken =
  | { type: 'text'; text: string }
  | { type: 'bold'; text: string }
  | { type: 'code'; text: string };

export type MarkdownBlock =
  | { type: 'heading'; level: 1 | 2 | 3; inlines: InlineMarkdownToken[] }
  | { type: 'list'; items: InlineMarkdownToken[][] }
  | { type: 'codeBlock'; language: string; code: string }
  | { type: 'paragraph'; inlines: InlineMarkdownToken[] };

export function escapeHtmlText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function parseInlineMarkdownTokens(line: string): InlineMarkdownToken[] {
  const tokens: InlineMarkdownToken[] = [];
  const pattern = /(`[^`\n]+`|\*\*[^*\n]+\*\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(line)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ type: 'text', text: line.slice(lastIndex, match.index) });
    }
    const raw = match[0];
    if (raw.startsWith('`') && raw.endsWith('`')) {
      tokens.push({ type: 'code', text: raw.slice(1, -1) });
    } else if (raw.startsWith('**') && raw.endsWith('**')) {
      tokens.push({ type: 'bold', text: raw.slice(2, -2) });
    } else {
      tokens.push({ type: 'text', text: raw });
    }
    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < line.length) {
    tokens.push({ type: 'text', text: line.slice(lastIndex) });
  }

  return tokens.length > 0 ? tokens : [{ type: 'text', text: '' }];
}

export function parseMinimalMarkdownBlocks(markdown: string): MarkdownBlock[] {
  if (!markdown || !markdown.trim()) return [];
  const lines = markdown.split(/\r?\n/);
  const blocks: MarkdownBlock[] = [];
  let idx = 0;

  while (idx < lines.length) {
    const rawLine = lines[idx];
    const trimmed = rawLine.trim();

    if (!trimmed) {
      idx += 1;
      continue;
    }

    // Fenced code blocks ```
    if (trimmed.startsWith('```')) {
      const language = trimmed.slice(3).trim();
      const codeLines: string[] = [];
      idx += 1;
      while (idx < lines.length && !lines[idx].trim().startsWith('```')) {
        codeLines.push(lines[idx]);
        idx += 1;
      }
      if (idx < lines.length && lines[idx].trim().startsWith('```')) {
        idx += 1;
      }
      blocks.push({ type: 'codeBlock', language, code: codeLines.join('\n') });
      continue;
    }

    // Headings #, ##, ###
    const headingMatch = /^(#{1,3})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1].length as 1 | 2 | 3;
      blocks.push({
        type: 'heading',
        level,
        inlines: parseInlineMarkdownTokens(headingMatch[2]),
      });
      idx += 1;
      continue;
    }

    // Bulleted list lines (- or *)
    if (/^[-*]\s+/.test(trimmed)) {
      const items: InlineMarkdownToken[][] = [];
      while (idx < lines.length && /^[-*]\s+/.test(lines[idx].trim())) {
        const itemText = lines[idx].trim().replace(/^[-*]\s+/, '');
        items.push(parseInlineMarkdownTokens(itemText));
        idx += 1;
      }
      blocks.push({ type: 'list', items });
      continue;
    }

    // Paragraph (collect consecutive non-special lines)
    const paraLines: string[] = [];
    while (idx < lines.length) {
      const t = lines[idx].trim();
      if (!t || t.startsWith('```') || /^(#{1,3})\s+/.test(t) || /^[-*]\s+/.test(t)) {
        break;
      }
      paraLines.push(t);
      idx += 1;
    }
    blocks.push({
      type: 'paragraph',
      inlines: parseInlineMarkdownTokens(paraLines.join(' ')),
    });
  }

  return blocks;
}

export function renderEscapedMarkdownHtml(markdown: string): string {
  const blocks = parseMinimalMarkdownBlocks(markdown);
  const renderInlines = (inlines: InlineMarkdownToken[]) =>
    inlines
      .map((tok) => {
        const safe = escapeHtmlText(tok.text);
        if (tok.type === 'bold') return `<strong>${safe}</strong>`;
        if (tok.type === 'code') return `<code>${safe}</code>`;
        return safe;
      })
      .join('');

  return blocks
    .map((block) => {
      if (block.type === 'heading') {
        return `<h${block.level}>${renderInlines(block.inlines)}</h${block.level}>`;
      }
      if (block.type === 'list') {
        const lis = block.items.map((item) => `<li>${renderInlines(item)}</li>`).join('');
        return `<ul>${lis}</ul>`;
      }
      if (block.type === 'codeBlock') {
        return `<pre><code>${escapeHtmlText(block.code)}</code></pre>`;
      }
      return `<p>${renderInlines(block.inlines)}</p>`;
    })
    .join('\n');
}

export interface DsaDueProblemItem {
  problemKey: string;
  lcNumber?: number;
  title: string;
  url?: string;
  difficulty?: DsaProblemEntry['difficulty'];
  topics: string[];
  latestDate: string;
  nextDue: string;
  daysOverdue: number;
  isOverdue: boolean;
  stage: number;
  lastConfidence: number | null;
}

export function diffDateKeysDays(laterKey: string, earlierKey: string): number {
  const later = parseDateKey(laterKey);
  const earlier = parseDateKey(earlierKey);
  if (!later || !earlier) return 0;
  const utcLater = Date.UTC(later.getFullYear(), later.getMonth(), later.getDate());
  const utcEarlier = Date.UTC(earlier.getFullYear(), earlier.getMonth(), earlier.getDate());
  return Math.round((utcLater - utcEarlier) / 86_400_000);
}

/**
 * Stable problem identity key:
 * - lcNumber when present (e.g. `lc:1`)
 * - otherwise lowercased trimmed normalized title (e.g. `title:two sum`)
 */
export function getDsaProblemKey(entry: Pick<DsaProblemEntry, 'id' | 'lcNumber' | 'title'>): string {
  if (typeof entry.lcNumber === 'number' && Number.isFinite(entry.lcNumber) && entry.lcNumber > 0) {
    return `lc:${Math.round(entry.lcNumber)}`;
  }
  const norm = normalizeProblemTitle(entry.title);
  if (norm) {
    return `title:${norm}`;
  }
  return `id:${entry.id}`;
}

function isQualifyingStageEntry(entry: DsaProblemEntry): boolean {
  return (
    entry.confidence !== undefined &&
    entry.confidence >= 3 &&
    (entry.result === 'alone' || entry.result === 'hint')
  );
}

function compareEntriesChronologicalAsc(a: DsaProblemEntry, b: DsaProblemEntry): number {
  const dateCmp = a.date.localeCompare(b.date);
  if (dateCmp !== 0) return dateCmp;
  const createdCmp = a.createdAt.localeCompare(b.createdAt);
  if (createdCmp !== 0) return createdCmp;
  const updatedCmp = a.updatedAt.localeCompare(b.updatedAt);
  if (updatedCmp !== 0) return updatedCmp;
  return a.id.localeCompare(b.id);
}

/**
 * Computes problems due (`nextDue <= todayKey`) or overdue (`nextDue < todayKey`),
 * ignoring entries dated in the future (`entry.date > todayKey`).
 * Sorted by overdue days descending, then lowest confidence ascending.
 */
export function computeDueForRevision(store: DsaStore, todayKey: string): DsaDueProblemItem[] {
  const intervals =
    store.config.reviewIntervals.length > 0
      ? store.config.reviewIntervals
      : DEFAULT_DSA_CONFIG.reviewIntervals;

  const grouped = new Map<string, DsaProblemEntry[]>();

  for (const [dateKey, list] of Object.entries(store.entries)) {
    if (!parseDateKey(dateKey) || dateKey > todayKey) continue;
    for (const entry of list) {
      if (!parseDateKey(entry.date) || entry.date > todayKey) continue;
      const key = getDsaProblemKey(entry);
      const bucket = grouped.get(key);
      if (bucket) bucket.push(entry);
      else grouped.set(key, [entry]);
    }
  }

  const dueItems: DsaDueProblemItem[] = [];

  for (const [problemKey, entries] of grouped.entries()) {
    entries.sort(compareEntriesChronologicalAsc);
    const latest = entries[entries.length - 1];

    // Stage = consecutive qualifying most-recent entries
    let stage = 0;
    for (let i = entries.length - 1; i >= 0; i--) {
      if (isQualifyingStageEntry(entries[i])) {
        stage += 1;
      } else {
        break;
      }
    }

    const intervalIdx = Math.min(stage, intervals.length - 1);
    const intervalDays = Math.max(1, Math.round(intervals[intervalIdx] ?? 1));
    const nextDue = shiftDateKey(latest.date, intervalDays);

    if (nextDue > todayKey) continue;

    const daysOverdue = Math.max(0, diffDateKeysDays(todayKey, nextDue));

    // Resolve best available display metadata across history of this problem
    const displayEntry =
      [...entries].reverse().find((e) => e.title.trim().length > 0) ?? latest;

    const resolvedLcNumber = latest.lcNumber ?? displayEntry.lcNumber;
    const resolvedUrl = latest.url || displayEntry.url;
    const resolvedDifficulty = latest.difficulty ?? displayEntry.difficulty;

    const item: DsaDueProblemItem = {
      problemKey,
      ...(resolvedLcNumber !== undefined ? { lcNumber: resolvedLcNumber } : {}),
      title: displayEntry.title.trim() || 'Untitled problem',
      ...(resolvedUrl ? { url: resolvedUrl } : {}),
      ...(resolvedDifficulty !== undefined ? { difficulty: resolvedDifficulty } : {}),
      topics: latest.topics.length > 0 ? [...latest.topics] : [...displayEntry.topics],
      latestDate: latest.date,
      nextDue,
      daysOverdue,
      isOverdue: nextDue < todayKey,
      stage,
      lastConfidence: latest.confidence ?? null,
    };

    dueItems.push(item);
  }

  dueItems.sort((a, b) => {
    if (b.daysOverdue !== a.daysOverdue) return b.daysOverdue - a.daysOverdue;
    const aConf = a.lastConfidence ?? 0;
    const bConf = b.lastConfidence ?? 0;
    if (aConf !== bConf) return aConf - bConf;
    return a.title.localeCompare(b.title);
  });

  return dueItems;
}

/**
 * Picks the weakest due problem: lowest confidence first (treating unrated as 0),
 * then most overdue days descending.
 */
export function pickWeakestDueProblem(dueItems: DsaDueProblemItem[]): DsaDueProblemItem | null {
  if (dueItems.length === 0) return null;
  const sorted = [...dueItems].sort((a, b) => {
    const aConf = a.lastConfidence ?? 0;
    const bConf = b.lastConfidence ?? 0;
    if (aConf !== bConf) return aConf - bConf;
    if (b.daysOverdue !== a.daysOverdue) return b.daysOverdue - a.daysOverdue;
    return a.title.localeCompare(b.title);
  });
  return sorted[0];
}

export interface DsaStreakAndGoalSummary {
  currentStreak: number;
  bestStreak: number;
  weekStart: string;
  weekEnd: string;
  weekCount: number;
  weeklyGoal: number;
  weekRemaining: number;
  weekProgressPct: number;
  loggedDaysTotal: number;
}

/**
 * Computes current/best consecutive-day streaks (days with >= 1 entry)
 * and Mon-Sun weekly problem count against `config.weeklyGoal`.
 * Entries dated after `todayKey` are excluded so future entries don't inflate streaks.
 */
export function computeDsaStreakAndGoal(
  store: DsaStore,
  todayKey: string
): DsaStreakAndGoalSummary {
  const todayDate = parseDateKey(todayKey);
  let weekStart = todayKey;
  let weekEnd = todayKey;
  if (todayDate) {
    const dayOfWeek = todayDate.getDay();
    const mondayOffset = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    weekStart = shiftDateKey(todayKey, mondayOffset);
    weekEnd = shiftDateKey(weekStart, 6);
  }

  const loggedDateKeys: string[] = [];
  let weekCount = 0;

  for (const [dateKey, list] of Object.entries(store.entries)) {
    if (!parseDateKey(dateKey) || dateKey > todayKey || list.length === 0) continue;
    loggedDateKeys.push(dateKey);
    if (dateKey >= weekStart && dateKey <= weekEnd) {
      weekCount += list.length;
    }
  }

  loggedDateKeys.sort((a, b) => a.localeCompare(b));
  const loggedSet = new Set(loggedDateKeys);

  let currentStreak = 0;
  if (loggedSet.size > 0) {
    let cursor = loggedSet.has(todayKey) ? todayKey : shiftDateKey(todayKey, -1);
    while (loggedSet.has(cursor)) {
      currentStreak += 1;
      cursor = shiftDateKey(cursor, -1);
    }
  }

  let bestStreak = 0;
  let run = 0;
  for (let i = 0; i < loggedDateKeys.length; i++) {
    if (i === 0) {
      run = 1;
    } else {
      const gap = diffDateKeysDays(loggedDateKeys[i], loggedDateKeys[i - 1]);
      run = gap === 1 ? run + 1 : 1;
    }
    if (run > bestStreak) bestStreak = run;
  }

  const rawGoal = store.config.weeklyGoal;
  const weeklyGoal =
    typeof rawGoal === 'number' && Number.isFinite(rawGoal) && rawGoal >= 1
      ? Math.round(rawGoal)
      : DEFAULT_DSA_CONFIG.weeklyGoal;

  const weekRemaining = Math.max(0, weeklyGoal - weekCount);
  const weekProgressPct = Math.min(100, Math.round((weekCount / weeklyGoal) * 100));

  return {
    currentStreak,
    bestStreak,
    weekStart,
    weekEnd,
    weekCount,
    weeklyGoal,
    weekRemaining,
    weekProgressPct,
    loggedDaysTotal: loggedDateKeys.length,
  };
}

/**
 * Parses comma- or space-separated positive integer review intervals (e.g. "1, 3, 7, 21").
 * Returns null if empty or any token is invalid / < 1.
 */
export function parseReviewIntervalsInput(raw: string): number[] | null {
  const parts = raw
    .split(/[\s,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length === 0 || parts.length > 12) return null;

  const parsed: number[] = [];
  for (const part of parts) {
    if (!/^\d+$/.test(part)) return null;
    const val = Number(part);
    if (!Number.isFinite(val) || val < 1 || val > 365) return null;
    parsed.push(val);
  }
  return parsed;
}

export interface DsaTopicStat {
  topic: string;
  count: number;
  avgConfidence: number | null;
  ratedConfidenceCount: number;
  failSolutionCount: number;
  resultCount: number;
  failSolutionRatePct: number;
  weaknessScore: number;
}

export interface DsaWeakTopicsReport {
  allTopics: DsaTopicStat[];
  weakestTop5: DsaTopicStat[];
  neverPractisedPreset: string[];
}

/**
 * Aggregates topic performance across all logged entries:
 * - entries count, average confidence, failed/solution rate
 * - 5 weakest topics (min 2 entries) ranked by weaknessScore
 * - preset topics with 0 logged entries
 */
export function computeDsaWeakTopics(store: DsaStore): DsaWeakTopicsReport {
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
  for (const custom of store.config.customTopics) {
    const trimmed = custom.trim();
    if (trimmed && !canonicalByLower.has(trimmed.toLowerCase())) {
      canonicalByLower.set(trimmed.toLowerCase(), trimmed);
    }
  }

  for (const list of Object.values(store.entries)) {
    for (const entry of list) {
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
        if (entry.confidence !== undefined && Number.isFinite(entry.confidence)) {
          bucket.confSum += entry.confidence;
          bucket.ratedConfidenceCount += 1;
        }
        if (entry.result !== undefined) {
          bucket.resultCount += 1;
          if (entry.result === 'failed' || entry.result === 'solution') {
            bucket.failSolutionCount += 1;
          }
        }
      }
    }
  }

  const allTopics: DsaTopicStat[] = Array.from(accumulators.values()).map((b) => {
    const avgConfidence =
      b.ratedConfidenceCount > 0
        ? Number((b.confSum / b.ratedConfidenceCount).toFixed(2))
        : null;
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
    if (b.weaknessScore !== a.weaknessScore) return b.weaknessScore - a.weaknessScore;
    if (b.failSolutionRatePct !== a.failSolutionRatePct) {
      return b.failSolutionRatePct - a.failSolutionRatePct;
    }
    const aConf = a.avgConfidence ?? 5;
    const bConf = b.avgConfidence ?? 5;
    if (aConf !== bConf) return aConf - bConf;
    if (b.count !== a.count) return b.count - a.count;
    return a.topic.localeCompare(b.topic);
  });

  const weakestTop5 = allTopics.filter((t) => t.count >= 2).slice(0, 5);
  const neverPractisedPreset = DSA_PRESET_TOPICS.filter(
    (preset) => !accumulators.has(preset.toLowerCase())
  );

  return {
    allTopics,
    weakestTop5,
    neverPractisedPreset,
  };
}

export interface DsaAiScorePoint {
  entryId: string;
  date: string;
  score: number;
}

export interface DsaStatsSummary {
  totalProblems: number;
  uniqueProblems: number;
  revisionsDone: number;
  avgMinutes: number | null;
  timedCount: number;
  difficultySplit: {
    Easy: number;
    Medium: number;
    Hard: number;
    Unspecified: number;
  };
  aiScoreSeries: DsaAiScorePoint[];
  avgAiScoreLast10: number | null;
  adviceAppliedRatePct: number | null;
  adviceAnsweredCount: number;
}

/**
 * Computes global summary stats across all logged DSA entries:
 * total, unique problems, revisions, avg minutes, E/M/H split,
 * last 10 AI scores trend + avg, and advice-applied rate (Yes=1, Partly=0.5, No=0).
 */
export function computeDsaStatsSummary(store: DsaStore): DsaStatsSummary {
  const allEntries: DsaProblemEntry[] = [];
  for (const [dateKey, list] of Object.entries(store.entries)) {
    if (!parseDateKey(dateKey)) continue;
    for (const entry of list) {
      allEntries.push(entry);
    }
  }
  allEntries.sort(compareEntriesChronologicalAsc);

  const uniqueKeys = new Set<string>();
  let revisionsDone = 0;
  let minutesSum = 0;
  let timedCount = 0;
  const difficultySplit = {
    Easy: 0,
    Medium: 0,
    Hard: 0,
    Unspecified: 0,
  };
  const allScored: DsaAiScorePoint[] = [];
  let adviceSum = 0;
  let adviceAnsweredCount = 0;

  for (const entry of allEntries) {
    uniqueKeys.add(getDsaProblemKey(entry));
    if (entry.attemptType === 'revision') revisionsDone += 1;

    if (typeof entry.minutes === 'number' && Number.isFinite(entry.minutes) && entry.minutes >= 0) {
      minutesSum += entry.minutes;
      timedCount += 1;
    }

    if (entry.difficulty === 'Easy') difficultySplit.Easy += 1;
    else if (entry.difficulty === 'Medium') difficultySplit.Medium += 1;
    else if (entry.difficulty === 'Hard') difficultySplit.Hard += 1;
    else difficultySplit.Unspecified += 1;

    if (
      typeof entry.aiScore === 'number' &&
      Number.isFinite(entry.aiScore) &&
      entry.aiScore >= 0 &&
      entry.aiScore <= 10
    ) {
      allScored.push({
        entryId: entry.id,
        date: entry.date,
        score: entry.aiScore,
      });
    }

    if (entry.appliedPrevious === 'yes') {
      adviceSum += 1;
      adviceAnsweredCount += 1;
    } else if (entry.appliedPrevious === 'partly') {
      adviceSum += 0.5;
      adviceAnsweredCount += 1;
    } else if (entry.appliedPrevious === 'no') {
      adviceAnsweredCount += 1;
    }
  }

  const aiScoreSeries = allScored.slice(-10);
  const avgAiScoreLast10 =
    aiScoreSeries.length > 0
      ? Number((aiScoreSeries.reduce((s, p) => s + p.score, 0) / aiScoreSeries.length).toFixed(1))
      : null;

  const avgMinutes = timedCount > 0 ? Math.round(minutesSum / timedCount) : null;
  const adviceAppliedRatePct =
    adviceAnsweredCount > 0 ? Math.round((adviceSum / adviceAnsweredCount) * 100) : null;

  return {
    totalProblems: allEntries.length,
    uniqueProblems: uniqueKeys.size,
    revisionsDone,
    avgMinutes,
    timedCount,
    difficultySplit,
    aiScoreSeries,
    avgAiScoreLast10,
    adviceAppliedRatePct,
    adviceAnsweredCount,
  };
}

export interface DsaActivityDayPoint {
  dateKey: string;
  shortLabel: string;
  count: number;
  firstCount: number;
  revisionCount: number;
  minutes: number;
}

export interface DsaHistoryReport {
  range: HistoryRange;
  startDate: string;
  endDate: string;
  entriesNewestFirst: DsaProblemEntry[];
  totalEntries: number;
  uniqueProblems: number;
  revisionsCount: number;
  totalMinutes: number;
  avgConfidence: number | null;
  avgAiScore: number | null;
  chart14Days: DsaActivityDayPoint[];
}

function entryMatchesSearchQuery(entry: DsaProblemEntry, queryLower: string): boolean {
  if (!queryLower) return true;
  const lcStr = entry.lcNumber !== undefined ? String(entry.lcNumber) : '';
  const lcHash = lcStr ? `#${lcStr}` : '';
  const haystack = [
    lcStr,
    lcHash,
    entry.title,
    entry.topics.join(' '),
    entry.mistakeTags.join(' '),
    entry.aiReport,
    entry.improveNext,
    entry.improveItems.map((i) => i.text).join(' '),
    entry.notes ?? '',
  ]
    .join('\n')
    .toLowerCase();
  return haystack.includes(queryLower);
}

/**
 * Builds the DSA history report for the History modal:
 * range-filtered and search-filtered entries newest-first, summary metrics,
 * and a 14-day activity chart anchored at `todayKey`.
 */
export function computeDsaHistoryReport(
  store: DsaStore,
  range: HistoryRange,
  todayKey: string,
  searchQuery = ''
): DsaHistoryReport {
  const validDates = Object.keys(store.entries)
    .filter((k) => Boolean(parseDateKey(k)) && (store.entries[k]?.length ?? 0) > 0)
    .sort((a, b) => a.localeCompare(b));

  let startDate = todayKey;
  if (range === '7d') startDate = shiftDateKey(todayKey, -6);
  else if (range === '30d') startDate = shiftDateKey(todayKey, -29);
  else if (range === '90d') startDate = shiftDateKey(todayKey, -89);
  else startDate = validDates[0] ?? todayKey;

  const endDate = todayKey;
  const queryLower = searchQuery.trim().toLowerCase();

  const filtered: DsaProblemEntry[] = [];
  for (const dateKey of validDates) {
    if (dateKey < startDate || dateKey > endDate) continue;
    for (const entry of store.entries[dateKey] ?? []) {
      if (entryMatchesSearchQuery(entry, queryLower)) {
        filtered.push(entry);
      }
    }
  }

  filtered.sort((a, b) => -compareEntriesChronologicalAsc(a, b));

  const uniqueKeys = new Set<string>();
  let revisionsCount = 0;
  let totalMinutes = 0;
  let confSum = 0;
  let confCount = 0;
  let aiSum = 0;
  let aiCount = 0;

  for (const e of filtered) {
    uniqueKeys.add(getDsaProblemKey(e));
    if (e.attemptType === 'revision') revisionsCount += 1;
    if (typeof e.minutes === 'number' && Number.isFinite(e.minutes) && e.minutes >= 0) {
      totalMinutes += e.minutes;
    }
    if (typeof e.confidence === 'number' && Number.isFinite(e.confidence)) {
      confSum += e.confidence;
      confCount += 1;
    }
    if (typeof e.aiScore === 'number' && Number.isFinite(e.aiScore)) {
      aiSum += e.aiScore;
      aiCount += 1;
    }
  }

  const chart14Days: DsaActivityDayPoint[] = [];
  for (let offset = 13; offset >= 0; offset--) {
    const dk = shiftDateKey(todayKey, -offset);
    const list = store.entries[dk] ?? [];
    let firstCount = 0;
    let revisionCount = 0;
    let minutes = 0;
    for (const e of list) {
      if (e.attemptType === 'revision') revisionCount += 1;
      else firstCount += 1;
      if (typeof e.minutes === 'number' && Number.isFinite(e.minutes) && e.minutes >= 0) {
        minutes += e.minutes;
      }
    }
    chart14Days.push({
      dateKey: dk,
      shortLabel: formatShortDate(dk),
      count: list.length,
      firstCount,
      revisionCount,
      minutes,
    });
  }

  return {
    range,
    startDate,
    endDate,
    entriesNewestFirst: filtered,
    totalEntries: filtered.length,
    uniqueProblems: uniqueKeys.size,
    revisionsCount,
    totalMinutes,
    avgConfidence: confCount > 0 ? Number((confSum / confCount).toFixed(1)) : null,
    avgAiScore: aiCount > 0 ? Number((aiSum / aiCount).toFixed(1)) : null,
    chart14Days,
  };
}
