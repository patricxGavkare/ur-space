import React, { useState, useRef, useEffect } from 'react';
import {
  Sun, Moon, StickyNote, CheckSquare, Flame, FileUp, Layers,
  PenTool, BookOpen, BedDouble, Undo2, Redo2, Sparkles, ChevronDown, Plus, Trash2,
  Download, Upload, Edit2, Check, Grid3x3, Search, FolderOpen
} from 'lucide-react';
import type { Node as FlowNode } from '@xyflow/react';
import type { NodeType, Workspace } from '../types/canvas';

interface TopBarProps {
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onAddNode: (type: NodeType) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  isAiOpen: boolean;
  onToggleAi: () => void;
  workspaces: Workspace[];
  activeWorkspaceId: string;
  onSelectWorkspace: (id: string) => void;
  onCreateWorkspace: (name: string, withStarter: boolean) => void;
  onRenameWorkspace: (id: string, name: string) => void;
  onDeleteWorkspace: (id: string) => void;
  onExportBackup: () => void;
  onImportBackup: (file: File) => void;
  saveStatus: 'saved' | 'saving' | 'error' | 'recovered';
  snapToGrid: boolean;
  onToggleSnapToGrid: () => void;
  nodes: FlowNode[];
  onJumpToNode: (nodeId: string) => void;
  onOpenLogsFolder?: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  darkMode,
  onToggleDarkMode,
  onAddNode,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  isAiOpen,
  onToggleAi,
  workspaces,
  activeWorkspaceId,
  onSelectWorkspace,
  onCreateWorkspace,
  onRenameWorkspace,
  onDeleteWorkspace,
  onExportBackup,
  onImportBackup,
  saveStatus,
  snapToGrid,
  onToggleSnapToGrid,
  nodes,
  onJumpToNode,
  onOpenLogsFolder,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [newSpaceName, setNewSpaceName] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const menuRef = useRef<HTMLDivElement | null>(null);
  const findRef = useRef<HTMLDivElement | null>(null);
  const findInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const activeWorkspace = workspaces.find((w) => w.id === activeWorkspaceId) || workspaces[0];

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
        setEditingId(null);
      }
      if (findRef.current && !findRef.current.contains(e.target as Node)) {
        setFindOpen(false);
      }
    };
    const handleShortcut = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setFindOpen((prev) => {
          const next = !prev;
          if (next) {
            window.setTimeout(() => findInputRef.current?.focus(), 20);
          }
          return next;
        });
      } else if (e.key === 'Escape') {
        setFindOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleShortcut);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleShortcut);
    };
  }, []);

  const nodeSearchItems = nodes
    .map((n) => {
      const d = (n.data || {}) as Record<string, unknown>;
      const rawName = String(d.label || d.title || d.fileName || '').trim();
      const name = rawName || (n.type === 'groupZone' ? 'Untitled Zone' : String(n.type || 'Card'));
      const typeLabel =
        n.type === 'groupZone'
          ? n.parentId
            ? 'Sub-zone'
            : 'Zone'
          : n.type === 'fileLink'
            ? 'Pinned File'
            : n.type === 'journal'
              ? 'Journal'
              : n.type === 'sleep'
                ? 'Sleep'
                : n.type === 'habit'
                  ? 'Habits'
                  : n.type === 'todo'
                    ? 'To-Do'
                    : n.type === 'sketch'
                      ? 'Sketch'
                      : 'Sticky Note';
      return { id: n.id, type: n.type || 'sticky', name, typeLabel, isZone: n.type === 'groupZone' };
    })
    .filter((item) => {
      const q = findQuery.trim().toLowerCase();
      if (!q) return true;
      return item.name.toLowerCase().includes(q) || item.typeLabel.toLowerCase().includes(q);
    })
    .sort((a, b) => Number(b.isZone) - Number(a.isZone));

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newSpaceName.trim();
    if (!trimmed) return;
    onCreateWorkspace(trimmed, false);
    setNewSpaceName('');
    setMenuOpen(false);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onImportBackup(file);
      e.target.value = '';
      setMenuOpen(false);
    }
  };

  return (
    <header className="absolute top-4 left-4 right-4 z-30 flex items-center justify-between gap-2 pointer-events-none">
      {/* Brand & Workspace Switcher */}
      <div className="relative pointer-events-auto" ref={menuRef}>
        <div className="flex items-center gap-2.5 bg-white/90 dark:bg-slate-900/90 backdrop-blur-md px-3.5 py-2 rounded-2xl shadow-xl border border-slate-200/80 dark:border-slate-800">
          <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-indigo-600 to-violet-500 flex items-center justify-center text-white font-black text-base shadow-md shrink-0">
            U
          </div>
          <div className="pr-1">
            <div className="flex items-center gap-2">
              <h1 className="text-sm font-black tracking-tight text-slate-900 dark:text-white leading-none">
                UR_SPACE
              </h1>
              <span
                className={`text-[9px] font-semibold px-1.5 py-0.5 rounded-full transition-colors ${
                  saveStatus === 'error'
                    ? 'bg-red-100 text-red-700 dark:bg-red-950/70 dark:text-red-300'
                    : saveStatus === 'recovered'
                      ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300'
                      : saveStatus === 'saving'
                        ? 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                        : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400'
                }`}
              >
                {saveStatus === 'error'
                  ? 'Save Error'
                  : saveStatus === 'recovered'
                    ? 'Recovered from backup, not saved yet'
                    : saveStatus === 'saving'
                      ? 'Saving...'
                      : 'Saved'}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setMenuOpen((prev) => !prev)}
              className="mt-0.5 flex items-center gap-1 text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 hover:underline max-w-[140px]"
              title="Switch or manage workspaces"
            >
              <span className="truncate">{activeWorkspace?.name || 'Workspace'}</span>
              <ChevronDown className="w-3 h-3 shrink-0" />
            </button>
          </div>
        </div>

        {/* Workspace Dropdown */}
        {menuOpen && (
          <div className="absolute left-0 mt-2 w-72 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl p-3 text-slate-800 dark:text-slate-100 z-50">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 px-1 mb-2">
              Workspaces ({workspaces.length})
            </div>

            <div className="space-y-1 max-h-52 overflow-y-auto mb-2.5">
              {workspaces.map((ws) => {
                const isActive = ws.id === activeWorkspaceId;
                const isEditing = editingId === ws.id;
                return (
                  <div
                    key={ws.id}
                    className={`flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-xl text-xs transition ${
                      isActive
                        ? 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 font-semibold'
                        : 'hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {isEditing ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          if (editingName.trim()) {
                            onRenameWorkspace(ws.id, editingName.trim());
                          }
                          setEditingId(null);
                        }}
                        className="flex items-center gap-1 flex-1"
                      >
                        <input
                          type="text"
                          value={editingName}
                          autoFocus
                          onChange={(e) => setEditingName(e.target.value)}
                          className="flex-1 bg-white dark:bg-slate-800 border border-indigo-400 rounded px-1.5 py-0.5 text-xs outline-none"
                        />
                        <button type="submit" className="p-1 text-emerald-500">
                          <Check className="w-3.5 h-3.5" />
                        </button>
                      </form>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            onSelectWorkspace(ws.id);
                            setMenuOpen(false);
                          }}
                          className="flex-1 text-left truncate"
                        >
                          {ws.name}
                          <span className="ml-1.5 text-[10px] opacity-50">
                            ({ws.nodes.length})
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(ws.id);
                            setEditingName(ws.name);
                          }}
                          className="p-1 opacity-60 hover:opacity-100"
                          title="Rename workspace"
                        >
                          <Edit2 className="w-3 h-3" />
                        </button>
                        {workspaces.length > 1 && (
                          <button
                            type="button"
                            onClick={() => onDeleteWorkspace(ws.id)}
                            className="p-1 text-red-500 opacity-60 hover:opacity-100"
                            title="Delete workspace"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                      </>
                    )}
                  </div>
                );
              })}
            </div>

            <form onSubmit={handleCreate} className="flex items-center gap-1.5 mb-3">
              <input
                type="text"
                placeholder="New workspace name..."
                value={newSpaceName}
                onChange={(e) => setNewSpaceName(e.target.value)}
                className="flex-1 bg-slate-100 dark:bg-slate-800 text-xs px-2.5 py-1.5 rounded-lg outline-none focus:ring-1 focus:ring-indigo-500"
              />
              <button
                type="submit"
                disabled={!newSpaceName.trim()}
                className="p-1.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-white rounded-lg transition"
                title="Create new blank workspace"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </form>

            <div className="border-t border-slate-200 dark:border-slate-800 pt-2 flex items-center gap-1.5">
              <button
                type="button"
                onClick={onExportBackup}
                className="flex-1 flex items-center justify-center gap-1 py-1.5 px-2 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[11px] font-semibold transition whitespace-nowrap"
                title="Export ALL data (workspaces + viewports, journal, sleep, habits)"
              >
                <Download className="w-3 h-3 shrink-0" /> Export ALL
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex-1 flex items-center justify-center gap-1 py-1.5 px-2 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[11px] font-semibold transition whitespace-nowrap"
                title="Validate, safety-backup current data, and restore ALL data"
              >
                <Upload className="w-3 h-3 shrink-0" /> Import ALL
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,application/json"
                onChange={handleFileChange}
                className="hidden"
              />
            </div>

            {onOpenLogsFolder && (
              <div className="mt-1.5">
                <button
                  type="button"
                  onClick={() => {
                    onOpenLogsFolder();
                    setMenuOpen(false);
                  }}
                  className="w-full flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[11px] font-semibold transition"
                >
                  <FolderOpen className="w-3 h-3" /> Open log folder
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Center Toolbox & Undo/Redo */}
      <div className="flex items-center gap-1 bg-white/90 dark:bg-slate-900/90 backdrop-blur-md p-1.5 rounded-2xl shadow-xl border border-slate-200/80 dark:border-slate-800 pointer-events-auto overflow-x-auto max-w-full">
        <button
          type="button"
          onClick={onUndo}
          disabled={!canUndo}
          className="flex items-center gap-1 px-2 py-1.5 rounded-xl text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30 disabled:pointer-events-none text-xs font-semibold transition"
          title="Undo (Ctrl+Z)"
        >
          <Undo2 className="w-3.5 h-3.5" />
          <span className="hidden lg:inline">Undo</span>
        </button>

        <button
          type="button"
          onClick={onRedo}
          disabled={!canRedo}
          className="flex items-center gap-1 px-2 py-1.5 rounded-xl text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30 disabled:pointer-events-none text-xs font-semibold transition"
          title="Redo (Ctrl+Y)"
        >
          <Redo2 className="w-3.5 h-3.5" />
          <span className="hidden lg:inline">Redo</span>
        </button>

        <div className="w-[1px] h-6 bg-slate-200 dark:bg-slate-800 mx-0.5" />

        <button
          type="button"
          onClick={() => onAddNode('sticky')}
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl hover:bg-amber-500/10 text-amber-700 dark:text-amber-300 text-xs font-semibold transition whitespace-nowrap"
          title="Add Sticky Note"
        >
          <StickyNote className="w-3.5 h-3.5 text-amber-500" />
          <span>+ Sticky</span>
        </button>

        <button
          type="button"
          onClick={() => onAddNode('todo')}
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl hover:bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 text-xs font-semibold transition whitespace-nowrap"
          title="Add To-Do List"
        >
          <CheckSquare className="w-3.5 h-3.5 text-indigo-500" />
          <span>+ To-Do</span>
        </button>

        <button
          type="button"
          onClick={() => onAddNode('habit')}
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl hover:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-xs font-semibold transition whitespace-nowrap"
          title="Add Habit Tracker"
        >
          <Flame className="w-3.5 h-3.5 text-orange-500" />
          <span>+ Habit</span>
        </button>

        <button
          type="button"
          onClick={() => onAddNode('fileLink')}
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl hover:bg-blue-500/10 text-blue-700 dark:text-blue-300 text-xs font-semibold transition whitespace-nowrap"
          title="Link Local PDF or Word Document"
        >
          <FileUp className="w-3.5 h-3.5 text-blue-500" />
          <span>+ Pin File</span>
        </button>

        <button
          type="button"
          onClick={() => onAddNode('groupZone')}
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl hover:bg-purple-500/10 text-purple-700 dark:text-purple-300 text-xs font-semibold transition whitespace-nowrap"
          title="Add Group Zone"
        >
          <Layers className="w-3.5 h-3.5 text-purple-500" />
          <span>+ Zone</span>
        </button>

        <div className="w-[1px] h-6 bg-slate-200 dark:bg-slate-800 mx-0.5" />

        <button
          type="button"
          onClick={onToggleSnapToGrid}
          className={`flex items-center gap-1 px-2 py-1.5 rounded-xl text-xs font-semibold transition whitespace-nowrap ${
            snapToGrid
              ? 'bg-indigo-600 text-white shadow-sm'
              : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300'
          }`}
          title={snapToGrid ? 'Snap to Grid (20×20): On' : 'Snap to Grid (20×20): Off'}
        >
          <Grid3x3 className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={() => onAddNode('sketch')}
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 text-indigo-600 dark:text-indigo-400 text-xs font-semibold transition whitespace-nowrap"
          title="Add Sketch Card"
        >
          <PenTool className="w-3.5 h-3.5" />
          <span>Sketch</span>
        </button>

        <button
          type="button"
          onClick={() => onAddNode('journal')}
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300 text-xs font-semibold transition whitespace-nowrap"
          title="Add Daily Journal Dashboard"
        >
          <BookOpen className="w-3.5 h-3.5" />
          <span>Journal</span>
        </button>

        <button
          type="button"
          onClick={() => onAddNode('sleep')}
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-violet-50 dark:bg-violet-950/50 hover:bg-violet-100 dark:hover:bg-violet-900/60 text-violet-700 dark:text-violet-300 text-xs font-semibold transition whitespace-nowrap"
          title="Add Sleep & Energy Card"
        >
          <BedDouble className="w-3.5 h-3.5" />
          <span>Sleep</span>
        </button>
      </div>

      {/* Right Controls: Find/Jump + Ask Gemini + Dark / Light Mode Switch */}
      <div className="flex items-center gap-2 pointer-events-auto shrink-0">
        <div ref={findRef} className="relative">
          <button
            type="button"
            onClick={() => {
              setFindOpen((o) => {
                const next = !o;
                if (next) window.setTimeout(() => findInputRef.current?.focus(), 20);
                return next;
              });
            }}
            className="flex items-center gap-1.5 px-3 py-2 rounded-2xl shadow-xl border text-xs font-semibold backdrop-blur-md transition bg-white/90 dark:bg-slate-900/90 text-slate-800 dark:text-slate-100 border-slate-200/80 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800"
            title="Find & jump to any Zone or Card (Ctrl+K)"
          >
            <Search className="w-3.5 h-3.5 text-indigo-500" />
            <span className="hidden sm:inline">Find</span>
          </button>

          {findOpen && (
            <div className="absolute right-0 mt-2 w-72 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl p-2.5 text-slate-800 dark:text-slate-100 z-50">
              <div className="flex items-center gap-1.5 px-2 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 mb-2">
                <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <input
                  ref={findInputRef}
                  type="text"
                  value={findQuery}
                  onChange={(e) => setFindQuery(e.target.value)}
                  placeholder="Jump to zone or card..."
                  className="flex-1 bg-transparent text-xs outline-none placeholder:text-slate-400"
                />
              </div>
              <div className="max-h-64 overflow-y-auto space-y-1">
                {nodeSearchItems.length === 0 ? (
                  <p className="text-[11px] text-slate-400 text-center py-3">No matching items</p>
                ) : (
                  nodeSearchItems.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        onJumpToNode(item.id);
                        setFindOpen(false);
                      }}
                      className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl hover:bg-indigo-50 dark:hover:bg-indigo-950/50 text-left transition"
                    >
                      <span className="text-xs font-medium truncate">{item.name}</span>
                      <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-300 shrink-0">
                        {item.typeLabel}
                      </span>
                    </button>
                  ))
                )}
              </div>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={onToggleAi}
          className={`flex items-center gap-2 px-3.5 py-2 rounded-2xl shadow-xl border text-xs font-semibold backdrop-blur-md transition-all duration-200 hover:scale-105 active:scale-95 ${
            isAiOpen
              ? 'bg-gradient-to-r from-indigo-600 via-purple-600 to-indigo-700 text-white border-indigo-400/50 shadow-indigo-500/30 ring-2 ring-indigo-400/50'
              : 'bg-white/90 dark:bg-slate-900/90 text-slate-800 dark:text-slate-100 border-slate-200/80 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
          title="Ask Gemini AI Co-Pilot"
        >
          <Sparkles className="w-3.5 h-3.5 text-amber-400" />
          <span>Ask Gemini</span>
        </button>

        <div className="bg-white/90 dark:bg-slate-900/90 backdrop-blur-md p-1.5 rounded-2xl shadow-xl border border-slate-200/80 dark:border-slate-800 flex items-center">
          <button
            type="button"
            onClick={onToggleDarkMode}
            className="p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 transition"
            title={darkMode ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
          >
            {darkMode ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-indigo-600" />}
          </button>
        </div>
      </div>
    </header>
  );
};
