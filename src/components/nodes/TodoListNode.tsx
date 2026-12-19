import React, { useState } from 'react';
import { Handle, Position, NodeResizer, type NodeProps } from '@xyflow/react';
import { useNodeCtrlWheelZoom, useZoomToCard } from '../../utils/canvasWheelZoom';
import { Plus, Trash2, CheckCircle2, Circle } from 'lucide-react';
import type { NodeCallbacks, TodoData, TodoItem } from '../../types/canvas';
import { CardPositionLockButton, LOCKED_CARD_RING_CLASS } from './CardPositionLockButton';

type TodoNodeData = TodoData & NodeCallbacks;

export const TodoListNode: React.FC<NodeProps> = ({ id, data, selected }) => {
  const handleCtrlWheelZoom = useNodeCtrlWheelZoom();
  const handleZoomToCard = useZoomToCard(id);
  const nodeData = data as unknown as TodoNodeData;
  const positionLocked = Boolean(nodeData.positionLocked);
  const [newText, setNewText] = useState('');

  const title = nodeData.title ?? '';
  const items: TodoItem[] = Array.isArray(nodeData.items) ? nodeData.items : [];

  const toggleItem = (itemId: string) => {
    const updated = items.map((item) =>
      item.id === itemId ? { ...item, completed: !item.completed } : item
    );
    nodeData.onUpdate?.(id, { items: updated }, true);
    const target = updated.find((i) => i.id === itemId);
    if (target?.completed) {
      nodeData.onActivity?.(`Completed task: "${target.text}"`, id);
    }
  };

  const addItem = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newText.trim();
    if (!trimmed) return;
    const newItem: TodoItem = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      text: trimmed,
      completed: false,
    };
    const updated = [...items, newItem];
    setNewText('');
    nodeData.onUpdate?.(id, { items: updated }, true);
    nodeData.onActivity?.(`Added task: "${newItem.text}"`, id);
  };

  const deleteItem = (itemId: string) => {
    const updated = items.filter((item) => item.id !== itemId);
    nodeData.onUpdate?.(id, { items: updated }, true);
  };

  const completedCount = items.filter((i) => i.completed).length;
  const progressPct = items.length > 0 ? Math.round((completedCount / items.length) * 100) : 0;

  return (
    <div
      onWheelCapture={handleCtrlWheelZoom}
      className={`group/card bg-white dark:bg-slate-900 border-2 border-slate-200 dark:border-slate-700/80 rounded-2xl shadow-xl p-4 w-full h-full min-w-[240px] min-h-[200px] flex flex-col text-slate-800 dark:text-slate-100 transition-all ${
        selected ? 'ring-2 ring-indigo-500/80 shadow-2xl' : positionLocked ? LOCKED_CARD_RING_CLASS : ''
      }`}
    >
      <NodeResizer
        minWidth={240}
        minHeight={200}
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
        <input
          type="text"
          value={title}
          placeholder="Checklist title..."
          onChange={(e) => nodeData.onUpdate?.(id, { title: e.target.value }, true)}
          onDoubleClick={handleZoomToCard}
          title="Double-click to zoom canvas to this card"
          className="nodrag font-semibold tracking-[-0.02em] text-sm bg-transparent outline-none w-full mr-2 placeholder:text-slate-500 dark:placeholder:text-slate-300/75"
        />
        <div className="nodrag flex items-center shrink-0">
          <CardPositionLockButton
            locked={positionLocked}
            onToggle={() => nodeData.onTogglePositionLock?.(id)}
          />
          <button
            type="button"
            onClick={() => nodeData.onDelete?.(id)}
            className="p-1 hover:bg-red-500/10 text-red-500 rounded transition opacity-70 hover:opacity-100"
            title="Delete list"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="mb-3 shrink-0">
        <div className="flex justify-between text-xs text-slate-600 dark:text-slate-300 mb-1 font-medium">
          <span>Progress</span>
          <span>
            {completedCount}/{items.length} ({progressPct}%)
          </span>
        </div>
        <div className="w-full bg-slate-100 dark:bg-slate-800 h-1.5 rounded-full overflow-hidden">
          <div
            className="bg-indigo-500 h-full transition-all duration-300 rounded-full"
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </div>

      <div className="nodrag nowheel space-y-1.5 flex-1 overflow-y-auto pr-1 mb-3 min-h-[60px]">
        {items.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-300 italic text-center py-3">
            No tasks yet. Add one below.
          </p>
        ) : (
          items.map((item) => (
            <div
              key={item.id}
              className="group flex items-center justify-between gap-2 p-1.5 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800/60 transition text-xs"
            >
              <button
                type="button"
                onClick={() => toggleItem(item.id)}
                className="flex items-center gap-2 flex-1 text-left"
              >
                {item.completed ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                ) : (
                  <Circle className="w-4 h-4 text-slate-400 dark:text-slate-300 shrink-0" />
                )}
                <span
                  className={`break-words ${
                    item.completed ? 'line-through text-slate-500 dark:text-slate-300/80' : ''
                  }`}
                >
                  {item.text}
                </span>
              </button>
              <button
                type="button"
                onClick={() => deleteItem(item.id)}
                className="opacity-0 group-hover:opacity-100 p-1 hover:text-red-500 transition text-slate-400 dark:text-slate-300"
                title="Remove task"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          ))
        )}
      </div>

      <form
        onSubmit={addItem}
        className="nodrag flex items-center gap-1.5 mt-auto pt-2 border-t border-slate-100 dark:border-slate-800 shrink-0"
      >
        <input
          type="text"
          placeholder="New task..."
          value={newText}
          onChange={(e) => setNewText(e.target.value)}
          className="flex-1 bg-slate-100 dark:bg-slate-800 text-xs px-2.5 py-1.5 rounded-md outline-none placeholder:text-slate-500 dark:placeholder:text-slate-300/75 focus:ring-1 focus:ring-indigo-500"
        />
        <button
          type="submit"
          disabled={!newText.trim()}
          className="p-1.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-white rounded-md transition"
          title="Add task"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
      </form>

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
