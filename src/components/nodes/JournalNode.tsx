import React, { useEffect, useState } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import { AlertTriangle, BookOpen, RefreshCw, Trash2 } from 'lucide-react';
import type { JournalNodeData, NodeCallbacks } from '../../types/canvas';
import type { JournalStore } from '../../types/journal';
import { loadJournalStoreAsync } from '../../services/journalStorage';

type JournalPropsData = JournalNodeData & NodeCallbacks;

export const JournalNode: React.FC<NodeProps> = ({ id, data, selected }) => {
  const nodeData = data as unknown as JournalPropsData;
  const [journalStore, setJournalStore] = useState<JournalStore | null>(null);
  const [loadError, setLoadError] = useState<{ filePath?: string } | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    let cancelled = false;

    const loadData = async () => {
      const result = await loadJournalStoreAsync();
      if (cancelled) return;

      if ('error' in result && result.error) {
        setLoadError({ filePath: result.filePath });
        setJournalStore(null);
        return;
      }

      if ('store' in result) {
        setLoadError(null);
        setJournalStore(result.store);
        if (result.recoveredFrom) {
          nodeData.onToast?.(`Recovered journal from ${result.recoveredFrom}`);
        }
      }
    };

    void loadData();

    return () => {
      cancelled = true;
    };
  }, [reloadTick, nodeData]);

  return (
    <div
      className={`group/card bg-white dark:bg-slate-900 border-2 rounded-2xl shadow-xl w-[1100px] h-[760px] flex flex-col overflow-hidden text-slate-800 dark:text-slate-100 transition-all ${
        selected
          ? 'border-indigo-500 ring-2 ring-indigo-500/80 shadow-2xl'
          : 'border-slate-200 dark:border-slate-700/80 hover:border-indigo-400'
      }`}
    >
      <Handle
        type="target"
        position={Position.Top}
        className={`!w-2.5 !h-2.5 !bg-indigo-500 transition-opacity opacity-0 group-hover/card:opacity-100 ${
          selected ? '!opacity-100' : ''
        }`}
      />

      {/* Top Header */}
      <div className="flex items-center justify-between gap-4 px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 shrink-0 bg-slate-50/70 dark:bg-slate-900/90">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
            <BookOpen className="w-4 h-4" />
          </div>
          <div>
            <h3 className="font-semibold tracking-[-0.02em] text-base leading-tight">
              {nodeData.title || 'Daily Journal'}
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-300">
              {journalStore
                ? `${Object.keys(journalStore.entries).length} saved ${
                    Object.keys(journalStore.entries).length === 1 ? 'entry' : 'entries'
                  }`
                : 'Personal offline journal'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => nodeData.onDelete?.(id)}
          className="nodrag p-1.5 hover:bg-red-500/10 text-red-500 rounded-lg transition"
          title="Remove journal card (entries stay saved)"
        >
          <Trash2 className="w-4 h-4" />
        </button>
      </div>

      {/* Main Content Area */}
      <div className="flex-1 min-h-0 p-5 overflow-hidden flex flex-col">
        {loadError ? (
          <div className="flex-1 flex items-center justify-center">
            <div className="max-w-md w-full rounded-2xl border-2 border-red-400/60 dark:border-red-500/50 bg-red-50/70 dark:bg-red-950/30 p-5 space-y-3">
              <div className="flex items-start gap-3">
                <AlertTriangle className="w-5 h-5 text-red-500 shrink-0 mt-0.5" />
                <div>
                  <h4 className="font-semibold text-sm text-red-700 dark:text-red-300">
                    Unable to Load Journal File
                  </h4>
                  <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">
                    UR_SPACE refused to overwrite your journal because the file and backups could not be parsed cleanly.
                  </p>
                </div>
              </div>
              {loadError.filePath && (
                <p className="text-[11px] font-mono bg-white/80 dark:bg-slate-900 p-2 rounded-lg border border-slate-200 dark:border-slate-700 break-all select-text">
                  {loadError.filePath}
                </p>
              )}
              <button
                type="button"
                onClick={() => setReloadTick((t) => t + 1)}
                className="nodrag inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold transition"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Retry Load
              </button>
            </div>
          </div>
        ) : !journalStore ? (
          <div className="flex-1 flex items-center justify-center text-xs font-medium text-slate-500 dark:text-slate-300">
            Loading journal entries...
          </div>
        ) : (
          <div className="flex-1 min-h-0 overflow-y-auto text-xs text-slate-500 dark:text-slate-300">
            Journal loaded ({journalStore.config.questions.length} prompts,{' '}
            {journalStore.config.habits.length} habits, {journalStore.config.pillars.length} pillars).
          </div>
        )}
      </div>

      <Handle
        type="source"
        position={Position.Bottom}
        className={`!w-2.5 !h-2.5 !bg-indigo-500 transition-opacity opacity-0 group-hover/card:opacity-100 ${
          selected ? '!opacity-100' : ''
        }`}
      />
    </div>
  );
};
