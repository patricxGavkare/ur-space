import type { SketchStroke } from '../types/canvas';

export function renderStrokesToCanvas(
  ctx: CanvasRenderingContext2D,
  strokes: SketchStroke[],
  sourceW: number,
  sourceH: number,
  targetW: number,
  targetH: number
): void {
  ctx.clearRect(0, 0, targetW, targetH);
  if (!strokes || strokes.length === 0 || sourceW <= 0 || sourceH <= 0) return;

  const scale = Math.min(targetW / sourceW, targetH / sourceH);
  const offsetX = (targetW - sourceW * scale) / 2;
  const offsetY = (targetH - sourceH * scale) / 2;

  ctx.save();
  ctx.translate(offsetX, offsetY);
  ctx.scale(scale, scale);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (const stroke of strokes) {
    const pts = stroke.points;
    if (!pts || pts.length === 0) continue;

    ctx.strokeStyle = stroke.color;
    ctx.fillStyle = stroke.color;
    ctx.lineWidth = stroke.width;

    if (pts.length === 1) {
      ctx.beginPath();
      ctx.arc(pts[0][0], pts[0][1], stroke.width / 2, 0, Math.PI * 2);
      ctx.fill();
      continue;
    }

    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(pts[i][0], pts[i][1]);
    }
    ctx.stroke();
  }

  ctx.restore();
}

function distToSegmentSquared(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) {
    return (px - x1) * (px - x1) + (py - y1) * (py - y1);
  }
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  const projX = x1 + t * dx;
  const projY = y1 + t * dy;
  return (px - projX) * (px - projX) + (py - projY) * (py - projY);
}

function segmentsIntersect(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number
): boolean {
  const ccw = (p1x: number, p1y: number, p2x: number, p2y: number, p3x: number, p3y: number) =>
    (p3y - p1y) * (p2x - p1x) - (p2y - p1y) * (p3x - p1x);

  const d1 = ccw(cx, cy, dx, dy, ax, ay);
  const d2 = ccw(cx, cy, dx, dy, bx, by);
  const d3 = ccw(ax, ay, bx, by, cx, cy);
  const d4 = ccw(ax, ay, bx, by, dx, dy);

  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) {
    return true;
  }

  const onSeg = (px: number, py: number, qx: number, qy: number, rx: number, ry: number) =>
    qx <= Math.max(px, rx) &&
    qx >= Math.min(px, rx) &&
    qy <= Math.max(py, ry) &&
    qy >= Math.min(py, ry);

  if (d1 === 0 && onSeg(cx, cy, ax, ay, dx, dy)) return true;
  if (d2 === 0 && onSeg(cx, cy, bx, by, dx, dy)) return true;
  if (d3 === 0 && onSeg(ax, ay, cx, cy, bx, by)) return true;
  if (d4 === 0 && onSeg(ax, ay, dx, dy, bx, by)) return true;
  return false;
}

function segmentToSegmentDistSq(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number
): number {
  if (segmentsIntersect(ax, ay, bx, by, cx, cy, dx, dy)) return 0;
  return Math.min(
    distToSegmentSquared(ax, ay, cx, cy, dx, dy),
    distToSegmentSquared(bx, by, cx, cy, dx, dy),
    distToSegmentSquared(cx, cy, ax, ay, bx, by),
    distToSegmentSquared(dx, dy, ax, ay, bx, by)
  );
}

export function isSegmentTouchingStroke(
  stroke: SketchStroke,
  a: [number, number],
  b: [number, number],
  tolerance = 8
): boolean {
  const pts = stroke.points;
  if (!pts || pts.length === 0) return false;

  const threshold = stroke.width / 2 + tolerance;
  const thresholdSq = threshold * threshold;

  if (pts.length === 1) {
    return distToSegmentSquared(pts[0][0], pts[0][1], a[0], a[1], b[0], b[1]) <= thresholdSq;
  }

  for (let i = 0; i < pts.length - 1; i++) {
    const dSq = segmentToSegmentDistSq(
      a[0],
      a[1],
      b[0],
      b[1],
      pts[i][0],
      pts[i][1],
      pts[i + 1][0],
      pts[i + 1][1]
    );
    if (dSq <= thresholdSq) return true;
  }

  return false;
}

export function isPointTouchingStroke(
  stroke: SketchStroke,
  px: number,
  py: number,
  tolerance = 8
): boolean {
  return isSegmentTouchingStroke(stroke, [px, py], [px, py], tolerance);
}
