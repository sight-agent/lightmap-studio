import type { DrawingStroke, LightSource, MapImageItem, Point, SceneData, Segment } from './types';

export class SceneSerializationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SceneSerializationError';
  }
}

export function createEmptyScene(
  imageName: string | null = null,
  imageWidth = 960,
  imageHeight = 640
): SceneData {
  return {
    version: 2,
    imageName,
    imageWidth,
    imageHeight,
    images: [],
    segments: [],
    lights: [],
    strokes: [],
  };
}

export function serializeScene(scene: SceneData): string {
  const clean: SceneData = {
    version: 2,
    imageName: scene.imageName,
    imageWidth: Math.round(scene.imageWidth),
    imageHeight: Math.round(scene.imageHeight),
    images: scene.images.map((img) => ({
      id: img.id,
      name: img.name,
      x: roundCoord(img.x),
      y: roundCoord(img.y),
      width: Math.max(1, roundCoord(img.width)),
      height: Math.max(1, roundCoord(img.height)),
      naturalWidth: Math.max(1, Math.round(img.naturalWidth)),
      naturalHeight: Math.max(1, Math.round(img.naturalHeight)),
      opacity: clamp(Number.isFinite(img.opacity) ? img.opacity : 1, 0.05, 1),
      locked: Boolean(img.locked),
    })),
    segments: scene.segments.map((s) => ({
      id: s.id,
      x1: roundCoord(s.x1),
      y1: roundCoord(s.y1),
      x2: roundCoord(s.x2),
      y2: roundCoord(s.y2),
      kind: s.kind,
      open: s.kind === 'door' ? Boolean(s.open) : false,
      ...(s.label ? { label: s.label } : {}),
    })),
    lights: scene.lights.map((l) => ({
      id: l.id,
      x: roundCoord(l.x),
      y: roundCoord(l.y),
      radius: Math.max(1, roundCoord(l.radius)),
      gradient: Boolean(l.gradient),
      enabled: Boolean(l.enabled),
      intensity: clamp(Number.isFinite(l.intensity) ? l.intensity : 1, 0.1, 1),
      ...(l.label ? { label: l.label } : {}),
    })),
    strokes: (scene.strokes ?? []).map((st) => ({
      id: st.id,
      color: st.color,
      width: clamp(Number.isFinite(st.width) ? st.width : 4, 1, 48),
      points: st.points.map((p) => ({ x: roundCoord(p.x), y: roundCoord(p.y) })),
    })),
  };
  return JSON.stringify(clean, null, 2);
}

export function deserializeScene(rawJson: string): SceneData {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    throw new SceneSerializationError(
      `Invalid JSON file: ${err instanceof Error ? err.message : 'syntax error'}`
    );
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new SceneSerializationError('JSON root must be an object.');
  }

  const obj = parsed as Record<string, unknown>;

  if (obj.version !== undefined && obj.version !== 1 && obj.version !== 2) {
    throw new SceneSerializationError(`Unsupported file version: ${String(obj.version)}`);
  }

  if (!Array.isArray(obj.segments)) {
    throw new SceneSerializationError('Missing or invalid "segments" array.');
  }
  if (!Array.isArray(obj.lights)) {
    throw new SceneSerializationError('Missing or invalid "lights" array.');
  }
  if (obj.images !== undefined && !Array.isArray(obj.images)) {
    throw new SceneSerializationError('Invalid "images" array.');
  }
  if (obj.strokes !== undefined && !Array.isArray(obj.strokes)) {
    throw new SceneSerializationError('Invalid "strokes" array.');
  }

  const images: MapImageItem[] = Array.isArray(obj.images)
    ? obj.images.map((item, idx) => validateImage(item, idx))
    : [];
  const segments: Segment[] = obj.segments.map((item, idx) => validateSegment(item, idx));
  const lights: LightSource[] = obj.lights.map((item, idx) => validateLight(item, idx));
  const strokes: DrawingStroke[] = Array.isArray(obj.strokes)
    ? obj.strokes.map((item, idx) => validateStroke(item, idx))
    : [];

  const imageWidth =
    typeof obj.imageWidth === 'number' && Number.isFinite(obj.imageWidth) && obj.imageWidth > 0
      ? obj.imageWidth
      : 960;
  const imageHeight =
    typeof obj.imageHeight === 'number' && Number.isFinite(obj.imageHeight) && obj.imageHeight > 0
      ? obj.imageHeight
      : 640;

  return {
    version: 2,
    imageName: typeof obj.imageName === 'string' ? obj.imageName : null,
    imageWidth,
    imageHeight,
    images,
    segments,
    lights,
    strokes,
  };
}

