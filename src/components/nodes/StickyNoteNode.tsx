import React, { useState } from 'react';
import { Handle, Position, NodeResizer, type NodeProps } from '@xyflow/react';
import { Trash2, Palette } from 'lucide-react';
import type { StickyData } from '../../types/canvas';

const colorStyles = {
  yellow: 'bg-amber-100/90 border-amber-300 text-amber-900 dark:bg-amber-950/60 dark:border-amber-600/50 dark:text-amber-100',
  blue: 'bg-sky-100/90 border-sky-300 text-sky-900 dark:bg-sky-950/60 dark:border-sky-600/50 dark:text-sky-100',
  green: 'bg-emerald-100/90 border-emerald-300 text-emerald-900 dark:bg-emerald-950/60 dark:border-emerald-600/50 dark:text-emerald-100',
  purple: 'bg-purple-100/90 border-purple-300 text-purple-900 dark:bg-purple-950/60 dark:border-purple-600/50 dark:text-purple-100',
  pink: 'bg-rose-100/90 border-rose-300 text-rose-900 dark:bg-rose-950/60 dark:border-rose-600/50 dark:text-rose-100',
};

export const StickyNoteNode: React.FC<NodeProps> = ({ id, data, selected }) => {
  const nodeData = data as unknown as StickyData & { 
    onDelete?: (id: string) => void; 
    onUpdate?: (id: string, patch: Partial<StickyData>) => void;
  };
  const [title, setTitle] = useState(nodeData.title || 'Quick Note');
  const [content, setContent] = useState(nodeData.content || '');
  const [color, setColor] = useState<StickyData['color']>(nodeData.color || 'yellow');
  const [showColors, setShowColors] = useState(false);

  const handleTitleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setTitle(e.target.value);
    nodeData.onUpdate?.(id, { title: e.target.value });
  };

  const handleContentChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setContent(e.target.value);
    nodeData.onUpdate?.(id, { content: e.target.value });
  };

  const handleColorChange = (newColor: StickyData['color']) => {
    setColor(newColor);
    setShowColors(false);
    nodeData.onUpdate?.(id, { color: newColor });
  };

  return (
    <div className={`p-4 rounded-2xl shadow-xl border-2 w-full h-full min-w-[220px] min-h-[180px] flex flex-col transition-colors duration-150 relative group ${colorStyles[color]} ${selected ? 'ring-2 ring-indigo-500/80 shadow-2xl' : ''}`}>
      {/* Node Resizer allows shrinking & expanding from any edge/corner */}
      <NodeResizer
        minWidth={200}
        minHeight={160}
        isVisible={selected}
        lineClassName="!border-indigo-400 !border-dashed"
        handleClassName="!w-3 !h-3 !bg-white !border-2 !border-indigo-600 !rounded-full shadow-md"
      />

      <Handle type="target" position={Position.Top} className="!w-2.5 !h-2.5 !bg-amber-400" />
      
      {/* Header */}
      <div className="flex items-center justify-between pb-2 border-b border-black/10 dark:border-white/10 mb-2 shrink-0">
        <input
          type="text"
          value={title}
          onChange={handleTitleChange}
          placeholder="Note title..."
          className="font-bold text-sm bg-transparent outline-none w-full mr-2 placeholder:opacity-50"
        />
        <div className="flex items-center gap-1">
          <button
            onClick={() => setShowColors(!showColors)}
            className="p-1 hover:bg-black/10 dark:hover:bg-white/10 rounded transition text-xs opacity-70 hover:opacity-100"
            title="Change color"
          >
            <Palette className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => nodeData.onDelete?.(id)}
            className="p-1 hover:bg-red-500/20 text-red-600 dark:text-red-400 rounded transition text-xs opacity-70 hover:opacity-100"
            title="Delete note"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Color picker dropdown */}
      {showColors && (
        <div className="flex gap-1.5 p-1.5 mb-2 bg-white/90 dark:bg-slate-800/95 backdrop-blur rounded-lg shadow-md border border-black/10 shrink-0">
          {(['yellow', 'blue', 'green', 'purple', 'pink'] as const).map((c) => (
            <button
              key={c}
              onClick={() => handleColorChange(c)}
              className={`w-5 h-5 rounded-full border border-black/20 transition hover:scale-110 ${
                c === 'yellow' ? 'bg-amber-300' :
                c === 'blue' ? 'bg-sky-300' :
                c === 'green' ? 'bg-emerald-300' :
                c === 'purple' ? 'bg-purple-300' : 'bg-rose-300'
              }`}
            />
          ))}
        </div>
      )}

      {/* Content Area - Expands with node */}
      <textarea
        value={content}
        onChange={handleContentChange}
        placeholder="Type notes, formulas, ideas..."
        className="flex-1 w-full bg-transparent resize-none outline-none text-xs leading-relaxed placeholder:opacity-40"
      />

      {/* Corner visual hint for resize */}
      <div className="absolute bottom-1 right-1 opacity-20 group-hover:opacity-60 pointer-events-none text-[10px]">
        ⤡
      </div>

      <Handle type="source" position={Position.Bottom} className="!w-2.5 !h-2.5 !bg-amber-400" />
    </div>
  );
};
