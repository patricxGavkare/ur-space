import { getElectronBridge } from '../services/storage';
import { formatDurationMinutes, formatSignedDurationMinutes } from '../utils/sleepAnalytics';
import type { Statement, StatementRollup } from './statementData';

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

function fmtHoursOrBlank(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined) return '';
  return (minutes / 60).toFixed(2);
}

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
  const { from, to } = statement.period;
  const files: Array<{ name: string; content: string }> = [];

  // 1. Summary CSV
  const summaryRows: Array<Array<string | number | null>> = [
    ['Statement ID', statement.statementId],
    ['Holder Name', statement.holderName],
    ['Period', statement.period.label],
    ['Generated At', statement.generatedAt],
    ['Share-Safe Mode', statement.shareSafe ? 'Yes (numbers only)' : 'No'],
    ['Calendar Days', statement.period.totalDays],
    ['Logged Days', statement.period.loggedDays],
    ['Empty Days', statement.period.emptyDays],
    ['Opening Sleep Debt (min)', statement.opening.sleepDebtMinutes],
    ['Closing Sleep Debt (min)', statement.closing.sleepDebtMinutes],
    ['Opening Journal Streak (days)', statement.opening.journalStreakDays],
    ['Closing Journal Streak (days)', statement.closing.journalStreakDays],
  ];

  if (statement.include.sleep) {
    summaryRows.push(
      ['Sleep Logged Days', statement.totals.sleep.loggedDays],
      ['Avg Sleep Duration (min)', statement.totals.sleep.avgAsleepMinutes],
      ['Avg Sleep Score v2', statement.totals.sleep.avgScore],
      ['Avg Daytime Energy (0-10)', statement.totals.sleep.avgEnergy]
    );
  }
  if (statement.include.journal) {
    summaryRows.push(
      ['Journal Logged Days', statement.totals.journal.loggedDays],
      ['Avg Pillars Done', statement.totals.journal.avgPillarsDone],
      ['Avg Journal Habits (%)', statement.totals.journal.avgHabitsPct]
    );
  }
  if (statement.include.habits) {
    summaryRows.push(
      ['Habit Tracked Days', statement.totals.habits.trackedDays],
      ['Habit Completion (%)', statement.totals.habits.overallCompletionPct]
    );
  }
  if (!statement.correlations.hidden) {
    summaryRows.push([
      'Correlation Note',
      'A pattern in your own data, not proof of cause',
    ]);
    if (!statement.correlations.asleepVsNextDayPillars.hidden) {
      summaryRows.push([
        statement.correlations.asleepVsNextDayPillars.label,
        `r=${statement.correlations.asleepVsNextDayPillars.r ?? 'N/A'} (n=${statement.correlations.asleepVsNextDayPillars.n})`,
      ]);
    }
    if (!statement.correlations.asleepVsAvgEnergy.hidden) {
      summaryRows.push([
        statement.correlations.asleepVsAvgEnergy.label,
        `r=${statement.correlations.asleepVsAvgEnergy.r ?? 'N/A'} (n=${statement.correlations.asleepVsAvgEnergy.n})`,
      ]);
    }
  }

  files.push({
    name: `UR_SPACE_Summary_${from}_to_${to}.csv`,
    content: toCsvText(['Metric', 'Value'], summaryRows),
  });

  // 2. Daily Ledger CSV
  const dailyHeaders: string[] = ['Date', 'Day', 'Status', 'Locked'];
  if (statement.include.sleep) {
    dailyHeaders.push(
      'Sleep_At',
      'Wake_At',
      'Asleep_Hours',
      'Asleep_Formatted',
      'Nap_Min',
      'Goal_Min',
      'Deficit_Surplus_Min',
      'Running_Debt_Min',
      'Avg_Energy',
      'Sleep_Score',
      'Sleep_Custom_Trigger'
    );
  }
  if (statement.include.journal) {
    dailyHeaders.push(
      'Pillars_Done',
      'Pillars_Total',
      'Journal_Habits_Done',
      'Journal_Habits_Total',
      'Answers_Count',
      'Journal_Summary'
    );
  }
  if (statement.include.habits) {
    dailyHeaders.push('Habit_Done', 'Habit_Due', 'Habit_Partial', 'Habit_Frozen');
    for (const col of statement.habitColumns) {
      dailyHeaders.push(`Habit:${col.habitName}`);
    }
  }

  const dailyRowsCsv = statement.dailyRows.map((row) => {
    const cells: Array<string | number | boolean | null | undefined> = [
      row.date,
      row.dayOfWeek,
      row.status,
      row.locked ? 'Yes' : 'No',
    ];
    if (statement.include.sleep) {
      if (row.sleep) {
        cells.push(
          row.sleep.sleepAt,
          row.sleep.wakeAt,
          fmtHoursOrBlank(row.sleep.totalMinutes),
          formatDurationMinutes(row.sleep.totalMinutes),
          row.sleep.napMinutes,
          row.sleep.goalMinutes,
          row.sleep.deficitMinutes,
          row.runningSleepDebtMinutes,
          row.sleep.avgEnergy,
          row.sleep.score,
          statement.shareSafe ? '' : row.sleep.customTrigger
        );
      } else {
        cells.push('', '', '', '', '', '', '', row.runningSleepDebtMinutes, '', '', '');
      }
    }
    if (statement.include.journal) {
      if (row.journal) {
        cells.push(
          row.journal.pillarsDone,
          row.journal.pillarsTotal,
          row.journal.habitsDone,
          row.journal.habitsTotal,
          row.journal.answersCount,
          statement.shareSafe ? '' : row.journal.answerSummary
        );
      } else {
        cells.push('', '', '', '', '', '');
      }
    }
    if (statement.include.habits) {
      if (row.habits) {
        cells.push(
          row.habits.doneCount,
          row.habits.dueCount,
          row.habits.partialCount,
          row.habits.frozenCount
        );
        for (const col of statement.habitColumns) {
          cells.push(row.habits.statuses[col.key] ?? '');
        }
      } else {
        cells.push('', '', '', '');
        for (const _col of statement.habitColumns) {
          cells.push('');
        }
      }
    }
    return cells;
  });

  files.push({
    name: `UR_SPACE_Daily_Ledger_${from}_to_${to}.csv`,
    content: toCsvText(dailyHeaders, dailyRowsCsv),
  });

  const buildRollupCsv = (rollups: StatementRollup[], fileName: string) => {
    const headers = [
      'Period_Key',
      'Label',
      'From',
      'To',
      'Calendar_Days',
      'Logged_Days',
      'Sleep_Logged',
      'Avg_Sleep_Hours',
      'Avg_Sleep_Score',
      'Avg_Energy',
      'Net_Deficit_Min',
      'Closing_Debt_Min',
      'Journal_Logged',
      'Avg_Pillars_Done',
      'Habit_Completion_Pct',
    ];
    const rows = rollups.map((r) => [
      r.key,
      r.label,
      r.from,
      r.to,
      r.calendarDays,
      r.loggedDays,
      r.sleepLoggedDays,
      fmtHoursOrBlank(r.avgSleepMinutes),
      r.avgSleepScore ?? '',
      r.avgEnergy ?? '',
      r.netDeficitMinutes,
      r.closingDebtMinutes ?? '',
      r.journalLoggedDays,
      r.avgPillarsDone ?? '',
      r.habitCompletionPct ?? '',
    ]);
    files.push({ name: fileName, content: toCsvText(headers, rows) });
  };

  buildRollupCsv(statement.weekly, `UR_SPACE_Weekly_${from}_to_${to}.csv`);
  buildRollupCsv(statement.monthly, `UR_SPACE_Monthly_${from}_to_${to}.csv`);

  return files;
}

