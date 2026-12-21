import {
  distance,
  getImageCornerPositions,
  isPointInRect,
  pointToSegmentDistance,
  pointToStrokeDistance,
  rectContainsRect,
  segmentIntersectsRect,
  strokeIntersectsRect,
} from './geometry';
import type {
  DrawingStroke,
  MapImageItem,
  MultiSelection,
  Point,
  Rect,
  ResizeCorner,
  SceneData,
  Segment,
  SelectionItem,
} from './types';

export function emptySelection(): MultiSelection {
  return { lightIds: [], segmentIds: [], imageIds: [], strokeIds: [] };
}

export function singleSelection(item: SelectionItem): MultiSelection {
  const sel = emptySelection();
  if (item.type === 'light') sel.lightIds.push(item.id);
  else if (item.type === 'segment') sel.segmentIds.push(item.id);
  else if (item.type === 'image') sel.imageIds.push(item.id);
  else sel.strokeIds.push(item.id);
  return sel;
}

export function selectionCount(sel: MultiSelection): number {
  return (
    sel.lightIds.length +
    sel.segmentIds.length +
    sel.imageIds.length +
    sel.strokeIds.length
  );
}

export function isSelectionEmpty(sel: MultiSelection): boolean {
  return selectionCount(sel) === 0;
}

export function getSingleSelectedItem(sel: MultiSelection): SelectionItem | null {
  if (selectionCount(sel) !== 1) return null;
  if (sel.lightIds.length === 1) return { type: 'light', id: sel.lightIds[0] };
  if (sel.segmentIds.length === 1) return { type: 'segment', id: sel.segmentIds[0] };
  if (sel.imageIds.length === 1) return { type: 'image', id: sel.imageIds[0] };
  if (sel.strokeIds.length === 1) return { type: 'stroke', id: sel.strokeIds[0] };
  return null;
}

export function isItemSelected(sel: MultiSelection, item: SelectionItem): boolean {
  if (item.type === 'light') return sel.lightIds.includes(item.id);
  if (item.type === 'segment') return sel.segmentIds.includes(item.id);
  if (item.type === 'image') return sel.imageIds.includes(item.id);
  return sel.strokeIds.includes(item.id);
}

export function toggleItemInSelection(sel: MultiSelection, item: SelectionItem): MultiSelection {
  if (item.type === 'light') {
    const exists = sel.lightIds.includes(item.id);
    return {
      ...sel,
      lightIds: exists ? sel.lightIds.filter((id) => id !== item.id) : [...sel.lightIds, item.id],
    };
  }
  if (item.type === 'segment') {
    const exists = sel.segmentIds.includes(item.id);
    return {
      ...sel,
      segmentIds: exists
        ? sel.segmentIds.filter((id) => id !== item.id)
        : [...sel.segmentIds, item.id],
    };
  }
  if (item.type === 'image') {
    const exists = sel.imageIds.includes(item.id);
    return {
      ...sel,
      imageIds: exists ? sel.imageIds.filter((id) => id !== item.id) : [...sel.imageIds, item.id],
    };
  }
  const exists = sel.strokeIds.includes(item.id);
  return {
    ...sel,
    strokeIds: exists ? sel.strokeIds.filter((id) => id !== item.id) : [...sel.strokeIds, item.id],
  };
}

export function mergeSelections(a: MultiSelection, b: MultiSelection): MultiSelection {
  return {
    lightIds: Array.from(new Set([...a.lightIds, ...b.lightIds])),
    segmentIds: Array.from(new Set([...a.segmentIds, ...b.segmentIds])),
    imageIds: Array.from(new Set([...a.imageIds, ...b.imageIds])),
    strokeIds: Array.from(new Set([...a.strokeIds, ...b.strokeIds])),
  };
}

export function pruneSelection(sel: MultiSelection, scene: SceneData): MultiSelection {
  const lightSet = new Set(scene.lights.map((l) => l.id));
  const segSet = new Set(scene.segments.map((s) => s.id));
  const imgSet = new Set(scene.images.map((i) => i.id));
  const strokeSet = new Set(scene.strokes.map((st) => st.id));
  return {
    lightIds: sel.lightIds.filter((id) => lightSet.has(id)),
    segmentIds: sel.segmentIds.filter((id) => segSet.has(id)),
    imageIds: sel.imageIds.filter((id) => imgSet.has(id)),
    strokeIds: sel.strokeIds.filter((id) => strokeSet.has(id)),
  };
}

/**
 * Computes which scene objects fall inside a marquee selection rectangle:
 * - Lights whose center is inside `marqueeRect`
 * - Segments (walls & doors) intersecting or inside `marqueeRect`
 * - Drawing strokes intersecting or inside `marqueeRect`
 * - Unlocked images whose bounding box is fully enclosed by `marqueeRect`
 */
export function computeMarqueeSelection(
  scene: SceneData,
  marqueeRect: Rect,
  existingSelection?: MultiSelection
): MultiSelection {
  const lightIds = scene.lights
    .filter((l) => isPointInRect({ x: l.x, y: l.y }, marqueeRect))
    .map((l) => l.id);

  const segmentIds = scene.segments
    .filter((s) => segmentIntersectsRect(s, marqueeRect))
    .map((s) => s.id);

  const strokeIds = scene.strokes
    .filter((st) => strokeIntersectsRect(st, marqueeRect))
    .map((st) => st.id);

  const imageIds = scene.images
    .filter(
      (img) =>
        !img.locked &&
        rectContainsRect(marqueeRect, {
          x: img.x,
          y: img.y,
          width: img.width,
          height: img.height,
        })
    )
    .map((img) => img.id);

  const found: MultiSelection = { lightIds, segmentIds, imageIds, strokeIds };
  return existingSelection ? mergeSelections(existingSelection, found) : found;
}

