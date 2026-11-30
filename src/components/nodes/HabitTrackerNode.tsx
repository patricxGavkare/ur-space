import React, { useState } from 'react';
import { Handle, Position, NodeResizer, type NodeProps } from '@xyflow/react';
import { Flame, Plus, Trash2, Check } from 'lucide-react';
import confetti from 'canvas-confetti';
import type { HabitData, HabitItem } from '../../types/canvas';

const getLast7Days = () => {
  const days: { key: string; label: string; isToday: boolean }[] = [];
  const today = new Date();
  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setDate(today.getDate() - i);
    const key = d.toISOString().split('T')[0];
    const label = d.toLocaleDateString('en-US', { weekday: 'narrow' });
    days.push({ key, label, isToday: i === 0 });
  }
  return days;
};

export const HabitTrackerNode: React.FC<NodeProps> = ({ id, data, selected }) => {
  const nodeData = data as unknown as HabitData & { 
    onDelete?: (id: string) => void; 
    onUpdate?: (id: string, patch: Partial<HabitData>) => void;
    onActivity?: (action: string) => void;
  };

  const days = getLast7Days();
  const [title, setTitle] = useState(nodeData.title || 'Daily Habit Tracker');
  const [habits, setHabits] = useState<HabitItem[]>(nodeData.habits || [
    { id: '1', name: 'Code 1hr / DSA', days: { [days[6].key]: true, [days[5].key]: true }, streak: 2 },
    { id: '2', name: 'Workout / Walk', days: { [days[6].key]: true }, streak: 1 },
    { id: '3', name: 'Read Research/Book', days: {}, streak: 0 },
  ]);
  const [newHabitName, setNewHabitName] = useState('');

  const toggleDay = (habitId: string, dayKey: string) => {
    const updated = habits.map(h => {
      if (h.id !== habitId) return h;
      const isCurrentlyDone = !!h.days[dayKey];
      const newDays = { ...h.days, [dayKey]: !isCurrentlyDone };
      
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
          origin: { y: 0.7 }
        });
        nodeData.onActivity?.(`Logged habit: "${h.name}" on ${dayKey}`);
      }

      return {
        ...h,
        days: newDays,
        streak: currentStreak
      };
    });

    setHabits(updated);
    nodeData.onUpdate?.(id, { habits: updated });
  };

  const addHabit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newHabitName.trim()) return;
    const newH: HabitItem = {
      id: Date.now().toString(),
      name: newHabitName.trim(),
      days: {},
      streak: 0
    };
    const updated = [...habits, newH];
    setHabits(updated);
    setNewHabitName('');
    nodeData.onUpdate?.(id, { habits: updated });
    nodeData.onActivity?.(`Created new habit: "${newH.name}"`);
  };

  const deleteHabit = (habitId: string) => {
    const updated = habits.filter(h => h.id !== habitId);
    setHabits(updated);
    nodeData.onUpdate?.(id, { habits: updated });
  };

  return (
    <div className={`bg-white dark:bg-slate-900 border-2 border-emerald-500/40 rounded-2xl shadow-xl p-4 w-full h-full min-w-[300px] min-h-[220px] flex flex-col text-slate-800 dark:text-slate-100 transition-all ${selected ? 'ring-2 ring-emerald-500/80 shadow-2xl' : ''}`}>
      <NodeResizer
        minWidth={280}
        minHeight={200}
        isVisible={selected}
        lineClassName="!border-emerald-400 !border-dashed"
        handleClassName="!w-3 !h-3 !bg-white !border-2 !border-emerald-600 !rounded-full shadow-md"
      />

      <Handle type="target" position={Position.Top} className="!w-2.5 !h-2.5 !bg-emerald-500" />
      
      {/* Header */}
      <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800 mb-3 shrink-0">
        <div className="flex items-center gap-2">
          <Flame className="w-4 h-4 text-orange-500 fill-orange-500" />
          <input
            type="text"
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              nodeData.onUpdate?.(id, { title: e.target.value });
            }}
            className="font-bold text-sm bg-transparent outline-none"
          />
        </div>
        <button
          onClick={() => nodeData.onDelete?.(id)}
          className="p-1 hover:bg-red-500/10 text-red-500 rounded transition opacity-70 hover:opacity-100"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Days Header */}
      <div className="flex items-center justify-end gap-1.5 mb-2 pr-1 text-[10px] font-semibold text-slate-400 shrink-0">
        <div className="flex-1 text-left text-slate-500 dark:text-slate-400">Habit</div>
        <div className="w-6 text-center">🔥</div>
        {days.map(d => (
          <div 
            key={d.key} 
            className={`w-5 text-center ${d.isToday ? 'text-emerald-500 font-bold' : ''}`}
          >
            {d.label}
          </div>
        ))}
        <div className="w-4"></div>
      </div>

      {/* Habit Rows */}
      <div className="space-y-2 flex-1 overflow-y-auto mb-3 pr-1 min-h-[60px]">
        {habits.map((habit) => (
          <div key={habit.id} className="flex items-center gap-1.5 group">
            <div className="flex-1 text-xs truncate font-medium" title={habit.name}>
              {habit.name}
            </div>
            
            <div className="w-6 text-center text-xs font-bold text-orange-500">
              {habit.streak}
            </div>

            {/* Checkboxes for 7 days */}
            {days.map(d => {
              const isDone = !!habit.days[d.key];
              return (
                <button
                  key={d.key}
                  onClick={() => toggleDay(habit.id, d.key)}
                  className={`w-5 h-5 rounded flex items-center justify-center text-[10px] transition-all ${
                    isDone 
                      ? 'bg-emerald-500 text-white shadow-sm' 
                      : d.isToday 
                        ? 'border border-emerald-400/80 bg-emerald-50 dark:bg-emerald-950/30' 
                        : 'bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                  title={`${habit.name} on ${d.key}`}
                >
                  {isDone && <Check className="w-3 h-3 stroke-[3]" />}
                </button>
              );
            })}

            <button
              onClick={() => deleteHabit(habit.id)}
              className="w-4 opacity-0 group-hover:opacity-100 hover:text-red-500 text-slate-400 transition"
            >
              <Trash2 className="w-3 h-3" />
            </button>
          </div>
        ))}
      </div>

      {/* Add Habit Form */}
      <form onSubmit={addHabit} className="flex items-center gap-1.5 pt-2 border-t border-slate-100 dark:border-slate-800 shrink-0">
        <input
          type="text"
          placeholder="New habit name..."
          value={newHabitName}
          onChange={(e) => setNewHabitName(e.target.value)}
          className="flex-1 bg-slate-100 dark:bg-slate-800 text-xs px-2.5 py-1.5 rounded-md outline-none placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:ring-1 focus:ring-emerald-500"
        />
        <button
          type="submit"
          disabled={!newHabitName.trim()}
          className="p-1.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white rounded-md transition"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
      </form>

      <Handle type="source" position={Position.Bottom} className="!w-2.5 !h-2.5 !bg-emerald-500" />
    </div>
  );
};
