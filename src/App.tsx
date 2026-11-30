import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { 
  ReactFlow, 
  Background, 
  Controls, 
  MiniMap, 
  useNodesState, 
  useEdgesState, 
  addEdge, 
  type Connection, 
  type Edge, 
  type Node,
  BackgroundVariant,
  useReactFlow,
  ReactFlowProvider
} from '@xyflow/react';
import { AlertTriangle, Trash2 } from 'lucide-react';

import { TopBar } from './components/TopBar';
import { StickyNoteNode } from './components/nodes/StickyNoteNode';
import { TodoListNode } from './components/nodes/TodoListNode';
import { HabitTrackerNode } from './components/nodes/HabitTrackerNode';
import { FileLinkNode } from './components/nodes/FileLinkNode';
import { GroupZoneNode } from './components/nodes/GroupZoneNode';
import { WhiteboardModal } from './components/WhiteboardModal';
import { AiAssistant } from './components/AiAssistant';
import type { NodeType, ActivityLog } from './types/canvas';

const STORAGE_KEY_NODES = 'ur_space_nodes_v2';
const STORAGE_KEY_EDGES = 'ur_space_edges_v2';
const STORAGE_KEY_LOGS = 'ur_space_logs_v1';
const STORAGE_KEY_THEME = 'ur_space_dark_mode';

const loadSavedNodes = (): Node[] => {
  try {
    const saved = localStorage.getItem(STORAGE_KEY_NODES);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed;
      }
    }
  } catch (e) {
    console.warn('Failed to load saved nodes', e);
  }
  return initialDefaultNodes;
};

