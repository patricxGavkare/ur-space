import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Handle, Position, NodeResizer, useReactFlow, type NodeProps } from '@xyflow/react';
import { useNodeCtrlWheelZoom, useZoomToCard } from '../../utils/canvasWheelZoom';
import { Trash2, Palette, Type } from 'lucide-react';
import type { NodeCallbacks, StickyColor, StickyData } from '../../types/canvas';
import { CardPositionLockButton, LOCKED_CARD_RING_CLASS } from './CardPositionLockButton';

const STICKY_MIN_HEIGHT = 116;
const STICKY_MAX_HEIGHT = 600;

const colorStyles: Record<StickyColor, string> = {
  yellow: 'bg-amber-100/90 border-amber-300 text-amber-900 dark:bg-amber-500/12 dark:border-amber-400/50 dark:text-amber-100',
  blue: 'bg-sky-100/90 border-sky-300 text-sky-900 dark:bg-sky-500/12 dark:border-sky-400/50 dark:text-sky-100',
  green: 'bg-emerald-100/90 border-emerald-300 text-emerald-900 dark:bg-emerald-500/12 dark:border-emerald-400/50 dark:text-emerald-100',
  purple: 'bg-purple-100/90 border-purple-300 text-purple-900 dark:bg-purple-500/12 dark:border-purple-400/50 dark:text-purple-100',
  pink: 'bg-rose-100/90 border-rose-300 text-rose-900 dark:bg-rose-500/12 dark:border-rose-400/50 dark:text-rose-100',
};

const swatchClasses: Record<StickyColor, string> = {
  yellow: 'bg-amber-300',
  blue: 'bg-sky-300',
  green: 'bg-emerald-300',
  purple: 'bg-purple-300',
  pink: 'bg-rose-300',
};

type StickyNodeData = StickyData & NodeCallbacks;

