import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  ChevronDown,
  Circle,
  Copy,
  Download,
  Eraser,
  ExternalLink,
  Eye,
  EyeOff,
  FolderOpen,
  Hand,
  Highlighter,
  Lock,
  Maximize2,
  Minus,
  MousePointer,
  MoveHorizontal,
  Pen,
  Plus,
  Redo2,
  Square,
  Trash2,
  Type,
  Undo2,
  Unlock,
  X,
} from 'lucide-react';
import type {
  AnnoItem,
  AnnoShapeItem,
  AnnoStrokeItem,
  AnnoTextItem,
  AnnoTool,
  ImageAnnotationDoc,
  ImageAnnotationPrefs,
  ImageAnnotationView,
  ShapeKind,
} from '../types/annotations';
import {
  createAnnotationItemId,
  DEFAULT_ANNOTATION_COLORS,
  DEFAULT_HIGHLIGHTER_PREFS,
  DEFAULT_PEN_PREFS,
  DEFAULT_TEXT_PREFS,
} from '../types/annotations';
import {
  acceptAnnotationRecoveryWithDocAsync,
  flushAnnotationsSaveSync,
  getCachedAnnotationDoc,
  loadAnnotationsStoreAsync,
  upsertAnnotationDocAndScheduleSave,
} from '../services/annotationStorage';
import { getElectronBridge } from '../services/storage';
import {
  ANNO_UI_FONT_FAMILY,
  appendFilteredAnnoPoint,
  applyShapeShiftConstraint,
  doesBoundsIntersectRect,
  doesSegmentTouchAnnoItem,
  duplicateAnnoItems,
  findTopmostItemAtPoint,
  getAnnoItemBounds,
  getCombinedAnnoBounds,
  getTextItemBounds,
  isShapeItem,
  isStrokeItem,
  isTextItem,
  resizeAnnoItemByHandle,
  roundAnnoCoord,
  scaleAnnotationDocToDimensions,
  screenToImagePoint,
  translateAnnoItem,
} from '../utils/annotationGeometry';
import type { AnnoBounds, ResizeHandle } from '../utils/annotationGeometry';
import { renderAnnoItemsToContext } from '../utils/annotationRenderer';
import {
  buildAnnotatedDefaultFileName,
  canvasToPngUint8Array,
  renderAnnotationExportCanvas,
} from '../utils/annotationExport';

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
  const [resizeBannerVisible, setResizeBannerVisible] = useState(false);

  const [imgSize, setImgSize] = useState<{ width: number; height: number }>({ width: 0, height: 0 });
  const [vpSize, setVpSize] = useState<{ width: number; height: number }>({
    width: typeof window !== 'undefined' ? window.innerWidth : 1280,
    height: typeof window !== 'undefined' ? window.innerHeight : 800,
  });

  const [items, setItems] = useState<AnnoItem[]>([]);
  const [activeStroke, setActiveStroke] = useState<AnnoItem | null>(null);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [view, setView] = useState<ImageAnnotationView>({ zoom: 1, panX: 0, panY: 0 });
  const [prefs, setPrefs] = useState<ImageAnnotationPrefs>({ ...DEFAULT_PEN_PREFS });
  const [penSettings, setPenSettings] = useState({
    color: DEFAULT_PEN_PREFS.color,
    width: DEFAULT_PEN_PREFS.width,
    opacity: DEFAULT_PEN_PREFS.opacity,
  });
  const [highlighterSettings, setHighlighterSettings] = useState({
    color: DEFAULT_HIGHLIGHTER_PREFS.color,
    width: DEFAULT_HIGHLIGHTER_PREFS.width,
    opacity: DEFAULT_HIGHLIGHTER_PREFS.opacity,
  });
  const [shapeSettings, setShapeSettings] = useState<{
    kind: ShapeKind;
    color: string;
    width: number;
    opacity: number;
    fill: boolean;
  }>({
    kind: 'rect',
    color: DEFAULT_PEN_PREFS.color,
    width: DEFAULT_PEN_PREFS.width,
    opacity: DEFAULT_PEN_PREFS.opacity,
    fill: false,
  });
  const [textSettings, setTextSettings] = useState<{
    color: string;
    width: number;
    opacity: number;
  }>({
    color: DEFAULT_TEXT_PREFS.color,
    width: DEFAULT_TEXT_PREFS.fontSize,
    opacity: DEFAULT_TEXT_PREFS.opacity,
  });
  const [textEditor, setTextEditor] = useState<{
    editingId: string | null;
    x: number;
    y: number;
    text: string;
    color: string;
    fontSize: number;
    opacity: number;
  } | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [marqueeBox, setMarqueeBox] = useState<AnnoBounds | null>(null);
  const [toolPopover, setToolPopover] = useState<
    'select' | 'pen' | 'highlighter' | 'shape' | 'text' | null
  >(null);
  const [showDrawings, setShowDrawings] = useState(true);
  const [isLocked, setIsLocked] = useState(false);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [exportToast, setExportToast] = useState<{
    message: string;
    savedPath?: string;
    error?: boolean;
  } | null>(null);
  const [spacePressed, setSpacePressed] = useState(false);
  const [isPanning, setIsPanning] = useState(false);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const imgElementRef = useRef<HTMLImageElement | null>(null);
  const penCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const highlighterCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const viewRef = useRef(view);
  const prefsRef = useRef(prefs);
  const itemsRef = useRef(items);
  const undoStackRef = useRef<AnnoItem[][]>([]);
  const redoStackRef = useRef<AnnoItem[][]>([]);
  const activeStrokeRef = useRef<AnnoItem | null>(null);
  const rawShapeEndRef = useRef<{ x: number; y: number } | null>(null);
  const drawPointerIdRef = useRef<number | null>(null);
  const erasePointerIdRef = useRef<number | null>(null);
  const erasePrevPtRef = useRef<{ x: number; y: number } | null>(null);
  const eraseStartItemsRef = useRef<AnnoItem[] | null>(null);
  const textEditorRef = useRef(textEditor);
  const textInputRef = useRef<HTMLTextAreaElement | null>(null);
  const selectedIdsRef = useRef<string[]>(selectedIds);
  const marqueeStartRef = useRef<{
    x: number;
    y: number;
    additive: boolean;
    baseSelected: string[];
  } | null>(null);
  const selectionDragRef = useRef<
    | {
        mode: 'move';
        pointerId: number;
        startImgPt: { x: number; y: number };
        startItems: AnnoItem[];
        ids: Set<string>;
        moved: boolean;
      }
    | {
        mode: 'resize';
        pointerId: number;
        handle: ResizeHandle;
        startImgPt: { x: number; y: number };
        startItems: AnnoItem[];
        targetId: string;
        origItem: AnnoShapeItem | AnnoTextItem;
        origBounds: AnnoBounds;
        resized: boolean;
      }
    | null
  >(null);
  const sliderUndoStartRef = useRef<AnnoItem[] | null>(null);
  const imgSizeRef = useRef(imgSize);
  const isLockedRef = useRef(isLocked);
  const minimapDraggingRef = useRef(false);
  const storedDocDimsRef = useRef<{ width: number; height: number } | null>(null);
  const fullNaturalSizeRef = useRef<{ width: number; height: number } | null>(null);
  const hasCheckedResizeRef = useRef(false);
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

  useEffect(() => {
    textEditorRef.current = textEditor;
  }, [textEditor]);

  useEffect(() => {
    selectedIdsRef.current = selectedIds;
  }, [selectedIds]);

  useEffect(() => {
    isLockedRef.current = isLocked;
  }, [isLocked]);

  useEffect(() => {
    if (!exportToast) return;
    const timer = window.setTimeout(() => {
      setExportToast(null);
    }, 6500);
    return () => window.clearTimeout(timer);
  }, [exportToast]);

  const isTextEditing = Boolean(textEditor);
  const textEditorId = textEditor?.editingId ?? null;
  const textEditorX = textEditor?.x ?? 0;
  const textEditorY = textEditor?.y ?? 0;

  useEffect(() => {
    if (!isTextEditing) return;
    const timer = window.setTimeout(() => {
      textInputRef.current?.focus();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [isTextEditing, textEditorId, textEditorX, textEditorY]);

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
        if (typeof existing.locked === 'boolean') {
          setIsLocked(existing.locked);
        }
        if (existing.prefs) {
          setPrefs(existing.prefs);
          setPenSettings((prev) => ({
            color:
              existing.prefs?.penColor ??
              (existing.prefs?.tool === 'pen' ? existing.prefs.color : prev.color),
            width:
              existing.prefs?.penWidth ??
              (existing.prefs?.tool === 'pen' ? existing.prefs.width : prev.width),
            opacity:
              existing.prefs?.penOpacity ??
              (existing.prefs?.tool === 'pen' ? existing.prefs.opacity : prev.opacity),
          }));
          setHighlighterSettings((prev) => ({
            color:
              existing.prefs?.highlighterColor ??
              (existing.prefs?.tool === 'highlighter' ? existing.prefs.color : prev.color),
            width:
              existing.prefs?.highlighterWidth ??
              (existing.prefs?.tool === 'highlighter' ? existing.prefs.width : prev.width),
            opacity:
              existing.prefs?.highlighterOpacity ??
              (existing.prefs?.tool === 'highlighter' ? existing.prefs.opacity : prev.opacity),
          }));
          setShapeSettings((prev) => ({
            kind: existing.prefs?.shapeKind ?? prev.kind,
            color: existing.prefs?.shapeColor ?? (existing.prefs?.tool === 'shape' ? existing.prefs.color : prev.color),
            width: existing.prefs?.shapeWidth ?? (existing.prefs?.tool === 'shape' ? existing.prefs.width : prev.width),
            opacity: existing.prefs?.shapeOpacity ?? (existing.prefs?.tool === 'shape' ? existing.prefs.opacity : prev.opacity),
            fill: existing.prefs?.shapeFill ?? prev.fill,
          }));
          setTextSettings((prev) => ({
            color: existing.prefs?.textColor ?? (existing.prefs?.tool === 'text' ? existing.prefs.color : prev.color),
            width: existing.prefs?.textSize ?? (existing.prefs?.tool === 'text' ? existing.prefs.width : prev.width),
            opacity: existing.prefs?.textOpacity ?? (existing.prefs?.tool === 'text' ? existing.prefs.opacity : prev.opacity),
          }));
        }
        if (existing.view) {
          savedDocViewRef.current = existing.view;
          hasRestoredInitialViewRef.current = true;
          setView(existing.view);
        }
        if (existing.imageWidth > 0 && existing.imageHeight > 0) {
          storedDocDimsRef.current = {
            width: existing.imageWidth,
            height: existing.imageHeight,
          };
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

  const checkDimensionMismatchIfReady = useCallback(() => {
    if (!storeReady || hasCheckedResizeRef.current) return;
    const nat = fullNaturalSizeRef.current;
    if (!nat || nat.width <= 0 || nat.height <= 0) return;
    hasCheckedResizeRef.current = true;

    const prevDims = storedDocDimsRef.current;
    if (
      prevDims &&
      prevDims.width > 0 &&
      prevDims.height > 0 &&
      (prevDims.width !== nat.width || prevDims.height !== nat.height) &&
      itemsRef.current.length > 0
    ) {
      const scaledDoc = scaleAnnotationDocToDimensions(
        {
          cardId,
          imageWidth: prevDims.width,
          imageHeight: prevDims.height,
          items: itemsRef.current,
          view: viewRef.current,
          prefs: prefsRef.current,
          updatedAt: new Date().toISOString(),
        },
        nat.width,
        nat.height
      );
      imgSizeRef.current = { width: nat.width, height: nat.height };
      setImgSize({ width: nat.width, height: nat.height });
      itemsRef.current = scaledDoc.items;
      setItems(scaledDoc.items);
      storedDocDimsRef.current = { width: nat.width, height: nat.height };
      upsertAnnotationDocAndScheduleSave(scaledDoc, (st) => setSaveStatus(st));
      setResizeBannerVisible(true);
    }
  }, [cardId, storeReady]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      checkDimensionMismatchIfReady();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [checkDimensionMismatchIfReady]);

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
    (
      nextView: ImageAnnotationView,
      nextItems: AnnoItem[],
      nextPrefs: ImageAnnotationPrefs,
      nextLocked = isLockedRef.current
    ) => {
      if (!storeReady) return;
      const curImg = imgSizeRef.current;
      const doc: ImageAnnotationDoc = {
        cardId,
        imageWidth: curImg.width,
        imageHeight: curImg.height,
        items: nextItems,
        locked: nextLocked,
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

  const syncHistoryFlags = useCallback(() => {
    setCanUndo(undoStackRef.current.length > 0);
    setCanRedo(redoStackRef.current.length > 0);
  }, []);

  const commitItemsWithUndo = useCallback(
    (prevItemsSnapshot: AnnoItem[], nextItems: AnnoItem[]) => {
      undoStackRef.current.push(prevItemsSnapshot);
      if (undoStackRef.current.length > 100) {
        undoStackRef.current.shift();
      }
      redoStackRef.current = [];
      syncHistoryFlags();
      itemsRef.current = nextItems;
      setItems(nextItems);
      persistCurrentDoc(viewRef.current, nextItems, prefsRef.current);
    },
    [persistCurrentDoc, syncHistoryFlags]
  );

  const commitTextEditor = useCallback(() => {
    const ed = textEditorRef.current;
    if (!ed) return;
    textEditorRef.current = null;
    setTextEditor(null);
    const cleaned = ed.text.replace(/\r\n/g, '\n');
    const hasContent = cleaned.trim().length > 0;
    const prev = itemsRef.current;

    if (ed.editingId) {
      if (!hasContent) {
        const next = prev.filter((item) => item.id !== ed.editingId);
        if (next.length !== prev.length) {
          commitItemsWithUndo(prev, next);
        }
        return;
      }
      const existingItem = prev.find((item) => item.id === ed.editingId);
      if (
        existingItem &&
        isTextItem(existingItem) &&
        existingItem.text === cleaned &&
        existingItem.color === ed.color &&
        existingItem.fontSize === ed.fontSize &&
        existingItem.opacity === ed.opacity
      ) {
        return;
      }
      const next = prev.map((item) => {
        if (item.id !== ed.editingId || !isTextItem(item)) return item;
        return {
          ...item,
          text: cleaned,
          color: ed.color,
          fontSize: ed.fontSize,
          opacity: ed.opacity,
          width: undefined,
          height: undefined,
        };
      });
      commitItemsWithUndo(prev, next);
      return;
    }

    if (!hasContent) return;
    const created: AnnoTextItem = {
      id: createAnnotationItemId(),
      kind: 'text',
      x: roundAnnoCoord(ed.x),
      y: roundAnnoCoord(ed.y),
      text: cleaned,
      color: ed.color,
      fontSize: ed.fontSize,
      opacity: ed.opacity,
    };
    commitItemsWithUndo(prev, [...prev, created]);
  }, [commitItemsWithUndo]);

  const handleCloseAndFlush = useCallback(() => {
    commitTextEditor();
    persistCurrentDoc(viewRef.current, itemsRef.current, prefsRef.current);
    flushAnnotationsSaveSync();
    onClose();
  }, [commitTextEditor, onClose, persistCurrentDoc]);

  const handleExportPng = useCallback(
    async (includeImage: boolean) => {
      setExportMenuOpen(false);
      if (isExporting) return;
      const nw = imgSizeRef.current.width;
      const nh = imgSizeRef.current.height;
      if (nw <= 0 || nh <= 0) {
        setExportToast({ message: 'Image is still loading.', error: true });
        return;
      }
      if (includeImage && !imgElementRef.current) {
        setExportToast({ message: 'Source image unavailable for export.', error: true });
        return;
      }

      setIsExporting(true);
      try {
        commitTextEditor();
        const canvas = renderAnnotationExportCanvas({
          imageElement: includeImage ? imgElementRef.current : null,
          naturalWidth: nw,
          naturalHeight: nh,
          items: itemsRef.current,
          includeImage,
          includeDrawings: true,
        });
        const { bytes, blob } = await canvasToPngUint8Array(canvas);
        const defaultName = buildAnnotatedDefaultFileName(
          fileName || filePath,
          includeImage ? '_annotated' : '_drawings_annotated'
        );
        const electronApi = getElectronBridge();
        if (electronApi?.exportSaveFile) {
          const saved = await electronApi.exportSaveFile({
            defaultName,
            from: '',
            to: '',
            ext: 'png',
            formatLabel: includeImage ? 'PNG with drawings' : 'Drawings only PNG',
            bytes,
            title: includeImage ? 'Export Annotated PNG' : 'Export Drawings Overlay PNG',
            originalFilePath: filePath,
          });
          if (saved?.path) {
            setExportToast({
              message: includeImage
                ? 'Exported PNG with drawings'
                : 'Exported drawings-only PNG',
              savedPath: saved.path,
            });
          }
        } else {
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = defaultName;
          a.click();
          URL.revokeObjectURL(url);
          setExportToast({ message: `Downloaded ${defaultName}` });
        }
      } catch (err) {
        setExportToast({
          message: err instanceof Error ? err.message : 'Export failed.',
          error: true,
        });
      } finally {
        setIsExporting(false);
      }
    },
    [commitTextEditor, fileName, filePath, isExporting]
  );

  const handleCopyToClipboard = useCallback(async () => {
    setExportMenuOpen(false);
    if (isExporting) return;
    const nw = imgSizeRef.current.width;
    const nh = imgSizeRef.current.height;
    if (nw <= 0 || nh <= 0 || !imgElementRef.current) {
      setExportToast({ message: 'Image is not ready to copy.', error: true });
      return;
    }

    setIsExporting(true);
    try {
      commitTextEditor();
      const canvas = renderAnnotationExportCanvas({
        imageElement: imgElementRef.current,
        naturalWidth: nw,
        naturalHeight: nh,
        items: showDrawings ? itemsRef.current : [],
        includeImage: true,
        includeDrawings: showDrawings,
      });
      const { blob } = await canvasToPngUint8Array(canvas);
      if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) {
        throw new Error('Clipboard image copy is not supported here.');
      }
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      setExportToast({
        message: showDrawings
          ? 'Copied annotated image to clipboard'
          : 'Copied clean image to clipboard (drawings hidden)',
      });
    } catch (err) {
      setExportToast({
        message: err instanceof Error ? err.message : 'Clipboard copy failed.',
        error: true,
      });
    } finally {
      setIsExporting(false);
    }
  }, [commitTextEditor, isExporting, showDrawings]);

  // Flush synchronously on unmount too
  useEffect(() => {
    return () => {
      flushAnnotationsSaveSync();
    };
  }, []);

  const toggleLockDrawings = useCallback(() => {
    const nextLocked = !isLockedRef.current;
    if (nextLocked) {
      commitTextEditor();
      setToolPopover(null);
      setSelectedIds([]);
    }
    isLockedRef.current = nextLocked;
    setIsLocked(nextLocked);
    persistCurrentDoc(viewRef.current, itemsRef.current, prefsRef.current, nextLocked);
  }, [commitTextEditor, persistCurrentDoc]);

  const selectTool = useCallback(
    (nextTool: AnnoTool) => {
      if (isLockedRef.current && nextTool !== 'hand') {
        setExportToast({ message: 'Drawings are locked. Unlock to edit.', error: false });
        return;
      }
      if (nextTool !== 'text' && textEditorRef.current) {
        commitTextEditor();
      }
      if (nextTool !== 'select' && selectedIdsRef.current.length > 0) {
        setSelectedIds([]);
      }
      const currentTool = prefsRef.current.tool;
      if (
        (nextTool === 'pen' ||
          nextTool === 'highlighter' ||
          nextTool === 'shape' ||
          nextTool === 'text' ||
          (nextTool === 'select' && selectedIdsRef.current.length > 0)) &&
        currentTool === nextTool
      ) {
        setToolPopover((prev) => (prev === nextTool ? null : nextTool));
        return;
      }
      setToolPopover(null);
      const nextSettings =
        nextTool === 'highlighter'
          ? {
              color: highlighterSettings.color,
              width: highlighterSettings.width,
              opacity: highlighterSettings.opacity,
              highlighterColor: highlighterSettings.color,
              highlighterWidth: highlighterSettings.width,
              highlighterOpacity: highlighterSettings.opacity,
            }
          : nextTool === 'pen'
            ? {
                color: penSettings.color,
                width: penSettings.width,
                opacity: penSettings.opacity,
                penColor: penSettings.color,
                penWidth: penSettings.width,
                penOpacity: penSettings.opacity,
              }
            : nextTool === 'shape'
              ? {
                  color: shapeSettings.color,
                  width: shapeSettings.width,
                  opacity: shapeSettings.opacity,
                  shapeKind: shapeSettings.kind,
                  shapeFill: shapeSettings.fill,
                  shapeColor: shapeSettings.color,
                  shapeWidth: shapeSettings.width,
                  shapeOpacity: shapeSettings.opacity,
                }
              : nextTool === 'text'
                ? {
                    color: textSettings.color,
                    width: textSettings.width,
                    opacity: textSettings.opacity,
                    textColor: textSettings.color,
                    textSize: textSettings.width,
                    textOpacity: textSettings.opacity,
                  }
                : null;
      const nextPrefs: ImageAnnotationPrefs = {
        ...prefsRef.current,
        tool: nextTool,
        ...(nextSettings ?? {}),
      };
      setPrefs(nextPrefs);
      persistCurrentDoc(viewRef.current, itemsRef.current, nextPrefs);
    },
    [commitTextEditor, highlighterSettings, penSettings, persistCurrentDoc, shapeSettings, textSettings]
  );

  const applyStylePatchToSelectedItems = useCallback(
    (
      patch: Partial<{ color: string; width: number; opacity: number; fill: boolean }>,
      deferUndo = false
    ) => {
      if (isLockedRef.current) return false;
      const sel = selectedIdsRef.current;
      if (sel.length === 0) return false;
      const selSet = new Set(sel);
      const prev = itemsRef.current;
      const zoomSafe = Math.max(0.05, viewRef.current.zoom);
      let changed = false;

      const next = prev.map((item) => {
        if (!selSet.has(item.id)) return item;
        changed = true;
        if (isTextItem(item)) {
          return {
            ...item,
            color: patch.color ?? item.color,
            fontSize:
              typeof patch.width === 'number'
                ? Math.max(8, roundAnnoCoord(patch.width / zoomSafe))
                : item.fontSize,
            opacity: patch.opacity ?? item.opacity,
          };
        }
        if (isShapeItem(item)) {
          return {
            ...item,
            color: patch.color ?? item.color,
            width:
              typeof patch.width === 'number'
                ? Math.max(0.5, roundAnnoCoord(patch.width / zoomSafe))
                : item.width,
            opacity: patch.opacity ?? item.opacity,
            ...(typeof patch.fill === 'boolean' && (item.kind === 'rect' || item.kind === 'ellipse')
              ? { fill: patch.fill }
              : {}),
          };
        }
        return {
          ...item,
          color: patch.color ?? item.color,
          width:
            typeof patch.width === 'number'
              ? Math.max(0.5, roundAnnoCoord(patch.width / zoomSafe))
              : item.width,
          opacity: patch.opacity ?? item.opacity,
        };
      });

      if (!changed) return false;
      if (deferUndo) {
        itemsRef.current = next;
        setItems(next);
      } else {
        commitItemsWithUndo(prev, next);
      }
      return true;
    },
    [commitItemsWithUndo]
  );

  const finalizeSelectionSliderDrag = useCallback(() => {
    const startSnapshot = sliderUndoStartRef.current;
    sliderUndoStartRef.current = null;
    if (startSnapshot && itemsRef.current !== startSnapshot) {
      commitItemsWithUndo(startSnapshot, itemsRef.current);
    }
  }, [commitItemsWithUndo]);

  const updateActiveBrushSetting = useCallback(
    (
      patch: Partial<{
        color: string;
        width: number;
        opacity: number;
        kind: ShapeKind;
        fill: boolean;
      }>,
      options?: { deferUndo?: boolean }
    ) => {
      if (selectedIdsRef.current.length > 0 && (toolPopover === 'select' || prefsRef.current.tool === 'select')) {
        applyStylePatchToSelectedItems(patch, options?.deferUndo ?? false);
        if (patch.color) {
          const lower = patch.color.toLowerCase();
          const nextRecent = [
            lower,
            ...prefsRef.current.recentColors.filter((c) => c.toLowerCase() !== lower),
          ].slice(0, 6);
          const nextPrefs = { ...prefsRef.current, color: lower, recentColors: nextRecent };
          setPrefs(nextPrefs);
          if (!options?.deferUndo) {
            persistCurrentDoc(viewRef.current, itemsRef.current, nextPrefs);
          }
        }
        return;
      }

      const activeTool = prefsRef.current.tool;
      const targetTool =
        toolPopover && toolPopover !== 'select'
          ? toolPopover
          : activeTool === 'highlighter'
            ? 'highlighter'
            : activeTool === 'shape'
              ? 'shape'
              : activeTool === 'text'
                ? 'text'
                : 'pen';

      let nextPrefsPatch: Partial<ImageAnnotationPrefs> = {};
      if (targetTool === 'shape') {
        const updated = { ...shapeSettings, ...patch };
        setShapeSettings(updated);
        nextPrefsPatch = {
          color: updated.color,
          width: updated.width,
          opacity: updated.opacity,
          shapeKind: updated.kind,
          shapeFill: updated.fill,
          shapeColor: updated.color,
          shapeWidth: updated.width,
          shapeOpacity: updated.opacity,
        };
      } else if (targetTool === 'text') {
        const updated = {
          color: patch.color ?? textSettings.color,
          width: patch.width ?? textSettings.width,
          opacity: patch.opacity ?? textSettings.opacity,
        };
        setTextSettings(updated);
        if (textEditorRef.current) {
          setTextEditor((prev) =>
            prev
              ? {
                  ...prev,
                  color: updated.color,
                  fontSize: Math.max(8, roundAnnoCoord(updated.width / Math.max(0.05, viewRef.current.zoom))),
                  opacity: updated.opacity,
                }
              : prev
          );
        }
        nextPrefsPatch = {
          color: updated.color,
          width: updated.width,
          opacity: updated.opacity,
          textColor: updated.color,
          textSize: updated.width,
          textOpacity: updated.opacity,
        };
      } else if (targetTool === 'highlighter') {
        const updated = {
          color: patch.color ?? highlighterSettings.color,
          width: patch.width ?? highlighterSettings.width,
          opacity: patch.opacity ?? highlighterSettings.opacity,
        };
        setHighlighterSettings(updated);
        nextPrefsPatch = {
          ...updated,
          highlighterColor: updated.color,
          highlighterWidth: updated.width,
          highlighterOpacity: updated.opacity,
        };
      } else {
        const updated = {
          color: patch.color ?? penSettings.color,
          width: patch.width ?? penSettings.width,
          opacity: patch.opacity ?? penSettings.opacity,
        };
        setPenSettings(updated);
        nextPrefsPatch = {
          ...updated,
          penColor: updated.color,
          penWidth: updated.width,
          penOpacity: updated.opacity,
        };
      }

      let nextRecent = prefsRef.current.recentColors;
      if (patch.color) {
        const lower = patch.color.toLowerCase();
        nextRecent = [
          lower,
          ...prefsRef.current.recentColors.filter((c) => c.toLowerCase() !== lower),
        ].slice(0, 6);
      }
      const nextPrefs: ImageAnnotationPrefs = {
        ...prefsRef.current,
        tool: targetTool,
        ...nextPrefsPatch,
        recentColors: nextRecent,
      };
      setPrefs(nextPrefs);
      persistCurrentDoc(viewRef.current, itemsRef.current, nextPrefs);
    },
    [
      applyStylePatchToSelectedItems,
      highlighterSettings,
      penSettings,
      persistCurrentDoc,
      shapeSettings,
      textSettings,
      toolPopover,
    ]
  );

  const handleUndo = useCallback(() => {
    if (isLockedRef.current || undoStackRef.current.length === 0) return;
    const prevSnapshot = undoStackRef.current.pop()!;
    redoStackRef.current.push(itemsRef.current);
    syncHistoryFlags();
    if (!showDrawings) setShowDrawings(true);
    itemsRef.current = prevSnapshot;
    setItems(prevSnapshot);
    const validIds = new Set(prevSnapshot.map((i) => i.id));
    setSelectedIds((prev) => prev.filter((sid) => validIds.has(sid)));
    persistCurrentDoc(viewRef.current, prevSnapshot, prefsRef.current);
  }, [persistCurrentDoc, showDrawings, syncHistoryFlags]);

  const handleRedo = useCallback(() => {
    if (isLockedRef.current || redoStackRef.current.length === 0) return;
    const nextSnapshot = redoStackRef.current.pop()!;
    undoStackRef.current.push(itemsRef.current);
    syncHistoryFlags();
    if (!showDrawings) setShowDrawings(true);
    itemsRef.current = nextSnapshot;
    setItems(nextSnapshot);
    const validIds = new Set(nextSnapshot.map((i) => i.id));
    setSelectedIds((prev) => prev.filter((sid) => validIds.has(sid)));
    persistCurrentDoc(viewRef.current, nextSnapshot, prefsRef.current);
  }, [persistCurrentDoc, showDrawings, syncHistoryFlags]);

  const handleConfirmClearAll = useCallback(() => {
    setConfirmClearOpen(false);
    if (isLockedRef.current) return;
    const prev = itemsRef.current;
    setSelectedIds([]);
    if (prev.length === 0) return;
    commitItemsWithUndo(prev, []);
  }, [commitItemsWithUndo]);

  const handleDeleteSelected = useCallback(() => {
    if (isLockedRef.current) return;
    const sel = selectedIdsRef.current;
    if (sel.length === 0) return;
    const selSet = new Set(sel);
    const prev = itemsRef.current;
    const next = prev.filter((item) => !selSet.has(item.id));
    setSelectedIds([]);
    if (next.length !== prev.length) {
      commitItemsWithUndo(prev, next);
    }
  }, [commitItemsWithUndo]);

  const handleDuplicateSelected = useCallback(() => {
    if (isLockedRef.current) return;
    const sel = selectedIdsRef.current;
    if (sel.length === 0) return;
    const selSet = new Set(sel);
    const prev = itemsRef.current;
    const toDup = prev.filter((item) => selSet.has(item.id));
    if (toDup.length === 0) return;
    const duplicates = duplicateAnnoItems(toDup, 20);
    setSelectedIds(duplicates.map((d) => d.id));
    commitItemsWithUndo(prev, [...prev, ...duplicates]);
  }, [commitItemsWithUndo]);

  const handleNudgeSelected = useCallback(
    (dx: number, dy: number) => {
      if (isLockedRef.current) return;
      const sel = selectedIdsRef.current;
      if (sel.length === 0) return;
      const selSet = new Set(sel);
      const prev = itemsRef.current;
      const next = prev.map((item) => (selSet.has(item.id) ? translateAnnoItem(item, dx, dy) : item));
      commitItemsWithUndo(prev, next);
    },
    [commitItemsWithUndo]
  );

  const handleZoomToFit = useCallback(() => {
    if (imgSize.width <= 0 || imgSize.height <= 0) return;
    const fit = computeFitView(vpSize.width, vpSize.height, imgSize.width, imgSize.height);
    setView(fit);
    persistCurrentDoc(fit, itemsRef.current, prefsRef.current);
  }, [imgSize.height, imgSize.width, persistCurrentDoc, vpSize.height, vpSize.width]);

  const handleZoomToFitWidth = useCallback(() => {
    if (imgSize.width <= 0 || imgSize.height <= 0 || vpSize.width <= 0) return;
    const availW = Math.max(80, vpSize.width - 48);
    const fitWZoom = clampZoom(availW / imgSize.width);
    const scaledH = imgSize.height * fitWZoom;
    const nextView: ImageAnnotationView = {
      zoom: fitWZoom,
      panX: Math.round((vpSize.width - imgSize.width * fitWZoom) / 2),
      panY:
        scaledH <= vpSize.height - 96
          ? Math.round((vpSize.height - scaledH) / 2)
          : 72,
    };
    setView(nextView);
    persistCurrentDoc(nextView, itemsRef.current, prefsRef.current);
  }, [imgSize.height, imgSize.width, persistCurrentDoc, vpSize.height, vpSize.width]);

  // Capture Esc, Space, & tool shortcuts while blocking background canvas shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInputFocused =
        target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA' || target?.isContentEditable;

      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (textEditorRef.current) {
          commitTextEditor();
          return;
        }
        if (confirmClearOpen) {
          setConfirmClearOpen(false);
          return;
        }
        if (exportMenuOpen) {
          setExportMenuOpen(false);
          return;
        }
        if (toolPopover) {
          setToolPopover(null);
          return;
        }
        if (selectedIdsRef.current.length > 0) {
          setSelectedIds([]);
          return;
        }
        handleCloseAndFlush();
        return;
      }

      if (confirmClearOpen || isInputFocused || textEditorRef.current) {
        e.stopPropagation();
        return;
      }

      if (e.code === 'Space' && !e.repeat) {
        e.preventDefault();
        setSpacePressed(true);
        e.stopPropagation();
        return;
      }

      if ((e.key === '0' || e.code === 'Numpad0') && !e.altKey) {
        e.preventDefault();
        handleZoomToFit();
        e.stopPropagation();
        return;
      }

      const mod = e.ctrlKey || e.metaKey;
      if (mod && !e.altKey) {
        const lower = e.key.toLowerCase();
        if (lower === 'z' && !e.shiftKey) {
          e.preventDefault();
          handleUndo();
          e.stopPropagation();
          return;
        }
        if (lower === 'y' || (lower === 'z' && e.shiftKey)) {
          e.preventDefault();
          handleRedo();
          e.stopPropagation();
          return;
        }
        if (lower === 'd' && selectedIdsRef.current.length > 0) {
          e.preventDefault();
          handleDuplicateSelected();
          e.stopPropagation();
          return;
        }
        if (lower === 'a' && prefsRef.current.tool === 'select' && showDrawings) {
          e.preventDefault();
          setSelectedIds(itemsRef.current.map((i) => i.id));
          e.stopPropagation();
          return;
        }
      }

      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedIdsRef.current.length > 0) {
        e.preventDefault();
        handleDeleteSelected();
        e.stopPropagation();
        return;
      }

      if (
        selectedIdsRef.current.length > 0 &&
        (e.key === 'ArrowUp' ||
          e.key === 'ArrowDown' ||
          e.key === 'ArrowLeft' ||
          e.key === 'ArrowRight')
      ) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        handleNudgeSelected(dx, dy);
        e.stopPropagation();
        return;
      }

      if (!e.ctrlKey && !e.metaKey && !e.altKey) {
        const key = e.key.toLowerCase();
        if (key === 'v') {
          e.preventDefault();
          selectTool('hand');
        } else if (key === 's') {
          e.preventDefault();
          selectTool('select');
        } else if (key === 'p') {
          e.preventDefault();
          selectTool('pen');
        } else if (key === 'h') {
          e.preventDefault();
          selectTool('highlighter');
        } else if (key === 'r') {
          e.preventDefault();
          selectTool('shape');
        } else if (key === 't') {
          e.preventDefault();
          selectTool('text');
        } else if (key === 'e') {
          e.preventDefault();
          selectTool('eraser');
        }
      }

      if (
        (e.key === 'Shift') &&
        activeStrokeRef.current &&
        isShapeItem(activeStrokeRef.current) &&
        rawShapeEndRef.current
      ) {
        const draft = activeStrokeRef.current;
        const constrained = applyShapeShiftConstraint(
          draft.kind,
          draft.x1,
          draft.y1,
          rawShapeEndRef.current.x,
          rawShapeEndRef.current.y,
          true
        );
        const updated: AnnoShapeItem = { ...draft, x2: constrained.x2, y2: constrained.y2 };
        activeStrokeRef.current = updated;
        setActiveStroke(updated);
      }
      e.stopPropagation();
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        setSpacePressed(false);
      }
      if (
        e.key === 'Shift' &&
        activeStrokeRef.current &&
        isShapeItem(activeStrokeRef.current) &&
        rawShapeEndRef.current
      ) {
        const draft = activeStrokeRef.current;
        const unconstrained = applyShapeShiftConstraint(
          draft.kind,
          draft.x1,
          draft.y1,
          rawShapeEndRef.current.x,
          rawShapeEndRef.current.y,
          false
        );
        const updated: AnnoShapeItem = { ...draft, x2: unconstrained.x2, y2: unconstrained.y2 };
        activeStrokeRef.current = updated;
        setActiveStroke(updated);
      }
      e.stopPropagation();
    };

    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('keyup', handleKeyUp, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('keyup', handleKeyUp, true);
    };
  }, [
    commitTextEditor,
    confirmClearOpen,
    exportMenuOpen,
    handleCloseAndFlush,
    handleDeleteSelected,
    handleDuplicateSelected,
    handleNudgeSelected,
    handleRedo,
    handleUndo,
    handleZoomToFit,
    selectTool,
    showDrawings,
    toolPopover,
  ]);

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

  const findTopmostTextItemAt = useCallback((imgX: number, imgY: number): AnnoTextItem | null => {
    const ctx = penCanvasRef.current?.getContext('2d') ?? null;
    for (let i = itemsRef.current.length - 1; i >= 0; i--) {
      const item = itemsRef.current[i];
      if (!isTextItem(item)) continue;
      const b = getTextItemBounds(item, ctx);
      const pad = 6 / Math.max(0.05, viewRef.current.zoom);
      if (
        imgX >= b.minX - pad &&
        imgX <= b.maxX + pad &&
        imgY >= b.minY - pad &&
        imgY <= b.maxY + pad
      ) {
        return item;
      }
    }
    return null;
  }, []);

  const handleDoubleClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      e.stopPropagation();
      if (showDrawings && !isLockedRef.current) {
        const rect = viewportRef.current?.getBoundingClientRect();
        const sx = rect ? e.clientX - rect.left : e.clientX;
        const sy = rect ? e.clientY - rect.top : e.clientY;
        const imgPt = screenToImagePoint(
          sx,
          sy,
          viewRef.current.panX,
          viewRef.current.panY,
          viewRef.current.zoom
        );
        const hitText = findTopmostTextItemAt(imgPt.x, imgPt.y);
        if (hitText) {
          setToolPopover(null);
          setTextEditor({
            editingId: hitText.id,
            x: hitText.x,
            y: hitText.y,
            text: hitText.text,
            color: hitText.color,
            fontSize: hitText.fontSize,
            opacity: hitText.opacity,
          });
          return;
        }
      }
      if (imgSize.width <= 0 || imgSize.height <= 0) return;
      const fit = computeFitView(vpSize.width, vpSize.height, imgSize.width, imgSize.height);
      const isNearFit = Math.abs(view.zoom - fit.zoom) < 0.03;
      if (isNearFit && Math.abs(fit.zoom - 1) > 0.03) {
        handleZoomTo100(e.clientX, e.clientY);
      } else {
        handleZoomToFit();
      }
    },
    [
      findTopmostTextItemAt,
      handleZoomTo100,
      handleZoomToFit,
      imgSize.height,
      imgSize.width,
      showDrawings,
      view.zoom,
      vpSize.height,
      vpSize.width,
    ]
  );

  // RequestAnimationFrame crisp high-DPI canvas redraw on pan / zoom / items changes
  useEffect(() => {
    const rafId = window.requestAnimationFrame(() => {
      const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
      const combinedItems = activeStroke ? [...items, activeStroke] : items;
      const visibleItems = showDrawings ? combinedItems : [];
      const penItems = visibleItems.filter((i) => i.kind !== 'highlighter');
      const hiItems = visibleItems.filter((i) => i.kind === 'highlighter');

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
            hiddenIds: textEditor?.editingId ? new Set([textEditor.editingId]) : undefined,
          });
        }
      }
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [activeStroke, items, showDrawings, textEditor?.editingId, view.panX, view.panY, view.zoom, vpSize.height, vpSize.width]);

  const toImageCoords = useCallback((clientX: number, clientY: number) => {
    const rect = viewportRef.current?.getBoundingClientRect();
    const sx = rect ? clientX - rect.left : clientX;
    const sy = rect ? clientY - rect.top : clientY;
    return screenToImagePoint(sx, sy, viewRef.current.panX, viewRef.current.panY, viewRef.current.zoom);
  }, []);

  const eraseAlongSegment = useCallback((ax: number, ay: number, bx: number, by: number) => {
    const radiusImgPx = 10 / Math.max(0.05, viewRef.current.zoom);
    const current = itemsRef.current;
    const next = current.filter(
      (item) => !doesSegmentTouchAnnoItem(ax, ay, bx, by, item, radiusImgPx)
    );
    if (next.length !== current.length) {
      itemsRef.current = next;
      setItems(next);
    }
  }, []);

  const startHandleResize = (
    e: React.PointerEvent<HTMLDivElement>,
    handle: ResizeHandle,
    targetItem: AnnoShapeItem | AnnoTextItem,
    origBounds: AnnoBounds
  ) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    viewportRef.current?.setPointerCapture(e.pointerId);
    const startImgPt = toImageCoords(e.clientX, e.clientY);
    selectionDragRef.current = {
      mode: 'resize',
      pointerId: e.pointerId,
      handle,
      startImgPt,
      startItems: itemsRef.current,
      targetId: targetItem.id,
      origItem: targetItem,
      origBounds,
      resized: false,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    setToolPopover(null);
    setExportMenuOpen(false);
    if (textEditorRef.current) {
      commitTextEditor();
      return;
    }
    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    // Two-finger touch pan & pinch cancels any single-finger action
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
      activeStrokeRef.current = null;
      drawPointerIdRef.current = null;
      erasePointerIdRef.current = null;
      erasePrevPtRef.current = null;
      eraseStartItemsRef.current = null;
      selectionDragRef.current = null;
      marqueeStartRef.current = null;
      setMarqueeBox(null);
      setActiveStroke(null);
      return;
    }

    const shouldPan = e.button === 1 || spacePressed || isLockedRef.current || prefs.tool === 'hand';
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
      return;
    }

    if (e.button !== 0 || activePointersRef.current.size > 1) return;

    const currentTool = prefsRef.current.tool;
    if (currentTool === 'select') {
      const imgPt = toImageCoords(e.clientX, e.clientY);
      const tolerance = 8 / Math.max(0.05, viewRef.current.zoom);
      const visibleItems = showDrawings ? itemsRef.current : [];
      const hitItem = findTopmostItemAtPoint(visibleItems, imgPt.x, imgPt.y, tolerance);

      // Also check if clicking inside currently selected bounding box (e.g. hollow center of selected shape)
      const currentSelected = visibleItems.filter((item) => selectedIdsRef.current.includes(item.id));
      const unionBox = currentSelected.length > 0 ? getCombinedAnnoBounds(currentSelected) : null;
      const isInsideUnionBox = Boolean(
        unionBox &&
          imgPt.x >= unionBox.minX - tolerance &&
          imgPt.x <= unionBox.maxX + tolerance &&
          imgPt.y >= unionBox.minY - tolerance &&
          imgPt.y <= unionBox.maxY + tolerance
      );

      if (hitItem || (isInsideUnionBox && !e.shiftKey && currentSelected.length > 0)) {
        let nextSel = selectedIdsRef.current;
        if (hitItem) {
          if (e.shiftKey) {
            nextSel = nextSel.includes(hitItem.id)
              ? nextSel.filter((sid) => sid !== hitItem.id)
              : [...nextSel, hitItem.id];
          } else if (!nextSel.includes(hitItem.id)) {
            nextSel = [hitItem.id];
          }
          setSelectedIds(nextSel);
        }
        if (nextSel.length > 0) {
          e.currentTarget.setPointerCapture(e.pointerId);
          selectionDragRef.current = {
            mode: 'move',
            pointerId: e.pointerId,
            startImgPt: imgPt,
            startItems: itemsRef.current,
            ids: new Set(nextSel),
            moved: false,
          };
        }
        return;
      }

      // Empty click: rubber-band selection
      const baseSelected = e.shiftKey ? selectedIdsRef.current : [];
      if (!e.shiftKey && selectedIdsRef.current.length > 0) {
        setSelectedIds([]);
      }
      e.currentTarget.setPointerCapture(e.pointerId);
      marqueeStartRef.current = {
        x: imgPt.x,
        y: imgPt.y,
        additive: e.shiftKey,
        baseSelected,
      };
      setMarqueeBox({ minX: imgPt.x, minY: imgPt.y, maxX: imgPt.x, maxY: imgPt.y, width: 0, height: 0 });
      return;
    }
    if (currentTool === 'pen' || currentTool === 'highlighter') {
      e.currentTarget.setPointerCapture(e.pointerId);
      drawPointerIdRef.current = e.pointerId;
      if (!showDrawings) setShowDrawings(true);
      const brush = currentTool === 'highlighter' ? highlighterSettings : penSettings;
      const imgPt = toImageCoords(e.clientX, e.clientY);
      const pressure =
        e.pointerType === 'pen' && e.pressure > 0
          ? Math.max(0.1, Math.min(1, e.pressure))
          : undefined;
      const stroke: AnnoStrokeItem = {
        id: createAnnotationItemId(),
        kind: currentTool,
        color: brush.color,
        width: Math.max(0.5, roundAnnoCoord(brush.width / Math.max(0.05, viewRef.current.zoom))),
        opacity: brush.opacity,
        points: appendFilteredAnnoPoint([], imgPt.x, imgPt.y, pressure, 1),
      };
      activeStrokeRef.current = stroke;
      setActiveStroke(stroke);
      return;
    }

    if (currentTool === 'shape') {
      e.currentTarget.setPointerCapture(e.pointerId);
      drawPointerIdRef.current = e.pointerId;
      if (!showDrawings) setShowDrawings(true);
      const imgPt = toImageCoords(e.clientX, e.clientY);
      const rx = roundAnnoCoord(imgPt.x);
      const ry = roundAnnoCoord(imgPt.y);
      rawShapeEndRef.current = { x: rx, y: ry };
      const shape: AnnoShapeItem = {
        id: createAnnotationItemId(),
        kind: shapeSettings.kind,
        x1: rx,
        y1: ry,
        x2: rx,
        y2: ry,
        color: shapeSettings.color,
        width: Math.max(0.5, roundAnnoCoord(shapeSettings.width / Math.max(0.05, viewRef.current.zoom))),
        opacity: shapeSettings.opacity,
        ...(shapeSettings.kind === 'rect' || shapeSettings.kind === 'ellipse'
          ? { fill: shapeSettings.fill }
          : {}),
      };
      activeStrokeRef.current = shape;
      setActiveStroke(shape);
      return;
    }

    if (currentTool === 'text') {
      if (!showDrawings) setShowDrawings(true);
      const imgPt = toImageCoords(e.clientX, e.clientY);
      const hitText = findTopmostTextItemAt(imgPt.x, imgPt.y);
      if (hitText) {
        if (e.detail >= 2) {
          setTextEditor({
            editingId: hitText.id,
            x: hitText.x,
            y: hitText.y,
            text: hitText.text,
            color: hitText.color,
            fontSize: hitText.fontSize,
            opacity: hitText.opacity,
          });
        }
        return;
      }
      setTextEditor({
        editingId: null,
        x: roundAnnoCoord(imgPt.x),
        y: roundAnnoCoord(imgPt.y),
        text: '',
        color: textSettings.color,
        fontSize: Math.max(8, roundAnnoCoord(textSettings.width / Math.max(0.05, viewRef.current.zoom))),
        opacity: textSettings.opacity,
      });
      return;
    }

    if (currentTool === 'eraser' && showDrawings) {
      e.currentTarget.setPointerCapture(e.pointerId);
      erasePointerIdRef.current = e.pointerId;
      const imgPt = toImageCoords(e.clientX, e.clientY);
      erasePrevPtRef.current = imgPt;
      eraseStartItemsRef.current = itemsRef.current;
      eraseAlongSegment(imgPt.x, imgPt.y, imgPt.x, imgPt.y);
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
      return;
    }

    if (activeStrokeRef.current && drawPointerIdRef.current === e.pointerId) {
      if (isShapeItem(activeStrokeRef.current)) {
        const curPt = toImageCoords(e.clientX, e.clientY);
        rawShapeEndRef.current = curPt;
        const constrained = applyShapeShiftConstraint(
          activeStrokeRef.current.kind,
          activeStrokeRef.current.x1,
          activeStrokeRef.current.y1,
          curPt.x,
          curPt.y,
          e.shiftKey
        );
        if (
          constrained.x2 !== activeStrokeRef.current.x2 ||
          constrained.y2 !== activeStrokeRef.current.y2
        ) {
          const updatedShape: AnnoShapeItem = {
            ...activeStrokeRef.current,
            x2: constrained.x2,
            y2: constrained.y2,
          };
          activeStrokeRef.current = updatedShape;
          setActiveStroke(updatedShape);
        }
        return;
      }

      if (!isStrokeItem(activeStrokeRef.current)) return;
      const strokeDraft = activeStrokeRef.current;

      const nativeEvt = e.nativeEvent as PointerEvent;
      const samples =
        typeof nativeEvt.getCoalescedEvents === 'function'
          ? nativeEvt.getCoalescedEvents()
          : [nativeEvt];
      const eventList = samples.length > 0 ? samples : [nativeEvt];

      let nextPoints = strokeDraft.points;
      for (const sample of eventList) {
        const imgPt = toImageCoords(sample.clientX, sample.clientY);
        const pressure =
          sample.pointerType === 'pen' && sample.pressure > 0
            ? Math.max(0.1, Math.min(1, sample.pressure))
            : undefined;
        nextPoints = appendFilteredAnnoPoint(nextPoints, imgPt.x, imgPt.y, pressure, 1);
      }

      if (nextPoints !== strokeDraft.points) {
        const updatedStroke: AnnoStrokeItem = {
          ...strokeDraft,
          points: nextPoints,
        };
        activeStrokeRef.current = updatedStroke;
        setActiveStroke(updatedStroke);
      }
      return;
    }

    if (selectionDragRef.current && selectionDragRef.current.pointerId === e.pointerId) {
      const drag = selectionDragRef.current;
      const curPt = toImageCoords(e.clientX, e.clientY);
      const dx = curPt.x - drag.startImgPt.x;
      const dy = curPt.y - drag.startImgPt.y;
      if (drag.mode === 'move') {
        const nextItems = drag.startItems.map((item) =>
          drag.ids.has(item.id) ? translateAnnoItem(item, dx, dy) : item
        );
        if (Math.abs(dx) >= 0.2 || Math.abs(dy) >= 0.2) {
          drag.moved = true;
        }
        itemsRef.current = nextItems;
        setItems(nextItems);
      } else {
        const nextItems = drag.startItems.map((item) => {
          if (item.id !== drag.targetId) return item;
          return resizeAnnoItemByHandle(
            drag.origItem,
            drag.origBounds,
            drag.handle,
            dx,
            dy,
            e.shiftKey
          );
        });
        if (Math.abs(dx) >= 0.2 || Math.abs(dy) >= 0.2) {
          drag.resized = true;
        }
        itemsRef.current = nextItems;
        setItems(nextItems);
      }
      return;
    }

    if (marqueeStartRef.current) {
      const curPt = toImageCoords(e.clientX, e.clientY);
      const start = marqueeStartRef.current;
      const minX = Math.min(start.x, curPt.x);
      const maxX = Math.max(start.x, curPt.x);
      const minY = Math.min(start.y, curPt.y);
      const maxY = Math.max(start.y, curPt.y);
      const box: AnnoBounds = {
        minX,
        minY,
        maxX,
        maxY,
        width: maxX - minX,
        height: maxY - minY,
      };
      setMarqueeBox(box);
      const visibleItems = showDrawings ? itemsRef.current : [];
      const hits = visibleItems
        .filter((item) => doesBoundsIntersectRect(getAnnoItemBounds(item), box))
        .map((item) => item.id);
      const nextSel = start.additive
        ? Array.from(new Set([...start.baseSelected, ...hits]))
        : hits;
      setSelectedIds(nextSel);
      return;
    }

    if (erasePointerIdRef.current === e.pointerId && erasePrevPtRef.current) {
      const nativeEvt = e.nativeEvent as PointerEvent;
      const samples =
        typeof nativeEvt.getCoalescedEvents === 'function'
          ? nativeEvt.getCoalescedEvents()
          : [nativeEvt];
      const eventList = samples.length > 0 ? samples : [nativeEvt];

      let prev = erasePrevPtRef.current;
      for (const sample of eventList) {
        const cur = toImageCoords(sample.clientX, sample.clientY);
        eraseAlongSegment(prev.x, prev.y, cur.x, cur.y);
        prev = cur;
      }
      erasePrevPtRef.current = prev;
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
      return;
    }

    if (drawPointerIdRef.current === e.pointerId) {
      const finished = activeStrokeRef.current;
      activeStrokeRef.current = null;
      rawShapeEndRef.current = null;
      drawPointerIdRef.current = null;
      setActiveStroke(null);
      if (e.type !== 'pointercancel' && finished) {
        if (isShapeItem(finished)) {
          const dragLen = Math.hypot(finished.x2 - finished.x1, finished.y2 - finished.y1);
          if (dragLen >= Math.max(2, 2 / Math.max(0.05, viewRef.current.zoom))) {
            const prev = itemsRef.current;
            commitItemsWithUndo(prev, [...prev, finished]);
          }
        } else if (isStrokeItem(finished) && finished.points.length > 0) {
          const prev = itemsRef.current;
          commitItemsWithUndo(prev, [...prev, finished]);
        }
      }
      return;
    }

    if (selectionDragRef.current && selectionDragRef.current.pointerId === e.pointerId) {
      const drag = selectionDragRef.current;
      selectionDragRef.current = null;
      const didChange = drag.mode === 'move' ? drag.moved : drag.resized;
      if (e.type !== 'pointercancel' && didChange) {
        commitItemsWithUndo(drag.startItems, itemsRef.current);
      } else if (e.type === 'pointercancel') {
        itemsRef.current = drag.startItems;
        setItems(drag.startItems);
      }
      return;
    }

    if (marqueeStartRef.current) {
      marqueeStartRef.current = null;
      setMarqueeBox(null);
      return;
    }

    if (erasePointerIdRef.current === e.pointerId) {
      const startItems = eraseStartItemsRef.current;
      erasePointerIdRef.current = null;
      erasePrevPtRef.current = null;
      eraseStartItemsRef.current = null;
      if (startItems && itemsRef.current.length !== startItems.length) {
        commitItemsWithUndo(startItems, itemsRef.current);
      }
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

  const viewerCursor = useMemo(() => {
    if (isPanning) return 'grabbing';
    if (spacePressed || isLocked || prefs.tool === 'hand') return 'grab';
    if (prefs.tool === 'select') return 'default';
    if (prefs.tool === 'eraser') return 'cell';
    if (prefs.tool === 'text') return 'text';
    return 'crosshair';
  }, [isLocked, isPanning, prefs.tool, spacePressed]);

  const minimapGeometry = useMemo(() => {
    if (view.zoom <= 2.001 || imgSize.width <= 0 || imgSize.height <= 0) return null;
    const maxW = 156;
    const maxH = 104;
    const miniScale = Math.min(maxW / imgSize.width, maxH / imgSize.height);
    const width = Math.max(48, Math.round(imgSize.width * miniScale));
    const height = Math.max(36, Math.round(imgSize.height * miniScale));
    const rawLeft = (-view.panX / view.zoom) * miniScale;
    const rawTop = (-view.panY / view.zoom) * miniScale;
    const rawW = (vpSize.width / view.zoom) * miniScale;
    const rawH = (vpSize.height / view.zoom) * miniScale;
    return {
      width,
      height,
      miniScale,
      vpLeft: Math.max(0, Math.min(width - 6, rawLeft)),
      vpTop: Math.max(0, Math.min(height - 6, rawTop)),
      vpWidth: Math.max(8, Math.min(width, rawW)),
      vpHeight: Math.max(8, Math.min(height, rawH)),
    };
  }, [imgSize.height, imgSize.width, view.panX, view.panY, view.zoom, vpSize.height, vpSize.width]);

  const jumpFromMinimapEvent = useCallback(
    (clientX: number, clientY: number, rect: DOMRect, miniScale: number) => {
      const localX = Math.max(0, Math.min(rect.width, clientX - rect.left));
      const localY = Math.max(0, Math.min(rect.height, clientY - rect.top));
      const imgX = localX / miniScale;
      const imgY = localY / miniScale;
      const nextView: ImageAnnotationView = {
        zoom: viewRef.current.zoom,
        panX: vpSize.width / 2 - imgX * viewRef.current.zoom,
        panY: vpSize.height / 2 - imgY * viewRef.current.zoom,
      };
      setView(nextView);
      viewRef.current = nextView;
    },
    [vpSize.height, vpSize.width]
  );

  const popoverBrush = useMemo(() => {
    if (toolPopover === 'select' || (prefs.tool === 'select' && selectedIds.length > 0)) {
      const firstSelected = items.find((i) => selectedIds.includes(i.id));
      if (firstSelected) {
        const rawWidth = isTextItem(firstSelected) ? firstSelected.fontSize : firstSelected.width;
        return {
          color: firstSelected.color,
          width: Math.max(1, Math.round(rawWidth * view.zoom)),
          opacity: firstSelected.opacity,
          fill: isShapeItem(firstSelected) ? Boolean(firstSelected.fill) : false,
        };
      }
    }
    return toolPopover === 'highlighter'
      ? highlighterSettings
      : toolPopover === 'shape'
        ? shapeSettings
        : toolPopover === 'text'
          ? textSettings
          : penSettings;
  }, [
    highlighterSettings,
    items,
    penSettings,
    prefs.tool,
    selectedIds,
    shapeSettings,
    textSettings,
    toolPopover,
    view.zoom,
  ]);

  const selectedOverlayInfo = useMemo(() => {
    if (!showDrawings || selectedIds.length === 0) return null;
    const selectedSet = new Set(selectedIds);
    const selItems = items.filter((item) => selectedSet.has(item.id));
    if (selItems.length === 0) return null;
    const union = getCombinedAnnoBounds(selItems);
    if (!union) return null;
    const single = selItems.length === 1 ? selItems[0] : null;
    const singleResizable =
      single && (isShapeItem(single) || isTextItem(single)) ? single : null;
    const itemBounds = selItems.map((item) => ({
      id: item.id,
      bounds: getAnnoItemBounds(item),
    }));
    const hasFillableShape = selItems.some(
      (item) => item.kind === 'rect' || item.kind === 'ellipse'
    );
    return {
      union,
      singleResizable,
      itemBounds,
      count: selItems.length,
      hasFillableShape,
    };
  }, [items, selectedIds, showDrawings]);

  const textEditorStyle = useMemo(() => {
    if (!textEditor) return null;
    const screenFontSize = Math.max(8, textEditor.fontSize * view.zoom);
    const lines = (textEditor.text || 'Type here').split('\n');
    const maxCols = lines.reduce((m, l) => Math.max(m, l.length), 6);
    return {
      left: view.panX + textEditor.x * view.zoom,
      top: view.panY + textEditor.y * view.zoom,
      fontSize: screenFontSize,
      fontFamily: ANNO_UI_FONT_FAMILY,
      color: textEditor.color,
      opacity: textEditor.opacity,
      rows: Math.max(1, lines.length),
      widthPx: Math.max(110, Math.round(maxCols * screenFontSize * 0.65 + 28)),
    };
  }, [textEditor, view.panX, view.panY, view.zoom]);

  const ActiveShapeToolbarIcon =
    shapeSettings.kind === 'line'
      ? Minus
      : shapeSettings.kind === 'arrow'
        ? ArrowUpRight
        : shapeSettings.kind === 'ellipse'
          ? Circle
          : Square;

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
          {isLocked && (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[11px] font-semibold border bg-amber-500/20 border-amber-400/45 text-amber-200 backdrop-blur-md shadow-sm">
              <Lock className="w-3 h-3" />
              Locked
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
              title="Reset view / Fit image to screen (0)"
            >
              <Maximize2 className="w-3 h-3" />
              Fit
            </button>
            <button
              type="button"
              onClick={handleZoomToFitWidth}
              className="h-7 px-2 rounded-lg hover:bg-white/10 text-[11px] font-semibold flex items-center gap-1 transition"
              title="Fit image width to screen"
            >
              <MoveHorizontal className="w-3 h-3" />
              Width
            </button>
          </div>

          {/* Export Menu */}
          <div className="relative">
            <button
              type="button"
              disabled={isExporting || imgSize.width <= 0}
              onClick={() => setExportMenuOpen((prev) => !prev)}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-45 text-white border border-indigo-400/40 text-xs font-semibold shadow-lg transition"
              title="Export annotated image or copy to clipboard"
              aria-haspopup="menu"
              aria-expanded={exportMenuOpen}
            >
              <Download className="w-3.5 h-3.5" />
              Export
              <ChevronDown className="w-3.5 h-3.5 opacity-80" />
            </button>

            {exportMenuOpen && (
              <div
                role="menu"
                onPointerDown={(e) => e.stopPropagation()}
                className="absolute right-0 mt-2 w-60 rounded-2xl bg-slate-900/95 backdrop-blur-xl border border-white/15 p-1.5 text-slate-100 shadow-2xl space-y-0.5 z-[106]"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => void handleExportPng(true)}
                  className="w-full px-3 py-2 rounded-xl text-left text-xs font-medium hover:bg-white/10 flex items-center gap-2 transition"
                >
                  <Download className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                  <span>PNG with drawings</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => void handleExportPng(false)}
                  className="w-full px-3 py-2 rounded-xl text-left text-xs font-medium hover:bg-white/10 flex items-center gap-2 transition"
                >
                  <Download className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span>Drawings only (transparent PNG)</span>
                </button>
                <div className="my-1 border-t border-white/10" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => void handleCopyToClipboard()}
                  className="w-full px-3 py-2 rounded-xl text-left text-xs font-medium hover:bg-white/10 flex items-center gap-2 transition"
                >
                  <Copy className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                  <span>Copy to clipboard</span>
                </button>
              </div>
            )}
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

      {/* Export Status Toast */}
      {exportToast && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          className={`fixed top-16 right-4 z-[106] flex items-center gap-2.5 px-3.5 py-2.5 rounded-2xl backdrop-blur-xl border text-xs font-medium shadow-2xl ${
            exportToast.error
              ? 'bg-rose-950/92 border-rose-400/45 text-rose-100'
              : 'bg-slate-900/92 border-emerald-400/40 text-slate-100'
          }`}
        >
          {exportToast.error ? (
            <AlertTriangle className="w-4 h-4 text-rose-300 shrink-0" />
          ) : (
            <Check className="w-4 h-4 text-emerald-400 shrink-0" />
          )}
          <span>{exportToast.message}</span>
          {exportToast.savedPath && getElectronBridge()?.showItemInFolder && (
            <button
              type="button"
              onClick={() => {
                if (exportToast.savedPath) {
                  void getElectronBridge()?.showItemInFolder?.(exportToast.savedPath);
                }
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/12 hover:bg-white/20 text-indigo-300 font-semibold transition"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              Show in folder
            </button>
          )}
          <button
            type="button"
            onClick={() => setExportToast(null)}
            className="p-0.5 rounded-lg hover:bg-white/10 text-slate-400 transition"
            aria-label="Dismiss toast"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Image Dimension Mismatch Banner */}
      {resizeBannerVisible && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          className="fixed top-16 left-1/2 -translate-x-1/2 z-[103] max-w-[92vw] flex items-center gap-2.5 px-3.5 py-2 rounded-2xl bg-amber-950/90 backdrop-blur-xl border border-amber-400/45 text-amber-100 text-xs shadow-2xl"
        >
          <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0" />
          <span>The image file changed; drawings were scaled to fit. Check alignment.</span>
          <button
            type="button"
            onClick={() => {
              const prev = itemsRef.current;
              setResizeBannerVisible(false);
              if (prev.length > 0) {
                commitItemsWithUndo(prev, []);
              }
            }}
            className="px-2.5 py-1 rounded-lg bg-amber-500/25 hover:bg-amber-500/40 text-amber-100 font-semibold whitespace-nowrap transition"
          >
            Clear drawings
          </button>
          <button
            type="button"
            onClick={() => setResizeBannerVisible(false)}
            className="p-1 rounded-lg hover:bg-white/10 text-amber-200 transition"
            aria-label="Dismiss resize notice"
            title="Dismiss"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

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
        style={{ cursor: viewerCursor, touchAction: 'none' }}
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
            ref={imgElementRef}
            src={activeSrc}
            alt={fileName || 'Full size preview'}
            draggable={false}
            onLoad={(e) => {
              const nw = e.currentTarget.naturalWidth;
              const nh = e.currentTarget.naturalHeight;
              if (nw <= 0 || nh <= 0) return;

              const electronApi = getElectronBridge();
              const isFinalImage =
                (!fullImgFailed && loadedFull && loadedFull.path === filePath) ||
                !electronApi?.fileReadImage ||
                fullImgFailed;

              if (isFinalImage) {
                imgSizeRef.current = { width: nw, height: nh };
                setImgSize({ width: nw, height: nh });
                fullNaturalSizeRef.current = { width: nw, height: nh };
                checkDimensionMismatchIfReady();
              } else {
                setImgSize((prev) => (prev.width > 0 ? prev : { width: nw, height: nh }));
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

        {/* Selection Bounding Boxes & 8 Resize Handles (screen space overlay) */}
        {selectedOverlayInfo && (
          <div className="absolute inset-0 pointer-events-none">
            {selectedOverlayInfo.itemBounds.length > 1 &&
              selectedOverlayInfo.itemBounds.map(({ id, bounds }) => (
                <div
                  key={id}
                  style={{
                    left: view.panX + bounds.minX * view.zoom,
                    top: view.panY + bounds.minY * view.zoom,
                    width: Math.max(2, bounds.width * view.zoom),
                    height: Math.max(2, bounds.height * view.zoom),
                  }}
                  className="absolute border border-indigo-400/60 border-dashed"
                />
              ))}

            {/* Primary Union / Single Bounding Box */}
            <div
              style={{
                left: view.panX + selectedOverlayInfo.union.minX * view.zoom - 2,
                top: view.panY + selectedOverlayInfo.union.minY * view.zoom - 2,
                width: Math.max(6, selectedOverlayInfo.union.width * view.zoom + 4),
                height: Math.max(6, selectedOverlayInfo.union.height * view.zoom + 4),
              }}
              className="absolute border border-indigo-400 bg-indigo-500/5"
            >
              {selectedOverlayInfo.singleResizable &&
                (
                  [
                    { handle: 'nw', x: 0, y: 0, cursor: 'nwse-resize' },
                    { handle: 'n', x: 0.5, y: 0, cursor: 'ns-resize' },
                    { handle: 'ne', x: 1, y: 0, cursor: 'nesw-resize' },
                    { handle: 'e', x: 1, y: 0.5, cursor: 'ew-resize' },
                    { handle: 'se', x: 1, y: 1, cursor: 'nwse-resize' },
                    { handle: 's', x: 0.5, y: 1, cursor: 'ns-resize' },
                    { handle: 'sw', x: 0, y: 1, cursor: 'nesw-resize' },
                    { handle: 'w', x: 0, y: 0.5, cursor: 'ew-resize' },
                  ] as const
                ).map(({ handle, x, y, cursor }) => (
                  <div
                    key={handle}
                    onPointerDown={(e) =>
                      startHandleResize(
                        e,
                        handle,
                        selectedOverlayInfo.singleResizable!,
                        selectedOverlayInfo.union
                      )
                    }
                    style={{
                      left: `${x * 100}%`,
                      top: `${y * 100}%`,
                      transform: 'translate(-50%, -50%)',
                      cursor,
                    }}
                    className="pointer-events-auto absolute w-3 h-3 rounded-sm bg-white border-2 border-indigo-500 shadow-sm hover:scale-125 transition-transform"
                  />
                ))}
            </div>
          </div>
        )}

        {/* Rubber-band Selection Marquee */}
        {marqueeBox && (
          <div
            style={{
              left: view.panX + marqueeBox.minX * view.zoom,
              top: view.panY + marqueeBox.minY * view.zoom,
              width: Math.max(1, marqueeBox.width * view.zoom),
              height: Math.max(1, marqueeBox.height * view.zoom),
            }}
            className="absolute pointer-events-none border border-indigo-400 bg-indigo-500/15 rounded-xs"
          />
        )}

        {/* Inline Auto-Sizing Text Annotation Editor */}
        {textEditor && textEditorStyle && (
          <textarea
            ref={textInputRef}
            value={textEditor.text}
            rows={textEditorStyle.rows}
            placeholder="Type note…"
            onPointerDown={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            onWheel={(e) => e.stopPropagation()}
            onChange={(e) =>
              setTextEditor((prev) => (prev ? { ...prev, text: e.target.value } : prev))
            }
            onBlur={() => commitTextEditor()}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Escape' || ((e.ctrlKey || e.metaKey) && e.key === 'Enter')) {
                e.preventDefault();
                commitTextEditor();
              }
            }}
            style={{
              left: textEditorStyle.left,
              top: textEditorStyle.top,
              width: textEditorStyle.widthPx,
              fontSize: `${textEditorStyle.fontSize}px`,
              fontFamily: textEditorStyle.fontFamily,
              fontWeight: 600,
              lineHeight: 1.28,
              color: textEditorStyle.color,
              opacity: textEditorStyle.opacity,
            }}
            className="absolute z-[104] px-1.5 py-0.5 rounded-lg bg-slate-950/45 backdrop-blur-xs border border-indigo-400/80 outline-none resize-none overflow-hidden shadow-lg caret-white"
          />
        )}
      </div>

      {/* Bottom Floating Annotation Toolbar */}
      <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-[103] flex flex-col items-center gap-2.5 pointer-events-none">
        {!toolPopover && selectedOverlayInfo && (
          <div
            onPointerDown={(e) => e.stopPropagation()}
            className="pointer-events-auto flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-slate-900/90 backdrop-blur-xl border border-white/15 text-slate-100 text-[11px] font-semibold shadow-xl"
          >
            <span className="text-slate-300 pr-1">
              {selectedOverlayInfo.count} selected
            </span>
            <button
              type="button"
              onClick={() => setToolPopover('select')}
              className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-white/10 hover:bg-white/15 transition"
              title="Change selected color & stroke width"
            >
              <span
                className="w-3 h-3 rounded-full border border-white/40"
                style={{ backgroundColor: popoverBrush.color }}
              />
              Style
            </button>
            <button
              type="button"
              onClick={handleDuplicateSelected}
              className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/15 transition"
              title="Duplicate selection (Ctrl+D)"
            >
              Duplicate
            </button>
            <button
              type="button"
              onClick={handleDeleteSelected}
              className="px-2 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/35 text-rose-200 transition"
              title="Delete selection (Delete)"
            >
              Delete
            </button>
          </div>
        )}

        {toolPopover && (
          <div
            onPointerDown={(e) => e.stopPropagation()}
            className="pointer-events-auto w-64 p-3 rounded-2xl bg-slate-900/92 backdrop-blur-xl border border-white/15 text-slate-100 shadow-2xl space-y-3"
          >
            <div className="flex items-center justify-between text-[11px] font-semibold text-slate-300">
              <span>
                {toolPopover === 'select'
                  ? `Selection (${selectedIds.length})`
                  : toolPopover === 'highlighter'
                    ? 'Highlighter settings'
                    : toolPopover === 'shape'
                      ? 'Shapes settings'
                      : toolPopover === 'text'
                        ? 'Text settings'
                        : 'Pen settings'}
              </span>
              <span className="tabular-nums text-slate-400">
                {popoverBrush.width}px · {Math.round(popoverBrush.opacity * 100)}%
              </span>
            </div>

            {toolPopover === 'select' && selectedOverlayInfo?.hasFillableShape && (
              <label className="flex items-center justify-between text-[11px] text-slate-300 cursor-pointer pb-1 border-b border-white/10">
                <span>Fill interior (30% opacity)</span>
                <input
                  type="checkbox"
                  checked={
                    'fill' in popoverBrush ? Boolean(popoverBrush.fill) : shapeSettings.fill
                  }
                  onChange={(e) => updateActiveBrushSetting({ fill: e.target.checked })}
                  className="accent-indigo-400 rounded cursor-pointer"
                />
              </label>
            )}

            {toolPopover === 'shape' && (
              <div className="space-y-2 pb-1 border-b border-white/10">
                <div className="grid grid-cols-4 gap-1">
                  {(
                    [
                      { kind: 'line', label: 'Line', Icon: Minus },
                      { kind: 'arrow', label: 'Arrow', Icon: ArrowUpRight },
                      { kind: 'rect', label: 'Rectangle', Icon: Square },
                      { kind: 'ellipse', label: 'Ellipse', Icon: Circle },
                    ] as const
                  ).map(({ kind, label, Icon }) => {
                    const active = shapeSettings.kind === kind;
                    return (
                      <button
                        key={kind}
                        type="button"
                        onClick={() => updateActiveBrushSetting({ kind })}
                        className={`h-8 rounded-xl flex items-center justify-center border transition ${
                          active
                            ? 'bg-indigo-500 border-indigo-400 text-white'
                            : 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10'
                        }`}
                        title={label}
                        aria-label={label}
                      >
                        <Icon className="w-4 h-4" />
                      </button>
                    );
                  })}
                </div>
                {(shapeSettings.kind === 'rect' || shapeSettings.kind === 'ellipse') && (
                  <label className="flex items-center justify-between text-[11px] text-slate-300 cursor-pointer">
                    <span>Fill interior (30% opacity)</span>
                    <input
                      type="checkbox"
                      checked={shapeSettings.fill}
                      onChange={(e) => updateActiveBrushSetting({ fill: e.target.checked })}
                      className="accent-indigo-400 rounded cursor-pointer"
                    />
                  </label>
                )}
                <p className="text-[10px] text-slate-400">
                  Hold Shift while dragging for square / circle / 45°.
                </p>
              </div>
            )}

            {/* Preset Colors + Custom Picker */}
            <div className="flex flex-wrap items-center gap-1.5">
              {DEFAULT_ANNOTATION_COLORS.map((hex) => {
                const active = popoverBrush.color.toLowerCase() === hex.toLowerCase();
                return (
                  <button
                    key={hex}
                    type="button"
                    onClick={() => updateActiveBrushSetting({ color: hex })}
                    style={{ backgroundColor: hex }}
                    className={`w-6 h-6 rounded-full border transition ${
                      active ? 'border-white scale-110 ring-2 ring-white/40' : 'border-white/25 hover:scale-105'
                    }`}
                    aria-label={`Color ${hex}`}
                  />
                );
              })}
              <label
                className="w-6 h-6 rounded-full border border-dashed border-white/40 flex items-center justify-center cursor-pointer hover:border-white text-[10px] font-bold overflow-hidden"
                title="Custom color"
              >
                <span style={{ color: popoverBrush.color }}>+</span>
                <input
                  type="color"
                  value={popoverBrush.color}
                  onChange={(e) => updateActiveBrushSetting({ color: e.target.value })}
                  className="sr-only"
                />
              </label>
            </div>

            {/* Recent Colors */}
            {prefs.recentColors.length > 0 && (
              <div className="flex items-center gap-1.5 pt-0.5">
                <span className="text-[10px] text-slate-400 mr-1">Recent</span>
                {prefs.recentColors.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onClick={() => updateActiveBrushSetting({ color: hex })}
                    style={{ backgroundColor: hex }}
                    className={`w-4 h-4 rounded-full border transition ${
                      popoverBrush.color.toLowerCase() === hex.toLowerCase()
                        ? 'border-white scale-110'
                        : 'border-white/25 hover:scale-105'
                    }`}
                    title={hex}
                    aria-label={`Recent color ${hex}`}
                  />
                ))}
              </div>
            )}

            {/* Width / Font Size Slider (screen px converted on commit) */}
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[10px] text-slate-300">
                <span>{toolPopover === 'text' ? 'Font size' : 'Stroke width'}</span>
                <span className="tabular-nums">{popoverBrush.width} px</span>
              </div>
              <input
                type="range"
                min={toolPopover === 'highlighter' ? 6 : toolPopover === 'text' ? 10 : 1}
                max={toolPopover === 'highlighter' ? 60 : toolPopover === 'text' ? 72 : 32}
                step={1}
                value={popoverBrush.width}
                onPointerDown={() => {
                  if (selectedIdsRef.current.length > 0 && (toolPopover === 'select' || prefs.tool === 'select')) {
                    sliderUndoStartRef.current = itemsRef.current;
                  }
                }}
                onChange={(e) => {
                  const isSelectEdit =
                    selectedIdsRef.current.length > 0 &&
                    (toolPopover === 'select' || prefs.tool === 'select');
                  updateActiveBrushSetting(
                    { width: Number(e.target.value) },
                    isSelectEdit && sliderUndoStartRef.current ? { deferUndo: true } : undefined
                  );
                }}
                onPointerUp={finalizeSelectionSliderDrag}
                onPointerCancel={finalizeSelectionSliderDrag}
                onBlur={finalizeSelectionSliderDrag}
                className="w-full accent-indigo-400 cursor-pointer"
              />
            </div>

            {/* Opacity Slider */}
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[10px] text-slate-300">
                <span>Opacity</span>
                <span className="tabular-nums">{Math.round(popoverBrush.opacity * 100)}%</span>
              </div>
              <input
                type="range"
                min={0.15}
                max={1}
                step={0.05}
                value={popoverBrush.opacity}
                onPointerDown={() => {
                  if (selectedIdsRef.current.length > 0 && (toolPopover === 'select' || prefs.tool === 'select')) {
                    sliderUndoStartRef.current = itemsRef.current;
                  }
                }}
                onChange={(e) => {
                  const isSelectEdit =
                    selectedIdsRef.current.length > 0 &&
                    (toolPopover === 'select' || prefs.tool === 'select');
                  updateActiveBrushSetting(
                    { opacity: Number(e.target.value) },
                    isSelectEdit && sliderUndoStartRef.current ? { deferUndo: true } : undefined
                  );
                }}
                onPointerUp={finalizeSelectionSliderDrag}
                onPointerCancel={finalizeSelectionSliderDrag}
                onBlur={finalizeSelectionSliderDrag}
                className="w-full accent-indigo-400 cursor-pointer"
              />
            </div>
          </div>
        )}

        <div
          onPointerDown={(e) => e.stopPropagation()}
          className="pointer-events-auto flex items-center gap-1 px-2 py-1.5 rounded-2xl bg-slate-900/85 backdrop-blur-xl border border-white/15 text-slate-100 shadow-2xl"
        >
          <button
            type="button"
            onClick={() => selectTool('hand')}
            className={`w-9 h-9 rounded-xl flex items-center justify-center transition ${
              prefs.tool === 'hand'
                ? 'bg-indigo-500 text-white shadow-sm'
                : 'text-slate-300 hover:bg-white/10 hover:text-white'
            }`}
            title="Hand / Pan (V) — Hold Space anywhere to pan"
            aria-label="Hand tool (V)"
          >
            <Hand className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => selectTool('select')}
            className={`relative w-9 h-9 rounded-xl flex items-center justify-center transition ${
              prefs.tool === 'select'
                ? 'bg-indigo-500 text-white shadow-sm'
                : 'text-slate-300 hover:bg-white/10 hover:text-white'
            }`}
            title="Select / Move / Resize (S) — Drag to select, click again when selected for style"
            aria-label="Select tool (S)"
          >
            <MousePointer className="w-4 h-4" />
            {selectedIds.length > 0 && (
              <span className="absolute -top-1 -right-1 min-w-[15px] h-[15px] px-1 rounded-full bg-indigo-400 text-slate-950 text-[9px] font-bold flex items-center justify-center">
                {selectedIds.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => selectTool('pen')}
            className={`relative w-9 h-9 rounded-xl flex items-center justify-center transition ${
              prefs.tool === 'pen'
                ? 'bg-indigo-500 text-white shadow-sm'
                : 'text-slate-300 hover:bg-white/10 hover:text-white'
            }`}
            title="Pen (P) — Click again for color & size"
            aria-label="Pen tool (P)"
          >
            <Pen className="w-4 h-4" />
            <span
              className="absolute bottom-1 right-1 w-2 h-2 rounded-full border border-slate-900"
              style={{ backgroundColor: penSettings.color }}
            />
          </button>

          <button
            type="button"
            onClick={() => selectTool('highlighter')}
            className={`relative w-9 h-9 rounded-xl flex items-center justify-center transition ${
              prefs.tool === 'highlighter'
                ? 'bg-indigo-500 text-white shadow-sm'
                : 'text-slate-300 hover:bg-white/10 hover:text-white'
            }`}
            title="Highlighter (H) — Click again for color & size"
            aria-label="Highlighter tool (H)"
          >
            <Highlighter className="w-4 h-4" />
            <span
              className="absolute bottom-1 right-1 w-2 h-2 rounded-full border border-slate-900"
              style={{ backgroundColor: highlighterSettings.color }}
            />
          </button>

          <button
            type="button"
            onClick={() => selectTool('shape')}
            className={`relative w-9 h-9 rounded-xl flex items-center justify-center transition ${
              prefs.tool === 'shape'
                ? 'bg-indigo-500 text-white shadow-sm'
                : 'text-slate-300 hover:bg-white/10 hover:text-white'
            }`}
            title="Shapes (R) — Click again for Line / Arrow / Rect / Ellipse"
            aria-label="Shapes tool (R)"
          >
            <ActiveShapeToolbarIcon className="w-4 h-4" />
            <span
              className="absolute bottom-1 right-1 w-2 h-2 rounded-full border border-slate-900"
              style={{ backgroundColor: shapeSettings.color }}
            />
          </button>

          <button
            type="button"
            onClick={() => selectTool('text')}
            className={`relative w-9 h-9 rounded-xl flex items-center justify-center transition ${
              prefs.tool === 'text'
                ? 'bg-indigo-500 text-white shadow-sm'
                : 'text-slate-300 hover:bg-white/10 hover:text-white'
            }`}
            title="Text (T) — Click to place text, double-click text to edit"
            aria-label="Text tool (T)"
          >
            <Type className="w-4 h-4" />
            <span
              className="absolute bottom-1 right-1 w-2 h-2 rounded-full border border-slate-900"
              style={{ backgroundColor: textSettings.color }}
            />
          </button>

          <button
            type="button"
            onClick={() => selectTool('eraser')}
            className={`w-9 h-9 rounded-xl flex items-center justify-center transition ${
              prefs.tool === 'eraser'
                ? 'bg-indigo-500 text-white shadow-sm'
                : 'text-slate-300 hover:bg-white/10 hover:text-white'
            }`}
            title="Stroke Eraser (E)"
            aria-label="Eraser tool (E)"
          >
            <Eraser className="w-4 h-4" />
          </button>

          <div className="w-px h-5 bg-white/15 mx-1" />

          <button
            type="button"
            disabled={isLocked || !canUndo}
            onClick={handleUndo}
            className="w-9 h-9 rounded-xl flex items-center justify-center text-slate-300 hover:bg-white/10 disabled:opacity-35 disabled:pointer-events-none transition"
            title="Undo (Ctrl+Z)"
            aria-label="Undo"
          >
            <Undo2 className="w-4 h-4" />
          </button>

          <button
            type="button"
            disabled={isLocked || !canRedo}
            onClick={handleRedo}
            className="w-9 h-9 rounded-xl flex items-center justify-center text-slate-300 hover:bg-white/10 disabled:opacity-35 disabled:pointer-events-none transition"
            title="Redo (Ctrl+Y)"
            aria-label="Redo"
          >
            <Redo2 className="w-4 h-4" />
          </button>

          <div className="w-px h-5 bg-white/15 mx-1" />

          <button
            type="button"
            onClick={toggleLockDrawings}
            className={`w-9 h-9 rounded-xl flex items-center justify-center transition ${
              isLocked
                ? 'bg-amber-500/25 text-amber-300 border border-amber-400/50'
                : 'text-slate-300 hover:bg-white/10 hover:text-white'
            }`}
            title={isLocked ? 'Unlock drawings to edit' : 'Lock drawings (view only)'}
            aria-label={isLocked ? 'Unlock drawings' : 'Lock drawings'}
          >
            {isLocked ? <Lock className="w-4 h-4" /> : <Unlock className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={() => setShowDrawings((prev) => !prev)}
            className={`w-9 h-9 rounded-xl flex items-center justify-center transition ${
              showDrawings
                ? 'text-slate-300 hover:bg-white/10 hover:text-white'
                : 'bg-amber-500/20 text-amber-300 border border-amber-400/40'
            }`}
            title={showDrawings ? 'Hide drawings' : 'Show drawings'}
            aria-label={showDrawings ? 'Hide drawings' : 'Show drawings'}
          >
            {showDrawings ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
          </button>

          <button
            type="button"
            disabled={isLocked || items.length === 0}
            onClick={() => setConfirmClearOpen(true)}
            className="w-9 h-9 rounded-xl flex items-center justify-center text-rose-300 hover:bg-rose-500/20 hover:text-rose-200 disabled:opacity-35 disabled:pointer-events-none transition"
            title="Clear all drawings"
            aria-label="Clear all drawings"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Minimap (shown when zoomed above 200%) */}
      {minimapGeometry && (
        <div
          onPointerDown={(e) => {
            e.stopPropagation();
            if (e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            minimapDraggingRef.current = true;
            jumpFromMinimapEvent(
              e.clientX,
              e.clientY,
              e.currentTarget.getBoundingClientRect(),
              minimapGeometry.miniScale
            );
          }}
          onPointerMove={(e) => {
            e.stopPropagation();
            if (!minimapDraggingRef.current) return;
            jumpFromMinimapEvent(
              e.clientX,
              e.clientY,
              e.currentTarget.getBoundingClientRect(),
              minimapGeometry.miniScale
            );
          }}
          onPointerUp={(e) => {
            e.stopPropagation();
            if (minimapDraggingRef.current) {
              minimapDraggingRef.current = false;
              persistCurrentDoc(viewRef.current, itemsRef.current, prefsRef.current);
            }
          }}
          onPointerCancel={(e) => {
            e.stopPropagation();
            minimapDraggingRef.current = false;
          }}
          style={{ width: minimapGeometry.width, height: minimapGeometry.height }}
          className="fixed bottom-5 right-4 z-[103] rounded-xl overflow-hidden bg-slate-950/85 border border-white/25 shadow-2xl cursor-pointer backdrop-blur-md"
          title="Click or drag to pan viewport"
        >
          <img
            src={activeSrc}
            alt="Minimap"
            draggable={false}
            className="w-full h-full object-fill opacity-80 select-none pointer-events-none"
          />
          <div
            style={{
              left: minimapGeometry.vpLeft,
              top: minimapGeometry.vpTop,
              width: minimapGeometry.vpWidth,
              height: minimapGeometry.vpHeight,
            }}
            className="absolute border-2 border-indigo-400 bg-indigo-500/20 pointer-events-none rounded-[2px]"
          />
        </div>
      )}

      {/* Clear All Confirmation Modal */}
      {confirmClearOpen && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          className="fixed inset-0 z-[105] bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="w-full max-w-sm rounded-2xl bg-slate-900 border border-white/15 p-5 text-slate-100 shadow-2xl space-y-4">
            <div className="space-y-1">
              <h3 className="text-sm font-semibold">Clear all drawings?</h3>
              <p className="text-xs text-slate-400">
                This removes all {items.length} annotation{items.length === 1 ? '' : 's'} on this image.
              </p>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmClearOpen(false)}
                className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-semibold transition"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmClearAll}
                className="px-3 py-1.5 rounded-xl bg-rose-500 hover:bg-rose-600 text-white text-xs font-semibold transition"
              >
                Clear all
              </button>
            </div>
          </div>
        </div>
      )}
    </div>,
    document.body
  );
};
