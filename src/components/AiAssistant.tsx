import React, { useState } from 'react';
import { 
  Bot, Sparkles, Send, MapPin, History, X, Key, 
  Maximize2, Minimize2, Loader2, BookOpen, CheckSquare, Flame, Wand2
} from 'lucide-react';
import type { ActivityLog } from '../types/canvas';
import type { Node } from '@xyflow/react';
import { askGemini } from '../services/gemini';

interface AiAssistantProps {
  nodes: Node[];
  activityLogs: ActivityLog[];
  onNavigateToNode: (nodeId: string) => void;
  onAutoGenerateBoard: (topic: string) => void;
  isOpen: boolean;
  onClose: () => void;
}

interface Message {
  id: string;
  sender: 'ai' | 'user';
  text: string;
  matchedNodeId?: string;
  matchedNodeLabel?: string;
  timestamp: string;
}

export const AiAssistant: React.FC<AiAssistantProps> = ({ 
  nodes, 
  activityLogs, 
  onNavigateToNode,
  onAutoGenerateBoard,
  isOpen,
  onClose,
}) => {
  const [isExpanded, setIsExpanded] = useState(false);
  const [input, setInput] = useState('');
  const [activeTab, setActiveTab] = useState<'gemini' | 'spatial' | 'activity'>('gemini');
  const [loading, setLoading] = useState(false);
  const [showKeyModal, setShowKeyModal] = useState(false);
  const [apiKey, setApiKey] = useState(() => localStorage.getItem('ur_space_gemini_key') || '');
  const [tempKey, setTempKey] = useState(apiKey);

  const [messages, setMessages] = useState<Message[]>([
    {
      id: 'welcome',
      sender: 'ai',
      text: "Hi Pratik, let's get started! I can help navigate your canvas, summarize your notes, or generate an entire study workspace with 1 click.",
      timestamp: 'Just now'
    }
  ]);

  const saveApiKey = () => {
    localStorage.setItem('ur_space_gemini_key', tempKey.trim());
    setApiKey(tempKey.trim());
    setShowKeyModal(false);
  };

  const executeSend = async (textToSend: string) => {
    if (!textToSend.trim() || loading) return;

    const userText = textToSend.trim();
    const userMsg: Message = {
      id: Date.now().toString(),
      sender: 'user',
      text: userText,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    };

    setMessages(prev => [...prev, userMsg]);
    setInput('');

    const query = userText.toLowerCase();

    // 1. Spatial Navigation Query
    if (query.includes('where') || query.includes('find') || query.includes('locate') || query.includes('show me')) {
      const matchedNode = nodes.find(n => {
        const d = n.data as Record<string, unknown>;
        const title = String(d.title || d.label || d.fileName || '').toLowerCase();
        const content = String(d.content || '').toLowerCase();
        return query.split(' ').some(word => word.length > 2 && (title.includes(word) || content.includes(word)));
      });

      setTimeout(() => {
        let replyText = "";
        if (matchedNode) {
          const d = matchedNode.data as Record<string, unknown>;
          const label = String(d.title || d.label || d.fileName || 'Item');
          replyText = `Found "${label}" on your canvas! Click below to glide smoothly to it.`;
        } else {
          replyText = `I couldn't locate an exact match. Try clicking one of your cards or ask for 'habit', 'notes', or '2nd year'.`;
        }

        setMessages(prev => [
          ...prev,
          {
            id: (Date.now() + 1).toString(),
            sender: 'ai',
            text: replyText,
            matchedNodeId: matchedNode?.id,
            matchedNodeLabel: matchedNode ? String((matchedNode.data as Record<string, unknown>).title || (matchedNode.data as Record<string, unknown>).label || 'View Card') : undefined,
            timestamp: 'Just now'
          }
        ]);
      }, 300);
      return;
    }

    // 2. Action Query: Generate Board
    if (query.includes('generate') || query.includes('setup') || query.includes('prep') || query.includes('create exam')) {
      onAutoGenerateBoard(userText);
      setMessages(prev => [
        ...prev,
        {
          id: (Date.now() + 1).toString(),
          sender: 'ai',
          text: `✨ Done! I have generated and organized a new Exam Prep workspace directly onto your canvas with notes, tasks, and habit tracking!`,
          timestamp: 'Just now'
        }
      ]);
      return;
    }

    // 3. Fallback to Gemini API if key is present, else intelligent local answer
    if (apiKey) {
      setLoading(true);
      try {
        const canvasContext = JSON.stringify(nodes.map(n => ({ id: n.id, type: n.type, data: n.data })));
        const aiAnswer = await askGemini(userText, canvasContext, apiKey);
        setMessages(prev => [
          ...prev,
          {
            id: (Date.now() + 1).toString(),
            sender: 'ai',
            text: aiAnswer,
            timestamp: 'Just now'
          }
        ]);
      } catch (err: any) {
        setMessages(prev => [
          ...prev,
          {
            id: (Date.now() + 1).toString(),
            sender: 'ai',
            text: `⚠️ Gemini connection issue: ${err.message}. You can still use Spatial Search and Canvas Generation!`,
            timestamp: 'Just now'
          }
        ]);
      } finally {
        setLoading(false);
      }
    } else {
      // Local smart response
      setTimeout(() => {
        setMessages(prev => [
          ...prev,
          {
            id: (Date.now() + 1).toString(),
            sender: 'ai',
            text: `💡 Tip: Add your free Google Gemini API Key by clicking the key 🔑 icon above to enable unlimited conversational intelligence, syllabus summarization, and AI planning!`,
            timestamp: 'Just now'
          }
        ]);
      }, 400);
    }
  };

  return (
    <>
      {/* Modern Side-Panel / Drawer (matching Image 2) */}
      {isOpen && (
        <div 
          className={`fixed right-0 top-0 bottom-0 z-50 bg-slate-900/95 backdrop-blur-2xl border-l border-slate-700/80 shadow-2xl flex flex-col text-slate-100 transition-all duration-300 ${
            isExpanded ? 'w-[520px]' : 'w-[380px]'
          }`}
        >
          {/* Header */}
          <div className="flex items-center justify-between p-4 border-b border-slate-800 bg-slate-950/60">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-purple-500 to-indigo-500 flex items-center justify-center text-white shadow-md">
                <Sparkles className="w-4 h-4" />
              </div>
              <div>
                <h3 className="font-bold text-sm tracking-tight flex items-center gap-1.5">
                  Gemini Co-Pilot
                  {apiKey && (
                    <span className="text-[9px] bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 px-1.5 py-0.2 rounded-full">
                      Active
                    </span>
                  )}
                </h3>
                <p className="text-[10px] text-slate-400">UR_SPACE Spatial Assistant</p>
              </div>
            </div>

            <div className="flex items-center gap-1">
              <button
                onClick={() => setShowKeyModal(true)}
                className={`p-1.5 rounded-lg transition text-xs ${
                  apiKey ? 'text-emerald-400 hover:bg-emerald-500/10' : 'text-amber-400 hover:bg-amber-500/10 animate-pulse'
                }`}
                title="Configure Gemini API Key"
              >
                <Key className="w-4 h-4" />
              </button>
              <button
                onClick={() => setIsExpanded(!isExpanded)}
                className="p-1.5 hover:bg-slate-800 rounded-lg text-slate-400 hover:text-white transition"
                title={isExpanded ? 'Compact side panel' : 'Expand side panel'}
              >
                {isExpanded ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
              </button>
              <button
                onClick={onClose}
                className="p-1.5 hover:bg-slate-800 rounded-lg text-slate-400 hover:text-white transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Sub Navigation Tabs */}
          <div className="flex border-b border-slate-800 text-xs font-semibold bg-slate-950/40">
            <button
              onClick={() => setActiveTab('gemini')}
              className={`flex-1 py-2.5 flex items-center justify-center gap-1.5 transition ${
                activeTab === 'gemini'
                  ? 'border-b-2 border-indigo-500 text-indigo-400 bg-slate-900/80'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Bot className="w-3.5 h-3.5" /> Gemini Chat
            </button>
            <button
              onClick={() => setActiveTab('spatial')}
              className={`flex-1 py-2.5 flex items-center justify-center gap-1.5 transition ${
                activeTab === 'spatial'
                  ? 'border-b-2 border-indigo-500 text-indigo-400 bg-slate-900/80'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <MapPin className="w-3.5 h-3.5" /> Spatial Guide
            </button>
            <button
              onClick={() => setActiveTab('activity')}
              className={`flex-1 py-2.5 flex items-center justify-center gap-1.5 transition ${
                activeTab === 'activity'
                  ? 'border-b-2 border-indigo-500 text-indigo-400 bg-slate-900/80'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <History className="w-3.5 h-3.5" /> Timeline
            </button>
          </div>

          {/* Tab 1: Gemini & Action Chips (matching Image 2) */}
          {activeTab === 'gemini' && (
            <div className="flex-1 flex flex-col min-h-0">
              {/* Messages area */}
              <div className="flex-1 p-4 overflow-y-auto space-y-3 text-xs">
                {/* Greeting Header (Directly from Image 2) */}
                <div className="mb-4">
                  <h2 className="text-xl font-bold text-white tracking-tight">
                    Hi Pratik, let's get started
                  </h2>
                  <p className="text-xs text-slate-400 mt-1">
                    What would you like to build or find on your board today?
                  </p>
                </div>

                {/* Pre-made Action Chips from Image 2 */}
                <div className="space-y-2 mb-4">
                  <button
                    onClick={() => executeSend('Generate an Exam Prep workspace with tasks, notes, and habits')}
                    className="w-full text-left p-3 rounded-xl bg-slate-800/80 hover:bg-slate-700/80 border border-slate-700/60 transition flex items-center gap-3 group"
                  >
                    <Wand2 className="w-4 h-4 text-purple-400 group-hover:scale-110 transition" />
                    <div>
                      <p className="font-semibold text-white">✨ Auto-Generate Exam Prep Board</p>
                      <p className="text-[10px] text-slate-400">Creates a new semester zone with study cards & habits</p>
                    </div>
                  </button>

                  <button
                    onClick={() => executeSend('Help me prep my schedule and tasks for today')}
                    className="w-full text-left p-3 rounded-xl bg-slate-800/80 hover:bg-slate-700/80 border border-slate-700/60 transition flex items-center gap-3 group"
                  >
                    <CheckSquare className="w-4 h-4 text-indigo-400 group-hover:scale-110 transition" />
                    <div>
                      <p className="font-semibold text-white">Help me prep my tasks for today</p>
                      <p className="text-[10px] text-slate-400">Organize and prioritize your daily to-dos</p>
                    </div>
                  </button>

                  <button
                    onClick={() => executeSend('Linked List and DSA Practice Recommendations')}
                    className="w-full text-left p-3 rounded-xl bg-slate-800/80 hover:bg-slate-700/80 border border-slate-700/60 transition flex items-center gap-3 group"
                  >
                    <BookOpen className="w-4 h-4 text-emerald-400 group-hover:scale-110 transition" />
                    <div>
                      <p className="font-semibold text-white">Linked List Practice Recommendations</p>
                      <p className="text-[10px] text-slate-400">Core interview questions and study plan</p>
                    </div>
                  </button>
                </div>

                {/* Chat History */}
                {messages.map((m) => (
                  <div
                    key={m.id}
                    className={`flex flex-col ${m.sender === 'user' ? 'items-end' : 'items-start'}`}
                  >
                    <div
                      className={`p-3 rounded-2xl whitespace-pre-line leading-relaxed max-w-[90%] ${
                        m.sender === 'user'
                          ? 'bg-indigo-600 text-white rounded-br-none shadow-md'
                          : 'bg-slate-800 text-slate-100 rounded-bl-none border border-slate-700/50'
                      }`}
                    >
                      {m.text}
                    </div>

                    {m.matchedNodeId && (
                      <button
                        onClick={() => onNavigateToNode(m.matchedNodeId!)}
                        className="mt-1.5 px-3 py-1 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-[11px] font-semibold flex items-center gap-1.5 shadow-lg transition"
                      >
                        <MapPin className="w-3.5 h-3.5" /> Glide to: {m.matchedNodeLabel}
                      </button>
                    )}
                  </div>
                ))}

                {loading && (
                  <div className="flex items-center gap-2 text-indigo-400 text-xs py-2">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Gemini is thinking...</span>
                  </div>
                )}
              </div>

              {/* Chat Input */}
              <form 
                onSubmit={(e) => { e.preventDefault(); executeSend(input); }} 
                className="p-3 border-t border-slate-800 bg-slate-950/80 flex items-center gap-2"
              >
                <input
                  type="text"
                  placeholder="Ask Gemini, search cards, or generate plans..."
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  className="flex-1 bg-slate-800 border border-slate-700 text-xs px-3.5 py-2.5 rounded-xl outline-none placeholder:text-slate-400 focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 text-white"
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
                Quick Jump to Canvas Cards
              </span>
              <div className="space-y-2">
                {nodes.map(n => {
                  const d = n.data as Record<string, unknown>;
                  const label = String(d.title || d.label || d.fileName || n.id);
                  return (
                    <button
                      key={n.id}
                      onClick={() => onNavigateToNode(n.id)}
                      className="w-full text-left p-2.5 rounded-xl bg-slate-800/80 hover:bg-indigo-600/30 border border-slate-700/60 hover:border-indigo-500/50 transition flex items-center justify-between group"
                    >
                      <div className="flex items-center gap-2 truncate">
                        <MapPin className="w-3.5 h-3.5 text-indigo-400 shrink-0 group-hover:scale-110 transition" />
                        <span className="font-medium text-white truncate">{label}</span>
                      </div>
                      <span className="text-[10px] text-slate-400 capitalize px-2 py-0.5 rounded bg-slate-900 shrink-0">
                        {n.type}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Tab 3: Timeline Memory */}
          {activeTab === 'activity' && (
            <div className="flex-1 p-4 overflow-y-auto space-y-2.5 text-xs">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block mb-2">
                Activity Memory Timeline
              </span>
              {activityLogs.slice().reverse().map((log) => (
                <div
                  key={log.id}
                  className="p-2.5 rounded-xl bg-slate-800/60 border border-slate-800 flex items-start gap-2.5"
                >
                  <div className="w-2 h-2 rounded-full bg-indigo-500 mt-1.5 shrink-0" />
                  <div className="flex-1">
                    <p className="font-medium text-slate-200">{log.action}</p>
                    <span className="text-[10px] text-slate-400">{log.timestamp}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Gemini API Key Modal */}
      {showKeyModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl w-full max-w-md p-5 text-slate-100">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800 mb-4">
              <div className="flex items-center gap-2">
                <Key className="w-5 h-5 text-indigo-400" />
                <h3 className="font-bold text-sm">Google Gemini API Key</h3>
              </div>
              <button
                onClick={() => setShowKeyModal(false)}
                className="p-1 hover:bg-slate-800 rounded text-slate-400"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-slate-400 leading-relaxed mb-4">
              Enter your free Google Gemini API Key from Google AI Studio. It is stored 100% locally in your browser/desktop storage.
            </p>

            <input
              type="password"
              placeholder="AIzaSy..."
              value={tempKey}
              onChange={(e) => setTempKey(e.target.value)}
              className="w-full p-2.5 bg-slate-800 border border-slate-700 rounded-xl outline-none text-xs text-white mb-4 focus:border-indigo-500"
            />

            <div className="flex justify-end gap-2">
              <button
                onClick={() => setShowKeyModal(false)}
                className="px-3 py-1.5 rounded-lg text-xs hover:bg-slate-800 text-slate-300"
              >
                Cancel
              </button>
              <button
                onClick={saveApiKey}
                className="px-4 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-xs font-semibold shadow-md"
              >
                Save Key
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
