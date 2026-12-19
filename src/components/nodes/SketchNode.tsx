import React, { useEffect, useRef, useState } from 'react';
import { Handle, Position, NodeResizer, type NodeProps } from '@xyflow/react';
import { useNodeCtrlWheelZoom, useZoomToCard } from '../../utils/canvasWheelZoom';
import { PenTool, Trash2, Edit3 } from 'lucide-react';
import type { NodeCallbacks, SketchData } from '../../types/canvas';
import { renderStrokesToCanvas } from '../../utils/sketchRenderer';
import { CardPositionLockButton, LOCKED_CARD_RING_CLASS } from './CardPositionLockButton';

type SketchNodeData = SketchData & NodeCallbacks;

const EMPTY_STROKES: SketchData['strokes'] = [];

export const SketchNode: React.FC<NodeProps> = ({ id, data, selected }) => {
  const handleCtrlWheelZoom = useNodeCtrlWheelZoom();
  const handleZoomToCard = useZoomToCard(id);
  const nodeData = data as unknown as SketchNodeData;
  const positionLocked = Boolean(nodeData.positionLocked);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [boxSize, setBoxSize] = useState<{ width: number; height: number }>({
    width: 280,
    height: 180,
  });

  const title = nodeData.title ?? 'Sketch';
  const strokes = Array.isArray(nodeData.strokes) ? nodeData.strokes : EMPTY_STROKES;
  const canvasW = nodeData.canvasW || 900;
  const canvasH = nodeData.canvasH || 560;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(100, Math.round(entry.contentRect.width));
        const h = Math.max(80, Math.round(entry.contentRect.height));
        setBoxSize((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }));
      }
    });

    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(boxSize.width * dpr);
    canvas.height = Math.round(boxSize.height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    renderStrokesToCanvas(ctx, strokes, canvasW, canvasH, boxSize.width, boxSize.height);
  }, [strokes, canvasW, canvasH, boxSize]);

  return (
    <div
      onWheelCapture={handleCtrlWheelZoom}
      className={`group/card bg-white dark:bg-slate-900 border-2 border-slate-200 dark:border-slate-700/80 rounded-2xl shadow-xl p-3 w-full h-full min-w-[180px] min-h-[140px] flex flex-col text-slate-800 dark:text-slate-100 transition-all hover:border-indigo-400 ${
        selected ? 'ring-2 ring-indigo-500/80 shadow-2xl' : positionLocked ? LOCKED_CARD_RING_CLASS : ''
      }`}
    >
      <NodeResizer
        minWidth={180}
        minHeight={140}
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

      {/* Header */}
      <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-100 dark:border-slate-800 shrink-0 gap-1">
        <div className="flex items-center gap-1.5 flex-1 mr-1">
          <PenTool className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
          <input
            type="text"
            value={title}
            placeholder="Sketch title..."
            onChange={(e) => nodeData.onUpdate?.(id, { title: e.target.value }, true)}
            onDoubleClick={handleZoomToCard}
            title="Double-click to zoom canvas to this card"
            className="nodrag font-hand font-semibold tracking-[-0.02em] text-sm bg-transparent outline-none w-full placeholder:text-slate-500 dark:placeholder:text-slate-300/75"
          />
        </div>
        <div className="flex items-center gap-1 nodrag shrink-0">
          <button
            type="button"
            onClick={() => nodeData.onEditSketch?.(id)}
            className="px-2 py-1 hover:bg-indigo-500/10 text-indigo-600 dark:text-indigo-300 rounded-md transition text-xs font-semibold flex items-center gap-1"
            title="Edit sketch"
          >
            <Edit3 className="w-3 h-3" />
            Edit
          </button>
          <CardPositionLockButton
            locked={positionLocked}
            onToggle={() => nodeData.onTogglePositionLock?.(id)}
          />
          <button
            type="button"
            onClick={() => nodeData.onDelete?.(id)}
            className="p-1 hover:bg-red-500/10 text-red-500 rounded transition"
            title="Delete sketch"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Canvas Preview (Double-click to edit) */}
      <div
        ref={containerRef}
        onDoubleClick={() => nodeData.onEditSketch?.(id)}
        className="flex-1 w-full rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200/70 dark:border-slate-800 relative overflow-hidden cursor-pointer"
        title="Double-click or press Edit to draw"
      >
        <canvas ref={canvasRef} className="w-full h-full block" />
        {strokes.length === 0 && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <span className="text-xs text-slate-500 dark:text-slate-300 font-medium">
              Double-click or click Edit to draw
            </span>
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
