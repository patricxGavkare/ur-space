import {
  createDsaEntryId,
  type DsaConfidence,
  type DsaImproveItem,
  type DsaProblemEntry,
} from '../types/dsa';

export interface ParsedDsaAiReport {
  aiScore: number | null;
  improveItems: DsaImproveItem[];
  improveNext: string;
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

function stripLineMarkdownDecorators(rawLine: string): string {
  return rawLine
    .trim()
    .replace(/^#{1,6}\s+/, '')
    .replace(/^>\s+/, '')
    .replace(/^[-*+]\s+(?=\*{0,2}[a-zA-Z])/, '')
    .replace(/[*`]+/g, '')
    .trim();
}

function cleanBulletText(rawLine: string): string {
  return rawLine
    .trim()
    .replace(/^(?:[-*•+]|\d+[.)])\s+/, '')
    .replace(/^\*\*|\*\*$/g, '')
    .trim();
}

/**
 * Parses an AI interviewer analysis report into editable `aiScore`, `improveItems`,
 * and `improveNext` fields. Case-insensitive and tolerant of markdown (`**SCORE:**`,
 * `### IMPROVE_NEXT:`, `"7/10"`, etc.). Returns `found=false` cleanly when no match exists.
 */
export function parseDsaAiReport(reportText: string): ParsedDsaAiReport {
  if (!reportText || !reportText.trim()) {
    return { aiScore: null, improveItems: [], improveNext: '', found: false };
  }

  const lines = reportText.split(/\r?\n/);
  let aiScore: number | null = null;
  const rawBullets: string[] = [];

  let inImproveSection = false;

  for (const line of lines) {
    const trimmed = line.trim();
    const normalized = stripLineMarkdownDecorators(trimmed);

    // Detect SCORE line if not found yet
    if (aiScore === null) {
      const scoreMatch =
        /^score\s*[:-]\s*(\d+(?:\.\d+)?)\s*(?:\/\s*10|out\s+of\s+10)?\b/i.exec(normalized);
      if (scoreMatch) {
        const parsed = Number(scoreMatch[1]);
        if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 10) {
          aiScore = Math.round(parsed * 10) / 10;
        }
      }
    }

    // Check section header transitions
    const improveHeaderMatch = /^improve[_\s]+next\s*[:-]?(.*)$/i.exec(normalized);
    if (improveHeaderMatch) {
      inImproveSection = true;
      const inlineText = cleanBulletText(improveHeaderMatch[1] ?? '');
      if (inlineText) {
        rawBullets.push(inlineText);
      }
      continue;
    }

    if (inImproveSection) {
      if (!trimmed) {
        continue;
      }

      // Stop if another structured section heading starts
      const isNextSection =
        /^(score|approach|complexity|missed|clarity|drill|verdict|summary|notes)\s*[:-]/i.test(
          normalized
        ) || /^#{1,6}\s+/.test(trimmed);
      if (isNextSection) {
        inImproveSection = false;
        continue;
      }

      const isBullet = /^(?:[-*•+]|\d+[.)])\s+/.test(trimmed);
      if (isBullet) {
        const text = cleanBulletText(trimmed);
        if (text) rawBullets.push(text);
      } else {
        // Non-bullet paragraph after blank or closing remark ends bullet collection
        // unless zero bullets collected yet and line looks like a single item without marker
        if (rawBullets.length === 0) {
          const text = cleanBulletText(trimmed);
          if (text) rawBullets.push(text);
        } else {
          inImproveSection = false;
        }
      }
    }
  }

  const improveItems: DsaImproveItem[] = rawBullets.map((text, idx) => ({
    id: `${createDsaEntryId()}-${idx}`,
    text,
    done: false,
  }));

  const improveNext = improveItems.map((item) => `- ${item.text}`).join('\n');

  return {
    aiScore,
    improveItems,
    improveNext,
    found: aiScore !== null || improveItems.length > 0,
  };
}
