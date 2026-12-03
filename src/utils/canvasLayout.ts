import type { Node } from '@xyflow/react';
import type { GeneratedWorkspacePlan } from '../types/canvas';

interface Size {
  width: number;
  height: number;
}

const DEFAULT_SIZES: Record<string, Size> = {
  sticky: { width: 256, height: 210 },
  todo: { width: 288, height: 270 },
  habit: { width: 520, height: 380 },
  fileLink: { width: 260, height: 230 },
  sketch: { width: 320, height: 240 },
  journal: { width: 1100, height: 760 },
  sleep: { width: 680, height: 560 },
  groupZone: { width: 620, height: 440 },
};

export function getNodeDimensions(node: Node): Size {
  const measuredW = node.measured?.width;
  const measuredH = node.measured?.height;
  const styleW = typeof node.style?.width === 'number' ? node.style.width : undefined;
  const styleH = typeof node.style?.height === 'number' ? node.style.height : undefined;
  const fallback = DEFAULT_SIZES[node.type || 'sticky'] || { width: 260, height: 200 };

  return {
    width: measuredW ?? node.width ?? styleW ?? fallback.width,
    height: measuredH ?? node.height ?? styleH ?? fallback.height,
  };
}

export function getAbsolutePosition(node: Node, nodeMap: Map<string, Node>): { x: number; y: number } {
  let x = node.position.x;
  let y = node.position.y;
  let currentParentId = node.parentId;
  const visited = new Set<string>([node.id]);

  while (currentParentId && !visited.has(currentParentId)) {
    visited.add(currentParentId);
    const parent = nodeMap.get(currentParentId);
    if (!parent) break;
    x += parent.position.x;
    y += parent.position.y;
    currentParentId = parent.parentId;
  }

  return { x, y };
}

function getNodeDepth(node: Node, nodeMap: Map<string, Node>): number {
  let depth = 0;
  let currentParentId = node.parentId;
  const visited = new Set<string>([node.id]);

  while (currentParentId && !visited.has(currentParentId)) {
    visited.add(currentParentId);
    const parent = nodeMap.get(currentParentId);
    if (!parent) break;
    depth += 1;
    currentParentId = parent.parentId;
  }

  return depth;
}

export function getCollapsedZoneHeight(fontSize = 14): number {
  const safeFont = Math.max(12, Math.min(42, Math.round(Number(fontSize) || 14)));
  return Math.max(54, Math.round(safeFont * 1.25 + 32));
}

export function getDescendantIds(rootId: string, nodes: Node[]): Set<string> {
  const descendants = new Set<string>();
  const queue = [rootId];

  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const node of nodes) {
      if (node.parentId === current && !descendants.has(node.id)) {
        descendants.add(node.id);
        queue.push(node.id);
      }
    }
  }

  return descendants;
}

export function hasCollapsedAncestor(node: Node, nodeMap: Map<string, Node>): boolean {
  let currentParentId = node.parentId;
  const visited = new Set<string>();

  while (currentParentId && !visited.has(currentParentId)) {
    visited.add(currentParentId);
    const parent = nodeMap.get(currentParentId);
    if (!parent) break;
    if ((parent.data as Record<string, unknown> | undefined)?.collapsed) {
      return true;
    }
    currentParentId = parent.parentId;
  }

  return false;
}

/**
 * Synchronizes React Flow's `hidden` flag on all nodes based on whether any
 * ancestor zone/sub-zone is currently collapsed, preserving nested zone state.
 */
export function reconcileZoneVisibility(nodes: Node[]): Node[] {
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  return nodes.map((node) => {
    const shouldHide = hasCollapsedAncestor(node, nodeMap);
    if (Boolean(node.hidden) === shouldHide) return node;
    return { ...node, hidden: shouldHide };
  });
}

/**
 * Ensures React Flow ordering invariant: parent groupZone nodes always precede
 * child sub-zones and child cards (topological ancestor-first order), and assigns
 * layered negative zIndex values so sub-zones sit visibly inside parent zones.
 */
export function sortZonesFirst(nodes: Node[]): Node[] {
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const zones = nodes
    .filter((n) => n.type === 'groupZone')
    .map((zone) => {
      const depth = getNodeDepth(zone, nodeMap);
      const zIndex = Math.min(-1, -10 + depth * 3);
      return {
        zone: zone.style?.zIndex === zIndex ? zone : { ...zone, style: { ...zone.style, zIndex } },
        depth,
      };
    })
    .sort((a, b) => a.depth - b.depth)
    .map((entry) => entry.zone);

  const others = nodes.filter((n) => n.type !== 'groupZone');
  return [...zones, ...others];
}

