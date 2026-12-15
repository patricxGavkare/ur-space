import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  BookOpen,
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  FileSpreadsheet,
  FileText,
  Flame,
  History,
  Search,
  Target,
  X,
} from 'lucide-react';
import { ExportStatementDialog } from './ExportStatementDialog';
import type { JournalStore } from '../types/journal';
import {
  buildJournalMarkdownReport,
  computeHistoryReport,
  countPillarsDone,
  formatReadableDate,
  getEntryOneLineSummary,
  getHabitsForDate,
  getTodayDateKey,
  getTotalLoggedEntriesCount,
  type HistoryRange,
} from '../utils/journalAnalytics';

interface JournalHistoryModalProps {
  store: JournalStore;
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

export const JournalHistoryModal: React.FC<JournalHistoryModalProps> = ({
  store,
  onClose,
  onOpenDateInCard,
}) => {
  const [range, setRange] = useState<HistoryRange>('30d');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedDate, setExpandedDate] = useState<string | null>(null);
  const [isStatementOpen, setIsStatementOpen] = useState(false);

  const todayKey = getTodayDateKey();
  const totalEverLogged = getTotalLoggedEntriesCount(store);
  const report = computeHistoryReport(store, range, todayKey, searchQuery);
  const maxPillarCount = Math.max(1, ...report.pillarStats.map((p) => p.count));
  const totalPillars = store.config.pillars.length;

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
    const markdown = buildJournalMarkdownReport(report, store);
    triggerTextDownload(
      `ur_space_journal_report_${range}_${todayKey}.md`,
      markdown,
      'text/markdown;charset=utf-8'
    );
  };

  const handleBackupJson = () => {
    triggerTextDownload(
      `ur_space_journal_backup_${todayKey}.json`,
      JSON.stringify(store, null, 2),
      'application/json;charset=utf-8'
    );
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Journal History & Report"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
      className="fixed inset-0 z-[100] bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-5xl h-[88vh] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl flex flex-col overflow-hidden text-slate-800 dark:text-slate-100"
      >
        {/* Modal Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/95 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
              <History className="w-4 h-4" />
            </div>
            <div>
              <h2 className="font-semibold tracking-[-0.02em] text-base leading-tight">
                Journal History &amp; Report
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-300">
                Offline insights, completion stats, and Markdown/JSON export
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setIsStatementOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-sm transition"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Download report
            </button>
            <button
              type="button"
              onClick={handleExportMarkdown}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold shadow-sm transition"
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
              Backup journal (.json)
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

        {/* Range Selector Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-2.5 border-b border-slate-100 dark:border-slate-800/80 shrink-0">
          <div className="flex items-center gap-1.5 bg-slate-100 dark:bg-slate-800/80 p-1 rounded-xl">
            {RANGE_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setRange(opt.value)}
                className={`px-3 py-1 rounded-lg text-xs font-semibold transition ${
                  range === opt.value
                    ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-300 shadow-xs'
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
              placeholder="Search answers..."
              className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 text-xs outline-none focus:border-indigo-400 dark:focus:border-indigo-500 transition"
            />
          </div>
        </div>

        {/* Scrollable Modal Content */}
        <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-5">
          {totalEverLogged === 0 ? (
            <div className="h-full min-h-[300px] flex flex-col items-center justify-center text-center px-6">
              <div className="w-12 h-12 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-500 flex items-center justify-center mb-3">
                <BookOpen className="w-6 h-6" />
              </div>
              <h3 className="font-semibold text-sm text-slate-800 dark:text-slate-100">
                No journal entries yet
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-300 mt-1 max-w-md leading-relaxed">
                Start writing your daily reflections or ticking habits and pillars in the Daily Journal card, then click Save Today&apos;s Journal to unlock streaks, charts, and reports.
              </p>
            </div>
          ) : (
            <>
              {/* Summary Tiles */}
              <div className="grid grid-cols-5 gap-3">
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3">
                  <p className="text-[11px] font-medium text-slate-500 dark:text-slate-300">
                    Entries
                  </p>
                  <p className="text-lg font-bold text-indigo-600 dark:text-indigo-400 mt-0.5">
                    {report.loggedCount}
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3">
                  <p className="text-[11px] font-medium text-slate-500 dark:text-slate-300">
                    Current Streak
                  </p>
                  <p className="text-lg font-bold text-orange-500 mt-0.5">
                    {report.currentStreak}d
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3">
                  <p className="text-[11px] font-medium text-slate-500 dark:text-slate-300">
                    Longest Streak
                  </p>
                  <p className="text-lg font-bold text-amber-500 mt-0.5">
                    {report.longestStreak}d
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3">
                  <p className="text-[11px] font-medium text-slate-500 dark:text-slate-300">
                    Consistency
                  </p>
                  <p className="text-lg font-bold text-emerald-600 dark:text-emerald-400 mt-0.5">
                    {report.consistencyPct}%
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3">
                  <p className="text-[11px] font-medium text-slate-500 dark:text-slate-300">
                    Avg Pillars / Day
                  </p>
                  <p className="text-lg font-bold text-slate-800 dark:text-slate-100 mt-0.5">
                    {report.avgPillarsPerLoggedDay}/{totalPillars}
                  </p>
                </div>
              </div>

              {/* Habit Completion & Pillar Frequency */}
              <div className="grid grid-cols-2 gap-4">
                {/* Habit Completion */}
                <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/30 p-4 space-y-2.5">
                  <h3 className="font-semibold text-xs flex items-center gap-1.5 text-slate-800 dark:text-slate-100">
                    <Flame className="w-3.5 h-3.5 text-orange-500" />
                    Habit Completion (% of days in range)
                  </h3>
                  <div className="space-y-2">
                    {report.habitStats.map((habit) => (
                      <div key={habit.id} className="space-y-1">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-medium text-slate-700 dark:text-slate-200 truncate pr-2">
                            {habit.name}
                          </span>
                          <span className="font-semibold text-emerald-600 dark:text-emerald-400 shrink-0">
                            {habit.pct}%
                          </span>
                        </div>
                        <div className="w-full h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-emerald-500 transition-all duration-300"
                            style={{ width: `${habit.pct}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </section>

                {/* Pillar Frequency */}
                <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/30 p-4 space-y-2.5">
                  <h3 className="font-semibold text-xs flex items-center gap-1.5 text-slate-800 dark:text-slate-100">
                    <Target className="w-3.5 h-3.5 text-indigo-500" />
                    Pillar Frequency (days ticked in range)
                  </h3>
                  <div className="space-y-2">
                    {report.pillarStats.map((pillar) => {
                      const widthPct = Math.round((pillar.count / maxPillarCount) * 100);
                      return (
                        <div key={pillar.id} className="space-y-1">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="font-medium text-slate-700 dark:text-slate-200 truncate pr-2">
                              {pillar.name}
                            </span>
                            <span className="font-semibold text-indigo-600 dark:text-indigo-400 shrink-0">
                              {pillar.count}d
                            </span>
                          </div>
                          <div className="w-full h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                            <div
                              className="h-full rounded-full bg-indigo-500 transition-all duration-300"
                              style={{ width: `${pillar.count === 0 ? 0 : widthPct}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              </div>

              {/* Searchable Logged Days List */}
              <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/25 p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-semibold text-xs flex items-center gap-1.5 text-slate-800 dark:text-slate-100">
                    <Calendar className="w-3.5 h-3.5 text-indigo-500" />
                    Logged Entries ({report.loggedEntries.length})
                  </h3>
                  <span className="text-[11px] text-slate-500 dark:text-slate-300">
                    Newest first · Click a row to expand
                  </span>
                </div>

                {report.loggedEntries.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-300">
                    {searchQuery.trim()
                      ? `No entries match "${searchQuery.trim()}" in this range.`
                      : 'No logged entries in this date range yet.'}
                  </div>
                ) : (
                  <div className="space-y-2">
                    {report.loggedEntries.map((entry) => {
                      const isExpanded = expandedDate === entry.date;
                      const pillarsDone = countPillarsDone(entry, store.config);
                      const summary = getEntryOneLineSummary(entry, store.config);
                      const tickedHabits = getHabitsForDate(store.config, entry.date).filter(
                        (h) => entry.habits?.[h.id]
                      );
                      const tickedPillars = store.config.pillars.filter(
                        (p) => entry.pillars?.[p.id]
                      );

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
                            <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 shrink-0 w-36">
                              {formatReadableDate(entry.date)}
                            </span>
                            <span className="text-xs text-slate-500 dark:text-slate-300 truncate flex-1 min-w-0">
                              {summary}
                            </span>
                            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-950/70 text-indigo-600 dark:text-indigo-300 shrink-0">
                              {pillarsDone}/{totalPillars}
                            </span>
                          </button>

                          {isExpanded && (
                            <div className="px-4 pb-3.5 pt-2 border-t border-slate-100 dark:border-slate-800 space-y-3 bg-slate-50/50 dark:bg-slate-950/30">
                              {/* Open in card action */}
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[11px] font-mono text-slate-500 dark:text-slate-300">
                                  {entry.date}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    onOpenDateInCard(entry.date);
                                    onClose();
                                  }}
                                  className="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-semibold transition"
                                >
                                  Open in card
                                </button>
                              </div>

                              {/* Answers */}
                              <div className="space-y-2">
                                {store.config.questions.map((q) => {
                                  const answerText = (entry.answers?.[q.id] ?? '').trim();
                                  if (!answerText) return null;
                                  return (
                                    <div key={q.id} className="text-xs">
                                      <p className="font-semibold text-slate-700 dark:text-slate-200">
                                        {q.title}
                                      </p>
                                      <p className="text-slate-600 dark:text-slate-300 mt-0.5 whitespace-pre-wrap leading-relaxed">
                                        {answerText}
                                      </p>
                                    </div>
                                  );
                                })}
                              </div>

                              {/* Ticked Habits & Pillars */}
                              {(tickedHabits.length > 0 || tickedPillars.length > 0) && (
                                <div className="flex flex-wrap gap-1.5 pt-1">
                                  {tickedHabits.map((h) => (
                                    <span
                                      key={h.id}
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-[11px] font-medium"
                                    >
                                      <Check className="w-3 h-3" />
                                      {h.name}
                                    </span>
                                  ))}
                                  {tickedPillars.map((p) => (
                                    <span
                                      key={p.id}
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 text-[11px] font-medium"
                                    >
                                      {p.name}
                                    </span>
                                  ))}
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
            </>
          )}
        </div>
      </div>
      {isStatementOpen && (
        <ExportStatementDialog
          origin="journal"
          initialJournalStore={store}
          onClose={() => setIsStatementOpen(false)}
        />
      )}
    </div>,
    document.body
  );
};
