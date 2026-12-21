import { describe, expect, it } from 'vitest';
import {
  closestPointOnSegment,
  computeResizedRect,
  computeSceneContentBounds,
  computeSceneImageBounds,
  distance,
  isPointInPolygon,
  isPointInRect,
  normalizeRect,
  pointToSegmentDistance,
  pointToStrokeDistance,
  raySegmentIntersection,
  rectContainsRect,
  rectsIntersect,
  segmentIntersectsRect,
  segmentSegmentIntersection,
  simplifyStrokePoints,
  snapPoint,
  strokeIntersectsRect,
} from '../src/core/geometry';
import { createEmptyScene } from '../src/core/serialization';
import type { Segment } from '../src/core/types';

describe('geometry', () => {
  it('computes Euclidean distance and closest point on segment', () => {
    expect(distance({ x: 0, y: 0 }, { x: 3, y: 4 })).toBeCloseTo(5);

    const res = closestPointOnSegment({ x: 5, y: 10 }, { x: 0, y: 0 }, { x: 10, y: 0 });
    expect(res.point).toEqual({ x: 5, y: 0 });
    expect(res.distance).toBeCloseTo(10);
    expect(res.t).toBeCloseTo(0.5);

    const clamped = closestPointOnSegment({ x: 20, y: 0 }, { x: 0, y: 0 }, { x: 10, y: 0 });
    expect(clamped.point).toEqual({ x: 10, y: 0 });
    expect(clamped.distance).toBeCloseTo(10);
    expect(clamped.t).toBe(1);

    expect(pointToSegmentDistance({ x: 5, y: 3 }, { x1: 0, y1: 0, x2: 10, y2: 0 })).toBeCloseTo(3);
  });

  it('finds ray-segment intersections accurately and rejects behind-origin hits', () => {
    const hit = raySegmentIntersection({ x: 0, y: 0 }, 1, 0, 10, -5, 10, 5);
    expect(hit).not.toBeNull();
    expect(hit!.x).toBeCloseTo(10);
    expect(hit!.y).toBeCloseTo(0);
    expect(hit!.t).toBeCloseTo(10);

    expect(raySegmentIntersection({ x: 0, y: 0 }, -1, 0, 10, -5, 10, 5)).toBeNull();
    expect(raySegmentIntersection({ x: 0, y: 0 }, 0, 1, 10, -5, 10, 5)).toBeNull();
  });

  it('detects crossing segment intersections (X-junctions and T-junctions)', () => {
    const cross = segmentSegmentIntersection(
      { x1: 0, y1: 0, x2: 10, y2: 10 },
      { x1: 0, y1: 10, x2: 10, y2: 0 }
    );
    expect(cross).not.toBeNull();
    expect(cross!.x).toBeCloseTo(5);
    expect(cross!.y).toBeCloseTo(5);

    const tJunction = segmentSegmentIntersection(
      { x1: 0, y1: 5, x2: 10, y2: 5 },
      { x1: 5, y1: 5, x2: 5, y2: 20 }
    );
    expect(tJunction).not.toBeNull();
    expect(tJunction!.x).toBeCloseTo(5);
    expect(tJunction!.y).toBeCloseTo(5);

    expect(
      segmentSegmentIntersection(
        { x1: 0, y1: 0, x2: 5, y2: 0 },
        { x1: 10, y1: -5, x2: 10, y2: 5 }
      )
    ).toBeNull();
  });

  it('snaps to existing vertices within snapRadius, falls back to grid snap', () => {
    const segments: Segment[] = [
      { id: 's1', x1: 100, y1: 200, x2: 300, y2: 200, kind: 'wall', open: false },
    ];

    const snapped = snapPoint({ x: 104, y: 197 }, segments, {
      vertexSnapEnabled: true,
      vertexSnapRadius: 10,
      gridSnapEnabled: true,
      gridSize: 20,
    });
    expect(snapped.snapped).toBe(true);
    expect(snapped.kind).toBe('vertex');
    expect(snapped.point).toEqual({ x: 100, y: 200 });

    const gridSnapped = snapPoint({ x: 158, y: 243 }, segments, {
      vertexSnapEnabled: true,
      vertexSnapRadius: 10,
      gridSnapEnabled: true,
      gridSize: 20,
    });
    expect(gridSnapped.snapped).toBe(true);
    expect(gridSnapped.kind).toBe('grid');
    expect(gridSnapped.point).toEqual({ x: 160, y: 240 });

    const excluded = snapPoint({ x: 101, y: 201 }, segments, {
      vertexSnapEnabled: true,
      vertexSnapRadius: 10,
      excludeSegmentId: 's1',
      excludeEndpoint: 'start',
    });
    expect(excluded.snapped).toBe(false);
  });

  it('evaluates point-in-polygon properly', () => {
    const square = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
      { x: 0, y: 10 },
    ];
    expect(isPointInPolygon({ x: 5, y: 5 }, square)).toBe(true);
    expect(isPointInPolygon({ x: -1, y: 5 }, square)).toBe(false);
    expect(isPointInPolygon({ x: 15, y: 15 }, square)).toBe(false);
  });

  it('handles rectangle normalization, containment, and segment-rectangle intersections for marquee', () => {
    const rect = normalizeRect({ x: 100, y: 80 }, { x: 20, y: 10 });
    expect(rect).toEqual({ x: 20, y: 10, width: 80, height: 70 });

    expect(isPointInRect({ x: 50, y: 50 }, rect)).toBe(true);
    expect(isPointInRect({ x: 19, y: 50 }, rect)).toBe(false);

    expect(rectsIntersect(rect, { x: 90, y: 70, width: 40, height: 40 })).toBe(true);
    expect(rectsIntersect(rect, { x: 200, y: 200, width: 10, height: 10 })).toBe(false);

    expect(rectContainsRect(rect, { x: 30, y: 20, width: 40, height: 40 })).toBe(true);
    expect(rectContainsRect(rect, { x: 10, y: 20, width: 40, height: 40 })).toBe(false);

    // Segment completely inside rect
    expect(segmentIntersectsRect({ x1: 30, y1: 20, x2: 80, y2: 60 }, rect)).toBe(true);
    // Segment with BOTH endpoints outside, passing diagonally through the rect
    expect(segmentIntersectsRect({ x1: 0, y1: 0, x2: 120, y2: 100 }, rect)).toBe(true);
    // Segment strictly outside rect
    expect(segmentIntersectsRect({ x1: 0, y1: 0, x2: 10, y2: 100 }, rect)).toBe(false);
  });

  it('resizes collage image rects cleanly from all 4 corners with free and Shift aspect-lock modes', () => {
    const orig = { x: 100, y: 100, width: 200, height: 100 };

    // SE free stretch
    const se = computeResizedRect(orig, 'se', { x: 400, y: 250 });
    expect(se).toEqual({ x: 100, y: 100, width: 300, height: 150 });

    // NW anchor stays at bottom-right (300, 200)
    const nw = computeResizedRect(orig, 'nw', { x: 50, y: 80 });
    expect(nw).toEqual({ x: 50, y: 80, width: 250, height: 120 });

    // NE anchor stays at bottom-left (100, 200)
    const ne = computeResizedRect(orig, 'ne', { x: 360, y: 40 });
    expect(ne).toEqual({ x: 100, y: 40, width: 260, height: 160 });

    // SW with minSize clamp when dragging past opposite edge
    const swClamped = computeResizedRect(orig, 'sw', { x: 500, y: 50 }, { minSize: 32 });
    expect(swClamped.width).toBe(32);
    expect(swClamped.height).toBe(32);
    expect(swClamped.x).toBe(300 - 32);

    // Preserve aspect ratio (2:1)
    const locked = computeResizedRect(orig, 'se', { x: 500, y: 150 }, { preserveAspect: true });
    expect(locked.width / locked.height).toBeCloseTo(2, 4);
  });

  it('computes union bounds across multi-image collages including negative coordinates', () => {
    const scene = createEmptyScene();
    scene.images.push(
      {
        id: 'i1',
        name: 'a.png',
        x: -200,
        y: -50,
        width: 300,
        height: 200,
        naturalWidth: 300,
        naturalHeight: 200,
        opacity: 1,
        locked: false,
      },
      {
        id: 'i2',
        name: 'b.gif',
        x: 200,
        y: 100,
        width: 400,
        height: 300,
        naturalWidth: 400,
        naturalHeight: 300,
        opacity: 1,
        locked: false,
      }
    );

    expect(computeSceneImageBounds(scene)).toEqual({
      x: -200,
      y: -50,
      width: 800,
      height: 450,
    });

    scene.segments.push({ id: 'w1', x1: -300, y1: 0, x2: 700, y2: 500, kind: 'wall', open: false });
    expect(computeSceneContentBounds(scene)).toEqual({
      x: -300,
      y: -50,
      width: 1000,
      height: 550,
    });
  });

  it('computes stroke distance, rect intersection, and point simplification accurately', () => {
    expect(pointToStrokeDistance({ x: 5, y: 5 }, { points: [] })).toBe(Infinity);
    expect(pointToStrokeDistance({ x: 13, y: 14 }, { points: [{ x: 10, y: 10 }] })).toBeCloseTo(5);

    const polyline = {
      points: [
        { x: 0, y: 0 },
        { x: 50, y: 0 },
        { x: 50, y: 50 },
      ],
    };
    expect(pointToStrokeDistance({ x: 25, y: 6 }, polyline)).toBeCloseTo(6);
    expect(pointToStrokeDistance({ x: 58, y: 30 }, polyline)).toBeCloseTo(8);

    const rect = { x: 40, y: 10, width: 30, height: 30 };
    expect(strokeIntersectsRect(polyline, rect)).toBe(true);
    expect(strokeIntersectsRect({ points: [{ x: 55, y: 25 }] }, rect)).toBe(true);
    expect(
      strokeIntersectsRect(
        {
          points: [
            { x: 0, y: 0 },
            { x: 10, y: 10 },
          ],
        },
        rect
      )
    ).toBe(false);

    // Simplification drops tightly clustered micro-jitter while keeping start & end
    const dense = [
      { x: 0, y: 0 },
      { x: 0.4, y: 0.3 },
      { x: 0.8, y: 0.4 },
      { x: 5, y: 0 },
      { x: 5.2, y: 0.1 },
      { x: 12, y: 10 },
    ];
    const simplified = simplifyStrokePoints(dense, 2.0);
    expect(simplified).toEqual([
      { x: 0, y: 0 },
      { x: 5, y: 0 },
      { x: 12, y: 10 },
    ]);
  });
});
