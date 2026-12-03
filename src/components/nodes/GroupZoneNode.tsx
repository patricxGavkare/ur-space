import React, { useEffect, useRef, useState } from 'react';
import { NodeResizer, useNodesStore, type NodeProps } from '@xyflow/react';
import { ChevronDown, ChevronRight, Eye, EyeOff, Layers, Palette, Plus, Trash2 } from 'lucide-react';
import type { GroupZoneData, NodeCallbacks } from '../../types/canvas';
import { getDescendantIds } from '../../utils/canvasLayout';

type GroupZoneNodeData = GroupZoneData & NodeCallbacks;

const ZONE_COLOR_PRESETS = [
  { name: 'Indigo', hex: '#6366f1' },
  { name: 'Blue', hex: '#3b82f6' },
  { name: 'Sky', hex: '#0ea5e9' },
  { name: 'Teal', hex: '#14b8a6' },
  { name: 'Emerald', hex: '#10b981' },
  { name: 'Amber', hex: '#f59e0b' },
  { name: 'Orange', hex: '#f97316' },
  { name: 'Rose', hex: '#f43f5e' },
  { name: 'Violet', hex: '#8b5cf6' },
  { name: 'Slate', hex: '#64748b' },
];

const DEFAULT_ZONE_COLOR = '#6366f1';
const MIN_LABEL_SIZE = 12;
const MAX_LABEL_SIZE = 42;

