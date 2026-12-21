import { getImageCornerPositions } from '../core/geometry';
import { getSingleSelectedItem } from '../core/selection';
import { computeVisibilityPolygon } from '../core/visibility';
import type {
  DrawingStroke,
  MultiSelection,
  Point,
  Rect,
  ResizeCorner,
  SceneData,
  ViewportTransform,
} from '../core/types';

export interface LightingRenderOptions {
  /** Darkness opacity outside illuminated areas: 1.0 for Display (pure black), ~0.55 for Editor */
  fogOpacity: number;
  viewport: ViewportTransform;
  viewportWidth: number;
  viewportHeight: number;
  /** When true (Window A), only applies fog over the collage image rectangles rather than the empty workspace */
  clipToImages?: boolean;
}

export interface DrawingsRenderOptions {
  viewport: ViewportTransform;
  viewportWidth: number;
  viewportHeight: number;
  draftStroke?: DrawingStroke | null;
}

export interface DisplayDragIndicatorOptions {
  lightIds: readonly string[];
  alpha: number;
  viewport: ViewportTransform;
  viewportWidth: number;
  viewportHeight: number;
}

export interface EditorOverlayState {
  selection: MultiSelection;
  hoveredSegmentId: string | null;
  hoveredLightId: string | null;
  hoveredImageId: string | null;
  hoveredStrokeId: string | null;
  hoveredEndpoint: { segmentId: string; end: 'start' | 'end' } | null;
  hoveredRadiusHandle: boolean;
  hoveredResizeHandle: { imageId: string; corner: ResizeCorner } | null;
  draftLine: { start: Point; end: Point; kind: 'wall' | 'door' } | null;
  snapIndicator: { point: Point; kind: 'vertex' | 'grid' } | null;
  marqueeRect: Rect | null;
  viewport: ViewportTransform;
  viewportWidth: number;
  viewportHeight: number;
  showLightRadii: boolean;
}

/**
 * Renders both the real-time darkness/light visibility mask AND the editor overlays
 * in crisp HiDPI viewport screen-space so walls, doors, lights, and shadow edges NEVER
 * blur at any zoom level and work across infinite collage coordinates.
 */
export class LightingRenderer {
  private maskCanvas: HTMLCanvasElement;
  private maskCtx: CanvasRenderingContext2D;

  constructor() {
    this.maskCanvas = document.createElement('canvas');
    const ctx = this.maskCanvas.getContext('2d');
    if (!ctx) {
      throw new Error('Failed to initialize 2D canvas context.');
    }
    this.maskCtx = ctx;
  }

