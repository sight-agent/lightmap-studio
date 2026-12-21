import { describe, expect, it, vi } from 'vitest';
import { SceneStore } from '../src/core/sceneStore';

describe('SceneStore', () => {
  it('supports adding segments, toggling doors, managing lights, and undo/redo', () => {
    const store = new SceneStore();
    const listener = vi.fn();
    store.subscribe(listener);

    const w1 = store.addSegment({ x: 0, y: 0 }, { x: 100, y: 0 }, 'wall');
    const w2 = store.addSegment({ x: 100, y: 0 }, { x: 100, y: 100 }, 'wall');
    expect(store.getScene().segments).toHaveLength(2);
    expect(w1.kind).toBe('wall');
    expect(w2.x1).toBe(100);
    expect(store.isDirty()).toBe(true);

    const door = store.addSegment({ x: 100, y: 100 }, { x: 100, y: 180 }, 'door');
    expect(door.kind).toBe('door');
    expect(door.open).toBe(false);

    store.toggleDoor(door.id);
    expect(store.getScene().segments.find((s) => s.id === door.id)?.open).toBe(true);

    store.toggleDoor(door.id);
    expect(store.getScene().segments.find((s) => s.id === door.id)?.open).toBe(false);

    const light = store.addLight({ x: 50, y: 50 }, { radius: 240, gradient: true });
    store.updateLight(light.id, { radius: 320, gradient: false, x: 75 });
    const updated = store.getScene().lights.find((l) => l.id === light.id)!;
    expect(updated.radius).toBe(320);
    expect(updated.gradient).toBe(false);
    expect(updated.x).toBe(75);

    expect(store.undo()).toBe(true);
    expect(store.getScene().lights.find((l) => l.id === light.id)?.radius).toBe(240);
    expect(store.getScene().lights.find((l) => l.id === light.id)?.gradient).toBe(true);

    expect(store.redo()).toBe(true);
    expect(store.getScene().lights.find((l) => l.id === light.id)?.radius).toBe(320);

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
    expect(store.undo()).toBe(true);
    expect(store.getScene().lights[0].x).toBe(10);
    expect(store.getScene().lights[0].y).toBe(10);
  });

  it('manages multi-image collage layers: add, resize, move, z-reorder, lock, opacity, delete', () => {
    const store = new SceneStore();

    const img1 = store.addImage({
      name: 'room1.png',
      x: 0,
      y: 0,
      width: 400,
      height: 300,
      naturalWidth: 400,
      naturalHeight: 300,
    });
    const img2 = store.addImage({
      name: 'water.gif',
      x: 350,
      y: 50,
      width: 200,
      height: 200,
      naturalWidth: 200,
      naturalHeight: 200,
    });

    expect(store.getScene().images).toHaveLength(2);
    expect(store.getScene().imageName).toBe('room1.png (+1)');

    // Resize & opacity clamp
    store.updateImage(img2.id, { width: 5, height: 320, opacity: 0.5 });
    const resized = store.getScene().images.find((i) => i.id === img2.id)!;
    expect(resized.width).toBe(24); // clamped to min 24px
    expect(resized.height).toBe(320);
    expect(resized.opacity).toBe(0.5);

    // Z-order: bring img1 forward above img2
    expect(store.reorderImage(img1.id, 'forward')).toBe(true);
    expect(store.getScene().images.map((i) => i.id)).toEqual([img2.id, img1.id]);
    // Cannot move top image further forward
    expect(store.reorderImage(img1.id, 'forward')).toBe(false);

    // Send backward restores order
    expect(store.reorderImage(img1.id, 'backward')).toBe(true);
    expect(store.getScene().images.map((i) => i.id)).toEqual([img1.id, img2.id]);

    // Remove second image
    expect(store.removeImage(img2.id)).toBe(true);
    expect(store.getScene().images).toHaveLength(1);
    expect(store.getScene().imageName).toBe('room1.png');
  });

  it('moves mixed multi-selection in bulk while respecting locked images and supports single-step undo', () => {
    const store = new SceneStore();
    const imgUnlocked = store.addImage({
      name: 'tile.png',
      x: 100,
      y: 100,
      width: 100,
      height: 100,
      naturalWidth: 100,
      naturalHeight: 100,
    });
    const imgLocked = store.addImage({
      name: 'bg.png',
      x: 0,
      y: 0,
      width: 800,
      height: 600,
      naturalWidth: 800,
      naturalHeight: 600,
      locked: true,
    });
    const wall = store.addSegment({ x: 10, y: 20 }, { x: 110, y: 20 }, 'wall');
    const door = store.addSegment({ x: 110, y: 20 }, { x: 110, y: 80 }, 'door');
    const light = store.addLight({ x: 60, y: 50 });

    const sel = {
      lightIds: [light.id],
      segmentIds: [wall.id, door.id],
      imageIds: [imgUnlocked.id, imgLocked.id],
      strokeIds: [],
    };

    store.moveSelection(sel, 50, -15);
    const s = store.getScene();

    expect(s.lights[0].x).toBe(110);
    expect(s.lights[0].y).toBe(35);
    expect(s.segments[0]).toMatchObject({ x1: 60, y1: 5, x2: 160, y2: 5 });
    expect(s.segments[1]).toMatchObject({ x1: 160, y1: 5, x2: 160, y2: 65 });
    // Unlocked image moved
    expect(s.images.find((i) => i.id === imgUnlocked.id)).toMatchObject({ x: 150, y: 85 });
    // Locked image stayed anchored!
    expect(s.images.find((i) => i.id === imgLocked.id)).toMatchObject({ x: 0, y: 0 });

    // Single undo reverts all moved objects together
    expect(store.undo()).toBe(true);
    const reverted = store.getScene();
    expect(reverted.lights[0].x).toBe(60);
    expect(reverted.segments[0].x1).toBe(10);
    expect(reverted.images.find((i) => i.id === imgUnlocked.id)?.x).toBe(100);
  });

  it('supports bulk light/door property toggles and bulk deletion with single-step undo', () => {
    const store = new SceneStore();
    const l1 = store.addLight({ x: 10, y: 10 }, { enabled: true, gradient: true });
    const l2 = store.addLight({ x: 40, y: 40 }, { enabled: true, gradient: true });
    const d1 = store.addSegment({ x: 0, y: 0 }, { x: 50, y: 0 }, 'door', { open: false });
    const d2 = store.addSegment({ x: 50, y: 0 }, { x: 100, y: 0 }, 'door', { open: false });

    store.setLightsPatchBulk([l1.id, l2.id], { enabled: false, gradient: false });
    expect(store.getScene().lights.every((l) => !l.enabled && !l.gradient)).toBe(true);

    store.setDoorsStateBulk([d1.id, d2.id], true);
    expect(store.getScene().segments.every((s) => s.open)).toBe(true);

    const removedCount = store.removeSelection({
      lightIds: [l1.id, l2.id],
      segmentIds: [d1.id],
      imageIds: [],
      strokeIds: [],
    });
    expect(removedCount).toBe(3);
    expect(store.getScene().lights).toHaveLength(0);
    expect(store.getScene().segments).toHaveLength(1);

    // Single undo restores all 3 deleted items
    expect(store.undo()).toBe(true);
    expect(store.getScene().lights).toHaveLength(2);
    expect(store.getScene().segments).toHaveLength(2);
  });

  it('supports adding, recoloring, bulk-moving, erasing, and clearing colored strokes with undo/redo', () => {
    const store = new SceneStore();

    const s1 = store.addStroke(
      [
        { x: 10, y: 20 },
        { x: 60, y: 70 },
      ],
      '#ef4444',
      6
    );
    const s2 = store.addStroke([{ x: 200, y: 200 }], '#38bdf8', 12);

    expect(s1).not.toBeNull();
    expect(s2).not.toBeNull();
    expect(store.getScene().strokes).toHaveLength(2);

    // Update color & width (clamped to max 48)
    store.updateStroke(s1!.id, { color: '#22c55e', width: 99 });
    expect(store.getScene().strokes[0]).toMatchObject({ color: '#22c55e', width: 48 });

    // Bulk move shifts every point of the selected stroke
    store.moveSelection(
      { lightIds: [], segmentIds: [], imageIds: [], strokeIds: [s1!.id] },
      15,
      -5
    );
    expect(store.getScene().strokes[0].points).toEqual([
      { x: 25, y: 15 },
      { x: 75, y: 65 },
    ]);

    // Undo reverts move
    expect(store.undo()).toBe(true);
    expect(store.getScene().strokes[0].points[0]).toEqual({ x: 10, y: 20 });

    // Erase one stroke
    expect(store.removeStroke(s1!.id)).toBe(true);
    expect(store.getScene().strokes).toHaveLength(1);

    // Clear remaining strokes and undo
    expect(store.clearStrokes()).toBe(true);
    expect(store.getScene().strokes).toHaveLength(0);
    expect(store.undo()).toBe(true);
    expect(store.getScene().strokes).toHaveLength(1);
  });
});
