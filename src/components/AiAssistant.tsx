import React, { useState, useEffect } from 'react';
import {
  Bot, Sparkles, Send, MapPin, History, X, Key,
  Maximize2, Minimize2, Loader2, LayoutGrid, CheckSquare, Wand2
} from 'lucide-react';
import type { Node } from '@xyflow/react';
import type { ActivityLog } from '../types/canvas';
import { askGemini, summarizeCanvasForPrompt } from '../services/gemini';
import {
  loadGeminiApiKeyAsync,
  loadUserName,
  saveGeminiApiKeyAsync,
  saveUserName,
  type CanvasWheelMode,
} from '../services/storage';

interface AiAssistantProps {
  nodes: Node[];
  activityLogs: ActivityLog[];
  onNavigateToNode: (nodeId: string) => void;
  onGenerateWorkspaceFromPrompt: (prompt: string, apiKey: string) => Promise<{ zoneTitle: string; usedGemini: boolean }>;
  onAutoArrange: () => void;
  wheelMode?: CanvasWheelMode;
  onChangeWheelMode?: (mode: CanvasWheelMode) => void;
  isOpen: boolean;
  onClose: () => void;
}

interface Message {
  id: string;
  sender: 'ai' | 'user';
  text: string;
  matchedNodeId?: string;
  matchedNodeLabel?: string;
}

function getNodeDisplayLabel(node: Node): string {
  const d = node.data as Record<string, unknown>;
  return String(d.title || d.label || d.fileName || node.id);
}

