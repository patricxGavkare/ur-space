import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  ReactFlow,
  Background,
  useNodesState,
  useEdgesState,
  addEdge,
  type Connection,
  type Edge,
  type Node,
  type OnNodeDrag,
  type OnNodesChange,
  type OnBeforeDelete,
  type Viewport,
  BackgroundVariant,
  useOptionsStore,
  useReactFlow,
  ReactFlowProvider,
} from '@xyflow/react';
import { AlertTriangle, Trash2 } from 'lucide-react';

import { TopBar } from './components/TopBar';
import { StickyNoteNode } from './components/nodes/StickyNoteNode';
import { TodoListNode } from './components/nodes/TodoListNode';
import { HabitTrackerNode } from './components/nodes/HabitTrackerNode';
import { FileLinkNode } from './components/nodes/FileLinkNode';
import { GroupZoneNode } from './components/nodes/GroupZoneNode';
import { SketchNode } from './components/nodes/SketchNode';
import { JournalNode } from './components/nodes/JournalNode';
import { SleepNode } from './components/nodes/SleepNode';
import { DsaNode } from './components/nodes/DsaNode';
import { DailyChecklistNode } from './components/nodes/DailyChecklistNode';
import { WhiteboardModal } from './components/WhiteboardModal';
import { AiAssistant } from './components/AiAssistant';
import { CanvasControlsCluster } from './components/CanvasControlsCluster';
import { ExportStatementDialog } from './components/ExportStatementDialog';
import {
  checkPreviousMonthStatementReminder,
  disableMonthEndReminder,
  type PreviousMonthInfo,
} from './export/statementHistory';
import type {
  ActivityLog,
  CanvasSnapshot,
  FileLinkData,
  NodeType,
  SketchData,
  SketchStroke,
  WorkspaceStore,
} from './types/canvas';
import {
  acceptWorkspaceRecoveryAsync,
  createWorkspace,
  getElectronBridge,
  loadCanvasWheelMode,
  loadThemePreference,
  loadWorkspaceStoreAsync,
  saveCanvasWheelMode,
  saveThemePreference,
  saveWorkspaceStoreAsync,
  saveWorkspaceStoreDetailedAsync,
  saveWorkspaceStoreSync,
  type CanvasWheelMode,
} from './services/storage';
import {
  acceptJournalRecoveryAsync,
  flushJournalSaveSync,
  loadJournalStoreAsync,
  saveJournalStoreDetailedAsync,
} from './services/journalStorage';
import {
  acceptSleepRecoveryAsync,
  flushSleepSaveSync,
  loadSleepStoreAsync,
  saveSleepStoreDetailedAsync,
} from './services/sleepStorage';
import {
  acceptDsaRecoveryAsync,
  flushDsaSaveSync,
  loadDsaStoreAsync,
  saveDsaStoreDetailedAsync,
} from './services/dsaStorage';
import {
  acceptAnnotationsRecoveryAsync,
  ANNOTATIONS_UPDATED_EVENT,
  flushAnnotationsSaveSync,
  loadAnnotationsStoreAsync,
  saveAnnotationsStoreDetailedAsync,
} from './services/annotationStorage';
import {
  acceptDailyChecklistRecoveryAsync,
  DAILY_CHECKLIST_UPDATED_EVENT,
  flushDailyChecklistSaveSync,
  loadDailyChecklistStoreAsync,
  saveDailyChecklistStoreDetailedAsync,
} from './services/dailyChecklistStorage';
import { exportAllDataJson, parseAndValidateFullBackup } from './services/fullBackup';
import { RECHECK_MISSING_FILES_EVENT } from './services/fileRelinkQueue';
import { generateWorkspacePlan } from './services/gemini';
import {
  applyZoneContainment,
  autoArrangeNodes,
  buildNodesFromPlan,
  cloneCanvasSnapshot,
  findContainingZoneId,
  findFreeSpot,
  fitZoneToContents,
  getAbsolutePosition,
  getNodeDimensions,
  getWorkspacePlanSize,
  isNodeMovable,
  isNodePositionLocked,
  sortZonesFirst,
  tidyImagesInZone,
  withSyncedDraggables,
  type FreeSpotViewport,
} from './utils/canvasLayout';
import { extractParentDir } from './utils/filePath';

function cloneSnapshot(nodes: Node[], edges: Edge[]): CanvasSnapshot {
  return cloneCanvasSnapshot(nodes, edges);
}

function stripCallbacksFromNodes(nodes: Node[]): Node[] {
  return nodes.map((n) => {
    const data = { ...(n.data as Record<string, unknown>) };
    delete data.onDelete;
    delete data.onUpdate;
    delete data.onTogglePositionLock;
    delete data.onActivity;
    delete data.onEditSketch;
    delete data.onToast;
    delete data.onAddSubZone;
    delete data.onImageMetrics;
    delete data.onTidyImages;
    delete data.onFitZoneToContents;
    delete data.consumeZoneAutoFocus;
    return { ...n, draggable: !isNodePositionLocked(n), data };
  });
}

function mergeActiveCanvasIntoStore(
  baseStore: WorkspaceStore,
  activeNodes: Node[],
  activeEdges: Edge[]
): WorkspaceStore {
  const cleanedNodes = stripCallbacksFromNodes(activeNodes);
  return {
    ...baseStore,
    workspaces: baseStore.workspaces.map((ws) =>
      ws.id === baseStore.activeWorkspaceId
        ? {
            ...ws,
            nodes: cleanedNodes,
            edges: activeEdges,
            updatedAt: new Date().toISOString(),
          }
        : ws
    ),
  };
}

function inferFileType(fileName: string): FileLinkData['fileType'] {
  const dotIdx = fileName.lastIndexOf('.');
  const ext = dotIdx >= 0 ? fileName.slice(dotIdx).toLowerCase() : '';
  if (ext === '.pdf') return 'pdf';
  if (ext === '.doc' || ext === '.docx' || ext === '.rtf' || ext === '.odt') return 'word';
  if (
    ['.png', '.jpg', '.jpeg', '.svg', '.gif', '.webp', '.bmp', '.heic', '.avif', '.ico'].includes(
      ext
    )
  ) {
    return 'image';
  }
  if (
    [
      '.c',
      '.cpp',
      '.h',
      '.java',
      '.py',
      '.js',
      '.ts',
      '.tsx',
      '.jsx',
      '.html',
      '.css',
      '.json',
      '.sql',
      '.md',
    ].includes(ext)
  ) {
    return 'code';
  }
  return 'generic';
}

interface CanvasAppProps {
  initialStore: WorkspaceStore;
  recoveredFrom?: string;
  recoveredDate?: string;
  onReloadFromDisk: () => void;
  darkMode: boolean;
  onToggleDarkMode: () => void;
}

