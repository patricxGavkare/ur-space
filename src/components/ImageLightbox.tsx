import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ExternalLink,
  Maximize2,
  Minus,
  Plus,
  X,
} from 'lucide-react';
import type {
  AnnoItem,
  ImageAnnotationDoc,
  ImageAnnotationPrefs,
  ImageAnnotationView,
} from '../types/annotations';
import { DEFAULT_PEN_PREFS } from '../types/annotations';
import {
  acceptAnnotationRecoveryWithDocAsync,
  flushAnnotationsSaveSync,
  getCachedAnnotationDoc,
  loadAnnotationsStoreAsync,
  upsertAnnotationDocAndScheduleSave,
} from '../services/annotationStorage';
import { getElectronBridge } from '../services/storage';
import { renderAnnoItemsToContext } from '../utils/annotationRenderer';

interface ImageLightboxProps {
  cardId: string;
  filePath: string;
  fileName: string;
  fallbackUrl: string;
  onClose: () => void;
  onOpenExternal?: () => void;
}

const MIN_ZOOM = 0.1;
const MAX_ZOOM = 16;

function clampZoom(z: number): number {
  if (!Number.isFinite(z)) return 1;
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z));
}

function computeFitView(
  vpW: number,
  vpH: number,
  imgW: number,
  imgH: number
): ImageAnnotationView {
  if (vpW <= 0 || vpH <= 0 || imgW <= 0 || imgH <= 0) {
    return { zoom: 1, panX: 0, panY: 0 };
  }
  const availW = Math.max(80, vpW - 64);
  const availH = Math.max(80, vpH - 150);
  const fitZoom = clampZoom(Math.min(availW / imgW, availH / imgH, 1));
  return {
    zoom: fitZoom,
    panX: Math.round((vpW - imgW * fitZoom) / 2),
    panY: Math.round((vpH - imgH * fitZoom) / 2),
  };
}

