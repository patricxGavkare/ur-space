import type { Node } from '@xyflow/react';
import type { GeneratedWorkspacePlan, StickyColor } from '../types/canvas';
import { getJournalSummaryCounts } from './journalStorage';
import { getSleepSummaryCounts } from './sleepStorage';
import { getDsaSummaryCounts } from './dsaStorage';

let cachedModelName: string | null = null;

async function fetchWithTimeout(
  url: string,
  init: RequestInit | undefined,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (controller.signal.aborted) {
      throw new Error('Gemini request timed out. Check your internet connection and try again.');
    }
    throw err;
  } finally {
    globalThis.clearTimeout(timer);
  }
}

async function discoverSupportedModel(apiKey: string): Promise<string> {
  if (cachedModelName) return cachedModelName;

  try {
    const listRes = await fetchWithTimeout(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`,
      undefined,
      12_000
    );
    if (listRes.ok) {
      const data = await listRes.json();
      const models = Array.isArray(data.models) ? data.models : [];

      const generateModels = models.filter(
        (m: { supportedGenerationMethods?: string[]; name?: string }) =>
          Array.isArray(m.supportedGenerationMethods) &&
          m.supportedGenerationMethods.includes('generateContent')
      );

      const preferred =
        generateModels.find(
          (m: { name: string }) =>
            m.name.includes('flash') && !m.name.includes('vision') && !m.name.includes('embedding')
        ) ||
        generateModels.find((m: { name: string }) => m.name.includes('gemini')) ||
        generateModels[0];

      if (preferred?.name) {
        const name = String(preferred.name).replace(/^models\//, '');
        cachedModelName = name;
        return name;
      }
    }
  } catch (err) {
    console.warn('[UR_SPACE] Model discovery fallback triggered:', err);
  }

  return 'gemini-2.5-flash';
}

async function callGemini(
  promptText: string,
  apiKey: string,
  options?: { jsonMode?: boolean; maxOutputTokens?: number }
): Promise<string> {
  if (!apiKey) {
    throw new Error('Please enter your Gemini API Key in settings.');
  }

  const autoModel = await discoverSupportedModel(apiKey);
  const candidateList = Array.from(
    new Set([autoModel, 'gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-1.5-flash-latest'])
  );

  let lastError = '';

  for (const model of candidateList) {
    try {
      const cleanModel = model.replace(/^models\//, '');
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${cleanModel}:generateContent?key=${encodeURIComponent(apiKey)}`;

      const generationConfig: Record<string, unknown> = {
        temperature: options?.jsonMode ? 0.4 : 0.7,
        maxOutputTokens: options?.maxOutputTokens ?? 1200,
      };
      if (options?.jsonMode) {
        generationConfig.responseMimeType = 'application/json';
      }

      const response = await fetchWithTimeout(
        url,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: promptText }] }],
            generationConfig,
          }),
        },
        35_000
      );

      if (response.ok) {
        const data = await response.json();
        const candidate = data.candidates?.[0]?.content?.parts?.[0]?.text;
        if (candidate) {
          cachedModelName = cleanModel;
          return candidate;
        }
      } else {
        const errData = await response.json().catch(() => ({}));
        lastError = errData?.error?.message || response.statusText;
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  throw new Error(lastError || 'Failed to reach Gemini API. Please check your API key.');
}

export function summarizeCanvasForPrompt(nodes: Node[]): string {
  return JSON.stringify(
    nodes.map((n) => {
      if (n.type === 'sketch') {
        const d = n.data as { title?: string; strokes?: unknown[]; canvasW?: number; canvasH?: number };
        return {
          id: n.id,
          type: n.type,
          parentId: n.parentId,
          data: {
            title: d.title || 'Sketch',
            strokeCount: Array.isArray(d.strokes) ? d.strokes.length : 0,
            canvasW: d.canvasW || 900,
            canvasH: d.canvasH || 560,
          },
        };
      }
      if (n.type === 'journal') {
        // Privacy: NEVER include journal answers, entry dates, or personal text in Gemini prompts.
        const counts = getJournalSummaryCounts();
        return {
          id: n.id,
          type: n.type,
          parentId: n.parentId,
          data: {
            title: 'Daily Journal',
            entryCount: counts.entryCount,
            questionCount: counts.questionCount,
            habitCount: counts.habitCount,
            pillarCount: counts.pillarCount,
          },
        };
      }
      if (n.type === 'sleep') {
        // Privacy: NEVER include personal sleep times or energy ratings in Gemini prompts.
        const counts = getSleepSummaryCounts();
        return {
          id: n.id,
          type: n.type,
          parentId: n.parentId,
          data: {
            title: 'Sleep & Energy',
            entryCount: counts.entryCount,
            goalMinutes: counts.goalMinutes,
          },
        };
      }
      if (n.type === 'dsa') {
        // Privacy: NEVER include DSA problem titles, URLs, notes, or AI reports in Gemini prompts.
        const counts = getDsaSummaryCounts();
        return {
          id: n.id,
          type: n.type,
          parentId: n.parentId,
          data: {
            title: 'DSA Journal',
            entryCount: counts.entryCount,
            dayCount: counts.dayCount,
            weeklyGoal: counts.weeklyGoal,
          },
        };
      }
      return {
        id: n.id,
        type: n.type,
        parentId: n.parentId,
        data: n.data,
      };
    })
  );
}

