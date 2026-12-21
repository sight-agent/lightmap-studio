import {
  distance,
  getImageCornerPositions,
  isPointInRect,
  pointToSegmentDistance,
  rectContainsRect,
  segmentIntersectsRect,
} from './geometry';
import type {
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
  return { lightIds: [], segmentIds: [], imageIds: [] };
}

export function singleSelection(item: SelectionItem): MultiSelection {
  const sel = emptySelection();
  if (item.type === 'light') sel.lightIds.push(item.id);
  else if (item.type === 'segment') sel.segmentIds.push(item.id);
  else sel.imageIds.push(item.id);
  return sel;
}

export function selectionCount(sel: MultiSelection): number {
  return sel.lightIds.length + sel.segmentIds.length + sel.imageIds.length;
}

export function isSelectionEmpty(sel: MultiSelection): boolean {
  return selectionCount(sel) === 0;
}

export function getSingleSelectedItem(sel: MultiSelection): SelectionItem | null {
  if (selectionCount(sel) !== 1) return null;
  if (sel.lightIds.length === 1) return { type: 'light', id: sel.lightIds[0] };
  if (sel.segmentIds.length === 1) return { type: 'segment', id: sel.segmentIds[0] };
  if (sel.imageIds.length === 1) return { type: 'image', id: sel.imageIds[0] };
  return null;
}

export function isItemSelected(sel: MultiSelection, item: SelectionItem): boolean {
  if (item.type === 'light') return sel.lightIds.includes(item.id);
  if (item.type === 'segment') return sel.segmentIds.includes(item.id);
  return sel.imageIds.includes(item.id);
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
  const exists = sel.imageIds.includes(item.id);
  return {
    ...sel,
    imageIds: exists ? sel.imageIds.filter((id) => id !== item.id) : [...sel.imageIds, item.id],
  };
}

export function mergeSelections(a: MultiSelection, b: MultiSelection): MultiSelection {
  return {
    lightIds: Array.from(new Set([...a.lightIds, ...b.lightIds])),
    segmentIds: Array.from(new Set([...a.segmentIds, ...b.segmentIds])),
    imageIds: Array.from(new Set([...a.imageIds, ...b.imageIds])),
  };
}

/**
 * Removes any stale IDs that no longer exist in `scene`.
 */
export function pruneSelection(sel: MultiSelection, scene: SceneData): MultiSelection {
  const lightSet = new Set(scene.lights.map((l) => l.id));
  const segSet = new Set(scene.segments.map((s) => s.id));
  const imgSet = new Set(scene.images.map((i) => i.id));
  return {
    lightIds: sel.lightIds.filter((id) => lightSet.has(id)),
    segmentIds: sel.segmentIds.filter((id) => segSet.has(id)),
    imageIds: sel.imageIds.filter((id) => imgSet.has(id)),
  };
}

/**
 * Computes which scene objects fall inside a marquee selection rectangle:
 * - Lights whose center is inside `marqueeRect`
 * - Segments (walls & doors) intersecting or inside `marqueeRect`
 * - Unlocked images whose bounding box is fully enclosed by `marqueeRect`
 *   (so dragging a marquee box *over* a large background image selects the lights/walls
 *    on top of it without accidentally grabbing the background map!)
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

  const found: MultiSelection = { lightIds, segmentIds, imageIds };
  return existingSelection ? mergeSelections(existingSelection, found) : found;
}

export interface HitTestResult {
  imageResizeHandle: { imageId: string; corner: ResizeCorner } | null;
  radiusHandleLightId: string | null;
  lightId: string | null;
  endpoint: { segmentId: string; end: 'start' | 'end' } | null;
  segment: Segment | null;
  image: MapImageItem | null;
}

/**
 * Deterministic priority hit-test in world coordinates:
 * 1. Selected image corner resize handles
 * 2. Selected single-light radius handle
 * 3. Light centers
 * 4. Segment endpoints
 * 5. Segment bodies (doors slightly prioritized over overlapping walls)
 * 6. Topmost unlocked image under cursor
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
    image: null,
  };

  // 1. Corner resize handles on selected unlocked images (topmost first)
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

  // 4. Segment endpoints (prioritize currently selected segments)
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

  // 6. Topmost unlocked image under cursor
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
