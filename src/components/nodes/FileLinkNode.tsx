import React, { useState } from 'react';
import { Handle, Position, NodeResizer, type NodeProps } from '@xyflow/react';
import { FileText, FileCode, File, Image, ExternalLink, FolderOpen, Trash2, Edit3, Check } from 'lucide-react';
import type { FileLinkData } from '../../types/canvas';

export const FileLinkNode: React.FC<NodeProps> = ({ id, data, selected }) => {
  const nodeData = data as unknown as FileLinkData & { 
    onDelete?: (id: string) => void; 
    onUpdate?: (id: string, patch: Partial<FileLinkData>) => void;
    onActivity?: (action: string) => void;
  };

  const [fileName, setFileName] = useState(nodeData.fileName || 'DataStructures_Unit2.pdf');
  const [filePath, setFilePath] = useState(nodeData.filePath || 'D:/College/2nd_Year/DS/Unit2.pdf');
  const [fileType, setFileType] = useState<FileLinkData['fileType']>(nodeData.fileType || 'pdf');
  const [isEditing, setIsEditing] = useState(false);
  const [copied, setCopied] = useState(false);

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
    const electronApi = (window as unknown as { electron?: { selectFile: () => Promise<{ fileName: string; filePath: string; fileType: FileLinkData['fileType'] } | null> } }).electron;
    if (electronApi?.selectFile) {
      const selected = await electronApi.selectFile();
      if (selected) {
        setFileName(selected.fileName);
        setFilePath(selected.filePath);
        setFileType(selected.fileType);
        nodeData.onUpdate?.(id, { 
          fileName: selected.fileName, 
          filePath: selected.filePath, 
          fileType: selected.fileType 
        });
        nodeData.onActivity?.(`Pinned new file from PC: "${selected.fileName}"`);
      }
    }
  };

  const handleOpen = () => {
    nodeData.onActivity?.(`Clicked to open file: "${fileName}"`);
    const electronApi = (window as unknown as { electron?: { openPath: (p: string) => Promise<{ success: boolean; error?: string }> } }).electron;
    if (electronApi?.openPath) {
      electronApi.openPath(filePath);
    } else {
      navigator.clipboard.writeText(filePath);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const saveDetails = () => {
    setIsEditing(false);
    nodeData.onUpdate?.(id, { fileName, filePath, fileType });
  };

  return (
    <div className={`bg-white dark:bg-slate-900 border-2 border-slate-200 dark:border-slate-700/80 rounded-2xl shadow-xl p-3.5 w-full h-full min-w-[240px] min-h-[160px] flex flex-col text-slate-800 dark:text-slate-100 transition-all hover:border-indigo-400 ${selected ? 'ring-2 ring-indigo-500/80 shadow-2xl' : ''}`}>
      <NodeResizer
        minWidth={220}
        minHeight={150}
        isVisible={selected}
        lineClassName="!border-indigo-400 !border-dashed"
        handleClassName="!w-3 !h-3 !bg-white !border-2 !border-indigo-600 !rounded-full shadow-md"
      />

      <Handle type="target" position={Position.Top} className="!w-2.5 !h-2.5 !bg-indigo-500" />
      
      {/* Header */}
      <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-100 dark:border-slate-800 shrink-0">
        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
          <FolderOpen className="w-3 h-3" />
          Personal Storage Link
        </span>
        <div className="flex items-center gap-1">
          <button
            onClick={() => setIsEditing(!isEditing)}
            className="p-1 hover:bg-slate-100 dark:hover:bg-slate-800 rounded text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition"
            title="Edit file details"
          >
            <Edit3 className="w-3 h-3" />
          </button>
          <button
            onClick={() => nodeData.onDelete?.(id)}
            className="p-1 hover:bg-red-500/10 text-red-500 rounded transition"
            title="Remove pin"
          >
            <Trash2 className="w-3 h-3" />
          </button>
        </div>
      </div>

      {isEditing ? (
        <div className="space-y-2 mb-2 text-xs flex-1 overflow-y-auto">
          <div>
            <label className="text-[10px] text-slate-400">File Name</label>
            <input
              type="text"
              value={fileName}
              onChange={(e) => setFileName(e.target.value)}
              className="w-full p-1 bg-slate-100 dark:bg-slate-800 rounded outline-none"
            />
          </div>
          <div>
            <div className="flex items-center justify-between">
              <label className="text-[10px] text-slate-400">Full File Path on PC</label>
              <button
                type="button"
                onClick={handlePickFile}
                className="text-[10px] text-indigo-400 hover:text-indigo-300 font-semibold"
              >
                Browse PC...
              </button>
            </div>
            <input
              type="text"
              value={filePath}
              onChange={(e) => setFilePath(e.target.value)}
              className="w-full p-1 bg-slate-100 dark:bg-slate-800 rounded outline-none font-mono text-[10px]"
            />
          </div>
          <div>
            <label className="text-[10px] text-slate-400">Type</label>
            <select
              value={fileType}
              onChange={(e) => setFileType(e.target.value as FileLinkData['fileType'])}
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
            onClick={saveDetails}
            className="w-full py-1 bg-indigo-600 hover:bg-indigo-700 text-white rounded font-medium text-xs flex items-center justify-center gap-1"
          >
            <Check className="w-3 h-3" /> Save Changes
          </button>
        </div>
      ) : (
        <div className="flex items-center gap-3 mb-3 flex-1">
          <div className="p-2 rounded-lg bg-slate-100 dark:bg-slate-800 shrink-0">
            {getFileIcon()}
          </div>
          <div className="overflow-hidden">
            <h4 className="font-semibold text-xs truncate" title={fileName}>
              {fileName}
            </h4>
            <p className="text-[10px] text-slate-400 dark:text-slate-500 font-mono truncate" title={filePath}>
              {filePath}
            </p>
          </div>
        </div>
      )}

      {/* Action button */}
      <button
        onClick={handleOpen}
        className="w-full py-1.5 px-3 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-indigo-600 dark:text-indigo-400 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition active:scale-98 shrink-0 mt-auto"
      >
        <ExternalLink className="w-3.5 h-3.5" />
        {copied ? 'Path Copied to Clipboard!' : 'Open / Locate File'}
      </button>

      <Handle type="source" position={Position.Bottom} className="!w-2.5 !h-2.5 !bg-indigo-500" />
    </div>
  );
};
