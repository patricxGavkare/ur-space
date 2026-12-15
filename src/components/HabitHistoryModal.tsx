import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  BarChart3,
  Check,
  Download,
  FileSpreadsheet,
  FileText,
  Flame,
  Snowflake,
  Trophy,
  X,
} from 'lucide-react';
import type { HabitItem } from '../types/canvas';
import { ExportStatementDialog } from './ExportStatementDialog';
import { formatReadableDate, getTodayDateKey } from '../utils/journalAnalytics';
import {
  buildHabitHeatmap,
  buildHabitMarkdownReport,
  computeHabitStats,
  computeTodaySummary,
  getHabitCountOnDate,
  getHabitDayStatus,
  getHabitFrequency,
  getHabitTargetCount,
  getLastNDays,
  getNormalizedHabitColor,
} from '../utils/habitAnalytics';

interface HabitHistoryModalProps {
  title: string;
  habits: HabitItem[];
  onClose: () => void;
}

const HEATMAP_WEEKS_OPTIONS: Array<{ weeks: number; label: string }> = [
  { weeks: 12, label: '12 Weeks' },
  { weeks: 20, label: '20 Weeks' },
  { weeks: 26, label: '6 Months' },
];

function getHeatmapCellStyle(level: 0 | 1 | 2 | 3 | 4): string {
  switch (level) {
    case 4:
      return 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.45)]';
    case 3:
      return 'bg-emerald-500';
    case 2:
      return 'bg-emerald-600/80 dark:bg-emerald-700';
    case 1:
      return 'bg-emerald-200 dark:bg-emerald-950/90 border border-emerald-500/40';
    default:
      return 'bg-slate-200/80 dark:bg-slate-800/90';
  }
}

