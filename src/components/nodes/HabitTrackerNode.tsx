import React, { useMemo, useState } from 'react';
import { Handle, Position, NodeResizer, type NodeProps } from '@xyflow/react';
import { useNodeCtrlWheelZoom, useZoomToCard } from '../../utils/canvasWheelZoom';
import {
  BarChart3,
  Check,
  Flame,
  Grid3X3,
  Minus,
  Pencil,
  Plus,
  Snowflake,
  Trash2,
  X,
} from 'lucide-react';
import confetti from 'canvas-confetti';
import type {
  HabitData,
  HabitFrequency,
  HabitItem,
  NodeCallbacks,
} from '../../types/canvas';
import { getTodayDateKey } from '../../utils/journalAnalytics';
import {
  buildHabitHeatmap,
  computeHabitStats,
  computeTodaySummary,
  getHabitCountOnDate,
  getHabitDayStatus,
  getHabitFrequency,
  getHabitTargetCount,
  getLastNDays,
  getNormalizedHabitColor,
  HABIT_COLORS,
  type HabitHeatmapCell,
} from '../../utils/habitAnalytics';
import { HabitHistoryModal } from '../HabitHistoryModal';
import { CardPositionLockButton, LOCKED_CARD_RING_CLASS } from './CardPositionLockButton';

type HabitNodeData = HabitData & NodeCallbacks;

type AddPresetMode =
  | 'daily'
  | 'weekdays'
  | 'weekly_3'
  | 'weekly_5'
  | 'count_2'
  | 'count_4'
  | 'count_8';

const ADD_PRESET_OPTIONS: Array<{ value: AddPresetMode; label: string }> = [
  { value: 'daily', label: 'Daily' },
  { value: 'weekdays', label: 'Mon–Fri' },
  { value: 'weekly_3', label: '3x / wk' },
  { value: 'weekly_5', label: '5x / wk' },
  { value: 'count_2', label: '2x / day' },
  { value: 'count_4', label: '4x / day' },
  { value: 'count_8', label: '8x / day' },
];

function getMiniHeatmapCellClass(level: 0 | 1 | 2 | 3 | 4): string {
  switch (level) {
    case 4:
      return 'bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.45)]';
    case 3:
      return 'bg-emerald-500';
    case 2:
      return 'bg-emerald-600/80 dark:bg-emerald-700';
    case 1:
      return 'bg-emerald-200 dark:bg-emerald-950/90 border border-emerald-500/40';
    default:
      return 'bg-slate-200/80 dark:bg-slate-800/80';
  }
}

function resolveAddPreset(mode: AddPresetMode): {
  frequency: HabitFrequency;
  weeklyTarget?: number;
  targetCount?: number;
} {
  switch (mode) {
    case 'weekdays':
      return { frequency: 'weekdays' };
    case 'weekly_3':
      return { frequency: 'weekly_target', weeklyTarget: 3 };
    case 'weekly_5':
      return { frequency: 'weekly_target', weeklyTarget: 5 };
    case 'count_2':
      return { frequency: 'daily', targetCount: 2 };
    case 'count_4':
      return { frequency: 'daily', targetCount: 4 };
    case 'count_8':
      return { frequency: 'daily', targetCount: 8 };
    default:
      return { frequency: 'daily' };
  }
}

