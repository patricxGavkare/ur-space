import React from 'react';
import { NodeResizer, type NodeProps } from '@xyflow/react';
import { Layers, Trash2 } from 'lucide-react';
import type { GroupZoneData, NodeCallbacks } from '../../types/canvas';

type GroupZoneNodeData = GroupZoneData & NodeCallbacks;

export const GroupZoneNode: React.FC<NodeProps> = ({ id, data, selected }) => {
  const nodeData = data as unknown as GroupZoneNodeData;
  const label = nodeData.label ?? '';

  return (
    <div
      className={`w-full h-full min-w-[300px] min-h-[220px] rounded-3xl border-2 border-dashed border-indigo-400/50 dark:border-indigo-500/40 bg-indigo-50/20 dark:bg-indigo-950/15 p-4 flex flex-col pointer-events-auto transition-all ${
        selected ? 'border-indigo-600 dark:border-indigo-400 shadow-xl' : ''
      }`}
    >
      <NodeResizer
        minWidth={300}
        minHeight={220}
        isVisible={selected}
        lineClassName="!border-indigo-500 !border-dashed"
        handleClassName="!w-3.5 !h-3.5 !bg-indigo-600 !border-2 !border-white !rounded-md shadow-lg"
      />

      <div className="flex items-center justify-between border-b border-indigo-200/50 dark:border-indigo-800/50 pb-2 shrink-0">
        <div className="flex items-center gap-2 flex-1 mr-2">
          <Layers className="w-4 h-4 text-indigo-500 shrink-0" />
          <input
            type="text"
            value={label}
            onChange={(e) => nodeData.onUpdate?.(id, { label: e.target.value }, true)}
            placeholder="Zone label (e.g. 2nd Year)..."
            className="nodrag font-bold text-sm bg-transparent outline-none w-full text-indigo-900 dark:text-indigo-200 placeholder:opacity-50"
          />
        </div>
        <button
          type="button"
          onClick={() => nodeData.onDelete?.(id)}
          className="nodrag p-1 hover:bg-red-500/10 text-red-500 rounded transition opacity-50 hover:opacity-100"
          title="Delete zone"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="flex-1 flex items-center justify-center pointer-events-none">
        <span className="text-xs text-indigo-400/40 dark:text-indigo-700/60 font-medium uppercase tracking-widest select-none text-center px-4">
          Drop cards here to group & move together
        </span>
      </div>

      <div className="text-right text-[10px] text-indigo-400/40 select-none pointer-events-none">
        ⤡ Expand / Shrink
      </div>
    </div>
  );
};