export function buildStatementMarkdown(statement: Statement): string {
  const lines: string[] = [];
  lines.push(`# UR_SPACE Account Statement`);
  lines.push('');
  lines.push(`- **Account Holder:** ${statement.holderName}`);
  lines.push(`- **Statement ID:** \`${statement.statementId}\``);
  lines.push(`- **Period:** ${statement.period.label} (${statement.period.totalDays} days · ${statement.period.loggedDays} logged · ${statement.period.emptyDays} empty)`);
  lines.push(`- **Previous Period Comparison:** ${statement.comparison.previousFrom} to ${statement.comparison.previousTo}`);
  lines.push(`- **Generated At:** ${statement.generatedAt}`);
  if (statement.shareSafe) {
    lines.push(`- **Privacy Mode:** Share-safe (numbers only, all free text removed)`);
  }
  lines.push('');

  lines.push(`## Opening & Closing Balances`);
  lines.push('');
  lines.push(`| Balance | Opening (${statement.period.from}) | Closing (${statement.period.to}) |`);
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

  if (statement.include.sleep || statement.include.journal || statement.include.habits) {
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
    lines.push('');
  }

  lines.push(`## Daily Ledger`);
  lines.push('');
  const cols = ['Date', 'Status'];
  if (statement.include.sleep) cols.push('Sleep', 'Score', 'Energy', 'Running Debt');
  if (statement.include.journal) cols.push('Pillars', 'Habits');
  if (statement.include.habits) cols.push('Tracker Done');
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
    lines.push(`| ${vals.join(' | ')} |`);
  }
  lines.push('');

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
  lines.push(`*General guidance, not medical advice. Statement ID: ${statement.statementId}*`);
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
  const defaultName = `UR_SPACE_Statement_${from}_to_${to}.${ext}`;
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
  let browserDownloadedCount = 0;
  let cancelledCount = 0;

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
    else if (res.path) savedPaths.push(res.path);
    else browserDownloadedCount += 1;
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
    else if (res.path) savedPaths.push(res.path);
    else browserDownloadedCount += 1;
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
        savedPaths.push(folderRes.firstFilePath || folderRes.path);
      }
    } else {
      for (const f of csvFiles) {
        triggerBrowserDownload(f.name, f.content, 'text/csv;charset=utf-8');
        browserDownloadedCount += 1;
      }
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
      else if (res.path) savedPaths.push(res.path);
    } else if (printHtmlInBrowser(html)) {
      browserDownloadedCount += 1;
    } else {
      triggerBrowserDownload(
        `UR_SPACE_Statement_${statement.period.from}_to_${statement.period.to}.html`,
        html,
        'text/html;charset=utf-8'
      );
      browserDownloadedCount += 1;
    }
  }

  if (savedPaths.length > 0) {
    emitExportToast(
      `Saved ${savedPaths.length} statement export${savedPaths.length > 1 ? 's' : ''}`,
      savedPaths[savedPaths.length - 1]
    );
  } else if (browserDownloadedCount > 0) {
    emitExportToast('Statement downloaded');
  }

  return { savedPaths, browserDownloadedCount, cancelledCount };
}
