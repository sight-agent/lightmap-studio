import { describe, expect, it } from 'vitest';
import {
  computeMarqueeSelection,
  emptySelection,
  getSingleSelectedItem,
  hitTestScene,
  isItemSelected,
  pruneSelection,
  selectionCount,
  singleSelection,
  toggleItemInSelection,
} from '../src/core/selection';
import { createEmptyScene } from '../src/core/serialization';
import type { SceneData } from '../src/core/types';

function makeFixtureScene(): SceneData {
  const scene = createEmptyScene();
  scene.images = [
    {
      id: 'bg-map',
      name: 'base.png',
      x: 0,
      y: 0,
      width: 1000,
      height: 800,
      naturalWidth: 1000,
      naturalHeight: 800,
      opacity: 1,
      locked: false,
    },
    {
      id: 'tile-small',
      name: 'overlay.gif',
      x: 120,
      y: 120,
      width: 100,
      height: 100,
      naturalWidth: 100,
      naturalHeight: 100,
      opacity: 1,
      locked: false,
    },
    {
      id: 'tile-locked',
      name: 'locked.png',
      x: 130,
      y: 130,
      width: 80,
      height: 80,
      naturalWidth: 80,
      naturalHeight: 80,
      opacity: 1,
      locked: true,
    },
  ];
  scene.segments = [
    { id: 'w1', x1: 150, y1: 50, x2: 150, y2: 250, kind: 'wall', open: false },
    { id: 'd1', x1: 300, y1: 100, x2: 300, y2: 180, kind: 'door', open: false, label: 'Door 1' },
    { id: 'w-far', x1: 800, y1: 700, x2: 900, y2: 700, kind: 'wall', open: false },
  ];
  scene.lights = [
    { id: 'l1', x: 200, y: 160, radius: 120, gradient: true, enabled: true, intensity: 1 },
    { id: 'l2', x: 750, y: 600, radius: 100, gradient: false, enabled: true, intensity: 1 },
  ];
  return scene;
}

describe('selection & marquee', () => {
  it('marquee selects lights, intersecting walls/doors, and fully enclosed unlocked images without grabbing large background map', () => {
    const scene = makeFixtureScene();

    // Drag a box over (100, 100) -> (320, 240) sitting on top of the 1000x800 bg-map
    const sel = computeMarqueeSelection(scene, { x: 100, y: 100, width: 220, height: 140 });

    // Light l1 is inside; l2 is outside
    expect(sel.lightIds).toEqual(['l1']);
    // w1 crosses through the marquee box and d1 is inside; w-far is outside
    expect(sel.segmentIds).toEqual(['w1', 'd1']);
    // tile-small is fully enclosed & unlocked -> selected!
    // bg-map is NOT enclosed -> NOT accidentally grabbed!
    // tile-locked is locked -> NOT selected!
    expect(sel.imageIds).toEqual(['tile-small']);
    expect(selectionCount(sel)).toBe(4);
  });

  it('supports additive Shift marquee and toggling items in/out of selection', () => {
    const scene = makeFixtureScene();
    const first = singleSelection({ type: 'light', id: 'l2' });

    const merged = computeMarqueeSelection(
      scene,
      { x: 180, y: 140, width: 50, height: 50 },
      first
    );
    expect(merged.lightIds).toEqual(['l2', 'l1']);

    const toggledOff = toggleItemInSelection(merged, { type: 'light', id: 'l2' });
    expect(toggledOff.lightIds).toEqual(['l1']);
    expect(isItemSelected(toggledOff, { type: 'light', id: 'l1' })).toBe(true);
    expect(getSingleSelectedItem(toggledOff)).toEqual({ type: 'light', id: 'l1' });
  });

  it('prunes deleted IDs cleanly from multi-selection', () => {
    const scene = makeFixtureScene();
    const stale = {
      lightIds: ['l1', 'missing-light'],
      segmentIds: ['d1', 'missing-seg'],
      imageIds: ['bg-map', 'missing-img'],
    };
    expect(pruneSelection(stale, scene)).toEqual({
      lightIds: ['l1'],
      segmentIds: ['d1'],
      imageIds: ['bg-map'],
    });
  });

  it('follows deterministic hit-test priority: image corner handle > light radius > light > endpoint > segment > unlocked image', () => {
    const scene = makeFixtureScene();

    // 1. Selected image corner handle takes top priority
    const imgSel = singleSelection({ type: 'image', id: 'tile-small' });
    const cornerHit = hitTestScene(scene, { x: 220, y: 220 }, 1, imgSel);
    expect(cornerHit.imageResizeHandle).toEqual({ imageId: 'tile-small', corner: 'se' });

    // 2. Single selected light radius handle at (x + radius, y) = (320, 160)
    const lightSel = singleSelection({ type: 'light', id: 'l1' });
    const radHit = hitTestScene(scene, { x: 320, y: 160 }, 1, lightSel);
    expect(radHit.radiusHandleLightId).toBe('l1');

    // 3. Light center hit
    const lHit = hitTestScene(scene, { x: 204, y: 162 }, 1, emptySelection());
    expect(lHit.lightId).toBe('l1');

    // 4. Segment endpoint hit
    const epHit = hitTestScene(scene, { x: 150, y: 52 }, 1, emptySelection());
    expect(epHit.endpoint).toEqual({ segmentId: 'w1', end: 'start' });

    // 5. Door body hit
    const doorHit = hitTestScene(scene, { x: 302, y: 140 }, 1, emptySelection());
    expect(doorHit.segment?.id).toBe('d1');

    // 6. Unlocked topmost image hit (ignores locked tile-locked sitting above tile-small!)
    const imgHit = hitTestScene(scene, { x: 175, y: 175 }, 1, emptySelection());
    expect(imgHit.image?.id).toBe('tile-small');

    // 7. Clicking background map area hits bg-map
    const bgHit = hitTestScene(scene, { x: 500, y: 500 }, 1, emptySelection());
    expect(bgHit.image?.id).toBe('bg-map');
  });
});