  renderLightingMask(
    targetCanvas: HTMLCanvasElement,
    scene: SceneData,
    options: LightingRenderOptions
  ): void {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cssW = Math.max(1, Math.round(options.viewportWidth));
    const cssH = Math.max(1, Math.round(options.viewportHeight));
    const bufW = Math.round(cssW * dpr);
    const bufH = Math.round(cssH * dpr);

    if (targetCanvas.width !== bufW || targetCanvas.height !== bufH) {
      targetCanvas.width = bufW;
      targetCanvas.height = bufH;
    }
    if (this.maskCanvas.width !== bufW || this.maskCanvas.height !== bufH) {
      this.maskCanvas.width = bufW;
      this.maskCanvas.height = bufH;
    }

    const outCtx = targetCanvas.getContext('2d');
    if (!outCtx) return;

    const mCtx = this.maskCtx;
    const { panX, panY, zoom } = options.viewport;

    // 1. Build darkness mask in crisp HiDPI screen coordinates
    mCtx.save();
    mCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    mCtx.globalCompositeOperation = 'source-over';
    mCtx.clearRect(0, 0, cssW, cssH);

    // Apply world -> screen transform
    mCtx.translate(cssW / 2 + panX, cssH / 2 + panY);
    mCtx.scale(zoom, zoom);

    if (options.clipToImages) {
      // Only fill darkness over collage image footprints (or fallback stage if no images)
      mCtx.fillStyle = '#000000';
      if (scene.images.length > 0) {
        for (const img of scene.images) {
          mCtx.fillRect(img.x, img.y, img.width, img.height);
        }
      } else {
        mCtx.fillRect(0, 0, scene.imageWidth || 960, scene.imageHeight || 640);
      }
    } else {
      // Display window: cover the entire viewport in 100% pure black
      mCtx.save();
      mCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      mCtx.fillStyle = '#000000';
      mCtx.fillRect(0, 0, cssW, cssH);
      mCtx.restore();
    }

    // 2. Carve out each enabled light's exact visibility polygon in vector world-space
    for (const light of scene.lights) {
      if (!light.enabled || light.radius <= 0) continue;

      const poly = computeVisibilityPolygon(
        { x: light.x, y: light.y },
        light.radius,
        scene.segments
      );
      if (poly.length < 3) continue;

      mCtx.save();

      mCtx.beginPath();
      mCtx.moveTo(poly[0].x, poly[0].y);
      for (let i = 1; i < poly.length; i++) {
        mCtx.lineTo(poly[i].x, poly[i].y);
      }
      mCtx.closePath();
      mCtx.clip();

      mCtx.globalCompositeOperation = 'destination-out';
      const intensity = Math.max(0.1, Math.min(1, light.intensity ?? 1));

      if (light.gradient) {
        const grad = mCtx.createRadialGradient(
          light.x,
          light.y,
          0,
          light.x,
          light.y,
          light.radius
        );
        grad.addColorStop(0, `rgba(0, 0, 0, ${intensity})`);
        grad.addColorStop(0.35, `rgba(0, 0, 0, ${intensity * 0.92})`);
        grad.addColorStop(0.72, `rgba(0, 0, 0, ${intensity * 0.45})`);
        grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        mCtx.fillStyle = grad;
      } else {
        mCtx.fillStyle = `rgba(0, 0, 0, ${intensity})`;
      }

      mCtx.beginPath();
      mCtx.arc(light.x, light.y, light.radius, 0, Math.PI * 2);
      mCtx.fill();

      mCtx.restore();
    }

    mCtx.restore();

    // 3. Blit offscreen mask onto target canvas with requested fog opacity
    outCtx.save();
    outCtx.setTransform(1, 0, 0, 1, 0, 0);
    outCtx.clearRect(0, 0, bufW, bufH);
    outCtx.globalAlpha = Math.max(0, Math.min(1, options.fogOpacity));
    outCtx.drawImage(this.maskCanvas, 0, 0);
    outCtx.restore();
  }

  /**
   * Renders colored freehand/line marks in crisp HiDPI viewport screen-space,
   * layered above the map images and beneath the lighting/darkness mask.
   */
  renderDrawings(
    drawingsCanvas: HTMLCanvasElement,
    scene: SceneData,
    options: DrawingsRenderOptions
  ): void {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cssW = Math.max(1, Math.round(options.viewportWidth));
    const cssH = Math.max(1, Math.round(options.viewportHeight));
    const bufW = Math.round(cssW * dpr);
    const bufH = Math.round(cssH * dpr);

    if (drawingsCanvas.width !== bufW || drawingsCanvas.height !== bufH) {
      drawingsCanvas.width = bufW;
      drawingsCanvas.height = bufH;
    }

    const ctx = drawingsCanvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    const allStrokes: readonly DrawingStroke[] = options.draftStroke
      ? [...scene.strokes, options.draftStroke]
      : scene.strokes;

    if (allStrokes.length === 0) {
      ctx.restore();
      return;
    }

    const { panX, panY, zoom } = options.viewport;
    ctx.translate(cssW / 2 + panX, cssH / 2 + panY);
    ctx.scale(zoom, zoom);

    for (const stroke of allStrokes) {
      drawStrokePath(ctx, stroke, stroke.color, stroke.width);
    }

    ctx.restore();
  }

