import type { Edge, Node } from '@xyflow/react';
import type { CanvasSnapshot, GeneratedWorkspacePlan } from '../types/canvas';

interface Size {
  width: number;
  height: number;
}

/** Returns true if an individual node's position is locked. */
export function isNodePositionLocked(node?: Pick<Node, 'data'> | null): boolean {
  return Boolean((node?.data as Record<string, unknown> | undefined)?.positionLocked);
}

/** Pure helper returning true only when neither global lock nor per-card lock blocks dragging. */
export function isNodeMovable(
  node: Pick<Node, 'data' | 'draggable'> | null | undefined,
  globalLock = false
): boolean {
  if (!node) return false;
  return !globalLock && !isNodePositionLocked(node);
}

/** Deep-clones canvas nodes and edges for undo/redo snapshots, preserving `positionLocked`. */
export function cloneCanvasSnapshot(nodes: Node[], edges: Edge[]): CanvasSnapshot {
  return {
    nodes: nodes.map((n) => ({
      ...n,
      position: { ...n.position },
      style: n.style ? { ...n.style } : undefined,
      data: JSON.parse(JSON.stringify(n.data ?? {})),
    })),
    edges: edges.map((e) => ({ ...e })),
  };
}

/** Syncs every node's React Flow `draggable` flag with its lock state. */
export function withSyncedDraggables(nodes: Node[], globalLock = false): Node[] {
  let changed = false;
  const next = nodes.map((n) => {
    const movable = isNodeMovable(n, globalLock);
    if (n.draggable === movable) return n;
    changed = true;
    return { ...n, draggable: movable };
  });
  return changed ? next : nodes;
}

/**
 * Clones a node for duplication, always clearing positionLocked so the copy
 * starts unlocked while preserving the rest of the node's data and styling.
 */
export function duplicateNodeForCanvas(
  node: Node,
  newId: string,
  offset: { x: number; y: number } = { x: 24, y: 24 }
): Node {
  const clonedData = JSON.parse(JSON.stringify(node.data ?? {})) as Record<string, unknown>;
  delete clonedData.positionLocked;
  return {
    ...node,
    id: newId,
    selected: false,
    draggable: true,
    position: {
      x: Math.round(node.position.x + offset.x),
      y: Math.round(node.position.y + offset.y),
    },
    ...(node.style ? { style: { ...node.style } } : {}),
    data: clonedData,
  };
}

const DEFAULT_SIZES: Record<string, Size> = {
  sticky: { width: 216, height: 136 },
  todo: { width: 288, height: 270 },
  habit: { width: 520, height: 380 },
  fileLink: { width: 260, height: 230 },
  sketch: { width: 240, height: 176 },
  journal: { width: 1100, height: 760 },
  sleep: { width: 680, height: 560 },
  dsa: { width: 1000, height: 720 },
  groupZone: { width: 420, height: 300 },
};

/**
 * Computes default image card dimensions from image aspect ratio (w / h):
 * width 320, height = clamp(320 / aspect + footerPx, 200, 520).
 */
export function computeImageCardSize(aspect: number, footerPx = 0): Size {
  const safeAspect =
    Number.isFinite(aspect) && aspect > 0 ? Math.max(0.2, Math.min(5, aspect)) : 1;
  const width = 320;
  const height = Math.max(200, Math.min(520, Math.round(width / safeAspect + footerPx)));
  return { width, height };
}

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