function findMatchingNode(nodes: Node[], query: string): Node | undefined {
  const tokens = query
    .toLowerCase()
    .replace(/[^\w\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !['where', 'find', 'locate', 'show', 'card', 'put', 'the', 'did'].includes(w));

  if (tokens.length === 0) return undefined;

  return nodes.find((n) => {
    const d = n.data as Record<string, unknown>;
    const searchableParts = [
      String(d.title || ''),
      String(d.label || ''),
      String(d.fileName || ''),
      String(d.content || ''),
      Array.isArray(d.items) ? d.items.map((i: { text?: string }) => i.text || '').join(' ') : '',
      Array.isArray(d.habits) ? d.habits.map((h: { name?: string }) => h.name || '').join(' ') : '',
    ]
      .join(' ')
      .toLowerCase();

    return tokens.some((token) => searchableParts.includes(token));
  });
}

function buildLocalBoardSummary(nodes: Node[]): string {
  if (nodes.length === 0) return 'Your current workspace is empty. Add cards from the top bar or generate a layout!';
  const zones = nodes.filter((n) => n.type === 'groupZone').length;
  const notes = nodes.filter((n) => n.type === 'sticky').length;
  const todoNodes = nodes.filter((n) => n.type === 'todo');
  const pendingTasks: string[] = [];
  for (const t of todoNodes) {
    const items = (t.data as { items?: Array<{ text: string; completed: boolean }> }).items || [];
    for (const item of items) {
      if (!item.completed) pendingTasks.push(item.text);
    }
  }
  const files = nodes.filter((n) => n.type === 'fileLink').length;
  const habits = nodes.filter((n) => n.type === 'habit').length;
  const sketches = nodes.filter((n) => n.type === 'sketch').length;
  const journals = nodes.filter((n) => n.type === 'journal').length;
  const sleeps = nodes.filter((n) => n.type === 'sleep').length;

  const lines = [
    `Workspace overview: ${zones} zone(s), ${notes} note(s), ${todoNodes.length} checklist(s), ${habits} habit tracker(s), ${files} file link(s), ${sketches} sketch(es), ${journals} journal card(s), ${sleeps} sleep tracker(s).`,
  ];
  if (pendingTasks.length > 0) {
    lines.push(`Pending tasks (${pendingTasks.length}):\n• ${pendingTasks.slice(0, 5).join('\n• ')}`);
  } else {
    lines.push('All checklist tasks are completed!');
  }
  return lines.join('\n\n');
}

export const AiAssistant: React.FC<AiAssistantProps> = ({
  nodes,
  activityLogs,
  onNavigateToNode,
  onGenerateWorkspaceFromPrompt,
  onAutoArrange,
  wheelMode = 'zoom',
  onChangeWheelMode,
  isOpen,
  onClose,
}) => {
  const [isExpanded, setIsExpanded] = useState(false);
  const [input, setInput] = useState('');
  const [activeTab, setActiveTab] = useState<'gemini' | 'spatial' | 'activity'>('gemini');
  const [loading, setLoading] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);

  const [apiKey, setApiKey] = useState('');
  const [tempKey, setTempKey] = useState('');
  const [userName, setUserName] = useState(() => loadUserName());
  const [tempName, setTempName] = useState(userName);
  const [tempWheelMode, setTempWheelMode] = useState<CanvasWheelMode>(wheelMode);

  const [messages, setMessages] = useState<Message[]>([]);

  useEffect(() => {
    let active = true;
    loadGeminiApiKeyAsync().then((loadedKey) => {
      if (active && loadedKey) {
        setApiKey(loadedKey);
        setTempKey(loadedKey);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const saveSettings = async () => {
    await saveGeminiApiKeyAsync(tempKey);
    saveUserName(tempName);
    setApiKey(tempKey.trim());
    setUserName(tempName.trim());
    onChangeWheelMode?.(tempWheelMode);
    setShowSettingsModal(false);
  };

  const appendMessage = (msg: Omit<Message, 'id'>) => {
    setMessages((prev) => [...prev, { ...msg, id: `${Date.now()}-${Math.random()}` }]);
  };

  const executeSend = async (textToSend: string) => {
    const userText = textToSend.trim();
    if (!userText || loading) return;

    appendMessage({ sender: 'user', text: userText });
    setInput('');

    const query = userText.toLowerCase();

    // 1. Spatial Navigation Query
    if (
      query.startsWith('where') ||
      query.startsWith('find ') ||
      query.startsWith('locate ') ||
      query.includes('where is') ||
      query.includes('where did i')
    ) {
      const matchedNode = findMatchingNode(nodes, userText);
      if (matchedNode) {
        const label = getNodeDisplayLabel(matchedNode);
        appendMessage({
          sender: 'ai',
          text: `Found "${label}" on your workspace. Click below to center the camera on it.`,
          matchedNodeId: matchedNode.id,
          matchedNodeLabel: label,
        });
      } else {
        appendMessage({
          sender: 'ai',
          text: 'No matching card found on the active board. Open the "Spatial Guide" tab to browse all cards.',
        });
      }
      return;
    }

    // 2. Dynamic Workspace Generation Query
    if (
      query.startsWith('generate ') ||
      query.startsWith('create ') ||
      query.startsWith('setup ') ||
      query.startsWith('build ') ||
      query.startsWith('plan ')
    ) {
      setLoading(true);
      try {
        const result = await onGenerateWorkspaceFromPrompt(userText, apiKey);
        appendMessage({
          sender: 'ai',
          text: result.usedGemini
            ? `Generated "${result.zoneTitle}" using Gemini and placed it cleanly on your canvas.`
            : `Generated "${result.zoneTitle}" on your canvas using offline layout (add a Gemini API key in settings for AI-tailored study content).`,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        appendMessage({
          sender: 'ai',
          text: `Could not generate with Gemini: ${msg}`,
        });
      } finally {
        setLoading(false);
      }
      return;
    }

    // 3. Gemini API or local summary fallback
    if (apiKey) {
      setLoading(true);
      try {
        const canvasContext = summarizeCanvasForPrompt(nodes);
        const aiAnswer = await askGemini(userText, canvasContext, apiKey);
        appendMessage({ sender: 'ai', text: aiAnswer });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        appendMessage({
          sender: 'ai',
          text: `Gemini connection error: ${msg}`,
        });
      } finally {
        setLoading(false);
      }
    } else if (query.includes('summarize') || query.includes('overview') || query.includes('pending') || query.includes('task')) {
      appendMessage({ sender: 'ai', text: buildLocalBoardSummary(nodes) });
    } else {
      appendMessage({
        sender: 'ai',
        text: 'Add your free Google Gemini API key via the key icon above for open-ended AI Q&A and custom workspace generation. Spatial search ("Where is...") and board summary already work offline!',
      });
    }
  };

  if (!isOpen) return null;

  return (
    <>
      <div
        className={`fixed right-0 top-0 bottom-0 z-50 bg-white/95 dark:bg-slate-900/95 backdrop-blur-2xl border-l border-slate-200 dark:border-slate-700/80 shadow-2xl flex flex-col text-slate-900 dark:text-slate-100 transition-all duration-300 ${
          isExpanded ? 'w-[520px]' : 'w-[380px]'
        }`}
      >
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-purple-500 to-indigo-500 flex items-center justify-center text-white shadow-md">
              <Sparkles className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-bold text-sm tracking-tight flex items-center gap-1.5">
                Gemini Co-Pilot
                {apiKey && (
                  <span className="text-[9px] bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 px-1.5 py-0.5 rounded-full">
                    Active
                  </span>
                )}
              </h3>
              <p className="text-[10px] text-slate-500 dark:text-slate-400">
                UR_SPACE Spatial Assistant
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                setTempKey(apiKey);
                setTempName(userName);
                setTempWheelMode(wheelMode);
                setShowSettingsModal(true);
              }}
              className={`p-1.5 rounded-lg transition text-xs ${
                apiKey
                  ? 'text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10'
                  : 'text-amber-500 hover:bg-amber-500/10'
              }`}
              title="Configure Gemini API Key & Profile"
            >
              <Key className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setIsExpanded((prev) => !prev)}
              className="p-1.5 hover:bg-slate-200 dark:hover:bg-slate-800 rounded-lg text-slate-500 dark:text-slate-400 transition"
              title={isExpanded ? 'Compact side panel' : 'Expand side panel'}
            >
              {isExpanded ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 hover:bg-slate-200 dark:hover:bg-slate-800 rounded-lg text-slate-500 dark:text-slate-400 transition"
              title="Close panel"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Sub Navigation Tabs */}
        <div className="flex border-b border-slate-200 dark:border-slate-800 text-xs font-semibold bg-slate-50/50 dark:bg-slate-950/40">
          <button
            type="button"
            onClick={() => setActiveTab('gemini')}
            className={`flex-1 py-2.5 flex items-center justify-center gap-1.5 transition ${
              activeTab === 'gemini'
                ? 'border-b-2 border-indigo-500 text-indigo-600 dark:text-indigo-400 bg-white dark:bg-slate-900/80'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <Bot className="w-3.5 h-3.5" /> Gemini Chat
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('spatial')}
            className={`flex-1 py-2.5 flex items-center justify-center gap-1.5 transition ${
              activeTab === 'spatial'
                ? 'border-b-2 border-indigo-500 text-indigo-600 dark:text-indigo-400 bg-white dark:bg-slate-900/80'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <MapPin className="w-3.5 h-3.5" /> Spatial Guide
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('activity')}
            className={`flex-1 py-2.5 flex items-center justify-center gap-1.5 transition ${
              activeTab === 'activity'
                ? 'border-b-2 border-indigo-500 text-indigo-600 dark:text-indigo-400 bg-white dark:bg-slate-900/80'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <History className="w-3.5 h-3.5" /> Timeline
          </button>
        </div>

        {/* Tab 1: Gemini Chat */}
        {activeTab === 'gemini' && (
          <div className="flex-1 flex flex-col min-h-0">
            <div className="flex-1 p-4 overflow-y-auto space-y-3 text-xs">
              <div className="mb-3">
                <h2 className="text-lg font-bold tracking-tight">
                  {userName ? `Hi ${userName}, let's get started` : 'Welcome to your Co-Pilot'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Ask about your cards, locate items, or type <code className="px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-800">Plan &lt;topic&gt;</code> to generate a zone.
                </p>
              </div>

              <div className="space-y-2 mb-3">
                <button
                  type="button"
                  onClick={() => executeSend('Plan a focused DSA and System Design study sprint')}
                  className="w-full text-left p-2.5 rounded-xl bg-slate-100/80 dark:bg-slate-800/80 hover:bg-slate-200/70 dark:hover:bg-slate-700/80 border border-slate-200 dark:border-slate-700/60 transition flex items-center gap-3 group"
                >
                  <Wand2 className="w-4 h-4 text-purple-500 shrink-0 group-hover:scale-110 transition" />
                  <div>
                    <p className="font-semibold">Generate a Topic Workspace</p>
                    <p className="text-[10px] text-slate-500 dark:text-slate-400">
                      Creates a zone with notes, checklist & habits
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => executeSend('Summarize my board and pending tasks')}
                  className="w-full text-left p-2.5 rounded-xl bg-slate-100/80 dark:bg-slate-800/80 hover:bg-slate-200/70 dark:hover:bg-slate-700/80 border border-slate-200 dark:border-slate-700/60 transition flex items-center gap-3 group"
                >
                  <CheckSquare className="w-4 h-4 text-indigo-500 shrink-0 group-hover:scale-110 transition" />
                  <div>
                    <p className="font-semibold">Summarize Board & Pending Tasks</p>
                    <p className="text-[10px] text-slate-500 dark:text-slate-400">
                      Reviews what is currently on your canvas
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={onAutoArrange}
                  className="w-full text-left p-2.5 rounded-xl bg-slate-100/80 dark:bg-slate-800/80 hover:bg-slate-200/70 dark:hover:bg-slate-700/80 border border-slate-200 dark:border-slate-700/60 transition flex items-center gap-3 group"
                >
                  <LayoutGrid className="w-4 h-4 text-emerald-500 shrink-0 group-hover:scale-110 transition" />
                  <div>
                    <p className="font-semibold">Tidy & Auto-Arrange Canvas</p>
                    <p className="text-[10px] text-slate-500 dark:text-slate-400">
                      Aligns cards neatly inside zones and columns
                    </p>
                  </div>
                </button>
              </div>

              {messages.map((m) => (
                <div
                  key={m.id}
                  className={`flex flex-col ${m.sender === 'user' ? 'items-end' : 'items-start'}`}
                >
                  <div
                    className={`p-3 rounded-2xl whitespace-pre-line leading-relaxed max-w-[90%] ${
                      m.sender === 'user'
                        ? 'bg-indigo-600 text-white rounded-br-none shadow-md'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100 rounded-bl-none border border-slate-200 dark:border-slate-700/50'
                    }`}
                  >
                    {m.text}
                  </div>

                  {m.matchedNodeId && (
                    <button
                      type="button"
                      onClick={() => onNavigateToNode(m.matchedNodeId!)}
                      className="mt-1.5 px-3 py-1 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-[11px] font-semibold flex items-center gap-1.5 shadow-lg transition"
                    >
                      <MapPin className="w-3.5 h-3.5" /> Glide to: {m.matchedNodeLabel}
                    </button>
                  )}
                </div>
              ))}

              {loading && (
                <div className="flex items-center gap-2 text-indigo-500 dark:text-indigo-400 text-xs py-2">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Working on your workspace...</span>
                </div>
              )}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                executeSend(input);
              }}
              className="p-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/80 flex items-center gap-2"
            >
              <input
                type="text"
                placeholder="Ask Gemini, 'Where is...', or 'Plan <topic>'"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                className="flex-1 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-xs px-3.5 py-2.5 rounded-xl outline-none placeholder:text-slate-400 focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500"
              />
              <button
                type="submit"
                disabled={!input.trim() || loading}
                className="p-2.5 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white rounded-xl transition shadow-md"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>
          </div>
        )}

        {/* Tab 2: Spatial Navigation */}
        {activeTab === 'spatial' && (
          <div className="flex-1 p-4 overflow-y-auto space-y-3 text-xs">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block mb-2">
              Quick Jump to Canvas Cards ({nodes.length})
            </span>
            {nodes.length === 0 ? (
              <p className="text-slate-400 text-center py-8">No cards on this workspace yet.</p>
            ) : (
              <div className="space-y-2">
                {nodes.map((n) => {
                  const label = getNodeDisplayLabel(n);
                  return (
                    <button
                      key={n.id}
                      type="button"
                      onClick={() => onNavigateToNode(n.id)}
                      className="w-full text-left p-2.5 rounded-xl bg-slate-100/80 dark:bg-slate-800/80 hover:bg-indigo-500/15 border border-slate-200 dark:border-slate-700/60 hover:border-indigo-500/50 transition flex items-center justify-between group"
                    >
                      <div className="flex items-center gap-2 truncate">
                        <MapPin className="w-3.5 h-3.5 text-indigo-500 shrink-0 group-hover:scale-110 transition" />
                        <span className="font-medium truncate">{label}</span>
                      </div>
                      <span className="text-[10px] text-slate-500 dark:text-slate-400 capitalize px-2 py-0.5 rounded bg-white dark:bg-slate-900 shrink-0">
                        {n.type}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Tab 3: Timeline Memory */}
        {activeTab === 'activity' && (
          <div className="flex-1 p-4 overflow-y-auto space-y-2.5 text-xs">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block mb-2">
              Activity Memory Timeline
            </span>
            {activityLogs.length === 0 ? (
              <p className="text-slate-400 text-center py-8">No activity recorded yet.</p>
            ) : (
              activityLogs
                .slice()
                .reverse()
                .map((log) => (
                  <div
                    key={log.id}
                    className="p-2.5 rounded-xl bg-slate-100/80 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 flex items-start gap-2.5"
                  >
                    <div className="w-2 h-2 rounded-full bg-indigo-500 mt-1.5 shrink-0" />
                    <div className="flex-1">
                      <p className="font-medium">{log.action}</p>
                      <span className="text-[10px] text-slate-500 dark:text-slate-400">
                        {log.timestamp}
                      </span>
                    </div>
                  </div>
                ))
            )}
          </div>
        )}
      </div>

      {/* Settings Modal (Gemini API Key & Display Name) */}
      {showSettingsModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-2xl w-full max-w-md p-5 text-slate-900 dark:text-slate-100">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800 mb-4">
              <div className="flex items-center gap-2">
                <Key className="w-5 h-5 text-indigo-500" />
                <h3 className="font-bold text-sm">Co-Pilot Settings</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowSettingsModal(false)}
                className="p-1 hover:bg-slate-100 dark:hover:bg-slate-800 rounded text-slate-400"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 mb-4">
              <div>
                <label className="block text-xs font-semibold mb-1">Your Name (optional)</label>
                <input
                  type="text"
                  placeholder="e.g. Pratik"
                  value={tempName}
                  onChange={(e) => setTempName(e.target.value)}
                  className="w-full p-2.5 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl outline-none text-xs focus:border-indigo-500"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Google Gemini API Key</label>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mb-2">
                  Stored locally in your app only. Enables AI Q&amp;A and dynamic topic workspace generation.
                </p>
                <input
                  type="password"
                  placeholder="AIzaSy..."
                  value={tempKey}
                  onChange={(e) => setTempKey(e.target.value)}
                  className="w-full p-2.5 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl outline-none text-xs focus:border-indigo-500"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">
                  Mouse wheel on canvas
                </label>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mb-2">
                  Choose whether mouse wheel zooms or pans over empty canvas. Pan mode still uses Ctrl+wheel for zoom.
                </p>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      { value: 'zoom', label: 'Zoom (default)' },
                      { value: 'pan', label: 'Pan' },
                    ] as const
                  ).map((opt) => {
                    const active = tempWheelMode === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setTempWheelMode(opt.value)}
                        className={`px-3 py-2 rounded-xl border text-xs font-semibold transition ${
                          active
                            ? 'bg-indigo-600 border-indigo-600 text-white shadow-xs'
                            : 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-indigo-400'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowSettingsModal(false)}
                className="px-3 py-1.5 rounded-lg text-xs hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={saveSettings}
                className="px-4 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-xs font-semibold shadow-md"
              >
                Save Settings
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
