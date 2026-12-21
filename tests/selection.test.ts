import { describe, expect, it } from 'vitest';
import {
  computeMarqueeSelection,
  emptySelection,
  getSingleSelectedItem,
  hitTestScene,
  hitTestStroke,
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
  scene.strokes = [
    {
      id: 'st1',
      color: '#ef4444',
      width: 6,
      points: [
        { x: 240, y: 200 },
        { x: 280, y: 210 },
      ],
    },
    {
      id: 'st-far',
      color: '#38bdf8',
      width: 4,
      points: [
        { x: 700, y: 700 },
        { x: 760, y: 720 },
      ],
    },
  ];
  return scene;
}

describe('selection, marquee & stroke hit-testing', () => {
  it('marquee selects lights, intersecting walls/doors, strokes, and enclosed unlocked images without grabbing bg-map', () => {
    const scene = makeFixtureScene();

    const sel = computeMarqueeSelection(scene, { x: 100, y: 100, width: 220, height: 140 });

    expect(sel.lightIds).toEqual(['l1']);
    expect(sel.segmentIds).toEqual(['w1', 'd1']);
    expect(sel.strokeIds).toEqual(['st1']);
    expect(sel.imageIds).toEqual(['tile-small']);
    expect(selectionCount(sel)).toBe(5);
  });

  it('supports additive Shift marquee and toggling items (including strokes) in/out of selection', () => {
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

    const withStroke = toggleItemInSelection(toggledOff, { type: 'stroke', id: 'st1' });
    expect(isItemSelected(withStroke, { type: 'stroke', id: 'st1' })).toBe(true);
    const withoutStroke = toggleItemInSelection(withStroke, { type: 'stroke', id: 'st1' });
    expect(isItemSelected(withoutStroke, { type: 'stroke', id: 'st1' })).toBe(false);
  });

  it('prunes deleted IDs cleanly from multi-selection including strokes', () => {
    const scene = makeFixtureScene();
    const stale = {
      lightIds: ['l1', 'missing-light'],
      segmentIds: ['d1', 'missing-seg'],
      imageIds: ['bg-map', 'missing-img'],
      strokeIds: ['st1', 'missing-stroke'],
    };
    expect(pruneSelection(stale, scene)).toEqual({
      lightIds: ['l1'],
      segmentIds: ['d1'],
      imageIds: ['bg-map'],
      strokeIds: ['st1'],
    });
  });

  it('follows deterministic hit-test priority: image corner > light radius > light > endpoint > segment > stroke > image', () => {
    const scene = makeFixtureScene();

    const imgSel = singleSelection({ type: 'image', id: 'tile-small' });
    expect(hitTestScene(scene, { x: 220, y: 220 }, 1, imgSel).imageResizeHandle).toEqual({
      imageId: 'tile-small',
      corner: 'se',
    });

    const lightSel = singleSelection({ type: 'light', id: 'l1' });
    expect(hitTestScene(scene, { x: 320, y: 160 }, 1, lightSel).radiusHandleLightId).toBe('l1');

    expect(hitTestScene(scene, { x: 204, y: 162 }, 1, emptySelection()).lightId).toBe('l1');
    expect(hitTestScene(scene, { x: 150, y: 52 }, 1, emptySelection()).endpoint).toEqual({
      segmentId: 'w1',
      end: 'start',
    });
    expect(hitTestScene(scene, { x: 302, y: 140 }, 1, emptySelection()).segment?.id).toBe('d1');

    // Drawing stroke takes priority over unlocked background image underneath!
    const strokeHit = hitTestScene(scene, { x: 260, y: 205 }, 1, emptySelection());
    expect(strokeHit.stroke?.id).toBe('st1');

    // Unlocked topmost image hit (ignoring locked tile-locked above tile-small)
    expect(hitTestScene(scene, { x: 175, y: 175 }, 1, emptySelection()).image?.id).toBe('tile-small');
    expect(hitTestScene(scene, { x: 500, y: 500 }, 1, emptySelection()).image?.id).toBe('bg-map');
  });

  it('eraser hitTestStroke finds topmost overlapping stroke and respects zoom tolerance', () => {
    const strokes = [
      { id: 'bottom', color: '#ef4444', width: 6, points: [{ x: 100, y: 100 }, { x: 200, y: 100 }] },
      { id: 'top', color: '#22c55e', width: 6, points: [{ x: 100, y: 100 }, { x: 200, y: 100 }] },
    ];
    expect(hitTestStroke(strokes, { x: 150, y: 103 }, 1)?.id).toBe('top');
    expect(hitTestStroke(strokes, { x: 150, y: 140 }, 1)).toBeNull();
    // Zoomed out to 0.25 -> wider world tolerance hits stroke 25px away
    expect(hitTestStroke(strokes, { x: 150, y: 125 }, 0.25)?.id).toBe('top');
  });
});