  /**
   * Renders a crisp targeting crosshair on Screen B ONLY over lights actively being dragged,
   * making it effortless to center lights on physical miniatures or exact tiles.
   */
  renderDisplayDragIndicators(
    indicatorCanvas: HTMLCanvasElement,
    scene: SceneData,
    options: DisplayDragIndicatorOptions
  ): void {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cssW = Math.max(1, Math.round(options.viewportWidth));
    const cssH = Math.max(1, Math.round(options.viewportHeight));
    const bufW = Math.round(cssW * dpr);
    const bufH = Math.round(cssH * dpr);

    if (indicatorCanvas.width !== bufW || indicatorCanvas.height !== bufH) {
      indicatorCanvas.width = bufW;
      indicatorCanvas.height = bufH;
    }

    const ctx = indicatorCanvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    if (options.lightIds.length === 0 || options.alpha <= 0.01) {
      ctx.restore();
      return;
    }

    const idSet = new Set(options.lightIds);
    const { panX, panY, zoom } = options.viewport;
    ctx.globalAlpha = Math.max(0, Math.min(1, options.alpha));

    for (const light of scene.lights) {
      if (!idSet.has(light.id)) continue;
      const lx = cssW / 2 + panX + light.x * zoom;
      const ly = cssH / 2 + panY + light.y * zoom;

      const drawCross = (strokeStyle: string, lineWidth: number) => {
        ctx.strokeStyle = strokeStyle;
        ctx.lineWidth = lineWidth;
        ctx.lineCap = 'round';

        // Outer target ring
        ctx.beginPath();
        ctx.arc(lx, ly, 15, 0, Math.PI * 2);
        ctx.stroke();

        // 4 cardinal crosshair ticks leaving a clear center window
        ctx.beginPath();
        ctx.moveTo(lx - 24, ly);
        ctx.lineTo(lx - 7, ly);
        ctx.moveTo(lx + 7, ly);
        ctx.lineTo(lx + 24, ly);
        ctx.moveTo(lx, ly - 24);
        ctx.lineTo(lx, ly - 7);
        ctx.moveTo(lx, ly + 7);
        ctx.lineTo(lx, ly + 24);
        ctx.stroke();
      };

      // High-contrast dark halo + crisp warm-white crosshair
      drawCross('rgba(0, 0, 0, 0.78)', 4);
      drawCross('#fef08a', 1.75);

      // Exact center pinpoint
      ctx.fillStyle = '#000000';
      ctx.beginPath();
      ctx.arc(lx, ly, 3.2, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(lx, ly, 1.8, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  /**
   * Renders crisp HiDPI screen-space editor overlays across the entire viewport:
   * image selection frames & corner resize handles, walls, doors, light markers,
   * draft lines, snap rings, and the marquee multi-selection rectangle.
   */
  renderEditorOverlay(
    overlayCanvas: HTMLCanvasElement,
    scene: SceneData,
    state: EditorOverlayState
  ): void {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cssW = Math.max(1, Math.round(state.viewportWidth));
    const cssH = Math.max(1, Math.round(state.viewportHeight));
    const bufW = Math.round(cssW * dpr);
    const bufH = Math.round(cssH * dpr);

    if (overlayCanvas.width !== bufW || overlayCanvas.height !== bufH) {
      overlayCanvas.width = bufW;
      overlayCanvas.height = bufH;
    }

    const ctx = overlayCanvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    const { panX, panY, zoom } = state.viewport;
    const toScreenX = (wx: number) => cssW / 2 + panX + wx * zoom;
    const toScreenY = (wy: number) => cssH / 2 + panY + wy * zoom;

    const selectedImages = new Set(state.selection.imageIds);
    const selectedSegments = new Set(state.selection.segmentIds);
    const selectedLights = new Set(state.selection.lightIds);
    const selectedStrokes = new Set(state.selection.strokeIds);
    const singleSelected = getSingleSelectedItem(state.selection);

    // 0. Selected / hovered drawing stroke highlights
    for (const stroke of scene.strokes) {
      const isSelected = selectedStrokes.has(stroke.id);
      const isHovered = state.hoveredStrokeId === stroke.id;
      if (!isSelected && !isHovered) continue;
      ctx.save();
      ctx.translate(cssW / 2 + panX, cssH / 2 + panY);
      ctx.scale(zoom, zoom);
      drawStrokePath(
        ctx,
        stroke,
        isSelected ? 'rgba(255, 255, 255, 0.85)' : 'rgba(255, 255, 255, 0.4)',
        stroke.width + 4 / Math.max(0.25, zoom)
      );
      drawStrokePath(ctx, stroke, stroke.color, stroke.width);
      ctx.restore();
    }

    // 1. Image selection frames & 4-corner resize handles
    for (const img of scene.images) {
      const isSelected = selectedImages.has(img.id);
      const isHovered = state.hoveredImageId === img.id && !img.locked;
      if (!isSelected && !isHovered) continue;

      const sx = toScreenX(img.x);
      const sy = toScreenY(img.y);
      const sw = img.width * zoom;
      const sh = img.height * zoom;

      ctx.save();
      ctx.strokeStyle = isSelected
        ? img.locked
          ? 'rgba(245, 158, 11, 0.7)'
          : 'rgba(255, 255, 255, 0.85)'
        : 'rgba(255, 255, 255, 0.25)';
      ctx.lineWidth = isSelected ? 1.5 : 1;
      if (!isSelected || img.locked) ctx.setLineDash([4, 4]);
      ctx.strokeRect(sx, sy, sw, sh);
      ctx.setLineDash([]);

      if (isSelected && !img.locked) {
        const corners = getImageCornerPositions(img);
        for (const corner of ['nw', 'ne', 'se', 'sw'] as const) {
          const pt = corners[corner];
          const hx = toScreenX(pt.x);
          const hy = toScreenY(pt.y);
          const hovered =
            state.hoveredResizeHandle?.imageId === img.id &&
            state.hoveredResizeHandle.corner === corner;
          const sz = hovered ? 9 : 7.5;
          ctx.fillStyle = hovered ? '#ffffff' : '#15161a';
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.6;
          ctx.fillRect(hx - sz / 2, hy - sz / 2, sz, sz);
          ctx.strokeRect(hx - sz / 2, hy - sz / 2, sz, sz);
        }
      }
      ctx.restore();
    }

    // 2. Segments (walls & doors)
    for (const seg of scene.segments) {
      const isSelected = selectedSegments.has(seg.id);
      const isHovered = state.hoveredSegmentId === seg.id;
      const x1 = toScreenX(seg.x1);
      const y1 = toScreenY(seg.y1);
      const x2 = toScreenX(seg.x2);
      const y2 = toScreenY(seg.y2);

      ctx.save();
      ctx.lineCap = 'round';

      if (seg.kind === 'wall') {
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.65)';
        ctx.lineWidth = isSelected ? 5 : 3.8;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();

        ctx.strokeStyle = isSelected
          ? '#ffffff'
          : isHovered
            ? '#bae6fd'
            : 'rgba(125, 211, 252, 0.78)';
        ctx.lineWidth = isSelected ? 2.4 : 1.75;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      } else {
        const dx = x2 - x1;
        const dy = y2 - y1;
        const len = Math.hypot(dx, dy) || 1;
        const nx = -dy / len;
        const ny = dx / len;

        ctx.strokeStyle = 'rgba(0, 0, 0, 0.7)';
        ctx.lineWidth = isSelected ? 6 : 5;
        if (seg.open) ctx.setLineDash([6, 5]);
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();

        ctx.strokeStyle = seg.open
          ? isSelected || isHovered
            ? '#6ee7b7'
            : '#34d399'
          : isSelected || isHovered
            ? '#fcd34d'
            : '#f59e0b';
        ctx.lineWidth = isSelected ? 3.2 : 2.6;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
        ctx.setLineDash([]);

        const tick = 5;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(x1 - nx * tick, y1 - ny * tick);
        ctx.lineTo(x1 + nx * tick, y1 + ny * tick);
        ctx.moveTo(x2 - nx * tick, y2 - ny * tick);
        ctx.lineTo(x2 + nx * tick, y2 + ny * tick);
        ctx.stroke();

        const mx = (x1 + x2) / 2;
        const my = (y1 + y2) / 2;
        const d = isHovered || isSelected ? 5.5 : 4.5;
        ctx.beginPath();
        ctx.moveTo(mx, my - d);
        ctx.lineTo(mx + d, my);
        ctx.lineTo(mx, my + d);
        ctx.lineTo(mx - d, my);
        ctx.closePath();
        ctx.fillStyle = seg.open ? '#0c0d10' : '#f59e0b';
        ctx.fill();
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = seg.open ? '#34d399' : '#0c0d10';
        ctx.stroke();
      }

      if (isSelected || isHovered) {
        const endpoints: Array<{ x: number; y: number; end: 'start' | 'end' }> = [
          { x: x1, y: y1, end: 'start' },
          { x: x2, y: y2, end: 'end' },
        ];
        for (const ep of endpoints) {
          const epHover =
            state.hoveredEndpoint?.segmentId === seg.id && state.hoveredEndpoint.end === ep.end;
          ctx.fillStyle = epHover ? '#ffffff' : '#15161a';
          ctx.strokeStyle = seg.kind === 'door' ? '#fcd34d' : '#ffffff';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.arc(ep.x, ep.y, epHover ? 5.2 : 4, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      } else {
        ctx.fillStyle = seg.kind === 'door' ? '#f59e0b' : 'rgba(186, 230, 253, 0.7)';
        ctx.beginPath();
        ctx.arc(x1, y1, 1.8, 0, Math.PI * 2);
        ctx.arc(x2, y2, 1.8, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();
    }

    // 3. Draft segment
    if (state.draftLine) {
      const sx1 = toScreenX(state.draftLine.start.x);
      const sy1 = toScreenY(state.draftLine.start.y);
      const sx2 = toScreenX(state.draftLine.end.x);
      const sy2 = toScreenY(state.draftLine.end.y);
      ctx.save();
      ctx.strokeStyle = state.draftLine.kind === 'door' ? '#fcd34d' : '#e0f2fe';
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(sx1, sy1);
      ctx.lineTo(sx2, sy2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(sx1, sy1, 3.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 4. Lights
    for (const light of scene.lights) {
      const isSelected = selectedLights.has(light.id);
      const isHovered = state.hoveredLightId === light.id;
      const lx = toScreenX(light.x);
      const ly = toScreenY(light.y);
      const lr = light.radius * zoom;

      ctx.save();

      if (isSelected || state.showLightRadii) {
        ctx.strokeStyle = isSelected
          ? 'rgba(255, 255, 255, 0.55)'
          : 'rgba(255, 255, 255, 0.14)';
        ctx.lineWidth = isSelected ? 1.3 : 1;
        ctx.setLineDash(light.gradient ? [5, 5] : []);
        ctx.beginPath();
        ctx.arc(lx, ly, lr, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);

        if (singleSelected?.type === 'light' && singleSelected.id === light.id) {
          const hx = lx + lr;
          const hy = ly;
          ctx.fillStyle = state.hoveredRadiusHandle ? '#ffffff' : '#15161a';
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.arc(hx, hy, state.hoveredRadiusHandle ? 5.8 : 4.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      }

      const r = isSelected || isHovered ? 8.5 : 7;
      ctx.fillStyle = light.enabled ? 'rgba(254, 240, 138, 0.16)' : 'rgba(148, 163, 184, 0.12)';
      ctx.beginPath();
      ctx.arc(lx, ly, r * 1.7, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = light.enabled ? '#fde047' : '#64748b';
      ctx.strokeStyle = isSelected ? '#ffffff' : 'rgba(11, 12, 15, 0.9)';
      ctx.lineWidth = isSelected ? 2.2 : 1.6;
      ctx.beginPath();
      ctx.arc(lx, ly, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = light.enabled ? '#ffffff' : '#cbd5e1';
      ctx.beginPath();
      ctx.arc(lx, ly, r * 0.36, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
    }

    // 5. Snap indicator
    if (state.snapIndicator) {
      const sx = toScreenX(state.snapIndicator.point.x);
      const sy = toScreenY(state.snapIndicator.point.y);
      ctx.save();
      ctx.strokeStyle =
        state.snapIndicator.kind === 'vertex' ? '#ffffff' : 'rgba(255, 255, 255, 0.55)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(sx, sy, 7.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // 6. Marquee selection box
    if (state.marqueeRect) {
      const mx = toScreenX(state.marqueeRect.x);
      const my = toScreenY(state.marqueeRect.y);
      const mw = state.marqueeRect.width * zoom;
      const mh = state.marqueeRect.height * zoom;
      ctx.save();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
      ctx.lineWidth = 1.2;
      ctx.fillRect(mx, my, mw, mh);
      ctx.strokeRect(mx, my, mw, mh);
      ctx.restore();
    }

    ctx.restore();
  }
}

function drawStrokePath(
  ctx: CanvasRenderingContext2D,
  stroke: DrawingStroke,
  color: string,
  width: number
): void {
  const pts = stroke.points;
  if (pts.length === 0) return;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (pts.length === 1) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(pts[0].x, pts[0].y, Math.max(1.5, width / 2), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);

  if (pts.length === 2) {
    ctx.lineTo(pts[1].x, pts[1].y);
  } else {
    for (let i = 1; i < pts.length - 1; i++) {
      const midX = (pts[i].x + pts[i + 1].x) / 2;
      const midY = (pts[i].y + pts[i + 1].y) / 2;
      ctx.quadraticCurveTo(pts[i].x, pts[i].y, midX, midY);
    }
    const last = pts[pts.length - 1];
    ctx.lineTo(last.x, last.y);
  }

  ctx.stroke();
  ctx.restore();
}
