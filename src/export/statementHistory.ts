import { extractHabitDataFromWorkspaces } from '../services/fullBackup';
import { loadJournalStoreAsync } from '../services/journalStorage';
import { loadSleepStoreAsync } from '../services/sleepStorage';
import type { WorkspaceStore } from '../types/canvas';
import { formatLocalDateKey, isEntryLogged } from '../utils/journalAnalytics';
import { isSleepEntryLogged } from '../utils/sleepAnalytics';
import type { Statement } from './statementData';

const EXPORTED_MONTHS_KEY = 'ur_space_statement_exported_months_v1';
const REMINDER_DISABLED_KEY = 'ur_space_statement_reminder_disabled_v1';
const EXPORT_HISTORY_KEY = 'ur_space_statement_export_history_v1';
const MAX_EXPORT_HISTORY = 10;

export interface StatementExportHistoryItem {
  id: string;
  statementId: string;
  format: string;
  rangeLabel: string;
  from: string;
  to: string;
  exportedAt: string;
  path?: string | null;
}

export function loadStatementExportHistory(): StatementExportHistoryItem[] {
  try {
    const raw = localStorage.getItem(EXPORT_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (x): x is StatementExportHistoryItem =>
          Boolean(x && typeof x === 'object' && typeof (x as StatementExportHistoryItem).format === 'string')
      )
      .slice(0, MAX_EXPORT_HISTORY);
  } catch {
    return [];
  }
}

export function recordStatementExportHistory(
  entries: Array<Omit<StatementExportHistoryItem, 'id'>>
): StatementExportHistoryItem[] {
  if (entries.length === 0) return loadStatementExportHistory();
  try {
    const existing = loadStatementExportHistory();
    const stamped: StatementExportHistoryItem[] = entries.map((e, idx) => ({
      ...e,
      id: `${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
    }));
    const next = [...stamped, ...existing].slice(0, MAX_EXPORT_HISTORY);
    localStorage.setItem(EXPORT_HISTORY_KEY, JSON.stringify(next));
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('ur-space:export-history-updated'));
    }
    return next;
  } catch {
    return [];
  }
}

export interface PreviousMonthInfo {
  monthKey: string; // YYYY-MM
  from: string; // YYYY-MM-01
  to: string; // YYYY-MM-DD (last day of prev month)
  label: string; // e.g. Nov 2026
}

export function getPreviousCalendarMonthInfo(now: Date = new Date()): PreviousMonthInfo {
  const start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const end = new Date(now.getFullYear(), now.getMonth(), 0);
  const monthKey = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}`;
  return {
    monthKey,
    from: formatLocalDateKey(start),
    to: formatLocalDateKey(end),
    label: start.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }),
  };
}

export function isMonthEndReminderDisabled(): boolean {
  try {
    return localStorage.getItem(REMINDER_DISABLED_KEY) === '1';
  } catch {
    return false;
  }
}

export function disableMonthEndReminder(): void {
  try {
    localStorage.setItem(REMINDER_DISABLED_KEY, '1');
  } catch {
    // Ignore storage errors
  }
}

export function getExportedStatementMonths(): string[] {
  try {
    const raw = localStorage.getItem(EXPORTED_MONTHS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function markMonthsExportedFromStatement(statement: Statement): void {
  try {
    const existing = new Set(getExportedStatementMonths());
    const startYear = Number(statement.period.from.slice(0, 4));
    const startMonth = Number(statement.period.from.slice(5, 7));
    const endYear = Number(statement.period.to.slice(0, 4));
    const endMonth = Number(statement.period.to.slice(5, 7));

    if (!startYear || !startMonth || !endYear || !endMonth) return;

    let y = startYear;
    let m = startMonth;
    while (y < endYear || (y === endYear && m <= endMonth)) {
      const mKey = `${y}-${String(m).padStart(2, '0')}`;
      const mStart = `${mKey}-01`;
      const mEnd = formatLocalDateKey(new Date(y, m, 0));
      if (statement.period.from <= mStart && statement.period.to >= mEnd) {
        existing.add(mKey);
      }
      m += 1;
      if (m > 12) {
        m = 1;
        y += 1;
      }
    }

    localStorage.setItem(EXPORTED_MONTHS_KEY, JSON.stringify(Array.from(existing).sort()));
  } catch {
    // Ignore storage errors
  }
}

export async function checkPreviousMonthStatementReminder(
  workspaceStore: WorkspaceStore,
  now: Date = new Date()
): Promise<PreviousMonthInfo | null> {
  if (isMonthEndReminderDisabled()) return null;

  const prev = getPreviousCalendarMonthInfo(now);
  const exported = getExportedStatementMonths();
  if (exported.includes(prev.monthKey)) return null;

  const [sleepRes, journalRes] = await Promise.all([
    loadSleepStoreAsync(),
    loadJournalStoreAsync(),
  ]);

  let hasLoggedDay = false;

  if (sleepRes && 'store' in sleepRes) {
    for (const [k, entry] of Object.entries(sleepRes.store.entries)) {
      if (k >= prev.from && k <= prev.to && isSleepEntryLogged(entry)) {
        hasLoggedDay = true;
        break;
      }
    }
  }

  if (!hasLoggedDay && journalRes && 'store' in journalRes) {
    for (const [k, entry] of Object.entries(journalRes.store.entries)) {
      if (k >= prev.from && k <= prev.to && isEntryLogged(entry)) {
        hasLoggedDay = true;
        break;
      }
    }
  }

  if (!hasLoggedDay) {
    const habitTrackers = extractHabitDataFromWorkspaces(workspaceStore);
    outer: for (const tracker of habitTrackers) {
      for (const h of tracker.habits) {
        for (const [k, v] of Object.entries(h.days ?? {})) {
          if (v && k >= prev.from && k <= prev.to) {
            hasLoggedDay = true;
            break outer;
          }
        }
        for (const [k, v] of Object.entries(h.counts ?? {})) {
          if ((v ?? 0) > 0 && k >= prev.from && k <= prev.to) {
            hasLoggedDay = true;
            break outer;
          }
        }
        for (const [k, v] of Object.entries(h.frozenDays ?? {})) {
          if (v && k >= prev.from && k <= prev.to) {
            hasLoggedDay = true;
            break outer;
          }
        }
      }
    }
  }

  return hasLoggedDay ? prev : null;
}
