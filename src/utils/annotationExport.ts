import type { AnnoItem } from '../types/annotations';
import { renderAnnoItemsToContext } from './annotationRenderer';

/**
 * Strips any file extension and builds a non-destructive PNG export filename,
 * defaulting to `<original>_annotated.png`.
 */
export function buildAnnotatedDefaultFileName(
  originalFileName: string,
  suffix = '_annotated'
): string {
  const baseRaw = (originalFileName || '').split(/[/\\]/).pop() || '';
  const withoutExt = baseRaw.replace(/\.[^./\\]+$/, '').trim();
  const safeStem = (withoutExt || 'image').replace(/[<>:"/\\|?*]+/g, '_');
  return `${safeStem}${suffix}.png`;
}

/**
 * Computes safe PNG export pixel dimensions preserving aspect ratio, avoiding NaN or
 * exceeding typical browser canvas limits on corrupted metadata.
 */
export function computeExportDimensions(
  imageWidth: number,
  imageHeight: number,
  maxTotalPixels = 64_000_000
): { width: number; height: number; scale: number } {
  if (
    !Number.isFinite(imageWidth) ||
    !Number.isFinite(imageHeight) ||
    imageWidth <= 0 ||
    imageHeight <= 0
  ) {
    return { width: 0, height: 0, scale: 1 };
  }

  const natW = Math.max(1, Math.round(imageWidth));
  const natH = Math.max(1, Math.round(imageHeight));
  const total = natW * natH;
  if (total <= maxTotalPixels) {
    return { width: natW, height: natH, scale: 1 };
  }

  const scale = Math.sqrt(maxTotalPixels / total);
  return {
    width: Math.max(1, Math.floor(natW * scale)),
    height: Math.max(1, Math.floor(natH * scale)),
    scale,
  };
}

/**
 * Renders the source image (optional) and vector annotations onto a fresh canvas at
 * natural resolution without modifying the underlying image file.
 */
export function renderAnnotationExportCanvas(args: {
  imageElement: HTMLImageElement | null;
  naturalWidth: number;
  naturalHeight: number;
  items: AnnoItem[];
  includeImage: boolean;
  includeDrawings: boolean;
}): HTMLCanvasElement {
  const { width, height, scale } = computeExportDimensions(args.naturalWidth, args.naturalHeight);
  if (width <= 0 || height <= 0) {
    throw new Error('Image dimensions are not available for export.');
  }

  const out = document.createElement('canvas');
  out.width = width;
  out.height = height;
  const ctx = out.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize 2D context for export.');
  }

  if (args.includeImage && args.imageElement) {
    ctx.drawImage(args.imageElement, 0, 0, width, height);
  }

  if (args.includeDrawings && args.items.length > 0) {
    const hiItems = args.items.filter((i) => i.kind === 'highlighter');
    const topItems = args.items.filter((i) => i.kind !== 'highlighter');

    if (hiItems.length > 0) {
      const hiCanvas = document.createElement('canvas');
      hiCanvas.width = width;
      hiCanvas.height = height;
      const hiCtx = hiCanvas.getContext('2d');
      if (hiCtx) {
        renderAnnoItemsToContext({
          ctx: hiCtx,
          items: hiItems,
          viewportWidth: width,
          viewportHeight: height,
          dpr: 1,
          panX: 0,
          panY: 0,
          zoom: scale,
        });
        ctx.save();
        if (args.includeImage) {
          ctx.globalCompositeOperation = 'multiply';
        }
        ctx.drawImage(hiCanvas, 0, 0);
        ctx.restore();
      }
    }

    if (topItems.length > 0) {
      const topCanvas = document.createElement('canvas');
      topCanvas.width = width;
      topCanvas.height = height;
      const topCtx = topCanvas.getContext('2d');
      if (topCtx) {
        renderAnnoItemsToContext({
          ctx: topCtx,
          items: topItems,
          viewportWidth: width,
          viewportHeight: height,
          dpr: 1,
          panX: 0,
          panY: 0,
          zoom: scale,
        });
        ctx.drawImage(topCanvas, 0, 0);
      }
    }
  }

  return out;
}

export async function canvasToPngUint8Array(
  canvas: HTMLCanvasElement
): Promise<{ bytes: Uint8Array; blob: Blob }> {
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => {
        if (b) resolve(b);
        else reject(new Error('Failed to encode PNG image.'));
      },
      'image/png'
    );
  });
  const ab = await blob.arrayBuffer();
  return { bytes: new Uint8Array(ab), blob };
}
