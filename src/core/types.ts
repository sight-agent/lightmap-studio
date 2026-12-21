export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type SegmentKind = 'wall' | 'door';

export interface Segment {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  kind: SegmentKind;
  /** Only meaningful when kind === 'door'. When true, the door is open (inactive) and lets light pass through. */
  open: boolean;
  label?: string;
}

export interface LightSource {
  id: string;
  x: number;
  y: number;
  /** Illuminated radius in world pixels */
  radius: number;
  /** If true, smooth radial gradient fade; if false, hard crisp edge at radius */
  gradient: boolean;
  /** Whether the light source is currently turned on */
  enabled: boolean;
  /** Intensity 0.1..1.0 (default 1.0) */
  intensity: number;
  /** Optional display label */
  label?: string;
}

export interface MapImageItem {
  id: string;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  naturalWidth: number;
  naturalHeight: number;
  opacity: number;
  locked: boolean;
}

export interface DrawingStroke {
  id: string;
  color: string;
  /** Stroke thickness in world pixels */
  width: number;
  points: Point[];
}

export interface SceneData {
  version: 1 | 2;
  /** Legacy/primary display label */
  imageName: string | null;
  /** Legacy fallback dimensions when images[] is empty */
  imageWidth: number;
  imageHeight: number;
  /** Ordered collage layers (index 0 = bottom, last = top) */
  images: MapImageItem[];
  segments: Segment[];
  lights: LightSource[];
  /** Colored freehand/line marks rendered above images and beneath the darkness mask */
  strokes: DrawingStroke[];
}

export interface ViewportTransform {
  /** Pan offset in screen pixels (relative to viewport center) */
  panX: number;
  panY: number;
  /** Scale factor (1 = 100%) */
  zoom: number;
}

export type EditorTool = 'select' | 'wall' | 'door' | 'light' | 'draw';

export type SelectionItem =
  | { type: 'light'; id: string }
  | { type: 'segment'; id: string }
  | { type: 'image'; id: string }
  | { type: 'stroke'; id: string };

export interface MultiSelection {
  lightIds: string[];
  segmentIds: string[];
  imageIds: string[];
  strokeIds: string[];
}

export type ResizeCorner = 'nw' | 'ne' | 'se' | 'sw';

export interface DisplaySyncSettings {
  syncViewport: boolean;
  viewport: ViewportTransform | null;
  /** When true, Display B shows a crisp crosshair on any light while it is being dragged */
  showDragCrosshair: boolean;
}

export interface SyncImagePayload {
  id: string;
  blob: Blob;
}

export type SyncMessage =
  | { type: 'DISPLAY_READY' }
  | { type: 'EDITOR_PING' }
  | { type: 'DISPLAY_PONG' }
  | {
      type: 'FULL_STATE';
      scene: SceneData;
      imageBlobs: SyncImagePayload[];
      displaySync: DisplaySyncSettings;
    }
  | {
      type: 'SCENE_UPDATE';
      scene: SceneData;
    }
  | {
      type: 'IMAGES_UPDATE';
      scene: SceneData;
      imageBlobs: SyncImagePayload[];
    }
  | {
      type: 'VIEWPORT_UPDATE';
      displaySync: DisplaySyncSettings;
    }
  | {
      type: 'ACTIVE_DRAG_LIGHTS';
      lightIds: string[];
    }
  | {
      type: 'DRAFT_STROKE_UPDATE';
      stroke: DrawingStroke | null;
    }
  | {
      type: 'FIT_DISPLAY';
    };
