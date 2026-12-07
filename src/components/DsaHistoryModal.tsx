import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ChevronDown,
  ChevronRight,
  Code2,
  ExternalLink,
  FileSpreadsheet,
  History,
  Search,
  X,
} from 'lucide-react';
import { ExportStatementDialog } from './ExportStatementDialog';
import type { DsaProblemEntry, DsaStore } from '../types/dsa';
import {
  formatReadableDate,
  getTodayDateKey,
  type HistoryRange,
} from '../utils/journalAnalytics';
import {
  computeDsaHistoryReport,
  parseMinimalMarkdownBlocks,
  type InlineMarkdownToken,
} from '../utils/dsaAnalytics';

interface DsaHistoryModalProps {
  store: DsaStore;
  onClose: () => void;
  onOpenDateInCard: (dateKey: string, entryId?: string) => void;
}

const RANGE_OPTIONS: Array<{ value: HistoryRange; label: string }> = [
  { value: '7d', label: '7 days' },
  { value: '30d', label: '30 days' },
  { value: '90d', label: '90 days' },
  { value: 'all', label: 'All time' },
];

const RESULT_LABELS: Record<NonNullable<DsaProblemEntry['result']>, string> = {
  alone: 'Solved alone',
  hint: 'Used hint',
  solution: 'Saw solution',
  failed: 'Failed',
};

function renderInlineTokens(tokens: InlineMarkdownToken[]): React.ReactNode {
  return tokens.map((tok, i) => {
    if (tok.type === 'bold') {
      return (
        <strong key={i} className="font-semibold text-slate-900 dark:text-slate-100">
          {tok.text}
        </strong>
      );
    }
    if (tok.type === 'code') {
      return (
        <code
          key={i}
          className="px-1 py-0.5 rounded bg-slate-200/80 dark:bg-slate-800 text-[11px] font-mono text-amber-800 dark:text-amber-300"
        >
          {tok.text}
        </code>
      );
    }
    return <React.Fragment key={i}>{tok.text}</React.Fragment>;
  });
}

