import type {
  AnnoItem,
  AnnoPoint,
  AnnoShapeItem,
  AnnoStrokeItem,
  AnnoTextItem,
  ImageAnnotationDoc,
  ShapeKind,
} from '../types/annotations';

export const ANNO_UI_FONT_FAMILY =
  'Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';

export function isStrokeItem(item: AnnoItem): item is AnnoStrokeItem {
  return item.kind === 'pen' || item.kind === 'highlighter';
}

export function isShapeItem(item: AnnoItem): item is AnnoShapeItem {
  return (
    item.kind === 'line' ||
    item.kind === 'arrow' ||
    item.kind === 'rect' ||
    item.kind === 'ellipse'
  );
}

export function isTextItem(item: AnnoItem): item is AnnoTextItem {
  return item.kind === 'text';
}

export interface AnnoBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
}

/**
 * Computes axis-aligned text box bounds in IMAGE pixels.
 * Uses CanvasRenderingContext2D.measureText when available, or deterministic metric fallback in Node.
 */
export function getTextItemBounds(
  item: AnnoTextItem,
  measureCtx?: CanvasRenderingContext2D | null
): AnnoBounds & { lineHeight: number } {
  const safeFont = Number.isFinite(item.fontSize) && item.fontSize > 0 ? item.fontSize : 18;
  const lineHeight = safeFont * 1.28;
  const lines = (item.text || ' ').split('\n');

  let maxLineW = safeFont * 0.8;
  if (measureCtx) {
    measureCtx.save();
    measureCtx.font = `600 ${safeFont}px ${ANNO_UI_FONT_FAMILY}`;
    for (const line of lines) {
      const m = measureCtx.measureText(line || ' ');
      if (Number.isFinite(m.width) && m.width > maxLineW) {
        maxLineW = m.width;
      }
    }
    measureCtx.restore();
  } else {
    for (const line of lines) {
      const est = Math.max(1, line.length) * safeFont * 0.56;
      if (est > maxLineW) maxLineW = est;
    }
  }

  const width =
    typeof item.width === 'number' && Number.isFinite(item.width) && item.width > maxLineW
      ? item.width
      : maxLineW;
  const naturalHeight = Math.max(lineHeight, lines.length * lineHeight);
  const height =
    typeof item.height === 'number' && Number.isFinite(item.height) && item.height > naturalHeight
      ? item.height
      : naturalHeight;

  const minX = Number.isFinite(item.x) ? item.x : 0;
  const minY = Number.isFinite(item.y) ? item.y : 0;
  return {
    minX,
    minY,
    maxX: minX + width,
    maxY: minY + height,
    width,
    height,
    lineHeight,
  };
}

/**
 * Applies Shift constraint in IMAGE coordinates while dragging a shape:
 * - rect / ellipse -> equal width and height (square / circle)
 * - line / arrow -> angle snapped to nearest 45 degrees
 */
export function applyShapeShiftConstraint(
  kind: ShapeKind,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  shiftKey: boolean
): { x2: number; y2: number } {
  if (!Number.isFinite(x1) || !Number.isFinite(y1) || !Number.isFinite(x2) || !Number.isFinite(y2)) {
    return { x2: roundAnnoCoord(x1), y2: roundAnnoCoord(y1) };
  }
  if (!shiftKey) {
    return { x2: roundAnnoCoord(x2), y2: roundAnnoCoord(y2) };
  }

  const dx = x2 - x1;
  const dy = y2 - y1;
  if (kind === 'rect' || kind === 'ellipse') {
    const side = Math.max(Math.abs(dx), Math.abs(dy));
    const sx = dx >= 0 ? 1 : -1;
    const sy = dy >= 0 ? 1 : -1;
    return {
      x2: roundAnnoCoord(x1 + sx * side),
      y2: roundAnnoCoord(y1 + sy * side),
    };
  }

  const len = Math.hypot(dx, dy);
  if (len <= 1e-6) {
    return { x2: roundAnnoCoord(x1), y2: roundAnnoCoord(y1) };
  }
  const snappedAngle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
  return {
    x2: roundAnnoCoord(x1 + Math.cos(snappedAngle) * len),
    y2: roundAnnoCoord(y1 + Math.sin(snappedAngle) * len),
  };
}

