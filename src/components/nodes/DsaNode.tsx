import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import { useNodeCtrlWheelZoom } from '../../utils/canvasWheelZoom';
import {
  AlertTriangle,
  Calendar,
  ChevronLeft,
  ChevronRight,
  ClipboardCopy,
  Clock,
  Code2,
  Download,
  ExternalLink,
  Eye,
  FileAudio,
  Flame,
  FolderSearch,
  History,
  Info,
  Maximize2,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Settings,
  Sparkles,
  Target,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import {
  acceptDsaRecoveryAsync,
  loadDsaStoreAsync,
  saveDsaStoreDetailedAsync,
  scheduleDsaSave,
} from '../../services/dsaStorage';
import { getElectronBridge } from '../../services/storage';
import {
  RECHECK_MISSING_FILES_EVENT,
  resolveMovedFilePath,
} from '../../services/fileRelinkQueue';
import { getPathBasename } from '../../utils/filePath';
import type { DsaNodeData, FileIdentityResult, NodeCallbacks } from '../../types/canvas';
import { DsaHistoryModal } from '../DsaHistoryModal';
import { ExportStatementDialog } from '../ExportStatementDialog';
import { CardPositionLockButton, LOCKED_CARD_RING_CLASS } from './CardPositionLockButton';
import {
  createEmptyDsaProblemEntry,
  DSA_PRESET_MISTAKE_TAGS,
  DSA_PRESET_TOPICS,
  type DsaAiTool,
  type DsaAppliedPrevious,
  type DsaConfidence,
  type DsaDifficulty,
  type DsaProblemEntry,
  type DsaResult,
  type DsaStore,
} from '../../types/dsa';
import {
  formatReadableDate,
  getTodayDateKey,
  shiftDateKey,
} from '../../utils/journalAnalytics';
import {
  buildDsaAiPrompt,
  computeDsaStatsSummary,
  computeDsaStreakAndGoal,
  computeDsaWeakTopics,
  computeDueForRevision,
  findCarryOverImproveContext,
  parseDsaAiReport,
  parseMinimalMarkdownBlocks,
  parseReviewIntervalsInput,
  pickWeakestDueProblem,
  type InlineMarkdownToken,
} from '../../utils/dsaAnalytics';

const DIFFICULTIES: DsaDifficulty[] = ['Easy', 'Medium', 'Hard'];

const RESULT_OPTIONS: Array<{ value: DsaResult; label: string }> = [
  { value: 'alone', label: 'Solved alone' },
  { value: 'hint', label: 'Used hint' },
  { value: 'solution', label: 'Saw solution' },
  { value: 'failed', label: 'Failed' },
];

const AI_TOOL_OPTIONS: Array<{ value: DsaAiTool; label: string }> = [
  { value: 'chatgpt', label: 'ChatGPT' },
  { value: 'gemini', label: 'Gemini' },
  { value: 'claude', label: 'Claude' },
  { value: 'other', label: 'Other' },
];

const APPLIED_OPTIONS: Array<{ value: DsaAppliedPrevious; label: string }> = [
  { value: 'yes', label: 'Yes' },
  { value: 'partly', label: 'Partly' },
  { value: 'no', label: 'No' },
];

type DsaEditorTab = 'solve' | 'review' | 'improve';

const DSA_EDITOR_TABS: Array<{ id: DsaEditorTab; label: string }> = [
  { id: 'solve', label: 'Solve' },
  { id: 'review', label: 'Review' },
  { id: 'improve', label: 'Improve' },
];

const DSA_SESSION_TAB_KEY = 'ur_space_dsa_editor_tab_v1';
let lastUsedDsaTabInSession: DsaEditorTab = 'solve';

function loadSessionDsaTab(): DsaEditorTab {
  try {
    const raw = sessionStorage.getItem(DSA_SESSION_TAB_KEY);
    if (raw === 'solve' || raw === 'review' || raw === 'improve') {
      lastUsedDsaTabInSession = raw;
      return raw;
    }
  } catch {
    // Ignore sessionStorage errors
  }
  return lastUsedDsaTabInSession;
}

function saveSessionDsaTab(tab: DsaEditorTab): void {
  lastUsedDsaTabInSession = tab;
  try {
    sessionStorage.setItem(DSA_SESSION_TAB_KEY, tab);
  } catch {
    // Ignore sessionStorage errors
  }
}

function getDsaTabHasContent(entry: DsaProblemEntry): Record<DsaEditorTab, boolean> {
  return {
    solve: Boolean(
      entry.attemptType === 'revision' ||
        entry.result !== undefined ||
        entry.minutes !== undefined ||
        entry.confidence !== undefined
    ),
    review: Boolean(
      entry.claimedTime?.trim() ||
        entry.claimedSpace?.trim() ||
        entry.mistakeTags.length > 0 ||
        entry.audioFilePath?.trim() ||
        entry.aiTool !== undefined
    ),
    improve: Boolean(
      entry.aiReport.trim() ||
        entry.aiScore !== undefined ||
        entry.improveNext.trim() ||
        entry.improveItems.length > 0 ||
        entry.appliedPrevious !== undefined
    ),
  };
}

const CONFIDENCE_HELP_STORAGE_KEY = 'ur_space_dsa_confidence_help_open_v1';

const CONFIDENCE_GUIDE_LEVELS: Array<{
  level: DsaConfidence;
  meaning: string;
  badgeClass: string;
}> = [
  {
    level: 1,
    meaning: "Couldn't solve it, or needed the full solution.",
    badgeClass:
      'bg-rose-500/20 text-rose-700 dark:text-rose-300 border-rose-400/50 dark:border-rose-500/45',
  },
  {
    level: 2,
    meaning: "Solved only with a lot of help or hints; I'd likely forget it.",
    badgeClass:
      'bg-orange-500/20 text-orange-700 dark:text-orange-300 border-orange-400/50 dark:border-orange-500/45',
  },
  {
    level: 3,
    meaning: 'Solved it, but slowly or with some doubt.',
    badgeClass:
      'bg-amber-500/20 text-amber-700 dark:text-amber-300 border-amber-400/50 dark:border-amber-500/45',
  },
  {
    level: 4,
    meaning: 'Solved it cleanly and could explain it well.',
    badgeClass:
      'bg-teal-500/20 text-teal-700 dark:text-teal-300 border-teal-400/50 dark:border-teal-500/45',
  },
  {
    level: 5,
    meaning: 'Solved it fast, explained it clearly, and could do it again in an interview.',
    badgeClass:
      'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border-emerald-400/50 dark:border-emerald-500/45',
  },
];

function loadConfidenceHelpOpen(): boolean {
  try {
    return localStorage.getItem(CONFIDENCE_HELP_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function saveConfidenceHelpOpen(open: boolean): void {
  try {
    localStorage.setItem(CONFIDENCE_HELP_STORAGE_KEY, open ? 'true' : 'false');
  } catch {
    // Ignore localStorage errors
  }
}

function isValidHttpUrl(raw: string): boolean {
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

function renderInlineTokens(tokens: InlineMarkdownToken[]): React.ReactNode {
  return tokens.map((tok, i) => {
    if (tok.type === 'bold') {
      return (
        <strong key={i} className="font-semibold text-slate-900 dark:text-slate-100">
          {tok.text}
        </strong>
      );
    }
    if (tok.type === 'code') {
      return (
        <code
          key={i}
          className="px-1 py-0.5 rounded bg-slate-200/80 dark:bg-slate-800 text-[11px] font-mono text-amber-800 dark:text-amber-300"
        >
          {tok.text}
        </code>
      );
    }
    return <React.Fragment key={i}>{tok.text}</React.Fragment>;
  });
}

export const DsaNode: React.FC<NodeProps> = ({ id, data, selected }) => {
  const handleCtrlWheelZoom = useNodeCtrlWheelZoom();
  const nodeData = data as DsaNodeData & NodeCallbacks;
  const todayKey = getTodayDateKey();

  const [selectedDate, setSelectedDate] = useState<string>(todayKey);
  const [dsaStore, setDsaStore] = useState<DsaStore | null>(null);
  const [selectedEntryId, setSelectedEntryId] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [loadError, setLoadError] = useState<{ filePath?: string; message?: string } | null>(null);
  const [recoveredInfo, setRecoveredInfo] = useState<{ file: string; date?: string } | null>(null);
  const [pendingConflictStore, setPendingConflictStore] = useState<DsaStore | null>(null);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error' | 'conflict'>(
    'idle'
  );

  const [customTopicInput, setCustomTopicInput] = useState('');
  const [confirmDeleteEntryId, setConfirmDeleteEntryId] = useState<string | null>(null);
  const [missingAudioPath, setMissingAudioPath] = useState<string | null>(null);
  const [reportViewMode, setReportViewMode] = useState<'edit' | 'preview'>('edit');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [goalInput, setGoalInput] = useState('5');
  const [intervalsInput, setIntervalsInput] = useState('1, 3, 7, 21');
  const [settingsTopicInput, setSettingsTopicInput] = useState('');
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [focusOpen, setFocusOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<DsaEditorTab>(loadSessionDsaTab);
  const [confidenceHelpOpen, setConfidenceHelpOpen] = useState<boolean>(loadConfidenceHelpOpen);
  const audioInputRef = useRef<HTMLInputElement | null>(null);

  const handleSelectTab = (tab: DsaEditorTab) => {
    setActiveTab(tab);
    saveSessionDsaTab(tab);
  };

  const toggleConfidenceHelp = () => {
    setConfidenceHelpOpen((prev) => {
      const next = !prev;
      saveConfidenceHelpOpen(next);
      return next;
    });
  };

  useEffect(() => {
    if (!focusOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setFocusOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [focusOpen]);

  useEffect(() => {
    let cancelled = false;
    const loadData = async () => {
      try {
        const result = await loadDsaStoreAsync();
        if (cancelled) return;
        if ('error' in result && result.error) {
          setLoadError({ filePath: result.filePath, message: result.message });
          return;
        }
        if ('store' in result) {
          setLoadError(null);
          setDsaStore(result.store);
          setSaveState('saved');
          if (result.recoveredFrom) {
            setRecoveredInfo({
              file: result.recoveredFrom,
              date: result.recoveredDate,
            });
          } else {
            setRecoveredInfo(null);
          }
        }
      } catch {
        if (!cancelled) setLoadError({});
      }
    };
    void loadData();
    return () => {
      cancelled = true;
    };
  }, [reloadTick]);

  useEffect(() => {
    const handleImported = () => setReloadTick((t) => t + 1);
    window.addEventListener('ur-space:stores-imported', handleImported);
    return () => window.removeEventListener('ur-space:stores-imported', handleImported);
  }, []);

  const dayEntries = useMemo(
    () => dsaStore?.entries[selectedDate] ?? [],
    [dsaStore, selectedDate]
  );

  const selectedEntry: DsaProblemEntry | null = useMemo(() => {
    if (dayEntries.length === 0) return null;
    if (selectedEntryId) {
      const match = dayEntries.find((e) => e.id === selectedEntryId);
      if (match) return match;
    }
    return dayEntries[0];
  }, [dayEntries, selectedEntryId]);

  const activeAudioPath = selectedEntry?.audioFilePath?.trim() ?? '';
  const activeEntryId = selectedEntry?.id ?? '';
  const audioMissing = Boolean(activeAudioPath) && missingAudioPath === activeAudioPath;
  const audioIdentityRef = useRef<Record<string, FileIdentityResult>>({});

  useEffect(() => {
    let cancelled = false;
    if (!activeAudioPath || !activeEntryId) return;
    const bridge = getElectronBridge();
    if (!bridge?.fileExists) return;

    const verifyAudioPath = async () => {
      try {
        const exists = await bridge.fileExists!(activeAudioPath);
        if (cancelled) return;
        if (exists) {
          setMissingAudioPath(null);
          const ident = await bridge.fileIdentity?.(activeAudioPath);
          if (!cancelled && ident) {
            audioIdentityRef.current[activeAudioPath] = ident;
          }
          return;
        }

        setMissingAudioPath(activeAudioPath);
        const cachedIdent = audioIdentityRef.current[activeAudioPath] ?? null;
        const resolved = await resolveMovedFilePath(
          `dsa-audio:${activeEntryId}`,
          activeAudioPath,
          cachedIdent
        );
        if (!cancelled && resolved) {
          const oldName = getPathBasename(activeAudioPath);
          const newName = getPathBasename(resolved);
          const newIdent = await bridge.fileIdentity?.(resolved);
          if (newIdent) {
            audioIdentityRef.current[resolved] = newIdent;
          }
          setMissingAudioPath(null);
          setDsaStore((prev) => {
            if (!prev) return prev;
            const now = new Date().toISOString();
            const list = prev.entries[selectedDate] ?? [];
            const next = {
              ...prev,
              entries: {
                ...prev.entries,
                [selectedDate]: list.map((item) =>
                  item.id === activeEntryId
                    ? { ...item, audioFilePath: resolved, updatedAt: now }
                    : item
                ),
              },
            };
            scheduleDsaSave(next, (status) => {
              if (status === 'conflict') setPendingConflictStore(next);
              else if (status === 'saved') setPendingConflictStore(null);
              setSaveState(status);
            });
            return next;
          });
          nodeData.onToast?.(`Relinked explanation audio: ${oldName} -> ${newName}`);
        }
      } catch {
        if (!cancelled) {
          setMissingAudioPath(activeAudioPath);
        }
      }
    };

    void verifyAudioPath();
    const handleRecheck = () => {
      void verifyAudioPath();
    };
    window.addEventListener(RECHECK_MISSING_FILES_EVENT, handleRecheck);
    return () => {
      cancelled = true;
      window.removeEventListener(RECHECK_MISSING_FILES_EVENT, handleRecheck);
    };
  }, [activeAudioPath, activeEntryId, selectedDate, nodeData]);

  const commitStoreUpdate = (updater: (prev: DsaStore) => DsaStore) => {
    setDsaStore((prev) => {
      if (!prev) return prev;
      const next = updater(prev);
      scheduleDsaSave(next, (status) => {
        if (status === 'conflict') {
          setPendingConflictStore(next);
        } else if (status === 'saved') {
          setPendingConflictStore(null);
        }
        setSaveState(status);
      });
      return next;
    });
  };

  const updateSelectedEntry = (patch: Partial<DsaProblemEntry>) => {
    if (!selectedEntry) return;
    const targetId = selectedEntry.id;
    const now = new Date().toISOString();
    commitStoreUpdate((prev) => {
      const list = prev.entries[selectedDate] ?? [];
      return {
        ...prev,
        entries: {
          ...prev.entries,
          [selectedDate]: list.map((item) =>
            item.id === targetId ? { ...item, ...patch, updatedAt: now } : item
          ),
        },
      };
    });
  };

  const handleAddProblem = () => {
    if (!dsaStore) return;
    const newEntry = createEmptyDsaProblemEntry(selectedDate);
    commitStoreUpdate((prev) => ({
      ...prev,
      entries: {
        ...prev.entries,
        [selectedDate]: [...(prev.entries[selectedDate] ?? []), newEntry],
      },
    }));
    setSelectedEntryId(newEntry.id);
    setConfirmDeleteEntryId(null);
    nodeData.onActivity?.(`Added DSA problem on ${selectedDate}`, id);
  };

  const startRevisionEntry = (
    source: Pick<DsaProblemEntry, 'lcNumber' | 'title' | 'url' | 'difficulty' | 'topics'>,
    toastMessage: string
  ) => {
    if (!dsaStore) return;
    const revEntry = createEmptyDsaProblemEntry(selectedDate, {
      lcNumber: source.lcNumber,
      title: source.title,
      url: source.url,
      difficulty: source.difficulty,
      topics: [...source.topics],
      attemptType: 'revision',
    });
    commitStoreUpdate((prev) => ({
      ...prev,
      entries: {
        ...prev.entries,
        [selectedDate]: [...(prev.entries[selectedDate] ?? []), revEntry],
      },
    }));
    setSelectedEntryId(revEntry.id);
    setConfirmDeleteEntryId(null);
    nodeData.onToast?.(toastMessage);
    nodeData.onActivity?.(`Added DSA revision on ${selectedDate}`, id);
  };

  const handleReviseAgain = () => {
    if (!selectedEntry) return;
    startRevisionEntry(selectedEntry, 'Created revision entry for this problem.');
  };

  const handlePickWeakestForMe = () => {
    const weakest = pickWeakestDueProblem(dueItems);
    if (!weakest) return;
    startRevisionEntry(
      weakest,
      `Picked weakest due problem: ${weakest.lcNumber ? `#${weakest.lcNumber} ` : ''}${weakest.title}`
    );
  };

  const handleConfirmDeleteEntry = (entryId: string) => {
    commitStoreUpdate((prev) => {
      const remaining = (prev.entries[selectedDate] ?? []).filter((e) => e.id !== entryId);
      const nextEntries = { ...prev.entries };
      if (remaining.length > 0) {
        nextEntries[selectedDate] = remaining;
      } else {
        delete nextEntries[selectedDate];
      }
      return { ...prev, entries: nextEntries };
    });
    setConfirmDeleteEntryId(null);
    setSelectedEntryId(null);
    nodeData.onToast?.('Deleted DSA problem entry.');
  };

  const handleAddCustomTopic = () => {
    const trimmed = customTopicInput.trim();
    if (!trimmed || !selectedEntry || !dsaStore) return;
    const allKnown = [...DSA_PRESET_TOPICS, ...dsaStore.config.customTopics];
    const existingCanonical = allKnown.find((t) => t.toLowerCase() === trimmed.toLowerCase());
    const topicName = existingCanonical || trimmed;

    const nextTopics = selectedEntry.topics.includes(topicName)
      ? selectedEntry.topics
      : [...selectedEntry.topics, topicName];
    const nextCustomTopics = existingCanonical
      ? dsaStore.config.customTopics
      : [...dsaStore.config.customTopics, topicName];

    const targetId = selectedEntry.id;
    const now = new Date().toISOString();
    commitStoreUpdate((prev) => ({
      ...prev,
      config: {
        ...prev.config,
        customTopics: nextCustomTopics,
      },
      entries: {
        ...prev.entries,
        [selectedDate]: (prev.entries[selectedDate] ?? []).map((item) =>
          item.id === targetId ? { ...item, topics: nextTopics, updatedAt: now } : item
        ),
      },
    }));
    setCustomTopicInput('');
  };

  const handleOpenExternalUrl = async () => {
    const raw = selectedEntry?.url?.trim() ?? '';
    if (!raw || !isValidHttpUrl(raw)) {
      nodeData.onToast?.('Enter a valid http:// or https:// URL first.');
      return;
    }
    const bridge = getElectronBridge();
    if (bridge?.openExternalUrl) {
      const res = await bridge.openExternalUrl(raw);
      if (!res.success) {
        nodeData.onToast?.(res.error || 'Could not open URL.');
      }
      return;
    }
    window.open(raw, '_blank', 'noopener,noreferrer');
  };

  const handleBrowseAudio = async () => {
    const bridge = getElectronBridge();
    if (bridge?.selectAudioFile) {
      const picked = await bridge.selectAudioFile();
      if (picked) {
        updateSelectedEntry({ audioFilePath: picked });
      }
      return;
    }
    audioInputRef.current?.click();
  };

  const handleOpenAudio = async () => {
    const pathStr = selectedEntry?.audioFilePath?.trim() ?? '';
    if (!pathStr) return;
    const bridge = getElectronBridge();
    if (!bridge?.openPath) {
      nodeData.onToast?.('Opening local audio files is available in the Desktop app.');
      return;
    }
    const res = await bridge.openPath(pathStr);
    if (!res.success) {
      setMissingAudioPath(pathStr);
      nodeData.onToast?.(res.error || 'Could not open audio file.');
    }
  };

  const allTopicOptions = useMemo(() => {
    const custom = dsaStore?.config.customTopics ?? [];
    const merged = [...DSA_PRESET_TOPICS, ...custom];
    return Array.from(new Set(merged));
  }, [dsaStore]);

  const totalSavedProblems = useMemo(() => {
    if (!dsaStore) return 0;
    return Object.values(dsaStore.entries).reduce((sum, list) => sum + list.length, 0);
  }, [dsaStore]);

  const todaySummary = useMemo(() => {
    const count = dayEntries.length;
    const totalMinutes = dayEntries.reduce((sum, e) => sum + (e.minutes ?? 0), 0);
    const confValues = dayEntries
      .map((e) => e.confidence)
      .filter((c): c is DsaConfidence => c !== undefined);
    const avgConfidence =
      confValues.length > 0
        ? (confValues.reduce((s, c) => s + c, 0) / confValues.length).toFixed(1)
        : null;
    return { count, totalMinutes, avgConfidence };
  }, [dayEntries]);

  const isToday = selectedDate === todayKey;

  const carryOver = useMemo(() => {
    if (!dsaStore || !selectedEntry) return null;
    return findCarryOverImproveContext(dsaStore.entries, selectedEntry);
  }, [dsaStore, selectedEntry]);

  const dueItems = dsaStore ? computeDueForRevision(dsaStore, todayKey) : [];
  const streakGoal = dsaStore ? computeDsaStreakAndGoal(dsaStore, todayKey) : null;
  const weakTopics = dsaStore ? computeDsaWeakTopics(dsaStore) : null;
  const statsSummary = dsaStore ? computeDsaStatsSummary(dsaStore) : null;

  const toggleSettingsPopover = () => {
    if (!dsaStore) return;
    if (!settingsOpen) {
      setGoalInput(String(dsaStore.config.weeklyGoal));
      setIntervalsInput(dsaStore.config.reviewIntervals.join(', '));
      setSettingsTopicInput('');
      setSettingsError(null);
      setSettingsOpen(true);
    } else {
      setSettingsOpen(false);
      setSettingsError(null);
    }
  };

  const handleSaveSettings = () => {
    if (!dsaStore) return;
    const goalNum = Number(goalInput.trim());
    if (!Number.isInteger(goalNum) || goalNum < 1 || goalNum > 100) {
      setSettingsError('Weekly goal must be a whole number between 1 and 100.');
      return;
    }
    const parsedIntervals = parseReviewIntervalsInput(intervalsInput);
    if (!parsedIntervals) {
      setSettingsError('Intervals must be positive whole days separated by commas (e.g. 1, 3, 7, 21).');
      return;
    }
    commitStoreUpdate((prev) => ({
      ...prev,
      config: {
        ...prev.config,
        weeklyGoal: goalNum,
        reviewIntervals: parsedIntervals,
      },
    }));
    setSettingsError(null);
    setSettingsOpen(false);
    nodeData.onToast?.('Saved DSA goal and review interval settings.');
  };

  const handleAddConfigCustomTopic = () => {
    if (!dsaStore) return;
    const trimmed = settingsTopicInput.trim();
    if (!trimmed) return;
    const allKnown = [...DSA_PRESET_TOPICS, ...dsaStore.config.customTopics];
    if (allKnown.some((t) => t.toLowerCase() === trimmed.toLowerCase())) {
      setSettingsTopicInput('');
      return;
    }
    commitStoreUpdate((prev) => ({
      ...prev,
      config: {
        ...prev.config,
        customTopics: [...prev.config.customTopics, trimmed],
      },
    }));
    setSettingsTopicInput('');
  };

  const handleRemoveConfigCustomTopic = (topic: string) => {
    if (!dsaStore) return;
    commitStoreUpdate((prev) => ({
      ...prev,
      config: {
        ...prev.config,
        customTopics: prev.config.customTopics.filter((t) => t !== topic),
      },
    }));
  };

  const chipLabel = (entry: DsaProblemEntry) => {
    const trimmedTitle = entry.title.trim();
    if (entry.lcNumber !== undefined && trimmedTitle) {
      return `#${entry.lcNumber} ${trimmedTitle}`;
    }
    if (entry.lcNumber !== undefined) {
      return `#${entry.lcNumber}`;
    }
    if (trimmedTitle) {
      return trimmedTitle;
    }
    return 'Untitled problem';
  };

  const toggleTopic = (topic: string) => {
    if (!selectedEntry) return;
    const has = selectedEntry.topics.includes(topic);
    updateSelectedEntry({
      topics: has
        ? selectedEntry.topics.filter((t) => t !== topic)
        : [...selectedEntry.topics, topic],
    });
  };

  const toggleMistakeTag = (tag: string) => {
    if (!selectedEntry) return;
    const has = selectedEntry.mistakeTags.includes(tag);
    updateSelectedEntry({
      mistakeTags: has
        ? selectedEntry.mistakeTags.filter((t) => t !== tag)
        : [...selectedEntry.mistakeTags, tag],
    });
  };

  const handleOpenFocusMode = () => {
    nodeData.onActivity?.('Opened Focus Mode (DSA)', id);
    setFocusOpen(true);
  };

  const handleCopyAiPrompt = () => {
    if (!selectedEntry) return;
    const promptText = buildDsaAiPrompt(selectedEntry);
    const notifyCopied = () => {
      nodeData.onToast?.('Prompt copied');
    };
    void (async () => {
      try {
        await navigator.clipboard.writeText(promptText);
        notifyCopied();
      } catch {
        const ta = document.createElement('textarea');
        ta.value = promptText;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        notifyCopied();
      }
    })();
  };

  const renderDsaProblemWorkspace = (focusLayout = false) => (
    <>
      {/* Day Problem Chips */}
      <div className="nodrag flex items-center gap-1.5 flex-wrap pb-2.5 mb-2.5 border-b border-slate-200/70 dark:border-slate-800 shrink-0">
        {dayEntries.map((entry) => {
          const isActive = selectedEntry?.id === entry.id;
          return (
            <button
              key={entry.id}
              type="button"
              onClick={() => {
                setSelectedEntryId(entry.id);
                setConfirmDeleteEntryId(null);
              }}
              className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition max-w-[200px] truncate ${
                isActive
                  ? 'bg-amber-600 text-white border-amber-600 shadow-xs'
                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-amber-400'
              }`}
              title={chipLabel(entry)}
            >
              {chipLabel(entry)}
            </button>
          );
        })}
        <button
          type="button"
          onClick={handleAddProblem}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold border border-dashed border-amber-500/60 text-amber-700 dark:text-amber-300 hover:bg-amber-500/10 transition"
        >
          <Plus className="w-3.5 h-3.5" />
          Add problem
        </button>
      </div>

      {/* Editor Workspace */}
      {!selectedEntry ? (
        <div className="nodrag nowheel flex-1 min-h-0 overflow-y-auto flex flex-col items-center justify-center text-center p-6 space-y-2.5">
          <div className="w-10 h-10 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center">
            <Code2 className="w-5 h-5" />
          </div>
          <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
            No DSA problems logged for {formatReadableDate(selectedDate)}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 max-w-xs">
            Click &ldquo;+ Add problem&rdquo; to log a first solve or revision entry with audio analysis.
          </p>
          <button
            type="button"
            onClick={handleAddProblem}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold shadow-xs transition"
          >
            <Plus className="w-3.5 h-3.5" />
            Add problem
          </button>
        </div>
      ) : (
        <div className="flex-1 min-h-0 flex flex-col gap-2">
          {/* Pinned Header: LC #, Title, Difficulty, Topics + Tabs (always visible) */}
          <div
            className={`shrink-0 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 space-y-2 ${
              focusLayout ? 'p-3.5' : 'p-2.5'
            }`}
          >
            {/* Row 1: LC #, Problem Title, optional URL + Open, Revise again & Delete */}
            <div className="flex items-center gap-1.5 flex-wrap sm:flex-nowrap">
              <label className="sr-only" htmlFor={`dsa-lc-${id}`}>
                LC #
              </label>
              <input
                id={`dsa-lc-${id}`}
                type="number"
                min={1}
                value={selectedEntry.lcNumber ?? ''}
                onChange={(e) => {
                  const raw = e.target.value;
                  const num = raw === '' ? undefined : Math.max(1, Math.round(Number(raw)));
                  updateSelectedEntry({
                    lcNumber: Number.isFinite(num) ? num : undefined,
                  });
                }}
                placeholder="LC #"
                title="LeetCode problem number"
                className="nodrag w-16 shrink-0 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/60 text-xs font-semibold outline-none focus:border-amber-500"
              />
              <label className="sr-only" htmlFor={`dsa-title-${id}`}>
                Problem Title
              </label>
              <input
                id={`dsa-title-${id}`}
                type="text"
                value={selectedEntry.title}
                onChange={(e) => updateSelectedEntry({ title: e.target.value })}
                placeholder="Problem title (e.g. Middle of the Linked List)"
                className="nodrag flex-1 min-w-[140px] px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/60 text-xs font-semibold outline-none focus:border-amber-500"
              />
              <div className="flex items-center gap-1 shrink-0">
                <input
                  type="url"
                  value={selectedEntry.url ?? ''}
                  onChange={(e) => updateSelectedEntry({ url: e.target.value })}
                  placeholder="URL (optional)"
                  aria-label="Problem URL"
                  className="nodrag w-28 focus:w-44 transition-[width] px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/60 text-[11px] outline-none focus:border-amber-500"
                />
                <button
                  type="button"
                  onClick={() => void handleOpenExternalUrl()}
                  disabled={!selectedEntry.url || !isValidHttpUrl(selectedEntry.url)}
                  className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40 text-slate-600 dark:text-slate-200 transition shrink-0"
                  title="Open problem URL in browser (http/https only)"
                  aria-label="Open problem URL"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={handleReviseAgain}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-700 dark:text-amber-300 text-[11px] font-semibold transition"
                  title="Create a new revision entry for this problem today"
                >
                  <RotateCcw className="w-3 h-3" />
                  Revise
                </button>
                {confirmDeleteEntryId === selectedEntry.id ? (
                  <div className="flex items-center gap-1 bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-700 rounded-lg px-1.5 py-0.5">
                    <span className="text-[10px] font-semibold text-rose-700 dark:text-rose-200">
                      Delete?
                    </span>
                    <button
                      type="button"
                      onClick={() => handleConfirmDeleteEntry(selectedEntry.id)}
                      className="px-1.5 py-0.5 rounded bg-rose-600 hover:bg-rose-700 text-white text-[10px] font-semibold transition"
                    >
                      Yes
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteEntryId(null)}
                      className="px-1.5 py-0.5 rounded text-[10px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition"
                    >
                      No
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteEntryId(selectedEntry.id)}
                    className="p-1.5 rounded-lg hover:bg-rose-500/10 text-rose-600 dark:text-rose-400 transition"
                    title="Delete entry"
                    aria-label="Delete entry"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {/* Row 2: Difficulty chips + Custom topic input */}
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-1.5">
                <span className="text-[10.5px] font-semibold text-slate-500 dark:text-slate-400 mr-0.5">
                  Difficulty
                </span>
                {DIFFICULTIES.map((diff) => {
                  const active = selectedEntry.difficulty === diff;
                  const colorCls =
                    diff === 'Easy'
                      ? active
                        ? 'bg-emerald-600 border-emerald-600 text-white'
                        : 'border-slate-200 dark:border-slate-700 text-emerald-700 dark:text-emerald-300 bg-emerald-500/10'
                      : diff === 'Medium'
                        ? active
                          ? 'bg-amber-600 border-amber-600 text-white'
                          : 'border-slate-200 dark:border-slate-700 text-amber-700 dark:text-amber-300 bg-amber-500/10'
                        : active
                          ? 'bg-rose-600 border-rose-600 text-white'
                          : 'border-slate-200 dark:border-slate-700 text-rose-700 dark:text-rose-300 bg-rose-500/10';
                  return (
                    <button
                      key={diff}
                      type="button"
                      onClick={() =>
                        updateSelectedEntry({
                          difficulty: active ? undefined : diff,
                        })
                      }
                      className={`px-2 py-0.5 rounded-md border text-[11px] font-semibold transition ${colorCls}`}
                    >
                      {diff}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-1">
                <input
                  type="text"
                  value={customTopicInput}
                  onChange={(e) => setCustomTopicInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddCustomTopic();
                    }
                  }}
                  placeholder="+ Custom topic..."
                  aria-label="Add custom topic"
                  className="nodrag w-36 px-2 py-0.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/60 text-[11px] outline-none focus:border-indigo-500"
                />
                <button
                  type="button"
                  onClick={handleAddCustomTopic}
                  disabled={!customTopicInput.trim()}
                  className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-45 text-[11px] font-semibold transition"
                >
                  Add
                </button>
              </div>
            </div>

            {/* Row 3: Topics multi-select (pinned above tabs) */}
            <div className="nodrag nowheel max-h-[54px] overflow-y-auto flex flex-wrap gap-1 pr-0.5">
              {allTopicOptions.map((topic) => {
                const active = selectedEntry.topics.includes(topic);
                return (
                  <button
                    key={topic}
                    type="button"
                    onClick={() => toggleTopic(topic)}
                    className={`px-1.5 py-0.5 rounded-md border text-[10.5px] font-medium transition ${
                      active
                        ? 'bg-indigo-600 border-indigo-600 text-white'
                        : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/50 text-slate-600 dark:text-slate-300 hover:border-indigo-400'
                    }`}
                  >
                    {topic}
                  </button>
                );
              })}
            </div>

            {/* Editor Tabs: Solve | Review | Improve */}
            {(() => {
              const tabHasContent = getDsaTabHasContent(selectedEntry);
              return (
                <div
                  role="tablist"
                  aria-label="DSA problem sections"
                  className="nodrag flex items-center gap-1.5 pt-2 border-t border-slate-100 dark:border-slate-800"
                >
                  {DSA_EDITOR_TABS.map((tab) => {
                    const isActive = activeTab === tab.id;
                    const hasContent = tabHasContent[tab.id];
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={isActive}
                        onClick={() => handleSelectTab(tab.id)}
                        className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-semibold border transition ${
                          isActive
                            ? 'bg-amber-600 border-amber-600 text-white shadow-xs'
                            : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/60 text-slate-600 dark:text-slate-300 hover:border-amber-400'
                        }`}
                      >
                        <span>{tab.label}</span>
                        {hasContent && (
                          <span
                            aria-hidden="true"
                            className={`w-1.5 h-1.5 rounded-full ${
                              isActive ? 'bg-white' : 'bg-amber-500'
                            }`}
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
              );
            })()}
          </div>

          {/* Scrollable Tab Body */}
          <div
            className={`nodrag nowheel flex-1 min-h-0 overflow-y-auto rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 ${
              focusLayout ? 'p-4' : 'p-3'
            }`}
          >
            {/* Tab 1: Solve (Attempt Type, Result, Minutes, Confidence) */}
            {activeTab === 'solve' && (
              <div className="space-y-3">
                  {carryOver && (
                    <div className="rounded-xl border border-indigo-200 dark:border-indigo-800/80 bg-indigo-50/75 dark:bg-indigo-950/40 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <p className="text-indigo-950 dark:text-indigo-100 leading-snug">
                        <span className="font-semibold">
                          Last time ({carryOver.date}, confidence {carryOver.confidence ?? '?'}):
                        </span>{' '}
                        <span className="text-indigo-900/90 dark:text-indigo-200">
                          {carryOver.improveItemsText}
                        </span>
                      </p>
                      <div className="flex items-center gap-1 shrink-0">
                        <span className="text-[10px] font-semibold text-indigo-700 dark:text-indigo-300 mr-0.5">
                          Applied?
                        </span>
                        {APPLIED_OPTIONS.map((opt) => {
                          const active = selectedEntry.appliedPrevious === opt.value;
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              onClick={() =>
                                updateSelectedEntry({
                                  appliedPrevious: active ? undefined : opt.value,
                                })
                              }
                              className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold transition ${
                                active
                                  ? opt.value === 'yes'
                                    ? 'bg-emerald-600 border-emerald-600 text-white'
                                    : opt.value === 'partly'
                                      ? 'bg-amber-600 border-amber-600 text-white'
                                      : 'bg-rose-600 border-rose-600 text-white'
                                  : 'border-indigo-200 dark:border-indigo-700 bg-white dark:bg-slate-900 text-indigo-800 dark:text-indigo-200 hover:border-indigo-400'
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Attempt type toggle + Result chips */}
                  <div className="grid grid-cols-12 gap-3">
                    <div className="col-span-5">
                      <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                        Attempt Type
                      </p>
                      <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-100 dark:bg-slate-950/60">
                        {[
                          { value: 'first' as const, label: 'First solve' },
                          { value: 'revision' as const, label: 'Revision' },
                        ].map((opt) => (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() => updateSelectedEntry({ attemptType: opt.value })}
                            className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition ${
                              selectedEntry.attemptType === opt.value
                                ? 'bg-white dark:bg-slate-800 text-amber-600 dark:text-amber-300 shadow-xs'
                                : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="col-span-7">
                      <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                        Result
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {RESULT_OPTIONS.map((opt) => {
                          const active = selectedEntry.result === opt.value;
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              onClick={() =>
                                updateSelectedEntry({
                                  result: active ? undefined : opt.value,
                                })
                              }
                              className={`px-2 py-1 rounded-lg border text-[11px] font-semibold transition ${
                                active
                                  ? 'bg-amber-600 border-amber-600 text-white'
                                  : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/50 text-slate-600 dark:text-slate-300 hover:border-amber-400'
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  {/* Minutes + Confidence 1-5 */}
                  <div className="grid grid-cols-12 gap-3 items-start">
                    <label className="col-span-4 flex flex-col gap-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Minutes
                      <input
                        type="number"
                        min={0}
                        value={selectedEntry.minutes ?? ''}
                        onChange={(e) => {
                          const raw = e.target.value;
                          const num = raw === '' ? undefined : Math.max(0, Math.round(Number(raw)));
                          updateSelectedEntry({
                            minutes: Number.isFinite(num) ? num : undefined,
                          });
                        }}
                        placeholder="25"
                        className="nodrag px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/60 text-xs outline-none focus:border-amber-500"
                      />
                    </label>
                    <div className="col-span-8">
                      <div className="flex items-center gap-1.5 mb-1.5">
                        <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                          Confidence (1–5)
                        </span>
                        <button
                          type="button"
                          onClick={toggleConfidenceHelp}
                          aria-label="How to rate confidence"
                          aria-expanded={confidenceHelpOpen}
                          aria-controls={`dsa-confidence-guide-${id}`}
                          title="How to rate confidence"
                          className={`nodrag w-[18px] h-[18px] rounded-full border flex items-center justify-center transition ${
                            confidenceHelpOpen
                              ? 'border-amber-500/70 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                              : 'border-slate-300/90 dark:border-slate-600/80 bg-slate-100/80 dark:bg-slate-800/70 text-slate-500 dark:text-slate-300 hover:border-amber-400 hover:text-amber-600 dark:hover:text-amber-300'
                          }`}
                        >
                          <Info className="w-2.5 h-2.5 stroke-[2.2]" />
                        </button>
                      </div>

                      <div
                        id={`dsa-confidence-guide-${id}`}
                        aria-hidden={!confidenceHelpOpen}
                        className={`nodrag nowheel grid transition-[grid-template-rows,opacity,margin] duration-200 ease-out ${
                          confidenceHelpOpen
                            ? 'grid-rows-[1fr] opacity-100 mb-2'
                            : 'grid-rows-[0fr] opacity-0 pointer-events-none mb-0'
                        }`}
                      >
                        <div className="overflow-hidden min-h-0">
                          <div className="nodrag nowheel rounded-xl border border-slate-200/80 dark:border-slate-700/80 bg-white/80 dark:bg-slate-900/75 backdrop-blur-sm p-2 space-y-1">
                            {CONFIDENCE_GUIDE_LEVELS.map((item) => {
                              const isSelectedRow = selectedEntry.confidence === item.level;
                              return (
                                <div
                                  key={item.level}
                                  className={`flex items-start gap-2 rounded-lg px-2 py-1 text-[11px] leading-snug transition ${
                                    isSelectedRow
                                      ? 'bg-amber-500/12 dark:bg-amber-500/15 ring-1 ring-amber-400/70 text-slate-900 dark:text-slate-100 font-medium'
                                      : 'text-slate-600 dark:text-slate-300'
                                  }`}
                                >
                                  <span
                                    className={`w-4 h-4 rounded-full border text-[10px] font-bold flex items-center justify-center shrink-0 mt-0.5 ${item.badgeClass}`}
                                  >
                                    {item.level}
                                  </span>
                                  <span>{item.meaning}</span>
                                </div>
                              );
                            })}
                            <p className="pt-1 border-t border-slate-200/70 dark:border-slate-800 text-[10.5px] leading-snug text-slate-500 dark:text-slate-400">
                              Be honest: a lower rating brings the problem back sooner for revision. When unsure, pick the lower number.
                            </p>
                          </div>
                        </div>
                      </div>

                      <div className="flex gap-1.5">
                        {CONFIDENCE_GUIDE_LEVELS.map((item) => {
                          const active = selectedEntry.confidence === item.level;
                          return (
                            <button
                              key={item.level}
                              type="button"
                              title={`${item.level} - ${item.meaning}`}
                              onClick={() =>
                                updateSelectedEntry({
                                  confidence: active ? undefined : item.level,
                                })
                              }
                              className={`w-8 h-8 rounded-lg border text-xs font-bold transition ${
                                active
                                  ? 'bg-amber-600 border-amber-600 text-white'
                                  : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/50 text-slate-600 dark:text-slate-300 hover:border-amber-400'
                              }`}
                            >
                              {item.level}
                            </button>
                          );
                        })}
                      </div>
                      {!confidenceHelpOpen && selectedEntry.confidence !== undefined && (
                        <p className="mt-1.5 text-[11px] leading-snug text-slate-500 dark:text-slate-400">
                          {
                            CONFIDENCE_GUIDE_LEVELS.find(
                              (item) => item.level === selectedEntry.confidence
                            )?.meaning
                          }
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* Tab 2: Review (Complexity, Mistake Tags, Audio Path, AI Tool Used) */}
              {activeTab === 'review' && (
                <div className="space-y-3.5 pt-1">
                  {/* Claimed Time / Space Complexity */}
                  <div className="grid grid-cols-2 gap-2.5">
                    <label className="flex flex-col gap-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Claimed Time Complexity
                      <input
                        type="text"
                        value={selectedEntry.claimedTime ?? ''}
                        onChange={(e) => updateSelectedEntry({ claimedTime: e.target.value })}
                        placeholder="O(n)"
                        className="nodrag px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/60 text-xs font-mono outline-none focus:border-amber-500"
                      />
                    </label>
                    <label className="flex flex-col gap-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Claimed Space Complexity
                      <input
                        type="text"
                        value={selectedEntry.claimedSpace ?? ''}
                        onChange={(e) => updateSelectedEntry({ claimedSpace: e.target.value })}
                        placeholder="O(n)"
                        className="nodrag px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/60 text-xs font-mono outline-none focus:border-amber-500"
                      />
                    </label>
                  </div>

                  {/* Mistake tag chips */}
                  <div>
                    <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                      Mistake Tags
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {DSA_PRESET_MISTAKE_TAGS.map((tag) => {
                        const active = selectedEntry.mistakeTags.includes(tag);
                        return (
                          <button
                            key={tag}
                            type="button"
                            onClick={() => toggleMistakeTag(tag)}
                            className={`px-2 py-0.5 rounded-md border text-[11px] font-medium transition ${
                              active
                                ? 'bg-rose-600 border-rose-600 text-white'
                                : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/50 text-slate-600 dark:text-slate-300 hover:border-rose-400'
                            }`}
                          >
                            {tag}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Audio file path with Browse + Open + File not found state */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                        <FileAudio className="w-3.5 h-3.5 text-amber-500" />
                        Audio Recording Path
                      </span>
                      {activeAudioPath && audioMissing && (
                        <span className="px-1.5 py-0.5 rounded bg-rose-100 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300 text-[10px] font-bold uppercase tracking-wide">
                          File not found
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={selectedEntry.audioFilePath ?? ''}
                        onChange={(e) => updateSelectedEntry({ audioFilePath: e.target.value })}
                        placeholder="C:\Recordings\two-sum.m4a"
                        className={`nodrag flex-1 px-2.5 py-1.5 rounded-lg border bg-slate-50 dark:bg-slate-950/60 text-xs font-mono outline-none ${
                          activeAudioPath && audioMissing
                            ? 'border-rose-400 dark:border-rose-600 focus:border-rose-500'
                            : 'border-slate-200 dark:border-slate-700 focus:border-amber-500'
                        }`}
                      />
                      <button
                        type="button"
                        onClick={() => void handleBrowseAudio()}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-semibold transition shrink-0"
                        title="Browse audio recording (opens last used audio folder)"
                      >
                        <FolderSearch className="w-3.5 h-3.5" />
                        Browse
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleOpenAudio()}
                        disabled={!activeAudioPath || audioMissing}
                        title={audioMissing ? 'File not found' : 'Open audio recording'}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-45 text-xs font-semibold transition shrink-0"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        Open
                      </button>
                      <input
                        ref={audioInputRef}
                        type="file"
                        accept="audio/*"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) {
                            const bridgedPath = getElectronBridge()?.getPathForFile?.(f);
                            updateSelectedEntry({ audioFilePath: bridgedPath || f.name });
                          }
                          e.target.value = '';
                        }}
                      />
                    </div>
                    {activeAudioPath && audioMissing && (
                      <div
                        role="status"
                        className="flex items-center justify-between gap-2 rounded-lg border border-rose-300/80 dark:border-rose-800/80 bg-rose-50/90 dark:bg-rose-950/50 px-2.5 py-1.5 text-[11px] text-rose-800 dark:text-rose-200"
                      >
                        <span className="inline-flex items-center gap-1.5 min-w-0">
                          <AlertTriangle className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                          <span className="truncate font-medium">
                            File not found: {getPathBasename(activeAudioPath) || activeAudioPath}
                          </span>
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleBrowseAudio()}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white dark:bg-slate-900 border border-rose-300 dark:border-rose-700 hover:bg-rose-100 dark:hover:bg-rose-900/60 text-rose-700 dark:text-rose-200 text-[10.5px] font-semibold shrink-0 transition"
                        >
                          <FolderSearch className="w-3 h-3" />
                          Browse
                        </button>
                      </div>
                    )}
                  </div>

                  {/* AI tool chips */}
                  <div>
                    <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                      AI Tool Used
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {AI_TOOL_OPTIONS.map((tool) => {
                        const active = selectedEntry.aiTool === tool.value;
                        return (
                          <button
                            key={tool.value}
                            type="button"
                            onClick={() =>
                              updateSelectedEntry({
                                aiTool: active ? undefined : tool.value,
                              })
                            }
                            className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition ${
                              active
                                ? 'bg-indigo-600 border-indigo-600 text-white'
                                : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/50 text-slate-600 dark:text-slate-300 hover:border-indigo-400'
                            }`}
                          >
                            {tool.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              {/* Tab 3: Improve (AI report + score, Copy AI prompt, Re-read, Preview, What to improve next, Applied) */}
              {activeTab === 'improve' && (
                <div className="space-y-3.5 pt-1">
                  {/* AI analysis report textarea + Copy AI prompt + Re-read + AI Score */}
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label
                        htmlFor={`dsa-report-${id}`}
                        className="text-[11px] font-semibold text-slate-600 dark:text-slate-300"
                      >
                        AI analysis report
                      </label>
                      <div className="flex items-center gap-1.5">
                        <label className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300 mr-1">
                          <span>Score</span>
                          <input
                            type="number"
                            min={0}
                            max={10}
                            step={0.5}
                            value={selectedEntry.aiScore ?? ''}
                            onChange={(e) => {
                              const raw = e.target.value;
                              if (raw === '') {
                                updateSelectedEntry({ aiScore: undefined });
                                return;
                              }
                              const n = Number(raw);
                              if (Number.isFinite(n)) {
                                updateSelectedEntry({
                                  aiScore: Math.max(0, Math.min(10, Math.round(n * 10) / 10)),
                                });
                              }
                            }}
                            placeholder="—"
                            className="nodrag w-14 px-2 py-0.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/60 text-xs font-mono text-center outline-none focus:border-amber-500"
                          />
                          <span className="text-slate-400">/10</span>
                        </label>
                        <button
                          type="button"
                          onClick={() =>
                            setReportViewMode((m) => (m === 'edit' ? 'preview' : 'edit'))
                          }
                          className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-semibold transition ${
                            reportViewMode === 'preview'
                              ? 'bg-amber-600 border-amber-600 text-white'
                              : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200'
                          }`}
                          title="Toggle between raw markdown editor and safe preview"
                        >
                          {reportViewMode === 'preview' ? (
                            <>
                              <Pencil className="w-3 h-3" />
                              Edit
                            </>
                          ) : (
                            <>
                              <Eye className="w-3 h-3" />
                              Preview
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const parsed = parseDsaAiReport(selectedEntry.aiReport);
                            if (!parsed.found) {
                              nodeData.onToast?.('No SCORE or IMPROVE_NEXT section found in report.');
                              return;
                            }
                            const patch: Partial<DsaProblemEntry> = {};
                            if (parsed.aiScore !== null) patch.aiScore = parsed.aiScore;
                            if (parsed.improveItems.length > 0) {
                              patch.improveItems = parsed.improveItems;
                              patch.improveNext = parsed.improveNext;
                            }
                            updateSelectedEntry(patch);
                            nodeData.onToast?.('Updated score & action items from report.');
                          }}
                          disabled={!selectedEntry.aiReport.trim()}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-45 text-[11px] font-semibold transition"
                          title="Re-extract SCORE and IMPROVE_NEXT bullets from the AI report"
                        >
                          <RefreshCw className="w-3 h-3" />
                          Re-read from report
                        </button>
                        <button
                          type="button"
                          onClick={handleCopyAiPrompt}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-semibold shadow-xs transition"
                        >
                          <ClipboardCopy className="w-3 h-3" />
                          Copy AI prompt
                        </button>
                      </div>
                    </div>
                    {reportViewMode === 'preview' ? (
                      <div className="nodrag nowheel select-text min-h-[152px] max-h-64 overflow-y-auto px-3 py-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-950/60 text-xs leading-relaxed space-y-2">
                        {selectedEntry.aiReport.trim() === '' ? (
                          <p className="text-slate-400 dark:text-slate-500 italic">
                            No AI analysis report to preview yet.
                          </p>
                        ) : (
                          parseMinimalMarkdownBlocks(selectedEntry.aiReport).map((block, bIdx) => {
                            if (block.type === 'heading') {
                              const sizeCls =
                                block.level === 1
                                  ? 'text-sm font-bold text-slate-900 dark:text-white'
                                  : block.level === 2
                                    ? 'text-xs font-bold text-slate-900 dark:text-slate-100'
                                    : 'text-xs font-semibold text-slate-800 dark:text-slate-200';
                              return (
                                <h4 key={bIdx} className={sizeCls}>
                                  {renderInlineTokens(block.inlines)}
                                </h4>
                              );
                            }
                            if (block.type === 'list') {
                              return (
                                <ul key={bIdx} className="list-disc pl-4 space-y-1 text-slate-700 dark:text-slate-200">
                                  {block.items.map((item, liIdx) => (
                                    <li key={liIdx}>{renderInlineTokens(item)}</li>
                                  ))}
                                </ul>
                              );
                            }
                            if (block.type === 'codeBlock') {
                              return (
                                <pre
                                  key={bIdx}
                                  className="nowheel p-2 rounded-lg bg-slate-900 text-slate-100 text-[11px] font-mono overflow-x-auto"
                                >
                                  <code>{block.code}</code>
                                </pre>
                              );
                            }
                            return (
                              <p key={bIdx} className="text-slate-700 dark:text-slate-200">
                                {renderInlineTokens(block.inlines)}
                              </p>
                            );
                          })
                        )}
                      </div>
                    ) : (
                      <textarea
                        id={`dsa-report-${id}`}
                        rows={focusLayout ? 9 : 7}
                        value={selectedEntry.aiReport}
                        onChange={(e) => {
                          const nextReport = e.target.value;
                          const parsed = parseDsaAiReport(nextReport);
                          const patch: Partial<DsaProblemEntry> = { aiReport: nextReport };
                          if (selectedEntry.aiScore === undefined && parsed.aiScore !== null) {
                            patch.aiScore = parsed.aiScore;
                          }
                          if (
                            selectedEntry.improveNext.trim() === '' &&
                            selectedEntry.improveItems.length === 0 &&
                            parsed.improveItems.length > 0
                          ) {
                            patch.improveItems = parsed.improveItems;
                            patch.improveNext = parsed.improveNext;
                          }
                          updateSelectedEntry(patch);
                        }}
                        placeholder="Paste the AI interview critique here..."
                        className="nodrag nowheel w-full resize-y px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/60 text-xs leading-relaxed outline-none focus:border-amber-500"
                      />
                    )}
                    {selectedEntry.aiReport.trim() !== '' &&
                      (() => {
                        const parsedPreview = parseDsaAiReport(selectedEntry.aiReport);
                        const parts: string[] = [];
                        if (parsedPreview.aiScore !== null) {
                          parts.push(`score ${parsedPreview.aiScore}`);
                        }
                        if (parsedPreview.improveItems.length > 0) {
                          parts.push(
                            `${parsedPreview.improveItems.length} ${
                              parsedPreview.improveItems.length === 1
                                ? 'improve point'
                                : 'improve points'
                            }`
                          );
                        }
                        if (parsedPreview.drillSummary) {
                          parts.push(`drill ${parsedPreview.drillSummary}`);
                        }
                        if (parts.length > 0) {
                          return (
                            <p className="text-[11px] text-emerald-700 dark:text-emerald-400">
                              Read from report: {parts.join(' · ')}
                            </p>
                          );
                        }
                        return (
                          <p className="text-[11px] text-amber-700 dark:text-amber-300">
                            Could not read the format. Fill the score and improve points manually.
                          </p>
                        );
                      })()}
                  </div>

                  {/* What to improve next textarea + Checklist items */}
                  <div className="space-y-2">
                    <label
                      htmlFor={`dsa-improve-${id}`}
                      className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300"
                    >
                      What to improve next
                    </label>
                    {selectedEntry.improveItems.length > 0 && (
                      <div className="space-y-1 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-2">
                        {selectedEntry.improveItems.map((item) => (
                          <label
                            key={item.id}
                            className="flex items-start gap-2 text-xs cursor-pointer select-none"
                          >
                            <input
                              type="checkbox"
                              checked={item.done}
                              onChange={() =>
                                updateSelectedEntry({
                                  improveItems: selectedEntry.improveItems.map((it) =>
                                    it.id === item.id ? { ...it, done: !it.done } : it
                                  ),
                                })
                              }
                              className="mt-0.5 accent-emerald-600 rounded"
                            />
                            <span
                              className={
                                item.done
                                  ? 'line-through text-slate-400 dark:text-slate-500'
                                  : 'text-slate-700 dark:text-slate-200'
                              }
                            >
                              {item.text}
                            </span>
                          </label>
                        ))}
                      </div>
                    )}
                    <textarea
                      id={`dsa-improve-${id}`}
                      rows={focusLayout ? 5 : 4}
                      value={selectedEntry.improveNext}
                      onChange={(e) => updateSelectedEntry({ improveNext: e.target.value })}
                      placeholder="Key action items to apply before your next solve or revision..."
                      className="nodrag nowheel w-full resize-y px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/60 text-xs leading-relaxed outline-none focus:border-amber-500"
                    />
                  </div>

                  {/* Applied last time's advice? Yes/Partly/No */}
                  <div>
                    <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                      Applied last time&apos;s advice?
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {APPLIED_OPTIONS.map((opt) => {
                        const active = selectedEntry.appliedPrevious === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() =>
                              updateSelectedEntry({
                                appliedPrevious: active ? undefined : opt.value,
                              })
                            }
                            className={`px-3 py-1 rounded-lg border text-[11px] font-semibold transition ${
                              active
                                ? opt.value === 'yes'
                                  ? 'bg-emerald-600 border-emerald-600 text-white'
                                  : opt.value === 'partly'
                                    ? 'bg-amber-600 border-amber-600 text-white'
                                    : 'bg-rose-600 border-rose-600 text-white'
                                : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/50 text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}
          </div>
        </div>
      )}

      {/* Sticky Footer: Copy AI prompt · Saved status · Add problem */}
      <div className="nodrag shrink-0 mt-2 pt-2 border-t border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={handleCopyAiPrompt}
          disabled={!selectedEntry}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-white text-[11px] font-semibold shadow-xs transition"
          title="Copy tailored interviewer AI prompt for this problem"
        >
          <ClipboardCopy className="w-3 h-3" />
          Copy AI prompt
        </button>

        <span
          className={`text-[11px] font-medium ${
            saveState === 'error' || saveState === 'conflict'
              ? 'text-red-600 dark:text-red-400 font-semibold'
              : saveState === 'saving'
                ? 'text-amber-600 dark:text-amber-400'
                : 'text-emerald-600 dark:text-emerald-400'
          }`}
        >
          {saveState === 'error'
            ? 'Save error'
            : saveState === 'conflict'
              ? 'Disk conflict'
              : saveState === 'saving'
                ? 'Saving...'
                : 'Saved'}
        </span>

        <button
          type="button"
          onClick={handleAddProblem}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-amber-500/60 bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-300 text-[11px] font-semibold transition"
        >
          <Plus className="w-3 h-3" />
          Add problem
        </button>
      </div>
    </>
  );

  return (
    <div
      onWheelCapture={handleCtrlWheelZoom}
      className={`group/card bg-white dark:bg-slate-900 border-2 rounded-2xl shadow-xl w-[1000px] min-w-[1000px] max-w-[1000px] h-[720px] min-h-[720px] max-h-[720px] flex flex-col overflow-hidden text-slate-800 dark:text-slate-100 transition-all ${
        selected
          ? 'border-amber-500 ring-2 ring-amber-500/80 shadow-2xl'
          : `border-slate-200 dark:border-slate-700/80 hover:border-amber-400 ${nodeData.positionLocked ? LOCKED_CARD_RING_CLASS : ''}`
      }`}
    >
      <Handle
        type="target"
        position={Position.Top}
        className={`!w-2.5 !h-2.5 !bg-amber-500 transition-opacity opacity-0 group-hover/card:opacity-100 ${
          selected ? '!opacity-100' : ''
        }`}
      />

      {/* Top Header + Date Navigator + Save Indicator */}
      <div className="flex items-center justify-between gap-4 px-5 py-3 border-b border-slate-100 dark:border-slate-800 shrink-0 bg-slate-50/80 dark:bg-slate-900/95">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
            <Code2 className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h3 className="font-semibold tracking-[-0.02em] text-base leading-tight">
                {nodeData.title || 'DSA Journal'}
              </h3>
              {saveState === 'error' ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-100 dark:bg-red-950/70 text-red-700 dark:text-red-300 text-[11px] font-semibold">
                  Save Error
                </span>
              ) : saveState === 'saving' ? (
                <span className="text-[11px] font-medium text-amber-600 dark:text-amber-400">
                  Saving...
                </span>
              ) : saveState === 'saved' ? (
                <span className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                  Saved
                </span>
              ) : null}
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-300">
              {dsaStore
                ? `${totalSavedProblems} saved ${totalSavedProblems === 1 ? 'problem' : 'problems'}`
                : 'Personal offline DSA tracker'}
            </p>
          </div>
        </div>

        {/* Date Navigator */}
        <div className="nodrag flex items-center gap-1.5 bg-white dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700 rounded-xl px-2 py-1 shadow-xs">
          <button
            type="button"
            onClick={() => {
              setSelectedDate(shiftDateKey(selectedDate, -1));
              setSelectedEntryId(null);
              setConfirmDeleteEntryId(null);
            }}
            className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-200 transition"
            title="Previous day"
            aria-label="Previous day"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>

          <div className="flex items-center gap-1.5 px-2 min-w-[175px] justify-center">
            <Calendar className="w-3.5 h-3.5 text-amber-500 shrink-0" />
            <span className="text-xs font-semibold tracking-tight">
              {formatReadableDate(selectedDate)}
            </span>
          </div>

          <button
            type="button"
            onClick={() => {
              setSelectedDate(shiftDateKey(selectedDate, 1));
              setSelectedEntryId(null);
              setConfirmDeleteEntryId(null);
            }}
            className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-200 transition"
            title="Next day"
            aria-label="Next day"
          >
            <ChevronRight className="w-4 h-4" />
          </button>

          <div className="w-[1px] h-4 bg-slate-200 dark:bg-slate-700 mx-0.5" />

          <button
            type="button"
            onClick={() => {
              setSelectedDate(todayKey);
              setSelectedEntryId(null);
              setConfirmDeleteEntryId(null);
            }}
            disabled={isToday}
            className={`px-2 py-1 rounded-lg text-[11px] font-semibold transition ${
              isToday
                ? 'bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-300 cursor-default'
                : 'hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-200'
            }`}
          >
            Today
          </button>
        </div>

        {/* Export + Focus + History + Delete Card (Layout only) */}
        <div className="nodrag flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              nodeData.onActivity?.('Opened Export report (DSA)', id);
              setExportOpen(true);
            }}
            disabled={!dsaStore}
            className="p-1.5 hover:bg-slate-200/70 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 rounded-lg transition disabled:opacity-40"
            title="Export report"
            aria-label="Export report"
          >
            <Download className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={handleOpenFocusMode}
            disabled={!dsaStore}
            className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-amber-500/30 bg-white dark:bg-slate-800 hover:bg-amber-50 dark:hover:bg-amber-950/40 text-amber-600 dark:text-amber-300 text-[11px] font-semibold transition disabled:opacity-40"
            title="Open DSA Focus Mode"
            aria-label="Open DSA Focus Mode"
          >
            <Maximize2 className="w-3.5 h-3.5" />
            <span>Focus</span>
          </button>
          <button
            type="button"
            onClick={() => setHistoryOpen(true)}
            disabled={!dsaStore}
            className="p-1.5 hover:bg-slate-200/70 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 rounded-lg transition disabled:opacity-40"
            title="DSA history, search & 14-day chart"
            aria-label="Open DSA history"
          >
            <History className="w-4 h-4" />
          </button>
          <CardPositionLockButton
            locked={Boolean(nodeData.positionLocked)}
            onToggle={() => nodeData.onTogglePositionLock?.(id)}
          />
          <button
            type="button"
            onClick={() => nodeData.onDelete?.(id)}
            className="p-1.5 hover:bg-red-500/10 text-red-500 rounded-lg transition"
            title="Remove DSA card (problems stay saved)"
            aria-label="Remove DSA card"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Main Body */}
      <div className="flex-1 min-h-0 p-4 overflow-hidden flex flex-col">
        {saveState === 'conflict' && dsaStore && (
          <div className="nodrag mb-2.5 shrink-0 rounded-xl border border-red-400/80 bg-red-50/90 dark:bg-red-950/60 px-3 py-2 flex items-center justify-between gap-2 text-xs text-red-900 dark:text-red-100">
            <span className="font-semibold truncate">
              Data changed on disk by another process - reload
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setPendingConflictStore(null);
                  setSaveState('idle');
                  setReloadTick((t) => t + 1);
                }}
                className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-red-300 dark:border-red-700 text-[11px] font-semibold transition"
              >
                Reload
              </button>
              <button
                type="button"
                onClick={() => {
                  void (async () => {
                    const target = pendingConflictStore ?? dsaStore;
                    const res = await saveDsaStoreDetailedAsync(target, { force: true });
                    if (res.ok) {
                      setDsaStore(target);
                      setPendingConflictStore(null);
                      setSaveState('saved');
                      nodeData.onToast?.('Overwrote disk DSA data with current changes.');
                    } else {
                      setSaveState('error');
                    }
                  })();
                }}
                className="px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-semibold transition"
              >
                Overwrite
              </button>
            </div>
          </div>
        )}

        {recoveredInfo && dsaStore && (
          <div className="nodrag mb-2.5 shrink-0 rounded-xl border border-amber-400/70 bg-amber-50/90 dark:bg-amber-950/60 px-3 py-2 flex items-center justify-between gap-2 text-xs text-amber-900 dark:text-amber-100">
            <span className="truncate">
              <strong>Recovered from backup, not saved yet:</strong> {recoveredInfo.file}
              {recoveredInfo.date ? ` (${new Date(recoveredInfo.date).toLocaleString()})` : ''}
            </span>
            <button
              type="button"
              onClick={() => {
                void (async () => {
                  const ok = await acceptDsaRecoveryAsync(dsaStore);
                  if (ok) {
                    setRecoveredInfo(null);
                    setSaveState('saved');
                    nodeData.onToast?.('Recovered DSA log confirmed and saved.');
                  } else {
                    setSaveState('error');
                  }
                })();
              }}
              className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-semibold shrink-0 transition"
            >
              Continue with recovered data
            </button>
          </div>
        )}

        {loadError ? (
          <div className="flex-1 flex items-center justify-center">
            <div className="max-w-md w-full rounded-2xl border-2 border-red-400/60 dark:border-red-500/50 bg-red-50/70 dark:bg-red-950/30 p-5 space-y-3">
              <div className="flex items-start gap-3">
                <AlertTriangle className="w-5 h-5 text-red-500 shrink-0 mt-0.5" />
                <div>
                  <h4 className="font-semibold text-sm text-red-700 dark:text-red-300">
                    Unable to Load DSA File
                  </h4>
                  <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">
                    {loadError.message ||
                      'UR_SPACE refused to overwrite your DSA logs because the file and backups could not be parsed cleanly.'}
                  </p>
                </div>
              </div>
              {loadError.filePath && (
                <p className="text-[11px] font-mono bg-white/80 dark:bg-slate-900 p-2 rounded-lg border border-slate-200 dark:border-slate-700 break-all select-text">
                  {loadError.filePath}
                </p>
              )}
              <button
                type="button"
                onClick={() => setReloadTick((t) => t + 1)}
                className="nodrag inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold transition"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Retry Load
              </button>
            </div>
          </div>
        ) : !dsaStore ? (
          <div className="flex-1 flex items-center justify-center text-xs font-medium text-slate-500 dark:text-slate-300">
            Loading DSA journal...
          </div>
        ) : (
          <>
            {/* Compact Stats Strip */}
            {statsSummary && (() => {
              const { Easy, Medium, Hard } = statsSummary.difficultySplit;
              const diffTotal = Easy + Medium + Hard;
              const easyPct = diffTotal > 0 ? (Easy / diffTotal) * 100 : 0;
              const medPct = diffTotal > 0 ? (Medium / diffTotal) * 100 : 0;
              const hardPct = diffTotal > 0 ? (Hard / diffTotal) * 100 : 0;

              const series = statsSummary.aiScoreSeries;
              const svgW = 84;
              const svgH = 20;
              const sparkPoints =
                series.length === 1
                  ? `4,${(svgH - 3 - ((series[0].score / 10) * (svgH - 6))).toFixed(1)} ${svgW - 4},${(
                      svgH -
                      3 -
                      ((series[0].score / 10) * (svgH - 6))
                    ).toFixed(1)}`
                  : series
                      .map((p, idx) => {
                        const x = 4 + (idx / Math.max(1, series.length - 1)) * (svgW - 8);
                        const y = svgH - 3 - (Math.max(0, Math.min(10, p.score)) / 10) * (svgH - 6);
                        return `${x.toFixed(1)},${y.toFixed(1)}`;
                      })
                      .join(' ');

              return (
                <div className="nodrag shrink-0 mb-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 px-3 py-2 grid grid-cols-7 gap-2 items-center">
                  <div className="px-1">
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">Total</div>
                    <div className="text-xs font-bold text-slate-800 dark:text-slate-100">
                      {statsSummary.totalProblems}
                    </div>
                  </div>
                  <div className="px-1 border-l border-slate-200/80 dark:border-slate-800">
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">Unique</div>
                    <div className="text-xs font-bold text-slate-800 dark:text-slate-100">
                      {statsSummary.uniqueProblems}
                    </div>
                  </div>
                  <div className="px-1 border-l border-slate-200/80 dark:border-slate-800">
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">Revisions</div>
                    <div className="text-xs font-bold text-sky-600 dark:text-sky-400">
                      {statsSummary.revisionsDone}
                    </div>
                  </div>
                  <div className="px-1 border-l border-slate-200/80 dark:border-slate-800">
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">Avg min</div>
                    <div className="text-xs font-bold text-slate-800 dark:text-slate-100">
                      {statsSummary.avgMinutes !== null ? `${statsSummary.avgMinutes}m` : '—'}
                    </div>
                  </div>

                  {/* Difficulty Split */}
                  <div className="px-1.5 border-l border-slate-200/80 dark:border-slate-800 space-y-1">
                    <div className="flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400">
                      <span>E/M/H</span>
                      <span className="font-semibold text-slate-700 dark:text-slate-200">
                        {Easy}/{Medium}/{Hard}
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden flex">
                      {diffTotal > 0 && (
                        <>
                          {Easy > 0 && (
                            <div
                              className="h-full bg-emerald-500"
                              style={{ width: `${easyPct}%` }}
                              title={`Easy: ${Easy}`}
                            />
                          )}
                          {Medium > 0 && (
                            <div
                              className="h-full bg-amber-500"
                              style={{ width: `${medPct}%` }}
                              title={`Medium: ${Medium}`}
                            />
                          )}
                          {Hard > 0 && (
                            <div
                              className="h-full bg-rose-500"
                              style={{ width: `${hardPct}%` }}
                              title={`Hard: ${Hard}`}
                            />
                          )}
                        </>
                      )}
                    </div>
                  </div>

                  {/* Avg AI Score Trend (Last 10) */}
                  <div className="px-1.5 border-l border-slate-200/80 dark:border-slate-800">
                    <div className="flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400">
                      <span>AI avg</span>
                      <span className="font-semibold text-amber-600 dark:text-amber-400">
                        {statsSummary.avgAiScoreLast10 !== null
                          ? `${statsSummary.avgAiScoreLast10}/10`
                          : '—'}
                      </span>
                    </div>
                    {series.length > 0 ? (
                      <svg
                        viewBox={`0 0 ${svgW} ${svgH}`}
                        className="w-full h-5 overflow-visible"
                        aria-label="AI score trend over last 10 scored entries"
                      >
                        <polyline
                          fill="none"
                          stroke="#f59e0b"
                          strokeWidth="1.75"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          points={sparkPoints}
                        />
                      </svg>
                    ) : (
                      <div className="h-5 flex items-center text-[10px] text-slate-400 dark:text-slate-500">
                        No AI scores
                      </div>
                    )}
                  </div>

                  {/* Advice Applied Rate */}
                  <div className="px-1 border-l border-slate-200/80 dark:border-slate-800">
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">Applied</div>
                    <div className="text-xs font-bold text-emerald-600 dark:text-emerald-400">
                      {statsSummary.adviceAppliedRatePct !== null
                        ? `${statsSummary.adviceAppliedRatePct}%`
                        : '—'}
                    </div>
                  </div>
                </div>
              );
            })()}

            <div className="flex-1 min-h-0 grid grid-cols-12 gap-3.5">
            {/* Left Column (8 cols): Problem chips + Selected Problem Editor */}
            <section className="col-span-8 min-h-0 flex flex-col rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 p-3.5">
              {focusOpen ? (
                <div className="flex-1 flex items-center justify-center text-xs font-medium text-slate-500 dark:text-slate-300">
                  Editing in DSA Focus Mode...
                </div>
              ) : (
                renderDsaProblemWorkspace(false)
              )}
            </section>

            {/* Right Column (4 cols): Today Summary + Phase 2 Placeholders */}
            <div className="nodrag nowheel col-span-4 min-h-0 overflow-y-auto space-y-3 pr-0.5">
              {/* Today Summary */}
              <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 p-3.5 space-y-2.5">
                <h4 className="font-semibold tracking-[-0.02em] text-sm flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4 text-amber-500" />
                  Today Summary
                </h4>
                <div className="grid grid-cols-3 gap-2">
                  <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-2 text-center">
                    <p className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                      Problems
                    </p>
                    <p className="text-sm font-bold text-slate-800 dark:text-slate-100 mt-0.5">
                      {todaySummary.count}
                    </p>
                  </div>
                  <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-2 text-center">
                    <p className="text-[10px] font-medium text-slate-500 dark:text-slate-400 flex items-center justify-center gap-0.5">
                      <Clock className="w-2.5 h-2.5" /> Minutes
                    </p>
                    <p className="text-sm font-bold text-slate-800 dark:text-slate-100 mt-0.5">
                      {todaySummary.totalMinutes}
                    </p>
                  </div>
                  <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-2 text-center">
                    <p className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                      Avg Conf.
                    </p>
                    <p className="text-sm font-bold text-amber-600 dark:text-amber-400 mt-0.5">
                      {todaySummary.avgConfidence ?? '—'}
                    </p>
                  </div>
                </div>
              </section>

              {/* Due for revision */}
              <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <h4 className="font-semibold tracking-[-0.02em] text-xs flex items-center gap-1.5 text-slate-700 dark:text-slate-200">
                      <RotateCcw className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                      Due for revision
                    </h4>
                    {dueItems.length > 0 && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-sky-100 dark:bg-sky-950/70 text-sky-700 dark:text-sky-300 font-semibold">
                        {dueItems.length}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={handlePickWeakestForMe}
                    disabled={dueItems.length === 0}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-semibold transition shrink-0 ${
                      dueItems.length > 0
                        ? 'bg-sky-600 hover:bg-sky-700 text-white shadow-xs'
                        : 'bg-slate-200/70 dark:bg-slate-800 text-slate-400 dark:text-slate-500 cursor-not-allowed'
                    }`}
                    title="Create revision entry for weakest due problem (lowest confidence, then most overdue)"
                  >
                    <Wand2 className="w-3 h-3" />
                    Pick for me
                  </button>
                </div>

                {dueItems.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400 py-1">
                    Nothing due. Nice.
                  </p>
                ) : (
                  <div className="nowheel space-y-1.5 max-h-48 overflow-y-auto pr-0.5">
                    {dueItems.map((item) => {
                      const overdueText =
                        item.daysOverdue > 0 ? `${item.daysOverdue}d overdue` : 'Due today';
                      const confText =
                        item.lastConfidence !== null ? `Conf ${item.lastConfidence}/5` : 'No conf';
                      return (
                        <button
                          key={item.problemKey}
                          type="button"
                          onClick={() =>
                            startRevisionEntry(
                              item,
                              `Started revision for ${item.lcNumber ? `#${item.lcNumber} ` : ''}${item.title}`
                            )
                          }
                          className="w-full text-left rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-sky-400 dark:hover:border-sky-500 px-2.5 py-2 transition group"
                          title={`Last logged ${item.latestDate} · Stage ${item.stage} · Next due ${item.nextDue}`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                              {item.lcNumber !== undefined ? `#${item.lcNumber} ` : ''}
                              {item.title}
                            </span>
                            <span
                              className={`text-[10px] px-1.5 py-0.5 rounded font-semibold shrink-0 ${
                                item.daysOverdue > 0
                                  ? 'bg-rose-100 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300'
                                  : 'bg-sky-100 dark:bg-sky-950/70 text-sky-700 dark:text-sky-300'
                              }`}
                            >
                              {overdueText}
                            </span>
                          </div>
                          <div className="mt-1 flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400">
                            <span>{confText}</span>
                            <span className="text-sky-600 dark:text-sky-400 opacity-0 group-hover:opacity-100 transition font-medium">
                              + Revise on {selectedDate}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Weak topics */}
              <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="font-semibold tracking-[-0.02em] text-xs flex items-center gap-1.5 text-slate-700 dark:text-slate-200">
                    <Target className="w-3.5 h-3.5 text-rose-500" />
                    Weak topics
                  </h4>
                  <span className="text-[10px] text-slate-400 dark:text-slate-500">
                    Min 2 entries
                  </span>
                </div>

                {weakTopics && weakTopics.weakestTop5.length === 0 ? (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Log at least 2 entries in a topic to surface weak areas.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {weakTopics?.weakestTop5.map((t) => (
                      <div key={t.topic} className="space-y-1">
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                              {t.topic}
                            </span>
                            <span className="px-1.5 py-0.2 rounded bg-rose-100 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300 text-[9px] font-semibold uppercase tracking-wide shrink-0">
                              practise
                            </span>
                          </div>
                          <span className="text-[10px] text-slate-500 dark:text-slate-400 shrink-0">
                            {t.count}x · {t.avgConfidence !== null ? `${t.avgConfidence.toFixed(1)}/5` : 'No conf'} · {t.failSolutionRatePct}% fail/sol
                          </span>
                        </div>
                        <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              t.weaknessScore >= 60
                                ? 'bg-rose-500'
                                : t.weaknessScore >= 35
                                ? 'bg-amber-500'
                                : 'bg-emerald-500'
                            }`}
                            style={{ width: `${Math.max(8, t.weaknessScore)}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {weakTopics && (
                  <div className="pt-1 border-t border-slate-200/80 dark:border-slate-800 space-y-1.5">
                    <div className="flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400">
                      <span className="font-medium">Never practised (presets)</span>
                      <span>{weakTopics.neverPractisedPreset.length}</span>
                    </div>
                    {weakTopics.neverPractisedPreset.length === 0 ? (
                      <p className="text-[10px] text-emerald-600 dark:text-emerald-400 font-medium">
                        Every preset topic attempted!
                      </p>
                    ) : (
                      <div className="nowheel flex flex-wrap gap-1 max-h-20 overflow-y-auto pr-0.5">
                        {weakTopics.neverPractisedPreset.map((topic) => (
                          <span
                            key={topic}
                            className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-[10px] text-slate-500 dark:text-slate-400"
                          >
                            {topic}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </section>

              {/* Streak & goal */}
              <section className="relative rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="font-semibold tracking-[-0.02em] text-xs flex items-center gap-1.5 text-slate-700 dark:text-slate-200">
                    <Flame className="w-3.5 h-3.5 text-emerald-500" />
                    Streak &amp; goal
                  </h4>
                  <button
                    type="button"
                    onClick={toggleSettingsPopover}
                    className={`p-1 rounded-lg border text-slate-500 dark:text-slate-400 transition ${
                      settingsOpen
                        ? 'border-amber-400 bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-300'
                        : 'border-transparent hover:border-slate-200 dark:hover:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                    title="Goal, intervals & custom topics settings"
                    aria-label="DSA settings"
                  >
                    <Settings className="w-3.5 h-3.5" />
                  </button>
                </div>

                {streakGoal && (
                  <>
                    <div className="grid grid-cols-3 gap-1.5">
                      <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-2 py-1.5">
                        <div className="text-[10px] text-slate-500 dark:text-slate-400">Current</div>
                        <div className="text-sm font-bold text-emerald-600 dark:text-emerald-400">
                          {streakGoal.currentStreak}d
                        </div>
                      </div>
                      <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-2 py-1.5">
                        <div className="text-[10px] text-slate-500 dark:text-slate-400">Best</div>
                        <div className="text-sm font-bold text-slate-800 dark:text-slate-100">
                          {streakGoal.bestStreak}d
                        </div>
                      </div>
                      <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-2 py-1.5">
                        <div className="text-[10px] text-slate-500 dark:text-slate-400">This week</div>
                        <div className="text-sm font-bold text-slate-800 dark:text-slate-100">
                          {streakGoal.weekCount}/{streakGoal.weeklyGoal}
                        </div>
                      </div>
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400">
                        <span>Weekly target</span>
                        <span className="font-semibold text-slate-700 dark:text-slate-200">
                          {streakGoal.weekProgressPct}%
                          {streakGoal.weekRemaining > 0
                            ? ` (${streakGoal.weekRemaining} to go)`
                            : ' (Goal hit!)'}
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${
                            streakGoal.weekCount >= streakGoal.weeklyGoal
                              ? 'bg-emerald-500'
                              : 'bg-amber-500'
                          }`}
                          style={{ width: `${streakGoal.weekProgressPct}%` }}
                        />
                      </div>
                    </div>
                  </>
                )}

                {settingsOpen && (
                  <div className="nodrag rounded-xl border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 p-3 space-y-2.5 shadow-lg">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold text-slate-800 dark:text-slate-100">
                        DSA Preferences
                      </span>
                      <button
                        type="button"
                        onClick={() => setSettingsOpen(false)}
                        className="p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                        aria-label="Close settings"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <label className="block space-y-1">
                        <span className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                          Weekly goal
                        </span>
                        <input
                          type="number"
                          min={1}
                          max={100}
                          value={goalInput}
                          onChange={(e) => setGoalInput(e.target.value)}
                          className="w-full px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-amber-500"
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                          Intervals (days)
                        </span>
                        <input
                          type="text"
                          value={intervalsInput}
                          onChange={(e) => setIntervalsInput(e.target.value)}
                          placeholder="1, 3, 7, 21"
                          className="w-full px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-amber-500"
                        />
                      </label>
                    </div>

                    <div className="space-y-1.5">
                      <span className="text-[10px] font-medium text-slate-500 dark:text-slate-400 block">
                        Custom topics
                      </span>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={settingsTopicInput}
                          onChange={(e) => setSettingsTopicInput(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleAddConfigCustomTopic();
                            }
                          }}
                          placeholder="Add topic (e.g. Trie)"
                          className="flex-1 min-w-0 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-amber-500"
                        />
                        <button
                          type="button"
                          onClick={handleAddConfigCustomTopic}
                          className="px-2 py-1 rounded-lg bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-[11px] font-semibold"
                        >
                          Add
                        </button>
                      </div>
                      {dsaStore.config.customTopics.length > 0 && (
                        <div className="flex flex-wrap gap-1 pt-0.5">
                          {dsaStore.config.customTopics.map((topic) => (
                            <span
                              key={topic}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800 text-[10px] font-medium"
                            >
                              {topic}
                              <button
                                type="button"
                                onClick={() => handleRemoveConfigCustomTopic(topic)}
                                className="hover:text-red-600"
                                title={`Remove ${topic}`}
                              >
                                <X className="w-2.5 h-2.5" />
                              </button>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    {settingsError && (
                      <p className="text-[10px] text-red-600 dark:text-red-400 font-medium">
                        {settingsError}
                      </p>
                    )}

                    <div className="flex justify-end gap-1.5 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setSettingsOpen(false);
                          setSettingsError(null);
                        }}
                        className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={handleSaveSettings}
                        className="px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-[11px] font-semibold"
                      >
                        Save
                      </button>
                    </div>
                  </div>
                )}
              </section>
            </div>
          </div>
          </>
        )}
      </div>

      <Handle
        type="source"
        position={Position.Bottom}
        className={`!w-2.5 !h-2.5 !bg-amber-500 transition-opacity opacity-0 group-hover/card:opacity-100 ${
          selected ? '!opacity-100' : ''
        }`}
      />

      {focusOpen &&
        dsaStore &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="DSA Focus Mode"
            onClick={(e) => {
              if (e.target === e.currentTarget) {
                setFocusOpen(false);
              }
            }}
            className="fixed inset-0 z-[105] bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-[900px] h-[90vh] rounded-2xl bg-white dark:bg-slate-900/95 border border-amber-400/70 dark:border-amber-400/60 ring-1 ring-amber-500/30 shadow-[0_0_40px_-8px_rgba(245,158,11,0.45)] flex flex-col overflow-hidden text-slate-800 dark:text-slate-100"
            >
              {/* Focus Header */}
              <div className="px-6 py-4 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/90 flex items-center justify-between gap-3 flex-wrap shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                    <Code2 className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h3 className="font-semibold tracking-[-0.02em] text-sm">
                        Focus Mode · DSA · {formatReadableDate(selectedDate)}
                      </h3>
                      {saveState === 'error' ? (
                        <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-red-100 dark:bg-red-950/70 text-red-700 dark:text-red-300 text-[10px] font-semibold">
                          Save Error
                        </span>
                      ) : saveState === 'saving' ? (
                        <span className="text-[11px] font-medium text-amber-600 dark:text-amber-400">
                          Saving...
                        </span>
                      ) : saveState === 'saved' ? (
                        <span className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                          Saved
                        </span>
                      ) : null}
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-300 truncate">
                      {selectedEntry ? chipLabel(selectedEntry) : 'Select or add a problem for this day'}
                    </p>
                  </div>
                </div>

                {/* Date Navigator */}
                <div className="flex items-center gap-1 bg-white dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700 rounded-xl px-1.5 py-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedDate(shiftDateKey(selectedDate, -1));
                      setSelectedEntryId(null);
                      setConfirmDeleteEntryId(null);
                    }}
                    className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-200 transition"
                    title="Previous day"
                    aria-label="Previous day"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedDate(todayKey);
                      setSelectedEntryId(null);
                      setConfirmDeleteEntryId(null);
                    }}
                    disabled={isToday}
                    className={`px-2 py-0.5 rounded text-[11px] font-semibold transition ${
                      isToday
                        ? 'bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-300 cursor-default'
                        : 'hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-200'
                    }`}
                  >
                    Today
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedDate(shiftDateKey(selectedDate, 1));
                      setSelectedEntryId(null);
                      setConfirmDeleteEntryId(null);
                    }}
                    className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-200 transition"
                    title="Next day"
                    aria-label="Next day"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleAddProblem}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold shadow-sm transition"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add problem
                  </button>
                  <button
                    type="button"
                    onClick={() => setFocusOpen(false)}
                    className="p-1.5 rounded-xl hover:bg-slate-200/70 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-300 transition"
                    title="Exit Focus Mode (Esc)"
                    aria-label="Close DSA Focus Mode"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Focus Body */}
              <div className="flex-1 min-h-0 flex flex-col p-5 overflow-hidden">
                {renderDsaProblemWorkspace(true)}
              </div>

              {/* Focus Footer */}
              <div className="px-6 py-3 border-t border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/90 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-300 shrink-0">
                <span>Changes auto-save live to DSA Tracker · Esc to close</span>
                <button
                  type="button"
                  onClick={() => setFocusOpen(false)}
                  className="px-3 py-1 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-amber-400 text-xs font-semibold text-slate-700 dark:text-slate-200 transition"
                >
                  Done
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {historyOpen && dsaStore && (
        <DsaHistoryModal
          store={dsaStore}
          onClose={() => setHistoryOpen(false)}
          onOpenDateInCard={(dateKey, entryId) => {
            setSelectedDate(dateKey);
            setSelectedEntryId(entryId ?? null);
            setConfirmDeleteEntryId(null);
          }}
        />
      )}

      {exportOpen && dsaStore && (
        <ExportStatementDialog
          origin="dsa"
          initialPreset="last_30"
          initialInclude={{ sleep: false, journal: false, habits: false, dsa: true }}
          initialDsaStore={dsaStore}
          onClose={() => setExportOpen(false)}
        />
      )}
    </div>
  );
};
