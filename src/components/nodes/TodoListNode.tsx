import React, { useState } from 'react';
import { Handle, Position, NodeResizer, type NodeProps } from '@xyflow/react';
import { Plus, Trash2, CheckCircle2, Circle } from 'lucide-react';
import type { TodoData, TodoItem } from '../../types/canvas';

export const TodoListNode: React.FC<NodeProps> = ({ id, data, selected }) => {
  const nodeData = data as unknown as TodoData & { 
    onDelete?: (id: string) => void; 
    onUpdate?: (id: string, patch: Partial<TodoData>) => void;
    onActivity?: (action: string) => void;
  };
  
  const [title, setTitle] = useState(nodeData.title || 'Tasks & To-Dos');
  const [items, setItems] = useState<TodoItem[]>(nodeData.items || [
    { id: '1', text: 'Submit assignment draft', completed: false },
    { id: '2', text: 'Revise unit 3 formulas', completed: true },
  ]);
  const [newText, setNewText] = useState('');

  const toggleItem = (itemId: string) => {
    const updated = items.map(item => 
      item.id === itemId ? { ...item, completed: !item.completed } : item
    );
    setItems(updated);
    nodeData.onUpdate?.(id, { items: updated });
    const target = updated.find(i => i.id === itemId);
    if (target?.completed) {
      nodeData.onActivity?.(`Completed task: "${target.text}"`);
    }
  };

  const addItem = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newText.trim()) return;
    const newItem: TodoItem = {
      id: Date.now().toString(),
      text: newText.trim(),
      completed: false
    };
    const updated = [...items, newItem];
    setItems(updated);
    setNewText('');
    nodeData.onUpdate?.(id, { items: updated });
    nodeData.onActivity?.(`Added task: "${newItem.text}"`);
  };

  const deleteItem = (itemId: string) => {
    const updated = items.filter(item => item.id !== itemId);
    setItems(updated);
    nodeData.onUpdate?.(id, { items: updated });
  };

  const completedCount = items.filter(i => i.completed).length;
  const progressPct = items.length > 0 ? Math.round((completedCount / items.length) * 100) : 0;

  return (
    <div className={`bg-white dark:bg-slate-900 border-2 border-slate-200 dark:border-slate-700/80 rounded-2xl shadow-xl p-4 w-full h-full min-w-[260px] min-h-[220px] flex flex-col text-slate-800 dark:text-slate-100 transition-all ${selected ? 'ring-2 ring-indigo-500/80 shadow-2xl' : ''}`}>
      <NodeResizer
        minWidth={240}
        minHeight={200}
        isVisible={selected}
        lineClassName="!border-indigo-400 !border-dashed"
        handleClassName="!w-3 !h-3 !bg-white !border-2 !border-indigo-600 !rounded-full shadow-md"
      />

      <Handle type="target" position={Position.Top} className="!w-2.5 !h-2.5 !bg-indigo-500" />
      
      {/* Header */}
      <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800 mb-3 shrink-0">
        <input
          type="text"
          value={title}
          onChange={(e) => {
            setTitle(e.target.value);
            nodeData.onUpdate?.(id, { title: e.target.value });
          }}
          className="font-bold text-sm bg-transparent outline-none w-full mr-2"
        />
        <button
          onClick={() => nodeData.onDelete?.(id)}
          className="p-1 hover:bg-red-500/10 text-red-500 rounded transition opacity-70 hover:opacity-100"
          title="Delete list"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Progress Bar */}
      <div className="mb-3 shrink-0">
        <div className="flex justify-between text-[11px] text-slate-500 dark:text-slate-400 mb-1 font-medium">
          <span>Progress</span>
          <span>{completedCount}/{items.length} ({progressPct}%)</span>
        </div>
        <div className="w-full bg-slate-100 dark:bg-slate-800 h-1.5 rounded-full overflow-hidden">
          <div 
            className="bg-indigo-500 h-full transition-all duration-300 rounded-full" 
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </div>

      {/* Item List */}
      <div className="space-y-1.5 flex-1 overflow-y-auto pr-1 mb-3 min-h-[60px]">
        {items.map((item) => (
          <div 
            key={item.id} 
            className="group flex items-center justify-between gap-2 p-1.5 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800/60 transition text-xs"
          >
            <button
              onClick={() => toggleItem(item.id)}
              className="flex items-center gap-2 flex-1 text-left"
            >
              {item.completed ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
              ) : (
                <Circle className="w-4 h-4 text-slate-400 shrink-0" />
              )}
              <span className={`break-words ${item.completed ? 'line-through text-slate-400 dark:text-slate-500' : ''}`}>
                {item.text}
              </span>
            </button>
            <button
              onClick={() => deleteItem(item.id)}
              className="opacity-0 group-hover:opacity-100 p-1 hover:text-red-500 transition text-slate-400"
            >
              <Trash2 className="w-3 h-3" />
            </button>
          </div>
        ))}
      </div>

      {/* Add Item Input */}
      <form onSubmit={addItem} className="flex items-center gap-1.5 mt-auto pt-2 border-t border-slate-100 dark:border-slate-800 shrink-0">
        <input
          type="text"
          placeholder="New task..."
          value={newText}
          onChange={(e) => setNewText(e.target.value)}
          className="flex-1 bg-slate-100 dark:bg-slate-800 text-xs px-2.5 py-1.5 rounded-md outline-none placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:ring-1 focus:ring-indigo-500"
        />
        <button
          type="submit"
          disabled={!newText.trim()}
          className="p-1.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-white rounded-md transition"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
      </form>

      <Handle type="source" position={Position.Bottom} className="!w-2.5 !h-2.5 !bg-indigo-500" />
    </div>
  );
};
