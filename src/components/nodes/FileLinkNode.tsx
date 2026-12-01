import React, { useState } from 'react';
import { Handle, Position, NodeResizer, type NodeProps } from '@xyflow/react';
import { FileText, FileCode, File, Image, ExternalLink, FolderOpen, Trash2, Edit3, Check } from 'lucide-react';
import type { FileLinkData, NodeCallbacks } from '../../types/canvas';

interface ElectronBridge {
  openPath?: (p: string) => Promise<{ success: boolean; error?: string }>;
  showItemInFolder?: (p: string) => Promise<void>;
  selectFile?: () => Promise<{ fileName: string; filePath: string; fileType: FileLinkData['fileType'] } | null>;
}

type FileLinkNodeData = FileLinkData & NodeCallbacks;

export const FileLinkNode: React.FC<NodeProps> = ({ id, data, selected }) => {
  const nodeData = data as unknown as FileLinkNodeData;
  const [isEditing, setIsEditing] = useState(!nodeData.filePath);
  const [copied, setCopied] = useState(false);

  const fileName = nodeData.fileName ?? '';
  const filePath = nodeData.filePath ?? '';
  const fileType: FileLinkData['fileType'] = nodeData.fileType ?? 'generic';

  const electronApi = (window as unknown as { electron?: ElectronBridge }).electron;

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

  const handleOpen = () => {
    if (!filePath) {
      setIsEditing(true);
      return;
    }
    nodeData.onActivity?.(`Opened file link: "${fileName || filePath}"`, id);
    if (electronApi?.openPath) {
      electronApi.openPath(filePath);
    } else {
      navigator.clipboard.writeText(filePath);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const handleRevealInFolder = () => {
    if (filePath && electronApi?.showItemInFolder) {
      electronApi.showItemInFolder(filePath);
    }
  };

  return (
    <div
      className={`bg-white dark:bg-slate-900 border-2 border-slate-200 dark:border-slate-700/80 rounded-2xl shadow-xl p-3.5 w-full h-full min-w-[220px] min-h-[150px] flex flex-col text-slate-800 dark:text-slate-100 transition-all hover:border-indigo-400 ${
        selected ? 'ring-2 ring-indigo-500/80 shadow-2xl' : ''
      }`}
    >
      <NodeResizer
        minWidth={220}
        minHeight={150}
        isVisible={selected}
        lineClassName="!border-indigo-400 !border-dashed"
        handleClassName="!w-3 !h-3 !bg-white !border-2 !border-indigo-600 !rounded-full shadow-md"
      />

      <Handle type="target" position={Position.Top} className="!w-2.5 !h-2.5 !bg-indigo-500" />

      <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-100 dark:border-slate-800 shrink-0">
        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
          <FolderOpen className="w-3 h-3" />
          Personal Storage Link
        </span>
        <div className="flex items-center gap-1 nodrag">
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
          <div className="p-2 rounded-lg bg-slate-100 dark:bg-slate-800 shrink-0">
            {getFileIcon()}
          </div>
          <div className="overflow-hidden">
            <h4 className="font-semibold text-xs truncate" title={fileName || 'Untitled File'}>
              {fileName || 'Untitled File'}
            </h4>
            <p className="text-[10px] text-slate-400 dark:text-slate-500 font-mono truncate" title={filePath}>
              {filePath || 'Click edit to set file path'}
            </p>
          </div>
        </div>
      )}

      <div className="nodrag flex items-center gap-1.5 shrink-0 mt-auto">
        <button
          type="button"
          onClick={handleOpen}
          className="flex-1 py-1.5 px-3 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-indigo-600 dark:text-indigo-400 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition"
        >
          <ExternalLink className="w-3.5 h-3.5" />
          {copied ? 'Path Copied!' : electronApi?.openPath ? 'Open File' : 'Copy Path'}
        </button>
        {electronApi?.showItemInFolder && filePath && (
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