/**
 * Attaches or detaches a dragged card or sub-zone from a GroupZone based on where
 * its center lands, preferring the deepest innermost containing zone.
 */
export function applyZoneContainment(nodes: Node[], movedNodeId: string): Node[] {
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const movedNode = nodeMap.get(movedNodeId);
  if (!movedNode) return nodes;

  const absPos = getAbsolutePosition(movedNode, nodeMap);
  const size = getNodeDimensions(movedNode);
  const movedArea = size.width * size.height;
  const centerX = absPos.x + size.width / 2;
  const centerY = absPos.y + size.height / 2;

  const blockedIds =
    movedNode.type === 'groupZone'
      ? getDescendantIds(movedNode.id, nodes)
      : new Set<string>();
  blockedIds.add(movedNode.id);

  let targetZone: Node | null = null;
  let targetDepth = -1;
  let targetArea = Infinity;

  for (const candidate of nodes) {
    if (candidate.type !== 'groupZone' || blockedIds.has(candidate.id)) continue;
    if ((candidate.data as Record<string, unknown> | undefined)?.collapsed) continue;

    const zAbs = getAbsolutePosition(candidate, nodeMap);
    const zSize = getNodeDimensions(candidate);
    const containsCenter =
      centerX >= zAbs.x &&
      centerX <= zAbs.x + zSize.width &&
      centerY >= zAbs.y &&
      centerY <= zAbs.y + zSize.height;

    if (!containsCenter) continue;

    const zArea = zSize.width * zSize.height;
    // Prevent standalone outer zones from accidentally nesting into smaller/equal zones
    if (
      movedNode.type === 'groupZone' &&
      movedNode.parentId !== candidate.id &&
      zArea <= movedArea * 1.15
    ) {
      continue;
    }

    const depth = getNodeDepth(candidate, nodeMap);
    if (depth > targetDepth || (depth === targetDepth && zArea < targetArea)) {
      targetZone = candidate;
      targetDepth = depth;
      targetArea = zArea;
    }
  }

  if (targetZone) {
    if (movedNode.parentId === targetZone.id) return nodes;
    const zAbs = getAbsolutePosition(targetZone, nodeMap);
    const zFont = Number((targetZone.data as Record<string, unknown>)?.fontSize ?? 14);
    const topInset = Math.max(54, Math.round(zFont + 38));

    const updated = nodes.map((n) =>
      n.id === movedNode.id
        ? {
            ...n,
            parentId: targetZone.id,
            position: {
              x: Math.max(16, Math.round(absPos.x - zAbs.x)),
              y: Math.max(topInset, Math.round(absPos.y - zAbs.y)),
            },
          }
        : n
    );
    return sortZonesFirst(updated);
  }

  if (!movedNode.parentId) return nodes;

  const detached = nodes.map((n) => {
    if (n.id !== movedNode.id) return n;
    const { parentId: _removed, ...rest } = n;
    return {
      ...rest,
      position: {
        x: Math.round(absPos.x),
        y: Math.round(absPos.y),
      },
    };
  });
  return sortZonesFirst(detached);
}

/**
 * Finds open canvas coordinates to the right of existing content without overlap.
 */
export function findOpenCanvasOrigin(nodes: Node[]): { x: number; y: number } {
  if (nodes.length === 0) return { x: 80, y: 120 };

  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  let maxRight = 0;
  let minTop = Infinity;

  for (const n of nodes) {
    const abs = getAbsolutePosition(n, nodeMap);
    const size = getNodeDimensions(n);
    maxRight = Math.max(maxRight, abs.x + size.width);
    minTop = Math.min(minTop, abs.y);
  }

  return {
    x: Math.round(maxRight + 80),
    y: Number.isFinite(minTop) ? Math.max(100, Math.round(minTop)) : 120,
  };
}

/**
 * Builds positioned React Flow nodes from a structured Gemini or template plan.
 */
