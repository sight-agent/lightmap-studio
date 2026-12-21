import { computeSceneImageBounds } from './geometry';
import { createEmptyScene } from './serialization';
import type {
  DrawingStroke,
  LightSource,
  MapImageItem,
  MultiSelection,
  Point,
  SceneData,
  Segment,
  SegmentKind,
} from './types';

type StoreListener = (scene: SceneData, meta: { dirty: boolean }) => void;

const MAX_HISTORY = 100;

let idCounter = 1;
export function nextId(prefix: string): string {
  idCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${idCounter.toString(36)}`;
}

function cloneScene(scene: SceneData): SceneData {
  return {
    ...scene,
    images: scene.images.map((img) => ({ ...img })),
    segments: scene.segments.map((s) => ({ ...s })),
    lights: scene.lights.map((l) => ({ ...l })),
    strokes: (scene.strokes ?? []).map((st) => ({
      ...st,
      points: st.points.map((p) => ({ x: p.x, y: p.y })),
    })),
  };
}

function syncDerivedDimensions(scene: SceneData): SceneData {
  if (scene.images.length === 0) {
    return { ...scene, imageName: null };
  }
  const bounds = computeSceneImageBounds(scene);
  return {
    ...scene,
    imageName:
      scene.images.length === 1
        ? scene.images[0].name
        : `${scene.images[0].name} (+${scene.images.length - 1})`,
    imageWidth: Math.round(bounds.width),
    imageHeight: Math.round(bounds.height),
  };
}

export class SceneStore {
  private scene: SceneData;
  private undoStack: SceneData[] = [];
  private redoStack: SceneData[] = [];
  private dirty = false;
  private listeners = new Set<StoreListener>();

  constructor(initialScene?: SceneData) {
    this.scene = initialScene ? cloneScene(initialScene) : createEmptyScene();
  }

  getScene(): SceneData {
    return this.scene;
  }

  isDirty(): boolean {
    return this.dirty;
  }

  canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  subscribe(listener: StoreListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener(this.scene, { dirty: this.dirty });
    }
  }

  private pushUndoSnapshot(): void {
    this.undoStack.push(cloneScene(this.scene));
    if (this.undoStack.length > MAX_HISTORY) {
      this.undoStack.shift();
    }
    this.redoStack = [];
  }

  beginTransaction(): void {
    this.pushUndoSnapshot();
  }

  markSaved(): void {
    this.dirty = false;
    this.emit();
  }

  loadScene(next: SceneData, options: { resetHistory?: boolean; markClean?: boolean } = {}): void {
    if (options.resetHistory) {
      this.undoStack = [];
      this.redoStack = [];
    } else {
      this.pushUndoSnapshot();
    }
    this.scene = syncDerivedDimensions(cloneScene(next));
    this.dirty = options.markClean ? false : true;
    this.emit();
  }

  setImageMetadata(imageName: string | null, imageWidth: number, imageHeight: number): void {
    this.scene = {
      ...this.scene,
      imageName,
      imageWidth,
      imageHeight,
    };
    this.emit();
  }

  // ==================== COLLAGE IMAGES ====================

  addImage(
    item: Omit<MapImageItem, 'id' | 'opacity' | 'locked'> & {
      id?: string;
      opacity?: number;
      locked?: boolean;
    },
    options: { recordHistory?: boolean } = { recordHistory: true }
  ): MapImageItem {
    if (options.recordHistory !== false) {
      this.pushUndoSnapshot();
    }
    const created: MapImageItem = {
      id: item.id ?? nextId('img'),
      name: item.name,
      x: item.x,
      y: item.y,
      width: Math.max(24, item.width),
      height: Math.max(24, item.height),
      naturalWidth: Math.max(1, item.naturalWidth),
      naturalHeight: Math.max(1, item.naturalHeight),
      opacity: Math.max(0.05, Math.min(1, item.opacity ?? 1)),
      locked: Boolean(item.locked ?? false),
    };
    this.scene = syncDerivedDimensions({
      ...this.scene,
      version: 2,
      images: [...this.scene.images, created],
    });
    this.dirty = true;
    this.emit();
    return created;
  }

  updateImage(
    id: string,
    patch: Partial<Omit<MapImageItem, 'id'>>,
    options: { recordHistory?: boolean } = { recordHistory: true }
  ): MapImageItem | null {
    const idx = this.scene.images.findIndex((i) => i.id === id);
    if (idx === -1) return null;

    if (options.recordHistory !== false) {
      this.pushUndoSnapshot();
    }

    const cur = this.scene.images[idx];
    const updated: MapImageItem = {
      ...cur,
      ...patch,
      width: patch.width !== undefined ? Math.max(24, patch.width) : cur.width,
      height: patch.height !== undefined ? Math.max(24, patch.height) : cur.height,
      opacity:
        patch.opacity !== undefined
          ? Math.max(0.05, Math.min(1, patch.opacity))
          : cur.opacity,
    };

    const nextImages = this.scene.images.slice();
    nextImages[idx] = updated;
    this.scene = syncDerivedDimensions({
      ...this.scene,
      images: nextImages,
    });
    this.dirty = true;
    this.emit();
    return updated;
  }

  reorderImage(id: string, direction: 'forward' | 'backward'): boolean {
    const idx = this.scene.images.findIndex((i) => i.id === id);
    if (idx === -1) return false;
    const targetIdx = direction === 'forward' ? idx + 1 : idx - 1;
    if (targetIdx < 0 || targetIdx >= this.scene.images.length) return false;

    this.pushUndoSnapshot();
    const nextImages = this.scene.images.slice();
    const [moved] = nextImages.splice(idx, 1);
    nextImages.splice(targetIdx, 0, moved);
    this.scene = { ...this.scene, images: nextImages };
    this.dirty = true;
    this.emit();
    return true;
  }

  removeImage(id: string): boolean {
    if (!this.scene.images.some((i) => i.id === id)) return false;
    this.pushUndoSnapshot();
    this.scene = syncDerivedDimensions({
      ...this.scene,
      images: this.scene.images.filter((i) => i.id !== id),
    });
    this.dirty = true;
    this.emit();
    return true;
  }

  // ==================== SEGMENTS (WALLS & DOORS) ====================

  addSegment(
    p1: Point,
    p2: Point,
    kind: SegmentKind,
    options: { open?: boolean; label?: string } = {}
  ): Segment {
    this.pushUndoSnapshot();
    const doorCount =
      kind === 'door' ? this.scene.segments.filter((s) => s.kind === 'door').length + 1 : 0;
    const segment: Segment = {
      id: nextId(kind),
      x1: p1.x,
      y1: p1.y,
      x2: p2.x,
      y2: p2.y,
      kind,
      open: kind === 'door' ? Boolean(options.open) : false,
      ...(options.label
        ? { label: options.label }
        : kind === 'door'
          ? { label: `Door ${doorCount}` }
          : {}),
    };
    this.scene = {
      ...this.scene,
      segments: [...this.scene.segments, segment],
    };
    this.dirty = true;
    this.emit();
    return segment;
  }

  updateSegment(
    id: string,
    patch: Partial<Omit<Segment, 'id'>>,
    options: { recordHistory?: boolean } = { recordHistory: true }
  ): Segment | null {
    const idx = this.scene.segments.findIndex((s) => s.id === id);
    if (idx === -1) return null;

    if (options.recordHistory !== false) {
      this.pushUndoSnapshot();
    }

    const current = this.scene.segments[idx];
    const nextKind = patch.kind ?? current.kind;
    const updated: Segment = {
      ...current,
      ...patch,
      kind: nextKind,
      open: nextKind === 'door' ? (patch.open ?? current.open) : false,
    };

    const nextSegments = this.scene.segments.slice();
    nextSegments[idx] = updated;
    this.scene = { ...this.scene, segments: nextSegments };
    this.dirty = true;
    this.emit();
    return updated;
  }

  toggleDoor(id: string): Segment | null {
    const seg = this.scene.segments.find((s) => s.id === id);
    if (!seg || seg.kind !== 'door') return null;
    return this.updateSegment(id, { open: !seg.open }, { recordHistory: true });
  }

  removeSegment(id: string): boolean {
    if (!this.scene.segments.some((s) => s.id === id)) return false;
    this.pushUndoSnapshot();
    this.scene = {
      ...this.scene,
      segments: this.scene.segments.filter((s) => s.id !== id),
    };
    this.dirty = true;
    this.emit();
    return true;
  }

  // ==================== LIGHTS ====================

  addLight(
    pos: Point,
    options: Partial<Omit<LightSource, 'id' | 'x' | 'y'>> = {}
  ): LightSource {
    this.pushUndoSnapshot();
    const index = this.scene.lights.length + 1;
    const light: LightSource = {
      id: nextId('light'),
      x: pos.x,
      y: pos.y,
      radius: Math.max(10, options.radius ?? 220),
      gradient: options.gradient ?? true,
      enabled: options.enabled ?? true,
      intensity: options.intensity ?? 1,
      label: options.label ?? `Light ${index}`,
    };
    this.scene = {
      ...this.scene,
      lights: [...this.scene.lights, light],
    };
    this.dirty = true;
    this.emit();
    return light;
  }

  updateLight(
    id: string,
    patch: Partial<Omit<LightSource, 'id'>>,
    options: { recordHistory?: boolean } = { recordHistory: true }
  ): LightSource | null {
    const idx = this.scene.lights.findIndex((l) => l.id === id);
    if (idx === -1) return null;

    if (options.recordHistory !== false) {
      this.pushUndoSnapshot();
    }

    const current = this.scene.lights[idx];
    const updated: LightSource = {
      ...current,
      ...patch,
      radius: patch.radius !== undefined ? Math.max(5, patch.radius) : current.radius,
      intensity:
        patch.intensity !== undefined
          ? Math.max(0.1, Math.min(1, patch.intensity))
          : current.intensity,
    };

    const nextLights = this.scene.lights.slice();
    nextLights[idx] = updated;
    this.scene = { ...this.scene, lights: nextLights };
    this.dirty = true;
    this.emit();
    return updated;
  }

  duplicateLight(id: string): LightSource | null {
    const source = this.scene.lights.find((l) => l.id === id);
    if (!source) return null;
    return this.addLight(
      { x: source.x + 28, y: source.y + 28 },
      {
        radius: source.radius,
        gradient: source.gradient,
        enabled: source.enabled,
        intensity: source.intensity,
        label: source.label ? `${source.label} Copy` : undefined,
      }
    );
  }

  removeLight(id: string): boolean {
    if (!this.scene.lights.some((l) => l.id === id)) return false;
    this.pushUndoSnapshot();
    this.scene = {
      ...this.scene,
      lights: this.scene.lights.filter((l) => l.id !== id),
    };
    this.dirty = true;
    this.emit();
    return true;
  }

  // ==================== COLORED MARKS / DRAWING STROKES ====================

  addStroke(
    points: readonly Point[],
    color: string,
    width: number,
    options: { id?: string; recordHistory?: boolean } = { recordHistory: true }
  ): DrawingStroke | null {
    if (points.length === 0) return null;
    if (options.recordHistory !== false) {
      this.pushUndoSnapshot();
    }
    const stroke: DrawingStroke = {
      id: options.id ?? nextId('stroke'),
      color,
      width: Math.max(1, Math.min(48, width)),
      points: points.map((p) => ({ x: p.x, y: p.y })),
    };
    this.scene = {
      ...this.scene,
      strokes: [...this.scene.strokes, stroke],
    };
    this.dirty = true;
    this.emit();
    return stroke;
  }

  updateStroke(
    id: string,
    patch: Partial<Pick<DrawingStroke, 'color' | 'width'>>,
    options: { recordHistory?: boolean } = { recordHistory: true }
  ): DrawingStroke | null {
    const idx = this.scene.strokes.findIndex((st) => st.id === id);
    if (idx === -1) return null;
    if (options.recordHistory !== false) {
      this.pushUndoSnapshot();
    }
    const cur = this.scene.strokes[idx];
    const updated: DrawingStroke = {
      ...cur,
      color: patch.color ?? cur.color,
      width:
        patch.width !== undefined ? Math.max(1, Math.min(48, patch.width)) : cur.width,
    };
    const nextStrokes = this.scene.strokes.slice();
    nextStrokes[idx] = updated;
    this.scene = { ...this.scene, strokes: nextStrokes };
    this.dirty = true;
    this.emit();
    return updated;
  }

  removeStroke(
    id: string,
    options: { recordHistory?: boolean } = { recordHistory: true }
  ): boolean {
    if (!this.scene.strokes.some((st) => st.id === id)) return false;
    if (options.recordHistory !== false) {
      this.pushUndoSnapshot();
    }
    this.scene = {
      ...this.scene,
      strokes: this.scene.strokes.filter((st) => st.id !== id),
    };
    this.dirty = true;
    this.emit();
    return true;
  }

  clearStrokes(): boolean {
    if (this.scene.strokes.length === 0) return false;
    this.pushUndoSnapshot();
    this.scene = { ...this.scene, strokes: [] };
    this.dirty = true;
    this.emit();
    return true;
  }

  // ==================== BULK / MULTI-SELECTION ACTIONS ====================

  moveSelection(
    selection: MultiSelection,
    dx: number,
    dy: number,
    options: { recordHistory?: boolean } = { recordHistory: true }
  ): boolean {
    const lightSet = new Set(selection.lightIds);
    const segSet = new Set(selection.segmentIds);
    const imgSet = new Set(selection.imageIds);
    const strokeSet = new Set(selection.strokeIds);

    if (
      lightSet.size === 0 &&
      segSet.size === 0 &&
      imgSet.size === 0 &&
      strokeSet.size === 0
    ) {
      return false;
    }
    if (dx === 0 && dy === 0) return false;

    if (options.recordHistory !== false) {
      this.pushUndoSnapshot();
    }

    const nextLights = this.scene.lights.map((l) =>
      lightSet.has(l.id) ? { ...l, x: l.x + dx, y: l.y + dy } : l
    );
    const nextSegments = this.scene.segments.map((s) =>
      segSet.has(s.id)
        ? { ...s, x1: s.x1 + dx, y1: s.y1 + dy, x2: s.x2 + dx, y2: s.y2 + dy }
        : s
    );
    const nextImages = this.scene.images.map((img) =>
      imgSet.has(img.id) && !img.locked ? { ...img, x: img.x + dx, y: img.y + dy } : img
    );
    const nextStrokes = this.scene.strokes.map((st) =>
      strokeSet.has(st.id)
        ? { ...st, points: st.points.map((p) => ({ x: p.x + dx, y: p.y + dy })) }
        : st
    );

    this.scene = syncDerivedDimensions({
      ...this.scene,
      lights: nextLights,
      segments: nextSegments,
      images: nextImages,
      strokes: nextStrokes,
    });
    this.dirty = true;
    this.emit();
    return true;
  }

  removeSelection(selection: MultiSelection): number {
    const lightSet = new Set(selection.lightIds);
    const segSet = new Set(selection.segmentIds);
    const imgSet = new Set(selection.imageIds);
    const strokeSet = new Set(selection.strokeIds);

    const before =
      this.scene.lights.length +
      this.scene.segments.length +
      this.scene.images.length +
      this.scene.strokes.length;
    const nextLights = this.scene.lights.filter((l) => !lightSet.has(l.id));
    const nextSegments = this.scene.segments.filter((s) => !segSet.has(s.id));
    const nextImages = this.scene.images.filter((img) => !imgSet.has(img.id));
    const nextStrokes = this.scene.strokes.filter((st) => !strokeSet.has(st.id));
    const after =
      nextLights.length + nextSegments.length + nextImages.length + nextStrokes.length;

    const removed = before - after;
    if (removed === 0) return 0;

    this.pushUndoSnapshot();
    this.scene = syncDerivedDimensions({
      ...this.scene,
      lights: nextLights,
      segments: nextSegments,
      images: nextImages,
      strokes: nextStrokes,
    });
    this.dirty = true;
    this.emit();
    return removed;
  }

  setLightsPatchBulk(
    lightIds: readonly string[],
    patch: Partial<Pick<LightSource, 'enabled' | 'gradient'>>
  ): void {
    const idSet = new Set(lightIds);
    if (idSet.size === 0) return;
    this.pushUndoSnapshot();
    this.scene = {
      ...this.scene,
      lights: this.scene.lights.map((l) => (idSet.has(l.id) ? { ...l, ...patch } : l)),
    };
    this.dirty = true;
    this.emit();
  }

  setDoorsStateBulk(segmentIds: readonly string[], open: boolean): void {
    const idSet = new Set(segmentIds);
    if (idSet.size === 0) return;
    this.pushUndoSnapshot();
    this.scene = {
      ...this.scene,
      segments: this.scene.segments.map((s) =>
        idSet.has(s.id) && s.kind === 'door' ? { ...s, open } : s
      ),
    };
    this.dirty = true;
    this.emit();
  }

  clearAll(options: { includeImages?: boolean } = {}): void {
    this.pushUndoSnapshot();
    this.scene = syncDerivedDimensions({
      ...this.scene,
      segments: [],
      lights: [],
      strokes: [],
      images: options.includeImages ? [] : this.scene.images,
    });
    this.dirty = true;
    this.emit();
  }

  undo(): boolean {
    const prev = this.undoStack.pop();
    if (!prev) return false;
    this.redoStack.push(cloneScene(this.scene));
    this.scene = prev;
    this.dirty = true;
    this.emit();
    return true;
  }

  redo(): boolean {
    const next = this.redoStack.pop();
    if (!next) return false;
    this.undoStack.push(cloneScene(this.scene));
    this.scene = next;
    this.dirty = true;
    this.emit();
    return true;
  }
}