function CanvasApp({
  initialStore,
  recoveredFrom,
  recoveredDate,
  onReloadFromDisk,
  darkMode,
  onToggleDarkMode,
}: CanvasAppProps) {
  const [store, setStore] = useState<WorkspaceStore>(initialStore);
  const [recoveredInfo, setRecoveredInfo] = useState<{ file: string; date?: string } | null>(() =>
    recoveredFrom ? { file: recoveredFrom, date: recoveredDate } : null
  );
  const [diskConflict, setDiskConflict] = useState(false);
  const [importSummary, setImportSummary] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<'saved' | 'saving' | 'error' | 'recovered'>(() =>
    recoveredFrom ? 'recovered' : 'saved'
  );
  const [editingSketchId, setEditingSketchId] = useState<string | null>(null);
  const [isAiOpen, setIsAiOpen] = useState(false);
  const [snapToGrid, setSnapToGrid] = useState(false);
  const [wheelMode, setWheelMode] = useState<CanvasWheelMode>(() => loadCanvasWheelMode());
  const [nodesPendingDelete, setNodesPendingDelete] = useState<Node[]>([]);
  const [toast, setToast] = useState<string | null>(() =>
    recoveredFrom ? `Recovered from backup (${recoveredFrom}) — not saved yet` : null
  );
  const [toastAction, setToastAction] = useState<{ label: string; onClick: () => void } | null>(
    null
  );
  const [monthEndReminder, setMonthEndReminder] = useState<PreviousMonthInfo | null>(null);
  const [isReminderExportOpen, setIsReminderExportOpen] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  const activeWorkspace = useMemo(
    () => store.workspaces.find((w) => w.id === store.activeWorkspaceId) || store.workspaces[0],
    [store]
  );

  const [nodes, setNodes, onNodesChangeBase] = useNodesState<Node>(
    withSyncedDraggables(sortZonesFirst(activeWorkspace.nodes))
  );
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>(activeWorkspace.edges);
  const { setCenter, fitView, setViewport, screenToFlowPosition, getZoom } = useReactFlow();
  const nodesDraggable = useOptionsStore((s) => s.nodesDraggable);
  const globalLock = !nodesDraggable;

  // History stacks (full { nodes, edges } snapshots)
  const [past, setPast] = useState<CanvasSnapshot[]>([]);
  const [future, setFuture] = useState<CanvasSnapshot[]>([]);

  // Refs synced in effects for stable event callbacks
  const nodesRef = useRef(nodes);
  const edgesRef = useRef(edges);
  const storeRef = useRef(store);
  const recoveredInfoRef = useRef(recoveredInfo);
  const diskConflictRef = useRef(diskConflict);
  const pendingZoneFocusIdRef = useRef<string | null>(null);

  const dragSnapshotRef = useRef<CanvasSnapshot | null>(null);
  const resizeSnapshotRef = useRef<CanvasSnapshot | null>(null);
  const editSnapshotTimerRef = useRef<number | null>(null);
  const pendingEditSnapshotRef = useRef<CanvasSnapshot | null>(null);

  const saveTimerRef = useRef<number | null>(null);
  const hasPendingSaveRef = useRef(false);
  const isSaveInFlightRef = useRef(false);
  const isFirstRenderRef = useRef(true);
  const toastTimerRef = useRef<number | null>(null);
  const lastFocusRecheckRef = useRef<number>(0);

  useEffect(() => {
    setNodes((nds) => withSyncedDraggables(nds, globalLock));
  }, [globalLock, setNodes]);

  useEffect(() => {
    nodesRef.current = nodes;
    edgesRef.current = edges;
    storeRef.current = store;
    recoveredInfoRef.current = recoveredInfo;
    diskConflictRef.current = diskConflict;

    if (isFirstRenderRef.current) {
      isFirstRenderRef.current = false;
      return;
    }

    if (recoveredInfo || diskConflict) {
      hasPendingSaveRef.current = false;
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      return;
    }

    hasPendingSaveRef.current = true;
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }

    const statusTimer = window.setTimeout(() => {
      if (hasPendingSaveRef.current || isSaveInFlightRef.current) {
        setSaveStatus('saving');
      }
    }, 0);

    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      hasPendingSaveRef.current = false;
      isSaveInFlightRef.current = true;
      const synced = mergeActiveCanvasIntoStore(
        storeRef.current,
        nodesRef.current,
        edgesRef.current
      );
      void saveWorkspaceStoreDetailedAsync(synced)
        .then((res) => {
          isSaveInFlightRef.current = false;
          if (!hasPendingSaveRef.current && !recoveredInfoRef.current) {
            if (res.reason === 'conflict') {
              diskConflictRef.current = true;
              setDiskConflict(true);
              setSaveStatus('error');
              return;
            }
            setSaveStatus(res.ok ? 'saved' : 'error');
            if (!res.ok) {
              setToast('Warning: Failed to save workspace changes to disk.');
            }
          }
        })
        .catch(() => {
          isSaveInFlightRef.current = false;
          if (!hasPendingSaveRef.current && !recoveredInfoRef.current) {
            setSaveStatus('error');
            setToast('Warning: Failed to save workspace changes to disk.');
          }
        });
    }, 800);

    return () => {
      window.clearTimeout(statusTimer);
    };
  }, [nodes, edges, store, recoveredInfo, diskConflict]);

  // Flush pending or in-flight save synchronously on window beforeunload
  useEffect(() => {
    const handleBeforeUnload = () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      if (
        !recoveredInfoRef.current &&
        !diskConflictRef.current &&
        (hasPendingSaveRef.current || isSaveInFlightRef.current)
      ) {
        hasPendingSaveRef.current = false;
        const synced = mergeActiveCanvasIntoStore(
          storeRef.current,
          nodesRef.current,
          edgesRef.current
        );
        saveWorkspaceStoreSync(synced);
      }
      flushJournalSaveSync();
      flushSleepSaveSync();
      flushDsaSaveSync();
      flushAnnotationsSaveSync();
      flushDailyChecklistSaveSync();
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const showToast = useCallback(
    (message: string, action?: { label: string; onClick: () => void }) => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      setToast(message);
      setToastAction(action ?? null);
      const durationMs = action ? 6500 : 3000;
      toastTimerRef.current = window.setTimeout(() => {
        toastTimerRef.current = null;
        setToast(null);
        setToastAction(null);
      }, durationMs);
    },
    []
  );

  useEffect(() => {
    const handleToastEvent = (e: Event) => {
      const detail = (
        e as CustomEvent<{
          message?: string;
          actionLabel?: string;
          onAction?: () => void;
        }>
      ).detail;
      if (!detail?.message) return;
      showToast(
        detail.message,
        detail.actionLabel && detail.onAction
          ? { label: detail.actionLabel, onClick: detail.onAction }
          : undefined
      );
    };
    window.addEventListener('ur-space:toast', handleToastEvent);
    return () => window.removeEventListener('ur-space:toast', handleToastEvent);
  }, [showToast]);

  // Trigger sequential missing-file checks after workspace load and on window focus (throttled 10s)
  useEffect(() => {
    const startupTimer = window.setTimeout(() => {
      window.dispatchEvent(new CustomEvent(RECHECK_MISSING_FILES_EVENT, { detail: { forceRetry: false } }));
    }, 150);

    const handleWindowFocus = () => {
      const now = Date.now();
      if (now - lastFocusRecheckRef.current < 10_000) return;
      lastFocusRecheckRef.current = now;
      window.dispatchEvent(new CustomEvent(RECHECK_MISSING_FILES_EVENT, { detail: { forceRetry: false } }));
    };

    window.addEventListener('focus', handleWindowFocus);
    return () => {
      window.clearTimeout(startupTimer);
      window.removeEventListener('focus', handleWindowFocus);
    };
  }, []);

  useEffect(() => {
    let active = true;
    void checkPreviousMonthStatementReminder(initialStore).then((info) => {
      if (active && info) setMonthEndReminder(info);
    });
    const handleExported = () => {
      void checkPreviousMonthStatementReminder(initialStore).then((info) => {
        if (active && !info) setMonthEndReminder(null);
      });
    };
    window.addEventListener('ur-space:statement-exported', handleExported);
    return () => {
      active = false;
      window.removeEventListener('ur-space:statement-exported', handleExported);
    };
  }, [initialStore]);

  const pushSnapshot = useCallback((snapshot?: CanvasSnapshot) => {
    const snap = snapshot ?? cloneSnapshot(nodesRef.current, edgesRef.current);
    setPast((prev) => [...prev.slice(-39), snap]);
    setFuture([]);
  }, []);

  const flushPendingEditSnapshot = useCallback(() => {
    if (editSnapshotTimerRef.current !== null) {
      window.clearTimeout(editSnapshotTimerRef.current);
      editSnapshotTimerRef.current = null;
    }
    if (pendingEditSnapshotRef.current) {
      pushSnapshot(pendingEditSnapshotRef.current);
      pendingEditSnapshotRef.current = null;
    }
  }, [pushSnapshot]);

  const handleUndo = useCallback(() => {
    flushPendingEditSnapshot();
    setPast((prevPast) => {
      if (prevPast.length === 0) return prevPast;
      const previous = prevPast[prevPast.length - 1];
      const currentSnap = cloneSnapshot(nodesRef.current, edgesRef.current);
      setFuture((prevFuture) => [currentSnap, ...prevFuture]);
      setNodes(withSyncedDraggables(previous.nodes, globalLock));
      setEdges(previous.edges);
      return prevPast.slice(0, prevPast.length - 1);
    });
  }, [flushPendingEditSnapshot, globalLock, setNodes, setEdges]);

  const handleRedo = useCallback(() => {
    flushPendingEditSnapshot();
    setFuture((prevFuture) => {
      if (prevFuture.length === 0) return prevFuture;
      const next = prevFuture[0];
      const currentSnap = cloneSnapshot(nodesRef.current, edgesRef.current);
      setPast((prevPast) => [...prevPast, currentSnap]);
      setNodes(withSyncedDraggables(next.nodes, globalLock));
      setEdges(next.edges);
      return prevFuture.slice(1);
    });
  }, [flushPendingEditSnapshot, globalLock, setNodes, setEdges]);

  const logActivity = useCallback((action: string, targetNodeId?: string) => {
    const newLog: ActivityLog = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      action,
      targetNodeId,
    };

    setStore((prev) => ({
      ...prev,
      workspaces: prev.workspaces.map((ws) =>
        ws.id === prev.activeWorkspaceId
          ? { ...ws, activityLogs: [...ws.activityLogs.slice(-99), newLog] }
          : ws
      ),
    }));
  }, []);

  const togglePositionLockForIds = useCallback(
    (nodeIds: string[], announceToast = false) => {
      const idSet = new Set(nodeIds);
      const targets = nodesRef.current.filter((n) => idSet.has(n.id));
      if (targets.length === 0) return;

      const allLocked = targets.every((n) => isNodePositionLocked(n));
      const nextLocked = !allLocked;

      flushPendingEditSnapshot();
      pushSnapshot();

      const nowIso = new Date().toISOString();
      setNodes((nds) =>
        nds.map((n) => {
          if (!idSet.has(n.id)) return n;
          return {
            ...n,
            draggable: !globalLock && !nextLocked,
            data: {
              ...n.data,
              positionLocked: nextLocked,
              updatedAt: nowIso,
            },
          };
        })
      );

      if (targets.length === 1) {
        const d = targets[0].data as Record<string, unknown>;
        const label = String(d.title || d.label || d.fileName || 'card');
        logActivity(`${nextLocked ? 'Locked' : 'Unlocked'} position of "${label}"`, targets[0].id);
        if (announceToast) {
          showToast(`${nextLocked ? 'Locked' : 'Unlocked'} position: ${label}`);
        }
      } else {
        logActivity(`${nextLocked ? 'Locked' : 'Unlocked'} position of ${targets.length} cards`);
        if (announceToast) {
          showToast(`${nextLocked ? 'Locked' : 'Unlocked'} ${targets.length} selected cards`);
        }
      }
    },
    [flushPendingEditSnapshot, globalLock, pushSnapshot, setNodes, logActivity, showToast]
  );

  const handleToggleNodePositionLock = useCallback(
    (nodeId: string) => {
      togglePositionLockForIds([nodeId], false);
    },
    [togglePositionLockForIds]
  );

  // Global Keyboard Shortcuts (Ctrl+Z / Ctrl+Y / Ctrl+Shift+L)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (editingSketchId || document.querySelector('[data-ur-lightbox-open="true"]')) return;

      const target = e.target as HTMLElement | null;
      if (
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT' ||
        target?.isContentEditable
      ) {
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
      } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'l') {
        e.preventDefault();
        const selectedIds = nodesRef.current.filter((n) => n.selected).map((n) => n.id);
        if (selectedIds.length > 0) {
          togglePositionLockForIds(selectedIds, true);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [editingSketchId, handleUndo, handleRedo, togglePositionLockForIds]);

  const requestDeleteNode = useCallback((nodeId: string) => {
    const target = nodesRef.current.find((n) => n.id === nodeId);
    if (target) setNodesPendingDelete([target]);
  }, []);

  const handleEditSketch = useCallback((nodeId: string) => {
    setEditingSketchId(nodeId);
  }, []);

  const confirmDelete = useCallback(() => {
    if (nodesPendingDelete.length === 0) return;
    flushPendingEditSnapshot();
    pushSnapshot();

    const deletedIds = new Set(nodesPendingDelete.map((n) => n.id));
    const singleNode = nodesPendingDelete.length === 1 ? nodesPendingDelete[0] : null;
    const singleData = (singleNode?.data ?? {}) as Record<string, unknown>;
    const singleLabel = String(singleData.title || singleData.label || singleData.fileName || 'card');

    setNodes((nds) => {
      const nodeMap = new Map(nds.map((n) => [n.id, n]));
      const next = nds
        .filter((n) => !deletedIds.has(n.id))
        .map((n) => {
          if (!n.parentId || !deletedIds.has(n.parentId)) return n;

          let ancestorId: string | undefined = n.parentId;
          let relX = n.position.x;
          let relY = n.position.y;
          const visited = new Set<string>([n.id]);
          while (ancestorId && deletedIds.has(ancestorId) && !visited.has(ancestorId)) {
            visited.add(ancestorId);
            const removedAncestor = nodeMap.get(ancestorId);
            if (!removedAncestor) {
              ancestorId = undefined;
              break;
            }
            relX += removedAncestor.position.x;
            relY += removedAncestor.position.y;
            ancestorId = removedAncestor.parentId;
          }

          if (ancestorId && !deletedIds.has(ancestorId)) {
            return {
              ...n,
              parentId: ancestorId,
              position: { x: Math.round(relX), y: Math.round(relY) },
            };
          }

          const abs = getAbsolutePosition(n, nodeMap);
          const { parentId: _removed, ...rest } = n;
          return { ...rest, position: abs };
        });

      return sortZonesFirst(next);
    });

    setEdges((eds) => eds.filter((e) => !deletedIds.has(e.source) && !deletedIds.has(e.target)));
    if (singleNode) {
      logActivity(`Deleted "${singleLabel}"`);
    } else {
      logActivity(`Deleted ${nodesPendingDelete.length} cards`);
    }
    setNodesPendingDelete([]);
  }, [nodesPendingDelete, flushPendingEditSnapshot, pushSnapshot, setNodes, setEdges, logActivity]);

  const handleUpdateNode = useCallback(
    (nodeId: string, patch: Record<string, unknown>, recordHistory = true) => {
      if (recordHistory) {
        if (!pendingEditSnapshotRef.current) {
          pendingEditSnapshotRef.current = cloneSnapshot(nodesRef.current, edgesRef.current);
        }
        if (editSnapshotTimerRef.current !== null) {
          window.clearTimeout(editSnapshotTimerRef.current);
        }
        editSnapshotTimerRef.current = window.setTimeout(() => {
          if (pendingEditSnapshotRef.current) {
            pushSnapshot(pendingEditSnapshotRef.current);
            pendingEditSnapshotRef.current = null;
          }
          editSnapshotTimerRef.current = null;
        }, 700);
      }

      setNodes((nds) =>
        nds.map((n) =>
          n.id === nodeId
            ? {
                ...n,
                data: {
                  ...n.data,
                  ...patch,
                  updatedAt: new Date().toISOString(),
                },
              }
            : n
        )
      );
    },
    [pushSnapshot, setNodes]
  );

  const handleImageMetrics = useCallback(
    (nodeId: string, aspect: number, computedWidth: number, computedHeight: number) => {
      if (!Number.isFinite(aspect) || aspect <= 0) return;
      setNodes((nds) => {
        let changed = false;
        const next = nds.map((n) => {
          if (n.id !== nodeId || n.type !== 'fileLink') return n;
          const prevData = n.data as FileLinkData;
          const curW =
            typeof n.style?.width === 'number'
              ? n.style.width
              : n.measured?.width ?? n.width;
          const curH =
            typeof n.style?.height === 'number'
              ? n.style.height
              : n.measured?.height ?? n.height;

          const isLegacyDefault =
            curW === undefined ||
            curH === undefined ||
            (Math.round(curW) === 280 && Math.round(curH) === 260) ||
            (Math.round(curW) === 260 && Math.round(curH) === 230) ||
            (Math.round(curW) === 320 && Math.round(curH) === 240);

          const alreadyResized =
            isNodePositionLocked(n) ||
            prevData.manuallyResized === true ||
            (prevData.imageAspect === undefined && !isLegacyDefault);

          const aspectSame =
            typeof prevData.imageAspect === 'number' &&
            Math.abs(prevData.imageAspect - aspect) < 0.001;

          if (alreadyResized) {
            if (aspectSame && prevData.manuallyResized === true) return n;
            changed = true;
            return {
              ...n,
              data: {
                ...n.data,
                imageAspect: aspect,
                manuallyResized: true,
              },
            };
          }

          const sizeSame =
            curW !== undefined &&
            curH !== undefined &&
            Math.round(curW) === computedWidth &&
            Math.round(curH) === computedHeight;

          if (aspectSame && sizeSame) return n;
          changed = true;
          return {
            ...n,
            style: {
              ...n.style,
              width: computedWidth,
              height: computedHeight,
            },
            data: {
              ...n.data,
              imageAspect: aspect,
            },
          };
        });
        return changed ? next : nds;
      });
    },
    [setNodes]
  );

  const getVisibleFlowViewport = useCallback((): FreeSpotViewport => {
    const topLeft = screenToFlowPosition({ x: 0, y: 0 });
    const bottomRight = screenToFlowPosition({
      x: Math.max(window.innerWidth, 320),
      y: Math.max(window.innerHeight, 240),
    });
    const width = Math.max(320, Math.abs(bottomRight.x - topLeft.x));
    const height = Math.max(240, Math.abs(bottomRight.y - topLeft.y));
    return {
      x: Math.min(topLeft.x, bottomRight.x),
      y: Math.min(topLeft.y, bottomRight.y),
      width,
      height,
      centerX: (topLeft.x + bottomRight.x) / 2,
      centerY: (topLeft.y + bottomRight.y) / 2,
    };
  }, [screenToFlowPosition]);

  const handleAddSubZone = useCallback(
    (parentZoneId: string) => {
      flushPendingEditSnapshot();
      const currentNodes = nodesRef.current;
      const nodeMap = new Map(currentNodes.map((n) => [n.id, n]));
      const parentZone = nodeMap.get(parentZoneId);
      if (!parentZone) return;

      const existingSubs = currentNodes.filter(
        (n) => n.parentId === parentZoneId && n.type === 'groupZone'
      );
      const pSize = getNodeDimensions(parentZone);
      const parentAbs = getAbsolutePosition(parentZone, nodeMap);
      const parentFont = Number((parentZone.data as Record<string, unknown>)?.fontSize ?? 14);
      const topInset = Math.max(66, Math.round(parentFont + 46));

      const subW = Math.max(220, Math.min(340, Math.round(pSize.width - 48)));
      const subH = Math.max(165, Math.min(240, Math.round(pSize.height - topInset - 24)));

      const viewport = getVisibleFlowViewport();
      const freeSpot = findFreeSpot(currentNodes, { width: subW, height: subH }, viewport, {
        preferZoneId: parentZoneId,
        confineToZone: true,
        isZone: true,
        startPoint: {
          x: parentAbs.x + pSize.width / 2,
          y: parentAbs.y + topInset + Math.max(0, (pSize.height - topInset - 24) / 2),
        },
      });
      const subX = Math.max(20, Math.round(freeSpot.x - parentAbs.x));
      const subY = Math.max(topInset, Math.round(freeSpot.y - parentAbs.y));

      const subColorPalette = ['#0ea5e9', '#10b981', '#f59e0b', '#8b5cf6', '#f43f5e'];
      const subColor = subColorPalette[existingSubs.length % subColorPalette.length];
      const newSubId = `groupZone-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      pendingZoneFocusIdRef.current = newSubId;

      const subZoneNode: Node = {
        id: newSubId,
        type: 'groupZone',
        parentId: parentZoneId,
        draggable: !globalLock,
        position: { x: subX, y: subY },
        data: {
          label: `Sub-zone ${existingSubs.length + 1}`,
          color: subColor,
          fontSize: 14,
        },
        style: { width: subW, height: subH },
      };

      pushSnapshot();
      setNodes((nds) => {
        const expanded = nds.map((n) => {
          if (n.id !== parentZoneId || isNodePositionLocked(n)) return n;
          const size = getNodeDimensions(n);
          const neededW = Math.max(size.width, subX + subW + 24);
          const neededH = Math.max(size.height, subY + subH + 24);
          if (neededW === size.width && neededH === size.height) return n;
          return {
            ...n,
            style: { ...n.style, width: neededW, height: neededH },
          };
        });
        return withSyncedDraggables(sortZonesFirst([...expanded, subZoneNode]), globalLock);
      });

      logActivity('Added Sub-zone inside zone', newSubId);
      showToast('Added Sub-zone — resize or drag cards inside it');
    },
    [
      flushPendingEditSnapshot,
      getVisibleFlowViewport,
      globalLock,
      pushSnapshot,
      setNodes,
      logActivity,
      showToast,
    ]
  );

  const handleTidyImages = useCallback(
    (zoneId: string) => {
      flushPendingEditSnapshot();
      pushSnapshot();
      setNodes((nds) => tidyImagesInZone(nds, zoneId));
      logActivity('Tidied images in zone', zoneId);
      showToast('Images arranged in grid');
    },
    [flushPendingEditSnapshot, pushSnapshot, setNodes, logActivity, showToast]
  );

  const handleFitZoneToContents = useCallback(
    (zoneId: string) => {
      flushPendingEditSnapshot();
      pushSnapshot();
      setNodes((nds) => fitZoneToContents(nds, zoneId));
      logActivity('Fitted zone to contents', zoneId);
      showToast('Zone fitted to contents');
    },
    [flushPendingEditSnapshot, pushSnapshot, setNodes, logActivity, showToast]
  );

  const consumeZoneAutoFocus = useCallback((zoneId: string) => {
    if (pendingZoneFocusIdRef.current === zoneId) {
      pendingZoneFocusIdRef.current = null;
      return true;
    }
    return false;
  }, []);

  // nodeTypes memoized cleanly with stable callbacks so nodes never remount while typing
  const nodeTypes = useMemo(
    () => ({
      sticky: (props: React.ComponentProps<typeof StickyNoteNode>) => (
        <StickyNoteNode
          {...props}
          data={{
            ...props.data,
            onDelete: requestDeleteNode,
            onUpdate: handleUpdateNode,
            onTogglePositionLock: handleToggleNodePositionLock,
            onActivity: logActivity,
          }}
        />
      ),
      todo: (props: React.ComponentProps<typeof TodoListNode>) => (
        <TodoListNode
          {...props}
          data={{
            ...props.data,
            onDelete: requestDeleteNode,
            onUpdate: handleUpdateNode,
            onTogglePositionLock: handleToggleNodePositionLock,
            onActivity: logActivity,
          }}
        />
      ),
      habit: (props: React.ComponentProps<typeof HabitTrackerNode>) => (
        <HabitTrackerNode
          {...props}
          data={{
            ...props.data,
            onDelete: requestDeleteNode,
            onUpdate: handleUpdateNode,
            onTogglePositionLock: handleToggleNodePositionLock,
            onActivity: logActivity,
          }}
        />
      ),
      fileLink: (props: React.ComponentProps<typeof FileLinkNode>) => (
        <FileLinkNode
          {...props}
          data={{
            ...props.data,
            onDelete: requestDeleteNode,
            onUpdate: handleUpdateNode,
            onTogglePositionLock: handleToggleNodePositionLock,
            onActivity: logActivity,
            onImageMetrics: handleImageMetrics,
          }}
        />
      ),
      groupZone: (props: React.ComponentProps<typeof GroupZoneNode>) => (
        <GroupZoneNode
          {...props}
          data={{
            ...props.data,
            onDelete: requestDeleteNode,
            onUpdate: handleUpdateNode,
            onTogglePositionLock: handleToggleNodePositionLock,
            onActivity: logActivity,
            onAddSubZone: handleAddSubZone,
            onTidyImages: handleTidyImages,
            onFitZoneToContents: handleFitZoneToContents,
            consumeZoneAutoFocus,
          }}
        />
      ),
      sketch: (props: React.ComponentProps<typeof SketchNode>) => (
        <SketchNode
          {...props}
          data={{
            ...props.data,
            onDelete: requestDeleteNode,
            onUpdate: handleUpdateNode,
            onTogglePositionLock: handleToggleNodePositionLock,
            onActivity: logActivity,
            onEditSketch: handleEditSketch,
          }}
        />
      ),
      journal: (props: React.ComponentProps<typeof JournalNode>) => (
        <JournalNode
          {...props}
          data={{
            ...props.data,
            onDelete: requestDeleteNode,
            onUpdate: handleUpdateNode,
            onTogglePositionLock: handleToggleNodePositionLock,
            onActivity: logActivity,
            onToast: showToast,
          }}
        />
      ),
      sleep: (props: React.ComponentProps<typeof SleepNode>) => (
        <SleepNode
          {...props}
          data={{
            ...props.data,
            onDelete: requestDeleteNode,
            onUpdate: handleUpdateNode,
            onTogglePositionLock: handleToggleNodePositionLock,
            onActivity: logActivity,
            onToast: showToast,
          }}
        />
      ),
      dsa: (props: React.ComponentProps<typeof DsaNode>) => (
        <DsaNode
          {...props}
          data={{
            ...props.data,
            onDelete: requestDeleteNode,
            onUpdate: handleUpdateNode,
            onTogglePositionLock: handleToggleNodePositionLock,
            onActivity: logActivity,
            onToast: showToast,
          }}
        />
      ),
      dailyChecklist: (props: React.ComponentProps<typeof DailyChecklistNode>) => (
        <DailyChecklistNode
          {...props}
          data={{
            ...props.data,
            onDelete: requestDeleteNode,
            onUpdate: handleUpdateNode,
            onTogglePositionLock: handleToggleNodePositionLock,
            onActivity: logActivity,
            onToast: showToast,
          }}
        />
      ),
    }),
    [
      requestDeleteNode,
      handleUpdateNode,
      handleToggleNodePositionLock,
      logActivity,
      handleImageMetrics,
      handleEditSketch,
      showToast,
      handleAddSubZone,
      handleTidyImages,
      handleFitZoneToContents,
      consumeZoneAutoFocus,
    ]
  );

  const onNodesChange: OnNodesChange<Node> = useCallback(
    (changes) => {
      const immovableNodeIds = new Set(
        nodesRef.current.filter((n) => !isNodeMovable(n, globalLock)).map((n) => n.id)
      );
      if (immovableNodeIds.size > 0) {
        for (const change of changes.getByType('position')) {
          if (immovableNodeIds.has(change.id)) {
            changes.remove(change);
          }
        }
        for (const change of changes.getByType('dimensions')) {
          if (immovableNodeIds.has(change.id) && change.resizing !== undefined) {
            changes.remove(change);
          }
        }
        if (changes.isEmpty()) return;
      }

      const dimensionChanges = changes.getByType('dimensions');
      const finishedFileResizeIds = new Set<string>();
      for (const change of dimensionChanges) {
        if (change.resizing === true && !resizeSnapshotRef.current) {
          resizeSnapshotRef.current = cloneSnapshot(nodesRef.current, edgesRef.current);
        } else if (change.resizing === false) {
          finishedFileResizeIds.add(change.id);
          if (resizeSnapshotRef.current) {
            pushSnapshot(resizeSnapshotRef.current);
            resizeSnapshotRef.current = null;
          }
        }
      }
      onNodesChangeBase(changes);
      if (finishedFileResizeIds.size > 0) {
        setNodes((nds) => {
          let touched = false;
          const next = nds.map((n) => {
            if (!finishedFileResizeIds.has(n.id) || n.type !== 'fileLink') return n;
            const d = n.data as FileLinkData;
            if (d.fileType !== 'image' || d.manuallyResized === true) return n;
            touched = true;
            return {
              ...n,
              data: {
                ...n.data,
                manuallyResized: true,
              },
            };
          });
          return touched ? next : nds;
        });
      }
    },
    [globalLock, onNodesChangeBase, pushSnapshot, setNodes]
  );

  const onBeforeDelete: OnBeforeDelete<Node, Edge> = useCallback(
    async ({ nodes: nodesToDelete, edges: edgesToDelete }) => {
      const modalOpen = Boolean(
        editingSketchId ||
          document.querySelector('[data-ur-lightbox-open="true"]') ||
          document.querySelector('[role="dialog"]')
      );
      if (modalOpen) return false;

      if (nodesToDelete.length === 1) {
        requestDeleteNode(nodesToDelete[0].id);
        return false;
      }

      if (nodesToDelete.length > 1 && nodesToDelete.some((n) => isNodePositionLocked(n))) {
        setNodesPendingDelete(nodesToDelete);
        return false;
      }

      if (nodesToDelete.length > 1 || edgesToDelete.length > 0) {
        flushPendingEditSnapshot();
        pushSnapshot();
        return true;
      }

      return false;
    },
    [editingSketchId, flushPendingEditSnapshot, pushSnapshot, requestDeleteNode]
  );

  const onNodeDragStart: OnNodeDrag<Node> = useCallback(() => {
    flushPendingEditSnapshot();
    dragSnapshotRef.current = cloneSnapshot(nodesRef.current, edgesRef.current);
  }, [flushPendingEditSnapshot]);

  const stampFileNodesIdentity = useCallback(
    (createdNodes: Node[]) => {
      const electronApi = getElectronBridge();
      if (!electronApi?.fileIdentity) return;
      for (const created of createdNodes) {
        const fp = String((created.data as { filePath?: unknown })?.filePath || '');
        if (!fp) continue;
        const parentDir = extractParentDir(fp);
        void electronApi.fileIdentity(fp).then((identity) => {
          if (!identity) return;
          handleUpdateNode(
            created.id,
            {
              fileId: identity.fileId,
              size: identity.size,
              mtimeMs: identity.mtimeMs,
              ...(parentDir !== undefined ? { lastDir: parentDir } : {}),
            },
            false
          );
        });
      }
    },
    [handleUpdateNode]
  );

  const onNodeDragStop: OnNodeDrag<Node> = useCallback(
    (_event, node) => {
      if (dragSnapshotRef.current) {
        pushSnapshot(dragSnapshotRef.current);
        dragSnapshotRef.current = null;
      }
      if (!isNodePositionLocked(node)) {
        setNodes((nds) => applyZoneContainment(nds, node.id));
      }
    },
    [pushSnapshot, setNodes]
  );

  const revealBeyondViewSpot = useCallback(
    (centerX: number, centerY: number) => {
      const currentZoom = getZoom();
      window.setTimeout(() => {
        setCenter(centerX, centerY, { zoom: currentZoom, duration: 300 });
      }, 40);
      showToast('Added to free space on the right');
    },
    [getZoom, setCenter, showToast]
  );

  const handleNavigateToNode = useCallback(
    (nodeId: string) => {
      const nodeMap = new Map(nodesRef.current.map((n) => [n.id, n]));
      const target = nodeMap.get(nodeId);
      if (!target) return;
      const abs = getAbsolutePosition(target, nodeMap);
      const size = getNodeDimensions(target);
      const zoom =
        target.type === 'groupZone'
          ? Math.min(1, Math.max(0.45, 760 / Math.max(size.width, size.height)))
          : 1.05;
      setCenter(abs.x + size.width / 2, abs.y + size.height / 2, {
        zoom,
        duration: 650,
      });
    },
    [setCenter]
  );

  // Add new card on free canvas space
  const handleAddNode = useCallback(
    async (type: NodeType) => {
      if (
        type === 'journal' ||
        type === 'sleep' ||
        type === 'dsa' ||
        type === 'dailyChecklist'
      ) {
        const existing = nodesRef.current.find((n) => n.type === type);
        if (existing) {
          handleNavigateToNode(existing.id);
          setNodes((nds) => nds.map((n) => ({ ...n, selected: n.id === existing.id })));
          return;
        }
      }
      flushPendingEditSnapshot();
      const id = `${type}-${Date.now()}`;

      if (type === 'fileLink') {
        const electronApi = getElectronBridge();

        let pickedFiles: FileLinkData[] = [];
        if (electronApi?.selectFiles) {
          const picked = await electronApi.selectFiles();
          if (!picked || picked.length === 0) return;
          pickedFiles = picked;
        } else if (electronApi?.selectFile) {
          const picked = await electronApi.selectFile();
          if (!picked) return;
          pickedFiles = [picked];
        } else {
          pickedFiles = [{ fileName: '', filePath: '', fileType: 'pdf' }];
        }

        const viewport = getVisibleFlowViewport();

        const stamp = Date.now();
        const FILE_GAP = 24;
        const cols =
          pickedFiles.length <= 3
            ? pickedFiles.length
            : Math.min(4, Math.ceil(Math.sqrt(pickedFiles.length)));
        const rows = Math.ceil(pickedFiles.length / cols);
        const cellW = pickedFiles.some((f) => f.fileType === 'image') ? 320 : 260;
        const cellH = pickedFiles.some((f) => f.fileType === 'image') ? 240 : 230;
        const totalW = cols * cellW + (cols - 1) * FILE_GAP;
        const totalH = rows * cellH + (rows - 1) * FILE_GAP;
        const gridSpot = findFreeSpot(
          nodesRef.current,
          { width: totalW, height: totalH },
          viewport
        );

        const createdFileNodes: Node[] = pickedFiles.map((fileData, idx) => {
          const isImage = fileData.fileType === 'image';
          const defaultWidth = isImage ? 320 : 260;
          const defaultHeight = isImage ? 240 : 230;
          const col = idx % cols;
          const row = Math.floor(idx / cols);

          return {
            id: `${id}-${stamp}-${idx}`,
            type: 'fileLink',
            draggable: !globalLock,
            position: {
              x: Math.round(gridSpot.x + col * (cellW + FILE_GAP)),
              y: Math.round(gridSpot.y + row * (cellH + FILE_GAP)),
            },
            style: { width: defaultWidth, height: defaultHeight },
            data: fileData,
          };
        });

        pushSnapshot();
        setNodes((nds) => {
          let next = sortZonesFirst([...nds, ...createdFileNodes]);
          for (const created of createdFileNodes) {
            next = applyZoneContainment(next, created.id);
          }
          return withSyncedDraggables(next, globalLock);
        });
        stampFileNodesIdentity(createdFileNodes);

        const activityLabel =
          pickedFiles.length === 1
            ? pickedFiles[0].fileName
              ? `Pinned file "${pickedFiles[0].fileName}"`
              : 'Added File Link card'
            : `Pinned ${pickedFiles.length} files`;
        logActivity(activityLabel, createdFileNodes[0]?.id);
        if (gridSpot.strategy === 'beyond-view') {
          revealBeyondViewSpot(gridSpot.x + totalW / 2, gridSpot.y + totalH / 2);
        } else if (pickedFiles.length > 1) {
          showToast(activityLabel);
        }
        return;
      }

      const templates: Record<
        Exclude<NodeType, 'fileLink'>,
        {
          size: { width: number; height: number };
          data: Record<string, unknown>;
          activity: string;
          extraStyle?: Record<string, unknown>;
        }
      > = {
        sticky: {
          size: { width: 216, height: 136 },
          data: { title: 'Note', content: '', color: 'yellow' },
          activity: 'Added Sticky Note',
        },
        todo: {
          size: { width: 288, height: 270 },
          data: { title: 'Checklist', items: [] },
          activity: 'Added To-Do List',
        },
        habit: {
          size: { width: 520, height: 380 },
          data: { title: 'Habit Tracker', habits: [], showHeatmap: true },
          activity: 'Added Habit Tracker',
        },
        groupZone: {
          size: { width: 420, height: 300 },
          data: { label: 'New Zone', color: '#6366f1', fontSize: 14 },
          extraStyle: { zIndex: -10 },
          activity: 'Created Group Zone',
        },
        sketch: {
          size: { width: 240, height: 176 },
          data: { title: 'Sketch', strokes: [], canvasW: 900, canvasH: 560 },
          activity: 'Added Sketch card',
        },
        journal: {
          size: { width: 1100, height: 760 },
          data: { title: 'Daily Journal' },
          activity: 'Added Daily Journal card',
        },
        sleep: {
          size: { width: 720, height: 540 },
          data: { title: 'Sleep & Energy' },
          activity: 'Added Sleep & Energy card',
        },
        dsa: {
          size: { width: 1000, height: 720 },
          data: { title: 'DSA Journal' },
          activity: 'Added DSA Journal card',
        },
        dailyChecklist: {
          size: { width: 340, height: 440 },
          data: { title: 'Daily To-Do List' },
          activity: 'Added Daily To-Do List card',
        },
      };

      const tpl = templates[type];
      if (!tpl) return;

      const viewport = getVisibleFlowViewport();
      const isZone = type === 'groupZone';
      const spot = findFreeSpot(nodesRef.current, tpl.size, viewport, { isZone });
      if (isZone) {
        pendingZoneFocusIdRef.current = id;
      }

      const newNode: Node = {
        id,
        type,
        draggable: !globalLock,
        position: { x: spot.x, y: spot.y },
        style: { ...(tpl.extraStyle ?? {}), ...tpl.size },
        data: tpl.data,
      };
      logActivity(tpl.activity, id);

      pushSnapshot();
      setNodes((nds) => {
        const next = sortZonesFirst([...nds, newNode]);
        const updated = isZone ? next : applyZoneContainment(next, newNode.id);
        return withSyncedDraggables(updated, globalLock);
      });

      if (spot.strategy === 'beyond-view') {
        revealBeyondViewSpot(spot.x + tpl.size.width / 2, spot.y + tpl.size.height / 2);
      }
    },
    [
      flushPendingEditSnapshot,
      getVisibleFlowViewport,
      globalLock,
      handleNavigateToNode,
      pushSnapshot,
      setNodes,
      stampFileNodesIdentity,
      logActivity,
      revealBeyondViewSpot,
      showToast,
    ]
  );

  // Dynamic AI Workspace Generation
  const handleGenerateWorkspaceFromPrompt = useCallback(
    async (prompt: string, apiKey: string) => {
      flushPendingEditSnapshot();
      const { plan, usedGemini } = await generateWorkspacePlan(prompt, nodesRef.current, apiKey);
      const viewport = getVisibleFlowViewport();
      const planSize = getWorkspacePlanSize(plan);
      const spot = findFreeSpot(nodesRef.current, planSize, viewport, { isZone: true });
      const origin = { x: spot.x, y: spot.y };
      const generatedNodes = withSyncedDraggables(buildNodesFromPlan(plan, origin), globalLock);

      pushSnapshot();
      setNodes((nds) => sortZonesFirst([...nds, ...generatedNodes]));
      logActivity(`Generated "${plan.zoneTitle}" workspace${usedGemini ? ' via Gemini' : ''}`);

      if (spot.strategy === 'beyond-view') {
        revealBeyondViewSpot(origin.x + planSize.width / 2, origin.y + planSize.height / 2);
      }

      return { zoneTitle: plan.zoneTitle, usedGemini };
    },
    [
      flushPendingEditSnapshot,
      getVisibleFlowViewport,
      globalLock,
      pushSnapshot,
      setNodes,
      logActivity,
      revealBeyondViewSpot,
    ]
  );

  const handleAutoArrange = useCallback(() => {
    flushPendingEditSnapshot();
    pushSnapshot();
    setNodes((nds) => autoArrangeNodes(nds));
    logActivity('Auto-arranged workspace layout');
    window.setTimeout(() => fitView({ duration: 600, padding: 0.15 }), 80);
  }, [flushPendingEditSnapshot, pushSnapshot, setNodes, logActivity, fitView]);

  const onConnect = useCallback(
    (params: Connection | Edge) => {
      pushSnapshot();
      setEdges((eds) => addEdge(params, eds));
    },
    [pushSnapshot, setEdges]
  );

  const handleMoveEnd = useCallback((_event: unknown, viewport: Viewport) => {
    const rounded: Viewport = {
      x: Math.round(viewport.x * 10) / 10,
      y: Math.round(viewport.y * 10) / 10,
      zoom: Math.round(viewport.zoom * 1000) / 1000,
    };
    setStore((prev) => ({
      ...prev,
      workspaces: prev.workspaces.map((ws) =>
        ws.id === prev.activeWorkspaceId ? { ...ws, viewport: rounded } : ws
      ),
    }));
  }, []);

  // Workspace Switcher handlers (always snapshot current canvas into store before switching)
  const handleSelectWorkspace = useCallback(
    (workspaceId: string) => {
      if (workspaceId === storeRef.current.activeWorkspaceId) return;
      flushPendingEditSnapshot();
      const synced = mergeActiveCanvasIntoStore(
        storeRef.current,
        nodesRef.current,
        edgesRef.current
      );
      const target = synced.workspaces.find((w) => w.id === workspaceId);
      if (!target) return;

      const nextStore = { ...synced, activeWorkspaceId: workspaceId };
      setStore(nextStore);
      setNodes(withSyncedDraggables(sortZonesFirst(target.nodes), globalLock));
      setEdges(target.edges);
      setPast([]);
      setFuture([]);
      window.setTimeout(() => {
        if (target.viewport) {
          setViewport(target.viewport, { duration: 400 });
        } else {
          fitView({ duration: 400, padding: 0.15 });
        }
      }, 60);
    },
    [flushPendingEditSnapshot, globalLock, setNodes, setEdges, fitView, setViewport]
  );

  const handleCreateWorkspace = useCallback(
    (name: string, withStarter: boolean) => {
      flushPendingEditSnapshot();
      const synced = mergeActiveCanvasIntoStore(
        storeRef.current,
        nodesRef.current,
        edgesRef.current
      );
      const created = createWorkspace(name, withStarter);
      const nextStore: WorkspaceStore = {
        activeWorkspaceId: created.id,
        workspaces: [...synced.workspaces, created],
      };
      setStore(nextStore);
      setNodes(created.nodes);
      setEdges(created.edges);
      setPast([]);
      setFuture([]);
      showToast(`Created workspace "${created.name}"`);
    },
    [flushPendingEditSnapshot, setNodes, setEdges, showToast]
  );

  const handleRenameWorkspace = useCallback((id: string, name: string) => {
    setStore((prev) => ({
      ...prev,
      workspaces: prev.workspaces.map((w) =>
        w.id === id ? { ...w, name, updatedAt: new Date().toISOString() } : w
      ),
    }));
  }, []);

  const handleDeleteWorkspace = useCallback(
    (id: string) => {
      const synced = mergeActiveCanvasIntoStore(
        storeRef.current,
        nodesRef.current,
        edgesRef.current
      );
      if (synced.workspaces.length <= 1) return;

      const remaining = synced.workspaces.filter((w) => w.id !== id);
      const nextActive =
        synced.activeWorkspaceId === id
          ? remaining[0]
          : remaining.find((w) => w.id === synced.activeWorkspaceId) || remaining[0];

      setStore({
        activeWorkspaceId: nextActive.id,
        workspaces: remaining,
      });

      if (synced.activeWorkspaceId === id) {
        setNodes(withSyncedDraggables(sortZonesFirst(nextActive.nodes), globalLock));
        setEdges(nextActive.edges);
        setPast([]);
        setFuture([]);
      }
      showToast('Deleted workspace');
    },
    [globalLock, setNodes, setEdges, showToast]
  );

  const handleExportBackup = useCallback(() => {
    void (async () => {
      const synced = mergeActiveCanvasIntoStore(
        storeRef.current,
        nodesRef.current,
        edgesRef.current
      );
      const [journalRes, sleepRes, dsaRes, annotationsRes, dailyChecklistRes] = await Promise.all([
        loadJournalStoreAsync(),
        loadSleepStoreAsync(),
        loadDsaStoreAsync(),
        loadAnnotationsStoreAsync(),
        loadDailyChecklistStoreAsync(),
      ]);
      const journalStore = 'store' in journalRes ? journalRes.store : null;
      const sleepStore = 'store' in sleepRes ? sleepRes.store : null;
      const dsaStore = 'store' in dsaRes ? dsaRes.store : null;
      const annotationsStore = 'store' in annotationsRes ? annotationsRes.store : null;
      const dailyChecklistStore = 'store' in dailyChecklistRes ? dailyChecklistRes.store : null;

      const json = exportAllDataJson(
        synced,
        journalStore,
        sleepStore,
        dsaStore,
        annotationsStore,
        dailyChecklistStore
      );
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `ur-space-all-data-${new Date().toISOString().slice(0, 10)}.json`;
      link.click();
      URL.revokeObjectURL(url);
      showToast('Exported ALL data (workspaces, journal, sleep, dsa, annotations, checklist, habits)');
    })();
  }, [showToast]);

  const handleImportBackup = useCallback(
    (file: File) => {
      const reader = new FileReader();
      reader.onload = () => {
        void (async () => {
          try {
            // 1. Strictly validate every part before making any changes
            const validated = parseAndValidateFullBackup(String(reader.result || ''));

            // 2. Make safety backups of current files before overwriting
            const bridge = getElectronBridge();
            const safetyRes = bridge?.backupAllNow ? await bridge.backupAllNow() : null;

            // 3. Ensure stores can accept writes & restore all sections cleanly
            await acceptWorkspaceRecoveryAsync();
            const wsSave = await saveWorkspaceStoreDetailedAsync(validated.workspaces, {
              force: true,
            });
            if (!wsSave.ok) {
              throw new Error('Failed to write restored workspaces to disk.');
            }

            if (validated.journal) {
              await loadJournalStoreAsync();
              await acceptJournalRecoveryAsync(validated.journal);
              const jSave = await saveJournalStoreDetailedAsync(validated.journal, { force: true });
              if (!jSave.ok) {
                throw new Error('Failed to write restored journal store to disk.');
              }
            }

            if (validated.sleep) {
              await loadSleepStoreAsync();
              await acceptSleepRecoveryAsync(validated.sleep);
              const sSave = await saveSleepStoreDetailedAsync(validated.sleep, { force: true });
              if (!sSave.ok) {
                throw new Error('Failed to write restored sleep store to disk.');
              }
            }

            if (validated.dsa) {
              await loadDsaStoreAsync();
              await acceptDsaRecoveryAsync(validated.dsa);
              const dSave = await saveDsaStoreDetailedAsync(validated.dsa, { force: true });
              if (!dSave.ok) {
                throw new Error('Failed to write restored DSA store to disk.');
              }
            }

            if (validated.annotations) {
              await loadAnnotationsStoreAsync();
              await acceptAnnotationsRecoveryAsync(validated.annotations);
              const aSave = await saveAnnotationsStoreDetailedAsync(validated.annotations, {
                force: true,
              });
              if (!aSave.ok) {
                throw new Error('Failed to write restored annotations store to disk.');
              }
              window.dispatchEvent(new Event(ANNOTATIONS_UPDATED_EVENT));
            }

            if (validated.dailyChecklist) {
              await loadDailyChecklistStoreAsync();
              await acceptDailyChecklistRecoveryAsync(validated.dailyChecklist);
              const dcSave = await saveDailyChecklistStoreDetailedAsync(validated.dailyChecklist, {
                force: true,
              });
              if (!dcSave.ok) {
                throw new Error('Failed to write restored daily checklist store to disk.');
              }
              window.dispatchEvent(new Event(DAILY_CHECKLIST_UPDATED_EVENT));
            }

            // 4. Update React canvas state and preserve active workspace viewport
            recoveredInfoRef.current = null;
            diskConflictRef.current = false;
            setRecoveredInfo(null);
            setDiskConflict(false);
            setSaveStatus('saved');

            setStore(validated.workspaces);
            const nextActive =
              validated.workspaces.workspaces.find(
                (w) => w.id === validated.workspaces.activeWorkspaceId
              ) || validated.workspaces.workspaces[0];

            setNodes(withSyncedDraggables(sortZonesFirst(nextActive.nodes), globalLock));
            setEdges(nextActive.edges);
            setPast([]);
            setFuture([]);

            window.dispatchEvent(new Event('ur-space:stores-imported'));

            window.setTimeout(() => {
              if (nextActive.viewport) {
                setViewport(nextActive.viewport, { duration: 400 });
              } else {
                fitView({ duration: 400, padding: 0.15 });
              }
            }, 60);

            const s = validated.summary;
            const safetyNote =
              safetyRes && safetyRes.backups.length > 0
                ? `Safety backup saved (${safetyRes.backups.length} file${
                    safetyRes.backups.length === 1 ? '' : 's'
                  }). `
                : '';
            const details = [
              `${s.workspaceCount} workspace(s) / ${s.nodeCount} card(s)`,
              `${s.preservedViewports} saved viewport(s)`,
              validated.journal ? `${s.journalEntryCount} journal entry/entries` : 'journal unchanged',
              validated.sleep ? `${s.sleepEntryCount} sleep log(s)` : 'sleep unchanged',
              validated.dsa ? `${s.dsaEntryCount} DSA problem(s)` : 'DSA unchanged',
              validated.dailyChecklist
                ? `${s.dailyChecklistDayCount} checklist day(s)`
                : 'checklist unchanged',
              `${s.habitTrackerCount} habit tracker(s) (${s.totalHabits} habit(s))`,
            ].join(' · ');

            setImportSummary(`${safetyNote}Restored: ${details}.`);
            showToast('Full backup restored cleanly.');
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'Invalid backup file';
            showToast(msg);
          }
        })();
      };
      reader.readAsText(file);
    },
    [globalLock, setNodes, setEdges, showToast, fitView, setViewport]
  );

  const isExternalFileDrag = (dataTransfer: DataTransfer | null | undefined): boolean => {
    const types = Array.from(dataTransfer?.types ?? []);
    return types.includes('Files') && !types.includes('text/html');
  };

  useEffect(() => {
    const isHandledDropZoneTarget = (target: EventTarget | null): boolean => {
      if (!(target instanceof Element)) return false;
      if (target.closest('[data-no-file-drop="true"]')) return false;
      return Boolean(target.closest('[data-canvas-dropzone="true"]'));
    };

    const handleDocumentDragOver = (e: DragEvent) => {
      if (!isHandledDropZoneTarget(e.target) || !e.defaultPrevented) {
        e.preventDefault();
        if (e.dataTransfer && !isHandledDropZoneTarget(e.target)) {
          e.dataTransfer.dropEffect = 'none';
        }
      }
    };

    const handleDocumentDrop = (e: DragEvent) => {
      if (!isHandledDropZoneTarget(e.target) || !e.defaultPrevented) {
        e.preventDefault();
        setIsDraggingFile(false);
      }
    };

    document.addEventListener('dragover', handleDocumentDragOver, false);
    document.addEventListener('drop', handleDocumentDrop, false);
    return () => {
      document.removeEventListener('dragover', handleDocumentDragOver, false);
      document.removeEventListener('drop', handleDocumentDrop, false);
    };
  }, []);

  const handleDragOver = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    const targetEl = e.target instanceof Element ? e.target : null;
    if (targetEl?.closest('[data-no-file-drop="true"]')) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'none';
      setIsDraggingFile(false);
      return;
    }
    if (isExternalFileDrag(e.dataTransfer)) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      setIsDraggingFile(true);
    }
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as globalThis.Node | null)) {
      setIsDraggingFile(false);
    }
  }, []);

  const handleDrop = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      setIsDraggingFile(false);

      const targetEl = e.target instanceof Element ? e.target : null;
      if (targetEl?.closest('[data-no-file-drop="true"]')) return;
      if (!isExternalFileDrag(e.dataTransfer)) return;

      const files = Array.from(e.dataTransfer?.files || []);
      if (files.length === 0) return;

      flushPendingEditSnapshot();
      const dropPos = screenToFlowPosition({ x: e.clientX, y: e.clientY });
      const viewport = getVisibleFlowViewport();
      const droppedZoneId = findContainingZoneId(nodesRef.current, dropPos);
      const electronApi = (
        window as unknown as {
          electron?: {
            getPathForFile?: (file: File) => string;
            rememberDir?: (dirPath: string) => Promise<boolean>;
          };
        }
      ).electron;

      const stamp = Date.now();
      const DROP_GAP = 24;
      const cols = files.length <= 3 ? files.length : Math.min(4, Math.ceil(Math.sqrt(files.length)));
      const cellW = files.some((f) => inferFileType(f.name) === 'image') ? 320 : 260;
      const cellH = files.some((f) => inferFileType(f.name) === 'image') ? 240 : 230;
      const accNodes = [...nodesRef.current];
      let firstDropOrigin: { x: number; y: number } | null = null;
      let beyondViewPlaced = false;
      const newFileNodes: Node[] = [];

      files.forEach((file, idx) => {
        const resolvedPath =
          electronApi?.getPathForFile?.(file) ||
          (file as File & { path?: string }).path ||
          file.name;
        const fileType = inferFileType(file.name);
        const isImage = fileType === 'image';
        const defaultWidth = isImage ? 320 : 260;
        const defaultHeight = isImage ? 240 : 230;
        const col = idx % cols;
        const row = Math.floor(idx / cols);

        const startPoint =
          firstDropOrigin === null
            ? dropPos
            : {
                x: firstDropOrigin.x + col * (cellW + DROP_GAP) + defaultWidth / 2,
                y: firstDropOrigin.y + row * (cellH + DROP_GAP) + defaultHeight / 2,
              };

        const spot = findFreeSpot(
          accNodes,
          { width: defaultWidth, height: defaultHeight },
          viewport,
          {
            startPoint,
            ...(droppedZoneId ? { preferZoneId: droppedZoneId } : {}),
          }
        );

        if (spot.strategy === 'beyond-view') {
          beyondViewPlaced = true;
        }
        if (firstDropOrigin === null) {
          firstDropOrigin = { x: spot.x, y: spot.y };
        }

        const createdNode: Node = {
          id: `fileLink-drop-${stamp}-${idx}`,
          type: 'fileLink',
          draggable: !globalLock,
          position: { x: spot.x, y: spot.y },
          style: { width: defaultWidth, height: defaultHeight },
          data: {
            fileName: file.name,
            filePath: resolvedPath,
            fileType,
          },
        };
        newFileNodes.push(createdNode);
        accNodes.push(createdNode);
      });

      const firstPath = String((newFileNodes[0]?.data as { filePath?: unknown })?.filePath || '');
      const firstDir = extractParentDir(firstPath);
      if (firstDir) {
        void electronApi?.rememberDir?.(firstDir);
      }

      pushSnapshot();
      setNodes((nds) => {
        let next = sortZonesFirst([...nds, ...newFileNodes]);
        for (const created of newFileNodes) {
          next = applyZoneContainment(next, created.id);
        }
        return withSyncedDraggables(next, globalLock);
      });
      stampFileNodesIdentity(newFileNodes);

      const label =
        files.length === 1 ? `Pinned "${files[0].name}"` : `Pinned ${files.length} files`;
      logActivity(label);
      if (beyondViewPlaced && newFileNodes.length > 0) {
        const minX = Math.min(...newFileNodes.map((n) => n.position.x));
        const minY = Math.min(...newFileNodes.map((n) => n.position.y));
        const maxR = Math.max(
          ...newFileNodes.map(
            (n) => n.position.x + (typeof n.style?.width === 'number' ? n.style.width : 280)
          )
        );
        const maxB = Math.max(
          ...newFileNodes.map(
            (n) => n.position.y + (typeof n.style?.height === 'number' ? n.style.height : 240)
          )
        );
        revealBeyondViewSpot((minX + maxR) / 2, (minY + maxB) / 2);
      } else {
        showToast(label);
      }
    },
    [
      flushPendingEditSnapshot,
      screenToFlowPosition,
      getVisibleFlowViewport,
      globalLock,
      pushSnapshot,
      setNodes,
      stampFileNodesIdentity,
      logActivity,
      revealBeyondViewSpot,
      showToast,
    ]
  );

  const handleChangeWheelMode = useCallback((mode: CanvasWheelMode) => {
    setWheelMode(mode);
    saveCanvasWheelMode(mode);
  }, []);

  useEffect(() => {
    const preventBrowserCtrlZoom = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      if (e.target instanceof Element && e.target.closest('.react-flow')) {
        e.preventDefault();
      }
    };
    window.addEventListener('wheel', preventBrowserCtrlZoom, { passive: false, capture: true });
    return () => window.removeEventListener('wheel', preventBrowserCtrlZoom, true);
  }, []);

  const displayStore = useMemo(
    () => mergeActiveCanvasIntoStore(store, nodes, edges),
    [store, nodes, edges]
  );

  const editingSketchNode = useMemo(
    () => (editingSketchId ? nodes.find((n) => n.id === editingSketchId && n.type === 'sketch') || null : null),
    [editingSketchId, nodes]
  );

  const handleSaveSketch = useCallback(
    (payload: { strokes: SketchStroke[]; canvasW: number; canvasH: number }) => {
      if (!editingSketchNode) return;
      flushPendingEditSnapshot();
      pushSnapshot();

      const currentTitle = String((editingSketchNode.data as SketchData).title || 'Sketch');
      setNodes((nds) =>
        nds.map((n) =>
          n.id === editingSketchNode.id
            ? {
                ...n,
                data: {
                  ...n.data,
                  strokes: payload.strokes,
                  canvasW: payload.canvasW,
                  canvasH: payload.canvasH,
                  updatedAt: new Date().toISOString(),
                },
              }
            : n
        )
      );
      logActivity(`Updated sketch "${currentTitle}"`, editingSketchNode.id);
      setEditingSketchId(null);
    },
    [editingSketchNode, flushPendingEditSnapshot, pushSnapshot, setNodes, logActivity]
  );

  return (
    <div
      data-canvas-dropzone="true"
      className="w-full h-full relative bg-slate-50 dark:bg-slate-950 select-none"
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {isDraggingFile && (
        <div className="fixed inset-4 z-50 pointer-events-none rounded-3xl border-4 border-dashed border-indigo-500 bg-indigo-500/10 backdrop-blur-[2px] flex items-center justify-center">
          <div className="px-6 py-3 rounded-2xl bg-slate-900/90 text-white text-sm font-bold shadow-2xl border border-indigo-400/40">
            Drop file(s) anywhere to pin to UR_SPACE
          </div>
        </div>
      )}
      <TopBar
        darkMode={darkMode}
        onToggleDarkMode={onToggleDarkMode}
        onAddNode={handleAddNode}
        canUndo={past.length > 0}
        canRedo={future.length > 0}
        onUndo={handleUndo}
        onRedo={handleRedo}
        isAiOpen={isAiOpen}
        onToggleAi={() => setIsAiOpen((o) => !o)}
        workspaces={displayStore.workspaces}
        activeWorkspaceId={displayStore.activeWorkspaceId}
        onSelectWorkspace={handleSelectWorkspace}
        onCreateWorkspace={handleCreateWorkspace}
        onRenameWorkspace={handleRenameWorkspace}
        onDeleteWorkspace={handleDeleteWorkspace}
        onExportBackup={handleExportBackup}
        onImportBackup={handleImportBackup}
        saveStatus={saveStatus}
        snapToGrid={snapToGrid}
        onToggleSnapToGrid={() => setSnapToGrid((s) => !s)}
        wheelMode={wheelMode}
        onChangeWheelMode={handleChangeWheelMode}
        nodes={nodes}
        onJumpToNode={handleNavigateToNode}
        onOpenLogsFolder={() => {
          const bridge = getElectronBridge();
          if (!bridge?.openLogsFolder) {
            showToast('Logs folder is only available in the Desktop app.');
            return;
          }
          void bridge.openLogsFolder().then((res) => {
            if (!res.success) {
              showToast(`Could not open logs folder${res.error ? `: ${res.error}` : ''}`);
            }
          });
        }}
      />

      <ReactFlow
        nodes={nodes}
        edges={edges}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onNodeDragStart={onNodeDragStart}
        onNodeDragStop={onNodeDragStop}
        onMoveEnd={handleMoveEnd}
        nodeTypes={nodeTypes}
        deleteKeyCode="Delete"
        onBeforeDelete={onBeforeDelete}
        snapToGrid={snapToGrid}
        snapGrid={[20, 20]}
        defaultViewport={activeWorkspace.viewport}
        fitView={!activeWorkspace.viewport}
        minZoom={0.05}
        maxZoom={2}
        panOnScroll={wheelMode === 'pan'}
        zoomOnScroll={wheelMode === 'zoom'}
        zoomOnPinch={true}
        defaultEdgeOptions={{ animated: true }}
        proOptions={{ hideAttribution: true }}
      >
        <Background
          variant={BackgroundVariant.Dots}
          gap={20}
          size={1.5}
          color={darkMode ? '#334155' : '#cbd5e1'}
        />
        <CanvasControlsCluster darkMode={darkMode} />
      </ReactFlow>

      {diskConflict && (
        <div className="fixed top-20 left-1/2 -translate-x-1/2 z-40 max-w-2xl w-[92%] rounded-2xl border-2 border-red-400/80 bg-red-50/95 dark:bg-red-950/95 text-red-900 dark:text-red-100 shadow-2xl px-4 py-2.5 flex items-center justify-between gap-3 backdrop-blur-md">
          <div className="flex items-center gap-2.5 min-w-0">
            <AlertTriangle className="w-4 h-4 text-red-500 shrink-0" />
            <span className="text-xs font-semibold leading-snug">
              Data changed on disk by another process - reload
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                diskConflictRef.current = false;
                setDiskConflict(false);
                onReloadFromDisk();
              }}
              className="px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-red-300 dark:border-red-700 hover:bg-red-100 dark:hover:bg-red-900/50 text-xs font-semibold transition"
            >
              Reload
            </button>
            <button
              type="button"
              onClick={() => {
                void (async () => {
                  const synced = mergeActiveCanvasIntoStore(
                    storeRef.current,
                    nodesRef.current,
                    edgesRef.current
                  );
                  const res = await saveWorkspaceStoreDetailedAsync(synced, { force: true });
                  if (res.ok) {
                    diskConflictRef.current = false;
                    setDiskConflict(false);
                    setSaveStatus('saved');
                    showToast('Overwrote disk file with current workspace.');
                  } else {
                    showToast('Overwrite failed.');
                  }
                })();
              }}
              className="px-3 py-1.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold transition shadow"
            >
              Overwrite
            </button>
          </div>
        </div>
      )}

      {recoveredInfo && (
        <div className="fixed top-20 left-1/2 -translate-x-1/2 z-40 max-w-2xl w-[92%] rounded-2xl border-2 border-amber-400/70 bg-amber-50/95 dark:bg-amber-950/95 text-amber-900 dark:text-amber-100 shadow-2xl px-4 py-2.5 flex items-center justify-between gap-3 backdrop-blur-md">
          <div className="flex items-center gap-2.5 min-w-0">
            <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />
            <div className="text-xs leading-snug min-w-0">
              <span className="font-bold">Recovered from backup, not saved yet:</span>{' '}
              <span className="font-mono text-[11px]">{recoveredInfo.file}</span>
              {recoveredInfo.date && (
                <span className="opacity-80">
                  {' '}
                  ({new Date(recoveredInfo.date).toLocaleString()})
                </span>
              )}
              . Saves are paused until you confirm.
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              void (async () => {
                const ok = await acceptWorkspaceRecoveryAsync();
                if (!ok) {
                  showToast('Failed to unlock recovery save state.');
                  return;
                }
                recoveredInfoRef.current = null;
                setRecoveredInfo(null);
                setSaveStatus('saving');
                const synced = mergeActiveCanvasIntoStore(
                  storeRef.current,
                  nodesRef.current,
                  edgesRef.current
                );
                const saved = await saveWorkspaceStoreAsync(synced);
                setSaveStatus(saved ? 'saved' : 'error');
                showToast(saved ? 'Recovered workspace confirmed and saved.' : 'Save failed.');
              })();
            }}
            className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold shrink-0 transition shadow"
          >
            Continue with recovered data
          </button>
        </div>
      )}

      {importSummary && (
        <div className="fixed top-20 left-1/2 -translate-x-1/2 z-40 max-w-2xl w-[92%] rounded-2xl border-2 border-emerald-400/70 bg-emerald-50/95 dark:bg-emerald-950/95 text-emerald-900 dark:text-emerald-100 shadow-2xl px-4 py-2.5 flex items-center justify-between gap-3 backdrop-blur-md">
          <span className="text-xs font-semibold leading-snug">{importSummary}</span>
          <button
            type="button"
            onClick={() => setImportSummary(null)}
            className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold shrink-0 transition"
          >
            OK
          </button>
        </div>
      )}

      {monthEndReminder && !toast && (
        <div className="fixed bottom-5 right-5 z-[180] max-w-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-2xl p-3.5 text-slate-800 dark:text-slate-100 flex flex-col gap-2">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-bold">Export last month&apos;s report?</p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                {monthEndReminder.label} has logged data without an exported report.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setMonthEndReminder(null)}
              className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 text-xs font-bold px-1"
              title="Dismiss"
              aria-label="Dismiss reminder"
            >
              ✕
            </button>
          </div>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                disableMonthEndReminder();
                setMonthEndReminder(null);
              }}
              className="px-2.5 py-1 rounded-lg text-[11px] font-medium text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
            >
              Don&apos;t remind me
            </button>
            <button
              type="button"
              onClick={() => {
                setIsReminderExportOpen(true);
                setMonthEndReminder(null);
              }}
              className="px-3 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-semibold transition shadow-xs"
            >
              Export Last Month
            </button>
          </div>
        </div>
      )}

      {isReminderExportOpen && (
        <ExportStatementDialog
          origin="journal"
          initialPreset="last_month"
          initialInclude={{ sleep: true, journal: true, habits: true }}
          onClose={() => setIsReminderExportOpen(false)}
        />
      )}

      {toast && (
        <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-[200] flex items-center gap-3 px-4 py-2 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold shadow-2xl">
          <span>{toast}</span>
          {toastAction && (
            <button
              type="button"
              onClick={() => {
                const fn = toastAction.onClick;
                setToast(null);
                setToastAction(null);
                fn();
              }}
              className="px-2.5 py-1 rounded-lg bg-indigo-500 hover:bg-indigo-600 text-white text-[11px] font-semibold transition"
            >
              {toastAction.label}
            </button>
          )}
        </div>
      )}

      {nodesPendingDelete.length > 0 && (() => {
        const singleTarget = nodesPendingDelete.length === 1 ? nodesPendingDelete[0] : null;
        const lockedCount = nodesPendingDelete.filter((n) => isNodePositionLocked(n)).length;
        const hasLocked = lockedCount > 0;
        return (
          <div
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
          >
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl p-5 max-w-sm w-full text-slate-800 dark:text-slate-100">
              <div className="flex items-start gap-3 mb-4">
                <div
                  className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                    hasLocked
                      ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400'
                      : 'bg-red-100 dark:bg-red-950/60 text-red-600 dark:text-red-400'
                  }`}
                >
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-sm">
                    {hasLocked
                      ? 'This card is locked. Delete anyway?'
                      : singleTarget
                        ? 'Delete this card?'
                        : `Delete ${nodesPendingDelete.length} selected cards?`}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                    {hasLocked && nodesPendingDelete.length > 1
                      ? `${lockedCount} of ${nodesPendingDelete.length} selected cards have their position locked. Deleting will remove all ${nodesPendingDelete.length} cards from the canvas (Ctrl+Z restores them).`
                      : singleTarget?.type === 'groupZone'
                        ? 'The zone will be removed, while any cards inside it will stay safely on your canvas.'
                        : singleTarget?.type === 'journal'
                          ? 'This removes the Journal card from your canvas, while your saved journal entries and history stay safely stored and untouched. Press Ctrl+Z anytime to restore the card.'
                          : singleTarget?.type === 'sleep'
                            ? 'This removes the Sleep & Energy card from your canvas, while your saved sleep logs stay safely stored and untouched. Press Ctrl+Z anytime to restore the card.'
                            : singleTarget?.type === 'dsa'
                              ? 'This removes the DSA Journal card from your canvas, while your saved DSA problem logs stay safely stored and untouched. Press Ctrl+Z anytime to restore the card.'
                              : singleTarget?.type === 'dailyChecklist'
                                ? 'This removes the Daily Checklist card from your canvas, while your saved routine and daily logs stay safely stored and untouched. Press Ctrl+Z anytime to restore the card.'
                                : 'Are you sure you want to delete this card? You can always press Ctrl+Z to restore it.'}
                  </p>
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setNodesPendingDelete([])}
                  className="px-3.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 transition"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={confirmDelete}
                  className="px-3.5 py-1.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold shadow-md transition flex items-center gap-1.5"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Yes, Delete
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {editingSketchNode && (
        <WhiteboardModal
          key={editingSketchNode.id}
          title={String((editingSketchNode.data as SketchData).title || 'Sketch')}
          initialStrokes={
            Array.isArray((editingSketchNode.data as SketchData).strokes)
              ? (editingSketchNode.data as SketchData).strokes
              : []
          }
          canvasW={Number((editingSketchNode.data as SketchData).canvasW) || 900}
          canvasH={Number((editingSketchNode.data as SketchData).canvasH) || 560}
          onSave={handleSaveSketch}
          onCancel={() => setEditingSketchId(null)}
        />
      )}

      <AiAssistant
        nodes={nodes}
        activityLogs={activeWorkspace.activityLogs}
        onNavigateToNode={handleNavigateToNode}
        onGenerateWorkspaceFromPrompt={handleGenerateWorkspaceFromPrompt}
        onAutoArrange={handleAutoArrange}
        wheelMode={wheelMode}
        onChangeWheelMode={handleChangeWheelMode}
        isOpen={isAiOpen}
        onClose={() => setIsAiOpen(false)}
      />
    </div>
  );
}