export const HabitHistoryModal: React.FC<HabitHistoryModalProps> = ({
  title,
  habits,
  onClose,
}) => {
  const todayKey = getTodayDateKey();
  const [weeks, setWeeks] = useState<number>(20);
  const [inspectedDate, setInspectedDate] = useState<string>(todayKey);
  const [copied, setCopied] = useState(false);
  const [isStatementOpen, setIsStatementOpen] = useState(false);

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

  const initialHabitFallback = useMemo(
    () => [
      {
        workspaceId: 'current',
        workspaceName: 'Current Space',
        nodeId: 'habit-modal',
        title,
        habits,
      },
    ],
    [title, habits]
  );

  const todaySummary = useMemo(() => computeTodaySummary(habits, todayKey), [habits, todayKey]);
  const heatmapCells = useMemo(
    () => buildHabitHeatmap(habits, todayKey, weeks),
    [habits, todayKey, weeks]
  );

  const habitRows = useMemo(
    () =>
      habits.map((habit) => ({
        habit,
        color: getNormalizedHabitColor(habit),
        stats: computeHabitStats(habit, todayKey),
      })),
    [habits, todayKey]
  );

  const overview = useMemo(() => {
    if (habitRows.length === 0) {
      return { avgStrength: 0, bestStreak: 0, totalDone: 0, totalFrozen: 0 };
    }
    let strengthSum = 0;
    let bestStreak = 0;
    let totalDone = 0;
    let totalFrozen = 0;
    for (const row of habitRows) {
      strengthSum += row.stats.strengthPct;
      if (row.stats.bestStreak > bestStreak) bestStreak = row.stats.bestStreak;
      totalDone += row.stats.totalCompletedDays;
      totalFrozen += row.stats.totalFrozenDays;
    }
    return {
      avgStrength: Math.round(strengthSum / habitRows.length),
      bestStreak,
      totalDone,
      totalFrozen,
    };
  }, [habitRows]);

  const trend14Days = useMemo(() => {
    const slots = getLastNDays(14, todayKey);
    return slots.map((slot) => {
      const summary = computeTodaySummary(habits, slot.key);
      return {
        dateKey: slot.key,
        pct: summary.pct,
      };
    });
  }, [habits, todayKey]);

  const sparklineGeometry = useMemo(() => {
    const w = 320;
    const h = 58;
    const padX = 6;
    const padY = 6;
    const stepX =
      trend14Days.length > 1 ? (w - padX * 2) / (trend14Days.length - 1) : 0;

    const points = trend14Days.map((d, idx) => {
      const x = Math.round((padX + idx * stepX) * 10) / 10;
      const y = Math.round((h - padY - (d.pct / 100) * (h - padY * 2)) * 10) / 10;
      return { x, y, ...d };
    });

    const linePoints = points.map((p) => `${p.x},${p.y}`).join(' ');
    const areaPath =
      points.length > 0
        ? `M ${points[0].x},${h - padY} ${points.map((p) => `L ${p.x},${p.y}`).join(' ')} L ${
            points[points.length - 1].x
          },${h - padY} Z`
        : '';

    return { w, h, points, linePoints, areaPath };
  }, [trend14Days]);

  const handleCopyMarkdown = async () => {
    const md = buildHabitMarkdownReport(title, habits, todayKey);
    try {
      await navigator.clipboard.writeText(md);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleDownloadFile = (content: string, filename: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Habit analytics and contribution heatmap"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[105] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-4xl max-h-[88vh] flex flex-col rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden text-slate-800 dark:text-slate-100"
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/95 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-emerald-500/15 text-emerald-500 flex items-center justify-center shrink-0">
              <BarChart3 className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="font-bold text-sm truncate">
                {title || 'Habit Tracker'} — Consistency &amp; Heatmap
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                30-day rolling strength, multi-week heatmap, and streak freeze log
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setIsStatementOpen(true)}
              className="px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-semibold transition flex items-center gap-1 shadow-xs"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Download report
            </button>
            <button
              type="button"
              onClick={() => void handleCopyMarkdown()}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-[11px] font-semibold transition flex items-center gap-1"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <FileText className="w-3.5 h-3.5" />}
              {copied ? 'Copied' : 'Copy MD'}
            </button>
            <button
              type="button"
              onClick={() =>
                handleDownloadFile(
                  buildHabitMarkdownReport(title, habits, todayKey),
                  `habits-${todayKey}.md`,
                  'text/markdown'
                )
              }
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-[11px] font-semibold transition flex items-center gap-1"
            >
              <Download className="w-3.5 h-3.5" />
              .md
            </button>
            <button
              type="button"
              onClick={() =>
                handleDownloadFile(
                  JSON.stringify({ title, exportedAt: new Date().toISOString(), habits }, null, 2),
                  `habits-${todayKey}.json`,
                  'application/json'
                )
              }
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-[11px] font-semibold transition flex items-center gap-1"
            >
              <Download className="w-3.5 h-3.5" />
              JSON
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500"
              title="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Modal Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4">
          {/* 4 KPI Summary Cards */}
          <div className="grid grid-cols-4 gap-3">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Today&apos;s Progress
              </p>
              <p className="text-lg font-bold text-emerald-600 dark:text-emerald-400 mt-0.5">
                {todaySummary.doneCount}/{todaySummary.dueCount} ({todaySummary.pct}%)
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                30d Avg Strength
              </p>
              <p className="text-lg font-bold text-indigo-600 dark:text-indigo-400 mt-0.5">
                {overview.avgStrength}%
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Personal Best Streak
              </p>
              <p className="text-lg font-bold text-orange-500 mt-0.5 flex items-center gap-1">
                <Trophy className="w-4 h-4" />
                {overview.bestStreak}d
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Total Check-ins
              </p>
              <p className="text-lg font-bold text-slate-800 dark:text-slate-100 mt-0.5">
                {overview.totalDone}{' '}
                {overview.totalFrozen > 0 && (
                  <span className="text-xs font-semibold text-sky-400">
                    (+{overview.totalFrozen} ❄)
                  </span>
                )}
              </p>
            </div>
          </div>

          {/* Interactive Contribution Heatmap + 14-Day Sparkline */}
          <div className="grid grid-cols-12 gap-3">
            <div className="col-span-8 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                  Consistency Heatmap (Click a day to inspect)
                </h3>
                <div className="flex items-center gap-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-0.5">
                  {HEATMAP_WEEKS_OPTIONS.map((opt) => (
                    <button
                      key={opt.weeks}
                      type="button"
                      onClick={() => setWeeks(opt.weeks)}
                      className={`px-2 py-0.5 rounded-md text-[10.5px] font-semibold transition ${
                        weeks === opt.weeks
                          ? 'bg-emerald-600 text-white'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="overflow-x-auto pb-1">
                <div className="inline-grid grid-flow-col grid-rows-7 gap-1">
                  {heatmapCells.map((cell) => {
                    const isFuture = cell.dateKey > todayKey;
                    const isSelected = cell.dateKey === inspectedDate;
                    return (
                      <button
                        key={cell.dateKey}
                        type="button"
                        disabled={isFuture}
                        onClick={() => setInspectedDate(cell.dateKey)}
                        title={
                          isFuture
                            ? cell.dateKey
                            : `${cell.dateKey}: ${cell.doneCount}/${cell.dueCount} done${
                                cell.frozenCount > 0 ? ` (${cell.frozenCount} frozen)` : ''
                              }`
                        }
                        className={`w-3.5 h-3.5 rounded-[3px] transition ${
                          isFuture
                            ? 'bg-transparent border border-slate-200/30 dark:border-slate-800/40 opacity-30 cursor-default'
                            : getHeatmapCellStyle(cell.level)
                        } ${isSelected ? 'ring-2 ring-white dark:ring-slate-100 scale-110' : ''}`}
                      />
                    );
                  })}
                </div>
              </div>

              {/* Inspected Day Breakdown */}
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2 text-[11px]">
                <div className="font-semibold text-slate-800 dark:text-slate-100 mb-1">
                  {formatReadableDate(inspectedDate)} ({inspectedDate})
                </div>
                {habits.length === 0 ? (
                  <p className="text-slate-500">No habits tracked yet.</p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {habits.map((h) => {
                      const st = getHabitDayStatus(h, inspectedDate);
                      const count = getHabitCountOnDate(h, inspectedDate);
                      const target = getHabitTargetCount(h);
                      const badgeStyle =
                        st === 'done'
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/40'
                          : st === 'frozen'
                            ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/40'
                            : st === 'partial'
                              ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/40'
                              : st === 'rest'
                                ? 'bg-slate-100 dark:bg-slate-800 text-slate-500 border-slate-300 dark:border-slate-700'
                                : 'bg-rose-500/10 text-rose-600 dark:text-rose-300 border-rose-500/30';
                      const suffix =
                        st === 'done'
                          ? target > 1
                            ? ` (${count}/${target})`
                            : ' ✓'
                          : st === 'frozen'
                            ? ' ❄'
                            : st === 'partial'
                              ? ` (${count}/${target})`
                              : st === 'rest'
                                ? ' (rest)'
                                : ' ✕';
                      return (
                        <span
                          key={h.id}
                          className={`px-2 py-0.5 rounded-full border font-medium ${badgeStyle}`}
                        >
                          {h.name}
                          {suffix}
                        </span>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* 14-Day Momentum Sparkline */}
            <div className="col-span-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 p-3.5 flex flex-col justify-between">
              <div>
                <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                  14-Day Momentum
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Daily completion % curve
                </p>
              </div>

              <div className="my-auto py-2">
                <svg
                  viewBox={`0 0 ${sparklineGeometry.w} ${sparklineGeometry.h}`}
                  className="w-full h-24 overflow-visible"
                >
                  <defs>
                    <linearGradient id="habitSparkFill" x1="0" x2="0" y1="0" y2="1">
                      <stop offset="0%" stopColor="#10b981" stopOpacity="0.35" />
                      <stop offset="100%" stopColor="#10b981" stopOpacity="0" />
                    </linearGradient>
                  </defs>
                  {sparklineGeometry.areaPath && (
                    <path d={sparklineGeometry.areaPath} fill="url(#habitSparkFill)" />
                  )}
                  {sparklineGeometry.linePoints && (
                    <polyline
                      fill="none"
                      stroke="#10b981"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      points={sparklineGeometry.linePoints}
                    />
                  )}
                  {sparklineGeometry.points.map((pt) => (
                    <circle
                      key={pt.dateKey}
                      cx={pt.x}
                      cy={pt.y}
                      r="3"
                      className="fill-emerald-400 stroke-slate-900"
                      strokeWidth="1"
                    >
                      <title>{`${pt.dateKey}: ${pt.pct}%`}</title>
                    </circle>
                  ))}
                </svg>
              </div>

              <div className="flex items-center justify-between text-[10.5px] text-slate-500 dark:text-slate-400 border-t border-slate-200 dark:border-slate-800 pt-2">
                <span>14d ago</span>
                <span>Today ({todaySummary.pct}%)</span>
              </div>
            </div>
          </div>

          {/* Per-Habit Strength & Streak Table */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/30 p-3.5 space-y-2.5">
            <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-100">
              Habit Strength &amp; Streaks ({habitRows.length})
            </h3>
            {habitRows.length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center">
                No habits created yet. Add habits on your card to view analytics.
              </p>
            ) : (
              <div className="space-y-2">
                {habitRows.map(({ habit, color, stats }) => {
                  const freq = getHabitFrequency(habit);
                  const target = getHabitTargetCount(habit);
                  const freqLabel =
                    freq === 'weekdays'
                      ? 'Mon–Fri'
                      : freq === 'weekly_target'
                        ? `${stats.weeklyDone}/${stats.weeklyTarget} this wk`
                        : 'Daily';
                  return (
                    <div
                      key={habit.id}
                      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3.5 py-2.5 flex items-center gap-3"
                    >
                      <span
                        style={{ backgroundColor: color }}
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                      />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-xs font-semibold truncate">{habit.name}</span>
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-medium text-slate-600 dark:text-slate-300 shrink-0">
                            {freqLabel}
                            {target > 1 ? ` · ${target}${habit.unit ? ` ${habit.unit}` : 'x'}/day` : ''}
                          </span>
                        </div>
                        <div className="mt-1.5 flex items-center gap-2">
                          <div className="flex-1 h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                            <div
                              style={{
                                width: `${stats.strengthPct}%`,
                                backgroundColor: color,
                              }}
                              className="h-full rounded-full transition-all"
                            />
                          </div>
                          <span className="text-[10.5px] font-semibold text-slate-600 dark:text-slate-300 w-20 text-right shrink-0">
                            {stats.strengthPct}% (30d)
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-3 text-xs shrink-0">
                        <span className="flex items-center gap-1 font-bold text-orange-500" title="Current streak">
                          <Flame className="w-3.5 h-3.5" />
                          {stats.currentStreak}d
                        </span>
                        <span className="flex items-center gap-1 font-semibold text-amber-500" title="Best streak">
                          <Trophy className="w-3.5 h-3.5" />
                          {stats.bestStreak}d
                        </span>
                        {stats.totalFrozenDays > 0 && (
                          <span className="flex items-center gap-0.5 font-semibold text-sky-400" title="Frozen days used">
                            <Snowflake className="w-3.5 h-3.5" />
                            {stats.totalFrozenDays}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>
      {isStatementOpen && (
        <ExportStatementDialog
          origin="habit"
          initialHabitData={initialHabitFallback}
          onClose={() => setIsStatementOpen(false)}
        />
      )}
    </div>,
    document.body
  );
};
