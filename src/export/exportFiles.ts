import { getElectronBridge } from '../services/storage';
import type { HabitItem } from '../types/canvas';
import {
  DEFAULT_JOURNAL_CONFIG,
  type JournalEntry,
  type JournalHabitVersion,
  type JournalStore,
} from '../types/journal';
import {
  DEFAULT_SLEEP_CONFIG,
  type SleepEntry,
  type SleepGoalVersion,
  type SleepStore,
} from '../types/sleep';
import { buildHabitMarkdownReport } from '../utils/habitAnalytics';
import {
  buildJournalMarkdownReport,
  type HabitCompletionStat,
  type HistoryReportData,
  type PillarFrequencyStat,
} from '../utils/journalAnalytics';
import {
  buildSleepMarkdownReport,
  formatDurationMinutes,
  formatSignedDurationMinutes,
  type SleepHistoryReportData,
} from '../utils/sleepAnalytics';
import type { Statement } from './statementData';
import {
  markMonthsExportedFromStatement,
  recordStatementExportHistory,
  type StatementExportHistoryItem,
} from './statementHistory';

export interface SelectedExportFormats {
  pdf: boolean;
  excel: boolean;
  csv: boolean;
  markdown: boolean;
}

export interface SaveOutcome {
  savedPaths: string[];
  browserDownloadedCount: number;
  cancelledCount: number;
}