export function roundAnnoCoord(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 10) / 10;
}

export function screenToImagePoint(
  screenX: number,
  screenY: number,
  panX: number,
  panY: number,
  zoom: number
): { x: number; y: number } {
  const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  return {
    x: (screenX - panX) / safeZoom,
    y: (screenY - panY) / safeZoom,
  };
}

export function imageToScreenPoint(
  imgX: number,
  imgY: number,
  panX: number,
  panY: number,
  zoom: number
): { x: number; y: number } {
  const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  return {
    x: panX + imgX * safeZoom,
    y: panY + imgY * safeZoom,
  };
}

/**
 * Formats an image-space point rounded to 1 decimal (and clamped pressure to [0.05..1]).
 */
export function makeRoundedAnnoPoint(
  x: number,
  y: number,
  pressure?: number
): AnnoPoint {
  const rx = roundAnnoCoord(x);
  const ry = roundAnnoCoord(y);
  if (typeof pressure === 'number' && Number.isFinite(pressure)) {
    const p = Math.round(Math.max(0.05, Math.min(1, pressure)) * 1000) / 1000;
    return [rx, ry, p];
  }
  return [rx, ry];
}

/**
 * Appends a point only if it is at least `minDistImagePx` away from the last recorded
 * point in IMAGE coordinates (default 1 image pixel). Coordinates are rounded to 1 decimal.
 */
export function appendFilteredAnnoPoint(
  points: AnnoPoint[],
  x: number,
  y: number,
  pressure?: number,
  minDistImagePx = 1
): AnnoPoint[] {
  const rounded = makeRoundedAnnoPoint(x, y, pressure);
  if (points.length === 0) {
    return [rounded];
  }
  const prev = points[points.length - 1];
  const dx = rounded[0] - prev[0];
  const dy = rounded[1] - prev[1];
  if (dx * dx + dy * dy < minDistImagePx * minDistImagePx) {
    return points;
  }
  return [...points, rounded];
}

/**
 * Computes squared Euclidean distance between point P and segment AB.
 */
function pointToSegmentDistSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const abx = bx - ax;
  const aby = by - ay;
  const lenSq = abx * abx + aby * aby;
  if (lenSq <= 1e-12) {
    const dx = px - ax;
    const dy = py - ay;
    return dx * dx + dy * dy;
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * abx + (py - ay) * aby) / lenSq));
  const projX = ax + t * abx;
  const projY = ay + t * aby;
  const dx = px - projX;
  const dy = py - projY;
  return dx * dx + dy * dy;
}

/**
 * Computes minimum squared distance between two closed line segments AB and CD.
 * Detects fast long eraser strokes crossing directly across a thin ink segment.
 */
export function segmentToSegmentDistSq(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number
): number {
  const ccw = (p1x: number, p1y: number, p2x: number, p2y: number, p3x: number, p3y: number) =>
    (p3y - p1y) * (p2x - p1x) - (p2y - p1y) * (p3x - p1x);

  const d1 = ccw(cx, cy, dx, dy, ax, ay);
  const d2 = ccw(cx, cy, dx, dy, bx, by);
  const d3 = ccw(ax, ay, bx, by, cx, cy);
  const d4 = ccw(ax, ay, bx, by, dx, dy);

  // Proper crossing intersection
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) {
    return 0;
  }

  // Collinear overlapping bounding-box check
  if (
    d1 === 0 &&
    d2 === 0 &&
    d3 === 0 &&
    d4 === 0 &&
    Math.max(ax, bx) >= Math.min(cx, dx) &&
    Math.max(cx, dx) >= Math.min(ax, bx) &&
    Math.max(ay, by) >= Math.min(cy, dy) &&
    Math.max(cy, dy) >= Math.min(ay, by)
  ) {
    return 0;
  }

  return Math.min(
    pointToSegmentDistSq(ax, ay, cx, cy, dx, dy),
    pointToSegmentDistSq(bx, by, cx, cy, dx, dy),
    pointToSegmentDistSq(cx, cy, ax, ay, bx, by),
    pointToSegmentDistSq(dx, dy, ax, ay, bx, by)
  );
}

