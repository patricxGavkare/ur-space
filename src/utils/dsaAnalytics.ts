import {
  createDsaEntryId,
  type DsaImproveItem,
} from '../types/dsa';

export interface ParsedDsaAiReport {
  aiScore: number | null;
  improveItems: DsaImproveItem[];
  improveNext: string;
  found: boolean;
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
