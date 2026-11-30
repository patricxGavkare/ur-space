import React from 'react';
import { 
  Sun, Moon, StickyNote, CheckSquare, 
  Flame, FileUp, Layers, PenTool, Undo2, Redo2, Sparkles
} from 'lucide-react';
import type { NodeType } from '../types/canvas';

interface TopBarProps {
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onAddNode: (type: NodeType) => void;
  onOpenWhiteboard: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  isAiOpen: boolean;
  onToggleAi: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  darkMode,
  onToggleDarkMode,
  onAddNode,
  onOpenWhiteboard,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  isAiOpen,
  onToggleAi,
}) => {
  return (
    <header className="absolute top-4 left-4 right-4 z-30 flex items-center justify-between pointer-events-none">
      {/* Brand & Title */}
      <div className="flex items-center gap-3 bg-white/90 dark:bg-slate-900/90 backdrop-blur-md px-4 py-2.5 rounded-2xl shadow-xl border border-slate-200/80 dark:border-slate-800 pointer-events-auto">
        <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-indigo-600 to-violet-500 flex items-center justify-center text-white font-black text-base shadow-md">
          U
        </div>
        <div>
          <h1 className="text-base font-black tracking-tight text-slate-900 dark:text-white flex items-center gap-1.5 leading-none">
            UR_SPACE
            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-indigo-100 dark:bg-indigo-950 text-indigo-600 dark:text-indigo-400">
              v1.0
            </span>
          </h1>
          <p className="text-[10px] text-slate-400 font-medium">Infinite Visual Desktop</p>
        </div>
      </div>

      {/* Center Toolbox & Undo/Redo */}
      <div className="flex items-center gap-1.5 bg-white/90 dark:bg-slate-900/90 backdrop-blur-md p-1.5 rounded-2xl shadow-xl border border-slate-200/80 dark:border-slate-800 pointer-events-auto">
        {/* Undo Button */}
        <button
          onClick={onUndo}
          disabled={!canUndo}
          className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30 disabled:pointer-events-none text-xs font-semibold transition"
          title="Undo (Ctrl+Z)"
        >
          <Undo2 className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Undo</span>
        </button>

        {/* Redo Button */}
        <button
          onClick={onRedo}
          disabled={!canRedo}
          className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30 disabled:pointer-events-none text-xs font-semibold transition"
          title="Redo (Ctrl+Y)"
        >
          <Redo2 className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Redo</span>
        </button>

        <div className="w-[1px] h-6 bg-slate-200 dark:bg-slate-800 mx-0.5" />

        {/* Node creation buttons */}
        <button
          onClick={() => onAddNode('sticky')}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl hover:bg-amber-500/10 text-amber-700 dark:text-amber-300 text-xs font-semibold transition"
          title="Add Sticky Note"
        >
          <StickyNote className="w-3.5 h-3.5 text-amber-500" />
          <span>+ Sticky</span>
        </button>

        <button
          onClick={() => onAddNode('todo')}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl hover:bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 text-xs font-semibold transition"
          title="Add To-Do List"
        >
          <CheckSquare className="w-3.5 h-3.5 text-indigo-500" />
          <span>+ To-Do</span>
        </button>

        <button
          onClick={() => onAddNode('habit')}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl hover:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-xs font-semibold transition"
          title="Add Habit Tracker"
        >
          <Flame className="w-3.5 h-3.5 text-orange-500" />
          <span>+ Habit</span>
        </button>

        <button
          onClick={() => onAddNode('fileLink')}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl hover:bg-blue-500/10 text-blue-700 dark:text-blue-300 text-xs font-semibold transition"
          title="Link Local PDF or Word Document"
        >
          <FileUp className="w-3.5 h-3.5 text-blue-500" />
          <span>+ Pin File</span>
        </button>

        <button
          onClick={() => onAddNode('groupZone')}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl hover:bg-purple-500/10 text-purple-700 dark:text-purple-300 text-xs font-semibold transition"
          title="Add College Year / Semester Group Zone"
        >
          <Layers className="w-3.5 h-3.5 text-purple-500" />
          <span>+ Zone</span>
        </button>

        <div className="w-[1px] h-6 bg-slate-200 dark:bg-slate-800 mx-0.5" />

        {/* Excalidraw Whiteboard button */}
        <button
          onClick={onOpenWhiteboard}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 text-indigo-600 dark:text-indigo-400 text-xs font-semibold transition"
          title="Open Excalidraw / Sketch Pad"
        >
          <PenTool className="w-3.5 h-3.5" />
          <span>Excalidraw</span>
        </button>
      </div>

      {/* Right Controls: Ask Gemini + Dark / Light Mode Switch */}
      <div className="flex items-center gap-2 pointer-events-auto">
        <button
          onClick={onToggleAi}
          className={`flex items-center gap-2 px-3.5 py-2 rounded-2xl shadow-xl border text-xs font-semibold backdrop-blur-md transition-all duration-200 hover:scale-105 active:scale-95 ${
            isAiOpen 
              ? 'bg-gradient-to-r from-indigo-600 via-purple-600 to-indigo-700 text-white border-indigo-400/50 shadow-indigo-500/30 ring-2 ring-indigo-400/50' 
              : 'bg-white/90 dark:bg-slate-900/90 text-slate-800 dark:text-slate-100 border-slate-200/80 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
          title="Ask Gemini AI Co-Pilot"
        >
          <Sparkles className="w-3.5 h-3.5 text-amber-400 animate-pulse" />
          <span>Ask Gemini</span>
        </button>

        <div className="bg-white/90 dark:bg-slate-900/90 backdrop-blur-md p-1.5 rounded-2xl shadow-xl border border-slate-200/80 dark:border-slate-800 flex items-center">
          <button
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
