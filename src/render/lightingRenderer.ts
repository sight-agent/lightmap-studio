import { computeVisibilityPolygon } from '../core/visibility';
import type { Point, SceneData, SelectionTarget } from '../core/types';

export interface LightingRenderOptions {
  /** Darkness opacity outside illuminated areas: 1.0 for Window B (pure black), ~0.55 for Window A */
  fogOpacity: number;
}

export interface EditorOverlayState {
  selection: SelectionTarget;
  hoveredSegmentId: string | null;
  hoveredLightId: string | null;
  hoveredEndpoint: { segmentId: string; end: 'start' | 'end' } | null;
  hoveredRadiusHandle: boolean;
  /** In-progress drawing line (start point -> current snapped cursor) */
  draftLine: { start: Point; end: Point; kind: 'wall' | 'door' } | null;
  /** Snap indicator ring */
  snapIndicator: { point: Point; kind: 'vertex' | 'grid' } | null;
  /** Current viewport zoom so handles & strokes stay visually crisp regardless of zoom */
  zoom: number;
  showLightRadii: boolean;
}

/**
 * Renders the real-time darkness + visibility mask for all enabled lights in `scene`.
 * Works identically for Window A (semi-transparent fog) and Window B (100% opaque darkness).
 *
 * By keeping this canvas layered directly over an `<img>` element, animated GIFs play at full
 * native frame rate underneath with zero manual frame decoding.
 */
export class LightingRenderer {
  private maskCanvas: HTMLCanvasElement;
  private maskCtx: CanvasRenderingContext2D;

  constructor() {
    this.maskCanvas = document.createElement('canvas');
    const ctx = this.maskCanvas.getContext('2d');
    if (!ctx) {
      throw new Error('Impossibile inizializzare il contesto Canvas 2D.');
    }
    this.maskCtx = ctx;
  }