export const HabitTrackerNode: React.FC<NodeProps> = ({ id, data, selected }) => {
  const handleCtrlWheelZoom = useNodeCtrlWheelZoom();
  const handleZoomToCard = useZoomToCard(id);
  const nodeData = data as unknown as HabitNodeData;
  const positionLocked = Boolean(nodeData.positionLocked);
  const [newHabitName, setNewHabitName] = useState('');
  const [newHabitColorIdx, setNewHabitColorIdx] = useState(0);
  const [newHabitMode, setNewHabitMode] = useState<AddPresetMode>('daily');
  const [showDueOnly, setShowDueOnly] = useState(false);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [hoveredCell, setHoveredCell] = useState<HabitHeatmapCell | null>(null);

  // Inline habit edit state
  const [editingHabitId, setEditingHabitId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editFrequency, setEditFrequency] = useState<HabitFrequency>('daily');
  const [editWeeklyTarget, setEditWeeklyTarget] = useState(5);
  const [editTargetCount, setEditTargetCount] = useState(1);
  const [editUnit, setEditUnit] = useState('');

  const todayKey = getTodayDateKey();
  const days = useMemo(() => getLastNDays(7, todayKey), [todayKey]);
  const title = nodeData.title ?? '';
  const habits: HabitItem[] = useMemo(
    () => (Array.isArray(nodeData.habits) ? nodeData.habits : []),
    [nodeData.habits]
  );
  const showHeatmap = nodeData.showHeatmap ?? true;

  const todaySummary = useMemo(() => computeTodaySummary(habits, todayKey), [habits, todayKey]);
  const heatmapCells = useMemo(
    () => buildHabitHeatmap(habits, todayKey, 10),
    [habits, todayKey]
  );

  const habitStatsMap = useMemo(() => {
    const map = new Map<string, ReturnType<typeof computeHabitStats>>();
    for (const h of habits) {
      map.set(h.id, computeHabitStats(h, todayKey));
    }
    return map;
  }, [habits, todayKey]);

  const overviewStats = useMemo(() => {
    if (habits.length === 0) return { avgStrength: 0, bestStreak: 0 };
    let sumStrength = 0;
    let best = 0;
    for (const h of habits) {
      const s = habitStatsMap.get(h.id);
      if (!s) continue;
      sumStrength += s.strengthPct;
      if (s.bestStreak > best) best = s.bestStreak;
    }
    return {
      avgStrength: Math.round(sumStrength / habits.length),
      bestStreak: best,
    };
  }, [habits, habitStatsMap]);

  const visibleHabits = useMemo(() => {
    if (!showDueOnly) return habits;
    return habits.filter((h) => getHabitDayStatus(h, todayKey) !== 'rest');
  }, [habits, showDueOnly, todayKey]);

  const commitHabits = (nextHabits: HabitItem[]) => {
    const synced = nextHabits.map((h) => ({
      ...h,
      streak: computeHabitStats(h, todayKey).currentStreak,
    }));
    nodeData.onUpdate?.(id, { habits: synced }, true);
  };

  const toggleDay = (habitId: string, dayKey: string, delta?: number) => {
    const updated = habits.map((h) => {
      if (h.id !== habitId) return h;

      const target = getHabitTargetCount(h);
      const nextFrozen = { ...(h.frozenDays || {}) };
      if (nextFrozen[dayKey]) delete nextFrozen[dayKey];

      if (target > 1) {
        const current = getHabitCountOnDate(h, dayKey);
        const nextCount =
          typeof delta === 'number'
            ? Math.max(0, Math.min(target, current + delta))
            : current >= target
              ? 0
              : current + 1;
        const nextCounts = { ...(h.counts || {}), [dayKey]: nextCount };
        const nextDays = { ...(h.days || {}), [dayKey]: nextCount >= target };

        if (nextCount >= target && current < target && dayKey === todayKey) {
          confetti({ particleCount: 25, spread: 60, origin: { y: 0.7 } });
          nodeData.onActivity?.(`Completed habit: "${h.name}" on ${dayKey}`, id);
        }
        return { ...h, days: nextDays, counts: nextCounts, frozenDays: nextFrozen };
      }

      const isCurrentlyDone = Boolean(h.days?.[dayKey]);
      const nextDays = { ...(h.days || {}), [dayKey]: !isCurrentlyDone };
      if (!isCurrentlyDone) {
        if (dayKey === todayKey) {
          confetti({ particleCount: 25, spread: 60, origin: { y: 0.7 } });
        }
        nodeData.onActivity?.(`Logged habit: "${h.name}" on ${dayKey}`, id);
      }

      return { ...h, days: nextDays, frozenDays: nextFrozen };
    });

    commitHabits(updated);
  };

  const toggleFreezeDay = (habitId: string, dayKey: string) => {
    const updated = habits.map((h) => {
      if (h.id !== habitId) return h;
      const isFrozen = Boolean(h.frozenDays?.[dayKey]);
      const nextFrozen = { ...(h.frozenDays || {}) };
      const nextDays = { ...(h.days || {}) };
      const nextCounts = h.counts ? { ...h.counts } : undefined;

      if (isFrozen) {
        delete nextFrozen[dayKey];
      } else {
        nextFrozen[dayKey] = true;
        delete nextDays[dayKey];
        if (nextCounts) delete nextCounts[dayKey];
        nodeData.onActivity?.(`Used streak freeze on "${h.name}" (${dayKey})`, id);
      }

      return {
        ...h,
        days: nextDays,
        ...(nextCounts ? { counts: nextCounts } : {}),
        frozenDays: nextFrozen,
      };
    });

    commitHabits(updated);
  };

  const cycleHabitColor = (habitId: string) => {
    const updated = habits.map((h) => {
      if (h.id !== habitId) return h;
      const curr = getNormalizedHabitColor(h);
      const idx = HABIT_COLORS.findIndex((c) => c.toLowerCase() === curr.toLowerCase());
      const nextColor = HABIT_COLORS[(idx + 1) % HABIT_COLORS.length];
      return { ...h, color: nextColor };
    });
    commitHabits(updated);
  };

  const addHabit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newHabitName.trim();
    if (!trimmed) return;
    const preset = resolveAddPreset(newHabitMode);
    const newHabit: HabitItem = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      name: trimmed,
      days: {},
      color: HABIT_COLORS[newHabitColorIdx],
      frequency: preset.frequency,
      ...(preset.weeklyTarget ? { weeklyTarget: preset.weeklyTarget } : {}),
      ...(preset.targetCount ? { targetCount: preset.targetCount } : {}),
      streak: 0,
      createdAt: todayKey,
    };
    const updated = [...habits, newHabit];
    setNewHabitName('');
    commitHabits(updated);
    nodeData.onActivity?.(`Created new habit: "${newHabit.name}"`, id);
  };

  const deleteHabit = (habitId: string) => {
    const updated = habits.filter((h) => h.id !== habitId);
    commitHabits(updated);
  };

  const beginEditHabit = (habit: HabitItem) => {
    setEditingHabitId(habit.id);
    setEditName(habit.name);
    setEditFrequency(getHabitFrequency(habit));
    setEditWeeklyTarget(habit.weeklyTarget ?? 5);
    setEditTargetCount(getHabitTargetCount(habit));
    setEditUnit(habit.unit ?? '');
  };

  const saveEditHabit = (habitId: string) => {
    const trimmed = editName.trim();
    if (!trimmed) return;
    const updated = habits.map((h) => {
      if (h.id !== habitId) return h;
      const cleanUnit = editUnit.trim();
      return {
        ...h,
        name: trimmed,
        frequency: editFrequency,
        weeklyTarget: editFrequency === 'weekly_target' ? editWeeklyTarget : undefined,
        targetCount: editTargetCount > 1 ? editTargetCount : undefined,
        unit: editTargetCount > 1 && cleanUnit ? cleanUnit : undefined,
      };
    });
    setEditingHabitId(null);
    commitHabits(updated);
  };

  // Micro Today ring geometry (20x20, r = 7.5)
  const ringR = 7.5;
  const ringC = 2 * Math.PI * ringR;
  const ringOffset = ringC * (1 - todaySummary.pct / 100);

  return (
    <div
      onWheelCapture={handleCtrlWheelZoom}
      className={`group/card bg-white dark:bg-slate-900 border-2 border-emerald-500/35 rounded-2xl shadow-xl p-3.5 w-full h-full min-w-[460px] min-h-[300px] flex flex-col text-slate-800 dark:text-slate-100 transition-all ${
        selected ? 'ring-2 ring-emerald-500/80 shadow-2xl border-emerald-500' : positionLocked ? LOCKED_CARD_RING_CLASS : ''
      }`}
    >
      <NodeResizer
        minWidth={460}
        minHeight={300}
        isVisible={selected && !positionLocked}
        lineClassName="!border-emerald-400 !border-dashed"
        handleClassName="!w-3 !h-3 !bg-white !border-2 !border-emerald-600 !rounded-full shadow-md"
      />

      <Handle
        type="target"
        position={Position.Top}
        className={`!w-2.5 !h-2.5 !bg-emerald-500 transition-opacity opacity-0 group-hover/card:opacity-100 ${
          selected ? '!opacity-100' : ''
        }`}
      />

      {/* Top Bento Header */}
      <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800 mb-2 shrink-0">
        <div className="flex items-center gap-2 flex-1 min-w-0">
          <Flame className="w-4 h-4 text-orange-500 fill-orange-500 shrink-0" />
          <input
            type="text"
            value={title}
            placeholder="Habit tracker title..."
            onChange={(e) => nodeData.onUpdate?.(id, { title: e.target.value }, true)}
            onDoubleClick={handleZoomToCard}
            title="Double-click to zoom canvas to this card"
            className="nodrag font-semibold tracking-[-0.02em] text-sm bg-transparent outline-none w-full min-w-0 placeholder:text-slate-500 dark:placeholder:text-slate-300/75"
          />
        </div>

        <div className="nodrag flex items-center gap-1.5 shrink-0">
          {/* Today Progress Ring Pill */}
          <div
            className={`flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-xs font-semibold ${
              todaySummary.pct === 100 && todaySummary.dueCount > 0
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-600 dark:text-emerald-300'
                : 'bg-slate-100/80 dark:bg-slate-800/90 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
            }`}
            title={`Today's completion: ${todaySummary.doneCount} of ${todaySummary.dueCount} due`}
          >
            <svg className="w-4 h-4 -rotate-90 shrink-0" viewBox="0 0 20 20">
              <circle
                cx="10"
                cy="10"
                r={ringR}
                fill="none"
                strokeWidth="2.5"
                className="stroke-slate-300 dark:stroke-slate-700"
              />
              <circle
                cx="10"
                cy="10"
                r={ringR}
                fill="none"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeDasharray={ringC}
                strokeDashoffset={ringOffset}
                className="stroke-emerald-500 transition-all duration-300"
              />
            </svg>
            <span>
              {todaySummary.doneCount}/{todaySummary.dueCount}
            </span>
          </div>

          <button
            type="button"
            onClick={() => setShowDueOnly((v) => !v)}
            className={`px-2 py-0.5 rounded-lg border text-xs font-semibold transition ${
              showDueOnly
                ? 'bg-emerald-600 border-emerald-600 text-white'
                : 'bg-slate-100/80 dark:bg-slate-800/80 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-700'
            }`}
            title="Toggle between all habits and habits due today"
          >
            {showDueOnly ? 'Due' : 'All'}
          </button>

          <button
            type="button"
            onClick={() => nodeData.onUpdate?.(id, { showHeatmap: !showHeatmap }, true)}
            className={`p-1 rounded-lg border transition ${
              showHeatmap
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-600 dark:text-emerald-300'
                : 'bg-slate-100/80 dark:bg-slate-800/80 border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-300 hover:bg-slate-200/70'
            }`}
            title="Toggle 10-week consistency heatmap strip"
          >
            <Grid3X3 className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => setIsHistoryOpen(true)}
            className="p-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100/80 dark:bg-slate-800/80 hover:bg-slate-200/70 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-200 transition"
            title="Open detailed analytics, heatmap & export"
          >
            <BarChart3 className="w-3.5 h-3.5" />
          </button>

          <CardPositionLockButton
            locked={positionLocked}
            onToggle={() => nodeData.onTogglePositionLock?.(id)}
          />
          <button
            type="button"
            onClick={() => nodeData.onDelete?.(id)}
            className="p-1 hover:bg-red-500/10 text-red-500 rounded-lg transition opacity-70 hover:opacity-100"
            title="Delete habit tracker"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Collapsible 10-Week Consistency Heatmap Strip */}
      {showHeatmap && (
        <div className="nodrag shrink-0 mb-2.5 rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 px-2.5 py-2 flex items-center justify-between gap-3">
          <div className="inline-grid grid-flow-col grid-rows-7 gap-[2.5px] shrink-0">
            {heatmapCells.map((cell) => {
              const isFuture = cell.dateKey > todayKey;
              return (
                <div
                  key={cell.dateKey}
                  onMouseEnter={() => !isFuture && setHoveredCell(cell)}
                  onMouseLeave={() => setHoveredCell(null)}
                  className={`w-2.5 h-2.5 rounded-[2px] transition ${
                    isFuture
                      ? 'bg-transparent border border-slate-200/30 dark:border-slate-800/40 opacity-30'
                      : `${getMiniHeatmapCellClass(cell.level)} hover:scale-125`
                  }`}
                />
              );
            })}
          </div>

          <div className="flex-1 min-w-0 text-right space-y-0.5">
            {hoveredCell ? (
              <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-300 truncate">
                {hoveredCell.dateKey}: {hoveredCell.doneCount}/{hoveredCell.dueCount} done
                {hoveredCell.frozenCount > 0 ? ` · ${hoveredCell.frozenCount} ❄` : ''}
              </p>
            ) : (
              <p className="text-xs font-semibold text-slate-700 dark:text-slate-200 truncate">
                10w Momentum · {overviewStats.avgStrength}% 30d strength
              </p>
            )}
            <p className="text-xs text-slate-600 dark:text-slate-300 truncate">
              Best streak: {overviewStats.bestStreak}d · Right-click day = Freeze ❄
            </p>
          </div>
        </div>
      )}

      {/* Column Headers */}
      <div className="flex items-center justify-end gap-1 mb-1.5 pr-1 text-xs font-semibold text-slate-600 dark:text-slate-300 shrink-0">
        <div className="flex-1 min-w-[140px] text-left pl-1">Habit</div>
        <div className="w-14 text-center">Str / 🔥</div>
        {days.map((d) => (
          <div
            key={d.key}
            className={`w-7 text-center rounded py-0.5 ${
              d.isToday
                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 font-bold'
                : ''
            }`}
          >
            {d.label}
          </div>
        ))}
        <div className="w-8" />
      </div>

      {/* Bento Habit Rows */}
      <div className="nodrag nowheel space-y-1.5 flex-1 overflow-y-auto mb-2.5 pr-0.5 min-h-[76px]">
        {visibleHabits.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-300 italic text-center py-4">
            {habits.length === 0
              ? 'No habits yet. Pick a color, schedule, and add one below.'
              : 'All remaining habits are on a scheduled rest day today.'}
          </p>
        ) : (
          visibleHabits.map((habit) => {
            const color = getNormalizedHabitColor(habit);
            const stats = habitStatsMap.get(habit.id) ?? computeHabitStats(habit, todayKey);
            const target = getHabitTargetCount(habit);
            const freq = getHabitFrequency(habit);
            const todayCount = getHabitCountOnDate(habit, todayKey);
            const isEditing = editingHabitId === habit.id;

            if (isEditing) {
              return (
                <div
                  key={habit.id}
                  className="rounded-xl border border-emerald-500/50 bg-slate-50 dark:bg-slate-950/70 p-2 space-y-1.5 text-xs"
                >
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      className="flex-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md px-2 py-1 text-xs font-medium outline-none focus:border-emerald-500"
                      placeholder="Habit name..."
                    />
                    <button
                      type="button"
                      onClick={() => saveEditHabit(habit.id)}
                      className="p-1 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white"
                      title="Save changes"
                    >
                      <Check className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingHabitId(null)}
                      className="p-1 rounded-md border border-slate-200 dark:border-slate-700 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                      title="Cancel"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <select
                      value={editFrequency}
                      onChange={(e) => setEditFrequency(e.target.value as HabitFrequency)}
                      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md px-1.5 py-0.5 text-xs outline-none"
                    >
                      <option value="daily">Daily</option>
                      <option value="weekdays">Mon–Fri</option>
                      <option value="weekly_target">X / week</option>
                    </select>
                    {editFrequency === 'weekly_target' && (
                      <input
                        type="number"
                        min={1}
                        max={7}
                        value={editWeeklyTarget}
                        onChange={(e) => setEditWeeklyTarget(Math.max(1, Math.min(7, Number(e.target.value) || 1)))}
                        className="w-12 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md px-1.5 py-0.5 text-xs"
                        title="Target days per week"
                      />
                    )}
                    <label className="flex items-center gap-1 text-xs text-slate-600 dark:text-slate-300">
                      Target/day:
                      <input
                        type="number"
                        min={1}
                        max={99}
                        value={editTargetCount}
                        onChange={(e) => setEditTargetCount(Math.max(1, Math.min(99, Number(e.target.value) || 1)))}
                        className="w-12 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md px-1.5 py-0.5 text-xs"
                      />
                    </label>
                    {editTargetCount > 1 && (
                      <input
                        type="text"
                        value={editUnit}
                        maxLength={12}
                        onChange={(e) => setEditUnit(e.target.value)}
                        placeholder="unit (e.g. hrs)"
                        className="w-24 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md px-1.5 py-0.5 text-xs"
                      />
                    )}
                  </div>
                </div>
              );
            }

            const progressPct = target > 1 ? Math.min(100, Math.round((todayCount / target) * 100)) : 0;

            return (
              <div
                key={habit.id}
                className="relative flex items-center gap-1 group rounded-xl border border-slate-200/70 dark:border-slate-800/90 bg-slate-50/50 dark:bg-slate-950/35 px-2 py-1.5 hover:border-slate-300 dark:hover:border-slate-700 transition overflow-hidden"
              >
                {/* Subtle counter progress tint */}
                {target > 1 && progressPct > 0 && (
                  <div
                    style={{ width: `${progressPct}%`, backgroundColor: `${color}1f` }}
                    className="absolute inset-y-0 left-0 pointer-events-none transition-all duration-300"
                  />
                )}

                {/* Color Dot (click to cycle color) */}
                <button
                  type="button"
                  onClick={() => cycleHabitColor(habit.id)}
                  style={{ backgroundColor: color }}
                  className="relative w-2.5 h-2.5 rounded-full shrink-0 hover:scale-125 transition mr-1"
                  title="Click to cycle habit color"
                />

                {/* Habit Name + Sub-metadata */}
                <div
                  onDoubleClick={() => beginEditHabit(habit)}
                  className="relative flex-1 min-w-[126px] pr-1 cursor-text"
                  title="Double-click to edit habit"
                >
                  <div className="text-xs font-medium truncate leading-tight">
                    {habit.name}
                  </div>
                  <div className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 leading-tight mt-0.5">
                    {freq === 'weekdays' && <span>Mon–Fri</span>}
                    {freq === 'weekly_target' && (
                      <span>
                        {stats.weeklyDone}/{stats.weeklyTarget} wk
                      </span>
                    )}
                    {target > 1 && (
                      <span className="inline-flex items-center gap-0.5 font-semibold text-slate-700 dark:text-slate-200">
                        <button
                          type="button"
                          onClick={() => toggleDay(habit.id, todayKey, -1)}
                          className="p-0.5 rounded hover:bg-slate-200 dark:hover:bg-slate-800"
                          title="Decrease today's count"
                        >
                          <Minus className="w-2.5 h-2.5" />
                        </button>
                        <span>
                          {todayCount}/{target}
                          {habit.unit ? ` ${habit.unit}` : ''}
                        </span>
                        <button
                          type="button"
                          onClick={() => toggleDay(habit.id, todayKey, 1)}
                          className="p-0.5 rounded hover:bg-slate-200 dark:hover:bg-slate-800"
                          title="Increase today's count"
                        >
                          <Plus className="w-2.5 h-2.5" />
                        </button>
                      </span>
                    )}
                    {stats.bestStreak >= 2 && <span>Best {stats.bestStreak}d</span>}
                  </div>
                </div>

                {/* 30d Strength % + Full Streak */}
                <div className="relative w-14 flex items-center justify-center gap-1 shrink-0 text-xs">
                  <span className="text-slate-600 dark:text-slate-300 font-medium">
                    {stats.strengthPct}%
                  </span>
                  <span
                    className={`font-bold ${
                      stats.currentStreak > 0 ? 'text-orange-500' : 'text-slate-500 dark:text-slate-300'
                    }`}
                  >
                    {stats.currentStreak}
                  </span>
                </div>

                {/* 7-Day Interactive Matrix Cells */}
                {days.map((d) => {
                  const status = getHabitDayStatus(habit, d.key);
                  const countOnDay = getHabitCountOnDate(habit, d.key);
                  const isDone = status === 'done';
                  const isFrozen = status === 'frozen';
                  const isPartial = status === 'partial';
                  const isRest = status === 'rest';

                  return (
                    <div key={d.key} className="relative w-7 flex justify-center shrink-0">
                      <button
                        type="button"
                        onClick={() => toggleDay(habit.id, d.key)}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          toggleFreezeDay(habit.id, d.key);
                        }}
                        style={isDone ? { backgroundColor: color } : undefined}
                        className={`w-5 h-5 rounded-md flex items-center justify-center text-xs font-bold transition-all ${
                          isDone
                            ? 'text-white shadow-sm'
                            : isFrozen
                              ? 'bg-sky-500/20 text-sky-400 border border-sky-400/60'
                              : isPartial
                                ? 'bg-amber-500/20 text-amber-400 border border-amber-400/60'
                                : isRest
                                  ? 'bg-slate-100/50 dark:bg-slate-900/50 text-slate-500 dark:text-slate-300/75'
                                  : d.isToday
                                    ? 'border border-emerald-400/90 bg-emerald-50 dark:bg-emerald-950/40'
                                    : 'bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700'
                        }`}
                        title={`${habit.name} (${d.key}) — Click to log · Right-click to freeze streak`}
                      >
                        {isDone ? (
                          <Check className="w-3 h-3 stroke-[3]" />
                        ) : isFrozen ? (
                          <Snowflake className="w-3 h-3" />
                        ) : isPartial ? (
                          countOnDay
                        ) : isRest ? (
                          '–'
                        ) : null}
                      </button>
                    </div>
                  );
                })}

                {/* Edit & Delete actions on hover */}
                <div className="relative w-8 flex items-center justify-end gap-0.5 shrink-0 opacity-0 group-hover:opacity-100 transition">
                  <button
                    type="button"
                    onClick={() => beginEditHabit(habit)}
                    className="p-0.5 text-slate-400 hover:text-emerald-400 transition"
                    title="Edit habit schedule / target"
                  >
                    <Pencil className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => deleteHabit(habit.id)}
                    className="p-0.5 text-slate-400 hover:text-red-500 transition"
                    title="Remove habit"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Quick-Add Bento Footer */}
      <form
        onSubmit={addHabit}
        className="nodrag flex items-center gap-1.5 pt-2 border-t border-slate-100 dark:border-slate-800 shrink-0"
      >
        <button
          type="button"
          onClick={() => setNewHabitColorIdx((i) => (i + 1) % HABIT_COLORS.length)}
          style={{ backgroundColor: HABIT_COLORS[newHabitColorIdx] }}
          className="w-4 h-4 rounded-full shrink-0 border border-white/50 hover:scale-110 transition"
          title="Cycle color for new habit"
        />
        <input
          type="text"
          placeholder="New habit name..."
          value={newHabitName}
          onChange={(e) => setNewHabitName(e.target.value)}
          className="flex-1 min-w-0 bg-slate-100 dark:bg-slate-800 text-xs px-2.5 py-1.5 rounded-lg outline-none placeholder:text-slate-500 dark:placeholder:text-slate-300/75 focus:ring-1 focus:ring-emerald-500"
        />
        <select
          value={newHabitMode}
          onChange={(e) => setNewHabitMode(e.target.value as AddPresetMode)}
          className="bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-medium px-2 py-1.5 rounded-lg outline-none text-slate-700 dark:text-slate-200 shrink-0"
          title="Schedule or daily target for new habit"
        >
          {ADD_PRESET_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
        <button
          type="submit"
          disabled={!newHabitName.trim()}
          className="px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-xs font-semibold rounded-lg transition flex items-center gap-1 shrink-0"
          title="Add habit"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Add</span>
        </button>
      </form>

      <Handle
        type="source"
        position={Position.Bottom}
        className={`!w-2.5 !h-2.5 !bg-emerald-500 transition-opacity opacity-0 group-hover/card:opacity-100 ${
          selected ? '!opacity-100' : ''
        }`}
      />

      {isHistoryOpen && (
        <HabitHistoryModal
          title={title}
          habits={habits}
          onClose={() => setIsHistoryOpen(false)}
        />
      )}
    </div>
  );
};
