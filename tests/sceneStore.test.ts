import { describe, expect, it, vi } from 'vitest';
import { SceneStore } from '../src/core/sceneStore';

describe('SceneStore', () => {
  it('supports adding segments, toggling doors, managing lights, and undo/redo', () => {
    const store = new SceneStore();
    const listener = vi.fn();
    store.subscribe(listener);

    // Chained walls
    const w1 = store.addSegment({ x: 0, y: 0 }, { x: 100, y: 0 }, 'wall');
    const w2 = store.addSegment({ x: 100, y: 0 }, { x: 100, y: 100 }, 'wall');
    expect(store.getScene().segments).toHaveLength(2);
    expect(w1.kind).toBe('wall');
    expect(w2.x1).toBe(100);
    expect(store.isDirty()).toBe(true);

    // Door defaults closed, toggle opens and closes it
    const door = store.addSegment({ x: 100, y: 100 }, { x: 100, y: 180 }, 'door');
    expect(door.kind).toBe('door');
    expect(door.open).toBe(false);

    store.toggleDoor(door.id);
    expect(store.getScene().segments.find((s) => s.id === door.id)?.open).toBe(true);

    store.toggleDoor(door.id);
    expect(store.getScene().segments.find((s) => s.id === door.id)?.open).toBe(false);

    // Light independent properties
    const light = store.addLight({ x: 50, y: 50 }, { radius: 240, gradient: true });
    store.updateLight(light.id, { radius: 320, gradient: false, x: 75 });
    const updated = store.getScene().lights.find((l) => l.id === light.id)!;
    expect(updated.radius).toBe(320);
    expect(updated.gradient).toBe(false);
    expect(updated.x).toBe(75);

    // Undo / redo restores prior light properties
    expect(store.undo()).toBe(true);
    expect(store.getScene().lights.find((l) => l.id === light.id)?.radius).toBe(240);
    expect(store.getScene().lights.find((l) => l.id === light.id)?.gradient).toBe(true);

    expect(store.redo()).toBe(true);
    expect(store.getScene().lights.find((l) => l.id === light.id)?.radius).toBe(320);

    // Mark saved resets dirty flag
    store.markSaved();
    expect(store.isDirty()).toBe(false);
    expect(listener).toHaveBeenCalled();
  });

  it('collapses continuous drag updates into a single undo transaction', () => {
    const store = new SceneStore();
    const light = store.addLight({ x: 10, y: 10 }, { radius: 150 });

    store.beginTransaction();
    store.updateLight(light.id, { x: 20, y: 20 }, { recordHistory: false });
    store.updateLight(light.id, { x: 35, y: 40 }, { recordHistory: false });
    store.updateLight(light.id, { x: 80, y: 90 }, { recordHistory: false });

    expect(store.getScene().lights[0].x).toBe(80);
    // Single undo jumps straight back to (10, 10)
    expect(store.undo()).toBe(true);
    expect(store.getScene().lights[0].x).toBe(10);
    expect(store.getScene().lights[0].y).toBe(10);
  });
});
