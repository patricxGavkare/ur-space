import React, { useState } from 'react';
import { NodeResizer, type NodeProps } from '@xyflow/react';
import { Layers, Trash2 } from 'lucide-react';
import type { GroupZoneData } from '../../types/canvas';

export const GroupZoneNode: React.FC<NodeProps> = ({ id, data, selected }) => {
  const nodeData = data as unknown as GroupZoneData & { 
    onDelete?: (id: string) => void; 
    onUpdate?: (id: string, patch: Partial<GroupZoneData>) => void;
  };

  const [label, setLabel] = useState(nodeData.label || '2nd Year');

  return (
    <div className={`w-full h-full min-w-[320px] min-h-[260px] rounded-3xl border-2 border-dashed border-indigo-400/50 dark:border-indigo-500/40 bg-indigo-50/20 dark:bg-indigo-950/15 p-4 flex flex-col pointer-events-auto transition-all ${selected ? 'border-indigo-600 dark:border-indigo-400 shadow-xl' : ''}`}>
      <NodeResizer
        minWidth={300}
        minHeight={220}
        isVisible={selected}
        lineClassName="!border-indigo-500 !border-dashed"
        handleClassName="!w-3.5 !h-3.5 !bg-indigo-600 !border-2 !border-white !rounded-md shadow-lg"
      />

      <div className="flex items-center justify-between border-b border-indigo-200/50 dark:border-indigo-800/50 pb-2 shrink-0">
        <div className="flex items-center gap-2">
          <Layers className="w-4 h-4 text-indigo-500" />
          <input
            type="text"
            value={label}
            onChange={(e) => {
              setLabel(e.target.value);
              nodeData.onUpdate?.(id, { label: e.target.value });
            }}
            placeholder="Zone label (e.g. 2nd Year)..."
            className="font-bold text-sm bg-transparent outline-none text-indigo-900 dark:text-indigo-200"
          />
        </div>
        <button
          onClick={() => nodeData.onDelete?.(id)}
          className="p-1 hover:bg-red-500/10 text-red-500 rounded transition opacity-50 hover:opacity-100"
          title="Delete zone"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="flex-1 flex items-center justify-center pointer-events-none">
        <span className="text-xs text-indigo-300 dark:text-indigo-700/60 font-medium uppercase tracking-widest select-none">
          Drag & Drop cards inside this space (Resize from edges)
        </span>
      </div>

      <div className="text-right text-[10px] text-indigo-400/40 select-none pointer-events-none">
        ⤡ Expand / Shrink
      </div>
    </div>
  );
};