export interface HitTestResult {
  imageResizeHandle: { imageId: string; corner: ResizeCorner } | null;
  radiusHandleLightId: string | null;
  lightId: string | null;
  endpoint: { segmentId: string; end: 'start' | 'end' } | null;
  segment: Segment | null;
  stroke: DrawingStroke | null;
  image: MapImageItem | null;
}

/**
 * Deterministic priority hit-test in world coordinates:
 * 1. Selected image corner resize handles
 * 2. Selected single-light radius handle
 * 3. Light centers
 * 4. Segment endpoints
 * 5. Segment bodies (doors slightly prioritized)
 * 6. Drawing strokes (topmost first)
 * 7. Topmost unlocked image under cursor
 */
export function hitTestScene(
  scene: SceneData,
  world: Point,
  zoom: number,
  selection: MultiSelection
): HitTestResult {
  const invZ = 1 / Math.max(0.15, zoom);
  const empty: HitTestResult = {
    imageResizeHandle: null,
    radiusHandleLightId: null,
    lightId: null,
    endpoint: null,
    segment: null,
    stroke: null,
    image: null,
  };

  // 1. Corner resize handles on selected unlocked images
  if (selection.imageIds.length > 0) {
    const handleRadius = 11 * invZ;
    for (let i = scene.images.length - 1; i >= 0; i--) {
      const img = scene.images[i];
      if (img.locked || !selection.imageIds.includes(img.id)) continue;
      const corners = getImageCornerPositions(img);
      for (const corner of ['nw', 'ne', 'se', 'sw'] as const) {
        if (distance(world, corners[corner]) <= handleRadius) {
          return { ...empty, imageResizeHandle: { imageId: img.id, corner } };
        }
      }
    }
  }

  // 2. Radius handle of single selected light
  const single = getSingleSelectedItem(selection);
  if (single?.type === 'light') {
    const selLight = scene.lights.find((l) => l.id === single.id);
    if (selLight) {
      const handlePos = { x: selLight.x + selLight.radius, y: selLight.y };
      if (distance(world, handlePos) <= 12 * invZ) {
        return { ...empty, radiusHandleLightId: selLight.id };
      }
    }
  }

  // 3. Light centers
  const lightHitRadius = 14 * invZ;
  for (let i = scene.lights.length - 1; i >= 0; i--) {
    const l = scene.lights[i];
    if (distance(world, { x: l.x, y: l.y }) <= lightHitRadius) {
      return { ...empty, lightId: l.id };
    }
  }

  // 4. Segment endpoints
  const epRadius = 10 * invZ;
  const orderedSegments = [...scene.segments].sort((a, b) => {
    const aSel = selection.segmentIds.includes(a.id) ? -1 : 0;
    const bSel = selection.segmentIds.includes(b.id) ? -1 : 0;
    return aSel - bSel;
  });
  for (const seg of orderedSegments) {
    if (distance(world, { x: seg.x1, y: seg.y1 }) <= epRadius) {
      return { ...empty, endpoint: { segmentId: seg.id, end: 'start' }, segment: seg };
    }
    if (distance(world, { x: seg.x2, y: seg.y2 }) <= epRadius) {
      return { ...empty, endpoint: { segmentId: seg.id, end: 'end' }, segment: seg };
    }
  }

  // 5. Segment bodies
  const segHitDist = 11 * invZ;
  let bestSeg: Segment | null = null;
  let bestDist = segHitDist;
  for (const seg of scene.segments) {
    const d = pointToSegmentDistance(world, seg);
    const effectiveDist = seg.kind === 'door' ? d * 0.85 : d;
    if (d <= segHitDist && effectiveDist < bestDist) {
      bestDist = effectiveDist;
      bestSeg = seg;
    }
  }
  if (bestSeg) {
    return { ...empty, segment: bestSeg };
  }

  // 6. Drawing strokes (topmost first)
  for (let i = scene.strokes.length - 1; i >= 0; i--) {
    const st = scene.strokes[i];
    const hitTol = Math.max(9 * invZ, st.width * 0.6 + 4 * invZ);
    if (pointToStrokeDistance(world, st) <= hitTol) {
      return { ...empty, stroke: st };
    }
  }

  // 7. Topmost unlocked image
  for (let i = scene.images.length - 1; i >= 0; i--) {
    const img = scene.images[i];
    if (img.locked) continue;
    if (
      isPointInRect(world, {
        x: img.x,
        y: img.y,
        width: img.width,
        height: img.height,
      })
    ) {
      return { ...empty, image: img };
    }
  }

  return empty;
}

/**
 * Finds the topmost drawing stroke within eraser tolerance of `world`.
 */
export function hitTestStroke(
  strokes: readonly DrawingStroke[],
  world: Point,
  zoom: number
): DrawingStroke | null {
  const invZ = 1 / Math.max(0.15, zoom);
  for (let i = strokes.length - 1; i >= 0; i--) {
    const st = strokes[i];
    const hitTol = Math.max(12 * invZ, st.width * 0.75 + 6 * invZ);
    if (pointToStrokeDistance(world, st) <= hitTol) {
      return st;
    }
  }
  return null;
}
