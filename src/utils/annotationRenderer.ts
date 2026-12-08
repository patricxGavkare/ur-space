import type {
  AnnoItem,
  AnnoPoint,
  AnnoShapeItem,
  AnnoStrokeItem,
  AnnoTextItem,
} from '../types/annotations';
import {
  ANNO_UI_FONT_FAMILY,
  isShapeItem,
  isTextItem,
} from './annotationGeometry';

function drawSingleSmoothPath(ctx: CanvasRenderingContext2D, points: AnnoPoint[]): void {
  if (points.length === 0) return;
  ctx.beginPath();
  ctx.moveTo(points[0][0], points[0][1]);
  if (points.length === 1) {
    ctx.lineTo(points[0][0] + 0.01, points[0][1] + 0.01);
    ctx.stroke();
    return;
  }
  if (points.length === 2) {
    ctx.lineTo(points[1][0], points[1][1]);
    ctx.stroke();
    return;
  }
  for (let i = 1; i < points.length - 1; i++) {
    const midX = (points[i][0] + points[i + 1][0]) / 2;
    const midY = (points[i][1] + points[i + 1][1]) / 2;
    ctx.quadraticCurveTo(points[i][0], points[i][1], midX, midY);
  }
  const last = points[points.length - 1];
  ctx.lineTo(last[0], last[1]);
  ctx.stroke();
}

function drawVariablePressurePen(ctx: CanvasRenderingContext2D, item: AnnoStrokeItem): void {
  const pts = item.points;
  if (pts.length === 0) return;
  if (pts.length === 1) {
    const p = pts[0][2] ?? 0.5;
    ctx.lineWidth = Math.max(0.5, item.width * (0.4 + p * 1.1));
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    ctx.lineTo(pts[0][0] + 0.01, pts[0][1] + 0.01);
    ctx.stroke();
    return;
  }

  let prevMidX = pts[0][0];
  let prevMidY = pts[0][1];

  for (let i = 1; i < pts.length; i++) {
    const p0 = pts[i - 1];
    const p1 = pts[i];
    const nextMidX = i < pts.length - 1 ? (p1[0] + pts[i + 1][0]) / 2 : p1[0];
    const nextMidY = i < pts.length - 1 ? (p1[1] + pts[i + 1][1]) / 2 : p1[1];
    const avgPressure = ((p0[2] ?? 0.5) + (p1[2] ?? 0.5)) / 2;

    ctx.lineWidth = Math.max(0.5, item.width * (0.35 + avgPressure * 1.15));
    ctx.beginPath();
    ctx.moveTo(prevMidX, prevMidY);
    if (i < pts.length - 1) {
      ctx.quadraticCurveTo(p1[0], p1[1], nextMidX, nextMidY);
    } else {
      ctx.lineTo(nextMidX, nextMidY);
    }
    ctx.stroke();

    prevMidX = nextMidX;
    prevMidY = nextMidY;
  }
}

function drawShapeItem(ctx: CanvasRenderingContext2D, item: AnnoShapeItem): void {
  const { x1, y1, x2, y2, kind, fill, opacity, width } = item;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (kind === 'line') {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    return;
  }

  if (kind === 'arrow') {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    if (len > 1) {
      const headLen = Math.min(len * 0.45, Math.max(10, width * 3.5));
      const angle = Math.atan2(dy, dx);
      const wingAngle = Math.PI / 6;
      ctx.beginPath();
      ctx.moveTo(x2, y2);
      ctx.lineTo(x2 - headLen * Math.cos(angle - wingAngle), y2 - headLen * Math.sin(angle - wingAngle));
      ctx.moveTo(x2, y2);
      ctx.lineTo(x2 - headLen * Math.cos(angle + wingAngle), y2 - headLen * Math.sin(angle + wingAngle));
      ctx.stroke();
    }
    return;
  }

  const rx = Math.min(x1, x2);
  const ry = Math.min(y1, y2);
  const rw = Math.abs(x2 - x1);
  const rh = Math.abs(y2 - y1);

  if (kind === 'rect') {
    if (fill && rw > 0.1 && rh > 0.1) {
      ctx.save();
      ctx.globalAlpha = opacity * 0.3;
      ctx.fillRect(rx, ry, rw, rh);
      ctx.restore();
    }
    ctx.strokeRect(rx, ry, rw, rh);
    return;
  }

  // ellipse
  const cx = rx + rw / 2;
  const cy = ry + rh / 2;
  const radX = Math.max(0.2, rw / 2);
  const radY = Math.max(0.2, rh / 2);
  ctx.beginPath();
  ctx.ellipse(cx, cy, radX, radY, 0, 0, Math.PI * 2);
  if (fill && rw > 0.1 && rh > 0.1) {
    ctx.save();
    ctx.globalAlpha = opacity * 0.3;
    ctx.fill();
    ctx.restore();
  }
  ctx.stroke();
}

function drawTextItem(ctx: CanvasRenderingContext2D, item: AnnoTextItem): void {
  const safeFont = Number.isFinite(item.fontSize) && item.fontSize > 0 ? item.fontSize : 18;
  const lineHeight = safeFont * 1.28;
  ctx.font = `600 ${safeFont}px ${ANNO_UI_FONT_FAMILY}`;
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';
  ctx.fillStyle = item.color;
  const lines = (item.text || '').split('\n');
  for (let i = 0; i < lines.length; i++) {
    ctx.fillText(lines[i], item.x, item.y + i * lineHeight);
  }
}

export function renderAnnoItemsToContext(args: {
  ctx: CanvasRenderingContext2D;
  items: AnnoItem[];
  viewportWidth: number;
  viewportHeight: number;
  dpr: number;
  panX: number;
  panY: number;
  zoom: number;
  hiddenIds?: Set<string>;
}): void {
  const { ctx, items, viewportWidth, viewportHeight, dpr, panX, panY, zoom, hiddenIds } = args;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, viewportWidth, viewportHeight);

  if (items.length === 0) return;

  ctx.save();
  ctx.translate(panX, panY);
  ctx.scale(zoom, zoom);

  for (const item of items) {
    if (hiddenIds && hiddenIds.has(item.id)) continue;
    ctx.save();
    ctx.strokeStyle = item.color;
    ctx.fillStyle = item.color;
    ctx.globalAlpha = item.opacity;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (isTextItem(item)) {
      drawTextItem(ctx, item);
      ctx.restore();
      continue;
    }

    if (isShapeItem(item)) {
      drawShapeItem(ctx, item);
      ctx.restore();
      continue;
    }

    if (!item.points || item.points.length === 0) {
      ctx.restore();
      continue;
    }

    const hasPressure =
      item.kind === 'pen' &&
      item.points.some((pt) => pt.length === 3 && pt[2] !== undefined);

    if (hasPressure) {
      drawVariablePressurePen(ctx, item);
    } else {
      ctx.lineWidth = item.width;
      drawSingleSmoothPath(ctx, item.points);
    }

    ctx.restore();
  }

  ctx.restore();
}