function validateImage(item: unknown, idx: number): MapImageItem {
  if (!item || typeof item !== 'object') {
    throw new SceneSerializationError(`Invalid image #${idx}.`);
  }
  const img = item as Record<string, unknown>;
  const x = requireFiniteNumber(img.x, `images[${idx}].x`);
  const y = requireFiniteNumber(img.y, `images[${idx}].y`);
  const width = requireFiniteNumber(img.width, `images[${idx}].width`);
  const height = requireFiniteNumber(img.height, `images[${idx}].height`);
  if (width <= 0 || height <= 0) {
    throw new SceneSerializationError(`Non-positive dimensions at images[${idx}].`);
  }

  const naturalWidth =
    typeof img.naturalWidth === 'number' && Number.isFinite(img.naturalWidth) && img.naturalWidth > 0
      ? img.naturalWidth
      : width;
  const naturalHeight =
    typeof img.naturalHeight === 'number' && Number.isFinite(img.naturalHeight) && img.naturalHeight > 0
      ? img.naturalHeight
      : height;

  return {
    id: typeof img.id === 'string' && img.id.trim().length > 0 ? img.id : `img-${idx + 1}`,
    name: typeof img.name === 'string' && img.name.trim().length > 0 ? img.name.trim() : `Image ${idx + 1}`,
    x,
    y,
    width,
    height,
    naturalWidth,
    naturalHeight,
    opacity:
      typeof img.opacity === 'number' && Number.isFinite(img.opacity)
        ? clamp(img.opacity, 0.05, 1)
        : 1,
    locked: Boolean(img.locked),
  };
}

function validateSegment(item: unknown, idx: number): Segment {
  if (!item || typeof item !== 'object') {
    throw new SceneSerializationError(`Invalid segment #${idx}.`);
  }
  const s = item as Record<string, unknown>;
  const x1 = requireFiniteNumber(s.x1, `segments[${idx}].x1`);
  const y1 = requireFiniteNumber(s.y1, `segments[${idx}].y1`);
  const x2 = requireFiniteNumber(s.x2, `segments[${idx}].x2`);
  const y2 = requireFiniteNumber(s.y2, `segments[${idx}].y2`);

  const kind = s.kind === 'door' ? 'door' : s.kind === 'wall' || s.kind === undefined ? 'wall' : null;
  if (!kind) {
    throw new SceneSerializationError(`Invalid segment kind at segments[${idx}].kind`);
  }

  return {
    id: typeof s.id === 'string' && s.id.trim().length > 0 ? s.id : `seg-${idx + 1}`,
    x1,
    y1,
    x2,
    y2,
    kind,
    open: kind === 'door' ? Boolean(s.open) : false,
    ...(typeof s.label === 'string' && s.label.trim() ? { label: s.label.trim() } : {}),
  };
}

function validateLight(item: unknown, idx: number): LightSource {
  if (!item || typeof item !== 'object') {
    throw new SceneSerializationError(`Invalid light #${idx}.`);
  }
  const l = item as Record<string, unknown>;
  const x = requireFiniteNumber(l.x, `lights[${idx}].x`);
  const y = requireFiniteNumber(l.y, `lights[${idx}].y`);
  const radius = requireFiniteNumber(l.radius, `lights[${idx}].radius`);
  if (radius < 0) {
    throw new SceneSerializationError(`Negative radius at lights[${idx}].radius`);
  }

  return {
    id: typeof l.id === 'string' && l.id.trim().length > 0 ? l.id : `light-${idx + 1}`,
    x,
    y,
    radius: Math.max(1, radius),
    gradient: l.gradient === undefined ? true : Boolean(l.gradient),
    enabled: l.enabled === undefined ? true : Boolean(l.enabled),
    intensity:
      typeof l.intensity === 'number' && Number.isFinite(l.intensity)
        ? clamp(l.intensity, 0.1, 1)
        : 1,
    ...(typeof l.label === 'string' && l.label.trim() ? { label: l.label.trim() } : {}),
  };
}

function validateStroke(item: unknown, idx: number): DrawingStroke {
  if (!item || typeof item !== 'object') {
    throw new SceneSerializationError(`Invalid stroke #${idx}.`);
  }
  const st = item as Record<string, unknown>;
  if (!Array.isArray(st.points) || st.points.length === 0) {
    throw new SceneSerializationError(`Stroke #${idx} must contain at least one point.`);
  }
  const points: Point[] = st.points.map((pt, pIdx) => {
    if (!pt || typeof pt !== 'object') {
      throw new SceneSerializationError(`Invalid point at strokes[${idx}].points[${pIdx}].`);
    }
    const p = pt as Record<string, unknown>;
    return {
      x: requireFiniteNumber(p.x, `strokes[${idx}].points[${pIdx}].x`),
      y: requireFiniteNumber(p.y, `strokes[${idx}].points[${pIdx}].y`),
    };
  });
  const width =
    typeof st.width === 'number' && Number.isFinite(st.width) && st.width > 0
      ? clamp(st.width, 1, 48)
      : 4;
  const color =
    typeof st.color === 'string' && st.color.trim().length > 0 ? st.color.trim() : '#ef4444';

  return {
    id: typeof st.id === 'string' && st.id.trim().length > 0 ? st.id : `stroke-${idx + 1}`,
    color,
    width,
    points,
  };
}

function requireFiniteNumber(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new SceneSerializationError(`Invalid number for "${field}".`);
  }
  return value;
}

function roundCoord(n: number): number {
  return Math.round(n * 100) / 100;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function suggestedJsonFilename(imageName: string | null): string {
  if (!imageName) return 'map.light.json';
  const base = imageName.replace(/\s*\(\+\d+\)$/, '').replace(/\.[^.]+$/, '');
  return `${base}.light.json`;
}