function getDescendantIds(rootId: string, nodes: Node[]): Set<string> {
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
  if (!movedNode || isNodePositionLocked(movedNode)) return nodes;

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
    style: { width: 216, height: 136 },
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

    const lockedChildren = children.filter((c) => isNodePositionLocked(c));
    const movableChildren = children.filter((c) => !isNodePositionLocked(c));

    let lockedMaxRight = 0;
    let lockedMaxBottom = 0;
    for (const lockedChild of lockedChildren) {
      const size = getNodeDimensions(lockedChild);
      lockedMaxRight = Math.max(lockedMaxRight, Math.round(lockedChild.position.x + size.width));
      lockedMaxBottom = Math.max(lockedMaxBottom, Math.round(lockedChild.position.y + size.height));
    }

    let colX = 28;
    let rowY = lockedChildren.length > 0 ? Math.max(64, lockedMaxBottom + 24) : 64;
    let rowMaxH = 0;
    let maxW = lockedMaxRight;
    if (movableChildren.length > 0) {
      const cols = Math.min(2, Math.max(1, Math.ceil(Math.sqrt(movableChildren.length))));

      movableChildren.forEach((child, idx) => {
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
    }

    if (!isNodePositionLocked(zone)) {
      const totalH = Math.max(rowY + rowMaxH + 32, lockedMaxBottom + 32);
      const zSize = getNodeDimensions(zone);
      updatedMap.set(zoneId, {
        ...zone,
        style: {
          ...zone.style,
          width: Math.max(zSize.width, maxW + 12, lockedMaxRight + 24),
          height: Math.max(zSize.height, totalH),
        },
      });
    }
  }

  // Now arrange top-level nodes into clean columns, skipping locked nodes without overlapping them
  const lockedTopRects = topLevelNodes
    .map((n) => updatedMap.get(n.id) || n)
    .filter((n) => isNodePositionLocked(n))
    .map((n) => {
      const size = getNodeDimensions(n);
      return {
        left: n.position.x,
        top: n.position.y,
        right: n.position.x + size.width,
        bottom: n.position.y + size.height,
      };
    });

  let cursorX = 80;
  let cursorY = 120;
  let colMaxWidth = 0;
  const maxColHeight = 820;

  for (const topNode of topLevelNodes) {
    const latest = updatedMap.get(topNode.id) || topNode;
    if (isNodePositionLocked(latest)) continue;
    const size = getNodeDimensions(latest);

    let placed = false;
    while (!placed) {
      if (cursorY > 120 && cursorY + size.height > maxColHeight) {
        cursorX += Math.max(colMaxWidth, size.width, 200) + 60;
        cursorY = 120;
        colMaxWidth = 0;
      }

      const blocker = lockedTopRects.find(
        (r) =>
          cursorX < r.right + 40 &&
          cursorX + size.width + 40 > r.left &&
          cursorY < r.bottom + 40 &&
          cursorY + size.height + 40 > r.top
      );
      if (blocker) {
        cursorY = Math.round(blocker.bottom + 40);
        continue;
      }
      placed = true;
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

/**
 * Expands enclosing ancestor zones so a resized child sub-zone always stays contained.
 */
function expandAncestorZones(updatedMap: Map<string, Node>, startZoneId: string, pad = 24): void {
  let childNode = updatedMap.get(startZoneId);
  const visited = new Set<string>([startZoneId]);
  while (childNode?.parentId && !visited.has(childNode.parentId)) {
    visited.add(childNode.parentId);
    const parent = updatedMap.get(childNode.parentId);
    if (!parent || parent.type !== 'groupZone' || isNodePositionLocked(parent)) break;
    const pSize = getNodeDimensions(parent);
    const cSize = getNodeDimensions(childNode);
    const neededW = Math.max(pSize.width, Math.round(childNode.position.x + cSize.width + pad));
    const neededH = Math.max(pSize.height, Math.round(childNode.position.y + cSize.height + pad));
    if (neededW > pSize.width || neededH > pSize.height) {
      const nextParent = {
        ...parent,
        style: {
          ...parent.style,
          width: neededW,
          height: neededH,
        },
      };
      updatedMap.set(parent.id, nextParent);
      childNode = nextParent;
    } else {
      break;
    }
  }
}

/**
 * Arranges direct image file cards inside a GroupZone into an evenly spaced grid
 * using each card's current dimensions, expanding parent zones if needed.
 */
export function tidyImagesInZone(nodes: Node[], zoneId: string): Node[] {
  const zone = nodes.find((n) => n.id === zoneId && n.type === 'groupZone');
  if (!zone) return nodes;

  const isImageCard = (n: Node) =>
    n.parentId === zoneId &&
    n.type === 'fileLink' &&
    (n.data as Record<string, unknown> | undefined)?.fileType === 'image';

  const imageChildren = nodes.filter(isImageCard);
  if (imageChildren.length < 2) return nodes;

  const lockedImageChildren = imageChildren.filter((n) => isNodePositionLocked(n));
  const movableImageChildren = imageChildren.filter((n) => !isNodePositionLocked(n));
  if (movableImageChildren.length === 0) return nodes;

  const fixedChildren = [
    ...nodes.filter((n) => n.parentId === zoneId && !isImageCard(n)),
    ...lockedImageChildren,
  ];

  const GAP = 16;
  const PAD = 24;
  const zFont = Number((zone.data as Record<string, unknown> | undefined)?.fontSize ?? 14);
  const headerInset = Math.max(66, Math.round(zFont + 46));

  let startY = headerInset;
  let minOtherWidth = 0;
  for (const other of fixedChildren) {
    const size = getNodeDimensions(other);
    startY = Math.max(startY, Math.round(other.position.y + size.height + GAP));
    minOtherWidth = Math.max(minOtherWidth, Math.round(other.position.x + size.width + PAD));
  }

  const ordered = [...movableImageChildren].sort(
    (a, b) =>
      Math.round(a.position.y / 80) - Math.round(b.position.y / 80) ||
      a.position.x - b.position.x
  );

  const cols = Math.max(1, Math.min(ordered.length, Math.ceil(Math.sqrt(ordered.length))));
  const updatedMap = new Map(nodes.map((n) => [n.id, n]));

  let curX = PAD;
  let curY = startY;
  let rowMaxH = 0;
  let maxRight = 0;

  ordered.forEach((child, idx) => {
    if (idx > 0 && idx % cols === 0) {
      curX = PAD;
      curY += rowMaxH + GAP;
      rowMaxH = 0;
    }

    const size = getNodeDimensions(child);
    updatedMap.set(child.id, {
      ...child,
      position: { x: Math.round(curX), y: Math.round(curY) },
    });

    const cardRight = curX + size.width;
    maxRight = Math.max(maxRight, cardRight);
    curX = cardRight + GAP;
    rowMaxH = Math.max(rowMaxH, size.height);
  });

  if (!isNodePositionLocked(zone)) {
    const zSize = getNodeDimensions(zone);
    const reqW = Math.max(zSize.width, Math.round(maxRight + PAD), minOtherWidth);
    const reqH = Math.max(zSize.height, Math.round(curY + rowMaxH + PAD));

    updatedMap.set(zone.id, {
      ...zone,
      style: {
        ...zone.style,
        width: reqW,
        height: reqH,
      },
    });

    // Expand any enclosing ancestor zones if this zone grew beyond them
    expandAncestorZones(updatedMap, zone.id, PAD);
  }

  return sortZonesFirst(Array.from(updatedMap.values()));
}

/**
 * Shrinks or expands a GroupZone to tightly wrap its direct children with equal
 * padding while preserving every child's absolute canvas position.
 */
export function fitZoneToContents(nodes: Node[], zoneId: string): Node[] {
  const zone = nodes.find((n) => n.id === zoneId && n.type === 'groupZone');
  if (!zone || isNodePositionLocked(zone)) return nodes;

  const children = nodes.filter((n) => n.parentId === zoneId);
  if (children.length === 0) return nodes;

  const PAD = 24;
  const zFont = Number((zone.data as Record<string, unknown> | undefined)?.fontSize ?? 14);
  const headerInset = Math.max(66, Math.round(zFont + 46));

  let minX = Infinity;
  let minY = Infinity;
  let maxR = -Infinity;
  let maxB = -Infinity;

  for (const child of children) {
    const size = getNodeDimensions(child);
    minX = Math.min(minX, child.position.x);
    minY = Math.min(minY, child.position.y);
    maxR = Math.max(maxR, child.position.x + size.width);
    maxB = Math.max(maxB, child.position.y + size.height);
  }

  const dx = Math.round(PAD - minX);
  const dy = Math.round(headerInset - minY);
  const nextWidth = Math.max(280, Math.round(maxR - minX + PAD * 2));
  const nextHeight = Math.max(180, Math.round(maxB - minY + headerInset + PAD));

  const updatedMap = new Map(nodes.map((n) => [n.id, n]));
  updatedMap.set(zone.id, {
    ...zone,
    position: {
      x: Math.round(zone.position.x - dx),
      y: Math.round(zone.position.y - dy),
    },
    style: {
      ...zone.style,
      width: nextWidth,
      height: nextHeight,
    },
  });

  for (const child of children) {
    updatedMap.set(child.id, {
      ...child,
      position: {
        x: Math.round(child.position.x + dx),
        y: Math.round(child.position.y + dy),
      },
    });
  }

  expandAncestorZones(updatedMap, zone.id, PAD);

  return sortZonesFirst(Array.from(updatedMap.values()));
}
