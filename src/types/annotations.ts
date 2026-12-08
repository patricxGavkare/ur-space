export type AnnoTool = 'hand' | 'pen' | 'highlighter' | 'eraser';
export type AnnoItemKind = 'pen' | 'highlighter';

/**
 * Coordinates in IMAGE pixel space, rounded to 1 decimal place.
 * Optional 3rd tuple element holds pointer pressure (0..1) for pen input.
 */
export type AnnoPoint = [number, number] | [number, number, number];

export interface AnnoItem {
  id: string;
  kind: AnnoItemKind;
  color: string;
  /** Stroke base width in IMAGE pixels */
  width: number;
  /** Opacity in [0..1] */
  opacity: number;
  points: AnnoPoint[];
}

export interface ImageAnnotationView {
  zoom: number;
  panX: number;
  panY: number;
}

export interface ImageAnnotationPrefs {
  tool: AnnoTool;
  color: string;
  /** Stroke width slider value in SCREEN pixels (converted to image px when drawing) */
  width: number;
  /** Opacity in [0..1] */
  opacity: number;
  recentColors: string[];
}

export interface ImageAnnotationDoc {
  cardId: string;
  imageWidth: number;
  imageHeight: number;
  items: AnnoItem[];
  view?: ImageAnnotationView;
  prefs?: ImageAnnotationPrefs;
  updatedAt: string;
}

export interface AnnotationsStore {
  version: number;
  docs: Record<string, ImageAnnotationDoc>;
}

export type AnnotationsLoadResponse =
  | (AnnotationsStore & { recoveredFrom?: string; recoveredDate?: string })
  | { error: true; filePath?: string }
  | null;

export const DEFAULT_ANNOTATION_COLORS = [
  '#ef4444', // Red
  '#f97316', // Orange
  '#eab308', // Yellow
  '#22c55e', // Green
  '#06b6d4', // Cyan
  '#3b82f6', // Blue
  '#a855f7', // Purple
  '#0f172a', // Ink
] as const;

export const DEFAULT_PEN_PREFS: ImageAnnotationPrefs = {
  tool: 'pen',
  color: '#ef4444',
  width: 3,
  opacity: 1,
  recentColors: ['#ef4444', '#3b82f6', '#22c55e'],
};

export const DEFAULT_HIGHLIGHTER_PREFS: Omit<ImageAnnotationPrefs, 'tool' | 'recentColors'> = {
  color: '#eab308',
  width: 18,
  opacity: 0.35,
};

export function createDefaultAnnotationsStore(): AnnotationsStore {
  return {
    version: 1,
    docs: {},
  };
}

export function createAnnotationItemId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `anno-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}
