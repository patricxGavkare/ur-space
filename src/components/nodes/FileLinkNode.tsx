import React, { useEffect, useRef, useState } from 'react';
import { Handle, Position, NodeResizer, useViewportStore, type NodeProps } from '@xyflow/react';
import { useNodeCtrlWheelZoom, useZoomToCard } from '../../utils/canvasWheelZoom';
import {
  FileText,
  FileCode,
  File,
  Image,
  ExternalLink,
  FolderOpen,
  Trash2,
  Edit3,
  Check,
  AlertCircle,
  Link2,
  Pencil,
  RefreshCw,
} from 'lucide-react';
import type { FileLinkData, NodeCallbacks, ResolvedFileMatch } from '../../types/canvas';
import type { ImageAnnotationDoc } from '../../types/annotations';
import {
  ANNOTATIONS_UPDATED_EVENT,
  getCachedAnnotationCount,
  getCachedAnnotationDoc,
  loadAnnotationsStoreAsync,
} from '../../services/annotationStorage';
import {
  emitAutoRelinkToast,
  enqueueFileResolve,
  RECHECK_MISSING_FILES_EVENT,
} from '../../services/fileRelinkQueue';
import { getElectronBridge } from '../../services/storage';
import { renderAnnoItemsToContext } from '../../utils/annotationRenderer';
import { computeImageCardSize } from '../../utils/canvasLayout';
import { extractParentDir, getPathBasename } from '../../utils/filePath';
import { ImageLightbox } from '../ImageLightbox';
import { CardPositionLockButton, LOCKED_CARD_RING_CLASS } from './CardPositionLockButton';

type FileLinkNodeData = FileLinkData & NodeCallbacks;

