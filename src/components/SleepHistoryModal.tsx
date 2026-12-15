import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  BedDouble,
  Calendar,
  ChevronDown,
  ChevronRight,
  Download,
  FileSpreadsheet,
  FileText,
  History,
  Lock,
  Search,
  X,
} from 'lucide-react';
import { ExportStatementDialog } from './ExportStatementDialog';
import type { SleepStore } from '../types/sleep';
import { formatReadableDate, getTodayDateKey, type HistoryRange } from '../utils/journalAnalytics';
import {
  buildSleepMarkdownReport,
  computeSleepEntryMetrics,
  computeSleepHistoryReport,
  formatDurationMinutes,
  formatSignedDurationMinutes,
  formatTime12Hour,
  getGoalMinutesForDate,
  getSleepTriggerLabels,
  getTotalLoggedSleepEntriesCount,
} from '../utils/sleepAnalytics';

interface SleepHistoryModalProps {
  store: SleepStore;
  onClose: () => void;
  onOpenDateInCard: (dateKey: string) => void;
}

const RANGE_OPTIONS: Array<{ value: HistoryRange; label: string }> = [
  { value: '7d', label: '7 days' },
  { value: '30d', label: '30 days' },
  { value: '90d', label: '90 days' },
  { value: 'all', label: 'All time' },
];

function triggerTextDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const SleepHistoryModal: React.FC<SleepHistoryModalProps> = ({
  store,
  onClose,
  onOpenDateInCard,
}) => {
  const [range, setRange] = useState<HistoryRange>('30d');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedDate, setExpandedDate] = useState<string | null>(null);
  const [isStatementOpen, setIsStatementOpen] = useState(false);

  const todayKey = getTodayDateKey();
  const totalEverLogged = getTotalLoggedSleepEntriesCount(store);
  const report = computeSleepHistoryReport(store, range, todayKey, searchQuery);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (isStatementOpen) return;
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [onClose, isStatementOpen]);

  const handleExportMarkdown = () => {
    const markdown = buildSleepMarkdownReport(report, store);
    triggerTextDownload(
      `ur_space_sleep_report_${range}_${todayKey}.md`,
      markdown,
      'text/markdown;charset=utf-8'
    );
  };

  const handleBackupJson = () => {
    triggerTextDownload(
      `ur_space_sleep_backup_${todayKey}.json`,
      JSON.stringify(store, null, 2),
      'application/json;charset=utf-8'
    );
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Sleep History & Report"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[100] bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-4xl h-[84vh] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl flex flex-col overflow-hidden text-slate-800 dark:text-slate-100"
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/95 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-violet-500/15 text-violet-600 dark:text-violet-400 flex items-center justify-center">
              <History className="w-4 h-4" />
            </div>
            <div>
              <h2 className="font-semibold tracking-[-0.02em] text-base leading-tight">
                Sleep History &amp; Report
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-300">
                Sleep duration trends, energy scores, and Markdown/JSON export
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setIsStatementOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold shadow-sm transition"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Download report
            </button>

            <button
              type="button"
              onClick={handleExportMarkdown}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold shadow-sm transition"
            >
              <FileText className="w-3.5 h-3.5" />
              Export report (.md)
            </button>

            <button
              type="button"
              onClick={handleBackupJson}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold transition"
            >
              <Download className="w-3.5 h-3.5" />
              Backup sleep (.json)
            </button>

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-300 transition"
              title="Close (Esc)"
              aria-label="Close modal"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Range & Search Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-2.5 border-b border-slate-100 dark:border-slate-800/80 shrink-0">
          <div className="flex items-center gap-1.5 bg-slate-100 dark:bg-slate-800/80 p-1 rounded-xl">
            {RANGE_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setRange(opt.value)}
                className={`px-3 py-1 rounded-lg text-xs font-semibold transition ${
                  range === opt.value
                    ? 'bg-white dark:bg-slate-900 text-violet-600 dark:text-violet-300 shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="relative w-64">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search date or time..."
              className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 text-xs outline-none focus:border-violet-400 dark:focus:border-violet-500 transition"
            />
          </div>
        </div>

        {/* Content */}
        <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-5">
          {totalEverLogged === 0 ? (
            <div className="h-full min-h-[260px] flex flex-col items-center justify-center text-center px-6">
              <div className="w-12 h-12 rounded-2xl bg-violet-50 dark:bg-violet-950/60 text-violet-500 flex items-center justify-center mb-3">
                <BedDouble className="w-6 h-6" />
              </div>
              <h3 className="font-semibold text-sm text-slate-800 dark:text-slate-100">
                No sleep logs yet
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-300 mt-1 max-w-md leading-relaxed">
                Set your sleep and wake times, adjust your daily energy sliders, and click Save Today&apos;s Sleep to track recovery and sleep deficit over time.
              </p>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-5 gap-3">
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3">
                  <p className="text-[11px] font-medium text-slate-500 dark:text-slate-300">
                    Logged Days
                  </p>
                  <p className="text-lg font-bold text-violet-600 dark:text-violet-400 mt-0.5">
                    {report.loggedCount}
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3">
                  <p className="text-[11px] font-medium text-slate-500 dark:text-slate-300">
                    Current Streak
                  </p>
                  <p className="text-lg font-bold text-emerald-600 dark:text-emerald-400 mt-0.5">
                    {report.currentStreak}d
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3">
                  <p className="text-[11px] font-medium text-slate-500 dark:text-slate-300">
                    Avg Sleep
                  </p>
                  <p className="text-lg font-bold text-slate-800 dark:text-slate-100 mt-0.5">
                    {formatDurationMinutes(report.avgSleepMinutes)}
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3">
                  <p className="text-[11px] font-medium text-slate-500 dark:text-slate-300">
                    Avg Energy
                  </p>
                  <p className="text-lg font-bold text-amber-500 mt-0.5">
                    {report.avgEnergy}/10
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3">
                  <p className="text-[11px] font-medium text-slate-500 dark:text-slate-300">
                    Avg Score
                  </p>
                  <p className="text-lg font-bold text-indigo-600 dark:text-indigo-400 mt-0.5">
                    {report.avgScore}/100
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3 flex items-center justify-between gap-3">
                  <div>
                    <p className="text-[11px] font-medium text-slate-500 dark:text-slate-300">
                      7-Day Sleep Debt
                    </p>
                    <p className="text-[10.5px] text-slate-500 dark:text-slate-400 mt-0.5">
                      Weekend catch-up only partly helps
                    </p>
                  </div>
                  <div className="text-right">
                    <p
                      className={`text-base font-bold ${
                        report.sevenDayDebt.debtMinutes > 180
                          ? 'text-rose-500'
                          : report.sevenDayDebt.debtMinutes > 0
                            ? 'text-amber-500'
                            : 'text-emerald-600 dark:text-emerald-400'
                      }`}
                    >
                      {formatDurationMinutes(report.sevenDayDebt.debtMinutes)}
                      {report.sevenDayDebt.isCapped ? '+' : ''}
                    </p>
                    {report.sevenDayDebt.isCapped && (
                      <p className="text-[10px] text-slate-400">Capped at 15h</p>
                    )}
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3 flex items-center justify-between gap-3">
                  <div>
                    <p className="text-[11px] font-medium text-slate-500 dark:text-slate-300">
                      Social Jetlag (14d)
                    </p>
                    <p className="text-[10.5px] text-slate-500 dark:text-slate-400 mt-0.5">
                      Weekday vs weekend sleep midpoint shift
                    </p>
                  </div>
                  <p className="text-base font-bold text-slate-800 dark:text-slate-100 text-right">
                    {report.socialJetlagMinutes !== null
                      ? formatDurationMinutes(report.socialJetlagMinutes)
                      : 'Need wkday + wknd'}
                  </p>
                </div>
              </div>

              {/* 14-Day Sleep Duration & Schedule Band Chart */}
              <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/25 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-semibold text-xs text-slate-800 dark:text-slate-100">
                    14-Day Sleep Chart (Bars = Hours Asleep, Dashed = Goal, Band = Bed to Wake)
                  </h3>
                  <div className="flex items-center gap-3 text-[10.5px] text-slate-500 dark:text-slate-300">
                    <span className="inline-flex items-center gap-1">
                      <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500 inline-block" />
                      Met goal
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="w-2.5 h-2.5 rounded-xs bg-amber-400 inline-block" />
                      Under goal
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="w-3 border-t-2 border-dashed border-violet-500 inline-block" />
                      Goal ({formatDurationMinutes(store.config.goalMinutes)})
                    </span>
                  </div>
                </div>

                {(() => {
                  const pts = report.chart14Days;
                  const chartW = 700;
                  const leftPad = 42;
                  const rightPad = 10;
                  const plotW = chartW - leftPad - rightPad;
                  const colW = plotW / 14;
                  const maxH = 12;
                  const barPlotH = 88;
                  const bandPlotH = 96;
                  const bandMaxHours = 22; // 6:00 PM (0) to 4:00 PM (+22h)
                  const latestGoalHours = store.config.goalMinutes / 60;
                  const goalY = Math.max(4, Math.min(barPlotH - 4, barPlotH - (Math.min(maxH, latestGoalHours) / maxH) * barPlotH));

                  return (
                    <div className="space-y-2">
                      {/* Bars: Hours asleep + Goal line */}
                      <svg viewBox={`0 0 ${chartW} ${barPlotH + 14}`} className="w-full h-24 overflow-visible">
                        {[0, 4, 8, 12].map((hr) => {
                          const y = barPlotH - (hr / maxH) * barPlotH + 4;
                          return (
                            <g key={hr}>
                              <line
                                x1={leftPad}
                                y1={y}
                                x2={chartW - rightPad}
                                y2={y}
                                className="stroke-slate-200 dark:stroke-slate-800"
                                strokeWidth="1"
                              />
                              <text
                                x={leftPad - 5}
                                y={y + 3}
                                textAnchor="end"
                                className="fill-slate-400 text-[9px]"
                              >
                                {hr}h
                              </text>
                            </g>
                          );
                        })}
                        <line
                          x1={leftPad}
                          y1={goalY + 4}
                          x2={chartW - rightPad}
                          y2={goalY + 4}
                          className="stroke-violet-500"
                          strokeWidth="1.5"
                          strokeDasharray="4 3"
                        />
                        {pts.map((pt, idx) => {
                          const x = leftPad + idx * colW + colW * 0.22;
                          const w = Math.max(8, colW * 0.56);
                          if (!pt.logged) {
                            return (
                              <rect
                                key={pt.dateKey}
                                x={x}
                                y={barPlotH}
                                width={w}
                                height={4}
                                rx={2}
                                className="fill-slate-200 dark:fill-slate-800"
                              >
                                <title>{pt.shortLabel}: No log</title>
                              </rect>
                            );
                          }
                          const clampedH = Math.min(maxH, Math.max(0.2, pt.hoursAsleep));
                          const hPx = (clampedH / maxH) * barPlotH;
                          const y = barPlotH - hPx + 4;
                          const met = pt.hoursAsleep >= pt.goalHours;
                          return (
                            <rect
                              key={pt.dateKey}
                              x={x}
                              y={y}
                              width={w}
                              height={Math.max(3, hPx)}
                              rx={3}
                              className={met ? 'fill-emerald-500' : 'fill-amber-400'}
                            >
                              <title>
                                {pt.shortLabel}: {pt.hoursAsleep.toFixed(1)}h asleep (goal {pt.goalHours.toFixed(1)}h) · {pt.sleepAtLabel} → {pt.wakeAtLabel}
                              </title>
                            </rect>
                          );
                        })}
                      </svg>

                      {/* Band: Bed to Wake times */}
                      <svg viewBox={`0 0 ${chartW} ${bandPlotH + 22}`} className="w-full h-28 overflow-visible">
                        {[
                          { offset: 2, label: '8 PM' },
                          { offset: 6, label: '12 AM' },
                          { offset: 10, label: '4 AM' },
                          { offset: 14, label: '8 AM' },
                          { offset: 18, label: '12 PM' },
                        ].map((tick) => {
                          const y = (tick.offset / bandMaxHours) * bandPlotH + 4;
                          return (
                            <g key={tick.offset}>
                              <line
                                x1={leftPad}
                                y1={y}
                                x2={chartW - rightPad}
                                y2={y}
                                className="stroke-slate-200 dark:stroke-slate-800"
                                strokeWidth="1"
                              />
                              <text
                                x={leftPad - 5}
                                y={y + 3}
                                textAnchor="end"
                                className="fill-slate-400 text-[9px]"
                              >
                                {tick.label}
                              </text>
                            </g>
                          );
                        })}
                        {pts.map((pt, idx) => {
                          const xCenter = leftPad + idx * colW + colW / 2;
                          const x = leftPad + idx * colW + colW * 0.25;
                          const w = Math.max(8, colW * 0.5);
                          const showLabel = idx % 2 === 0 || idx === pts.length - 1;
                          return (
                            <g key={pt.dateKey}>
                              {pt.logged &&
                                pt.sleepOffsetHours !== null &&
                                pt.wakeOffsetHours !== null && (() => {
                                  const topY =
                                    (Math.max(0, Math.min(bandMaxHours, pt.sleepOffsetHours)) /
                                      bandMaxHours) *
                                      bandPlotH +
                                    4;
                                  const botY =
                                    (Math.max(0, Math.min(bandMaxHours, pt.wakeOffsetHours)) /
                                      bandMaxHours) *
                                      bandPlotH +
                                    4;
                                  const h = Math.max(4, botY - topY);
                                  return (
                                    <rect
                                      x={x}
                                      y={topY}
                                      width={w}
                                      height={h}
                                      rx={3}
                                      className="fill-violet-500/80 dark:fill-violet-400/80"
                                    >
                                      <title>
                                        {pt.shortLabel}: {pt.sleepAtLabel} → {pt.wakeAtLabel} ({pt.hoursAsleep.toFixed(1)}h asleep)
                                      </title>
                                    </rect>
                                  );
                                })()}
                              {showLabel && (
                                <text
                                  x={xCenter}
                                  y={bandPlotH + 17}
                                  textAnchor="middle"
                                  className="fill-slate-500 dark:fill-slate-400 text-[9px]"
                                >
                                  {pt.shortLabel}
                                </text>
                              )}
                            </g>
                          );
                        })}
                      </svg>
                    </div>
                  );
                })()}
              </section>

              <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/25 p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-semibold text-xs flex items-center gap-1.5 text-slate-800 dark:text-slate-100">
                    <Calendar className="w-3.5 h-3.5 text-violet-500" />
                    Sleep Logs ({report.loggedEntries.length})
                  </h3>
                  <span className="text-[11px] text-slate-500 dark:text-slate-300">
                    Best streak: {report.longestStreak}d · Consistency: {report.consistencyPct}%
                  </span>
                </div>

                {report.loggedEntries.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-300">
                    No sleep entries match your current filter.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {report.loggedEntries.map((entry) => {
                      const isExpanded = expandedDate === entry.date;
                      const goal = getGoalMinutesForDate(store.config, entry.date);
                      const m = computeSleepEntryMetrics(entry, goal, {
                        dateKey: entry.date,
                        storeEntries: store.entries,
                        config: store.config,
                      });
                      const factorLabels = getSleepTriggerLabels(entry);

                      return (
                        <div
                          key={entry.date}
                          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden"
                        >
                          <button
                            type="button"
                            onClick={() => setExpandedDate(isExpanded ? null : entry.date)}
                            className="w-full flex items-center gap-3 px-3.5 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60 transition"
                          >
                            {isExpanded ? (
                              <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                            ) : (
                              <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                            )}
                            <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 shrink-0 w-36 flex items-center gap-1.5">
                              {formatReadableDate(entry.date)}
                              {entry.locked && <Lock className="w-3 h-3 text-emerald-500" />}
                            </span>
                            <span className="text-xs text-slate-500 dark:text-slate-300 truncate flex-1 min-w-0">
                              {formatTime12Hour(entry.sleepAt)} → {formatTime12Hour(entry.wakeAt)} ·{' '}
                              {formatDurationMinutes(m.totalMinutes)}
                            </span>
                            <span
                              className={`text-[11px] font-semibold px-2 py-0.5 rounded-full shrink-0 ${
                                m.deficitMinutes < 0
                                  ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-300'
                                  : 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-300'
                              }`}
                            >
                              {formatSignedDurationMinutes(m.deficitMinutes)}
                            </span>
                            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-violet-50 dark:bg-violet-950/70 text-violet-600 dark:text-violet-300 shrink-0">
                              {m.score}/100
                            </span>
                          </button>

                          {isExpanded && (
                            <div className="px-4 pb-3.5 pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2.5 bg-slate-50/50 dark:bg-slate-950/30 text-xs">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[11px] text-slate-600 dark:text-slate-300">
                                  In bed: {formatDurationMinutes(m.timeInBedMinutes)} · Asleep:{' '}
                                  {formatDurationMinutes(m.timeAsleepMinutes)} · Goal:{' '}
                                  {formatDurationMinutes(m.goalMinutes)} ·{' '}
                                  {entry.napEnabled
                                    ? `Nap: ${formatTime12Hour(entry.napStart)}–${formatTime12Hour(entry.napEnd)} (${formatDurationMinutes(m.napMinutes)})`
                                    : 'No nap logged'}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    onOpenDateInCard(entry.date);
                                    onClose();
                                  }}
                                  className="px-2.5 py-1 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-[11px] font-semibold transition"
                                >
                                  Open in card
                                </button>
                              </div>
                              {(entry.sleepLatencyMinutes !== undefined ||
                                entry.nightWakeCount !== undefined ||
                                entry.nightAwakeMinutes !== undefined ||
                                entry.restedRating !== undefined) && (
                                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300">
                                  {entry.sleepLatencyMinutes !== undefined && (
                                    <span className="px-2 py-0.5 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                                      Latency: <strong>{entry.sleepLatencyMinutes}m</strong>
                                    </span>
                                  )}
                                  {entry.nightWakeCount !== undefined && (
                                    <span className="px-2 py-0.5 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                                      Wake-ups: <strong>{entry.nightWakeCount}</strong>
                                    </span>
                                  )}
                                  {entry.nightAwakeMinutes !== undefined && (
                                    <span className="px-2 py-0.5 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                                      Awake: <strong>{entry.nightAwakeMinutes}m</strong>
                                    </span>
                                  )}
                                  {entry.restedRating !== undefined && (
                                    <span className="px-2 py-0.5 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                                      Rested: <strong>{entry.restedRating}/5</strong>
                                    </span>
                                  )}
                                </div>
                              )}
                              <div className="grid grid-cols-4 gap-2 text-[11px]">
                                <div className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                                  Morning: <strong>{entry.energy.morning}/10</strong>
                                </div>
                                <div className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                                  Afternoon: <strong>{entry.energy.afternoon}/10</strong>
                                </div>
                                <div className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                                  Evening: <strong>{entry.energy.evening}/10</strong>
                                </div>
                                <div className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                                  Night: <strong>{entry.energy.night}/10</strong>
                                </div>
                              </div>
                              {factorLabels.length > 0 && (
                                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                                  <span className="text-slate-500 dark:text-slate-400 font-medium">
                                    Factors:
                                  </span>
                                  {factorLabels.map((label) => (
                                    <span
                                      key={label}
                                      className="px-2 py-0.5 rounded-full bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border border-amber-200/80 dark:border-amber-800/70"
                                    >
                                      {label}
                                    </span>
                                  ))}
                                </div>
                              )}
                              {m.suggestions[0] && (
                                <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-3 py-2 text-[11px] space-y-0.5">
                                  <div className="font-semibold text-violet-700 dark:text-violet-300">
                                    Top Advice ({m.suggestions[0].tag}): {m.suggestions[0].title}
                                  </div>
                                  <p className="text-slate-600 dark:text-slate-300">
                                    {m.suggestions[0].action}
                                  </p>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 text-center">
                General guidance, not medical advice. Ongoing trouble sleeping or heavy daytime sleepiness: see a doctor.
              </p>
            </>
          )}
        </div>
      </div>
      {isStatementOpen && (
        <ExportStatementDialog
          origin="sleep"
          initialSleepStore={store}
          onClose={() => setIsStatementOpen(false)}
        />
      )}
    </div>,
    document.body
  );
};
