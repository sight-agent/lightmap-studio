import {
  isPointInPolygon,
  raySegmentIntersection,
  segmentLength,
  segmentSegmentIntersection,
} from './geometry';
import type { LightSource, Point, Segment } from './types';

interface SimpleSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

const ANGLE_EPSILON = 1e-5;
const MIN_SEG_LENGTH = 1e-4;

/**
 * Returns only segments that currently block light:
 * - all 'wall' segments
 * - all 'door' segments that are closed (`open === false`)
 */
export function getBlockingSegments(segments: readonly Segment[]): Segment[] {
  return segments.filter(
    (s) => (s.kind === 'wall' || (s.kind === 'door' && !s.open)) && segmentLength(s) >= MIN_SEG_LENGTH
  );
}

function aabbIntersects(
  ax1: number,
  ay1: number,
  ax2: number,
  ay2: number,
  bx1: number,
  by1: number,
  bx2: number,
  by2: number
): boolean {
  return (
    Math.min(ax1, ax2) <= Math.max(bx1, bx2) + 1e-4 &&
    Math.max(ax1, ax2) >= Math.min(bx1, bx2) - 1e-4 &&
    Math.min(ay1, ay2) <= Math.max(by1, by2) + 1e-4 &&
    Math.max(ay1, ay2) >= Math.min(by1, by2) - 1e-4
  );
}

/**
 * Computes the exact 2D visibility polygon from `origin` up to `radius`
 * given a list of scene segments (walls + doors).
 *
 * Open doors are automatically ignored. Crossing segments / T-junctions
 * are handled by collecting pairwise intersection points before raycasting.
 */
export function computeVisibilityPolygon(
  origin: Point,
  radius: number,
  segments: readonly Segment[]
): Point[] {
  if (radius <= 0) {
    return [];
  }

  const pad = 2;
  const minX = origin.x - radius - pad;
  const maxX = origin.x + radius + pad;
  const minY = origin.y - radius - pad;
  const maxY = origin.y + radius + pad;

  const activeSegments: SimpleSegment[] = [];

  // Filter blocking segments that overlap the light's bounding box
  for (const seg of segments) {
    if (seg.kind === 'door' && seg.open) continue;
    if (segmentLength(seg) < MIN_SEG_LENGTH) continue;
    if (aabbIntersects(seg.x1, seg.y1, seg.x2, seg.y2, minX, minY, maxX, maxY)) {
      activeSegments.push({ x1: seg.x1, y1: seg.y1, x2: seg.x2, y2: seg.y2 });
    }
  }

  // Add the 4 bounding box walls around the light so every ray terminates cleanly
  activeSegments.push(
    { x1: minX, y1: minY, x2: maxX, y2: minY },
    { x1: maxX, y1: minY, x2: maxX, y2: maxY },
    { x1: maxX, y1: maxY, x2: minX, y2: maxY },
    { x1: minX, y1: maxY, x2: minX, y2: minY }
  );

  // Collect all unique target vertices (endpoints + pairwise segment intersections)
  const uniquePoints: Point[] = [];
  const seenKeys = new Set<string>();

  const addVertex = (x: number, y: number) => {
    // Quantize to 0.01px for deduplication
    const key = `${Math.round(x * 100)},${Math.round(y * 100)}`;
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      uniquePoints.push({ x, y });
    }
  };

  for (const seg of activeSegments) {
    addVertex(seg.x1, seg.y1);
    addVertex(seg.x2, seg.y2);
  }

  // Pairwise intersections handle crossing walls, X-junctions, and walls crossing the bounding box
  for (let i = 0; i < activeSegments.length; i++) {
    const a = activeSegments[i];
    for (let j = i + 1; j < activeSegments.length; j++) {
      const b = activeSegments[j];
      if (!aabbIntersects(a.x1, a.y1, a.x2, a.y2, b.x1, b.y1, b.x2, b.y2)) {
        continue;
      }
      const hit = segmentSegmentIntersection(a, b);
      if (hit) {
        addVertex(hit.x, hit.y);
      }
    }
  }

  // Build ray angles (-eps, 0, +eps for each vertex)
  const rawAngles: number[] = [];
  for (const pt of uniquePoints) {
    const dx = pt.x - origin.x;
    const dy = pt.y - origin.y;
    if (dx * dx + dy * dy < 1e-8) continue;
    const baseAngle = Math.atan2(dy, dx);
    rawAngles.push(
      normalizeAngle(baseAngle - ANGLE_EPSILON),
      normalizeAngle(baseAngle),
      normalizeAngle(baseAngle + ANGLE_EPSILON)
    );
  }

  rawAngles.sort((a, b) => a - b);

  // Deduplicate nearly identical angles
  const angles: number[] = [];
  for (const a of rawAngles) {
    if (angles.length === 0 || a - angles[angles.length - 1] > 1e-7) {
      angles.push(a);
    }
  }

  // Cast each ray against all active segments and keep closest intersection
  const polygon: Point[] = [];
  for (const angle of angles) {
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);

    let closestHit: { x: number; y: number; t: number } | null = null;
    for (const seg of activeSegments) {
      const hit = raySegmentIntersection(origin, dx, dy, seg.x1, seg.y1, seg.x2, seg.y2);
      if (hit && (!closestHit || hit.t < closestHit.t)) {
        closestHit = hit;
      }
    }

    if (closestHit) {
      const prev = polygon[polygon.length - 1];
      if (!prev || Math.hypot(closestHit.x - prev.x, closestHit.y - prev.y) > 1e-3) {
        polygon.push({ x: closestHit.x, y: closestHit.y });
      }
    }
  }

  return polygon;
}

function normalizeAngle(angle: number): number {
  let a = angle;
  while (a <= -Math.PI) a += Math.PI * 2;
  while (a > Math.PI) a -= Math.PI * 2;
  return a;
}

/**
 * Helper to test whether a specific world point is illuminated by a given light source
 * (within radius AND inside the visibility polygon).
 */
export function isPointIlluminatedByLight(
  point: Point,
  light: LightSource,
  segments: readonly Segment[]
): boolean {
  if (!light.enabled || light.radius <= 0) return false;
  const dist = Math.hypot(point.x - light.x, point.y - light.y);
  if (dist > light.radius) return false;
  if (dist < 1e-4) return true;
  const poly = computeVisibilityPolygon({ x: light.x, y: light.y }, light.radius, segments);
  return isPointInPolygon(point, poly);
}

/**
 * Helper to test whether a point is illuminated by ANY enabled light in the scene.
 */
export function isPointIlluminated(
  point: Point,
  lights: readonly LightSource[],
  segments: readonly Segment[]
): boolean {
  return lights.some((light) => isPointIlluminatedByLight(point, light, segments));
}
