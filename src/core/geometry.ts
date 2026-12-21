import type { MapImageItem, Point, Rect, ResizeCorner, SceneData, Segment } from './types';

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

export function normalizeRect(a: Point, b: Point): Rect {
  const minX = Math.min(a.x, b.x);
  const minY = Math.min(a.y, b.y);
  return {
    x: minX,
    y: minY,
    width: Math.abs(b.x - a.x),
    height: Math.abs(b.y - a.y),
  };
}

export function isPointInRect(p: Point, r: Rect): boolean {
  return p.x >= r.x && p.x <= r.x + r.width && p.y >= r.y && p.y <= r.y + r.height;
}

export function rectsIntersect(a: Rect, b: Rect): boolean {
  return (
    a.x <= b.x + b.width &&
    a.x + a.width >= b.x &&
    a.y <= b.y + b.height &&
    a.y + a.height >= b.y
  );
}

export function rectContainsRect(outer: Rect, inner: Rect): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y + inner.height <= outer.y + outer.height
  );
}

/**
 * Tests whether a line segment intersects or lies inside an axis-aligned rectangle.
 */
export function segmentIntersectsRect(
  seg: Pick<Segment, 'x1' | 'y1' | 'x2' | 'y2'>,
  rect: Rect
): boolean {
  if (
    isPointInRect({ x: seg.x1, y: seg.y1 }, rect) ||
    isPointInRect({ x: seg.x2, y: seg.y2 }, rect)
  ) {
    return true;
  }

  const rx1 = rect.x;
  const ry1 = rect.y;
  const rx2 = rect.x + rect.width;
  const ry2 = rect.y + rect.height;

  // Quick AABB reject
  if (
    Math.max(seg.x1, seg.x2) < rx1 ||
    Math.min(seg.x1, seg.x2) > rx2 ||
    Math.max(seg.y1, seg.y2) < ry1 ||
    Math.min(seg.y1, seg.y2) > ry2
  ) {
    return false;
  }

  // Test intersection against the 4 rectangle edges
  return (
    segmentSegmentIntersection(seg, { x1: rx1, y1: ry1, x2: rx2, y2: ry1 }) !== null ||
    segmentSegmentIntersection(seg, { x1: rx2, y1: ry1, x2: rx2, y2: ry2 }) !== null ||
    segmentSegmentIntersection(seg, { x1: rx2, y1: ry2, x2: rx1, y2: ry2 }) !== null ||
    segmentSegmentIntersection(seg, { x1: rx1, y1: ry2, x2: rx1, y2: ry1 }) !== null
  );
}

/**
 * Computes the union bounding box of all collage images in a scene (or fallback stage size).
 */
export function computeSceneImageBounds(scene: SceneData): Rect {
  if (scene.images.length === 0) {
    return {
      x: 0,
      y: 0,
      width: Math.max(1, scene.imageWidth || 960),
      height: Math.max(1, scene.imageHeight || 640),
    };
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const img of scene.images) {
    minX = Math.min(minX, img.x);
    minY = Math.min(minY, img.y);
    maxX = Math.max(maxX, img.x + img.width);
    maxY = Math.max(maxY, img.y + img.height);
  }

  return {
    x: minX,
    y: minY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
  };
}

/**
 * Computes the union bounding box covering all images, walls/doors, and light positions
 * (used for "Fit to View").
 */
export function computeSceneContentBounds(scene: SceneData): Rect {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const img of scene.images) {
    minX = Math.min(minX, img.x);
    minY = Math.min(minY, img.y);
    maxX = Math.max(maxX, img.x + img.width);
    maxY = Math.max(maxY, img.y + img.height);
  }
  for (const seg of scene.segments) {
    minX = Math.min(minX, seg.x1, seg.x2);
    minY = Math.min(minY, seg.y1, seg.y2);
    maxX = Math.max(maxX, seg.x1, seg.x2);
    maxY = Math.max(maxY, seg.y1, seg.y2);
  }
  for (const l of scene.lights) {
    minX = Math.min(minX, l.x - 40);
    minY = Math.min(minY, l.y - 40);
    maxX = Math.max(maxX, l.x + 40);
    maxY = Math.max(maxY, l.y + 40);
  }

  if (!Number.isFinite(minX)) {
    return {
      x: 0,
      y: 0,
      width: Math.max(1, scene.imageWidth || 960),
      height: Math.max(1, scene.imageHeight || 640),
    };
  }

  return {
    x: minX,
    y: minY,
    width: Math.max(40, maxX - minX),
    height: Math.max(40, maxY - minY),
  };
}

export function getImageCornerPositions(
  img: Pick<MapImageItem, 'x' | 'y' | 'width' | 'height'>
): Record<ResizeCorner, Point> {
  return {
    nw: { x: img.x, y: img.y },
    ne: { x: img.x + img.width, y: img.y },
    se: { x: img.x + img.width, y: img.y + img.height },
    sw: { x: img.x, y: img.y + img.height },
  };
}

/**
 * Resizes a rectangle by dragging one of its 4 corners.
 * Supports free resizing or aspect-ratio locking (e.g. while holding Shift).
 */
export function computeResizedRect(
  orig: Rect,
  corner: ResizeCorner,
  cursor: Point,
  options: { preserveAspect?: boolean; minSize?: number } = {}
): Rect {
  const minSize = options.minSize ?? 24;
  const anchorX = corner === 'nw' || corner === 'sw' ? orig.x + orig.width : orig.x;
  const anchorY = corner === 'nw' || corner === 'ne' ? orig.y + orig.height : orig.y;

  const signX = corner === 'nw' || corner === 'sw' ? -1 : 1;
  const signY = corner === 'nw' || corner === 'ne' ? -1 : 1;

  let width = Math.max(minSize, (cursor.x - anchorX) * signX);
  let height = Math.max(minSize, (cursor.y - anchorY) * signY);

  if (options.preserveAspect && orig.width > 0 && orig.height > 0) {
    const aspect = orig.width / orig.height;
    if (width / height > aspect) {
      height = Math.max(minSize, width / aspect);
      width = height * aspect;
    } else {
      width = Math.max(minSize, height * aspect);
      height = width / aspect;
    }
  }

  const x = signX < 0 ? anchorX - width : anchorX;
  const y = signY < 0 ? anchorY - height : anchorY;

  return { x, y, width, height };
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
 * Proper/touching intersection between two closed line segments.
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