const loadSavedEdges = (): Edge[] => {
  try {
    const saved = localStorage.getItem(STORAGE_KEY_EDGES);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch (e) {
    console.warn('Failed to load saved edges', e);
  }
  return [];
};

const initialDefaultNodes: Node[] = [
  {
    id: 'zone-2nd-year',
    type: 'groupZone',
    position: { x: 50, y: 100 },
    data: { label: '2nd Year', color: '#6366f1' },
    style: { zIndex: -1, width: 600, height: 420 }
  },
  {
    id: 'sticky-notes',
    type: 'sticky',
    position: { x: 80, y: 180 },
    data: {
      title: 'Operating Systems Formulas',
      content: 'CPU Scheduling:\n• Round Robin (Time quantum = 2ms)\n• Shortest Job First\n• Banker\'s Algorithm for Deadlock',
      color: 'yellow'
    }
  },
  {
    id: 'todo-list',
    type: 'todo',
    position: { x: 380, y: 180 },
    data: {
      title: 'Semester 4 To-Dos',
      items: [
        { id: '1', text: 'Submit Computer Networks Lab', completed: true },
        { id: '2', text: 'Prepare presentation for DBMS project', completed: false },
        { id: '3', text: 'Download past year exam papers', completed: false },
      ]
    }
  },
  {
    id: 'file-pdf-1',
    type: 'fileLink',
    position: { x: 80, y: 440 },
    data: {
      fileName: 'Database_Normalization.pdf',
      filePath: 'D:/College/2nd_Year/DBMS/Normalization.pdf',
      fileType: 'pdf'
    }
  },
  {
    id: 'habit-tracker',
    type: 'habit',
    position: { x: 740, y: 120 },
    data: {
      title: 'Personal Habit Tracker',
      habits: [
        { id: 'h1', name: 'DSA / LeetCode (2 Qs)', days: {}, streak: 3 },
        { id: 'h2', name: 'Exercise / Gym (45m)', days: {}, streak: 2 },
        { id: 'h3', name: 'Read Book / Tech Paper', days: {}, streak: 1 }
      ]
    }
  }
];

function CanvasApp() {
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    const saved = localStorage.getItem(STORAGE_KEY_THEME);
    return saved !== null ? JSON.parse(saved) : true;
  });

  const [activityLogs, setActivityLogs] = useState<ActivityLog[]>(() => {
    const saved = localStorage.getItem(STORAGE_KEY_LOGS);
    return saved ? JSON.parse(saved) : [
      { id: 'init', timestamp: 'Initial setup', action: 'Welcome to UR_SPACE workspace!' }
    ];
  });

  const [isWhiteboardOpen, setIsWhiteboardOpen] = useState(false);
  const [isAiOpen, setIsAiOpen] = useState(false);

  // React Flow setup with auto-restore from disk
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>(loadSavedNodes());
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>(loadSavedEdges());
  const { setCenter } = useReactFlow();

  // Auto-save nodes to localStorage whenever moved, edited, or added
  useEffect(() => {
    if (nodes.length > 0) {
      localStorage.setItem(STORAGE_KEY_NODES, JSON.stringify(nodes));
    }
  }, [nodes]);

  // Auto-save edges to localStorage
  useEffect(() => {
    localStorage.setItem(STORAGE_KEY_EDGES, JSON.stringify(edges));
  }, [edges]);

  // Undo / Redo History Stacks
  const [past, setPast] = useState<Node[][]>([]);
  const [future, setFuture] = useState<Node[][]>([]);

  // Delete Confirmation State
  const [nodeToDelete, setNodeToDelete] = useState<Node | null>(null);

  // Push history snapshot before mutating
  const pushSnapshot = useCallback((currentNodes: Node[]) => {
    setPast(prev => [...prev.slice(-30), currentNodes]);
    setFuture([]);
  }, []);

  // Undo handler (Ctrl+Z)
  const handleUndo = useCallback(() => {
    if (past.length === 0) return;
    const previous = past[past.length - 1];
    const newPast = past.slice(0, past.length - 1);
    setFuture(prevFuture => [nodes, ...prevFuture]);
    setNodes(previous);
    setPast(newPast);
  }, [past, nodes, setNodes]);

  // Redo handler (Ctrl+Y)
  const handleRedo = useCallback(() => {
    if (future.length === 0) return;
    const next = future[0];
    const newFuture = future.slice(1);
    setPast(prevPast => [...prevPast, nodes]);
    setNodes(next);
    setFuture(newFuture);
  }, [future, nodes, setNodes]);

  // Global Keyboard Shortcuts (Ctrl+Z and Ctrl+Y)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Don't intercept if user is typing inside an input or textarea
      const target = e.target as HTMLElement;
      if (target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA') {
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          handleRedo();
        } else {
          handleUndo();
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleUndo, handleRedo]);

  // Dark mode effect on <html>
  useEffect(() => {
    if (darkMode) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
    localStorage.setItem(STORAGE_KEY_THEME, JSON.stringify(darkMode));
  }, [darkMode]);

  // Log activity helper
  const logActivity = useCallback((action: string) => {
    const newLog: ActivityLog = {
      id: Date.now().toString(),
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      action
    };
    setActivityLogs(prev => {
      const updated = [...prev, newLog];
      localStorage.setItem(STORAGE_KEY_LOGS, JSON.stringify(updated));
      return updated;
    });
  }, []);

  // Request Delete with Confirmation Modal
  const requestDeleteNode = useCallback((nodeId: string) => {
    const target = nodes.find(n => n.id === nodeId);
    if (target) {
      setNodeToDelete(target);
    }
  }, [nodes]);

  // Confirm Delete
  const confirmDelete = useCallback(() => {
    if (!nodeToDelete) return;
    pushSnapshot(nodes);
    setNodes(nds => nds.filter(n => n.id !== nodeToDelete.id));
    const d = nodeToDelete.data as Record<string, unknown>;
    const label = String(d.title || d.label || d.fileName || 'card');
    logActivity(`Deleted card: "${label}" (Press Ctrl+Z to undo)`);
    setNodeToDelete(null);
  }, [nodeToDelete, nodes, pushSnapshot, setNodes, logActivity]);

  // Cancel Delete
  const cancelDelete = useCallback(() => {
    setNodeToDelete(null);
  }, []);

  // Node data update handler
  const handleUpdateNode = useCallback((nodeId: string, patch: Record<string, unknown>) => {
    setNodes(nds => nds.map(n => {
      if (n.id === nodeId) {
        return {
          ...n,
          data: { ...n.data, ...patch }
        };
      }
      return n;
    }));
  }, [setNodes]);

  // Register node types with callbacks
  const nodeTypes = useMemo(() => ({
    sticky: (props: any) => (
      <StickyNoteNode 
        {...props} 
        data={{ ...props.data, onDelete: requestDeleteNode, onUpdate: handleUpdateNode, onActivity: logActivity }} 
      />
    ),
    todo: (props: any) => (
      <TodoListNode 
        {...props} 
        data={{ ...props.data, onDelete: requestDeleteNode, onUpdate: handleUpdateNode, onActivity: logActivity }} 
      />
    ),
    habit: (props: any) => (
      <HabitTrackerNode 
        {...props} 
        data={{ ...props.data, onDelete: requestDeleteNode, onUpdate: handleUpdateNode, onActivity: logActivity }} 
      />
    ),
    fileLink: (props: any) => (
      <FileLinkNode 
        {...props} 
        data={{ ...props.data, onDelete: requestDeleteNode, onUpdate: handleUpdateNode, onActivity: logActivity }} 
      />
    ),
    groupZone: (props: any) => (
      <GroupZoneNode 
        {...props} 
        data={{ ...props.data, onDelete: requestDeleteNode, onUpdate: handleUpdateNode }} 
      />
    ),
  }), [requestDeleteNode, handleUpdateNode, logActivity]);

  // Handle adding new node
  const handleAddNode = (type: NodeType) => {
    pushSnapshot(nodes);
    const id = `${type}-${Date.now()}`;
    const offset = Math.floor(Math.random() * 100);
    const position = { x: 250 + offset, y: 200 + offset };

    let newNode: Node;

    switch (type) {
      case 'sticky':
        newNode = {
          id,
          type: 'sticky',
          position,
          data: { title: 'Quick Note', content: '', color: 'yellow' }
        };
        logActivity('Added new Sticky Note');
        break;
      case 'todo':
        newNode = {
          id,
          type: 'todo',
          position,
          data: { title: 'New Task List', items: [{ id: '1', text: 'First task', completed: false }] }
        };
        logActivity('Added new To-Do List');
        break;
      case 'habit':
        newNode = {
          id,
          type: 'habit',
          position,
          data: { title: 'Habit Tracker', habits: [{ id: '1', name: 'New Daily Habit', days: {}, streak: 0 }] }
        };
        logActivity('Added new Habit Tracker');
        break;
      case 'fileLink':
        newNode = {
          id,
          type: 'fileLink',
          position,
          data: { fileName: 'NewDocument.pdf', filePath: 'C:/Users/Documents/NewDocument.pdf', fileType: 'pdf' }
        };
        logActivity('Added new File Link shortcut');
        break;
      case 'groupZone':
        newNode = {
          id,
          type: 'groupZone',
          position,
          data: { label: 'New College Zone', color: '#6366f1' },
          style: { zIndex: -1, width: 500, height: 400 }
        };
        logActivity('Created new College/Semester Zone');
        break;
      default:
        return;
    }

    setNodes(nds => [...nds, newNode]);
  };

  // Auto-Generating Exam Workspace via Gemini / AI
  const handleAutoGenerateBoard = useCallback((_topic: string) => {
    pushSnapshot(nodes);
    const startX = 1350;
    const startY = 100;
    
    const newZone: Node = {
      id: `zone-exam-${Date.now()}`,
      type: 'groupZone',
      position: { x: startX, y: startY },
      data: { label: 'Exam Prep Sprint (Unit 1 to 4)', color: '#8b5cf6' },
      style: { zIndex: -1, width: 640, height: 500 }
    };

    const newSticky: Node = {
      id: `sticky-exam-${Date.now()}`,
      type: 'sticky',
      position: { x: startX + 30, y: startY + 60 },
      data: {
        title: 'High Priority Topics',
        content: '• Dynamic Programming (0/1 Knapsack)\n• Graph Traversal (BFS & DFS)\n• Dijkstra\'s Algorithm\n• B-Trees & Indexing',
        color: 'purple'
      }
    };

    const newTodo: Node = {
      id: `todo-exam-${Date.now()}`,
      type: 'todo',
      position: { x: startX + 330, y: startY + 60 },
      data: {
        title: 'Exam Sprint Checklist',
        items: [
          { id: '1', text: 'Solve past 3 years university question papers', completed: false },
          { id: '2', text: 'Complete Lab Experiment writeups', completed: true },
          { id: '3', text: 'Revise formulas flashcards', completed: false },
        ]
      }
    };

    const newHabit: Node = {
      id: `habit-exam-${Date.now()}`,
      type: 'habit',
      position: { x: startX + 30, y: startY + 290 },
      data: {
        title: 'Sprint Habits (2 Weeks)',
        habits: [
          { id: 'h1', name: 'Deep Work (2hr Pomodoro)', days: {}, streak: 1 },
          { id: 'h2', name: 'Solve 2 Hard LeetCode Problems', days: {}, streak: 0 },
        ]
      }
    };

    setNodes(nds => [...nds, newZone, newSticky, newTodo, newHabit]);
    logActivity('AI generated "Exam Prep Sprint" workspace on canvas');

    setTimeout(() => {
      setCenter(startX + 300, startY + 240, { zoom: 0.9, duration: 900 });
    }, 100);
  }, [nodes, pushSnapshot, setNodes, logActivity, setCenter]);

  // Connect edges
  const onConnect = useCallback(
    (params: Connection | Edge) => setEdges((eds) => addEdge(params, eds)),
    [setEdges]
  );

  // Navigate to node via AI request
  const handleNavigateToNode = (nodeId: string) => {
    const target = nodes.find(n => n.id === nodeId);
    if (target) {
      setCenter(target.position.x + 120, target.position.y + 100, {
        zoom: 1.2,
        duration: 800
      });
    }
  };

  return (
    <div className="w-full h-full relative bg-slate-50 dark:bg-slate-950 select-none">
      {/* Top Header Bar with Undo / Redo */}
      <TopBar
        darkMode={darkMode}
        onToggleDarkMode={() => setDarkMode(!darkMode)}
        onAddNode={handleAddNode}
        onOpenWhiteboard={() => setIsWhiteboardOpen(true)}
        canUndo={past.length > 0}
        canRedo={future.length > 0}
        onUndo={handleUndo}
        onRedo={handleRedo}
        isAiOpen={isAiOpen}
        onToggleAi={() => setIsAiOpen(!isAiOpen)}
      />

      {/* Main Infinite Canvas */}
      <ReactFlow
        nodes={nodes}
        edges={edges}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        nodeTypes={nodeTypes}
        fitView
        minZoom={0.2}
        maxZoom={2}
        defaultEdgeOptions={{ animated: true }}
        proOptions={{ hideAttribution: true }}
      >
        <Background 
          variant={BackgroundVariant.Dots} 
          gap={20} 
          size={1.5}
          color={darkMode ? '#334155' : '#cbd5e1'} 
        />
        <Controls 
          position="bottom-left"
          className="!bg-white/90 dark:!bg-slate-900/90 !border-slate-200 dark:!border-slate-800 !rounded-xl !shadow-lg" 
        />
        <MiniMap 
          position="bottom-left"
          className="!bottom-16 !left-4 !bg-white/90 dark:!bg-slate-900/90 !border-slate-200 dark:!border-slate-800 !rounded-2xl !shadow-xl !w-44 !h-32"
          nodeColor={darkMode ? '#475569' : '#94a3b8'}
          maskColor={darkMode ? 'rgba(15, 23, 42, 0.7)' : 'rgba(248, 250, 252, 0.7)'}
        />
      </ReactFlow>

      {/* Delete Confirmation Modal */}
      {nodeToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-in fade-in duration-150">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl p-5 max-w-sm w-full text-slate-800 dark:text-slate-100">
            <div className="flex items-start gap-3 mb-4">
              <div className="w-10 h-10 rounded-xl bg-red-100 dark:bg-red-950/60 text-red-600 dark:text-red-400 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-bold text-sm">Delete this card?</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                  Are you sure you want to delete this card? You can always press <kbd className="px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-800 border font-mono text-[10px]">Ctrl+Z</kbd> to restore it.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button 
                onClick={cancelDelete} 
                className="px-3.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 transition"
              >
                Cancel
              </button>
              <button 
                onClick={confirmDelete} 
                className="px-3.5 py-1.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold shadow-md transition flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Yes, Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Excalidraw Whiteboard Modal */}
      <WhiteboardModal
        isOpen={isWhiteboardOpen}
        onClose={() => setIsWhiteboardOpen(false)}
      />

      {/* AI Assistant Chatbot */}
      <AiAssistant
        nodes={nodes}
        activityLogs={activityLogs}
        onNavigateToNode={handleNavigateToNode}
        onAutoGenerateBoard={handleAutoGenerateBoard}
        isOpen={isAiOpen}
        onClose={() => setIsAiOpen(false)}
      />
    </div>
  );
}

export default function App() {
  return (
    <ReactFlowProvider>
      <CanvasApp />
    </ReactFlowProvider>
  );
}