export const ImageLightbox: React.FC<ImageLightboxProps> = ({
  cardId,
  filePath,
  fileName,
  fallbackUrl,
  onClose,
  onOpenExternal,
}) => {
  const [loadedFull, setLoadedFull] = useState<{ path: string; url: string } | null>(null);
  const [fullImgFailed, setFullImgFailed] = useState(false);

  const [storeReady, setStoreReady] = useState(false);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error' | 'conflict'>(
    'idle'
  );
  const [recoveryNotice, setRecoveryNotice] = useState<string | null>(null);

  const [imgSize, setImgSize] = useState<{ width: number; height: number }>({ width: 0, height: 0 });
  const [vpSize, setVpSize] = useState<{ width: number; height: number }>({
    width: typeof window !== 'undefined' ? window.innerWidth : 1280,
    height: typeof window !== 'undefined' ? window.innerHeight : 800,
  });

  const [items, setItems] = useState<AnnoItem[]>([]);
  const [view, setView] = useState<ImageAnnotationView>({ zoom: 1, panX: 0, panY: 0 });
  const [prefs, setPrefs] = useState<ImageAnnotationPrefs>({ ...DEFAULT_PEN_PREFS });
  const [spacePressed, setSpacePressed] = useState(false);
  const [isPanning, setIsPanning] = useState(false);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const penCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const highlighterCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const viewRef = useRef(view);
  const prefsRef = useRef(prefs);
  const itemsRef = useRef(items);
  const imgSizeRef = useRef(imgSize);
  const hasRestoredInitialViewRef = useRef(false);
  const savedDocViewRef = useRef<ImageAnnotationView | undefined>(undefined);

  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const panDragRef = useRef<{ startX: number; startY: number; startPanX: number; startPanY: number } | null>(
    null
  );
  const pinchStartRef = useRef<{
    dist: number;
    midX: number;
    midY: number;
    zoom: number;
    panX: number;
    panY: number;
  } | null>(null);

  useEffect(() => {
    viewRef.current = view;
  }, [view]);

  useEffect(() => {
    prefsRef.current = prefs;
  }, [prefs]);

  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  useEffect(() => {
    imgSizeRef.current = imgSize;
  }, [imgSize]);

  // Load persisted annotation doc for this card
  useEffect(() => {
    let cancelled = false;
    const loadDoc = async () => {
      const res = await loadAnnotationsStoreAsync();
      if (cancelled) return;
      if ('error' in res) {
        setSaveStatus('error');
        setStoreReady(true);
        return;
      }
      if (res.recoveredFrom) {
        setRecoveryNotice(`Recovered annotations from ${res.recoveredFrom}`);
      }
      const existing = res.store.docs[cardId] ?? getCachedAnnotationDoc(cardId);
      if (existing) {
        setItems(existing.items);
        if (existing.prefs) setPrefs(existing.prefs);
        if (existing.view) {
          savedDocViewRef.current = existing.view;
          hasRestoredInitialViewRef.current = true;
          setView(existing.view);
        }
        if (existing.imageWidth > 0 && existing.imageHeight > 0) {
          setImgSize((prev) =>
            prev.width > 0 ? prev : { width: existing.imageWidth, height: existing.imageHeight }
          );
        }
      }
      setStoreReady(true);
    };
    void loadDoc();
    return () => {
      cancelled = true;
    };
  }, [cardId]);

  // Load full-resolution image file (original file never modified)
  useEffect(() => {
    let cancelled = false;
    const electronApi = getElectronBridge();

    const loadFullImage = async () => {
      if (!filePath || !electronApi?.fileReadImage) return;
      const fullDataUrl = await electronApi.fileReadImage(filePath);
      if (!cancelled && fullDataUrl) {
        setLoadedFull({ path: filePath, url: fullDataUrl });
      }
    };

    void loadFullImage();
    return () => {
      cancelled = true;
    };
  }, [filePath]);

  // Measure viewport dimensions
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      const w = Math.max(100, Math.round(rect.width));
      const h = Math.max(100, Math.round(rect.height));
      setVpSize((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }));
    };
    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const persistCurrentDoc = useCallback(
    (nextView: ImageAnnotationView, nextItems: AnnoItem[], nextPrefs: ImageAnnotationPrefs) => {
      if (!storeReady) return;
      const curImg = imgSizeRef.current;
      const doc: ImageAnnotationDoc = {
        cardId,
        imageWidth: curImg.width,
        imageHeight: curImg.height,
        items: nextItems,
        view: {
          zoom: Math.round(nextView.zoom * 10000) / 10000,
          panX: Math.round(nextView.panX * 10) / 10,
          panY: Math.round(nextView.panY * 10) / 10,
        },
        prefs: nextPrefs,
        updatedAt: new Date().toISOString(),
      };
      upsertAnnotationDocAndScheduleSave(doc, (st) => setSaveStatus(st));
    },
    [cardId, storeReady]
  );

  // Compute default Fit view once natural image size & viewport size are known (if no saved view)
  useEffect(() => {
    if (!storeReady || hasRestoredInitialViewRef.current) return;
    if (imgSize.width > 0 && imgSize.height > 0 && vpSize.width > 0 && vpSize.height > 0) {
      hasRestoredInitialViewRef.current = true;
      const fit = computeFitView(vpSize.width, vpSize.height, imgSize.width, imgSize.height);
      const timer = window.setTimeout(() => {
        setView(fit);
      }, 0);
      return () => window.clearTimeout(timer);
    }
  }, [storeReady, imgSize.width, imgSize.height, vpSize.width, vpSize.height]);

  const handleCloseAndFlush = useCallback(() => {
    persistCurrentDoc(viewRef.current, itemsRef.current, prefsRef.current);
    flushAnnotationsSaveSync();
    onClose();
  }, [onClose, persistCurrentDoc]);

  // Flush synchronously on unmount too
  useEffect(() => {
    return () => {
      flushAnnotationsSaveSync();
    };
  }, []);

  // Capture Esc & Space key handling while blocking background canvas shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        handleCloseAndFlush();
        return;
      }
      if (e.code === 'Space' && !e.repeat) {
        const target = e.target as HTMLElement | null;
        if (target?.tagName !== 'INPUT' && target?.tagName !== 'TEXTAREA') {
          e.preventDefault();
          setSpacePressed(true);
        }
      }
      e.stopPropagation();
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        setSpacePressed(false);
      }
      e.stopPropagation();
    };

    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('keyup', handleKeyUp, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('keyup', handleKeyUp, true);
    };
  }, [handleCloseAndFlush]);

  // Non-passive wheel zoom around pointer
  const applyZoomAroundPoint = useCallback(
    (nextZoomRaw: number, clientX: number, clientY: number) => {
      const el = viewportRef.current;
      const rect = el?.getBoundingClientRect();
      const px = rect ? clientX - rect.left : vpSize.width / 2;
      const py = rect ? clientY - rect.top : vpSize.height / 2;

      setView((prev) => {
        const nextZoom = clampZoom(nextZoomRaw);
        const imgX = (px - prev.panX) / prev.zoom;
        const imgY = (py - prev.panY) / prev.zoom;
        const nextView: ImageAnnotationView = {
          zoom: nextZoom,
          panX: px - imgX * nextZoom,
          panY: py - imgY * nextZoom,
        };
        persistCurrentDoc(nextView, itemsRef.current, prefsRef.current);
        return nextView;
      });
    },
    [persistCurrentDoc, vpSize.height, vpSize.width]
  );

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const deltaNormalize = e.deltaMode === 1 ? 0.05 : e.deltaMode ? 1 : 0.002;
      const sensitivity = e.ctrlKey ? 2 : 1.3;
      const factor = Math.pow(2, -e.deltaY * deltaNormalize * sensitivity);
      applyZoomAroundPoint(viewRef.current.zoom * factor, e.clientX, e.clientY);
    };
    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => el.removeEventListener('wheel', handleWheel);
  }, [applyZoomAroundPoint]);

  const handleZoomToFit = useCallback(() => {
    if (imgSize.width <= 0 || imgSize.height <= 0) return;
    const fit = computeFitView(vpSize.width, vpSize.height, imgSize.width, imgSize.height);
    setView(fit);
    persistCurrentDoc(fit, itemsRef.current, prefsRef.current);
  }, [imgSize.height, imgSize.width, persistCurrentDoc, vpSize.height, vpSize.width]);

  const handleZoomTo100 = useCallback(
    (clientX?: number, clientY?: number) => {
      const el = viewportRef.current;
      const rect = el?.getBoundingClientRect();
      const cx = clientX ?? (rect ? rect.left + rect.width / 2 : vpSize.width / 2);
      const cy = clientY ?? (rect ? rect.top + rect.height / 2 : vpSize.height / 2);
      applyZoomAroundPoint(1, cx, cy);
    },
    [applyZoomAroundPoint, vpSize.height, vpSize.width]
  );

  const handleDoubleClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      e.stopPropagation();
      if (imgSize.width <= 0 || imgSize.height <= 0) return;
      const fit = computeFitView(vpSize.width, vpSize.height, imgSize.width, imgSize.height);
      const isNearFit = Math.abs(view.zoom - fit.zoom) < 0.03;
      if (isNearFit && Math.abs(fit.zoom - 1) > 0.03) {
        handleZoomTo100(e.clientX, e.clientY);
      } else {
        handleZoomToFit();
      }
    },
    [handleZoomTo100, handleZoomToFit, imgSize.height, imgSize.width, view.zoom, vpSize.height, vpSize.width]
  );

  // RequestAnimationFrame crisp high-DPI canvas redraw on pan / zoom / items changes
  useEffect(() => {
    const rafId = window.requestAnimationFrame(() => {
      const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
      const penItems = items.filter((i) => i.kind === 'pen');
      const hiItems = items.filter((i) => i.kind === 'highlighter');

      const hiCanvas = highlighterCanvasRef.current;
      if (hiCanvas) {
        const targetW = Math.round(vpSize.width * dpr);
        const targetH = Math.round(vpSize.height * dpr);
        if (hiCanvas.width !== targetW || hiCanvas.height !== targetH) {
          hiCanvas.width = targetW;
          hiCanvas.height = targetH;
        }
        const ctx = hiCanvas.getContext('2d');
        if (ctx) {
          renderAnnoItemsToContext({
            ctx,
            items: hiItems,
            viewportWidth: vpSize.width,
            viewportHeight: vpSize.height,
            dpr,
            panX: view.panX,
            panY: view.panY,
            zoom: view.zoom,
          });
        }
      }

      const penCanvas = penCanvasRef.current;
      if (penCanvas) {
        const targetW = Math.round(vpSize.width * dpr);
        const targetH = Math.round(vpSize.height * dpr);
        if (penCanvas.width !== targetW || penCanvas.height !== targetH) {
          penCanvas.width = targetW;
          penCanvas.height = targetH;
        }
        const ctx = penCanvas.getContext('2d');
        if (ctx) {
          renderAnnoItemsToContext({
            ctx,
            items: penItems,
            viewportWidth: vpSize.width,
            viewportHeight: vpSize.height,
            dpr,
            panX: view.panX,
            panY: view.panY,
            zoom: view.zoom,
          });
        }
      }
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [items, view.panX, view.panY, view.zoom, vpSize.height, vpSize.width]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    // Two-finger touch pan & pinch
    if (activePointersRef.current.size === 2) {
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.max(1, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      pinchStartRef.current = {
        dist,
        midX: (pts[0].x + pts[1].x) / 2,
        midY: (pts[0].y + pts[1].y) / 2,
        zoom: viewRef.current.zoom,
        panX: viewRef.current.panX,
        panY: viewRef.current.panY,
      };
      panDragRef.current = null;
      return;
    }

    const shouldPan = e.button === 1 || spacePressed || prefs.tool === 'hand' || e.button === 0;
    if (shouldPan) {
      if (e.button === 1) e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      panDragRef.current = {
        startX: e.clientX,
        startY: e.clientY,
        startPanX: viewRef.current.panX,
        startPanY: viewRef.current.panY,
      };
      setIsPanning(true);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (activePointersRef.current.has(e.pointerId)) {
      activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    if (activePointersRef.current.size === 2 && pinchStartRef.current) {
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.max(1, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      const midX = (pts[0].x + pts[1].x) / 2;
      const midY = (pts[0].y + pts[1].y) / 2;
      const el = viewportRef.current;
      const rect = el?.getBoundingClientRect();
      const left = rect?.left ?? 0;
      const top = rect?.top ?? 0;
      const pStart = pinchStartRef.current;
      const nextZoom = clampZoom(pStart.zoom * (dist / pStart.dist));
      const imgX = (pStart.midX - left - pStart.panX) / pStart.zoom;
      const imgY = (pStart.midY - top - pStart.panY) / pStart.zoom;
      setView({
        zoom: nextZoom,
        panX: midX - left - imgX * nextZoom,
        panY: midY - top - imgY * nextZoom,
      });
      return;
    }

    if (panDragRef.current) {
      const drag = panDragRef.current;
      setView((prev) => ({
        ...prev,
        panX: drag.startPanX + (e.clientX - drag.startX),
        panY: drag.startPanY + (e.clientY - drag.startY),
      }));
    }
  };

  const handlePointerUpOrCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    activePointersRef.current.delete(e.pointerId);
    if (activePointersRef.current.size < 2) {
      pinchStartRef.current = null;
    }
    if (panDragRef.current) {
      panDragRef.current = null;
      setIsPanning(false);
      persistCurrentDoc(viewRef.current, itemsRef.current, prefsRef.current);
    }
  };

  const activeSrc =
    !fullImgFailed && loadedFull && loadedFull.path === filePath
      ? loadedFull.url
      : fallbackUrl;

  const zoomPct = Math.round(view.zoom * 100);
  const statusLabel = useMemo(() => {
    if (saveStatus === 'saving') return 'Saving…';
    if (saveStatus === 'saved') return 'Saved';
    if (saveStatus === 'conflict') return 'Disk conflict';
    if (saveStatus === 'error') return 'Save error';
    return null;
  }, [saveStatus]);

  return createPortal(
    <div
      data-ur-lightbox-open="true"
      role="dialog"
      aria-modal="true"
      aria-label={fileName || 'Image Viewer'}
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      className="fixed inset-0 z-[100] bg-slate-950/88 backdrop-blur-md select-none overflow-hidden"
    >
      {/* Top Bar */}
      <div className="fixed top-4 inset-x-4 z-[103] flex items-center justify-between gap-3 pointer-events-none">
        <div className="flex items-center gap-2 min-w-0 pointer-events-auto">
          {fileName && (
            <div className="max-w-[42vw] px-3 py-1.5 rounded-xl bg-slate-900/80 backdrop-blur-md text-slate-100 border border-white/15 text-xs font-semibold truncate shadow-lg">
              {fileName}
            </div>
          )}
          {statusLabel && (
            <span
              className={`px-2.5 py-1 rounded-xl text-[11px] font-semibold border backdrop-blur-md shadow-sm ${
                saveStatus === 'error' || saveStatus === 'conflict'
                  ? 'bg-rose-950/80 border-rose-400/40 text-rose-200'
                  : saveStatus === 'saving'
                    ? 'bg-amber-950/75 border-amber-400/35 text-amber-200'
                    : 'bg-slate-900/75 border-white/15 text-emerald-300'
              }`}
            >
              {statusLabel}
            </span>
          )}
          {recoveryNotice && (
            <button
              type="button"
              onClick={() => {
                void acceptAnnotationRecoveryWithDocAsync().then((ok) => {
                  if (ok) setRecoveryNotice(null);
                });
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-amber-500/20 border border-amber-400/50 text-amber-200 text-[11px] font-semibold hover:bg-amber-500/30 transition"
              title="Accept recovered annotations backup"
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              {recoveryNotice} (Accept)
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5 pointer-events-auto">
          {/* Zoom Controls */}
          <div className="flex items-center gap-0.5 px-1.5 py-1 rounded-xl bg-slate-900/80 backdrop-blur-md border border-white/15 text-slate-100 shadow-lg">
            <button
              type="button"
              onClick={() => {
                const rect = viewportRef.current?.getBoundingClientRect();
                const cx = rect ? rect.left + rect.width / 2 : vpSize.width / 2;
                const cy = rect ? rect.top + rect.height / 2 : vpSize.height / 2;
                applyZoomAroundPoint(view.zoom / 1.25, cx, cy);
              }}
              disabled={view.zoom <= MIN_ZOOM + 0.001}
              className="w-7 h-7 rounded-lg hover:bg-white/10 disabled:opacity-35 flex items-center justify-center transition"
              title="Zoom out"
              aria-label="Zoom out"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => handleZoomTo100()}
              className="min-w-[46px] h-7 px-1.5 rounded-lg hover:bg-white/10 text-[11px] font-semibold tabular-nums transition"
              title="Reset zoom to 100%"
            >
              {zoomPct}%
            </button>
            <button
              type="button"
              onClick={() => {
                const rect = viewportRef.current?.getBoundingClientRect();
                const cx = rect ? rect.left + rect.width / 2 : vpSize.width / 2;
                const cy = rect ? rect.top + rect.height / 2 : vpSize.height / 2;
                applyZoomAroundPoint(view.zoom * 1.25, cx, cy);
              }}
              disabled={view.zoom >= MAX_ZOOM - 0.001}
              className="w-7 h-7 rounded-lg hover:bg-white/10 disabled:opacity-35 flex items-center justify-center transition"
              title="Zoom in"
              aria-label="Zoom in"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
            <div className="w-px h-4 bg-white/15 mx-0.5" />
            <button
              type="button"
              onClick={handleZoomToFit}
              className="h-7 px-2 rounded-lg hover:bg-white/10 text-[11px] font-semibold flex items-center gap-1 transition"
              title="Fit image to screen (Double-click toggles Fit / 100%)"
            >
              <Maximize2 className="w-3 h-3" />
              Fit
            </button>
          </div>

          {onOpenExternal && (
            <button
              type="button"
              onClick={onOpenExternal}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-900/80 hover:bg-slate-800 backdrop-blur-md text-slate-100 border border-white/15 text-xs font-semibold shadow-lg transition"
              title="Open in default app"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              Open File
            </button>
          )}
          <button
            type="button"
            onClick={handleCloseAndFlush}
            className="p-2 rounded-xl bg-slate-900/80 hover:bg-slate-800 backdrop-blur-md text-slate-100 border border-white/15 shadow-lg transition"
            title="Close (Esc)"
            aria-label="Close image viewer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Transform Stage + Viewport Overlays */}
      <div
        ref={viewportRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUpOrCancel}
        onPointerCancel={handlePointerUpOrCancel}
        onDoubleClick={handleDoubleClick}
        onAuxClick={(e) => {
          if (e.button === 1) e.preventDefault();
        }}
        style={{ cursor: isPanning ? 'grabbing' : 'grab', touchAction: 'none' }}
        className="absolute inset-0 overflow-hidden"
      >
        <div
          style={{
            transform: `translate(${view.panX}px, ${view.panY}px) scale(${view.zoom})`,
            transformOrigin: '0 0',
            width: imgSize.width > 0 ? imgSize.width : undefined,
            height: imgSize.height > 0 ? imgSize.height : undefined,
          }}
          className="absolute top-0 left-0 pointer-events-none will-change-transform"
        >
          <img
            src={activeSrc}
            alt={fileName || 'Full size preview'}
            draggable={false}
            onLoad={(e) => {
              const nw = e.currentTarget.naturalWidth;
              const nh = e.currentTarget.naturalHeight;
              if (nw > 0 && nh > 0) {
                setImgSize({ width: nw, height: nh });
              }
            }}
            onError={() => {
              if (activeSrc !== fallbackUrl) {
                setFullImgFailed(true);
              }
            }}
            style={
              imgSize.width > 0 && imgSize.height > 0
                ? { width: imgSize.width, height: imgSize.height }
                : undefined
            }
            className="block max-w-none max-h-none select-none shadow-2xl"
          />
        </div>

        {/* Viewport-sized high-DPI drawing layers */}
        <canvas
          ref={highlighterCanvasRef}
          style={{ width: vpSize.width, height: vpSize.height, mixBlendMode: 'multiply' }}
          className="absolute inset-0 pointer-events-none"
        />
        <canvas
          ref={penCanvasRef}
          style={{ width: vpSize.width, height: vpSize.height }}
          className="absolute inset-0 pointer-events-none"
        />
      </div>
    </div>,
    document.body
  );
};
