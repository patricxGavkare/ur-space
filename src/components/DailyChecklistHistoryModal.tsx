import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, Flame, History, Trophy, X } from 'lucide-react';
import type { DailyChecklistStore } from '../types/dailyChecklist';
import { computeDailyChecklistHistory } from '../utils/dailyChecklistLogic';
import { ExportStatementDialog } from './ExportStatementDialog';

interface DailyChecklistHistoryModalProps {
  store: DailyChecklistStore;
  todayKey: string;
  onClose: () => void;
}

export const DailyChecklistHistoryModal: React.FC<DailyChecklistHistoryModalProps> = ({
  store,
  todayKey,
  onClose,
}) => {
  const [isExportOpen, setIsExportOpen] = useState(false);
  const summary = computeDailyChecklistHistory(store, todayKey);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [onClose]);

  const pastAndRecentDays = summary.days.filter((d) => d.date < todayKey || summary.days.length <= 1 || d.date === todayKey);

  return createPortal(
    <div
      className="fixed inset-0 z-[9999] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
      onWheel={(e) => e.stopPropagation()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Daily Checklist History"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-3xl max-h-[88vh] flex flex-col rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700/80 shadow-2xl text-slate-900 dark:text-slate-100 overflow-hidden"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
              <History className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold tracking-tight">Daily To-Do List History</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Read-only view · Streak requires {summary.thresholdPct}% or higher completion
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setIsExportOpen(true)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium flex items-center gap-1.5 transition"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export report</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close checklist history"
              className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 transition"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-5">
          {/* KPIs */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3">
              <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1">
                <Flame className="w-3.5 h-3.5 text-orange-500" />
                <span>Current Streak</span>
              </div>
              <div className="text-xl font-bold mt-1">
                {summary.currentStreak}d
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3">
              <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1">
                <Trophy className="w-3.5 h-3.5 text-amber-500" />
                <span>Best Streak</span>
              </div>
              <div className="text-xl font-bold mt-1">
                {summary.bestStreak}d
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3">
              <div className="text-xs text-slate-500 dark:text-slate-400">Logged Days</div>
              <div className="text-xl font-bold mt-1">{summary.totalLoggedDays}</div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3">
              <div className="text-xs text-slate-500 dark:text-slate-400">Avg Completion</div>
              <div className="text-xl font-bold text-emerald-600 dark:text-emerald-400 mt-1">
                {summary.avgCompletionPct}%
              </div>
            </div>
          </div>

          {/* 30-day Heat Strip */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 p-3.5">
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                Last 30 Days
              </h3>
              <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-xs bg-slate-200 dark:bg-slate-800" />
                  No log
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-xs bg-amber-400/75" />
                  &lt;{summary.thresholdPct}%
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500" />
                  {summary.thresholdPct}%+
                </span>
              </div>
            </div>
            <div className="grid grid-cols-15 sm:grid-cols-30 gap-1">
              {summary.heat30Days.map((cell) => {
                const bgClass = !cell.hasEntry
                  ? 'bg-slate-200/70 dark:bg-slate-800/80'
                  : cell.total === 0
                    ? 'bg-slate-300 dark:bg-slate-700'
                    : cell.pct >= summary.thresholdPct
                      ? 'bg-emerald-500'
                      : cell.pct >= 40
                        ? 'bg-amber-400/85'
                        : 'bg-rose-400/80';
                const tooltip = !cell.hasEntry
                  ? `${cell.heading}: No log`
                  : `${cell.heading}: ${cell.done}/${cell.total} (${cell.pct}%)${
                      cell.missedTexts.length > 0
                        ? ` · Missed: ${cell.missedTexts.join(', ')}`
                        : ''
                    }`;
                return (
                  <div
                    key={cell.date}
                    title={tooltip}
                    className={`h-6 rounded-sm transition ${bgClass} ${
                      cell.date === todayKey ? 'ring-1 ring-indigo-500 ring-offset-1 dark:ring-offset-slate-900' : ''
                    }`}
                  />
                );
              })}
            </div>
          </div>

          {/* Top 5 Skipped Tasks */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 p-3.5">
            <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-200 mb-2.5">
              Most Skipped Tasks (Top 5)
            </h3>
            {summary.topSkipped.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 italic">
                No skipped tasks recorded yet.
              </p>
            ) : (
              <div className="space-y-2">
                {summary.topSkipped.map((stat) => (
                  <div key={stat.key} className="space-y-1">
                    <div className="flex items-center justify-between text-xs gap-2">
                      <span className="font-medium truncate">{stat.text}</span>
                      <span className="text-slate-500 dark:text-slate-400 shrink-0">
                        {stat.missedCount}/{stat.totalCount} missed ({stat.missRatePct}%)
                      </span>
                    </div>
                    <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-rose-500/80"
                        style={{ width: `${stat.missRatePct}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Day-by-Day List */}
          <div>
            <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-200 mb-2.5">
              Day Log
            </h3>
            {pastAndRecentDays.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 italic">
                No days recorded yet.
              </p>
            ) : (
              <div className="space-y-2">
                {pastAndRecentDays.map((day) => {
                  const passed = day.total > 0 && day.pct >= summary.thresholdPct;
                  return (
                    <div
                      key={day.date}
                      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-3 flex flex-col gap-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-semibold">
                            {day.heading}
                            {day.date === todayKey ? ' (Today)' : ''}
                          </span>
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">
                            {day.date}
                          </span>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded-full text-xs font-semibold ${
                            passed
                              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                              : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                          }`}
                        >
                          {day.done}/{day.total} ({day.pct}%)
                        </span>
                      </div>
                      {day.missedTexts.length > 0 ? (
                        <p className="text-xs text-slate-600 dark:text-slate-300">
                          <span className="text-rose-500 dark:text-rose-400 font-medium">
                            Missed:{' '}
                          </span>
                          {day.missedTexts.join(', ')}
                        </p>
                      ) : day.total > 0 ? (
                        <p className="text-xs text-emerald-600 dark:text-emerald-400">
                          All tasks completed
                        </p>
                      ) : (
                        <p className="text-xs text-slate-500 dark:text-slate-400 italic">
                          No tasks scheduled
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
      {isExportOpen && (
        <ExportStatementDialog
          origin="dailyChecklist"
          initialPreset="last_30"
          initialInclude={{ dailyChecklist: true }}
          initialDailyChecklistStore={store}
          onClose={() => setIsExportOpen(false)}
        />
      )}
    </div>,
    document.body
  );
};
