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

export function isPointTouchingStroke(
  stroke: SketchStroke,
  px: number,
  py: number,
  tolerance = 8
): boolean {
  const pts = stroke.points;
  if (!pts || pts.length === 0) return false;

  const threshold = stroke.width / 2 + tolerance;
  const thresholdSq = threshold * threshold;

  if (pts.length === 1) {
    const dx = px - pts[0][0];
    const dy = py - pts[0][1];
    return dx * dx + dy * dy <= thresholdSq;
  }

  for (let i = 0; i < pts.length - 1; i++) {
    const dSq = distToSegmentSquared(
      px,
      py,
      pts[i][0],
      pts[i][1],
      pts[i + 1][0],
      pts[i + 1][1]
    );
    if (dSq <= thresholdSq) return true;
  }

  return false;
}
