import React, { useCallback, useEffect, useRef, useState } from 'react';
import { X, Eraser, Pen, Download, RotateCcw, Undo2, Check } from 'lucide-react';
import type { SketchStroke } from '../types/canvas';
import { isSegmentTouchingStroke, renderStrokesToCanvas } from '../utils/sketchRenderer';

interface WhiteboardModalProps {
  title: string;
  initialStrokes: SketchStroke[];
  canvasW: number;
  canvasH: number;
  onSave: (payload: { strokes: SketchStroke[]; canvasW: number; canvasH: number }) => void;
  onCancel: () => void;
}

const PALETTE = ['#6366f1', '#ef4444', '#10b981', '#f59e0b', '#0f172a', '#94a3b8'];

function clampPoint(x: number, y: number, canvasW: number, canvasH: number): [number, number] {
  return [
    Math.max(0, Math.min(canvasW, x)),
    Math.max(0, Math.min(canvasH, y)),
  ];
}

function normalizeStrokesForSave(
  strokes: SketchStroke[],
  canvasW: number,
  canvasH: number
): SketchStroke[] {
  return strokes
    .map((stroke) => {
      const kept: [number, number][] = [];
      for (const [rawX, rawY] of stroke.points) {
        const [cx, cy] = clampPoint(Math.round(rawX), Math.round(rawY), canvasW, canvasH);
        const prev = kept[kept.length - 1];
        if (!prev || Math.hypot(cx - prev[0], cy - prev[1]) >= 1.5) {
          kept.push([cx, cy]);
        }
      }
      return {
        color: stroke.color,
        width: stroke.width,
        points: kept,
      };
    })
    .filter((s) => s.points.length > 0);
}