  renderLightingMask(
    targetCanvas: HTMLCanvasElement,
    scene: SceneData,
    options: LightingRenderOptions
  ): void {
    const width = Math.max(1, Math.round(scene.imageWidth));
    const height = Math.max(1, Math.round(scene.imageHeight));

    if (targetCanvas.width !== width || targetCanvas.height !== height) {
      targetCanvas.width = width;
      targetCanvas.height = height;
    }
    if (this.maskCanvas.width !== width || this.maskCanvas.height !== height) {
      this.maskCanvas.width = width;
      this.maskCanvas.height = height;
    }

    const outCtx = targetCanvas.getContext('2d');
    if (!outCtx) return;

    const mCtx = this.maskCtx;

    // 1. Fill offscreen mask completely with opaque black darkness
    mCtx.save();
    mCtx.globalCompositeOperation = 'source-over';
    mCtx.clearRect(0, 0, width, height);
    mCtx.fillStyle = '#000000';
    mCtx.fillRect(0, 0, width, height);

    // 2. Carve out each enabled light's visibility polygon
    for (const light of scene.lights) {
      if (!light.enabled || light.radius <= 0) continue;

      const poly = computeVisibilityPolygon(
        { x: light.x, y: light.y },
        light.radius,
        scene.segments
      );
      if (poly.length < 3) continue;

      mCtx.save();

      // Clip to exact visibility polygon so light NEVER crosses active walls or closed doors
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

    // 3. Blit offscreen mask onto visible target canvas with requested fog opacity
    outCtx.save();
    outCtx.clearRect(0, 0, width, height);
    outCtx.globalAlpha = Math.max(0, Math.min(1, options.fogOpacity));
    outCtx.drawImage(this.maskCanvas, 0, 0);
    outCtx.restore();
  }

  /**
   * Renders Window A interactive overlays: walls, open/closed doors, light markers,
   * selection rings, radius handle, draft segment preview, and snap indicator.
   */
  renderEditorOverlay(
    overlayCanvas: HTMLCanvasElement,
    scene: SceneData,
    state: EditorOverlayState
  ): void {
    const width = Math.max(1, Math.round(scene.imageWidth));
    const height = Math.max(1, Math.round(scene.imageHeight));

    if (overlayCanvas.width !== width || overlayCanvas.height !== height) {
      overlayCanvas.width = width;
      overlayCanvas.height = height;
    }

    const ctx = overlayCanvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, width, height);

    const invZ = 1 / Math.max(0.25, Math.min(4, state.zoom));

    // 1. Draw segments (walls and doors)
    for (const seg of scene.segments) {
      const isSelected = state.selection?.type === 'segment' && state.selection.id === seg.id;
      const isHovered = state.hoveredSegmentId === seg.id;

      ctx.save();
      ctx.lineCap = 'round';

      if (seg.kind === 'wall') {
        // Dark casing for contrast against any map
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.75)';
        ctx.lineWidth = (isSelected ? 7.5 : 5.5) * invZ;
        ctx.beginPath();
        ctx.moveTo(seg.x1, seg.y1);
        ctx.lineTo(seg.x2, seg.y2);
        ctx.stroke();

        ctx.strokeStyle = isSelected ? '#60a5fa' : isHovered ? '#93c5fd' : '#38bdf8';
        ctx.lineWidth = (isSelected ? 4 : 2.8) * invZ;
        ctx.beginPath();
        ctx.moveTo(seg.x1, seg.y1);
        ctx.lineTo(seg.x2, seg.y2);
        ctx.stroke();
      } else {
        // Door: amber solid when closed (blocking light), green dashed when open (allowing light)
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.8)';
        ctx.lineWidth = (isSelected ? 9 : 7) * invZ;
        if (seg.open) ctx.setLineDash([8 * invZ, 6 * invZ]);
        ctx.beginPath();
        ctx.moveTo(seg.x1, seg.y1);
        ctx.lineTo(seg.x2, seg.y2);
        ctx.stroke();

        ctx.strokeStyle = seg.open
          ? isHovered || isSelected
            ? '#4ade80'
            : '#22c55e'
          : isHovered || isSelected
            ? '#fbbf24'
            : '#f59e0b';
        ctx.lineWidth = (isSelected ? 5 : 4) * invZ;
        ctx.beginPath();
        ctx.moveTo(seg.x1, seg.y1);
        ctx.lineTo(seg.x2, seg.y2);
        ctx.stroke();
        ctx.setLineDash([]);

        // Midpoint interactive badge showing door status (click to toggle)
        const mx = (seg.x1 + seg.x2) / 2;
        const my = (seg.y1 + seg.y2) / 2;
        const badgeR = (isHovered || isSelected ? 11 : 9) * invZ;
        ctx.fillStyle = seg.open ? '#14532d' : '#78350f';
        ctx.strokeStyle = seg.open ? '#4ade80' : '#fbbf24';
        ctx.lineWidth = 2 * invZ;
        ctx.beginPath();
        ctx.arc(mx, my, badgeR, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        // Crisp icon inside badge: open ring or closed lock bar
        ctx.fillStyle = '#ffffff';
        if (seg.open) {
          ctx.beginPath();
          ctx.arc(mx, my, 3.2 * invZ, 0, Math.PI * 2);
          ctx.stroke();
        } else {
          ctx.fillRect(mx - 4 * invZ, my - 2 * invZ, 8 * invZ, 4 * invZ);
        }
      }

      // Draw endpoint handles for selected or hovered segment
      if (isSelected || isHovered) {
        const endpoints: Array<{ x: number; y: number; end: 'start' | 'end' }> = [
          { x: seg.x1, y: seg.y1, end: 'start' },
          { x: seg.x2, y: seg.y2, end: 'end' },
        ];
        for (const ep of endpoints) {
          const epHover =
            state.hoveredEndpoint?.segmentId === seg.id && state.hoveredEndpoint.end === ep.end;
          ctx.fillStyle = epHover ? '#ffffff' : '#0f172a';
          ctx.strokeStyle = seg.kind === 'door' ? '#fbbf24' : '#38bdf8';
          ctx.lineWidth = 2 * invZ;
          ctx.beginPath();
          ctx.arc(ep.x, ep.y, (epHover ? 6.5 : 5) * invZ, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      } else {
        // Subtle vertex dots for visual alignment
        ctx.fillStyle = seg.kind === 'door' ? '#fbbf24' : '#7dd3fc';
        ctx.beginPath();
        ctx.arc(seg.x1, seg.y1, 2.5 * invZ, 0, Math.PI * 2);
        ctx.arc(seg.x2, seg.y2, 2.5 * invZ, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();
    }

    // 2. Draw draft segment being placed (chained walls / doors)
    if (state.draftLine) {
      const { start, end, kind } = state.draftLine;
      ctx.save();
      ctx.strokeStyle = kind === 'door' ? '#fbbf24' : '#38bdf8';
      ctx.lineWidth = 3 * invZ;
      ctx.setLineDash([7 * invZ, 5 * invZ]);
      ctx.beginPath();
      ctx.moveTo(start.x, start.y);
      ctx.lineTo(end.x, end.y);
      ctx.stroke();

      ctx.setLineDash([]);
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(start.x, start.y, 4.5 * invZ, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 3. Draw light sources & selection radius rings
    for (const light of scene.lights) {
      const isSelected = state.selection?.type === 'light' && state.selection.id === light.id;
      const isHovered = state.hoveredLightId === light.id;

      ctx.save();

      // Radius ring for selected light or when showLightRadii is active
      if (isSelected || state.showLightRadii) {
        ctx.strokeStyle = isSelected
          ? light.gradient
            ? 'rgba(253, 224, 71, 0.7)'
            : 'rgba(56, 189, 248, 0.85)'
          : 'rgba(253, 224, 71, 0.22)';
        ctx.lineWidth = (isSelected ? 1.8 : 1) * invZ;
        ctx.setLineDash(light.gradient ? [6 * invZ, 6 * invZ] : []);
        ctx.beginPath();
        ctx.arc(light.x, light.y, light.radius, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);

        // Interactive radius drag handle at East point of selected light
        if (isSelected) {
          const hx = light.x + light.radius;
          const hy = light.y;
          ctx.fillStyle = state.hoveredRadiusHandle ? '#ffffff' : '#fde047';
          ctx.strokeStyle = '#0f172a';
          ctx.lineWidth = 2 * invZ;
          ctx.beginPath();
          ctx.arc(hx, hy, (state.hoveredRadiusHandle ? 7.5 : 6) * invZ, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      }

      // Outer halo
      const bulbR = (isSelected || isHovered ? 12 : 10) * invZ;
      ctx.fillStyle = light.enabled ? 'rgba(250, 204, 21, 0.25)' : 'rgba(148, 163, 184, 0.2)';
      ctx.beginPath();
      ctx.arc(light.x, light.y, bulbR * 1.55, 0, Math.PI * 2);
      ctx.fill();

      // Bulb body
      ctx.fillStyle = light.enabled ? '#facc15' : '#64748b';
      ctx.strokeStyle = isSelected ? '#ffffff' : '#0f172a';
      ctx.lineWidth = (isSelected ? 3 : 2) * invZ;
      ctx.beginPath();
      ctx.arc(light.x, light.y, bulbR, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Core highlight
      ctx.fillStyle = light.enabled ? '#fef9c3' : '#cbd5e1';
      ctx.beginPath();
      ctx.arc(light.x, light.y, bulbR * 0.42, 0, Math.PI * 2);
      ctx.fill();

      // Label tag when selected or hovered
      if ((isSelected || isHovered) && light.label) {
        const fontSize = Math.round(12 * invZ);
        ctx.font = `600 ${fontSize}px system-ui, -apple-system, sans-serif`;
        const text = `${light.label} (${Math.round(light.radius)}px)`;
        const metrics = ctx.measureText(text);
        const padX = 6 * invZ;
        const padY = 4 * invZ;
        const bx = light.x - metrics.width / 2 - padX;
        const by = light.y - bulbR - fontSize - padY * 2 - 4 * invZ;
        ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
        ctx.fillRect(bx, by, metrics.width + padX * 2, fontSize + padY * 2);
        ctx.fillStyle = '#f8fafc';
        ctx.fillText(text, bx + padX, by + fontSize + padY * 0.6);
      }

      ctx.restore();
    }

    // 4. Snap indicator ring
    if (state.snapIndicator) {
      const { point, kind } = state.snapIndicator;
      ctx.save();
      ctx.strokeStyle = kind === 'vertex' ? '#22d3ee' : '#a78bfa';
      ctx.lineWidth = 2.2 * invZ;
      ctx.beginPath();
      ctx.arc(point.x, point.y, 9 * invZ, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }
}