export const DsaHistoryModal: React.FC<DsaHistoryModalProps> = ({
  store,
  onClose,
  onOpenDateInCard,
}) => {
  const [range, setRange] = useState<HistoryRange>('30d');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedEntryId, setExpandedEntryId] = useState<string | null>(null);
  const [isStatementOpen, setIsStatementOpen] = useState(false);

  const todayKey = getTodayDateKey();
  const report = computeDsaHistoryReport(store, range, todayKey, searchQuery);
  const maxDayCount = Math.max(1, ...report.chart14Days.map((d) => d.count));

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

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="DSA History & Analytics"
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
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/95 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center">
              <History className="w-4 h-4" />
            </div>
            <div>
              <h2 className="font-semibold tracking-[-0.02em] text-base leading-tight">
                DSA Practice History
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-300">
                Searchable problem log, AI feedback archive, and 14-day practice cadence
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
              onClick={onClose}
              className="p-1.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-300 transition"
              title="Close (Esc)"
              aria-label="Close modal"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Range & Search Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-2.5 border-b border-slate-100 dark:border-slate-800/80 shrink-0">
          <div className="flex items-center gap-1.5 bg-slate-100 dark:bg-slate-800/80 p-1 rounded-xl">
            {RANGE_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setRange(opt.value)}
                className={`px-3 py-1 rounded-lg text-xs font-semibold transition ${
                  range === opt.value
                    ? 'bg-white dark:bg-slate-900 text-amber-600 dark:text-amber-300 shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="relative flex-1 max-w-sm min-w-[220px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search #number, title, topic, AI report..."
              className="w-full pl-8 pr-7 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                aria-label="Clear search"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-5">
          {/* Summary Tiles */}
          <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Logged</div>
              <div className="text-lg font-bold text-slate-900 dark:text-slate-100">
                {report.totalEntries}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Unique</div>
              <div className="text-lg font-bold text-slate-900 dark:text-slate-100">
                {report.uniqueProblems}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Revisions</div>
              <div className="text-lg font-bold text-sky-600 dark:text-sky-400">
                {report.revisionsCount}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Total mins</div>
              <div className="text-lg font-bold text-slate-900 dark:text-slate-100">
                {report.totalMinutes}m
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Avg conf</div>
              <div className="text-lg font-bold text-emerald-600 dark:text-emerald-400">
                {report.avgConfidence !== null ? `${report.avgConfidence}/5` : '—'}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Avg AI</div>
              <div className="text-lg font-bold text-amber-600 dark:text-amber-400">
                {report.avgAiScore !== null ? `${report.avgAiScore}/10` : '—'}
              </div>
            </div>
          </div>

          {/* 14-Day Activity Chart */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                14-Day Activity
              </h3>
              <div className="flex items-center gap-3 text-[10px] text-slate-500 dark:text-slate-400">
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-xs bg-amber-500 inline-block" />
                  First solve
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-xs bg-sky-500 inline-block" />
                  Revision
                </span>
              </div>
            </div>

            <div
              className="grid gap-1.5 items-end h-28 pt-2"
              style={{ gridTemplateColumns: 'repeat(14, minmax(0, 1fr))' }}
            >
              {report.chart14Days.map((day) => {
                const totalHeightPct = day.count > 0 ? Math.max(12, Math.round((day.count / maxDayCount) * 100)) : 4;
                const revSharePct = day.count > 0 ? (day.revisionCount / day.count) * 100 : 0;
                const firstSharePct = day.count > 0 ? (day.firstCount / day.count) * 100 : 0;
                return (
                  <div
                    key={day.dateKey}
                    className="h-full flex flex-col items-center justify-end gap-1"
                    title={`${day.dateKey}: ${day.count} entries (${day.firstCount} first, ${day.revisionCount} rev) · ${day.minutes}m`}
                  >
                    <span className="text-[9px] text-slate-500 dark:text-slate-400 font-semibold h-3">
                      {day.count > 0 ? day.count : ''}
                    </span>
                    <div className="w-full flex-1 flex items-end justify-center">
                      <div
                        className={`w-full max-w-[26px] rounded-t-md overflow-hidden flex flex-col justify-end transition-all ${
                          day.count === 0 ? 'bg-slate-200/70 dark:bg-slate-800/70' : ''
                        }`}
                        style={{ height: `${totalHeightPct}%` }}
                      >
                        {day.revisionCount > 0 && (
                          <div
                            className="w-full bg-sky-500"
                            style={{ height: `${revSharePct}%` }}
                          />
                        )}
                        {day.firstCount > 0 && (
                          <div
                            className="w-full bg-amber-500"
                            style={{ height: `${firstSharePct}%` }}
                          />
                        )}
                      </div>
                    </div>
                    <span className="text-[9px] text-slate-400 dark:text-slate-500 truncate max-w-full">
                      {day.shortLabel}
                    </span>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Entries List (Newest First) */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span className="font-semibold text-slate-700 dark:text-slate-200">
                Entries ({report.entriesNewestFirst.length})
              </span>
              <span>Newest first · Click any row to expand</span>
            </div>

            {report.entriesNewestFirst.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                No DSA entries match the selected range or search query.
              </div>
            ) : (
              <div className="space-y-2">
                {report.entriesNewestFirst.map((entry) => {
                  const isExpanded = expandedEntryId === entry.id;
                  const reportBlocks = entry.aiReport.trim()
                    ? parseMinimalMarkdownBlocks(entry.aiReport)
                    : [];

                  return (
                    <div
                      key={entry.id}
                      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedEntryId((prev) => (prev === entry.id ? null : entry.id))
                          }
                          className="flex-1 min-w-0 flex items-center gap-2.5 text-left"
                        >
                          {isExpanded ? (
                            <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                          ) : (
                            <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                          )}
                          <Code2 className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                                {entry.lcNumber !== undefined ? `#${entry.lcNumber} ` : ''}
                                {entry.title.trim() || 'Untitled problem'}
                              </span>
                              <span
                                className={`text-[10px] px-1.5 py-0.5 rounded font-semibold ${
                                  entry.attemptType === 'revision'
                                    ? 'bg-sky-100 dark:bg-sky-950/70 text-sky-700 dark:text-sky-300'
                                    : 'bg-amber-100 dark:bg-amber-950/70 text-amber-700 dark:text-amber-300'
                                }`}
                              >
                                {entry.attemptType === 'revision' ? 'Revision' : 'First'}
                              </span>
                              {entry.difficulty && (
                                <span
                                  className={`text-[10px] px-1.5 py-0.5 rounded font-semibold ${
                                    entry.difficulty === 'Easy'
                                      ? 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300'
                                      : entry.difficulty === 'Medium'
                                      ? 'bg-amber-100 dark:bg-amber-950/70 text-amber-700 dark:text-amber-300'
                                      : 'bg-rose-100 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300'
                                  }`}
                                >
                                  {entry.difficulty}
                                </span>
                              )}
                              {entry.result && (
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-medium">
                                  {RESULT_LABELS[entry.result]}
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[10px] text-slate-500 dark:text-slate-400">
                              <span>{formatReadableDate(entry.date)}</span>
                              {entry.topics.length > 0 && (
                                <span>· {entry.topics.join(', ')}</span>
                              )}
                              {entry.minutes !== undefined && <span>· {entry.minutes}m</span>}
                              {entry.confidence !== undefined && (
                                <span>· Conf {entry.confidence}/5</span>
                              )}
                              {entry.aiScore !== undefined && (
                                <span className="text-amber-600 dark:text-amber-400 font-semibold">
                                  · AI {entry.aiScore}/10
                                </span>
                              )}
                            </div>
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            onOpenDateInCard(entry.date, entry.id);
                            onClose();
                          }}
                          className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold text-slate-600 dark:text-slate-200 shrink-0 transition"
                        >
                          Open in card
                        </button>
                      </div>

                      {isExpanded && (
                        <div className="px-4 py-3 border-t border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 space-y-3 text-xs">
                          <div className="flex flex-wrap gap-4 text-[11px] text-slate-600 dark:text-slate-300">
                            {entry.claimedTime && (
                              <span>
                                <strong>Claimed time:</strong> {entry.claimedTime}
                              </span>
                            )}
                            {entry.claimedSpace && (
                              <span>
                                <strong>Claimed space:</strong> {entry.claimedSpace}
                              </span>
                            )}
                            {entry.aiTool && (
                              <span>
                                <strong>AI tool:</strong> {entry.aiTool}
                              </span>
                            )}
                            {entry.appliedPrevious && (
                              <span>
                                <strong>Applied previous advice:</strong> {entry.appliedPrevious}
                              </span>
                            )}
                            {entry.url && (
                              <span className="inline-flex items-center gap-1 text-sky-600 dark:text-sky-400">
                                <ExternalLink className="w-3 h-3" />
                                <span className="break-all">{entry.url}</span>
                              </span>
                            )}
                          </div>

                          {entry.mistakeTags.length > 0 && (
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                                Mistakes:
                              </span>
                              {entry.mistakeTags.map((tag) => (
                                <span
                                  key={tag}
                                  className="px-2 py-0.5 rounded-full bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-[10px]"
                                >
                                  {tag}
                                </span>
                              ))}
                            </div>
                          )}

                          {entry.improveItems.length > 0 ? (
                            <div className="space-y-1">
                              <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                                Next time improve:
                              </div>
                              <ul className="space-y-0.5 pl-1">
                                {entry.improveItems.map((item) => (
                                  <li
                                    key={item.id}
                                    className={`text-[11px] ${
                                      item.done
                                        ? 'line-through text-slate-400 dark:text-slate-500'
                                        : 'text-slate-700 dark:text-slate-200'
                                    }`}
                                  >
                                    {item.done ? '✓ ' : '○ '}
                                    {item.text}
                                  </li>
                                ))}
                              </ul>
                            </div>
                          ) : entry.improveNext.trim() ? (
                            <div className="space-y-1">
                              <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                                Next time improve:
                              </div>
                              <p className="text-[11px] whitespace-pre-wrap text-slate-700 dark:text-slate-200">
                                {entry.improveNext}
                              </p>
                            </div>
                          ) : null}

                          {reportBlocks.length > 0 && (
                            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 space-y-1.5">
                              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                                AI Report
                              </div>
                              {reportBlocks.map((block, bIdx) => {
                                if (block.type === 'heading') {
                                  return (
                                    <div
                                      key={bIdx}
                                      className="font-semibold text-slate-900 dark:text-slate-100"
                                    >
                                      {renderInlineTokens(block.inlines)}
                                    </div>
                                  );
                                }
                                if (block.type === 'list') {
                                  return (
                                    <ul key={bIdx} className="list-disc pl-4 space-y-0.5">
                                      {block.items.map((item, liIdx) => (
                                        <li key={liIdx}>{renderInlineTokens(item)}</li>
                                      ))}
                                    </ul>
                                  );
                                }
                                if (block.type === 'codeBlock') {
                                  return (
                                    <pre
                                      key={bIdx}
                                      className="p-2 rounded bg-slate-100 dark:bg-slate-950 font-mono text-[11px] overflow-x-auto"
                                    >
                                      <code>{block.code}</code>
                                    </pre>
                                  );
                                }
                                return <p key={bIdx}>{renderInlineTokens(block.inlines)}</p>;
                              })}
                            </div>
                          )}

                          {entry.notes && entry.notes.trim() && (
                            <div className="space-y-1">
                              <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                                Notes:
                              </div>
                              <p className="text-[11px] whitespace-pre-wrap text-slate-700 dark:text-slate-200">
                                {entry.notes}
                              </p>
                            </div>
                          )}

                          {entry.audioFilePath && (
                            <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 break-all">
                              Audio: {entry.audioFilePath}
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
        </div>
      </div>
      {isStatementOpen && (
        <ExportStatementDialog
          origin="dsa"
          initialInclude={{ sleep: false, journal: false, habits: false, dsa: true }}
          initialDsaStore={store}
          onClose={() => setIsStatementOpen(false)}
        />
      )}
    </div>,
    document.body
  );
};
