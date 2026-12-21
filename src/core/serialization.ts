import type { LightSource, SceneData, Segment } from './types';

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
    version: 1,
    imageName,
    imageWidth,
    imageHeight,
    segments: [],
    lights: [],
  };
}

export function serializeScene(scene: SceneData): string {
  const clean: SceneData = {
    version: 1,
    imageName: scene.imageName,
    imageWidth: Math.round(scene.imageWidth),
    imageHeight: Math.round(scene.imageHeight),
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
  };
  return JSON.stringify(clean, null, 2);
}

export function deserializeScene(rawJson: string): SceneData {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    throw new SceneSerializationError(
      `File JSON non valido: ${err instanceof Error ? err.message : 'errore di sintassi'}`
    );
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new SceneSerializationError('Il file deve contenere un oggetto JSON valido.');
  }

  const obj = parsed as Record<string, unknown>;

  if (obj.version !== undefined && obj.version !== 1) {
    throw new SceneSerializationError(`Versione file non supportata: ${String(obj.version)}`);
  }

  if (!Array.isArray(obj.segments)) {
    throw new SceneSerializationError('Campo "segments" mancante o non valido.');
  }
  if (!Array.isArray(obj.lights)) {
    throw new SceneSerializationError('Campo "lights" mancante o non valido.');
  }

  const segments: Segment[] = obj.segments.map((item, idx) => validateSegment(item, idx));
  const lights: LightSource[] = obj.lights.map((item, idx) => validateLight(item, idx));

  const imageWidth =
    typeof obj.imageWidth === 'number' && Number.isFinite(obj.imageWidth) && obj.imageWidth > 0
      ? obj.imageWidth
      : 960;
  const imageHeight =
    typeof obj.imageHeight === 'number' && Number.isFinite(obj.imageHeight) && obj.imageHeight > 0
      ? obj.imageHeight
      : 640;

  return {
    version: 1,
    imageName: typeof obj.imageName === 'string' ? obj.imageName : null,
    imageWidth,
    imageHeight,
    segments,
    lights,
  };
}

function validateSegment(item: unknown, idx: number): Segment {
  if (!item || typeof item !== 'object') {
    throw new SceneSerializationError(`Segmento #${idx} non valido.`);
  }
  const s = item as Record<string, unknown>;
  const x1 = requireFiniteNumber(s.x1, `segments[${idx}].x1`);
  const y1 = requireFiniteNumber(s.y1, `segments[${idx}].y1`);
  const x2 = requireFiniteNumber(s.x2, `segments[${idx}].x2`);
  const y2 = requireFiniteNumber(s.y2, `segments[${idx}].y2`);

  const kind = s.kind === 'door' ? 'door' : s.kind === 'wall' || s.kind === undefined ? 'wall' : null;
  if (!kind) {
    throw new SceneSerializationError(`Tipo segmento non valido a segments[${idx}].kind`);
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
    throw new SceneSerializationError(`Luce #${idx} non valida.`);
  }
  const l = item as Record<string, unknown>;
  const x = requireFiniteNumber(l.x, `lights[${idx}].x`);
  const y = requireFiniteNumber(l.y, `lights[${idx}].y`);
  const radius = requireFiniteNumber(l.radius, `lights[${idx}].radius`);
  if (radius < 0) {
    throw new SceneSerializationError(`Raggio negativo non valido a lights[${idx}].radius`);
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

function requireFiniteNumber(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new SceneSerializationError(`Valore numerico non valido per "${field}".`);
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
  if (!imageName) return 'mappa.light.json';
  const base = imageName.replace(/\.[^.]+$/, '');
  return `${base}.light.json`;
}