export const FileLinkNode: React.FC<NodeProps> = ({ id, data, selected }) => {
  const handleCtrlWheelZoom = useNodeCtrlWheelZoom();
  const handleZoomToCard = useZoomToCard(id);
  const nodeData = data as unknown as FileLinkNodeData;
  const [isEditing, setIsEditing] = useState(!nodeData.filePath);
  const [copied, setCopied] = useState(false);
  const [isMissing, setIsMissing] = useState(false);
  const [candidateMatches, setCandidateMatches] = useState<ResolvedFileMatch[]>([]);
  const [isCheckingAgain, setIsCheckingAgain] = useState(false);
  const [recheckTick, setRecheckTick] = useState(0);
  const [thumbnailUrl, setThumbnailUrl] = useState<string | null>(null);
  const [failedThumbUrl, setFailedThumbUrl] = useState<string | null>(null);
  const [resolvedThumbKey, setResolvedThumbKey] = useState<string>('');
  const [isLightboxOpen, setIsLightboxOpen] = useState(false);

  const fileName = nodeData.fileName ?? '';
  const filePath = nodeData.filePath ?? '';
  const fileType: FileLinkData['fileType'] = nodeData.fileType ?? 'generic';
  const note = nodeData.note ?? '';
  const positionLocked = Boolean(nodeData.positionLocked);
  const isImageCard = fileType === 'image';
  const canOpenPreview = !isMissing && Boolean(thumbnailUrl) && failedThumbUrl !== thumbnailUrl;
  const currentThumbKey = `${filePath}|${fileType}`;
  const isThumbLoading = Boolean(isImageCard && filePath && resolvedThumbKey !== currentThumbKey);
  const isLowZoom = useViewportStore((s) => s.transform[2] < 0.5);
  const isUltraLowZoom = useViewportStore((s) => s.transform[2] < 0.15);
  const [annotationCount, setAnnotationCount] = useState<number>(() =>
    isImageCard ? getCachedAnnotationCount(id) : 0
  );
  const [annotationDoc, setAnnotationDoc] = useState<ImageAnnotationDoc | null>(() =>
    isImageCard ? getCachedAnnotationDoc(id) : null
  );
  const [thumbNaturalSize, setThumbNaturalSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });
  const [previewBoxSize, setPreviewBoxSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });
  const [previewRenderFailed, setPreviewRenderFailed] = useState(false);

  const previewContainerRef = useRef<HTMLDivElement | null>(null);
  const previewHiCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const previewPenCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const onImageMetricsRef = useRef(nodeData.onImageMetrics);
  const applyRelinkedPathRef = useRef<
    ((newPath: string, options: { isAuto: boolean; sourcePath: string }) => Promise<void>) | null
  >(null);
  const runResolveMovedRef = useRef<((targetPath: string) => Promise<void>) | null>(null);
  const checkAndResolveRef = useRef<((forceRetry: boolean) => Promise<void>) | null>(null);
  const onUpdateRef = useRef(nodeData.onUpdate);
  const onActivityRef = useRef(nodeData.onActivity);
  const identityStateRef = useRef({
    fileName: nodeData.fileName,
    fileId: nodeData.fileId,
    size: nodeData.size,
    mtimeMs: nodeData.mtimeMs,
    lastDir: nodeData.lastDir,
  });
  const autoResolveTimerRef = useRef<number | null>(null);
  const attemptedAutoPathRef = useRef<string | null>(null);
  const suppressedAutoPathRef = useRef<string | null>(null);

  useEffect(() => {
    onImageMetricsRef.current = nodeData.onImageMetrics;
    onUpdateRef.current = nodeData.onUpdate;
    onActivityRef.current = nodeData.onActivity;
    identityStateRef.current = {
      fileName: nodeData.fileName,
      fileId: nodeData.fileId,
      size: nodeData.size,
      mtimeMs: nodeData.mtimeMs,
      lastDir: nodeData.lastDir,
    };
  }, [
    nodeData.onImageMetrics,
    nodeData.onUpdate,
    nodeData.onActivity,
    nodeData.fileName,
    nodeData.fileId,
    nodeData.size,
    nodeData.mtimeMs,
    nodeData.lastDir,
  ]);

  useEffect(() => {
    if (!isImageCard) return;
    let cancelled = false;
    const syncAnnotations = () => {
      if (!cancelled) {
        setAnnotationCount(getCachedAnnotationCount(id));
        setAnnotationDoc(getCachedAnnotationDoc(id));
        setPreviewRenderFailed(false);
      }
    };
    void loadAnnotationsStoreAsync().then(syncAnnotations);
    window.addEventListener(ANNOTATIONS_UPDATED_EVENT, syncAnnotations);
    return () => {
      cancelled = true;
      window.removeEventListener(ANNOTATIONS_UPDATED_EVENT, syncAnnotations);
    };
  }, [id, isImageCard]);

  // Track preview box dimensions for read-only scaled annotation overlay
  useEffect(() => {
    const el = previewContainerRef.current;
    if (!el || !isImageCard || isUltraLowZoom) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      const w = Math.round(rect.width);
      const h = Math.round(rect.height);
      setPreviewBoxSize((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [isImageCard, isEditing, thumbnailUrl, isMissing, isUltraLowZoom]);

  // Render read-only scaled annotations over the card thumbnail
  useEffect(() => {
    if (
      !isImageCard ||
      isUltraLowZoom ||
      previewRenderFailed ||
      !annotationDoc ||
      annotationDoc.items.length === 0 ||
      previewBoxSize.width <= 0 ||
      previewBoxSize.height <= 0
    ) {
      return;
    }

    const srcW =
      annotationDoc.imageWidth > 0 ? annotationDoc.imageWidth : thumbNaturalSize.width;
    const srcH =
      annotationDoc.imageHeight > 0 ? annotationDoc.imageHeight : thumbNaturalSize.height;
    if (srcW <= 0 || srcH <= 0) return;

    try {
      const boxW = previewBoxSize.width;
      const boxH = previewBoxSize.height;
      const scale = Math.min(boxW / srcW, boxH / srcH);
      const renW = srcW * scale;
      const renH = srcH * scale;
      const offsetX = (boxW - renW) / 2;
      const offsetY = (boxH - renH) / 2;
      const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;

      const hiItems = annotationDoc.items.filter((i) => i.kind === 'highlighter');
      const topItems = annotationDoc.items.filter((i) => i.kind !== 'highlighter');

      const hiCanvas = previewHiCanvasRef.current;
      if (hiCanvas) {
        const tw = Math.max(1, Math.round(boxW * dpr));
        const th = Math.max(1, Math.round(boxH * dpr));
        if (hiCanvas.width !== tw || hiCanvas.height !== th) {
          hiCanvas.width = tw;
          hiCanvas.height = th;
        }
        const ctx = hiCanvas.getContext('2d');
        if (ctx) {
          renderAnnoItemsToContext({
            ctx,
            items: hiItems,
            viewportWidth: boxW,
            viewportHeight: boxH,
            dpr,
            panX: offsetX,
            panY: offsetY,
            zoom: scale,
          });
        }
      }

      const penCanvas = previewPenCanvasRef.current;
      if (penCanvas) {
        const tw = Math.max(1, Math.round(boxW * dpr));
        const th = Math.max(1, Math.round(boxH * dpr));
        if (penCanvas.width !== tw || penCanvas.height !== th) {
          penCanvas.width = tw;
          penCanvas.height = th;
        }
        const ctx = penCanvas.getContext('2d');
        if (ctx) {
          renderAnnoItemsToContext({
            ctx,
            items: topItems,
            viewportWidth: boxW,
            viewportHeight: boxH,
            dpr,
            panX: offsetX,
            panY: offsetY,
            zoom: scale,
          });
        }
      }
    } catch {
      const timer = window.setTimeout(() => setPreviewRenderFailed(true), 0);
      return () => window.clearTimeout(timer);
    }
  }, [
    annotationDoc,
    isImageCard,
    isUltraLowZoom,
    previewBoxSize.height,
    previewBoxSize.width,
    previewRenderFailed,
    thumbNaturalSize.height,
    thumbNaturalSize.width,
  ]);
  const displayTitle =
    fileName ||
    (filePath ? filePath.split(/[/\\]/).pop() || filePath : 'Untitled File');

  const electronApi = getElectronBridge();

  useEffect(() => {
    let cancelled = false;

    const inspectFile = async () => {
      if (!filePath || !electronApi?.fileExists) {
        await Promise.resolve();
        if (!cancelled) {
          setIsMissing(false);
          setThumbnailUrl(null);
          setResolvedThumbKey(`${filePath}|${fileType}`);
        }
        return;
      }

      const exists = await electronApi.fileExists(filePath);
      if (cancelled) return;

      setIsMissing(!exists);
      if (exists) {
        setCandidateMatches([]);
        attemptedAutoPathRef.current = null;
        if (suppressedAutoPathRef.current && suppressedAutoPathRef.current !== filePath) {
          suppressedAutoPathRef.current = null;
        }
      }

      if (exists && electronApi.fileIdentity) {
        const identity = await electronApi.fileIdentity(filePath);
        if (!cancelled && identity) {
          const parentDir = extractParentDir(filePath);
          const prev = identityStateRef.current;
          const needsStamp =
            prev.fileId !== identity.fileId ||
            prev.size !== identity.size ||
            prev.mtimeMs === undefined ||
            Math.abs(prev.mtimeMs - identity.mtimeMs) > 1 ||
            (parentDir !== undefined && prev.lastDir !== parentDir);
          if (needsStamp) {
            onUpdateRef.current?.(
              id,
              {
                fileId: identity.fileId,
                size: identity.size,
                mtimeMs: identity.mtimeMs,
                ...(parentDir !== undefined ? { lastDir: parentDir } : {}),
              },
              false
            );
          }
        }
      }

      const supportsThumbnail =
        fileType === 'image' || fileType === 'pdf' || fileType === 'word';

      if (exists && supportsThumbnail && electronApi.fileThumbnail) {
        const requestedSize = fileType === 'image' ? 1024 : 256;
        const thumbRes = await electronApi.fileThumbnail(filePath, requestedSize);
        if (!cancelled) {
          const resolvedUrl =
            typeof thumbRes === 'string'
              ? thumbRes
              : thumbRes && typeof thumbRes.dataUrl === 'string'
                ? thumbRes.dataUrl
                : null;
          const origW = typeof thumbRes === 'object' && thumbRes ? thumbRes.width : 0;
          const origH = typeof thumbRes === 'object' && thumbRes ? thumbRes.height : 0;
          setFailedThumbUrl(null);
          setPreviewRenderFailed(false);
          setThumbnailUrl(resolvedUrl);
          setResolvedThumbKey(`${filePath}|${fileType}`);
          if (fileType === 'image' && origW > 0 && origH > 0) {
            const aspect = Math.round((origW / origH) * 10000) / 10000;
            const targetSize = computeImageCardSize(aspect);
            onImageMetricsRef.current?.(id, aspect, targetSize.width, targetSize.height);
          }
        }
      } else {
        setFailedThumbUrl(null);
        setThumbnailUrl(null);
        setResolvedThumbKey(`${filePath}|${fileType}`);
      }
    };

    void inspectFile();

    return () => {
      cancelled = true;
    };
  }, [filePath, fileType, electronApi, id, recheckTick]);

  const getFileIcon = (sizeClass = 'w-4 h-4') => {
    switch (fileType) {
      case 'pdf':
        return <FileText className={`${sizeClass} text-rose-500 shrink-0`} />;
      case 'word':
        return <FileText className={`${sizeClass} text-blue-500 shrink-0`} />;
      case 'code':
        return <FileCode className={`${sizeClass} text-emerald-500 shrink-0`} />;
      case 'image':
        return <Image className={`${sizeClass} text-amber-500 shrink-0`} />;
      default:
        return <File className={`${sizeClass} text-slate-500 dark:text-slate-300 shrink-0`} />;
    }
  };

  const applyRelinkedPath = async (
    newPath: string,
    options: { isAuto: boolean; sourcePath: string }
  ) => {
    const oldSnapshot = {
      filePath: options.sourcePath,
      fileName: identityStateRef.current.fileName ?? fileName,
      fileId: identityStateRef.current.fileId,
      size: identityStateRef.current.size,
      mtimeMs: identityStateRef.current.mtimeMs,
      lastDir: identityStateRef.current.lastDir,
    };
    const oldBase = getPathBasename(options.sourcePath);
    const newBase = getPathBasename(newPath);
    const newLastDir = extractParentDir(newPath);
    const shouldUpdateFileName = !oldSnapshot.fileName || oldSnapshot.fileName === oldBase;
    const identity = await electronApi?.fileIdentity?.(newPath);

    onUpdateRef.current?.(
      id,
      {
        filePath: newPath,
        ...(newLastDir !== undefined ? { lastDir: newLastDir } : {}),
        ...(identity
          ? { fileId: identity.fileId, size: identity.size, mtimeMs: identity.mtimeMs }
          : {}),
        ...(shouldUpdateFileName ? { fileName: newBase } : {}),
      },
      !options.isAuto
    );
    setCandidateMatches([]);
    setIsMissing(false);
    setPreviewRenderFailed(false);
    setRecheckTick((t) => t + 1);

    if (options.isAuto) {
      onActivityRef.current?.(`Relinked automatically: "${oldBase}" -> "${newBase}"`, id);
      emitAutoRelinkToast(oldBase || 'file', newBase || 'file', () => {
        suppressedAutoPathRef.current = oldSnapshot.filePath;
        onUpdateRef.current?.(
          id,
          {
            filePath: oldSnapshot.filePath,
            fileName: oldSnapshot.fileName,
            fileId: oldSnapshot.fileId,
            size: oldSnapshot.size,
            mtimeMs: oldSnapshot.mtimeMs,
            lastDir: oldSnapshot.lastDir,
          },
          false
        );
        setIsMissing(true);
      });
    } else {
      onActivityRef.current?.(`Relinked "${oldBase || oldSnapshot.fileName}" -> "${newBase}"`, id);
    }
  };

  const runResolveMoved = async (targetPath: string) => {
    if (!targetPath || !electronApi?.fileResolveMoved) return;
    attemptedAutoPathRef.current = targetPath;
    try {
      const res = await enqueueFileResolve(id, {
        filePath: targetPath,
        fileId: identityStateRef.current.fileId ?? null,
        size: identityStateRef.current.size,
        mtimeMs: identityStateRef.current.mtimeMs,
      });
      if (res.status === 'found' && res.matches.length > 0) {
        await applyRelinkedPathRef.current?.(res.matches[0].path, {
          isAuto: true,
          sourcePath: targetPath,
        });
      } else if (res.status === 'candidates' && res.matches.length > 0) {
        setCandidateMatches(res.matches.slice(0, 3));
      } else {
        setCandidateMatches([]);
      }
    } catch {
      // Never block or surface noisy errors from background resolver
    }
  };

  const checkAndResolve = async (forceRetry: boolean) => {
    const targetPath = filePath;
    if (!targetPath || !electronApi?.fileExists) return;

    if (autoResolveTimerRef.current !== null) {
      window.clearTimeout(autoResolveTimerRef.current);
      autoResolveTimerRef.current = null;
    }

    if (forceRetry) {
      suppressedAutoPathRef.current = null;
      attemptedAutoPathRef.current = null;
    }

    setIsCheckingAgain(true);
    try {
      const exists = await electronApi.fileExists(targetPath);
      if (exists) {
        setIsMissing(false);
        setCandidateMatches([]);
        setRecheckTick((t) => t + 1);
        return;
      }

      setIsMissing(true);
      if (!forceRetry && suppressedAutoPathRef.current === targetPath) {
        return;
      }
      await runResolveMoved(targetPath);
    } finally {
      setIsCheckingAgain(false);
    }
  };

  useEffect(() => {
    applyRelinkedPathRef.current = applyRelinkedPath;
    runResolveMovedRef.current = runResolveMoved;
    checkAndResolveRef.current = checkAndResolve;
  });

  // Re-check card existence & queue missing resolution on app start and throttled window focus
  useEffect(() => {
    const handleRecheck = (e: Event) => {
      const detail = (e as CustomEvent<{ forceRetry?: boolean }>).detail;
      void checkAndResolveRef.current?.(Boolean(detail?.forceRetry));
    };
    window.addEventListener(RECHECK_MISSING_FILES_EVENT, handleRecheck);
    return () => window.removeEventListener(RECHECK_MISSING_FILES_EVENT, handleRecheck);
  }, []);

  // Auto-resolve once per missing event with a 3 second debounce
  useEffect(() => {
    if (!isMissing || !filePath || !electronApi?.fileResolveMoved) return;
    if (suppressedAutoPathRef.current === filePath) return;
    if (attemptedAutoPathRef.current === filePath) return;

    if (autoResolveTimerRef.current !== null) {
      window.clearTimeout(autoResolveTimerRef.current);
    }
    const targetPath = filePath;
    autoResolveTimerRef.current = window.setTimeout(() => {
      autoResolveTimerRef.current = null;
      void runResolveMovedRef.current?.(targetPath);
    }, 3000);

    return () => {
      if (autoResolveTimerRef.current !== null) {
        window.clearTimeout(autoResolveTimerRef.current);
        autoResolveTimerRef.current = null;
      }
    };
  }, [isMissing, filePath, electronApi]);

  const renderCandidatePanel = (className: string) => (
    <div className={className}>
      <div className="flex items-center gap-1.5 font-semibold text-amber-800 dark:text-amber-200">
        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
        <span>Possible match found</span>
      </div>
      <div className="space-y-1">
        {candidateMatches.slice(0, 3).map((match) => (
          <div
            key={match.path}
            className="flex items-center justify-between gap-1.5 px-2 py-1 rounded-lg bg-white/90 dark:bg-slate-900/90 border border-amber-200/80 dark:border-amber-800/60"
          >
            <div className="min-w-0 flex-1">
              <div className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                {getPathBasename(match.path)}
              </div>
              <div
                className="text-[11px] text-slate-500 dark:text-slate-300 font-mono truncate"
                title={match.path}
              >
                {extractParentDir(match.path) || ''}
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                void applyRelinkedPath(match.path, {
                  isAuto: false,
                  sourcePath: filePath,
                })
              }
              className="px-2 py-1 rounded-md bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-semibold shrink-0 transition"
            >
              Use this
            </button>
          </div>
        ))}
      </div>
    </div>
  );

  const handlePickFile = async () => {
    if (electronApi?.selectFile) {
      const selectedFile = await electronApi.selectFile(
        filePath || nodeData.lastDir ? { startPath: filePath || nodeData.lastDir } : undefined
      );
      if (selectedFile) {
        const lastDir = extractParentDir(selectedFile.filePath);
        const identity = await electronApi.fileIdentity?.(selectedFile.filePath);
        nodeData.onUpdate?.(
          id,
          {
            ...selectedFile,
            ...(lastDir !== undefined ? { lastDir } : {}),
            ...(identity
              ? { fileId: identity.fileId, size: identity.size, mtimeMs: identity.mtimeMs }
              : {}),
          },
          true
        );
        nodeData.onActivity?.(`Pinned file from PC: "${selectedFile.fileName}"`, id);
        setIsEditing(false);
      }
    }
  };

  const handleRelink = async () => {
    if (!electronApi?.selectFile) return;
    const startTarget = filePath || nodeData.lastDir;
    const selectedFile = await electronApi.selectFile(
      startTarget ? { startPath: startTarget } : undefined
    );
    if (selectedFile) {
      await applyRelinkedPath(selectedFile.filePath, {
        isAuto: false,
        sourcePath: filePath,
      });
    }
  };

  const handleOpen = () => {
    if (!filePath) {
      setIsEditing(true);
      return;
    }
    nodeData.onActivity?.(`Opened file link: "${fileName || filePath}"`, id);
    if (electronApi?.openPath) {
      void electronApi.openPath(filePath);
    } else {
      void navigator.clipboard.writeText(filePath);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const handleRevealInFolder = () => {
    if (filePath && electronApi?.showItemInFolder) {
      void electronApi.showItemInFolder(filePath);
    }
  };

  const handlePreviewDoubleClick = (e: React.MouseEvent) => {
    if (!canOpenPreview) return;
    e.stopPropagation();
    setIsLightboxOpen(true);
  };

  return (
    <div
      onWheelCapture={handleCtrlWheelZoom}
      title={isImageCard ? filePath || displayTitle : undefined}
      className={`group/card relative rounded-2xl border-2 shadow-xl w-full h-full flex flex-col overflow-hidden text-slate-800 dark:text-slate-100 transition-all ${
        isImageCard
          ? 'p-0 min-w-[160px] min-h-[120px] bg-slate-100/95 dark:bg-slate-900/90'
          : 'p-3.5 min-w-[240px] min-h-[220px] gap-2 bg-white dark:bg-slate-900'
      } ${
        isMissing
          ? candidateMatches.length > 0
            ? 'border-amber-400/85 dark:border-amber-500/80'
            : 'border-red-400/80 dark:border-red-500/70'
          : 'border-slate-200 dark:border-slate-700/80 hover:border-indigo-400'
      } ${selected ? 'ring-2 ring-indigo-500/80 shadow-2xl' : positionLocked ? LOCKED_CARD_RING_CLASS : ''}`}
    >
      <NodeResizer
        minWidth={isImageCard ? 160 : 240}
        minHeight={isImageCard ? 120 : 220}
        keepAspectRatio={isImageCard}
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

      {/* 1. Header: shown permanently only for non-image cards or when editing */}
      {(!isImageCard || isEditing) && (
        <div
          className={`flex items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 shrink-0 min-w-0 ${
            isImageCard ? 'px-3 pt-3 pb-1.5 bg-white dark:bg-slate-900' : 'pb-1.5'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0 flex-1">
            {getFileIcon('w-4 h-4')}
            <h4
              onDoubleClick={handleZoomToCard}
              className="font-semibold tracking-[-0.02em] text-sm truncate cursor-pointer"
              title={`${displayTitle} (double-click to zoom to card)`}
            >
              {displayTitle}
            </h4>
          </div>

          <div className="flex items-center gap-1 nodrag shrink-0">
            {isMissing && (
              <span
                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-xs font-semibold ${
                  candidateMatches.length > 0
                    ? 'bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-200'
                    : 'bg-red-100 dark:bg-red-950/70 text-red-700 dark:text-red-300'
                }`}
              >
                <AlertCircle className="w-3 h-3" />
                {candidateMatches.length > 0 ? 'Possible match found' : 'File missing'}
              </span>
            )}
            <button
              type="button"
              onClick={() => setIsEditing((prev) => !prev)}
              className="p-1 hover:bg-slate-100 dark:hover:bg-slate-800 rounded text-slate-500 dark:text-slate-300 transition"
              title="Edit file details"
            >
              <Edit3 className="w-3.5 h-3.5" />
            </button>
            <CardPositionLockButton
              locked={positionLocked}
              onToggle={() => nodeData.onTogglePositionLock?.(id)}
            />
            <button
              type="button"
              onClick={() => nodeData.onDelete?.(id)}
              className="p-1 hover:bg-red-500/10 text-red-500 rounded transition"
              title="Remove pin"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {isEditing ? (
        <div
          className={`nodrag nowheel space-y-2 text-xs flex-1 overflow-y-auto ${
            isImageCard ? 'p-3 bg-white dark:bg-slate-900' : 'pr-0.5'
          }`}
        >
          <div>
            <label className="text-xs text-slate-600 dark:text-slate-300">File Name</label>
            <input
              type="text"
              value={fileName}
              placeholder="e.g. DBMS_Notes.pdf"
              onChange={(e) => nodeData.onUpdate?.(id, { fileName: e.target.value }, true)}
              className="w-full p-1.5 bg-slate-100 dark:bg-slate-800 rounded outline-none text-xs"
            />
          </div>
          <div>
            <div className="flex items-center justify-between">
              <label className="text-xs text-slate-600 dark:text-slate-300">File Path</label>
              {electronApi?.selectFile && (
                <button
                  type="button"
                  onClick={handlePickFile}
                  className="text-xs text-indigo-600 dark:text-indigo-300 hover:underline font-semibold"
                >
                  Browse PC...
                </button>
              )}
            </div>
            <input
              type="text"
              value={filePath}
              placeholder="C:/path/to/file.pdf"
              onChange={(e) => nodeData.onUpdate?.(id, { filePath: e.target.value }, true)}
              className="w-full p-1.5 bg-slate-100 dark:bg-slate-800 rounded outline-none font-mono text-xs"
            />
          </div>
          <div>
            <label className="text-xs text-slate-600 dark:text-slate-300">Type</label>
            <select
              value={fileType}
              onChange={(e) =>
                nodeData.onUpdate?.(id, { fileType: e.target.value as FileLinkData['fileType'] }, true)
              }
              className="w-full p-1.5 bg-slate-100 dark:bg-slate-800 rounded outline-none text-xs"
            >
              <option value="pdf">PDF Document (.pdf)</option>
              <option value="word">Word Document (.docx)</option>
              <option value="code">Source Code / Lab</option>
              <option value="image">Diagram / Image</option>
              <option value="generic">Other File</option>
            </select>
          </div>
          <div>
            <label className="text-xs text-slate-600 dark:text-slate-300">Note</label>
            <input
              type="text"
              value={note}
              placeholder="Optional note..."
              onChange={(e) => nodeData.onUpdate?.(id, { note: e.target.value }, true)}
              className="w-full p-1.5 bg-slate-100 dark:bg-slate-800 rounded outline-none text-xs"
            />
          </div>
          <button
            type="button"
            onClick={() => setIsEditing(false)}
            className="w-full py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg font-medium text-xs flex items-center justify-center gap-1"
          >
            <Check className="w-3.5 h-3.5" /> Done
          </button>
        </div>
      ) : (
        isImageCard ? (
          isUltraLowZoom ? (
            <div
              title={filePath || displayTitle}
              onDoubleClick={handlePreviewDoubleClick}
              className={`w-full h-full flex-1 min-h-0 rounded-xl ${
                isMissing
                  ? 'bg-red-200/80 dark:bg-red-950/70'
                  : 'bg-indigo-200/75 dark:bg-slate-800'
              }`}
            />
          ) : (
            <div className="relative flex-1 min-h-0 w-full h-full">
              {isThumbLoading ? (
                <div
                  aria-label="Loading image thumbnail"
                  className="w-full h-full flex flex-col items-center justify-center gap-2 bg-gradient-to-br from-slate-200 via-slate-100 to-slate-200 dark:from-slate-800 dark:via-slate-800/60 dark:to-slate-900 animate-pulse"
                >
                  <div className="p-3 rounded-xl bg-white/75 dark:bg-slate-900/70 shadow-sm">
                    <Image className="w-7 h-7 text-slate-500 dark:text-slate-300" />
                  </div>
                </div>
              ) : canOpenPreview && thumbnailUrl ? (
                <div
                  ref={previewContainerRef}
                  role="button"
                  tabIndex={0}
                  aria-label={`Open ${displayTitle} (double-click)`}
                  onDoubleClick={handlePreviewDoubleClick}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setIsLightboxOpen(true);
                    }
                  }}
                  title={filePath || displayTitle}
                  className={`relative w-full h-full flex items-center justify-center overflow-hidden focus:outline-none ${
                    positionLocked ? 'cursor-default' : 'cursor-grab active:cursor-grabbing'
                  }`}
                >
                  <img
                    src={thumbnailUrl}
                    alt={fileName || 'Image preview'}
                    draggable={false}
                    onLoad={(e) => {
                      const nw = e.currentTarget.naturalWidth;
                      const nh = e.currentTarget.naturalHeight;
                      if (nw > 0 && nh > 0) {
                        setThumbNaturalSize((prev) =>
                          prev.width === nw && prev.height === nh ? prev : { width: nw, height: nh }
                        );
                        if (nodeData.imageAspect === undefined) {
                          const aspect = Math.round((nw / nh) * 10000) / 10000;
                          const targetSize = computeImageCardSize(aspect);
                          nodeData.onImageMetrics?.(id, aspect, targetSize.width, targetSize.height);
                        }
                      }
                    }}
                    onError={() => setFailedThumbUrl(thumbnailUrl)}
                    className="w-full h-full object-contain block select-none"
                  />
                  {!previewRenderFailed && annotationCount > 0 && (
                    <>
                      <canvas
                        ref={previewHiCanvasRef}
                        style={{ mixBlendMode: 'multiply' }}
                        className="absolute inset-0 w-full h-full pointer-events-none"
                      />
                      <canvas
                        ref={previewPenCanvasRef}
                        className="absolute inset-0 w-full h-full pointer-events-none"
                      />
                    </>
                  )}
                </div>
              ) : (
                <div className="w-full h-full flex flex-col items-center justify-center gap-2 p-3 bg-slate-100/90 dark:bg-slate-900/90">
                  {isMissing && !isLowZoom && candidateMatches.length > 0 ? (
                    renderCandidatePanel(
                      'nodrag nowheel w-full max-w-[280px] rounded-xl border border-amber-300/80 dark:border-amber-600/60 bg-amber-50/95 dark:bg-amber-950/80 p-2.5 space-y-1.5 text-xs shadow-sm overflow-y-auto max-h-[82%]'
                    )
                  ) : (
                    <>
                      <div className="p-3 rounded-xl bg-white/90 dark:bg-slate-800 shadow-sm">
                        {getFileIcon('w-8 h-8')}
                      </div>
                      {isMissing && !isLowZoom && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-100 dark:bg-red-950/80 text-red-700 dark:text-red-300 text-xs font-semibold">
                          <AlertCircle className="w-3 h-3" />
                          File missing
                        </span>
                      )}
                    </>
                  )}
                </div>
              )}

              {/* Hide labels and buttons below 50% canvas zoom so only the clean image shows */}
              {!isLowZoom && (
                <>
                  {/* Top-left title label & annotation count (path in tooltip only) */}
                  <div className="absolute top-2 left-2 right-16 flex items-center gap-1.5 pointer-events-none">
                    <span
                      title={filePath || displayTitle}
                      onDoubleClick={handleZoomToCard}
                      className="pointer-events-auto max-w-full px-2 py-0.5 rounded-lg bg-slate-900/68 backdrop-blur-md text-white text-xs font-semibold truncate border border-white/15 shadow-sm cursor-pointer"
                    >
                      {displayTitle}
                    </span>
                    {annotationCount > 0 && (
                      <span
                        title={`${annotationCount} annotation${annotationCount === 1 ? '' : 's'}`}
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-indigo-600/90 text-white text-xs font-semibold shadow-sm border border-white/20 backdrop-blur-sm shrink-0"
                      >
                        <Pencil className="w-2.5 h-2.5" />
                        {annotationCount}
                      </span>
                    )}
                  </div>

                  {/* Top-right Edit, Lock & Delete overlay (hover or selected; lock button stays visible if locked) */}
                  <div
                    className={`nodrag absolute top-2 right-2 flex items-center gap-1 transition-opacity ${
                      selected || positionLocked
                        ? 'opacity-100 pointer-events-auto'
                        : 'opacity-0 pointer-events-none group-hover/card:opacity-100 group-hover/card:pointer-events-auto'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setIsEditing(true)}
                      className="p-1.5 rounded-lg bg-slate-900/68 hover:bg-slate-900/88 backdrop-blur-md text-white border border-white/15 shadow-sm transition"
                      title="Edit file details"
                      aria-label="Edit file details"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                    <CardPositionLockButton
                      locked={positionLocked}
                      variant="glass"
                      onToggle={() => nodeData.onTogglePositionLock?.(id)}
                    />
                    <button
                      type="button"
                      onClick={() => nodeData.onDelete?.(id)}
                      className="p-1.5 rounded-lg bg-slate-900/68 hover:bg-rose-600 backdrop-blur-md text-rose-300 hover:text-white border border-white/15 shadow-sm transition"
                      title="Remove pin"
                      aria-label="Remove pin"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {/* Bottom glass actions bar (hover or selected; always accessible when missing for Relink) */}
                  <div
                    className={`nodrag absolute bottom-2 inset-x-2 flex items-center gap-1.5 px-1.5 py-1 rounded-xl bg-slate-900/72 backdrop-blur-md border border-white/15 shadow-lg transition-opacity ${
                      selected || isMissing
                        ? 'opacity-100 pointer-events-auto'
                        : 'opacity-0 pointer-events-none group-hover/card:opacity-100 group-hover/card:pointer-events-auto'
                    }`}
                  >
                    {isMissing && electronApi?.selectFile ? (
                      <>
                        <button
                          type="button"
                          onClick={handleRelink}
                          className={`flex-1 py-1 px-2.5 text-white rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition whitespace-nowrap ${
                            candidateMatches.length > 0
                              ? 'bg-amber-600 hover:bg-amber-700'
                              : 'bg-red-600 hover:bg-red-700'
                          }`}
                        >
                          <Link2 className="w-3.5 h-3.5 shrink-0" />
                          {candidateMatches.length > 0 ? 'Browse...' : 'Relink'}
                        </button>
                        {electronApi.fileResolveMoved && (
                          <button
                            type="button"
                            disabled={isCheckingAgain}
                            onClick={() => void checkAndResolve(true)}
                            className="py-1 px-2 bg-white/15 hover:bg-white/25 disabled:opacity-60 text-white rounded-lg text-xs font-semibold flex items-center justify-center gap-1 transition whitespace-nowrap shrink-0"
                            title="Check again for moved or renamed file"
                          >
                            <RefreshCw className={`w-3 h-3 shrink-0 ${isCheckingAgain ? 'animate-spin' : ''}`} />
                            <span>{isCheckingAgain ? 'Checking...' : 'Check again'}</span>
                          </button>
                        )}
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={handleOpen}
                        className="flex-1 min-w-0 py-1 px-2 bg-white/12 hover:bg-white/20 text-white rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition whitespace-nowrap"
                      >
                        <ExternalLink className="w-3 h-3 shrink-0" />
                        <span className="truncate">
                          {copied ? 'Path Copied!' : electronApi?.openPath ? 'Open File' : 'Copy Path'}
                        </span>
                      </button>
                    )}
                    {!isMissing && electronApi?.showItemInFolder && filePath && (
                      <button
                        type="button"
                        onClick={handleRevealInFolder}
                        className="py-1 px-2 bg-white/12 hover:bg-white/20 text-slate-100 rounded-lg text-xs font-semibold flex items-center justify-center gap-1 transition whitespace-nowrap shrink-0"
                        title="Show in Folder"
                        aria-label="Show in Folder"
                      >
                        <FolderOpen className="w-3 h-3 shrink-0" />
                        <span>Show in Folder</span>
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
          )
        ) : (
          <>
            {/* 2. Preview for non-image files (unchanged) */}
            {!isMissing && thumbnailUrl && failedThumbUrl !== thumbnailUrl ? (
              <div className="w-full aspect-video max-h-[45%] rounded-xl overflow-hidden bg-slate-100 dark:bg-slate-950/70 border border-slate-200/70 dark:border-slate-800 flex items-center justify-center shrink-0">
                <img
                  src={thumbnailUrl}
                  alt={fileName || 'File thumbnail'}
                  draggable={false}
                  onError={() => setFailedThumbUrl(thumbnailUrl)}
                  className="w-full h-full object-contain block select-none"
                />
              </div>
            ) : (
              <div className="relative flex-1 min-h-0 flex items-center justify-center rounded-xl bg-slate-50 dark:bg-slate-950/50 border border-slate-100 dark:border-slate-800/80">
                <div className="p-3 rounded-xl bg-white dark:bg-slate-800 shadow-sm">
                  {getFileIcon('w-8 h-8')}
                </div>
              </div>
            )}

            {/* 3. Path, Note & Candidates */}
            {isMissing && candidateMatches.length > 0 ? (
              renderCandidatePanel(
                'nodrag nowheel rounded-xl border border-amber-300/80 dark:border-amber-600/60 bg-amber-50/90 dark:bg-amber-950/60 p-2 space-y-1.5 text-xs overflow-y-auto flex-1 min-h-0'
              )
            ) : (
              <div className="min-w-0 shrink-0">
                <p
                  className="text-xs text-slate-600 dark:text-slate-300 font-mono truncate"
                  title={filePath || 'Click edit to set file path'}
                >
                  {filePath || 'Click edit to set file path'}
                </p>
                {note && (
                  <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 truncate" title={note}>
                    {note}
                  </p>
                )}
              </div>
            )}
          </>
        )
      )}

      {/* 4. Action Buttons INSIDE non-image cards */}
      {!isImageCard && (
        <div className="nodrag flex items-center gap-1.5 shrink-0 mt-auto min-w-0 pt-1">
          {isMissing && electronApi?.selectFile ? (
            <>
              <button
                type="button"
                onClick={handleRelink}
                className={`flex-1 py-1.5 px-3 text-white rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition whitespace-nowrap ${
                  candidateMatches.length > 0
                    ? 'bg-amber-600 hover:bg-amber-700'
                    : 'bg-red-600 hover:bg-red-700'
                }`}
              >
                <Link2 className="w-3.5 h-3.5 shrink-0" />
                {candidateMatches.length > 0 ? 'Browse...' : 'Relink'}
              </button>
              {electronApi.fileResolveMoved && (
                <button
                  type="button"
                  disabled={isCheckingAgain}
                  onClick={() => void checkAndResolve(true)}
                  className="py-1.5 px-2.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-60 text-slate-700 dark:text-slate-200 rounded-lg text-xs font-semibold flex items-center justify-center gap-1 transition whitespace-nowrap shrink-0"
                  title="Check again for moved or renamed file"
                >
                  <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${isCheckingAgain ? 'animate-spin' : ''}`} />
                  <span>{isCheckingAgain ? 'Checking...' : 'Check again'}</span>
                </button>
              )}
            </>
          ) : (
            <button
              type="button"
              onClick={handleOpen}
              className="flex-1 min-w-0 py-1.5 px-2.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-indigo-600 dark:text-indigo-300 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition whitespace-nowrap"
            >
              <ExternalLink className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">
                {copied ? 'Path Copied!' : electronApi?.openPath ? 'Open File' : 'Copy Path'}
              </span>
            </button>
          )}
          {!isMissing && electronApi?.showItemInFolder && filePath && (
            <button
              type="button"
              onClick={handleRevealInFolder}
              className="bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 rounded-lg transition shrink-0 flex items-center justify-center p-1.5"
              title="Show in Explorer"
              aria-label="Show in Folder"
            >
              <FolderOpen className="w-3.5 h-3.5 shrink-0" />
            </button>
          )}
        </div>
      )}

      <Handle
        type="source"
        position={Position.Bottom}
        className={`!w-2.5 !h-2.5 !bg-indigo-500 transition-opacity opacity-0 group-hover/card:opacity-100 ${
          selected ? '!opacity-100' : ''
        }`}
      />

      {isLightboxOpen && !isMissing && isImageCard && thumbnailUrl && (
        <ImageLightbox
          cardId={id}
          filePath={filePath}
          fileName={displayTitle}
          fallbackUrl={thumbnailUrl}
          onClose={() => setIsLightboxOpen(false)}
          onOpenExternal={electronApi?.openPath ? handleOpen : undefined}
        />
      )}
    </div>
  );
};
