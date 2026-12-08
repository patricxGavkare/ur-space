import React, { useEffect, useState } from 'react';
import { Handle, Position, NodeResizer, type NodeProps } from '@xyflow/react';
import { useNodeCtrlWheelZoom } from '../../utils/canvasWheelZoom';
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
} from 'lucide-react';
import type { FileLinkData, NodeCallbacks } from '../../types/canvas';
import {
  ANNOTATIONS_UPDATED_EVENT,
  getCachedAnnotationCount,
  loadAnnotationsStoreAsync,
} from '../../services/annotationStorage';
import { getElectronBridge } from '../../services/storage';
import { ImageLightbox } from '../ImageLightbox';

type FileLinkNodeData = FileLinkData & NodeCallbacks;

export const FileLinkNode: React.FC<NodeProps> = ({ id, data, selected }) => {
  const handleCtrlWheelZoom = useNodeCtrlWheelZoom();
  const nodeData = data as unknown as FileLinkNodeData;
  const [isEditing, setIsEditing] = useState(!nodeData.filePath);
  const [copied, setCopied] = useState(false);
  const [isMissing, setIsMissing] = useState(false);
  const [thumbnailUrl, setThumbnailUrl] = useState<string | null>(null);
  const [failedThumbUrl, setFailedThumbUrl] = useState<string | null>(null);
  const [isLightboxOpen, setIsLightboxOpen] = useState(false);

  const fileName = nodeData.fileName ?? '';
  const filePath = nodeData.filePath ?? '';
  const fileType: FileLinkData['fileType'] = nodeData.fileType ?? 'generic';
  const note = nodeData.note ?? '';
  const isImageCard = fileType === 'image';
  const [annotationCount, setAnnotationCount] = useState<number>(() =>
    isImageCard ? getCachedAnnotationCount(id) : 0
  );

  useEffect(() => {
    if (!isImageCard) return;
    let cancelled = false;
    const syncCount = () => {
      if (!cancelled) {
        setAnnotationCount(getCachedAnnotationCount(id));
      }
    };
    void loadAnnotationsStoreAsync().then(syncCount);
    window.addEventListener(ANNOTATIONS_UPDATED_EVENT, syncCount);
    return () => {
      cancelled = true;
      window.removeEventListener(ANNOTATIONS_UPDATED_EVENT, syncCount);
    };
  }, [id, isImageCard]);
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
        }
        return;
      }

      const exists = await electronApi.fileExists(filePath);
      if (cancelled) return;

      setIsMissing(!exists);

      const supportsThumbnail =
        fileType === 'image' || fileType === 'pdf' || fileType === 'word';

      if (exists && supportsThumbnail && electronApi.fileThumbnail) {
        const requestedSize = fileType === 'image' ? 800 : 256;
        const thumb = await electronApi.fileThumbnail(filePath, requestedSize);
        if (!cancelled) {
          setFailedThumbUrl(null);
          setThumbnailUrl(thumb);
        }
      } else {
        setFailedThumbUrl(null);
        setThumbnailUrl(null);
      }
    };

    void inspectFile();

    return () => {
      cancelled = true;
    };
  }, [filePath, fileType, electronApi]);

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

  const handlePickFile = async () => {
    if (electronApi?.selectFile) {
      const selectedFile = await electronApi.selectFile();
      if (selectedFile) {
        nodeData.onUpdate?.(id, selectedFile, true);
        nodeData.onActivity?.(`Pinned file from PC: "${selectedFile.fileName}"`, id);
        setIsEditing(false);
      }
    }
  };

  const handleRelink = async () => {
    if (!electronApi?.selectFile) return;
    const selectedFile = await electronApi.selectFile();
    if (selectedFile) {
      nodeData.onUpdate?.(id, { filePath: selectedFile.filePath }, true);
      nodeData.onActivity?.(`Relinked "${fileName || selectedFile.fileName}"`, id);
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

  return (
    <div
      onWheelCapture={handleCtrlWheelZoom}
      className={`group/card bg-white dark:bg-slate-900 border-2 rounded-2xl shadow-xl w-full h-full flex flex-col overflow-hidden text-slate-800 dark:text-slate-100 transition-all ${
        isImageCard
          ? 'p-3 min-w-[260px] min-h-[260px] gap-1.5'
          : 'p-3.5 min-w-[240px] min-h-[220px] gap-2'
      } ${
        isMissing
          ? 'border-red-400/80 dark:border-red-500/70'
          : 'border-slate-200 dark:border-slate-700/80 hover:border-indigo-400'
      } ${selected ? 'ring-2 ring-indigo-500/80 shadow-2xl' : ''}`}
    >
      <NodeResizer
        minWidth={isImageCard ? 260 : 240}
        minHeight={isImageCard ? 260 : 220}
        isVisible={selected}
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

      {/* 1. Header: File-type icon + File name title + actions */}
      <div
        className={`flex items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 shrink-0 min-w-0 ${
          isImageCard ? 'pb-1' : 'pb-1.5'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0 flex-1">
          {getFileIcon('w-4 h-4')}
          <h4
            className="font-semibold tracking-[-0.02em] text-sm truncate"
            title={displayTitle}
          >
            {displayTitle}
          </h4>
        </div>

        <div className="flex items-center gap-1 nodrag shrink-0">
          {isMissing && (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-red-100 dark:bg-red-950/70 text-red-600 dark:text-red-400 text-[11px] font-semibold">
              <AlertCircle className="w-3 h-3" />
              File missing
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

      {isEditing ? (
        <div className="nodrag nowheel space-y-2 text-xs flex-1 overflow-y-auto pr-0.5">
          <div>
            <label className="text-[11px] text-slate-500 dark:text-slate-300">File Name</label>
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
              <label className="text-[11px] text-slate-500 dark:text-slate-300">File Path</label>
              {electronApi?.selectFile && (
                <button
                  type="button"
                  onClick={handlePickFile}
                  className="text-[11px] text-indigo-500 dark:text-indigo-400 hover:underline font-semibold"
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
              className="w-full p-1.5 bg-slate-100 dark:bg-slate-800 rounded outline-none font-mono text-[11px]"
            />
          </div>
          <div>
            <label className="text-[11px] text-slate-500 dark:text-slate-300">Type</label>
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
            <label className="text-[11px] text-slate-500 dark:text-slate-300">Note</label>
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
        <>
          {/* 2. Preview: large fill for image cards, 16:9 max-45% for other types, fallback icon on error/missing */}
          {!isMissing && thumbnailUrl && failedThumbUrl !== thumbnailUrl ? (
            fileType === 'image' ? (
              <button
                type="button"
                onClick={() => setIsLightboxOpen(true)}
                title="Click to view full size"
                className="nodrag relative flex-1 min-h-[140px] w-full rounded-xl overflow-hidden bg-slate-100 dark:bg-slate-950/70 border border-slate-200/70 dark:border-slate-800 flex items-center justify-center cursor-zoom-in hover:border-indigo-400/70 transition"
              >
                <img
                  src={thumbnailUrl}
                  alt={fileName || 'Image preview'}
                  draggable={false}
                  onError={() => setFailedThumbUrl(thumbnailUrl)}
                  className="w-full h-full object-contain block select-none"
                />
                {annotationCount > 0 && (
                  <span
                    title={`${annotationCount} annotation${annotationCount === 1 ? '' : 's'}`}
                    className="absolute top-2 right-2 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-indigo-600/90 text-white text-[10px] font-semibold shadow-sm border border-white/20 backdrop-blur-sm pointer-events-none"
                  >
                    <Pencil className="w-2.5 h-2.5" />
                    {annotationCount}
                  </span>
                )}
              </button>
            ) : (
              <div className="w-full aspect-video max-h-[45%] rounded-xl overflow-hidden bg-slate-100 dark:bg-slate-950/70 border border-slate-200/70 dark:border-slate-800 flex items-center justify-center shrink-0">
                <img
                  src={thumbnailUrl}
                  alt={fileName || 'File thumbnail'}
                  draggable={false}
                  onError={() => setFailedThumbUrl(thumbnailUrl)}
                  className="w-full h-full object-contain block select-none"
                />
              </div>
            )
          ) : (
            <div className="relative flex-1 min-h-0 flex items-center justify-center rounded-xl bg-slate-50 dark:bg-slate-950/50 border border-slate-100 dark:border-slate-800/80">
              <div className="p-3 rounded-xl bg-white dark:bg-slate-800 shadow-sm">
                {getFileIcon('w-8 h-8')}
              </div>
              {isImageCard && annotationCount > 0 && (
                <span
                  title={`${annotationCount} annotation${annotationCount === 1 ? '' : 's'}`}
                  className="absolute top-2 right-2 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-indigo-600/90 text-white text-[10px] font-semibold shadow-sm border border-white/20 backdrop-blur-sm pointer-events-none"
                >
                  <Pencil className="w-2.5 h-2.5" />
                  {annotationCount}
                </span>
              )}
            </div>
          )}

          {/* 3. Path & Note */}
          <div className="min-w-0 shrink-0">
            <p
              className="text-[11px] text-slate-500 dark:text-slate-300 font-mono truncate"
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
        </>
      )}

      {/* 4. Action Buttons INSIDE the card */}
      <div
        className={`nodrag flex items-center gap-1.5 shrink-0 mt-auto min-w-0 ${
          isImageCard ? '' : 'pt-1'
        }`}
      >
        {isMissing && electronApi?.selectFile ? (
          <button
            type="button"
            onClick={handleRelink}
            className="flex-1 py-1.5 px-3 bg-red-600 hover:bg-red-700 text-white rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition whitespace-nowrap"
          >
            <Link2 className="w-3.5 h-3.5 shrink-0" />
            Relink
          </button>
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
            className={`bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 rounded-lg transition shrink-0 flex items-center justify-center ${
              isImageCard
                ? 'py-1.5 px-2.5 text-xs font-semibold gap-1.5 whitespace-nowrap'
                : 'p-1.5'
            }`}
            title={isImageCard ? 'Show in Folder' : 'Show in Explorer'}
            aria-label="Show in Folder"
          >
            <FolderOpen className="w-3.5 h-3.5 shrink-0" />
            {isImageCard && <span>Show in Folder</span>}
          </button>
        )}
      </div>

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
