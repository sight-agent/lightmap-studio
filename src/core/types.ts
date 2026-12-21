export interface Point {
  x: number;
  y: number;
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
  /** Illuminated radius in source-image pixels */
  radius: number;
  /** If true, smooth radial gradient fade; if false, hard crisp edge at radius */
  gradient: boolean;
  /** Whether the light source is currently turned on */
  enabled: boolean;
  /** Optional intensity 0.1..1.0 (default 1.0) */
  intensity: number;
  /** Optional display label */
  label?: string;
}

export interface SceneData {
  version: 1;
  imageName: string | null;
  imageWidth: number;
  imageHeight: number;
  segments: Segment[];
  lights: LightSource[];
}

export interface ViewportTransform {
  /** Pan offset in screen pixels (relative to centered canvas) */
  panX: number;
  panY: number;
  /** Scale factor (1 = 100%) */
  zoom: number;
}

export type EditorTool = 'select' | 'wall' | 'door' | 'light';

export type SelectionTarget =
  | { type: 'light'; id: string }
  | { type: 'segment'; id: string }
  | null;

export interface DisplaySyncSettings {
  syncViewport: boolean;
  viewport: ViewportTransform | null;
}

export type SyncMessage =
  | { type: 'DISPLAY_READY' }
  | { type: 'EDITOR_PING' }
  | { type: 'DISPLAY_PONG' }
  | {
      type: 'FULL_STATE';
      scene: SceneData;
      imageBlob: Blob | null;
      imageMime: string | null;
      displaySync: DisplaySyncSettings;
    }
  | {
      type: 'SCENE_UPDATE';
      scene: SceneData;
    }
  | {
      type: 'VIEWPORT_UPDATE';
      displaySync: DisplaySyncSettings;
    }
  | {
      type: 'FIT_DISPLAY';
    };
