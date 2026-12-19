import React, { useState, useRef, useEffect } from 'react';
import {
  Sun, Moon, StickyNote, CheckSquare, ListChecks, Flame, FileUp, Layers,
  PenTool, BookOpen, BedDouble, Code2, Undo2, Redo2, Sparkles, ChevronDown, Plus, Trash2,
  Download, Upload, Edit2, Check, Grid3x3, Search, FolderOpen
} from 'lucide-react';
import type { Node as FlowNode } from '@xyflow/react';
import type { NodeType, Workspace } from '../types/canvas';
import type { CanvasWheelMode } from '../services/storage';
import { BrandMark } from './BrandMark';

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
  wheelMode?: CanvasWheelMode;
  onChangeWheelMode?: (mode: CanvasWheelMode) => void;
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
  wheelMode = 'zoom',
  onChangeWheelMode,
  nodes,
  onJumpToNode,
  onOpenLogsFolder,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [newSpaceName, setNewSpaceName] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const menuRef = useRef<HTMLDivElement | null>(null);
  const addMenuRef = useRef<HTMLDivElement | null>(null);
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
      if (addMenuRef.current && !addMenuRef.current.contains(e.target as Node)) {
        setAddMenuOpen(false);
      }
      if (findRef.current && !findRef.current.contains(e.target as Node)) {
        setFindOpen(false);
      }
    };
    const handleShortcut = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setAddMenuOpen(false);
        setFindOpen((prev) => {
          const next = !prev;
          if (next) {
            window.setTimeout(() => findInputRef.current?.focus(), 20);
          }
          return next;
        });
      } else if (e.key === 'Escape') {
        setAddMenuOpen(false);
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
                : n.type === 'dsa'
                  ? 'DSA Journal'
                  : n.type === 'habit'
                  ? 'Habits'
                  : n.type === 'dailyChecklist'
                    ? 'Daily To-Do List'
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

  const surfaceBarClass =
    'bg-white/95 dark:bg-[#0b1020]/95 backdrop-blur-md border border-slate-200/90 dark:border-white/[0.08] shadow-sm shadow-slate-900/5 dark:shadow-black/35';

  return (
    <header
      data-no-file-drop="true"
      className="absolute top-3 left-3 right-3 z-30 flex items-center justify-between gap-2 pointer-events-none select-none"
    >
      {/* Brand & Workspace Switcher */}
      <div className="relative pointer-events-auto shrink-0" ref={menuRef}>
        <div className={`h-11 flex items-center gap-2.5 px-2.5 rounded-xl ${surfaceBarClass}`}>
          <BrandMark className="w-7 h-7 shrink-0" />
          <div className="pr-0.5 min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="text-[13px] font-semibold tracking-[-0.02em] text-slate-900 dark:text-slate-100 leading-none">
                UR_SPACE
              </h1>
              <span
                className={`inline-flex items-center gap-1 text-[10.5px] font-medium leading-none transition-colors ${
                  saveStatus === 'error'
                    ? 'text-red-600 dark:text-red-400'
                    : saveStatus === 'recovered'
                      ? 'text-amber-600 dark:text-amber-400'
                      : saveStatus === 'saving'
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    saveStatus === 'error'
                      ? 'bg-red-500'
                      : saveStatus === 'recovered' || saveStatus === 'saving'
                        ? 'bg-amber-500'
                        : 'bg-emerald-500'
                  }`}
                />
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
              className="mt-0.5 flex items-center gap-1 text-[11px] font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 transition-colors max-w-[148px]"
              title="Switch or manage workspaces"
            >
              <span className="truncate">{activeWorkspace?.name || 'Workspace'}</span>
              <ChevronDown className="w-3 h-3 shrink-0 opacity-75" />
            </button>
          </div>
        </div>

        {/* Workspace Dropdown */}
        {menuOpen && (
          <div className="absolute left-0 mt-2 w-72 bg-white/98 dark:bg-[#0f1628]/98 backdrop-blur-xl border border-slate-200/90 dark:border-white/10 rounded-xl shadow-2xl p-2.5 text-slate-800 dark:text-slate-100 z-50">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 px-1.5 mb-1.5 tabular-nums">
              Workspaces ({workspaces.length})
            </div>

            <div className="space-y-1 max-h-52 overflow-y-auto mb-2">
              {workspaces.map((ws) => {
                const isActive = ws.id === activeWorkspaceId;
                const isEditing = editingId === ws.id;
                return (
                  <div
                    key={ws.id}
                    className={`h-8 flex items-center justify-between gap-1.5 px-2 rounded-lg text-xs transition-colors ${
                      isActive
                        ? 'bg-slate-900/5 dark:bg-white/[0.08] text-slate-950 dark:text-white font-medium'
                        : 'hover:bg-slate-100 dark:hover:bg-white/[0.05] text-slate-700 dark:text-slate-300'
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
                          className="flex-1 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-md px-1.5 py-0.5 text-xs outline-none focus:border-indigo-500"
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
                          <span className="ml-1.5 text-[10.5px] text-slate-400 tabular-nums">
                            ({ws.nodes.length})
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(ws.id);
                            setEditingName(ws.name);
                          }}
                          className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition-colors"
                          title="Rename workspace"
                        >
                          <Edit2 className="w-3 h-3" />
                        </button>
                        {workspaces.length > 1 && (
                          <button
                            type="button"
                            onClick={() => onDeleteWorkspace(ws.id)}
                            className="p-1 text-slate-400 hover:text-red-500 transition-colors"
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

            <form onSubmit={handleCreate} className="flex items-center gap-1.5 mb-2.5">
              <input
                type="text"
                placeholder="New workspace name"
                value={newSpaceName}
                onChange={(e) => setNewSpaceName(e.target.value)}
                className="flex-1 h-8 bg-slate-100/90 dark:bg-white/[0.06] border border-slate-200/80 dark:border-white/[0.08] text-xs px-2.5 rounded-lg outline-none focus:border-indigo-500"
              />
              <button
                type="submit"
                disabled={!newSpaceName.trim()}
                className="w-8 h-8 flex items-center justify-center bg-slate-900 hover:bg-slate-800 dark:bg-white dark:hover:bg-slate-200 text-white dark:text-slate-950 disabled:opacity-35 rounded-lg transition-colors"
                title="Create new blank workspace"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </form>

            <div className="border-t border-slate-200/80 dark:border-white/[0.08] pt-2 flex items-center gap-1.5">
              <button
                type="button"
                onClick={onExportBackup}
                className="flex-1 h-8 flex items-center justify-center gap-1.5 px-2 rounded-lg bg-slate-100/90 dark:bg-white/[0.06] hover:bg-slate-200/80 dark:hover:bg-white/[0.1] text-[11px] font-medium transition-colors whitespace-nowrap"
                title="Export ALL data (workspaces + viewports, journal, sleep, habits)"
              >
                <Download className="w-3 h-3 shrink-0" /> Export ALL
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex-1 h-8 flex items-center justify-center gap-1.5 px-2 rounded-lg bg-slate-100/90 dark:bg-white/[0.06] hover:bg-slate-200/80 dark:hover:bg-white/[0.1] text-[11px] font-medium transition-colors whitespace-nowrap"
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

            {onChangeWheelMode && (
              <div className="border-t border-slate-200/80 dark:border-white/[0.08] mt-2 pt-2">
                <div className="flex items-center justify-between gap-2 px-1 mb-1">
                  <span className="text-[10.5px] font-medium text-slate-500 dark:text-slate-400">
                    Mouse wheel on canvas
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-1">
                  {(
                    [
                      { value: 'zoom', label: 'Zoom' },
                      { value: 'pan', label: 'Pan' },
                    ] as const
                  ).map((opt) => {
                    const active = wheelMode === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => onChangeWheelMode(opt.value)}
                        className={`h-7 rounded-lg text-[11px] font-semibold transition ${
                          active
                            ? 'bg-indigo-600 text-white shadow-xs'
                            : 'bg-slate-100/90 dark:bg-white/[0.06] text-slate-600 dark:text-slate-300 hover:bg-slate-200/80 dark:hover:bg-white/[0.1]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {onOpenLogsFolder && (
              <div className="mt-1.5">
                <button
                  type="button"
                  onClick={() => {
                    onOpenLogsFolder();
                    setMenuOpen(false);
                  }}
                  className="w-full h-8 flex items-center justify-center gap-1.5 px-2 rounded-lg bg-slate-100/90 dark:bg-white/[0.06] hover:bg-slate-200/80 dark:hover:bg-white/[0.1] text-[11px] font-medium transition-colors"
                >
                  <FolderOpen className="w-3 h-3" /> Open log folder
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Center Toolbox & Undo/Redo */}
      <div className={`h-11 flex items-center gap-0.5 px-1.5 rounded-xl pointer-events-auto shrink-0 ${surfaceBarClass}`}>
        <button
          type="button"
          onClick={onUndo}
          disabled={!canUndo}
          className="h-8 px-2 rounded-lg flex items-center gap-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.07] hover:text-slate-950 dark:hover:text-white disabled:opacity-30 disabled:pointer-events-none text-xs font-medium transition-colors"
          title="Undo (Ctrl+Z)"
          aria-label="Undo"
        >
          <Undo2 className="w-3.5 h-3.5 stroke-[1.75]" />
          <span className="hidden min-[1400px]:inline">Undo</span>
        </button>

        <button
          type="button"
          onClick={onRedo}
          disabled={!canRedo}
          className="h-8 px-2 rounded-lg flex items-center gap-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.07] hover:text-slate-950 dark:hover:text-white disabled:opacity-30 disabled:pointer-events-none text-xs font-medium transition-colors"
          title="Redo (Ctrl+Y)"
          aria-label="Redo"
        >
          <Redo2 className="w-3.5 h-3.5 stroke-[1.75]" />
          <span className="hidden min-[1400px]:inline">Redo</span>
        </button>

        <div className="w-px h-5 bg-slate-200/90 dark:bg-white/[0.08] mx-1 shrink-0" />

        {/* + Add Dropdown (Sticky, To-Do, Habit, Pin File, Zone) */}
        <div className="relative" ref={addMenuRef}>
          <button
            type="button"
            onClick={() => setAddMenuOpen((prev) => !prev)}
            aria-expanded={addMenuOpen}
            aria-haspopup="menu"
            aria-label="Add card or zone"
            title="Add Sticky, To-Do, Habit, Pin File, or Zone"
            className={`h-8 px-2 rounded-lg flex items-center gap-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              addMenuOpen
                ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-950'
                : 'hover:bg-slate-100 dark:hover:bg-white/[0.07] text-slate-700 dark:text-slate-200 hover:text-slate-950 dark:hover:text-white'
            }`}
          >
            <Plus className="w-3.5 h-3.5 stroke-[2]" />
            <span className="hidden min-[1400px]:inline">Add</span>
            <ChevronDown className="w-3 h-3 opacity-75" />
          </button>

          {addMenuOpen && (
            <div
              role="menu"
              aria-label="Add items to canvas"
              className="absolute left-0 mt-2 w-48 bg-white/98 dark:bg-[#0f1628]/98 backdrop-blur-xl border border-slate-200/90 dark:border-white/10 rounded-xl shadow-2xl p-1.5 text-slate-800 dark:text-slate-100 z-50 space-y-0.5"
            >
              {(
                [
                  { type: 'sticky' as const, label: 'Sticky Note', icon: StickyNote, dotClass: 'bg-amber-400' },
                  { type: 'todo' as const, label: 'To-Do List', icon: CheckSquare, dotClass: 'bg-blue-400' },
                  { type: 'dailyChecklist' as const, label: 'Daily To-Do List', icon: ListChecks, dotClass: 'bg-emerald-400' },
                  { type: 'habit' as const, label: 'Habit Tracker', icon: Flame, dotClass: 'bg-orange-400' },
                  { type: 'fileLink' as const, label: 'Pin File', icon: FileUp, dotClass: '' },
                  { type: 'groupZone' as const, label: 'Group Zone', icon: Layers, dotClass: '' },
                ]
              ).map(({ type, label, icon: Icon, dotClass }) => (
                <button
                  key={type}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onAddNode(type);
                    setAddMenuOpen(false);
                  }}
                  className="w-full h-8 px-2.5 rounded-lg flex items-center justify-between gap-2 hover:bg-slate-100 dark:hover:bg-white/[0.07] text-slate-700 dark:text-slate-200 hover:text-slate-950 dark:hover:text-white text-xs font-medium transition-colors text-left"
                >
                  <span className="flex items-center gap-2">
                    <Icon className="w-3.5 h-3.5 stroke-[1.75] text-slate-500 dark:text-slate-300 shrink-0" />
                    <span>{label}</span>
                  </span>
                  {dotClass && <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotClass}`} />}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="w-px h-5 bg-slate-200/90 dark:bg-white/[0.08] mx-1 shrink-0" />

        <button
          type="button"
          onClick={onToggleSnapToGrid}
          className={`w-8 h-8 rounded-lg flex items-center justify-center transition-colors shrink-0 ${
            snapToGrid
              ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-950'
              : 'hover:bg-slate-100 dark:hover:bg-white/[0.07] text-slate-600 dark:text-slate-300'
          }`}
          title={snapToGrid ? 'Snap to Grid (20×20): On' : 'Snap to Grid (20×20): Off'}
          aria-label={snapToGrid ? 'Snap to Grid: On' : 'Snap to Grid: Off'}
        >
          <Grid3x3 className="w-3.5 h-3.5 stroke-[1.75]" />
        </button>

        <button
          type="button"
          onClick={() => onAddNode('sketch')}
          className="h-8 px-2 min-[1400px]:px-2.5 rounded-lg flex items-center gap-1.5 border border-slate-200/80 dark:border-white/[0.08] bg-slate-50/70 dark:bg-white/[0.04] hover:bg-slate-100 dark:hover:bg-white/[0.09] text-slate-700 dark:text-slate-200 text-xs font-medium transition-colors whitespace-nowrap"
          title="Add Sketch Card"
          aria-label="Add Sketch Card"
        >
          <PenTool className="w-3.5 h-3.5 stroke-[1.75] text-pink-500/80 dark:text-pink-400/85" />
          <span className="hidden min-[1400px]:inline">Sketch</span>
        </button>

        <button
          type="button"
          onClick={() => onAddNode('journal')}
          className="h-8 px-2 min-[1400px]:px-2.5 rounded-lg flex items-center gap-1.5 border border-slate-200/80 dark:border-white/[0.08] bg-slate-50/70 dark:bg-white/[0.04] hover:bg-slate-100 dark:hover:bg-white/[0.09] text-slate-700 dark:text-slate-200 text-xs font-medium transition-colors whitespace-nowrap"
          title="Add Daily Journal Dashboard"
          aria-label="Add Daily Journal Dashboard"
        >
          <BookOpen className="w-3.5 h-3.5 stroke-[1.75] text-emerald-600/85 dark:text-emerald-400/85" />
          <span className="hidden min-[1400px]:inline">Journal</span>
        </button>

        <button
          type="button"
          onClick={() => onAddNode('sleep')}
          className="h-8 px-2 min-[1400px]:px-2.5 rounded-lg flex items-center gap-1.5 border border-slate-200/80 dark:border-white/[0.08] bg-slate-50/70 dark:bg-white/[0.04] hover:bg-slate-100 dark:hover:bg-white/[0.09] text-slate-700 dark:text-slate-200 text-xs font-medium transition-colors whitespace-nowrap"
          title="Add Sleep & Energy Card"
          aria-label="Add Sleep & Energy Card"
        >
          <BedDouble className="w-3.5 h-3.5 stroke-[1.75] text-violet-600/85 dark:text-violet-400/85" />
          <span className="hidden min-[1400px]:inline">Sleep</span>
        </button>

        <button
          type="button"
          onClick={() => onAddNode('dsa')}
          className="h-8 px-2 min-[1400px]:px-2.5 rounded-lg flex items-center gap-1.5 border border-slate-200/80 dark:border-white/[0.08] bg-slate-50/70 dark:bg-white/[0.04] hover:bg-slate-100 dark:hover:bg-white/[0.09] text-slate-700 dark:text-slate-200 text-xs font-medium transition-colors whitespace-nowrap"
          title="Add DSA Journal Card"
          aria-label="Add DSA Journal Card"
        >
          <Code2 className="w-3.5 h-3.5 stroke-[1.75] text-amber-600/85 dark:text-amber-400/85" />
          <span className="hidden min-[1400px]:inline">DSA</span>
        </button>
      </div>

      {/* Right Controls: Find/Jump + Ask Gemini + Dark / Light Mode Switch */}
      <div className="pointer-events-auto shrink-0">
        <div className={`h-11 flex items-center gap-1 px-1.5 rounded-xl ${surfaceBarClass}`}>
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
                className="h-8 px-2 min-[1400px]:px-2.5 rounded-lg flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.07] hover:text-slate-950 dark:hover:text-white transition-colors"
                title="Find & jump to any Zone or Card (Ctrl+K)"
                aria-label="Find zone or card"
              >
                <Search className="w-3.5 h-3.5 stroke-[1.75] text-slate-500 dark:text-slate-400" />
                <span className="hidden min-[1400px]:inline">Find</span>
                <kbd className="hidden min-[1400px]:inline-flex items-center px-1 py-0.5 rounded bg-slate-100 dark:bg-white/[0.07] border border-slate-200/80 dark:border-white/[0.08] text-[10px] font-mono text-slate-400 leading-none">
                  Ctrl K
                </kbd>
              </button>

            {findOpen && (
              <div className="absolute right-0 mt-2.5 w-72 bg-white/98 dark:bg-[#0f1628]/98 backdrop-blur-xl border border-slate-200/90 dark:border-white/10 rounded-xl shadow-2xl p-2 text-slate-800 dark:text-slate-100 z-50">
                <div className="h-8 flex items-center gap-2 px-2 rounded-lg bg-slate-100/90 dark:bg-white/[0.06] border border-slate-200/80 dark:border-white/[0.08] mb-1.5">
                  <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <input
                    ref={findInputRef}
                    type="text"
                    value={findQuery}
                    onChange={(e) => setFindQuery(e.target.value)}
                    placeholder="Jump to zone or card"
                    className="flex-1 bg-transparent text-xs outline-none placeholder:text-slate-400"
                  />
                </div>
                <div className="max-h-64 overflow-y-auto space-y-0.5">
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
                        className="w-full h-8 flex items-center justify-between gap-2 px-2 rounded-lg hover:bg-slate-100 dark:hover:bg-white/[0.07] text-left transition-colors"
                      >
                        <span className="text-xs font-medium truncate">{item.name}</span>
                        <span className="text-[10.5px] font-medium px-1.5 py-0.5 rounded bg-slate-100 dark:bg-white/[0.07] text-slate-500 dark:text-slate-400 shrink-0">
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
            className={`h-8 px-2 min-[1400px]:px-2.5 rounded-lg flex items-center gap-1.5 text-xs font-medium transition-colors ${
              isAiOpen
                ? 'bg-slate-900 text-white dark:bg-indigo-500 dark:text-white'
                : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.07] hover:text-slate-950 dark:hover:text-white'
            }`}
            title="Ask Gemini AI Co-Pilot"
            aria-label="Ask Gemini AI Co-Pilot"
          >
            <Sparkles className="w-3.5 h-3.5 stroke-[1.75]" />
            <span className="hidden min-[1400px]:inline">Ask Gemini</span>
          </button>

          <div className="w-px h-5 bg-slate-200/90 dark:bg-white/[0.08] mx-0.5 shrink-0" />

          <button
            type="button"
            onClick={onToggleDarkMode}
            className="w-8 h-8 rounded-lg flex items-center justify-center hover:bg-slate-100 dark:hover:bg-white/[0.07] text-slate-600 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white transition-colors"
            title={darkMode ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
            aria-label={darkMode ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
          >
            {darkMode ? (
              <Sun className="w-4 h-4 stroke-[1.75]" />
            ) : (
              <Moon className="w-4 h-4 stroke-[1.75]" />
            )}
          </button>
        </div>
      </div>
    </header>
  );
};
