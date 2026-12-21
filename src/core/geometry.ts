import type { Point, Segment } from './types';

export const EPSILON = 1e-7;

export function distance(a: Point, b: Point): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

export function distanceSq(a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  return dx * dx + dy * dy;
}

export function segmentLength(seg: Pick<Segment, 'x1' | 'y1' | 'x2' | 'y2'>): number {
  return Math.hypot(seg.x2 - seg.x1, seg.y2 - seg.y1);
}

/**
 * Shortest Euclidean distance from point `p` to line segment `ab`,
 * along with the closest point on the segment and parameter `t` in [0, 1].
 */
export function closestPointOnSegment(
  p: Point,
  a: Point,
  b: Point
): { point: Point; distance: number; t: number } {
  const vx = b.x - a.x;
  const vy = b.y - a.y;
  const lenSq = vx * vx + vy * vy;
  if (lenSq < EPSILON * EPSILON) {
    return { point: { x: a.x, y: a.y }, distance: distance(p, a), t: 0 };
  }
  const rawT = ((p.x - a.x) * vx + (p.y - a.y) * vy) / lenSq;
  const t = Math.max(0, Math.min(1, rawT));
  const cx = a.x + t * vx;
  const cy = a.y + t * vy;
  return {
    point: { x: cx, y: cy },
    distance: Math.hypot(p.x - cx, p.y - cy),
    t,
  };
}

export function pointToSegmentDistance(
  p: Point,
  seg: Pick<Segment, 'x1' | 'y1' | 'x2' | 'y2'>
): number {
  return closestPointOnSegment(p, { x: seg.x1, y: seg.y1 }, { x: seg.x2, y: seg.y2 }).distance;
}

/**
 * Intersection between a ray (origin + t * dir, t >= 0) and a line segment (p1 -> p2).
 * Returns `{ x, y, t }` if they intersect strictly in front of the ray origin (t > minT), or null.
 */
export function raySegmentIntersection(
  origin: Point,
  dx: number,
  dy: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  minT = 1e-5
): { x: number; y: number; t: number } | null {
  const sx = x2 - x1;
  const sy = y2 - y1;
  const denom = dx * sy - dy * sx;
  if (Math.abs(denom) < 1e-10) {
    return null;
  }
  const qpx = x1 - origin.x;
  const qpy = y1 - origin.y;
  const t = (qpx * sy - qpy * sx) / denom;
  const u = (qpx * dy - qpy * dx) / denom;

  if (t > minT && u >= -1e-6 && u <= 1 + 1e-6) {
    return {
      x: origin.x + t * dx,
      y: origin.y + t * dy,
      t,
    };
  }
  return null;
}

/**
 * Proper/touching intersection between two closed line segments, excluding shared endpoints
 * (optional) and collinear overlaps.
 */
export function segmentSegmentIntersection(
  a: Pick<Segment, 'x1' | 'y1' | 'x2' | 'y2'>,
  b: Pick<Segment, 'x1' | 'y1' | 'x2' | 'y2'>
): Point | null {
  const rX = a.x2 - a.x1;
  const rY = a.y2 - a.y1;
  const sX = b.x2 - b.x1;
  const sY = b.y2 - b.y1;

  const denom = rX * sY - rY * sX;
  if (Math.abs(denom) < 1e-10) {
    return null;
  }

  const qpx = b.x1 - a.x1;
  const qpy = b.y1 - a.y1;
  const t = (qpx * sY - qpy * sX) / denom;
  const u = (qpx * rY - qpy * rX) / denom;

  if (t >= -1e-6 && t <= 1 + 1e-6 && u >= -1e-6 && u <= 1 + 1e-6) {
    return {
      x: a.x1 + t * rX,
      y: a.y1 + t * rY,
    };
  }
  return null;
}

export interface SnapResult {
  point: Point;
  snapped: boolean;
  kind: 'vertex' | 'grid' | 'none';
}

/**
 * Snaps a candidate point to the closest existing segment endpoint within `snapRadius`,
 * or optionally to a regular grid.
 */
export function snapPoint(
  candidate: Point,
  segments: readonly Segment[],
  options: {
    vertexSnapEnabled: boolean;
    vertexSnapRadius: number;
    gridSnapEnabled?: boolean;
    gridSize?: number;
    excludeSegmentId?: string;
    excludeEndpoint?: 'start' | 'end';
  }
): SnapResult {
  if (options.vertexSnapEnabled && options.vertexSnapRadius > 0) {
    let bestDist = options.vertexSnapRadius;
    let bestPoint: Point | null = null;

    for (const seg of segments) {
      if (!(options.excludeSegmentId === seg.id && options.excludeEndpoint === 'start')) {
        const d1 = Math.hypot(candidate.x - seg.x1, candidate.y - seg.y1);
        if (d1 <= bestDist) {
          bestDist = d1;
          bestPoint = { x: seg.x1, y: seg.y1 };
        }
      }
      if (!(options.excludeSegmentId === seg.id && options.excludeEndpoint === 'end')) {
        const d2 = Math.hypot(candidate.x - seg.x2, candidate.y - seg.y2);
        if (d2 <= bestDist) {
          bestDist = d2;
          bestPoint = { x: seg.x2, y: seg.y2 };
        }
      }
    }

    if (bestPoint) {
      return { point: bestPoint, snapped: true, kind: 'vertex' };
    }
  }

  if (options.gridSnapEnabled && options.gridSize && options.gridSize > 0) {
    const g = options.gridSize;
    return {
      point: {
        x: Math.round(candidate.x / g) * g,
        y: Math.round(candidate.y / g) * g,
      },
      snapped: true,
      kind: 'grid',
    };
  }

  return { point: { x: candidate.x, y: candidate.y }, snapped: false, kind: 'none' };
}

/**
 * Ray-casting point-in-polygon test (useful for verifying visibility coverage in tests & hit-testing).
 */
export function isPointInPolygon(p: Point, polygon: readonly Point[]): boolean {
  if (polygon.length < 3) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].x;
    const yi = polygon[i].y;
    const xj = polygon[j].x;
    const yj = polygon[j].y;

    const intersect =
      yi > p.y !== yj > p.y &&
      p.x < ((xj - xi) * (p.y - yi)) / (yj - yi + 1e-18) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}