export const WhiteboardModal: React.FC<WhiteboardModalProps> = ({
  title,
  initialStrokes,
  canvasW,
  canvasH,
  onSave,
  onCancel,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [strokes, setStrokes] = useState<SketchStroke[]>(() =>
    initialStrokes.map((s) => ({
      color: s.color,
      width: s.width,
      points: s.points.map(([x, y]) => [x, y] as [number, number]),
    }))
  );
  const [undoStack, setUndoStack] = useState<SketchStroke[][]>([]);
  const [color, setColor] = useState('#6366f1');
  const [lineWidth, setLineWidth] = useState(4);
  const [isEraser, setIsEraser] = useState(false);
  const [displaySize, setDisplaySize] = useState({ width: canvasW, height: canvasH });

  const strokesRef = useRef<SketchStroke[]>(strokes);
  const activePointerIdRef = useRef<number | null>(null);
  const activeStrokeRef = useRef<SketchStroke | null>(null);
  const erasedInGestureRef = useRef(false);
  const lastErasePointRef = useRef<[number, number] | null>(null);

  useEffect(() => {
    strokesRef.current = strokes;
  }, [strokes]);

  // Measure modal canvas body
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(200, Math.round(entry.contentRect.width));
        const h = Math.max(160, Math.round(entry.contentRect.height));
        setDisplaySize((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }));
      }
    });

    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Re-render strokes whenever strokes or canvas dimensions change
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(displaySize.width * dpr);
    canvas.height = Math.round(displaySize.height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    renderStrokesToCanvas(ctx, strokes, canvasW, canvasH, displaySize.width, displaySize.height);
  }, [strokes, canvasW, canvasH, displaySize]);

  const toLogicalPoint = (e: React.PointerEvent<HTMLCanvasElement>): [number, number] | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;

    const scale = Math.min(rect.width / canvasW, rect.height / canvasH);
    const offsetX = (rect.width - canvasW * scale) / 2;
    const offsetY = (rect.height - canvasH * scale) / 2;

    const rawX = (e.clientX - rect.left - offsetX) / scale;
    const rawY = (e.clientY - rect.top - offsetY) / scale;
    const [cx, cy] = clampPoint(rawX, rawY, canvasW, canvasH);
    return [Math.round(cx), Math.round(cy)];
  };

  const eraseSegment = (fromPt: [number, number], toPt: [number, number]) => {
    const current = strokesRef.current;
    const remaining = current.filter((s) => !isSegmentTouchingStroke(s, fromPt, toPt, 10));
    if (remaining.length === current.length) return;
    if (!erasedInGestureRef.current) {
      erasedInGestureRef.current = true;
      setUndoStack((hist) => [...hist.slice(-39), current]);
    }
    strokesRef.current = remaining;
    setStrokes(remaining);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const pt = toLogicalPoint(e);
    if (!pt) return;

    e.currentTarget.setPointerCapture(e.pointerId);
    activePointerIdRef.current = e.pointerId;

    if (isEraser) {
      erasedInGestureRef.current = false;
      lastErasePointRef.current = pt;
      eraseSegment(pt, pt);
      return;
    }

    const newStroke: SketchStroke = {
      color,
      width: lineWidth,
      points: [pt],
    };
    activeStrokeRef.current = newStroke;

    const beforeDraw = strokesRef.current;
    setUndoStack((hist) => [...hist.slice(-39), beforeDraw]);
    const next = [...beforeDraw, newStroke];
    strokesRef.current = next;
    setStrokes(next);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    const pt = toLogicalPoint(e);
    if (!pt) return;

    if (isEraser) {
      const prevPt = lastErasePointRef.current ?? pt;
      lastErasePointRef.current = pt;
      eraseSegment(prevPt, pt);
      return;
    }

    const currentStroke = activeStrokeRef.current;
    if (!currentStroke) return;

    const lastPt = currentStroke.points[currentStroke.points.length - 1];
    if (lastPt && Math.hypot(pt[0] - lastPt[0], pt[1] - lastPt[1]) < 1.5) {
      return;
    }

    const updatedStroke: SketchStroke = {
      ...currentStroke,
      points: [...currentStroke.points, pt],
    };
    activeStrokeRef.current = updatedStroke;

    const curr = strokesRef.current;
    const next =
      curr.length === 0 ? [updatedStroke] : [...curr.slice(0, curr.length - 1), updatedStroke];
    strokesRef.current = next;
    setStrokes(next);
  };

  const endPointerGesture = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    activePointerIdRef.current = null;
    activeStrokeRef.current = null;
    erasedInGestureRef.current = false;
    lastErasePointRef.current = null;
  };

  const handleUndoLast = useCallback(() => {
    if (undoStack.length > 0) {
      const previous = undoStack[undoStack.length - 1];
      setUndoStack((hist) => hist.slice(0, hist.length - 1));
      strokesRef.current = previous;
      setStrokes(previous);
    } else if (strokesRef.current.length > 0) {
      const next = strokesRef.current.slice(0, strokesRef.current.length - 1);
      strokesRef.current = next;
      setStrokes(next);
    }
  }, [undoStack]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        e.stopPropagation();
        handleUndoLast();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleUndoLast, onCancel]);

  const handleClear = () => {
    const current = strokesRef.current;
    if (current.length === 0) return;
    setUndoStack((hist) => [...hist.slice(-39), current]);
    strokesRef.current = [];
    setStrokes([]);
  };

  const handleDownloadPng = () => {
    const exportCanvas = document.createElement('canvas');
    exportCanvas.width = canvasW;
    exportCanvas.height = canvasH;
    const ctx = exportCanvas.getContext('2d');
    if (!ctx) return;

    renderStrokesToCanvas(ctx, strokes, canvasW, canvasH, canvasW, canvasH);
    const link = document.createElement('a');
    link.download = `UR_SPACE_sketch_${Date.now()}.png`;
    link.href = exportCanvas.toDataURL('image/png');
    link.click();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm p-4">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-4xl h-[82vh] flex flex-col overflow-hidden">
        {/* Toolbar Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 p-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="font-bold text-sm text-slate-800 dark:text-slate-100 flex items-center gap-2">
              <Pen className="w-4 h-4 text-indigo-500" />
              <span className="truncate max-w-[160px]">{title || 'Sketch Pad'}</span>
            </span>

            <div className="flex items-center gap-1.5 ml-1">
              {PALETTE.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => {
                    setColor(c);
                    setIsEraser(false);
                  }}
                  className={`w-5 h-5 rounded-full border-2 transition ${
                    color === c && !isEraser
                      ? 'scale-110 border-indigo-500 ring-2 ring-indigo-300'
                      : 'border-slate-300 dark:border-slate-600'
                  }`}
                  style={{ backgroundColor: c }}
                  title={`Color ${c}`}
                />
              ))}
            </div>

            <input
              type="range"
              min="1"
              max="18"
              value={lineWidth}
              onChange={(e) => setLineWidth(Number(e.target.value))}
              className="w-20 accent-indigo-500"
              title="Stroke thickness"
            />

            <button
              type="button"
              onClick={() => setIsEraser((prev) => !prev)}
              className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1 transition ${
                isEraser
                  ? 'bg-rose-600 text-white border-rose-600'
                  : 'bg-white dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300'
              }`}
              title="Erase strokes touched by pointer"
            >
              <Eraser className="w-3.5 h-3.5" /> Eraser
            </button>

            <button
              type="button"
              onClick={handleUndoLast}
              disabled={undoStack.length === 0 && strokes.length === 0}
              className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-800 disabled:opacity-40 text-xs font-medium text-slate-700 dark:text-slate-300 flex items-center gap-1 transition"
              title="Undo last stroke"
            >
              <Undo2 className="w-3.5 h-3.5" /> Undo
            </button>

            <button
              type="button"
              onClick={handleClear}
              disabled={strokes.length === 0}
              className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-800 disabled:opacity-40 text-xs font-medium text-slate-700 dark:text-slate-300 flex items-center gap-1 transition"
              title="Clear all strokes"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Clear
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadPng}
              className="px-2.5 py-1.5 bg-slate-200 hover:bg-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 text-xs font-semibold rounded-lg flex items-center gap-1.5 transition"
              title="Download transparent PNG"
            >
              <Download className="w-3.5 h-3.5" /> PNG
            </button>

            <button
              type="button"
              onClick={onCancel}
              className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 transition"
            >
              Cancel
            </button>

            <button
              type="button"
              onClick={() =>
                onSave({
                  strokes: normalizeStrokesForSave(strokes, canvasW, canvasH),
                  canvasW,
                  canvasH,
                })
              }
              className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 transition shadow-sm"
            >
              <Check className="w-3.5 h-3.5" /> Save
            </button>

            <button
              type="button"
              onClick={onCancel}
              className="p-1.5 hover:bg-slate-200 dark:hover:bg-slate-800 rounded-lg text-slate-500 transition"
              title="Close without saving"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Drawing Surface */}
        <div
          ref={containerRef}
          className="flex-1 bg-slate-100 dark:bg-slate-950 relative flex items-center justify-center overflow-hidden"
        >
          <canvas
            ref={canvasRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={endPointerGesture}
            onPointerCancel={endPointerGesture}
            style={{ touchAction: 'none' }}
            className={`w-full h-full block ${isEraser ? 'cursor-cell' : 'cursor-crosshair'}`}
          />
        </div>
      </div>
    </div>
  );
};