export async function askGemini(
  prompt: string,
  canvasContext: string,
  apiKey: string
): Promise<string> {
  const fullPrompt = `You are the AI Co-Pilot for "UR_SPACE" — an infinite visual workspace for students and developers.
You assist the user with organizing their studies, coding, tasks, and notes on their canvas.

Current Canvas State (JSON):
${canvasContext}

Instructions:
- Be concise, structured, and directly useful.
- Reference actual card titles, tasks, or notes from the canvas when relevant.
- Do not invent files or completed tasks that are not in the canvas state.

User Request:
${prompt}`;

  return callGemini(fullPrompt, apiKey, { jsonMode: false, maxOutputTokens: 1000 });
}

function createPromptDerivedFallbackPlan(userPrompt: string): GeneratedWorkspacePlan {
  const cleaned = userPrompt
    .replace(/^(generate|create|setup|build|make|plan)\s+(a|an|my|the)?\s*/i, '')
    .trim();
  const topic = cleaned ? cleaned.slice(0, 48) : 'Study Workspace';
  const titleCaseTopic = topic.charAt(0).toUpperCase() + topic.slice(1);

  return {
    zoneTitle: titleCaseTopic,
    notes: [
      {
        title: `${titleCaseTopic} — Core Concepts`,
        content: `• Key definitions & mental models for ${titleCaseTopic}\n• High-priority formulas / patterns\n• Common pitfalls to avoid`,
        color: 'purple',
      },
      {
        title: 'Resources & References',
        content: `• Pin lecture PDFs or docs inside this zone\n• Link practice sheets or repositories`,
        color: 'blue',
      },
    ],
    todoTitle: `${titleCaseTopic} Checklist`,
    todoItems: [
      `Break ${titleCaseTopic} into 3 milestones`,
      'Review core notes & write summary',
      'Complete practice exercises / mock test',
    ],
    habitTitle: `${titleCaseTopic} Habits`,
    habits: [
      'Focused study block (45 min)',
      'Active recall / practice problems',
    ],
  };
}

function sanitizePlan(raw: unknown, fallbackPrompt: string): GeneratedWorkspacePlan {
  const validColors: StickyColor[] = ['yellow', 'blue', 'green', 'purple', 'pink'];
  const fallback = createPromptDerivedFallbackPlan(fallbackPrompt);
  if (!raw || typeof raw !== 'object') return fallback;

  const obj = raw as Record<string, unknown>;
  const zoneTitle = typeof obj.zoneTitle === 'string' && obj.zoneTitle.trim()
    ? obj.zoneTitle.trim()
    : fallback.zoneTitle;

  const notes = Array.isArray(obj.notes) && obj.notes.length > 0
    ? obj.notes.slice(0, 3).map((item, idx) => {
        const n = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
        const color = validColors.includes(n.color as StickyColor)
          ? (n.color as StickyColor)
          : validColors[idx % validColors.length];
        return {
          title: typeof n.title === 'string' && n.title.trim() ? n.title.trim() : `Note ${idx + 1}`,
          content: typeof n.content === 'string' ? n.content.trim() : '',
          color,
        };
      })
    : fallback.notes;

  const todoTitle = typeof obj.todoTitle === 'string' && obj.todoTitle.trim()
    ? obj.todoTitle.trim()
    : fallback.todoTitle;

  const todoItems = Array.isArray(obj.todoItems) && obj.todoItems.length > 0
    ? obj.todoItems.filter((t): t is string => typeof t === 'string' && t.trim().length > 0).slice(0, 6)
    : fallback.todoItems;

  const habitTitle = typeof obj.habitTitle === 'string' && obj.habitTitle.trim()
    ? obj.habitTitle.trim()
    : fallback.habitTitle;

  const habits = Array.isArray(obj.habits) && obj.habits.length > 0
    ? obj.habits.filter((h): h is string => typeof h === 'string' && h.trim().length > 0).slice(0, 4)
    : fallback.habits;

  return { zoneTitle, notes, todoTitle, todoItems, habitTitle, habits };
}

export async function generateWorkspacePlan(
  userPrompt: string,
  existingNodes: Node[],
  apiKey: string
): Promise<{ plan: GeneratedWorkspacePlan; usedGemini: boolean }> {
  if (!apiKey) {
    return {
      plan: createPromptDerivedFallbackPlan(userPrompt),
      usedGemini: false,
    };
  }

  const schemaPrompt = `Generate a structured study/productivity workspace plan for UR_SPACE based on the user's request.
User Request: "${userPrompt}"
Existing Canvas Summary: ${summarizeCanvasForPrompt(existingNodes)}

Return ONLY valid JSON matching this exact shape:
{
  "zoneTitle": "Short clear zone title",
  "notes": [
    {
      "title": "Sticky note title",
      "content": "Concise bullet points (3-5 lines) specific to the topic",
      "color": "yellow" | "blue" | "green" | "purple" | "pink"
    }
  ],
  "todoTitle": "Checklist title",
  "todoItems": ["Actionable task 1", "Actionable task 2", "Actionable task 3", "Actionable task 4"],
  "habitTitle": "Habit tracker title",
  "habits": ["Daily habit 1", "Daily habit 2"]
}

Rules:
- Provide 2 sticky notes tailored specifically to "${userPrompt}".
- Provide 3 to 5 specific, actionable todoItems.
- Provide 2 concise daily habits.`;

  const text = await callGemini(schemaPrompt, apiKey, { jsonMode: true, maxOutputTokens: 1200 });
  const cleanedJson = text.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
  const parsed = JSON.parse(cleanedJson);

  return {
    plan: sanitizePlan(parsed, userPrompt),
    usedGemini: true,
  };
}