function normalizeHexColor(raw: unknown): string {
  if (typeof raw === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw.trim())) {
    return raw.trim();
  }
  return DEFAULT_ZONE_COLOR;
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = normalizeHexColor(hex).slice(1);
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export const GroupZoneNode: React.FC<NodeProps> = ({ id, data, selected }) => {
  const nodeData = data as unknown as GroupZoneNodeData;
  const label = nodeData.label ?? '';
  const zoneColor = normalizeHexColor(nodeData.color);
  const isCollapsed = Boolean(nodeData.collapsed);
  const fontSize = Math.max(
    MIN_LABEL_SIZE,
    Math.min(MAX_LABEL_SIZE, Math.round(Number(nodeData.fontSize) || 14))
  );

  const [isColorOpen, setIsColorOpen] = useState(false);
  const colorMenuRef = useRef<HTMLDivElement | null>(null);

  const descendantCount = useNodesStore((state) => getDescendantIds(id, state.nodes).size);
  const hasChildren = descendantCount > 0;
  const isSubZone = useNodesStore((state) =>
    Boolean(state.nodes.find((n) => n.id === id)?.parentId)
  );

  useEffect(() => {
    if (!isColorOpen) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (colorMenuRef.current && !colorMenuRef.current.contains(e.target as Node)) {
        setIsColorOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsColorOpen(false);
      }
    };
    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isColorOpen]);

  const handleAdjustFontSize = (delta: number) => {
    const nextSize = Math.max(MIN_LABEL_SIZE, Math.min(MAX_LABEL_SIZE, fontSize + delta));
    if (nextSize === fontSize) return;
    nodeData.onUpdate?.(id, { fontSize: nextSize }, true);
  };

  const handleSelectColor = (nextHex: string, closePopover = false) => {
    nodeData.onUpdate?.(id, { color: normalizeHexColor(nextHex) }, true);
    if (closePopover) setIsColorOpen(false);
  };

  return (
    <div
      style={{
        borderColor: selected ? zoneColor : hexToRgba(zoneColor, isCollapsed ? 0.72 : 0.58),
        backgroundColor: hexToRgba(zoneColor, isCollapsed ? 0.14 : isSubZone ? 0.11 : 0.08),
        boxShadow: selected ? `0 12px 30px -8px ${hexToRgba(zoneColor, 0.28)}` : undefined,
      }}
      className={`group w-full h-full min-w-[220px] ${
        isCollapsed ? 'min-h-[52px] rounded-2xl px-3.5 py-2.5' : 'min-h-[150px] rounded-3xl p-3.5'
      } border-2 border-dashed flex flex-col pointer-events-auto transition-[background-color,border-color,border-radius,padding,box-shadow] duration-200`}
    >
      <NodeResizer
        minWidth={220}
        minHeight={150}
        isVisible={selected && !isCollapsed}
        color={zoneColor}
        lineStyle={{ borderColor: zoneColor, borderStyle: 'dashed' }}
        handleStyle={{
          width: 12,
          height: 12,
          backgroundColor: zoneColor,
          borderColor: '#ffffff',
          borderWidth: 2,
          borderRadius: 5,
        }}
      />

      {/* Zone Header: Collapse Toggle + Editable Name + Controls (Hide/Show, Size, Sub-zone, Color, Delete) */}
      <div
        onDoubleClick={(e) => {
          const target = e.target as HTMLElement;
          if (target.closest('input, button')) return;
          nodeData.onToggleZoneCollapse?.(id);
        }}
        style={{ borderBottomColor: isCollapsed ? 'transparent' : hexToRgba(zoneColor, 0.28) }}
        className={`flex items-center justify-between gap-2 shrink-0 ${
          isCollapsed ? '' : 'border-b pb-2'
        }`}
      >
        <div className="flex items-center gap-2 flex-1 min-w-0">
          <button
            type="button"
            onClick={() => nodeData.onToggleZoneCollapse?.(id)}
            style={{
              backgroundColor: hexToRgba(zoneColor, 0.16),
              borderColor: hexToRgba(zoneColor, 0.35),
              color: zoneColor,
            }}
            className="nodrag w-6 h-6 rounded-lg border flex items-center justify-center shrink-0 hover:brightness-110 transition"
            title={isCollapsed ? 'Reveal zone contents' : 'Hide zone contents'}
            aria-label={isCollapsed ? 'Reveal zone contents' : 'Hide zone contents'}
          >
            {isCollapsed ? (
              <ChevronRight className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>
          <Layers style={{ color: zoneColor }} className="w-4 h-4 shrink-0" />
          {isSubZone && (
            <span
              style={{
                backgroundColor: hexToRgba(zoneColor, 0.18),
                color: zoneColor,
                borderColor: hexToRgba(zoneColor, 0.35),
              }}
              className="px-1.5 py-0.5 rounded-md border text-[10px] font-bold uppercase tracking-wide shrink-0"
            >
              Sub-zone
            </span>
          )}
          {isCollapsed ? (
            <button
              type="button"
              onClick={() => nodeData.onToggleZoneCollapse?.(id)}
              style={{
                fontSize: `${fontSize}px`,
                lineHeight: 1.2,
              }}
              title="Click to reveal zone contents"
              className={`nodrag text-left truncate min-w-0 text-slate-900 dark:text-slate-100 hover:opacity-80 transition ${
                fontSize >= 18 ? 'font-bold' : 'font-semibold'
              }`}
            >
              {label || (isSubZone ? 'Sub-zone' : 'Untitled Zone')}
            </button>
          ) : (
            <input
              type="text"
              value={label}
              onChange={(e) => nodeData.onUpdate?.(id, { label: e.target.value }, true)}
              placeholder={isSubZone ? 'Sub-zone name...' : 'Zone label (e.g. DBMS Notes)...'}
              style={{
                fontSize: `${fontSize}px`,
                lineHeight: 1.2,
              }}
              className={`nodrag tracking-[-0.02em] bg-transparent outline-none w-full min-w-0 text-slate-900 dark:text-slate-100 placeholder:opacity-50 ${
                fontSize >= 18 ? 'font-bold' : 'font-semibold'
              }`}
            />
          )}
          {isCollapsed && (
            <button
              type="button"
              onClick={() => nodeData.onToggleZoneCollapse?.(id)}
              style={{
                backgroundColor: hexToRgba(zoneColor, 0.16),
                color: zoneColor,
                borderColor: hexToRgba(zoneColor, 0.32),
              }}
              className="nodrag px-2 py-0.5 rounded-full border text-[10.5px] font-semibold shrink-0 hover:brightness-110 transition tabular-nums"
              title="Click to reveal"
            >
              {descendantCount > 0 ? `${descendantCount} hidden · Show` : 'Hidden · Show'}
            </button>
          )}
        </div>

        {/* Zone Action Toolbar */}
        <div className="nodrag flex items-center gap-1 shrink-0 pt-0.5">
          {/* Hide / Show toggle */}
          <button
            type="button"
            onClick={() => nodeData.onToggleZoneCollapse?.(id)}
            className="flex items-center gap-1 px-2 py-0.5 rounded-lg border border-slate-200/80 dark:border-slate-700/80 bg-white/80 dark:bg-slate-900/80 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200 transition"
            title={isCollapsed ? 'Reveal contents' : 'Hide contents'}
          >
            {isCollapsed ? (
              <>
                <Eye className="w-3 h-3" style={{ color: zoneColor }} />
                <span>Show</span>
              </>
            ) : (
              <>
                <EyeOff className="w-3 h-3 text-slate-500 dark:text-slate-400" />
                <span>Hide</span>
              </>
            )}
          </button>

          {!isCollapsed && (
            <>
              {/* Increase / Decrease Name Font Size */}
              <div className="flex items-center rounded-lg border border-slate-200/80 dark:border-slate-700/80 bg-white/80 dark:bg-slate-900/80 overflow-hidden">
                <button
                  type="button"
                  onClick={() => handleAdjustFontSize(-4)}
                  disabled={fontSize <= MIN_LABEL_SIZE}
                  className="px-1.5 py-0.5 text-[11px] font-semibold text-slate-600 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 transition"
                  title="Decrease zone name size"
                >
                  A-
                </button>
                <span className="px-1 text-[10px] font-medium text-slate-500 dark:text-slate-400 border-x border-slate-200/80 dark:border-slate-700/80">
                  {fontSize}
                </span>
                <button
                  type="button"
                  onClick={() => handleAdjustFontSize(4)}
                  disabled={fontSize >= MAX_LABEL_SIZE}
                  className="px-1.5 py-0.5 text-[11px] font-semibold text-slate-600 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 transition"
                  title="Increase zone name size"
                >
                  A+
                </button>
              </div>

              {/* Add Nested Sub-zone */}
              <button
                type="button"
                onClick={() => nodeData.onAddSubZone?.(id)}
                style={{
                  backgroundColor: hexToRgba(zoneColor, 0.14),
                  borderColor: hexToRgba(zoneColor, 0.35),
                }}
                className="flex items-center gap-1 px-2 py-0.5 rounded-lg border text-[11px] font-semibold text-slate-800 dark:text-slate-100 hover:brightness-110 transition"
                title="Create a sub-zone inside this zone"
              >
                <Plus className="w-3 h-3" style={{ color: zoneColor }} />
                <span>Sub-zone</span>
              </button>
            </>
          )}

          {/* Zone Color Options Button + Popover */}
          <div ref={colorMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setIsColorOpen((v) => !v)}
              className="flex items-center gap-1 px-1.5 py-0.5 rounded-lg border border-slate-200/80 dark:border-slate-700/80 bg-white/80 dark:bg-slate-900/80 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200 transition"
              title="Change zone color"
            >
              <span
                style={{ backgroundColor: zoneColor }}
                className="w-2.5 h-2.5 rounded-full border border-white/60 shrink-0"
              />
              <Palette className="w-3 h-3" />
            </button>

            {isColorOpen && (
              <div className="nodrag absolute right-0 top-full mt-1.5 z-50 w-48 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl p-2.5 space-y-2">
                <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  <span>Zone Color</span>
                  <span>{zoneColor}</span>
                </div>
                <div className="grid grid-cols-5 gap-1.5">
                  {ZONE_COLOR_PRESETS.map((preset) => {
                    const isActive = preset.hex.toLowerCase() === zoneColor.toLowerCase();
                    return (
                      <button
                        key={preset.hex}
                        type="button"
                        onClick={() => handleSelectColor(preset.hex, true)}
                        title={preset.name}
                        style={{ backgroundColor: preset.hex }}
                        className={`w-6 h-6 rounded-full transition transform hover:scale-110 ${
                          isActive
                            ? 'ring-2 ring-offset-2 ring-slate-900 dark:ring-white dark:ring-offset-slate-900'
                            : ''
                        }`}
                      />
                    );
                  })}
                </div>
                <label className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-100 dark:border-slate-800 cursor-pointer text-[11px] font-medium text-slate-700 dark:text-slate-200">
                  <span>Custom color</span>
                  <input
                    type="color"
                    value={zoneColor}
                    onChange={(e) => handleSelectColor(e.target.value, false)}
                    className="w-7 h-5 rounded border border-slate-300 dark:border-slate-600 bg-transparent cursor-pointer p-0"
                  />
                </label>
              </div>
            )}
          </div>

          {/* Delete Zone */}
          <button
            type="button"
            onClick={() => nodeData.onDelete?.(id)}
            className="p-1 hover:bg-red-500/10 text-red-500 rounded-lg transition opacity-70 hover:opacity-100"
            title={isSubZone ? 'Delete sub-zone' : 'Delete zone'}
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {!isCollapsed && (
        <div className="flex-1 flex items-center justify-center pointer-events-none">
          {!hasChildren && (
            <span
              style={{ color: hexToRgba(zoneColor, 0.72) }}
              className="text-xs font-medium uppercase tracking-widest select-none text-center px-4"
            >
              Drop cards{isSubZone ? '' : ' or sub-zones'} here to group &amp; move together
            </span>
          )}
        </div>
      )}

      {!isCollapsed && !hasChildren && (
        <div
          style={{ color: hexToRgba(zoneColor, 0.58) }}
          className="text-right text-[11px] select-none pointer-events-none"
        >
          ⤡ Expand / Shrink
        </div>
      )}
    </div>
  );
};