function doesSegmentTouchShape(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  item: AnnoShapeItem,
  hitRadius: number
): boolean {
  const hitRadiusSq = hitRadius * hitRadius;
  const { x1, y1, x2, y2 } = item;

  if (item.kind === 'line' || item.kind === 'arrow') {
    return segmentToSegmentDistSq(ax, ay, bx, by, x1, y1, x2, y2) <= hitRadiusSq;
  }

  const minX = Math.min(x1, x2);
  const maxX = Math.max(x1, x2);
  const minY = Math.min(y1, y2);
  const maxY = Math.max(y1, y2);

  if (item.kind === 'rect') {
    if (item.fill) {
      const exMin = minX - hitRadius;
      const exMax = maxX + hitRadius;
      const eyMin = minY - hitRadius;
      const eyMax = maxY + hitRadius;
      if (
        (ax >= exMin && ax <= exMax && ay >= eyMin && ay <= eyMax) ||
        (bx >= exMin && bx <= exMax && by >= eyMin && by <= eyMax)
      ) {
        return true;
      }
    }
    return (
      segmentToSegmentDistSq(ax, ay, bx, by, minX, minY, maxX, minY) <= hitRadiusSq ||
      segmentToSegmentDistSq(ax, ay, bx, by, maxX, minY, maxX, maxY) <= hitRadiusSq ||
      segmentToSegmentDistSq(ax, ay, bx, by, maxX, maxY, minX, maxY) <= hitRadiusSq ||
      segmentToSegmentDistSq(ax, ay, bx, by, minX, maxY, minX, minY) <= hitRadiusSq
    );
  }

  // Ellipse: check interior (if filled) or perimeter polygon edges (24 segments)
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const rx = (maxX - minX) / 2;
  const ry = (maxY - minY) / 2;
  if (rx <= 0.5 && ry <= 0.5) {
    return pointToSegmentDistSq(cx, cy, ax, ay, bx, by) <= hitRadiusSq;
  }
  if (item.fill) {
    const erx = Math.max(0.5, rx + hitRadius);
    const ery = Math.max(0.5, ry + hitRadius);
    for (let s = 0; s <= 4; s++) {
      const t = s / 4;
      const px = ax + (bx - ax) * t;
      const py = ay + (by - ay) * t;
      const nx = (px - cx) / erx;
      const ny = (py - cy) / ery;
      if (nx * nx + ny * ny <= 1) return true;
    }
  }
  const steps = 24;
  for (let i = 0; i < steps; i++) {
    const t0 = (i / steps) * Math.PI * 2;
    const t1 = ((i + 1) / steps) * Math.PI * 2;
    const p0x = cx + Math.cos(t0) * rx;
    const p0y = cy + Math.sin(t0) * ry;
    const p1x = cx + Math.cos(t1) * rx;
    const p1y = cy + Math.sin(t1) * ry;
    if (segmentToSegmentDistSq(ax, ay, bx, by, p0x, p0y, p1x, p1y) <= hitRadiusSq) {
      return true;
    }
  }
  return false;
}

function doesSegmentTouchText(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  item: AnnoTextItem,
  hitRadius: number
): boolean {
  const b = getTextItemBounds(item);
  const exMin = b.minX - hitRadius;
  const exMax = b.maxX + hitRadius;
  const eyMin = b.minY - hitRadius;
  const eyMax = b.maxY + hitRadius;

  // Endpoint or midpoint inside expanded box
  const midX = (ax + bx) / 2;
  const midY = (ay + by) / 2;
  if (
    (ax >= exMin && ax <= exMax && ay >= eyMin && ay <= eyMax) ||
    (bx >= exMin && bx <= exMax && by >= eyMin && by <= eyMax) ||
    (midX >= exMin && midX <= exMax && midY >= eyMin && midY <= eyMax)
  ) {
    return true;
  }

  // Segment crosses any edge of expanded box
  return (
    segmentToSegmentDistSq(ax, ay, bx, by, exMin, eyMin, exMax, eyMin) <= 0 ||
    segmentToSegmentDistSq(ax, ay, bx, by, exMax, eyMin, exMax, eyMax) <= 0 ||
    segmentToSegmentDistSq(ax, ay, bx, by, exMax, eyMax, exMin, eyMax) <= 0 ||
    segmentToSegmentDistSq(ax, ay, bx, by, exMin, eyMax, exMin, eyMin) <= 0
  );
}

