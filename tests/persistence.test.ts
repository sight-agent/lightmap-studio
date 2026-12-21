import { describe, expect, it, vi } from 'vitest';
import { createDemoScene, DEMO_IMAGE_ID, generateDemoAnimatedGifBlob } from '../src/core/demo';
import {
  MemoryWorkspaceStorage,
  WorkspaceAutosaver,
} from '../src/io/persistence';

describe('workspace cache persistence', () => {
  it('saves and restores a multi-image collage scene with binary GIF/PNG Blobs', async () => {
    const storage = new MemoryWorkspaceStorage();
    const scene = createDemoScene();
    scene.images.push({
      id: 'overlay-2',
      name: 'room2.png',
      x: 980,
      y: 40,
      width: 320,
      height: 240,
      naturalWidth: 320,
      naturalHeight: 240,
      opacity: 0.9,
      locked: false,
    });
    scene.lights[0].radius = 450;
    scene.segments.find((s) => s.id === 'd-vault')!.open = true;
    scene.strokes.push({
      id: 'mark-1',
      color: '#22c55e',
      width: 6,
      points: [
        { x: 250, y: 310 },
        { x: 290, y: 350 },
      ],
    });

    const gifBlob = generateDemoAnimatedGifBlob();
    const pngBlob = new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' });

    await storage.save({
      scene,
      imageBlobs: [
        { id: DEMO_IMAGE_ID, blob: gifBlob },
        { id: 'overlay-2', blob: pngBlob },
      ],
      updatedAt: 123456,
    });

    const restored = await storage.load();
    expect(restored).not.toBeNull();
    expect(restored!.scene.images).toHaveLength(2);
    expect(restored!.scene.lights[0].radius).toBe(450);
    expect(restored!.scene.segments.find((s) => s.id === 'd-vault')?.open).toBe(true);
    expect(restored!.scene.strokes).toHaveLength(1);
    expect(restored!.scene.strokes[0].color).toBe('#22c55e');
    expect(restored!.imageBlobs).toHaveLength(2);
    expect(restored!.imageBlobs[0].blob.size).toBe(gifBlob.size);
    expect(restored!.imageBlobs[1].blob.size).toBe(4);
    expect(restored!.updatedAt).toBe(123456);

    await storage.clear();
    expect(await storage.load()).toBeNull();
  });

  it('recovers gracefully (returns null) if cached record is corrupted', async () => {
    const storage = new MemoryWorkspaceStorage();
    storage._setCorruptRawForTest({ sceneJson: '{broken json', imageBlobs: [] });
    expect(await storage.load()).toBeNull();
  });

  it('coalesces rapid edits via debounced autosave and supports immediate flush', async () => {
    vi.useFakeTimers();
    try {
      const storage = new MemoryWorkspaceStorage();
      const saveSpy = vi.spyOn(storage, 'save');
      const autosaver = new WorkspaceAutosaver(storage, 200);

      const scene1 = createDemoScene();
      scene1.lights[0].x = 100;
      const scene2 = createDemoScene();
      scene2.lights[0].x = 250;
      const scene3 = createDemoScene();
      scene3.lights[0].x = 420;

      // Rapid drag emits 3 updates within 50ms -> should coalesce into 1 write
      autosaver.schedule(() => ({ scene: scene1, imageBlobs: [], updatedAt: 1 }));
      vi.advanceTimersByTime(50);
      autosaver.schedule(() => ({ scene: scene2, imageBlobs: [], updatedAt: 2 }));
      vi.advanceTimersByTime(50);
      autosaver.schedule(() => ({ scene: scene3, imageBlobs: [], updatedAt: 3 }));

      expect(saveSpy).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(200);
      expect(saveSpy).toHaveBeenCalledTimes(1);

      const loaded = await storage.load();
      expect(loaded?.scene.lights[0].x).toBe(420);

      // Immediate flush saves without waiting for debounce timer
      const scene4 = createDemoScene();
      scene4.lights[0].x = 600;
      autosaver.schedule(() => ({ scene: scene4, imageBlobs: [], updatedAt: 4 }));
      const flushed = await autosaver.flush();
      expect(flushed).toBe(true);
      expect(saveSpy).toHaveBeenCalledTimes(2);
      expect((await storage.load())?.scene.lights[0].x).toBe(600);
    } finally {
      vi.useRealTimers();
    }
  });
});
