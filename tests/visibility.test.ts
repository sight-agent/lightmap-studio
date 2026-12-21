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
    expect(isPointIlluminatedByLight({ x: 260, y: 100 }, light, [])).toBe(false); // outside radius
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

    // Point in front of wall -> lit
    expect(isPointIlluminatedByLight({ x: 140, y: 100 }, light, [wall])).toBe(true);
    // Point behind wall -> dark!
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

    // Door closed -> blocking
    expect(getBlockingSegments(segments)).toHaveLength(3);
    expect(isPointIlluminatedByLight({ x: 200, y: 100 }, light, segments)).toBe(false);

    // Open the door -> light floods through doorway, while upper/lower wall shadows remain!
    const openedSegments = segments.map((s) => (s.id === 'd1' ? { ...s, open: true } : s));
    expect(getBlockingSegments(openedSegments)).toHaveLength(2);
    expect(isPointIlluminatedByLight({ x: 200, y: 100 }, light, openedSegments)).toBe(true);
    // Point tucked tightly behind the top wall segment stays in shadow
    expect(isPointIlluminatedByLight({ x: 165, y: 20 }, light, openedSegments)).toBe(false);
  });

  it('handles crossing segments (X-junctions) without light leaking across the intersection', () => {
    const crossingWalls: Segment[] = [
      { id: 'a', x1: 150, y1: 50, x2: 250, y2: 150, kind: 'wall', open: false },
      { id: 'b', x1: 250, y1: 50, x2: 150, y2: 150, kind: 'wall', open: false },
    ];
    const light = makeLight({ x: 100, y: 100, radius: 250 });

    // Behind the V-shape formed by the crossing walls
    expect(isPointIlluminatedByLight({ x: 220, y: 100 }, light, crossingWalls)).toBe(false);
    // In front of the V-shape
    expect(isPointIlluminatedByLight({ x: 150, y: 100 }, light, crossingWalls)).toBe(true);
  });

  it('handles closed room (chained segments) with zero leakage outside', () => {
    const room: Segment[] = [
      { id: 't', x1: 50, y1: 50, x2: 150, y2: 50, kind: 'wall', open: false },
      { id: 'r', x1: 150, y1: 50, x2: 150, y2: 150, kind: 'wall', open: false },
      { id: 'b', x1: 150, y1: 150, x2: 50, y2: 150, kind: 'wall', open: false },
      { id: 'l', x1: 50, y1: 150, x2: 50, y2: 50, kind: 'wall', open: false },
    ];
    const light = makeLight({ x: 100, y: 100, radius: 300 });

    // Inside room -> lit
    expect(isPointIlluminatedByLight({ x: 60, y: 60 }, light, room)).toBe(true);
    expect(isPointIlluminatedByLight({ x: 140, y: 140 }, light, room)).toBe(true);
    // Outside room on all 4 sides -> completely dark
    expect(isPointIlluminatedByLight({ x: 100, y: 30 }, light, room)).toBe(false);
    expect(isPointIlluminatedByLight({ x: 170, y: 100 }, light, room)).toBe(false);
    expect(isPointIlluminatedByLight({ x: 100, y: 170 }, light, room)).toBe(false);
    expect(isPointIlluminatedByLight({ x: 30, y: 100 }, light, room)).toBe(false);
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

    // l1 is disabled, so left side is dark; l2 illuminates right side
    expect(isPointIlluminated({ x: 80, y: 100 }, [l1, l2], [divider, degenerateWall])).toBe(false);
    expect(isPointIlluminated({ x: 200, y: 100 }, [l1, l2], [divider, degenerateWall])).toBe(true);
  });
});
