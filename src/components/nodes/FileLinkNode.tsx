import React, { useEffect, useState } from 'react';
import { Handle, Position, NodeResizer, type NodeProps } from '@xyflow/react';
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
} from 'lucide-react';
import type { FileLinkData, NodeCallbacks } from '../../types/canvas';
import { getElectronBridge } from '../../services/storage';

type FileLinkNodeData = FileLinkData & NodeCallbacks;

export const FileLinkNode: React.FC<NodeProps> = ({ id, data, selected }) => {
  const nodeData = data as unknown as FileLinkNodeData;
  const [isEditing, setIsEditing] = useState(!nodeData.filePath);
  const [copied, setCopied] = useState(false);
  const [isMissing, setIsMissing] = useState(false);
  const [thumbnailUrl, setThumbnailUrl] = useState<string | null>(null);

  const fileName = nodeData.fileName ?? '';
  const filePath = nodeData.filePath ?? '';
  const fileType: FileLinkData['fileType'] = nodeData.fileType ?? 'generic';
  const note = nodeData.note ?? '';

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
        const thumb = await electronApi.fileThumbnail(filePath);
        if (!cancelled) {
          setThumbnailUrl(thumb);
        }
      } else {
        setThumbnailUrl(null);
      }
    };

    void inspectFile();

    return () => {
      cancelled = true;
    };
  }, [filePath, fileType, electronApi]);

  const getFileIcon = () => {
    switch (fileType) {
      case 'pdf':
        return <FileText className="w-8 h-8 text-rose-500" />;
      case 'word':
        return <FileText className="w-8 h-8 text-blue-500" />;
      case 'code':
        return <FileCode className="w-8 h-8 text-emerald-500" />;
      case 'image':
        return <Image className="w-8 h-8 text-amber-500" />;
      default:
        return <File className="w-8 h-8 text-slate-500" />;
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
      className={`bg-white dark:bg-slate-900 border-2 rounded-2xl shadow-xl p-3.5 w-full h-full min-w-[220px] min-h-[150px] flex flex-col text-slate-800 dark:text-slate-100 transition-all ${
        isMissing
          ? 'border-red-400/80 dark:border-red-500/70'
          : 'border-slate-200 dark:border-slate-700/80 hover:border-indigo-400'
      } ${selected ? 'ring-2 ring-indigo-500/80 shadow-2xl' : ''}`}
    >
      <NodeResizer
        minWidth={220}
        minHeight={150}
        isVisible={selected}
        lineClassName="!border-indigo-400 !border-dashed"
        handleClassName="!w-3 !h-3 !bg-white !border-2 !border-indigo-600 !rounded-full shadow-md"
      />

      <Handle type="target" position={Position.Top} className="!w-2.5 !h-2.5 !bg-indigo-500" />

      {/* Thumbnail Banner at Top of Card when available */}
      {!isEditing && !isMissing && thumbnailUrl && (
        <div className="mb-2.5 rounded-xl overflow-hidden bg-slate-100 dark:bg-slate-800 border border-slate-200/70 dark:border-slate-700/60 shrink-0">
          <img
            src={thumbnailUrl}
            alt={fileName || 'File thumbnail'}
            className="w-full h-24 object-cover block"
          />
        </div>
      )}

      {/* Header */}
      <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-100 dark:border-slate-800 shrink-0 gap-1">
        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1 truncate">
          <FolderOpen className="w-3 h-3 shrink-0" />
          Personal Storage Link
        </span>
        <div className="flex items-center gap-1 nodrag shrink-0">
          {isMissing && (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-red-100 dark:bg-red-950/70 text-red-600 dark:text-red-400 text-[9px] font-bold">
              <AlertCircle className="w-2.5 h-2.5" />
              File missing
            </span>
          )}
          <button
            type="button"
            onClick={() => setIsEditing((prev) => !prev)}
            className="p-1 hover:bg-slate-100 dark:hover:bg-slate-800 rounded text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition"
            title="Edit file details"
          >
            <Edit3 className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={() => nodeData.onDelete?.(id)}
            className="p-1 hover:bg-red-500/10 text-red-500 rounded transition"
            title="Remove pin"
          >
            <Trash2 className="w-3 h-3" />
          </button>
        </div>
      </div>

      {isEditing ? (
        <div className="nodrag space-y-2 mb-2 text-xs flex-1 overflow-y-auto">
          <div>
            <label className="text-[10px] text-slate-400">File Name</label>
            <input
              type="text"
              value={fileName}
              placeholder="e.g. DBMS_Notes.pdf"
              onChange={(e) => nodeData.onUpdate?.(id, { fileName: e.target.value }, true)}
              className="w-full p-1 bg-slate-100 dark:bg-slate-800 rounded outline-none"
            />
          </div>
          <div>
            <div className="flex items-center justify-between">
              <label className="text-[10px] text-slate-400">Full File Path on PC</label>
              {electronApi?.selectFile && (
                <button
                  type="button"
                  onClick={handlePickFile}
                  className="text-[10px] text-indigo-400 hover:text-indigo-300 font-semibold"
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
              className="w-full p-1 bg-slate-100 dark:bg-slate-800 rounded outline-none font-mono text-[10px]"
            />
          </div>
          <div>
            <label className="text-[10px] text-slate-400">Type</label>
            <select
              value={fileType}
              onChange={(e) =>
                nodeData.onUpdate?.(id, { fileType: e.target.value as FileLinkData['fileType'] }, true)
              }
              className="w-full p-1 bg-slate-100 dark:bg-slate-800 rounded outline-none"
            >
              <option value="pdf">PDF Document (.pdf)</option>
              <option value="word">Word Document (.docx)</option>
              <option value="code">Source Code / Lab</option>
              <option value="image">Diagram / Image</option>
              <option value="generic">Other File</option>
            </select>
          </div>
          <div>
            <label className="text-[10px] text-slate-400">Note</label>
            <input
              type="text"
              value={note}
              placeholder="Optional note..."
              onChange={(e) => nodeData.onUpdate?.(id, { note: e.target.value }, true)}
              className="w-full p-1 bg-slate-100 dark:bg-slate-800 rounded outline-none"
            />
          </div>
          <button
            type="button"
            onClick={() => setIsEditing(false)}
            className="w-full py-1 bg-indigo-600 hover:bg-indigo-700 text-white rounded font-medium text-xs flex items-center justify-center gap-1"
          >
            <Check className="w-3 h-3" /> Done
          </button>
        </div>
      ) : (
        <div className="flex items-center gap-3 mb-3 flex-1 overflow-hidden">
          {!thumbnailUrl && (
            <div className="p-2 rounded-lg bg-slate-100 dark:bg-slate-800 shrink-0">
              {getFileIcon()}
            </div>
          )}
          <div className="overflow-hidden flex-1">
            <h4 className="font-semibold text-xs truncate" title={fileName || 'Untitled File'}>
              {fileName || 'Untitled File'}
            </h4>
            <p className="text-[10px] text-slate-400 dark:text-slate-500 font-mono truncate" title={filePath}>
              {filePath || 'Click edit to set file path'}
            </p>
            {note && (
              <p className="text-[10px] text-slate-500 dark:text-slate-300 mt-1 truncate" title={note}>
                {note}
              </p>
            )}
          </div>
        </div>
      )}

      <div className="nodrag flex items-center gap-1.5 shrink-0 mt-auto">
        {isMissing && electronApi?.selectFile ? (
          <button
            type="button"
            onClick={handleRelink}
            className="flex-1 py-1.5 px-3 bg-red-600 hover:bg-red-700 text-white rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition"
          >
            <Link2 className="w-3.5 h-3.5" />
            Relink
          </button>
        ) : (
          <button
            type="button"
            onClick={handleOpen}
            className="flex-1 py-1.5 px-3 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-indigo-600 dark:text-indigo-400 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            {copied ? 'Path Copied!' : electronApi?.openPath ? 'Open File' : 'Copy Path'}
          </button>
        )}
        {!isMissing && electronApi?.showItemInFolder && filePath && (
          <button
            type="button"
            onClick={handleRevealInFolder}
            className="p-1.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 rounded-lg transition"
            title="Show in Explorer"
          >
            <FolderOpen className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      <Handle type="source" position={Position.Bottom} className="!w-2.5 !h-2.5 !bg-indigo-500" />
    </div>
  );
};