export const StickyNoteNode: React.FC<NodeProps> = ({ id, data, selected }) => {
  const handleCtrlWheelZoom = useNodeCtrlWheelZoom();
  const handleZoomToCard = useZoomToCard(id);
  const { updateNode } = useReactFlow();
  const nodeData = data as unknown as StickyNodeData;
  const positionLocked = Boolean(nodeData.positionLocked);
  const [showColors, setShowColors] = useState(false);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const userEditedRef = useRef(false);

  const title = nodeData.title ?? '';
  const content = nodeData.content ?? '';
  const color: StickyColor = nodeData.color && colorStyles[nodeData.color] ? nodeData.color : 'yellow';
  const fontMode: 'hand' | 'clean' = nodeData.font === 'clean' ? 'clean' : 'hand';
  const isHand = fontMode === 'hand';

  const syncAutoHeight = useCallback(() => {
    if (positionLocked) return;
    const ta = textareaRef.current;
    const card = cardRef.current;
    if (!ta || !card) return;
    const currentCardH = Math.round(card.offsetHeight);
    const currentTaH = Math.round(ta.offsetHeight);
    if (currentCardH <= 0) return;

    const overhead = Math.max(64, currentCardH - currentTaH);
    const prevHeight = ta.style.height;
    const prevFlex = ta.style.flex;
    ta.style.flex = 'none';
    ta.style.height = '0px';
    const scrollH = ta.scrollHeight;
    ta.style.height = prevHeight;
    ta.style.flex = prevFlex;

    const desiredH = Math.max(
      STICKY_MIN_HEIGHT,
      Math.min(STICKY_MAX_HEIGHT, Math.ceil(scrollH + overhead + 4))
    );

    const shouldUpdate = userEditedRef.current
      ? Math.abs(desiredH - currentCardH) >= 4
      : desiredH > currentCardH + 3 && currentCardH < STICKY_MAX_HEIGHT;

    if (!shouldUpdate) return;
    updateNode(id, (node) => {
      const prevStyleH = Number(node.style?.height ?? currentCardH);
      if (Math.abs(prevStyleH - desiredH) < 4) return node;
      return {
        ...node,
        style: {
          ...node.style,
          height: desiredH,
        },
      };
    });
  }, [id, positionLocked, updateNode]);

  useEffect(() => {
    syncAutoHeight();
  }, [content, fontMode, showColors, syncAutoHeight]);

  return (
    <div
      ref={cardRef}
      onWheelCapture={handleCtrlWheelZoom}
      className={`group/card p-3.5 rounded-2xl shadow-xl border backdrop-blur-sm w-full h-full min-w-[170px] min-h-[116px] flex flex-col transition-colors duration-150 relative ${colorStyles[color]} ${
        selected ? 'ring-2 ring-indigo-500/80 shadow-2xl' : positionLocked ? LOCKED_CARD_RING_CLASS : ''
      }`}
    >
      <NodeResizer
        minWidth={170}
        minHeight={STICKY_MIN_HEIGHT}
        isVisible={selected && !positionLocked}
        onResizeEnd={() => {
          userEditedRef.current = true;
          syncAutoHeight();
        }}
        lineClassName="!border-indigo-400 !border-dashed"
        handleClassName="!w-3 !h-3 !bg-white !border-2 !border-indigo-600 !rounded-full shadow-md"
      />

      <Handle
        type="target"
        position={Position.Top}
        className={`!w-2.5 !h-2.5 !bg-amber-400 transition-opacity opacity-0 group-hover/card:opacity-100 ${
          selected ? '!opacity-100' : ''
        }`}
      />

      <div className="flex items-center justify-between pb-2 border-b border-black/10 dark:border-white/10 mb-2 shrink-0 gap-1">
        <input
          type="text"
          value={title}
          onChange={(e) => nodeData.onUpdate?.(id, { title: e.target.value }, true)}
          onDoubleClick={handleZoomToCard}
          title="Double-click to zoom canvas to this card"
          placeholder="Note title..."
          className={`nodrag font-semibold tracking-[-0.02em] bg-transparent outline-none w-full mr-1 placeholder:text-slate-500 dark:placeholder:text-slate-300/75 ${
            isHand ? 'font-hand text-2xl' : 'font-sans text-sm'
          }`}
        />
        <div className="flex items-center gap-1 nodrag shrink-0">
          <button
            type="button"
            onClick={() => {
              userEditedRef.current = true;
              nodeData.onUpdate?.(id, { font: isHand ? 'clean' : 'hand' }, true);
            }}
            className="px-1.5 py-0.5 hover:bg-black/10 dark:hover:bg-white/10 rounded transition text-xs font-medium opacity-85 hover:opacity-100 inline-flex items-center gap-1"
            title={isHand ? 'Font: Handwriting (switch to Clean)' : 'Font: Clean (switch to Handwriting)'}
          >
            <Type className="w-3 h-3" />
            <span>{isHand ? 'Hand' : 'Clean'}</span>
          </button>
          <button
            type="button"
            onClick={() => setShowColors((prev) => !prev)}
            className="p-1 hover:bg-black/10 dark:hover:bg-white/10 rounded transition text-xs opacity-70 hover:opacity-100"
            title="Change color"
          >
            <Palette className="w-3.5 h-3.5" />
          </button>
          <CardPositionLockButton
            locked={positionLocked}
            onToggle={() => nodeData.onTogglePositionLock?.(id)}
          />
          <button
            type="button"
            onClick={() => nodeData.onDelete?.(id)}
            className="p-1 hover:bg-red-500/20 text-red-600 dark:text-red-400 rounded transition text-xs opacity-70 hover:opacity-100"
            title="Delete note"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {showColors && (
        <div className="nodrag flex gap-1.5 p-1.5 mb-2 bg-white/90 dark:bg-slate-800/95 backdrop-blur rounded-lg shadow-md border border-black/10 shrink-0">
          {(Object.keys(swatchClasses) as StickyColor[]).map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => {
                setShowColors(false);
                nodeData.onUpdate?.(id, { color: c }, true);
              }}
              className={`w-5 h-5 rounded-full border border-black/20 transition hover:scale-110 ${swatchClasses[c]}`}
              title={`Color: ${c}`}
            />
          ))}
        </div>
      )}

      <textarea
        ref={textareaRef}
        value={content}
        onChange={(e) => {
          userEditedRef.current = true;
          nodeData.onUpdate?.(id, { content: e.target.value }, true);
        }}
        placeholder="Type notes, formulas, ideas..."
        className={`nodrag nowheel flex-1 w-full bg-transparent resize-none outline-none placeholder:text-slate-500 dark:placeholder:text-slate-300/75 ${
          isHand
            ? 'sticky-ruled-lines font-hand text-xl leading-7'
            : 'font-sans text-xs leading-relaxed'
        }`}
      />

      {!positionLocked && (
        <div className="absolute bottom-1 right-1.5 opacity-45 group-hover/card:opacity-80 pointer-events-none text-xs dark:text-slate-300">
          ⤡
        </div>
      )}

      <Handle
        type="source"
        position={Position.Bottom}
        className={`!w-2.5 !h-2.5 !bg-amber-400 transition-opacity opacity-0 group-hover/card:opacity-100 ${
          selected ? '!opacity-100' : ''
        }`}
      />
    </div>
  );
};
