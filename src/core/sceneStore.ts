import { createEmptyScene } from './serialization';
import type { LightSource, Point, SceneData, Segment, SegmentKind } from './types';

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
    segments: scene.segments.map((s) => ({ ...s })),
    lights: scene.lights.map((l) => ({ ...l })),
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

  /**
   * Call before starting a continuous drag gesture so the entire drag becomes a single Undo step.
   */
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
    this.scene = cloneScene(next);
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
          ? { label: `Porta ${doorCount}` }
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
      label: options.label ?? `Luce ${index}`,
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
        label: source.label ? `${source.label} (copia)` : undefined,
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

  clearAll(): void {
    this.pushUndoSnapshot();
    this.scene = {
      ...this.scene,
      segments: [],
      lights: [],
    };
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
