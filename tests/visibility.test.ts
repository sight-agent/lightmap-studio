import { describe, expect, it } from 'vitest';
import {
  computeVisibilityPolygon,
  getBlockingSegments,
  isPointIlluminated,
  isPointIlluminatedByLight,
} from '../src/core/visibility';
import type { LightSource, Segment } from '../src/core/types';

const makeLight = (overrides: Partial<LightSource> = {}): LightSource => ({
  id: 'l1',
  x: 100,
  y: 100,
  radius: 200,
  gradient: true,
  enabled: true,
  intensity: 1,
  ...overrides,
});

describe('visibility engine', () => {
  it('illuminates all directions within radius when there are no blocking walls', () => {
    const light = makeLight({ x: 100, y: 100, radius: 150 });
    expect(isPointIlluminatedByLight({ x: 200, y: 100 }, light, [])).toBe(true);
    expect(isPointIlluminatedByLight({ x: 100, y: 240 }, light, [])).toBe(true);
    expect(isPointIlluminatedByLight({ x: 260, y: 100 }, light, [])).toBe(false);
  });

  it('blocks light completely behind a wall segment', () => {
    const wall: Segment = {
      id: 'w1',
      x1: 150,
      y1: 0,
      x2: 150,
      y2: 300,
      kind: 'wall',
      open: false,
    };
    const light = makeLight({ x: 100, y: 100, radius: 200 });

    expect(isPointIlluminatedByLight({ x: 140, y: 100 }, light, [wall])).toBe(true);
    expect(isPointIlluminatedByLight({ x: 180, y: 100 }, light, [wall])).toBe(false);
    expect(isPointIlluminatedByLight({ x: 160, y: 120 }, light, [wall])).toBe(false);
  });

  it('blocks light with a closed door and lets light pass when the door is opened', () => {
    const segments: Segment[] = [
      { id: 'w1', x1: 150, y1: 0, x2: 150, y2: 80, kind: 'wall', open: false },
      { id: 'd1', x1: 150, y1: 80, x2: 150, y2: 120, kind: 'door', open: false },
      { id: 'w2', x1: 150, y1: 120, x2: 150, y2: 300, kind: 'wall', open: false },
    ];
    const light = makeLight({ x: 100, y: 100, radius: 200 });

    expect(getBlockingSegments(segments)).toHaveLength(3);
    expect(isPointIlluminatedByLight({ x: 200, y: 100 }, light, segments)).toBe(false);

    const openedSegments = segments.map((s) => (s.id === 'd1' ? { ...s, open: true } : s));
    expect(getBlockingSegments(openedSegments)).toHaveLength(2);
    expect(isPointIlluminatedByLight({ x: 200, y: 100 }, light, openedSegments)).toBe(true);
    expect(isPointIlluminatedByLight({ x: 165, y: 20 }, light, openedSegments)).toBe(false);
  });

  it('handles sequential airlock doors (opening door 1 still leaves room 3 dark until door 2 opens)', () => {
    const base: Segment[] = [
      // Corridor top/bottom
      { id: 'top', x1: 0, y1: 50, x2: 400, y2: 50, kind: 'wall', open: false },
      { id: 'bot', x1: 0, y1: 150, x2: 400, y2: 150, kind: 'wall', open: false },
      // Door 1 at x=120
      { id: 'd1', x1: 120, y1: 50, x2: 120, y2: 150, kind: 'door', open: false },
      // Door 2 at x=240
      { id: 'd2', x1: 240, y1: 50, x2: 240, y2: 150, kind: 'door', open: false },
    ];
    const light = makeLight({ x: 60, y: 100, radius: 320 });

    // Both closed: room 2 (180,100) and room 3 (300,100) are dark
    expect(isPointIlluminatedByLight({ x: 180, y: 100 }, light, base)).toBe(false);
    expect(isPointIlluminatedByLight({ x: 300, y: 100 }, light, base)).toBe(false);

    // Open door 1 only: room 2 lit, room 3 still dark
    const open1 = base.map((s) => (s.id === 'd1' ? { ...s, open: true } : s));
    expect(isPointIlluminatedByLight({ x: 180, y: 100 }, light, open1)).toBe(true);
    expect(isPointIlluminatedByLight({ x: 300, y: 100 }, light, open1)).toBe(false);

    // Open both doors: room 3 lit
    const openBoth = open1.map((s) => (s.id === 'd2' ? { ...s, open: true } : s));
    expect(isPointIlluminatedByLight({ x: 300, y: 100 }, light, openBoth)).toBe(true);
  });

  it('handles L-shaped concave room with corner occlusion and moving light', () => {
    // L-shaped room: light in top-left leg cannot see around the inner corner into the lower-right alcove
    const lRoom: Segment[] = [
      { id: 'w1', x1: 0, y1: 0, x2: 100, y2: 0, kind: 'wall', open: false },
      { id: 'w2', x1: 100, y1: 0, x2: 100, y2: 100, kind: 'wall', open: false },
      { id: 'w3', x1: 100, y1: 100, x2: 200, y2: 100, kind: 'wall', open: false },
      { id: 'w4', x1: 200, y1: 100, x2: 200, y2: 200, kind: 'wall', open: false },
      { id: 'w5', x1: 200, y1: 200, x2: 0, y2: 200, kind: 'wall', open: false },
      { id: 'w6', x1: 0, y1: 200, x2: 0, y2: 0, kind: 'wall', open: false },
    ];

    const lightTop = makeLight({ x: 50, y: 40, radius: 300 });
    // Around the corner (180, 120) is occluded by inner corner (100, 100)
    expect(isPointIlluminatedByLight({ x: 180, y: 120 }, lightTop, lRoom)).toBe(false);
    // Straight down (50, 160) is visible
    expect(isPointIlluminatedByLight({ x: 50, y: 160 }, lightTop, lRoom)).toBe(true);

    // Move light down to the elbow (50, 150) -> now (180, 120) becomes visible!
    const lightElbow = makeLight({ x: 50, y: 150, radius: 300 });
    expect(isPointIlluminatedByLight({ x: 180, y: 120 }, lightElbow, lRoom)).toBe(true);
  });

  it('handles crossing segments (X-junctions) without light leaking across the intersection', () => {
    const crossingWalls: Segment[] = [
      { id: 'a', x1: 150, y1: 50, x2: 250, y2: 150, kind: 'wall', open: false },
      { id: 'b', x1: 250, y1: 50, x2: 150, y2: 150, kind: 'wall', open: false },
    ];
    const light = makeLight({ x: 100, y: 100, radius: 250 });

    expect(isPointIlluminatedByLight({ x: 220, y: 100 }, light, crossingWalls)).toBe(false);
    expect(isPointIlluminatedByLight({ x: 150, y: 100 }, light, crossingWalls)).toBe(true);
  });

  it('handles closed room (chained segments) with zero leakage outside and negative coordinates', () => {
    const room: Segment[] = [
      { id: 't', x1: -150, y1: -150, x2: -50, y2: -150, kind: 'wall', open: false },
      { id: 'r', x1: -50, y1: -150, x2: -50, y2: -50, kind: 'wall', open: false },
      { id: 'b', x1: -50, y1: -50, x2: -150, y2: -50, kind: 'wall', open: false },
      { id: 'l', x1: -150, y1: -50, x2: -150, y2: -150, kind: 'wall', open: false },
    ];
    const light = makeLight({ x: -100, y: -100, radius: 300 });

    expect(isPointIlluminatedByLight({ x: -140, y: -140 }, light, room)).toBe(true);
    expect(isPointIlluminatedByLight({ x: -60, y: -60 }, light, room)).toBe(true);
    expect(isPointIlluminatedByLight({ x: -100, y: -170 }, light, room)).toBe(false);
    expect(isPointIlluminatedByLight({ x: -30, y: -100 }, light, room)).toBe(false);
    expect(isPointIlluminatedByLight({ x: -100, y: -30 }, light, room)).toBe(false);
    expect(isPointIlluminatedByLight({ x: -170, y: -100 }, light, room)).toBe(false);
  });

  it('handles edge cases: disabled light, zero radius, zero-length segments, multiple independent lights', () => {
    expect(computeVisibilityPolygon({ x: 50, y: 50 }, 0, [])).toEqual([]);
    expect(computeVisibilityPolygon({ x: 50, y: 50 }, -10, [])).toEqual([]);

    const degenerateWall: Segment = {
      id: 'deg',
      x1: 120,
      y1: 100,
      x2: 120,
      y2: 100,
      kind: 'wall',
      open: false,
    };
    const l1 = makeLight({ id: 'l1', x: 50, y: 100, radius: 100, enabled: false });
    const l2 = makeLight({ id: 'l2', x: 250, y: 100, radius: 120, enabled: true, gradient: false });

    const divider: Segment = {
      id: 'div',
      x1: 150,
      y1: 0,
      x2: 150,
      y2: 200,
      kind: 'wall',
      open: false,
    };

    expect(isPointIlluminated({ x: 80, y: 100 }, [l1, l2], [divider, degenerateWall])).toBe(false);
    expect(isPointIlluminated({ x: 200, y: 100 }, [l1, l2], [divider, degenerateWall])).toBe(true);
  });
});