export default function App() {
  const [darkMode, setDarkMode] = useState<boolean>(() => loadThemePreference());
  const [initialStore, setInitialStore] = useState<WorkspaceStore | null>(null);
  const [loadRevision, setLoadRevision] = useState(0);
  const [recoveredFrom, setRecoveredFrom] = useState<string | undefined>(undefined);
  const [recoveredDate, setRecoveredDate] = useState<string | undefined>(undefined);
  const [loadError, setLoadError] = useState<{ filePath?: string } | null>(null);

  useEffect(() => {
    if (darkMode) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
    saveThemePreference(darkMode);
  }, [darkMode]);

  const attemptLoad = useCallback(() => {
    setLoadError(null);
    setInitialStore(null);
    loadWorkspaceStoreAsync()
      .then((result) => {
        if ('error' in result && result.error) {
          setLoadError({ filePath: result.filePath });
          return;
        }
        if ('store' in result) {
          setRecoveredFrom(result.recoveredFrom);
          setRecoveredDate(result.recoveredDate);
          setInitialStore(result.store);
          setLoadRevision((r) => r + 1);
        }
      })
      .catch((err) => {
        console.error('Failed to load workspace store:', err);
        setLoadError({ filePath: undefined });
      });
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      attemptLoad();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [attemptLoad]);

  if (loadError) {
    return (
      <div className="w-screen h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 p-6">
        <div className="max-w-lg w-full bg-white dark:bg-slate-900 border-2 border-red-400/70 dark:border-red-500/60 rounded-2xl shadow-2xl p-6 space-y-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-red-100 dark:bg-red-950/70 text-red-600 dark:text-red-400 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-bold text-base">Unable to Load Workspace Data</h2>
              <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">
                UR_SPACE refused to overwrite your data because your workspace file and backups could not be read or parsed.
              </p>
            </div>
          </div>

          <div className="p-3 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
              Workspace File Path
            </p>
            <p className="text-xs font-mono break-all select-text">
              {loadError.filePath || '<userData>/workspaces.json'}
            </p>
          </div>

          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            Inspect or restore the JSON file above (or one of <code className="px-1 rounded bg-slate-100 dark:bg-slate-800">workspaces.bak1..3.json</code> in the same folder), then click Retry.
          </p>

          <div className="flex justify-end">
            <button
              type="button"
              onClick={attemptLoad}
              className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold transition shadow-md"
            >
              Retry Load
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!initialStore) {
    return (
      <div className="w-screen h-screen flex flex-col items-center justify-center bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-200 gap-3">
        <div className="w-10 h-10 rounded-2xl bg-gradient-to-tr from-indigo-600 to-violet-500 flex items-center justify-center text-white font-black text-lg shadow-lg animate-pulse">
          U
        </div>
        <p className="text-xs font-semibold tracking-wide opacity-75">Loading UR_SPACE...</p>
      </div>
    );
  }

  return (
    <ReactFlowProvider>
      <CanvasApp
        key={loadRevision}
        initialStore={initialStore}
        recoveredFrom={recoveredFrom}
        recoveredDate={recoveredDate}
        onReloadFromDisk={attemptLoad}
        darkMode={darkMode}
        onToggleDarkMode={() => setDarkMode((d) => !d)}
      />
    </ReactFlowProvider>
  );
}
