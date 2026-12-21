import { describe, expect, it } from 'vitest';
import {
  closestPointOnSegment,
  distance,
  isPointInPolygon,
  pointToSegmentDistance,
  raySegmentIntersection,
  segmentSegmentIntersection,
  snapPoint,
} from '../src/core/geometry';
import type { Segment } from '../src/core/types';

describe('geometry', () => {
  it('computes Euclidean distance and closest point on segment', () => {
    expect(distance({ x: 0, y: 0 }, { x: 3, y: 4 })).toBeCloseTo(5);

    const res = closestPointOnSegment({ x: 5, y: 10 }, { x: 0, y: 0 }, { x: 10, y: 0 });
    expect(res.point).toEqual({ x: 5, y: 0 });
    expect(res.distance).toBeCloseTo(10);
    expect(res.t).toBeCloseTo(0.5);

    // Clamps to segment endpoint when outside projection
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

    // Ray pointing away from segment
    const missBehind = raySegmentIntersection({ x: 0, y: 0 }, -1, 0, 10, -5, 10, 5);
    expect(missBehind).toBeNull();

    // Ray parallel to segment
    const missParallel = raySegmentIntersection({ x: 0, y: 0 }, 0, 1, 10, -5, 10, 5);
    expect(missParallel).toBeNull();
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

    const disjoint = segmentSegmentIntersection(
      { x1: 0, y1: 0, x2: 5, y2: 0 },
      { x1: 10, y1: -5, x2: 10, y2: 5 }
    );
    expect(disjoint).toBeNull();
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

    // Excludes self endpoint while dragging it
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
});
