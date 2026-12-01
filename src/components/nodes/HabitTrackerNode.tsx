import React, { useState } from 'react';
import { Handle, Position, NodeResizer, type NodeProps } from '@xyflow/react';
import { Flame, Plus, Trash2, Check } from 'lucide-react';
import confetti from 'canvas-confetti';
import type { HabitData, HabitItem, NodeCallbacks } from '../../types/canvas';

function formatLocalDateKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function getLast7Days() {
  const days: { key: string; label: string; isToday: boolean }[] = [];
  const today = new Date();
  for (let i = 6; i >= 0; i--) {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i);
    days.push({
      key: formatLocalDateKey(d),
      label: d.toLocaleDateString('en-US', { weekday: 'short' }),
      isToday: i === 0,
    });
  }
  return days;
}

type HabitNodeData = HabitData & NodeCallbacks;

export const HabitTrackerNode: React.FC<NodeProps> = ({ id, data, selected }) => {
  const nodeData = data as unknown as HabitNodeData;
  const [newHabitName, setNewHabitName] = useState('');

  const days = getLast7Days();
  const title = nodeData.title ?? '';
  const habits: HabitItem[] = Array.isArray(nodeData.habits) ? nodeData.habits : [];

  const toggleDay = (habitId: string, dayKey: string) => {
    const updated = habits.map((h) => {
      if (h.id !== habitId) return h;
      const isCurrentlyDone = Boolean(h.days?.[dayKey]);
      const newDays = { ...(h.days || {}), [dayKey]: !isCurrentlyDone };

      let currentStreak = 0;
      for (let i = days.length - 1; i >= 0; i--) {
        if (newDays[days[i].key]) {
          currentStreak++;
        } else {
          break;
        }
      }

      if (!isCurrentlyDone) {
        confetti({
          particleCount: 25,
          spread: 60,
          origin: { y: 0.7 },
        });
        nodeData.onActivity?.(`Logged habit: "${h.name}" on ${dayKey}`, id);
      }

      return {
        ...h,
        days: newDays,
        streak: currentStreak,
      };
    });

    nodeData.onUpdate?.(id, { habits: updated }, true);
  };

  const addHabit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newHabitName.trim();
    if (!trimmed) return;
    const newHabit: HabitItem = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      name: trimmed,
      days: {},
      streak: 0,
    };
    const updated = [...habits, newHabit];
    setNewHabitName('');
    nodeData.onUpdate?.(id, { habits: updated }, true);
    nodeData.onActivity?.(`Created new habit: "${newHabit.name}"`, id);
  };

  const deleteHabit = (habitId: string) => {
    const updated = habits.filter((h) => h.id !== habitId);
    nodeData.onUpdate?.(id, { habits: updated }, true);
  };

  return (
    <div
      className={`group/card bg-white dark:bg-slate-900 border-2 border-emerald-500/40 rounded-2xl shadow-xl p-4 w-full h-full min-w-[400px] min-h-[210px] flex flex-col text-slate-800 dark:text-slate-100 transition-all ${
        selected ? 'ring-2 ring-emerald-500/80 shadow-2xl' : ''
      }`}
    >
      <NodeResizer
        minWidth={400}
        minHeight={210}
        isVisible={selected}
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

      <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800 mb-3 shrink-0">
        <div className="flex items-center gap-2 flex-1 mr-2">
          <Flame className="w-4 h-4 text-orange-500 fill-orange-500 shrink-0" />
          <input
            type="text"
            value={title}
            placeholder="Habit tracker title..."
            onChange={(e) => nodeData.onUpdate?.(id, { title: e.target.value }, true)}
            className="nodrag font-semibold tracking-[-0.02em] text-sm bg-transparent outline-none w-full placeholder:opacity-50"
          />
        </div>
        <button
          type="button"
          onClick={() => nodeData.onDelete?.(id)}
          className="nodrag p-1 hover:bg-red-500/10 text-red-500 rounded transition opacity-70 hover:opacity-100"
          title="Delete habit tracker"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="flex items-center justify-end gap-1.5 mb-2 pr-1 text-[11px] font-semibold text-slate-500 dark:text-slate-300 shrink-0">
        <div className="flex-1 min-w-[140px] text-left">Habit</div>
        <div className="w-7 text-center">🔥</div>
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
        <div className="w-4" />
      </div>

      <div className="nodrag space-y-2 flex-1 overflow-y-auto mb-3 pr-1 min-h-[60px]">
        {habits.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-300 italic text-center py-3">
            No habits yet. Add one below.
          </p>
        ) : (
          habits.map((habit) => (
            <div key={habit.id} className="flex items-center gap-1.5 group">
              <div className="flex-1 min-w-[140px] text-xs truncate font-medium" title={habit.name}>
                {habit.name}
              </div>

              <div className="w-7 text-center text-xs font-bold text-orange-500">
                {habit.streak}
              </div>

              {days.map((d) => {
                const isDone = Boolean(habit.days?.[d.key]);
                return (
                  <div key={d.key} className="w-7 flex justify-center">
                    <button
                      type="button"
                      onClick={() => toggleDay(habit.id, d.key)}
                      className={`w-5 h-5 rounded flex items-center justify-center text-[11px] transition-all ${
                        isDone
                          ? 'bg-emerald-500 text-white shadow-sm'
                          : d.isToday
                          ? 'border border-emerald-400/90 bg-emerald-50 dark:bg-emerald-950/40'
                          : 'bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700'
                      }`}
                      title={`${habit.name} on ${d.key}`}
                    >
                      {isDone && <Check className="w-3 h-3 stroke-[3]" />}
                    </button>
                  </div>
                );
              })}

              <button
                type="button"
                onClick={() => deleteHabit(habit.id)}
                className="w-4 opacity-0 group-hover:opacity-100 hover:text-red-500 text-slate-400 dark:text-slate-300 transition"
                title="Remove habit"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          ))
        )}
      </div>

      <form
        onSubmit={addHabit}
        className="nodrag flex items-center gap-1.5 pt-2 border-t border-slate-100 dark:border-slate-800 shrink-0"
      >
        <input
          type="text"
          placeholder="New habit name..."
          value={newHabitName}
          onChange={(e) => setNewHabitName(e.target.value)}
          className="flex-1 bg-slate-100 dark:bg-slate-800 text-xs px-2.5 py-1.5 rounded-md outline-none placeholder:text-slate-400 dark:placeholder:text-slate-300/70 focus:ring-1 focus:ring-emerald-500"
        />
        <button
          type="submit"
          disabled={!newHabitName.trim()}
          className="p-1.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white rounded-md transition"
          title="Add habit"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
      </form>

      <Handle
        type="source"
        position={Position.Bottom}
        className={`!w-2.5 !h-2.5 !bg-emerald-500 transition-opacity opacity-0 group-hover/card:opacity-100 ${
          selected ? '!opacity-100' : ''
        }`}
      />
    </div>
  );
};