function triggerBrowserDownload(filename: string, bytes: Uint8Array | string, mimeType: string): void {
  const blobPart: BlobPart =
    typeof bytes === 'string'
      ? bytes
      : new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength).slice();
  const blob = new Blob([blobPart], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function emitExportToast(message: string, targetPathToReveal?: string | null): void {
  if (typeof window === 'undefined') return;
  const bridge = getElectronBridge();
  const canReveal = Boolean(targetPathToReveal && bridge?.showItemInFolder);
  window.dispatchEvent(
    new CustomEvent('ur-space:toast', {
      detail: {
        message,
        actionLabel: canReveal ? 'Show in folder' : undefined,
        onAction: canReveal
          ? () => {
              if (targetPathToReveal) {
                void bridge?.showItemInFolder?.(targetPathToReveal);
              }
            }
          : undefined,
      },
    })
  );
}

function escapeCsvCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function toCsvText(headers: string[], rows: Array<Array<string | number | boolean | null | undefined>>): string {
  const lines = [headers.map(escapeCsvCell).join(',')];
  for (const row of rows) {
    lines.push(row.map(escapeCsvCell).join(','));
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

function formatMinutesAsHM(minutes: number | null | undefined, signed = false): string {
  if (minutes === null || minutes === undefined || !Number.isFinite(minutes)) return '';
  const rounded = Math.round(minutes);
  const sign = rounded < 0 ? '-' : signed && rounded > 0 ? '+' : '';
  const abs = Math.abs(rounded);
  const h = Math.floor(abs / 60);
  const m = String(abs % 60).padStart(2, '0');
  return `${sign}${h}:${m}`;
}

function escapeMarkdownTableCell(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

const MD_DSA_RESULT_LABELS: Record<string, string> = {
  alone: 'Solved alone',
  hint: 'Used hint',
  solution: 'Saw solution',
  failed: 'Failed',
};

function formatDeltaText(delta: number | null, unit = ''): string {
  if (delta === null) return '—';
  if (delta === 0) return `→ 0${unit}`;
  const arrow = delta > 0 ? '↑' : '↓';
  const sign = delta > 0 ? '+' : '';
  return `${arrow} ${sign}${delta}${unit}`;
}

export function buildStatementCsvFiles(
  statement: Statement
): Array<{ name: string; content: string }> {
  const files: Array<{ name: string; content: string }> = [];

  if (statement.include.sleep) {
    const sleepHeaders = [
      'date',
      'day',
      'status',
      'locked',
      'sleep_at',
      'wake_at',
      'asleep_minutes',
      'asleep_hm',
      'main_sleep_minutes',
      'main_sleep_hm',
      'in_bed_minutes',
      'in_bed_hm',
      'nap_minutes',
      'nap_hm',
      'goal_minutes',
      'goal_hm',
      'deficit_surplus_minutes',
      'deficit_surplus_hm',
      'cumulative_sleep_debt_minutes',
      'cumulative_sleep_debt_hm',
      'avg_energy',
      'score_v2',
      'late_caffeine',
      'screens_before_bed',
      'late_workout',
      'heavy_late_meal',
      ...(statement.shareSafe ? [] : ['custom_trigger']),
    ];

    const sleepRows = statement.dailyRows.map((row) => {
      const s = row.sleep;
      const runDebt = row.runningSleepDebtMinutes;
      const base: Array<string | number | boolean | null | undefined> = [
        row.date,
        row.dayOfWeek,
        row.status,
        row.locked ? 'true' : 'false',
        s?.sleepAt ?? '',
        s?.wakeAt ?? '',
        s ? s.totalMinutes : '',
        s ? formatMinutesAsHM(s.totalMinutes) : '',
        s ? s.mainSleepMinutes : '',
        s ? formatMinutesAsHM(s.mainSleepMinutes) : '',
        s ? s.timeInBedMinutes : '',
        s ? formatMinutesAsHM(s.timeInBedMinutes) : '',
        s ? s.napMinutes : '',
        s ? formatMinutesAsHM(s.napMinutes) : '',
        s ? s.goalMinutes : '',
        s ? formatMinutesAsHM(s.goalMinutes) : '',
        s ? s.deficitMinutes : '',
        s ? formatMinutesAsHM(s.deficitMinutes, true) : '',
        runDebt ?? '',
        formatMinutesAsHM(runDebt),
        s ? s.avgEnergy : '',
        s ? s.score : '',
        s ? (s.triggers.lateCaffeine ? 'true' : 'false') : '',
        s ? (s.triggers.screensBeforeBed ? 'true' : 'false') : '',
        s ? (s.triggers.lateWorkout ? 'true' : 'false') : '',
        s ? (s.triggers.heavyLateMeal ? 'true' : 'false') : '',
      ];
      if (!statement.shareSafe) {
        base.push(s ? s.customTrigger : '');
      }
      return base;
    });

    files.push({
      name: 'sleep.csv',
      content: toCsvText(sleepHeaders, sleepRows),
    });
  }

  if (statement.include.journal) {
    const questionCols = statement.shareSafe ? [] : statement.journalQuestions;
    const journalHeaders = [
      'date',
      'day',
      'status',
      'locked',
      'pillars_done',
      'pillars_total',
      'ticked_pillars',
      'habits_done',
      'habits_total',
      'answers_count',
      ...questionCols.map((q) => q.title),
    ];

    const journalRows = statement.dailyRows.map((row) => {
      const j = row.journal;
      const base: Array<string | number | boolean | null | undefined> = [
        row.date,
        row.dayOfWeek,
        row.status,
        row.locked ? 'true' : 'false',
        j ? j.pillarsDone : '',
        j ? j.pillarsTotal : '',
        j ? j.pillarNames.join('; ') : '',
        j ? j.habitsDone : '',
        j ? j.habitsTotal : '',
        j ? j.answersCount : '',
      ];
      if (!statement.shareSafe) {
        for (const q of questionCols) {
          base.push(j ? (j.answers[q.id] ?? '') : '');
        }
      }
      return base;
    });

    files.push({
      name: 'journal.csv',
      content: toCsvText(journalHeaders, journalRows),
    });
  }

  if (statement.include.habits) {
    const multiTracker = new Set(statement.habitColumns.map((c) => c.trackerId)).size > 1;
    const habitHeaders = [
      'date',
      'day',
      'status',
      'done_count',
      'due_count',
      'partial_count',
      'frozen_count',
      'completion_pct',
      ...statement.habitColumns.map((c) =>
        multiTracker ? `${c.trackerTitle}: ${c.habitName}` : c.habitName
      ),
      ...(statement.shareSafe ? [] : ['notes']),
    ];

    const habitRows = statement.dailyRows.map((row) => {
      const h = row.habits;
      const pct = h && h.dueCount > 0 ? Math.round((h.doneCount / h.dueCount) * 100) : '';
      const base: Array<string | number | boolean | null | undefined> = [
        row.date,
        row.dayOfWeek,
        row.status,
        h ? h.doneCount : '',
        h ? h.dueCount : '',
        h ? h.partialCount : '',
        h ? h.frozenCount : '',
        pct,
      ];
      for (const col of statement.habitColumns) {
        if (!h) {
          base.push('');
        } else {
          const st = h.statuses[col.key] ?? '';
          const cnt = h.counts[col.key] ?? 0;
          base.push(st === 'partial' ? `partial (${cnt}/${col.targetCount})` : st);
        }
      }
      if (!statement.shareSafe) {
        const noteParts = h
          ? Object.entries(h.notes)
              .map(([k, v]) => (v ? `${k}: ${v}` : ''))
              .filter(Boolean)
          : [];
        base.push(noteParts.join(' | '));
      }
      return base;
    });

    files.push({
      name: 'habits.csv',
      content: toCsvText(habitHeaders, habitRows),
    });
  }

  if (statement.include.dsa) {
    const dsaHeaders = [
      'date',
      'lc_number',
      'title',
      'difficulty',
      'topics',
      'attempt_type',
      'result',
      'minutes',
      'confidence',
      'claimed_time',
      'claimed_space',
      'mistake_tags',
      'ai_tool',
      'ai_score',
      'applied_previous',
      'improve_items_done',
      'improve_items_total',
      ...(statement.shareSafe
        ? []
        : ['url', 'audio_file_path', 'improve_next', 'improve_items', 'ai_report', 'notes']),
    ];

    const dsaRows = statement.dsa.entries.map((e) => {
      const base: Array<string | number | boolean | null | undefined> = [
        e.date,
        e.lcNumber ?? '',
        e.title,
        e.difficulty ?? '',
        e.topics.join('; '),
        e.attemptType,
        e.result ?? '',
        e.minutes ?? '',
        e.confidence ?? '',
        e.claimedTime,
        e.claimedSpace,
        e.mistakeTags.join('; '),
        e.aiTool ?? '',
        e.aiScore ?? '',
        e.appliedPrevious ?? '',
        e.improveDoneCount,
        e.improveTotalCount,
      ];
      if (!statement.shareSafe) {
        const checklistText = e.improveItems
          .map((item) => `${item.done ? '[x]' : '[ ]'} ${item.text}`)
          .join('\n');
        base.push(e.url, e.audioFilePath, e.improveNext, checklistText, e.aiReport, e.notes);
      }
      return base;
    });

    files.push({
      name: 'dsa.csv',
      content: toCsvText(dsaHeaders, dsaRows),
    });
  }

  if (statement.include.dailyChecklist) {
    const dcHeaders = [
      'date',
      'done_count',
      'total_count',
      'completion_pct',
      'auto_completed',
      'carried_tasks',
      ...(statement.shareSafe ? [] : ['completed_tasks', 'missed_tasks']),
    ];

    const dcRows = statement.dailyChecklist.days.map((d) => {
      const base: Array<string | number | boolean | null | undefined> = [
        d.date,
        d.doneCount,
        d.totalCount,
        d.pct,
        d.autoCount,
        d.carriedCount,
      ];
      if (!statement.shareSafe) {
        base.push(d.completedTexts.join('; '), d.missedTexts.join('; '));
      }
      return base;
    });

    files.push({
      name: 'daily_checklist.csv',
      content: toCsvText(dcHeaders, dcRows),
    });
  }

  return files;
}

export function buildStatementMarkdown(statement: Statement): string {
  const lines: string[] = [];
  lines.push(`# UR_SPACE Personal Report`);
  lines.push('');
  lines.push(`- **Name:** ${statement.holderName}`);
  lines.push(`- **Report ID:** \`${statement.statementId}\``);
  lines.push(
    `- **Period:** ${statement.period.label} (${statement.period.totalDays} days · ${statement.period.loggedDays} logged · ${statement.period.emptyDays} empty)`
  );
  lines.push(
    `- **Previous Period Comparison:** ${statement.comparison.previousFrom} to ${statement.comparison.previousTo}`
  );
  lines.push(`- **Generated At:** ${statement.generatedAt}`);
  if (statement.shareSafe) {
    lines.push(`- **Privacy Mode:** Share-safe (numbers only, all free text removed)`);
  }
  lines.push('');

  lines.push(`## Start & End of Period`);
  lines.push('');
  lines.push(`| Metric | Start of period (${statement.period.from}) | End of period (${statement.period.to}) |`);
  lines.push(`| --- | --- | --- |`);
  if (statement.include.sleep) {
    lines.push(
      `| Cumulative Sleep Debt | ${formatDurationMinutes(statement.opening.sleepDebtMinutes)} | ${formatDurationMinutes(statement.closing.sleepDebtMinutes)} |`
    );
  }
  if (statement.include.journal) {
    lines.push(
      `| Journal Streak | ${statement.opening.journalStreakDays}d | ${statement.closing.journalStreakDays}d |`
    );
  }
  lines.push('');

  lines.push(`## Period Highlights`);
  lines.push('');
  lines.push(
    `- **Best Week:** ${statement.highlights.bestWeek ? `${statement.highlights.bestWeek.label} (${statement.highlights.bestWeek.metricLabel})` : 'N/A'}`
  );
  lines.push(
    `- **Longest Streak (in period):** ${statement.highlights.longestStreak ? `${statement.highlights.longestStreak.days}d (${statement.highlights.longestStreak.from} to ${statement.highlights.longestStreak.to})` : 'N/A'}`
  );
  lines.push(
    `- **Worst Sleep Night:** ${statement.highlights.worstSleepNight ? `${statement.highlights.worstSleepNight.date} (Score ${statement.highlights.worstSleepNight.score}/100, ${formatDurationMinutes(statement.highlights.worstSleepNight.totalMinutes)})` : 'N/A'}`
  );
  lines.push(
    `- **Most Regular Week:** ${statement.highlights.mostRegularWeek ? `${statement.highlights.mostRegularWeek.label} (±${statement.highlights.mostRegularWeek.avgShiftMinutes}m avg shift)` : 'N/A'}`
  );
  lines.push('');

  if (
    statement.include.sleep ||
    statement.include.journal ||
    statement.include.habits ||
    statement.include.dsa ||
    statement.include.dailyChecklist
  ) {
    lines.push(`## Period vs Previous Period Deltas`);
    lines.push('');
    lines.push(`| Metric | Current | Previous | Change |`);
    lines.push(`| --- | --- | --- | --- |`);
    if (statement.include.sleep) {
      const s = statement.comparison.sleep;
      lines.push(
        `| Avg Sleep Score | ${s.avgScore.current ?? '—'} | ${s.avgScore.previous ?? '—'} | ${formatDeltaText(s.avgScore.delta)} |`
      );
      lines.push(
        `| Avg Asleep | ${s.avgAsleepMinutes.current !== null ? formatDurationMinutes(s.avgAsleepMinutes.current) : '—'} | ${s.avgAsleepMinutes.previous !== null ? formatDurationMinutes(s.avgAsleepMinutes.previous) : '—'} | ${s.avgAsleepMinutes.delta !== null ? formatSignedDurationMinutes(s.avgAsleepMinutes.delta) : '—'} |`
      );
      lines.push(
        `| Avg Energy | ${s.avgEnergy.current ?? '—'} | ${s.avgEnergy.previous ?? '—'} | ${formatDeltaText(s.avgEnergy.delta)} |`
      );
    }
    if (statement.include.journal) {
      const j = statement.comparison.journal;
      lines.push(
        `| Avg Pillars Done | ${j.avgPillarsDone.current ?? '—'} | ${j.avgPillarsDone.previous ?? '—'} | ${formatDeltaText(j.avgPillarsDone.delta)} |`
      );
      lines.push(
        `| Journal Consistency | ${j.consistencyPct.current ?? '—'}% | ${j.consistencyPct.previous ?? '—'}% | ${formatDeltaText(j.consistencyPct.delta, '%')} |`
      );
    }
    if (statement.include.habits) {
      const h = statement.comparison.habits;
      lines.push(
        `| Habit Completion | ${h.overallCompletionPct.current ?? '—'}% | ${h.overallCompletionPct.previous ?? '—'}% | ${formatDeltaText(h.overallCompletionPct.delta, '%')} |`
      );
    }
    if (statement.include.dsa) {
      const d = statement.comparison.dsa;
      lines.push(
        `| DSA Problems | ${d.problems.current ?? '—'} | ${d.problems.previous ?? '—'} | ${formatDeltaText(d.problems.delta)} |`
      );
      lines.push(
        `| DSA Avg Confidence | ${d.avgConfidence.current ?? '—'} | ${d.avgConfidence.previous ?? '—'} | ${formatDeltaText(d.avgConfidence.delta)} |`
      );
      lines.push(
        `| DSA Avg AI Score | ${d.avgAiScore.current ?? '—'} | ${d.avgAiScore.previous ?? '—'} | ${formatDeltaText(d.avgAiScore.delta)} |`
      );
    }
    if (statement.include.dailyChecklist) {
      const dc = statement.comparison.dailyChecklist;
      lines.push(
        `| Daily Checklist Completion | ${dc.avgCompletionPct.current !== null ? `${dc.avgCompletionPct.current}%` : '—'} | ${dc.avgCompletionPct.previous !== null ? `${dc.avgCompletionPct.previous}%` : '—'} | ${formatDeltaText(dc.avgCompletionPct.delta, '%')} |`
      );
    }
    lines.push('');
  }

  lines.push(`## Daily Log`);
  lines.push('');
  const cols = ['Date', 'Status'];
  if (statement.include.sleep) cols.push('Sleep', 'Score', 'Energy', 'Sleep Debt (cumulative)');
  if (statement.include.journal) cols.push('Pillars', 'Habits');
  if (statement.include.habits) cols.push('Tracker Done');
  if (statement.include.dsa) cols.push('DSA');
  if (statement.include.dailyChecklist) cols.push('Checklist');
  lines.push(`| ${cols.join(' | ')} |`);
  lines.push(`| ${cols.map(() => '---').join(' | ')} |`);

  for (const row of statement.dailyRows) {
    const vals: string[] = [`${row.date} (${row.dayOfWeek})`, row.status];
    if (statement.include.sleep) {
      vals.push(
        row.sleep ? formatDurationMinutes(row.sleep.totalMinutes) : '—',
        row.sleep ? `${row.sleep.score}/100` : '—',
        row.sleep ? `${row.sleep.avgEnergy}/10` : '—',
        row.runningSleepDebtMinutes !== null ? formatDurationMinutes(row.runningSleepDebtMinutes) : '—'
      );
    }
    if (statement.include.journal) {
      vals.push(
        row.journal ? `${row.journal.pillarsDone}/${row.journal.pillarsTotal}` : '—',
        row.journal ? `${row.journal.habitsDone}/${row.journal.habitsTotal}` : '—'
      );
    }
    if (statement.include.habits) {
      vals.push(row.habits ? `${row.habits.doneCount}/${row.habits.dueCount}` : '—');
    }
    if (statement.include.dsa) {
      vals.push(row.dsa ? `${row.dsa.problemsCount} (${row.dsa.minutes}m)` : '—');
    }
    if (statement.include.dailyChecklist) {
      vals.push(
        row.dailyChecklist
          ? `${row.dailyChecklist.doneCount}/${row.dailyChecklist.totalCount} (${row.dailyChecklist.pct}%)`
          : '—'
      );
    }
    lines.push(`| ${vals.join(' | ')} |`);
  }
  lines.push('');

  // Reuse existing analytics Markdown builders strictly through this Statement object
  if (statement.include.sleep) {
    const sleepEntriesMap: Record<string, SleepEntry> = {};
    const goalVersions: SleepGoalVersion[] = [];
    const loggedEntries: SleepEntry[] = [];

    for (const row of statement.dailyRows) {
      if (!row.sleep) continue;
      goalVersions.push({ effectiveFrom: row.date, goalMinutes: row.sleep.goalMinutes });
      const reconstructed: SleepEntry = {
        date: row.date,
        sleepAt: row.sleep.sleepAt,
        wakeAt: row.sleep.wakeAt,
        napEnabled: row.sleep.napEnabled,
        napStart: '13:00',
        napEnd: row.sleep.napEnabled
          ? `${String(13 + Math.floor(row.sleep.napMinutes / 60)).padStart(2, '0')}:${String(row.sleep.napMinutes % 60).padStart(2, '0')}`
          : '13:45',
        energy: { ...row.sleep.energy },
        sleepLatencyMinutes: row.sleep.latencyMinutes,
        nightWakeCount: row.sleep.nightWakeCount,
        nightAwakeMinutes: row.sleep.nightAwakeMinutes,
        restedRating: row.sleep.restedRating,
        triggers: { ...row.sleep.triggers },
        customTrigger: statement.shareSafe ? '' : row.sleep.customTrigger,
        locked: row.sleep.locked,
        updatedAt: statement.generatedAt,
      };
      sleepEntriesMap[row.date] = reconstructed;
      loggedEntries.push(reconstructed);
    }

    const scopedSleepStore: SleepStore = {
      config: {
        ...DEFAULT_SLEEP_CONFIG,
        goalMinutes: statement.sleepGoalMinutes,
        ...(goalVersions.length > 0 ? { goalVersions } : {}),
      },
      entries: sleepEntriesMap,
    };

    const sleepReport: SleepHistoryReportData = {
      range: 'all',
      rangeStartKey: statement.period.from,
      rangeEndKey: statement.period.to,
      totalDaysInRange: statement.period.totalDays,
      loggedCount: statement.totals.sleep.loggedDays,
      currentStreak: statement.totals.sleep.currentStreak,
      longestStreak: statement.totals.sleep.longestStreak,
      consistencyPct: statement.totals.sleep.consistencyPct,
      avgSleepMinutes: statement.totals.sleep.avgAsleepMinutes ?? 0,
      avgEnergy: statement.totals.sleep.avgEnergy ?? 0,
      avgScore: statement.totals.sleep.avgScore ?? 0,
      sevenDayDebt: {
        debtMinutes: statement.closing.sevenDaySleepDebtMinutes,
        loggedDays: Math.min(7, statement.totals.sleep.loggedDays),
        isCapped: statement.closing.sevenDaySleepDebtMinutes >= 900,
        capMinutes: 900,
      },
      socialJetlagMinutes: statement.totals.sleep.socialJetlagMinutes,
      chart14Days: [],
      loggedEntries: [...loggedEntries].reverse(),
    };

    lines.push(buildSleepMarkdownReport(sleepReport, scopedSleepStore));
    lines.push('');
  }

  if (statement.include.journal) {
    const jEntriesMap: Record<string, JournalEntry> = {};
    const jLoggedEntries: JournalEntry[] = [];
    const habitVersions: JournalHabitVersion[] = [];
    const habitCounts = new Map<string, { name: string; done: number; total: number }>();

    for (const row of statement.dailyRows) {
      if (!row.journal) continue;
      if (row.journal.habitConfigs.length > 0) {
        habitVersions.push({ effectiveFrom: row.date, habits: row.journal.habitConfigs });
      }
      const pillarsMap: Record<string, boolean> = {};
      for (const pid of row.journal.pillarIds) pillarsMap[pid] = true;

      for (const hc of row.journal.habitConfigs) {
        const cur = habitCounts.get(hc.id) ?? { name: hc.name, done: 0, total: 0 };
        cur.total += 1;
        if (row.journal.habits[hc.id]) cur.done += 1;
        habitCounts.set(hc.id, cur);
      }

      const reconstructed: JournalEntry = {
        date: row.date,
        answers: statement.shareSafe ? {} : { ...row.journal.answers },
        habits: { ...row.journal.habits },
        pillars: pillarsMap,
        locked: row.journal.locked,
        updatedAt: statement.generatedAt,
      };
      jEntriesMap[row.date] = reconstructed;
      jLoggedEntries.push(reconstructed);
    }

    const pillarsConfig =
      statement.journalPillars.length > 0
        ? statement.journalPillars.map((p) => ({ id: p.id, name: p.name, keywords: [] }))
        : DEFAULT_JOURNAL_CONFIG.pillars;

    const scopedJournalStore: JournalStore = {
      config: {
        questions: statement.journalQuestions.map((q) => ({
          id: q.id,
          title: q.title,
          maxChars: 500,
        })),
        habits: habitVersions[habitVersions.length - 1]?.habits ?? DEFAULT_JOURNAL_CONFIG.habits,
        ...(habitVersions.length > 0 ? { habitVersions } : {}),
        pillars: pillarsConfig,
      },
      entries: jEntriesMap,
    };

    const habitStats: HabitCompletionStat[] = Array.from(habitCounts.entries()).map(([id, h]) => ({
      id,
      name: h.name,
      completedCount: h.done,
      totalDays: h.total,
      pct: h.total > 0 ? Math.round((h.done / h.total) * 100) : 0,
    }));

    const pillarStats: PillarFrequencyStat[] = pillarsConfig.map((p) => ({
      id: p.id,
      name: p.name,
      count: jLoggedEntries.filter((e) => e.pillars[p.id]).length,
    }));

    const journalReport: HistoryReportData = {
      range: 'all',
      rangeStartKey: statement.period.from,
      rangeEndKey: statement.period.to,
      totalDaysInRange: statement.period.totalDays,
      loggedCount: statement.totals.journal.loggedDays,
      currentStreak: statement.totals.journal.currentStreak,
      longestStreak: statement.totals.journal.longestStreak,
      consistencyPct: statement.totals.journal.consistencyPct,
      avgPillarsPerLoggedDay: statement.totals.journal.avgPillarsDone ?? 0,
      habitStats,
      pillarStats,
      loggedEntries: [...jLoggedEntries].reverse(),
    };

    lines.push(buildJournalMarkdownReport(journalReport, scopedJournalStore));
    lines.push('');
  }

  if (statement.include.habits && statement.habitColumns.length > 0) {
    const scopedHabits: HabitItem[] = statement.habitColumns.map((col) => {
      const days: Record<string, boolean> = {};
      const counts: Record<string, number> = {};
      const frozenDays: Record<string, boolean> = {};
      for (const row of statement.dailyRows) {
        if (!row.habits) continue;
        const st = row.habits.statuses[col.key];
        const cnt = row.habits.counts[col.key] ?? 0;
        if (st === 'done') days[row.date] = true;
        if (cnt > 0) counts[row.date] = cnt;
        if (st === 'frozen') frozenDays[row.date] = true;
      }
      return {
        id: col.habitId,
        name: col.habitName,
        days,
        counts,
        frozenDays,
        targetCount: col.targetCount,
        unit: col.unit,
        streak: 0,
      };
    });

    lines.push(
      buildHabitMarkdownReport(`Habits (${statement.period.label})`, scopedHabits, statement.period.to)
    );
    lines.push('');
  }

  if (statement.include.dsa) {
    const dt = statement.totals.dsa;
    lines.push(`## DSA Practice`);
    lines.push('');
    lines.push(
      `- **Problems:** ${dt.problems} (${dt.uniqueProblems} unique · ${dt.revisions} revisions · ${dt.revisionsDueCount} due)`
    );
    lines.push(
      `- **Time & Confidence:** ${formatDurationMinutes(dt.totalMinutes)} total · Avg ${dt.avgMinutes !== null ? `${dt.avgMinutes}m` : '—'} · Avg confidence ${dt.avgConfidence !== null ? `${dt.avgConfidence}/5` : '—'}`
    );
    lines.push(
      `- **Difficulty Split:** Easy ${dt.difficultySplit.Easy} · Medium ${dt.difficultySplit.Medium} · Hard ${dt.difficultySplit.Hard} · Unspecified ${dt.difficultySplit.Unspecified}`
    );
    lines.push(
      `- **Result Split:** Solved alone ${dt.resultSplit.alone} · Used hint ${dt.resultSplit.hint} · Saw solution ${dt.resultSplit.solution} · Failed ${dt.resultSplit.failed}`
    );
    lines.push(
      `- **AI & Habit Alignment:** Avg AI Score ${dt.avgAiScore !== null ? `${dt.avgAiScore}/10` : '—'} · Advice applied ${dt.adviceAppliedRatePct !== null ? `${dt.adviceAppliedRatePct}%` : '—'}`
    );
    lines.push(
      `- **Streaks & Weekly Goal:** Current streak ${dt.currentStreak}d · Longest ${dt.longestStreak}d · Weekly goal (${dt.weeklyGoal}/wk) hit rate ${dt.weeklyGoalHitRatePct !== null ? `${dt.weeklyGoalHitRatePct}%` : '—'}`
    );
    lines.push('');

    if (dt.weakTopics.length > 0) {
      lines.push(`### Weak Topics (min 2 entries)`);
      lines.push('');
      lines.push(`| Topic | Entries | Avg Confidence | Fail / Solution Rate |`);
      lines.push(`| --- | --- | --- | --- |`);
      for (const topic of dt.weakTopics) {
        lines.push(
          `| ${escapeMarkdownTableCell(topic.topic)} | ${topic.count} | ${topic.avgConfidence !== null ? `${topic.avgConfidence}/5` : '—'} | ${topic.failSolutionRatePct}% |`
        );
      }
      lines.push('');
    }

    lines.push(`### DSA Log`);
    lines.push('');
    if (statement.dsa.entries.length === 0) {
      lines.push(`*No DSA entries logged in this period.*`);
    } else {
      lines.push(
        `| Date | LC # | Title | Diff | Topics | Attempt | Result | Min | Conf | Complexity | Mistakes | AI Tool | AI Score | Applied | Improve |`
      );
      lines.push(`| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |`);
      for (const e of statement.dsa.entries) {
        const complexity = [e.claimedTime, e.claimedSpace].filter(Boolean).join(' / ') || '—';
        const improveCell =
          e.improveTotalCount > 0 ? `${e.improveDoneCount}/${e.improveTotalCount}` : '—';
        lines.push(
          `| ${e.date} | ${e.lcNumber !== null ? e.lcNumber : '—'} | ${escapeMarkdownTableCell(e.title || 'Untitled problem')} | ${e.difficulty ?? '—'} | ${escapeMarkdownTableCell(e.topics.join(', ') || '—')} | ${e.attemptType} | ${e.result ? (MD_DSA_RESULT_LABELS[e.result] ?? e.result) : '—'} | ${e.minutes !== null ? e.minutes : '—'} | ${e.confidence !== null ? `${e.confidence}/5` : '—'} | ${escapeMarkdownTableCell(complexity)} | ${escapeMarkdownTableCell(e.mistakeTags.join(', ') || '—')} | ${e.aiTool ?? '—'} | ${e.aiScore !== null ? e.aiScore : '—'} | ${e.appliedPrevious ?? '—'} | ${improveCell} |`
        );
      }
    }
    lines.push('');

    if (!statement.shareSafe) {
      const reportEntries = statement.dsa.entries.filter(
        (e) =>
          e.aiReport.trim().length > 0 ||
          e.improveItems.length > 0 ||
          e.improveNext.trim().length > 0 ||
          e.notes.trim().length > 0
      );
      if (reportEntries.length > 0) {
        lines.push(`### AI Reports Appendix`);
        lines.push('');
        for (const e of reportEntries) {
          const heading =
            e.lcNumber !== null
              ? `#${e.lcNumber} ${e.title || 'Untitled problem'}`
              : e.title || 'Untitled problem';
          lines.push(`#### ${e.date} · ${heading}`);
          lines.push('');
          if (e.improveItems.length > 0) {
            lines.push(`**Improve Checklist (${e.improveDoneCount}/${e.improveTotalCount}):**`);
            for (const item of e.improveItems) {
              lines.push(`- [${item.done ? 'x' : ' '}] ${item.text}`);
            }
            lines.push('');
          } else if (e.improveNext.trim()) {
            lines.push(`**Improve Next:** ${e.improveNext}`);
            lines.push('');
          }
          if (e.aiReport.trim()) {
            lines.push(`**AI Report${e.aiTool ? ` (${e.aiTool})` : ''}:**`);
            lines.push('');
            lines.push(e.aiReport.trim());
            lines.push('');
          }
          if (e.notes.trim()) {
            lines.push(`**Notes:** ${e.notes.trim()}`);
            lines.push('');
          }
        }
      }
    }
  }

  if (statement.include.dailyChecklist) {
    const dcTotals = statement.totals.dailyChecklist;
    lines.push(`## Daily Checklist`);
    lines.push('');
    lines.push(
      `- **Logged Days:** ${dcTotals.loggedDays} (${dcTotals.goalMetDays} reached >= ${dcTotals.thresholdPct}%)`
    );
    lines.push(
      `- **Avg Completion:** ${dcTotals.avgCompletionPct !== null ? `${dcTotals.avgCompletionPct}%` : '—'} · Tasks done ${dcTotals.completedTasks}/${dcTotals.totalTasks} (${dcTotals.autoCompletedTasks} auto-ticked)`
    );
    lines.push(
      `- **Streaks (>= ${dcTotals.thresholdPct}%):** Current ${dcTotals.currentStreak}d · Best ${dcTotals.bestStreak}d`
    );
    lines.push('');

    lines.push(`### Daily Checklist Log`);
    lines.push('');
    if (statement.dailyChecklist.days.length === 0) {
      lines.push(`*No checklist days logged in this period.*`);
    } else if (statement.shareSafe) {
      lines.push(`| Date | Done | Total | Completion % | Auto-ticked |`);
      lines.push(`| --- | --- | --- | --- | --- |`);
      for (const d of statement.dailyChecklist.days) {
        lines.push(`| ${d.date} | ${d.doneCount} | ${d.totalCount} | ${d.pct}% | ${d.autoCount} |`);
      }
    } else {
      lines.push(`| Date | Done | Total | Completion % | Auto-ticked | Missed Tasks |`);
      lines.push(`| --- | --- | --- | --- | --- | --- |`);
      for (const d of statement.dailyChecklist.days) {
        lines.push(
          `| ${d.date} | ${d.doneCount} | ${d.totalCount} | ${d.pct}% | ${d.autoCount} | ${escapeMarkdownTableCell(d.missedTexts.join(', ') || 'None')} |`
        );
      }
    }
    lines.push('');
  }

  if (!statement.correlations.hidden) {
    lines.push(`## Correlations`);
    lines.push('');
    lines.push(`> A pattern in your own data, not proof of cause.`);
    lines.push('');
    for (const metric of [
      statement.correlations.asleepVsNextDayPillars,
      statement.correlations.asleepVsAvgEnergy,
    ]) {
      if (!metric.hidden) {
        lines.push(`- **${metric.label}:** r = ${metric.r ?? 'N/A'} (n = ${metric.n})`);
      }
    }
    lines.push('');
  }

  lines.push(`---`);
  lines.push(`*General guidance, not medical advice. Report ID: ${statement.statementId}*`);
  return lines.join('\n');
}

function printHtmlInBrowser(html: string): boolean {
  const win = window.open('', '_blank');
  if (win) {
    win.document.write(html);
    win.document.close();
    win.focus();
    win.print();
    return true;
  }
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  document.body.appendChild(iframe);
  const doc = iframe.contentDocument;
  if (!doc || !iframe.contentWindow) {
    document.body.removeChild(iframe);
    return false;
  }
  doc.open();
  doc.write(html);
  doc.close();
  iframe.contentWindow.focus();
  iframe.contentWindow.print();
  window.setTimeout(() => {
    if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
  }, 3000);
  return true;
}

async function saveSingleFile(args: {
  statement: Statement;
  ext: string;
  formatLabel: string;
  bytes: Uint8Array | string;
  mimeType: string;
}): Promise<{ saved: boolean; path: string | null; cancelled: boolean }> {
  const { statement, ext, formatLabel, bytes, mimeType } = args;
  const { from, to } = statement.period;
  const defaultName = `UR_SPACE_Report_${from}_to_${to}.${ext}`;
  const bridge = getElectronBridge();

  if (bridge?.exportSaveFile) {
    const res = await bridge.exportSaveFile({
      defaultName,
      from,
      to,
      ext,
      formatLabel,
      bytes,
    });
    if (!res) return { saved: false, path: null, cancelled: true };
    return { saved: true, path: res.path, cancelled: false };
  }

  triggerBrowserDownload(defaultName, bytes, mimeType);
  return { saved: true, path: null, cancelled: false };
}

export async function runStatementExports(
  statement: Statement,
  formats: SelectedExportFormats
): Promise<SaveOutcome> {
  const bridge = getElectronBridge();
  const savedPaths: string[] = [];
  const recordedHistory: Array<Omit<StatementExportHistoryItem, 'id'>> = [];
  let browserDownloadedCount = 0;
  let cancelledCount = 0;
  const nowIso = new Date().toISOString();

  // 0. Excel (.xlsx) — dynamically loaded only on export
  if (formats.excel) {
    const { buildExcelWorkbook } = await import('./buildExcel');
    const xlsxBytes = await buildExcelWorkbook(statement);
    const res = await saveSingleFile({
      statement,
      ext: 'xlsx',
      formatLabel: 'excel',
      bytes: xlsxBytes,
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    if (res.cancelled) cancelledCount += 1;
    else {
      if (res.path) savedPaths.push(res.path);
      else browserDownloadedCount += 1;
      recordedHistory.push({
        statementId: statement.statementId,
        format: 'Excel',
        rangeLabel: statement.period.label,
        from: statement.period.from,
        to: statement.period.to,
        exportedAt: nowIso,
        path: res.path,
      });
    }
  }

  // 1. Markdown
  if (formats.markdown) {
    const md = buildStatementMarkdown(statement);
    const res = await saveSingleFile({
      statement,
      ext: 'md',
      formatLabel: 'markdown',
      bytes: md,
      mimeType: 'text/markdown;charset=utf-8',
    });
    if (res.cancelled) cancelledCount += 1;
    else {
      if (res.path) savedPaths.push(res.path);
      else browserDownloadedCount += 1;
      recordedHistory.push({
        statementId: statement.statementId,
        format: 'Markdown',
        rangeLabel: statement.period.label,
        from: statement.period.from,
        to: statement.period.to,
        exportedAt: nowIso,
        path: res.path,
      });
    }
  }

  // 2. CSV (folder of CSV files in Electron, multi-file download in browser)
  if (formats.csv) {
    const csvFiles = buildStatementCsvFiles(statement);
    if (bridge?.exportSaveFolder) {
      const folderRes = await bridge.exportSaveFolder({
        from: statement.period.from,
        to: statement.period.to,
        files: csvFiles.map((f) => ({ name: f.name, bytes: f.content })),
      });
      if (!folderRes) {
        cancelledCount += 1;
      } else {
        const revealPath = folderRes.firstFilePath || folderRes.path;
        savedPaths.push(revealPath);
        recordedHistory.push({
          statementId: statement.statementId,
          format: 'CSV',
          rangeLabel: statement.period.label,
          from: statement.period.from,
          to: statement.period.to,
          exportedAt: nowIso,
          path: revealPath,
        });
      }
    } else {
      for (const f of csvFiles) {
        triggerBrowserDownload(f.name, f.content, 'text/csv;charset=utf-8');
        browserDownloadedCount += 1;
      }
      recordedHistory.push({
        statementId: statement.statementId,
        format: 'CSV',
        rangeLabel: statement.period.label,
        from: statement.period.from,
        to: statement.period.to,
        exportedAt: nowIso,
        path: null,
      });
    }
  }

  // 3. PDF
  if (formats.pdf) {
    const { buildPdfHtml } = await import('./buildPdfHtml');
    const html = buildPdfHtml(statement);
    if (bridge?.exportPdf && bridge?.exportSaveFile) {
      const pdfBytes = await bridge.exportPdf({
        html,
        statementId: statement.statementId,
      });
      const res = await saveSingleFile({
        statement,
        ext: 'pdf',
        formatLabel: 'pdf',
        bytes: pdfBytes,
        mimeType: 'application/pdf',
      });
      if (res.cancelled) cancelledCount += 1;
      else {
        if (res.path) savedPaths.push(res.path);
        recordedHistory.push({
          statementId: statement.statementId,
          format: 'PDF',
          rangeLabel: statement.period.label,
          from: statement.period.from,
          to: statement.period.to,
          exportedAt: nowIso,
          path: res.path,
        });
      }
    } else if (printHtmlInBrowser(html)) {
      browserDownloadedCount += 1;
      recordedHistory.push({
        statementId: statement.statementId,
        format: 'PDF',
        rangeLabel: statement.period.label,
        from: statement.period.from,
        to: statement.period.to,
        exportedAt: nowIso,
        path: null,
      });
    } else {
      triggerBrowserDownload(
        `UR_SPACE_Report_${statement.period.from}_to_${statement.period.to}.html`,
        html,
        'text/html;charset=utf-8'
      );
      browserDownloadedCount += 1;
      recordedHistory.push({
        statementId: statement.statementId,
        format: 'PDF',
        rangeLabel: statement.period.label,
        from: statement.period.from,
        to: statement.period.to,
        exportedAt: nowIso,
        path: null,
      });
    }
  }

  if (recordedHistory.length > 0) {
    recordStatementExportHistory(recordedHistory);
  }

  if (savedPaths.length > 0 || browserDownloadedCount > 0) {
    markMonthsExportedFromStatement(statement);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('ur-space:statement-exported', { detail: statement.period }));
    }
  }

  if (savedPaths.length > 0) {
    emitExportToast(
      `Saved ${savedPaths.length} report export${savedPaths.length > 1 ? 's' : ''}`,
      savedPaths[savedPaths.length - 1]
    );
  } else if (browserDownloadedCount > 0) {
    emitExportToast('Report downloaded');
  }

  return { savedPaths, browserDownloadedCount, cancelledCount };
}
