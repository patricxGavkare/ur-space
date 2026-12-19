import {
  createDailyChecklistId,
  type DailyChecklistStore,
  type DayList,
  type DayTask,
} from '../types/dailyChecklist';

const MONTHS_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

export function formatLocalDateKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function shiftDateKey(dateKey: string, deltaDays: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!m) return dateKey;
  const utc = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + deltaDays);
  const dt = new Date(utc);
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

/**
 * Returns local YYYY-MM-DD shifted by `dayStartHour` (0..6):
 * e.g. with dayStartHour=4, 02:00 local time still counts as yesterday.
 */
export function getEffectiveDateKey(now: Date = new Date(), dayStartHour = 0): string {
  const clampedHour = Number.isFinite(dayStartHour)
    ? Math.max(0, Math.min(6, Math.round(dayStartHour)))
    : 0;
  const calendarKey = formatLocalDateKey(now);
  if (clampedHour > 0 && now.getHours() < clampedHour) {
    return shiftDateKey(calendarKey, -1);
  }
  return calendarKey;
}

/** Returns 0 (Sun) - 6 (Sat) for a YYYY-MM-DD string, independent of DST. */
export function getWeekdayFromDateKey(dateKey: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!m) return 0;
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay();
}

/** Formats "2026-12-19" -> "19 Dec". */
export function formatChecklistHeadingDate(dateKey: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!m) return dateKey;
  const monthIdx = Number(m[2]) - 1;
  const day = Number(m[3]);
  const monthName = MONTHS_SHORT[monthIdx] ?? m[2];
  return `${day} ${monthName}`;
}

export interface EnsureDayResult {
  store: DailyChecklistStore;
  created: boolean;
  dateKey: string;
  carriedCount: number;
}

/**
 * Creates a DayList for `dateKey` (or today's effective date) if it does not already exist.
 * Never back-fills skipped days. If `settings.carryOver` is enabled, moves unfinished one-off
 * tasks from the most recent earlier existing day into the newly created day with `carried: true`.
 */
export function ensureDay(
  store: DailyChecklistStore,
  dateKey?: string,
  now: Date = new Date()
): EnsureDayResult {
  const targetDate =
    dateKey && /^\d{4}-\d{2}-\d{2}$/.test(dateKey)
      ? dateKey
      : getEffectiveDateKey(now, store.settings.dayStartHour);

  if (store.days[targetDate]) {
    return {
      store,
      created: false,
      dateKey: targetDate,
      carriedCount: 0,
    };
  }

  const weekday = getWeekdayFromDateKey(targetDate);
  const templateTasks: DayTask[] = store.template
    .filter((tpl) => tpl.weekdays.includes(weekday))
    .map((tpl) => ({
      id: createDailyChecklistId('dt'),
      templateId: tpl.id,
      text: tpl.text,
      done: false,
      doneBy: null,
      oneOff: false,
      manualOverride: false,
    }));

  const nextDays: Record<string, DayList> = { ...store.days };
  let carriedTasks: DayTask[] = [];

  if (store.settings.carryOver) {
    const prevKey = Object.keys(store.days)
      .filter((k) => k < targetDate)
      .sort()
      .pop();

    if (prevKey) {
      const prevDay = store.days[prevKey];
      const toMove = prevDay.tasks.filter((t) => t.oneOff && !t.done);
      if (toMove.length > 0) {
        carriedTasks = toMove.map((t) => ({
          ...t,
          id: createDailyChecklistId('dt'),
          done: false,
          doneBy: null,
          oneOff: true,
          manualOverride: false,
          carried: true,
        }));
        nextDays[prevKey] = {
          ...prevDay,
          tasks: prevDay.tasks.filter((t) => !(t.oneOff && !t.done)),
          updatedAt: new Date().toISOString(),
        };
      }
    }
  }

  nextDays[targetDate] = {
    date: targetDate,
    tasks: [...templateTasks, ...carriedTasks],
    updatedAt: new Date().toISOString(),
  };

  return {
    store: {
      ...store,
      days: nextDays,
    },
    created: true,
    dateKey: targetDate,
    carriedCount: carriedTasks.length,
  };
}
