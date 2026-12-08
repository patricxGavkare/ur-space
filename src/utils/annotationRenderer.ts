import type { AnnoItem, AnnoPoint } from '../types/annotations';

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

function drawVariablePressurePen(ctx: CanvasRenderingContext2D, item: AnnoItem): void {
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

export function renderAnnoItemsToContext(args: {
  ctx: CanvasRenderingContext2D;
  items: AnnoItem[];
  viewportWidth: number;
  viewportHeight: number;
  dpr: number;
  panX: number;
  panY: number;
  zoom: number;
}): void {
  const { ctx, items, viewportWidth, viewportHeight, dpr, panX, panY, zoom } = args;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, viewportWidth, viewportHeight);

  if (items.length === 0) return;

  ctx.save();
  ctx.translate(panX, panY);
  ctx.scale(zoom, zoom);

  for (const item of items) {
    if (!item.points || item.points.length === 0) continue;
    ctx.save();
    ctx.strokeStyle = item.color;
    ctx.fillStyle = item.color;
    ctx.globalAlpha = item.opacity;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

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