/**
 * Returns true when eraser segment `(ax, ay) -> (bx, by)` in IMAGE coordinates touches
 * any part of `item` within `eraserRadiusImagePx + item.width / 2` (or text box bounds).
 */
export function doesSegmentTouchAnnoItem(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  item: AnnoItem,
  eraserRadiusImagePx: number
): boolean {
  if (isTextItem(item)) {
    return doesSegmentTouchText(ax, ay, bx, by, item, Math.max(0.5, eraserRadiusImagePx));
  }

  const hitRadius = Math.max(0.5, eraserRadiusImagePx) + Math.max(0, item.width) / 2;
  if (isShapeItem(item)) {
    return doesSegmentTouchShape(ax, ay, bx, by, item, hitRadius);
  }

  const pts = item.points;
  if (!Array.isArray(pts) || pts.length === 0) return false;
  const hitRadiusSq = hitRadius * hitRadius;

  if (pts.length === 1) {
    return pointToSegmentDistSq(pts[0][0], pts[0][1], ax, ay, bx, by) <= hitRadiusSq;
  }

  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i];
    const p1 = pts[i + 1];
    if (
      segmentToSegmentDistSq(ax, ay, bx, by, p0[0], p0[1], p1[0], p1[1]) <= hitRadiusSq
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Proportionally scales all items in an annotation document when the underlying image's
 * natural dimensions change. Preserves colors, ids, kinds, opacities, and view/prefs.
 */
export function scaleAnnotationDocToDimensions(
  doc: ImageAnnotationDoc,
  newWidth: number,
  newHeight: number
): ImageAnnotationDoc {
  if (
    !Number.isFinite(newWidth) ||
    !Number.isFinite(newHeight) ||
    newWidth <= 0 ||
    newHeight <= 0
  ) {
    return doc;
  }

  if (
    !Number.isFinite(doc.imageWidth) ||
    !Number.isFinite(doc.imageHeight) ||
    doc.imageWidth <= 0 ||
    doc.imageHeight <= 0
  ) {
    return {
      ...doc,
      imageWidth: Math.round(newWidth),
      imageHeight: Math.round(newHeight),
    };
  }

  if (doc.imageWidth === Math.round(newWidth) && doc.imageHeight === Math.round(newHeight)) {
    return doc;
  }

  const sx = newWidth / doc.imageWidth;
  const sy = newHeight / doc.imageHeight;
  const avgScale = (sx + sy) / 2;

  const scaledItems: AnnoItem[] = doc.items.map((item) => {
    if (isTextItem(item)) {
      return {
        ...item,
        x: roundAnnoCoord(item.x * sx),
        y: roundAnnoCoord(item.y * sy),
        fontSize: Math.max(6, roundAnnoCoord(item.fontSize * avgScale)),
        ...(typeof item.width === 'number' ? { width: roundAnnoCoord(item.width * sx) } : {}),
        ...(typeof item.height === 'number' ? { height: roundAnnoCoord(item.height * sy) } : {}),
      };
    }
    const nextWidth = Math.max(0.5, roundAnnoCoord(item.width * avgScale));
    if (isShapeItem(item)) {
      return {
        ...item,
        width: nextWidth,
        x1: roundAnnoCoord(item.x1 * sx),
        y1: roundAnnoCoord(item.y1 * sy),
        x2: roundAnnoCoord(item.x2 * sx),
        y2: roundAnnoCoord(item.y2 * sy),
      };
    }
    return {
      ...item,
      width: nextWidth,
      points: item.points.map((pt) =>
        pt.length === 3
          ? [roundAnnoCoord(pt[0] * sx), roundAnnoCoord(pt[1] * sy), pt[2]]
          : [roundAnnoCoord(pt[0] * sx), roundAnnoCoord(pt[1] * sy)]
      ),
    };
  });

  return {
    ...doc,
    imageWidth: Math.round(newWidth),
    imageHeight: Math.round(newHeight),
    items: scaledItems,
    updatedAt: new Date().toISOString(),
  };
}
