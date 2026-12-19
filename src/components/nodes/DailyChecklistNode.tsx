import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Handle, NodeResizer, Position, type NodeProps } from '@xyflow/react';
import { AlertTriangle, CheckCircle2, Circle, Trash2 } from 'lucide-react';
import type { DailyChecklistNodeData, NodeCallbacks } from '../../types/canvas';
import type { DailyChecklistStore } from '../../types/dailyChecklist';
import {
  acceptDailyChecklistRecoveryAsync,
  DAILY_CHECKLIST_UPDATED_EVENT,
  loadDailyChecklistStoreAsync,
  saveDailyChecklistStoreAsync,
  scheduleDailyChecklistSave,
} from '../../services/dailyChecklistStorage';
import {
  ensureDay,
  formatChecklistHeadingDate,
  getEffectiveDateKey,
} from '../../utils/dailyChecklistLogic';
import { useNodeCtrlWheelZoom, useZoomToCard } from '../../utils/canvasWheelZoom';
import { CardPositionLockButton, LOCKED_CARD_RING_CLASS } from './CardPositionLockButton';

type DailyChecklistCardData = DailyChecklistNodeData & NodeCallbacks;

export const DailyChecklistNode: React.FC<NodeProps> = ({ id, data, selected }) => {
  const handleCtrlWheelZoom = useNodeCtrlWheelZoom();
  const handleZoomToCard = useZoomToCard(id);
  const nodeData = data as unknown as DailyChecklistCardData;
  const positionLocked = Boolean(nodeData.positionLocked);

  const [store, setStore] = useState<DailyChecklistStore | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [recoveredInfo, setRecoveredInfo] = useState<{ from: string; date?: string } | null>(null);
  const [saveStatus, setSaveStatus] = useState<'saved' | 'saving' | 'error' | 'conflict'>('saved');
  const [activeDate, setActiveDate] = useState<string>(() => getEffectiveDateKey(new Date(), 0));

  const storeRef = useRef<DailyChecklistStore | null>(null);
  useEffect(() => {
    storeRef.current = store;
  }, [store]);

  const persistStore = useCallback((nextStore: DailyChecklistStore) => {
    setStore(nextStore);
    storeRef.current = nextStore;
    scheduleDailyChecklistSave(nextStore, (status) => {
      setSaveStatus(status);
    });
  }, []);

  const runEnsureToday = useCallback((sourceStore: DailyChecklistStore, persistIfCreated: boolean) => {
    const res = ensureDay(sourceStore, undefined, new Date());
    setActiveDate((prev) => (prev === res.dateKey ? prev : res.dateKey));
    if (res.created) {
      if (persistIfCreated) {
        persistStore(res.store);
      } else {
        setStore(res.store);
        storeRef.current = res.store;
      }
    }
    return res;
  }, [persistStore]);

  useEffect(() => {
    let cancelled = false;
    const loadInitial = async () => {
      const res = await loadDailyChecklistStoreAsync();
      if (cancelled) return;
      if ('error' in res) {
        setLoadError(
          res.message ||
            `Could not load dailyChecklist.json${res.filePath ? ` (${res.filePath})` : ''}.`
        );
        return;
      }
      setLoadError(null);
      if (res.recoveredFrom) {
        setRecoveredInfo({ from: res.recoveredFrom, date: res.recoveredDate });
        const ensured = ensureDay(res.store, undefined, new Date());
        setStore(ensured.store);
        storeRef.current = ensured.store;
        setActiveDate(ensured.dateKey);
        return;
      }
      setRecoveredInfo(null);
      const ensured = ensureDay(res.store, undefined, new Date());
      setStore(ensured.store);
      storeRef.current = ensured.store;
      setActiveDate(ensured.dateKey);
      if (ensured.created) {
        await saveDailyChecklistStoreAsync(ensured.store);
      }
    };

    void loadInitial();
    const handleImported = () => {
      void loadInitial();
    };
    const handleExternalUpdate = () => {
      // Handled when store reload is needed cleanly
    };
    window.addEventListener('ur-space:stores-imported', handleImported);
    window.addEventListener(DAILY_CHECKLIST_UPDATED_EVENT, handleExternalUpdate);
    return () => {
      cancelled = true;
      window.removeEventListener('ur-space:stores-imported', handleImported);
      window.removeEventListener(DAILY_CHECKLIST_UPDATED_EVENT, handleExternalUpdate);
    };
  }, []);

  useEffect(() => {
    const checkRollover = () => {
      const current = storeRef.current;
      if (!current || recoveredInfo) return;
      const todayKey = getEffectiveDateKey(new Date(), current.settings.dayStartHour);
      if (!current.days[todayKey]) {
        runEnsureToday(current, true);
      }
    };
    const handleFocus = () => checkRollover();
    window.addEventListener('focus', handleFocus);
    const timer = window.setInterval(checkRollover, 60_000);
    return () => {
      window.removeEventListener('focus', handleFocus);
      window.clearInterval(timer);
    };
  }, [recoveredInfo, runEnsureToday]);

  const currentDay = store?.days[activeDate];
  const tasks = currentDay?.tasks ?? [];
  const doneCount = tasks.filter((t) => t.done).length;
  const progressPct = tasks.length > 0 ? Math.round((doneCount / tasks.length) * 100) : 0;

  return (
    <div
      onWheelCapture={handleCtrlWheelZoom}
      className={`group/card bg-white dark:bg-slate-900 border-2 border-slate-200 dark:border-slate-700/80 rounded-2xl shadow-xl p-4 w-full h-full min-w-[290px] min-h-[320px] flex flex-col text-slate-800 dark:text-slate-100 transition-all ${
        selected ? 'ring-2 ring-indigo-500/80 shadow-2xl' : positionLocked ? LOCKED_CARD_RING_CLASS : ''
      }`}
    >
      <NodeResizer
        minWidth={290}
        minHeight={320}
        isVisible={selected && !positionLocked}
        lineClassName="!border-indigo-400 !border-dashed"
        handleClassName="!w-3 !h-3 !bg-white !border-2 !border-indigo-600 !rounded-full shadow-md"
      />

      <Handle
        type="target"
        position={Position.Top}
        className={`!w-2.5 !h-2.5 !bg-indigo-500 transition-opacity opacity-0 group-hover/card:opacity-100 ${
          selected ? '!opacity-100' : ''
        }`}
      />

      <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800 mb-3 shrink-0">
        <div
          onDoubleClick={handleZoomToCard}
          title="Double-click to zoom canvas to this card"
          className="nodrag cursor-default font-semibold tracking-[-0.02em] text-sm truncate mr-2"
        >
          Checklist for {formatChecklistHeadingDate(activeDate)}
        </div>
        <div className="nodrag flex items-center gap-0.5 shrink-0">
          {saveStatus === 'saving' && (
            <span className="text-[10px] text-slate-400 dark:text-slate-400 mr-1">Saving</span>
          )}
          <CardPositionLockButton
            locked={positionLocked}
            onToggle={() => nodeData.onTogglePositionLock?.(id)}
          />
          <button
            type="button"
            onClick={() => nodeData.onDelete?.(id)}
            className="p-1 hover:bg-red-500/10 text-red-500 rounded transition opacity-70 hover:opacity-100"
            title="Delete Daily Checklist card"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {loadError ? (
        <div className="nodrag flex-1 flex flex-col items-center justify-center text-center gap-2 p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-600 dark:text-red-300">
          <AlertTriangle className="w-5 h-5" />
          <p>{loadError}</p>
        </div>
      ) : recoveredInfo && store ? (
        <div className="nodrag mb-3 p-2.5 rounded-xl bg-amber-500/15 border border-amber-500/30 text-xs space-y-2 shrink-0">
          <p className="font-medium text-amber-800 dark:text-amber-200">
            Recovered daily checklist from {recoveredInfo.from}. Review before saving new changes.
          </p>
          <button
            type="button"
            onClick={() => {
              void acceptDailyChecklistRecoveryAsync(store).then((ok) => {
                if (ok) {
                  setRecoveredInfo(null);
                  nodeData.onToast?.('Accepted recovered Daily Checklist data');
                }
              });
            }}
            className="px-2.5 py-1 rounded-lg bg-amber-500 text-white font-semibold text-xs hover:bg-amber-600 transition"
          >
            Accept Recovery
          </button>
        </div>
      ) : null}

      <div className="mb-3 shrink-0">
        <div className="flex justify-between text-xs text-slate-600 dark:text-slate-300 mb-1 font-medium">
          <span>Progress</span>
          <span>
            {doneCount}/{tasks.length} ({progressPct}%)
          </span>
        </div>
        <div className="w-full bg-slate-100 dark:bg-slate-800 h-1.5 rounded-full overflow-hidden">
          <div
            className="bg-indigo-500 h-full transition-all duration-300 rounded-full"
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </div>

      <div className="nodrag nowheel space-y-1.5 flex-1 overflow-y-auto pr-1 min-h-[60px]">
        {tasks.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-300 italic text-center py-4">
            No routine tasks scheduled for today.
          </p>
        ) : (
          tasks.map((task) => (
            <div
              key={task.id}
              className="flex items-center gap-2 p-1.5 rounded-lg text-xs text-slate-700 dark:text-slate-200"
            >
              {task.done ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
              ) : (
                <Circle className="w-4 h-4 text-slate-400 dark:text-slate-300 shrink-0" />
              )}
              <span className={task.done ? 'line-through text-slate-500 dark:text-slate-300/80' : ''}>
                {task.text}
              </span>
            </div>
          ))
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