export function buildNodesFromPlan(
  plan: GeneratedWorkspacePlan,
  origin: { x: number; y: number }
): Node[] {
  const stamp = Date.now();
  const zoneId = `zone-ai-${stamp}`;
  const notes = plan.notes.slice(0, 3);

  const zoneWidth = Math.max(840, notes.length * 290 + 60);
  const zoneHeight = 620;

  const zoneNode: Node = {
    id: zoneId,
    type: 'groupZone',
    position: { x: origin.x, y: origin.y },
    data: { label: plan.zoneTitle, color: '#6366f1', fontSize: 14 },
    style: { zIndex: -10, width: zoneWidth, height: zoneHeight },
  };

  const noteNodes: Node[] = notes.map((note, idx) => ({
    id: `sticky-ai-${stamp}-${idx}`,
    type: 'sticky',
    parentId: zoneId,
    position: { x: 28 + idx * 280, y: 65 },
    style: { width: 256, height: 210 },
    data: {
      title: note.title,
      content: note.content,
      color: note.color || 'purple',
    },
  }));

  const todoNode: Node = {
    id: `todo-ai-${stamp}`,
    type: 'todo',
    parentId: zoneId,
    position: { x: 28, y: 295 },
    style: { width: 290, height: 240 },
    data: {
      title: plan.todoTitle || 'Action Checklist',
      items: plan.todoItems.map((text, idx) => ({
        id: `${stamp}-t-${idx}`,
        text,
        completed: false,
      })),
    },
  };

  const habitNode: Node = {
    id: `habit-ai-${stamp}`,
    type: 'habit',
    parentId: zoneId,
    position: { x: 340, y: 295 },
    style: { width: 460, height: 300 },
    data: {
      title: plan.habitTitle || 'Consistency Tracker',
      showHeatmap: true,
      habits: plan.habits.map((name, idx) => ({
        id: `${stamp}-h-${idx}`,
        name,
        days: {},
        streak: 0,
      })),
    },
  };

  return [zoneNode, ...noteNodes, todoNode, habitNode];
}

/**
 * Cleanly organizes top-level cards and children inside zones to eliminate clutter/overlap.
 */
export function autoArrangeNodes(nodes: Node[]): Node[] {
  if (nodes.length === 0) return nodes;

  const childrenByZone = new Map<string, Node[]>();
  const topLevelNodes: Node[] = [];

  for (const n of nodes) {
    if (n.parentId) {
      const list = childrenByZone.get(n.parentId) || [];
      list.push(n);
      childrenByZone.set(n.parentId, list);
    } else {
      topLevelNodes.push(n);
    }
  }

  // First arrange children inside each zone and resize zone to fit nicely
  const updatedMap = new Map<string, Node>();
  for (const n of nodes) {
    updatedMap.set(n.id, n);
  }

  // Arrange inner nested zones bottom-up before outer zones
  const zonesBottomUp = sortZonesFirst(nodes)
    .filter((n) => n.type === 'groupZone')
    .reverse();

  for (const zoneRef of zonesBottomUp) {
    const zoneId = zoneRef.id;
    const children = (childrenByZone.get(zoneId) || []).map(
      (child) => updatedMap.get(child.id) || child
    );
    if (children.length === 0) continue;
    const zone = updatedMap.get(zoneId);
    if (!zone) continue;

    let colX = 28;
    let rowY = 64;
    let rowMaxH = 0;
    let maxW = 0;
    const cols = Math.min(2, Math.max(1, Math.ceil(Math.sqrt(children.length))));

    children.forEach((child, idx) => {
      const size = getNodeDimensions(child);
      if (idx > 0 && idx % cols === 0) {
        colX = 28;
        rowY += rowMaxH + 24;
        rowMaxH = 0;
      }

      updatedMap.set(child.id, {
        ...child,
        position: { x: colX, y: rowY },
      });

      colX += size.width + 24;
      maxW = Math.max(maxW, colX);
      rowMaxH = Math.max(rowMaxH, size.height);
    });

    const totalH = rowY + rowMaxH + 32;
    const zSize = getNodeDimensions(zone);
    updatedMap.set(zoneId, {
      ...zone,
      style: {
        ...zone.style,
        width: Math.max(zSize.width, maxW + 12),
        height: Math.max(zSize.height, totalH),
      },
    });
  }

  // Now arrange top-level nodes into clean columns
  let cursorX = 80;
  let cursorY = 120;
  let colMaxWidth = 0;
  const maxColHeight = 820;

  for (const topNode of topLevelNodes) {
    const latest = updatedMap.get(topNode.id) || topNode;
    const size = getNodeDimensions(latest);

    if (cursorY > 120 && cursorY + size.height > maxColHeight) {
      cursorX += colMaxWidth + 60;
      cursorY = 120;
      colMaxWidth = 0;
    }

    updatedMap.set(latest.id, {
      ...latest,
      position: { x: cursorX, y: cursorY },
    });

    cursorY += size.height + 40;
    colMaxWidth = Math.max(colMaxWidth, size.width);
  }

  return sortZonesFirst(Array.from(updatedMap.values()));
}
