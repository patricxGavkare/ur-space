import React, { useCallback, useRef, useState } from 'react';
import {
  MiniMap,
  Panel,
  useOptionsStore,
  useReactFlow,
  useReactFlowStoreApi,
  useViewport,
  type Node,
} from '@xyflow/react';
import {
  ChevronDown,
  Lock,
  Map as MapIcon,
  Maximize2,
  Minus,
  Plus,
  Unlock,
} from 'lucide-react';

const MINIMAP_COLLAPSED_STORAGE_KEY = 'ur_space_minimap_collapsed_v1';

function loadMinimapCollapsed(): boolean {
  try {
    return localStorage.getItem(MINIMAP_COLLAPSED_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function saveMinimapCollapsed(collapsed: boolean): void {
  try {
    localStorage.setItem(MINIMAP_COLLAPSED_STORAGE_KEY, collapsed ? '1' : '0');
  } catch {
    // Ignore storage errors (private mode / quota).
  }
}

function getMiniMapNodeColor(node: Node, darkMode: boolean): string {
  switch (node.type) {
    case 'sticky':
      return darkMode ? '#facc15' : '#eab308'; // yellow
    case 'todo':
      return darkMode ? '#60a5fa' : '#3b82f6'; // blue
    case 'habit':
      return darkMode ? '#fb923c' : '#f97316'; // orange
    case 'journal':
      return darkMode ? '#4ade80' : '#22c55e'; // green
    case 'sleep':
      return darkMode ? '#a78bfa' : '#8b5cf6'; // purple
    case 'sketch':
      return darkMode ? '#f472b6' : '#ec4899'; // pink
    case 'groupZone':
      return darkMode ? 'rgba(100, 116, 139, 0.35)' : 'rgba(148, 163, 184, 0.32)'; // slate
    case 'fileLink':
      return darkMode ? '#9ca3af' : '#6b7280'; // gray
    default:
      return '#94a3b8';
  }
}

function getMiniMapNodeStrokeColor(node: Node, darkMode: boolean): string {
  if (node.type === 'groupZone') {
    return darkMode ? '#64748b' : '#94a3b8';
  }
  return 'transparent';
}

interface CanvasControlsClusterProps {
  darkMode: boolean;
}

export const CanvasControlsCluster: React.FC<CanvasControlsClusterProps> = ({ darkMode }) => {
  const [minimapCollapsed, setMinimapCollapsed] = useState<boolean>(loadMinimapCollapsed);
  const pointerDownPosRef = useRef<{ x: number; y: number } | null>(null);

  const { optionsStore } = useReactFlowStoreApi();
  const nodesDraggable = useOptionsStore((s) => s.nodesDraggable);
  const nodesConnectable = useOptionsStore((s) => s.nodesConnectable);
  const elementsSelectable = useOptionsStore((s) => s.elementsSelectable);
  const minZoom = useOptionsStore((s) => s.minZoom);
  const maxZoom = useOptionsStore((s) => s.maxZoom);

  const isInteractive = nodesDraggable || nodesConnectable || elementsSelectable;
  const { zoom } = useViewport();
  const { zoomIn, zoomOut, zoomTo, fitView, setCenter } = useReactFlow();

  const zoomPct = Math.round(zoom * 100);
  const minZoomReached = zoom <= minZoom + 0.001;
  const maxZoomReached = zoom >= maxZoom - 0.001;

  const handleToggleMinimap = () => {
    setMinimapCollapsed((prev) => {
      const next = !prev;
      saveMinimapCollapsed(next);
      return next;
    });
  };

  const handleToggleLock = () => {
    const nextInteractive = !isInteractive;
    optionsStore.setState({
      nodesDraggable: nextInteractive,
      nodesConnectable: nextInteractive,
      elementsSelectable: nextInteractive,
    });
  };

  const handleMiniMapClick = useCallback(
    (event: React.MouseEvent, position: { x: number; y: number }) => {
      const down = pointerDownPosRef.current;
      pointerDownPosRef.current = null;
      if (down && Math.hypot(event.clientX - down.x, event.clientY - down.y) > 4) {
        return;
      }
      void setCenter(position.x, position.y, { zoom, duration: 180 });
    },
    [setCenter, zoom]
  );

  const nodeColor = useCallback((n: Node) => getMiniMapNodeColor(n, darkMode), [darkMode]);
  const nodeStrokeColor = useCallback(
    (n: Node) => getMiniMapNodeStrokeColor(n, darkMode),
    [darkMode]
  );

  const glassSurfaceClass = darkMode
    ? 'bg-[#0b1020]/95 border border-slate-700/80 text-slate-100 shadow-xl shadow-black/45 backdrop-blur-md'
    : 'bg-white/95 border border-slate-200/90 text-slate-700 shadow-xl shadow-slate-900/10 backdrop-blur-md';

  const btnClass = darkMode
    ? 'w-7 h-7 rounded-lg flex items-center justify-center text-slate-200 hover:bg-slate-800 hover:text-white disabled:opacity-35 disabled:pointer-events-none transition'
    : 'w-7 h-7 rounded-lg flex items-center justify-center text-slate-600 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-35 disabled:pointer-events-none transition';

  return (
    <Panel position="bottom-left" className="!m-4 flex flex-col items-start gap-2 select-none">
      {!minimapCollapsed && (
        <div
          onPointerDown={(e) => {
            pointerDownPosRef.current = { x: e.clientX, y: e.clientY };
          }}
          className={`box-content w-[200px] h-[130px] rounded-xl overflow-hidden ${glassSurfaceClass} [&_.react-flow__minimap-svg]:cursor-grab active:[&_.react-flow__minimap-svg]:cursor-grabbing`}
        >
          <MiniMap
            position="bottom-left"
            pannable
            ariaLabel="Workspace minimap (click or drag to pan)"
            onClick={handleMiniMapClick}
            bgColor="transparent"
            className="!static !m-0 !p-0 !bg-transparent !border-0 !shadow-none block"
            style={{ position: 'static', margin: 0, width: 200, height: 130 }}
            nodeColor={nodeColor}
            nodeStrokeColor={nodeStrokeColor}
            nodeStrokeWidth={1.5}
            nodeBorderRadius={4}
            maskColor={darkMode ? 'rgba(3, 6, 16, 0.72)' : 'rgba(226, 232, 240, 0.72)'}
            maskStrokeColor={darkMode ? '#e2e8f0' : '#4f46e5'}
            maskStrokeWidth={1.5}
          />
        </div>
      )}

      <div
        role="toolbar"
        aria-label="Canvas controls"
        className={`min-w-[200px] flex items-center justify-between gap-0.5 px-1.5 py-1 rounded-xl ${glassSurfaceClass}`}
      >
        <button
          type="button"
          onClick={() => void zoomOut({ duration: 150 })}
          disabled={minZoomReached}
          title="Zoom out"
          aria-label="Zoom out"
          className={btnClass}
        >
          <Minus className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={() => void zoomTo(1, { duration: 180 })}
          title="Reset zoom to 100%"
          aria-label={`Zoom level ${zoomPct}%, click to reset to 100%`}
          className={`min-w-[42px] h-7 px-1.5 rounded-lg text-[11px] font-semibold tabular-nums transition ${
            darkMode
              ? 'text-slate-200 hover:bg-slate-800 hover:text-white'
              : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
          }`}
        >
          {zoomPct}%
        </button>

        <button
          type="button"
          onClick={() => void zoomIn({ duration: 150 })}
          disabled={maxZoomReached}
          title="Zoom in"
          aria-label="Zoom in"
          className={btnClass}
        >
          <Plus className="w-3.5 h-3.5" />
        </button>

        <div
          className={`w-px h-4 mx-0.5 shrink-0 ${darkMode ? 'bg-slate-700/80' : 'bg-slate-200'}`}
        />

        <button
          type="button"
          onClick={() => void fitView({ padding: 0.12, duration: 250 })}
          title="Fit all cards in view"
          aria-label="Fit view"
          className={btnClass}
        >
          <Maximize2 className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={handleToggleLock}
          title={isInteractive ? 'Lock canvas cards' : 'Unlock canvas cards'}
          aria-label={isInteractive ? 'Lock canvas cards' : 'Unlock canvas cards'}
          aria-pressed={!isInteractive}
          className={`w-7 h-7 rounded-lg flex items-center justify-center transition ${
            !isInteractive
              ? darkMode
                ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                : 'bg-amber-50 text-amber-600 border border-amber-300'
              : darkMode
                ? 'text-slate-200 hover:bg-slate-800 hover:text-white'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
          }`}
        >
          {isInteractive ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
        </button>

        <button
          type="button"
          onClick={handleToggleMinimap}
          title={minimapCollapsed ? 'Expand minimap' : 'Collapse minimap'}
          aria-label={minimapCollapsed ? 'Expand minimap' : 'Collapse minimap'}
          aria-expanded={!minimapCollapsed}
          className={`w-7 h-7 rounded-lg flex items-center justify-center transition ${
            !minimapCollapsed
              ? darkMode
                ? 'text-violet-300 hover:bg-slate-800'
                : 'text-violet-600 hover:bg-slate-100'
              : darkMode
                ? 'text-slate-300 hover:bg-slate-800'
                : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          {minimapCollapsed ? (
            <MapIcon className="w-3.5 h-3.5" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5" />
          )}
        </button>
      </div>
    </Panel>
  );
};
