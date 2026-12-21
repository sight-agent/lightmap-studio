import { computeSceneImageBounds } from '../core/geometry';
import { createEmptyScene } from '../core/serialization';
import type {
  DisplaySyncSettings,
  DrawingStroke,
  SceneData,
  SyncImagePayload,
  SyncMessage,
  ViewportTransform,
} from '../core/types';
import { LightingRenderer } from '../render/lightingRenderer';
import { WindowSyncChannel } from '../sync/windowSync';
import { ICONS } from './icons';

/**
 * Window B (Display):
 * Pure real-time illuminated output supporting multi-image/GIF collages,
 * colored marks clipped beneath the darkness mask, and an ephemeral drag crosshair
 * whenever a light is actively being positioned in Window A.
 */
export class DisplayApp {
  private root: HTMLElement;
  private sync: WindowSyncChannel;
  private renderer: LightingRenderer;

  private scene: SceneData = createEmptyScene();
  private imageUrls = new Map<string, string>();
  private hasReceivedState = false;

  private viewport: ViewportTransform = { panX: 0, panY: 0, zoom: 1 };
  private syncSettings: DisplaySyncSettings = {
    syncViewport: false,
    viewport: null,
    showDragCrosshair: true,
  };

  private draftStroke: DrawingStroke | null = null;
  private activeDragLightIds: string[] = [];
  private dragIndicatorAlpha = 0;
  private fadeRafId: number | null = null;

  private stageContainer!: HTMLDivElement;
  private worldStage!: HTMLDivElement;
  private imagesLayer!: HTMLDivElement;
  private drawingsCanvas!: HTMLCanvasElement;
  private lightCanvas!: HTMLCanvasElement;
  private indicatorCanvas!: HTMLCanvasElement;
  private emptyBanner!: HTMLDivElement;
  private controlsBar!: HTMLDivElement;
  private zoomLabel!: HTMLButtonElement;

  private isPanning = false;
  private panStartX = 0;
  private panStartY = 0;
  private panOriginX = 0;
  private panOriginY = 0;

  private readyIntervalId: number | null = null;
  private hideControlsTimer: number | null = null;

  constructor(root: HTMLElement) {
    this.root = root;
    this.sync = new WindowSyncChannel();
    this.renderer = new LightingRenderer();
  }

  mount(): void {
    document.title = 'LightMap — Display';
    document.body.classList.add('mode-display');

    this.root.innerHTML = `
      <div class="display-root" data-testid="display-root">
        <div class="display-stage-viewport" id="display-viewport">
          <div class="world-stage" id="display-world-stage" style="display: none;">
            <div class="images-layer" id="display-images-layer"></div>
          </div>
          <canvas id="display-drawings-canvas" class="drawings-canvas" style="display: none;"></canvas>
          <canvas id="display-lighting-canvas" class="lighting-canvas" style="display: none;"></canvas>
          <canvas id="display-indicator-canvas" class="indicator-canvas" data-dragging-lights="0" style="display: none;"></canvas>
          <div class="display-empty" id="display-empty">
            <div class="display-empty-card">
              <div class="pulse-dot"></div>
              <span>Waiting for editor…</span>
            </div>
          </div>
        </div>
        <div class="display-hud" id="display-hud">
          <button type="button" class="icon-btn compact" id="btn-disp-zoom-out" title="Zoom out (-)">${ICONS.minus}</button>
          <button type="button" class="icon-btn compact zoom-btn-text" id="btn-disp-fit" title="Fit (0)">100%</button>
          <button type="button" class="icon-btn compact" id="btn-disp-zoom-in" title="Zoom in (+)">${ICONS.plus}</button>
          <div class="hud-sep"></div>
          <button type="button" class="icon-btn compact" id="btn-disp-fullscreen" title="Fullscreen (F)">${ICONS.maximize}</button>
        </div>
      </div>
    `;

    this.stageContainer = this.root.querySelector('#display-viewport') as HTMLDivElement;
    this.worldStage = this.root.querySelector('#display-world-stage') as HTMLDivElement;
    this.imagesLayer = this.root.querySelector('#display-images-layer') as HTMLDivElement;
    this.drawingsCanvas = this.root.querySelector('#display-drawings-canvas') as HTMLCanvasElement;
    this.lightCanvas = this.root.querySelector('#display-lighting-canvas') as HTMLCanvasElement;
    this.indicatorCanvas = this.root.querySelector('#display-indicator-canvas') as HTMLCanvasElement;
    this.emptyBanner = this.root.querySelector('#display-empty') as HTMLDivElement;
    this.controlsBar = this.root.querySelector('#display-hud') as HTMLDivElement;
    this.zoomLabel = this.root.querySelector('#btn-disp-fit') as HTMLButtonElement;

    this.bindEvents();
    this.bindSync();

    this.sync.send({ type: 'DISPLAY_READY' });
    this.readyIntervalId = window.setInterval(() => {
      if (!this.hasReceivedState) {
        this.sync.send({ type: 'DISPLAY_READY' });
      }
    }, 600);
  }

  private bindSync(): void {
    this.sync.onMessage((msg: SyncMessage) => {
      switch (msg.type) {
        case 'EDITOR_PING':
          this.sync.send({ type: 'DISPLAY_PONG' });
          break;

        case 'FULL_STATE': {
          this.hasReceivedState = true;
          this.scene = msg.scene;
          this.syncSettings = {
            syncViewport: msg.displaySync.syncViewport,
            viewport: msg.displaySync.viewport,
            showDragCrosshair: msg.displaySync.showDragCrosshair ?? true,
          };
          this.replaceImageBlobs(msg.imageBlobs);

          this.worldStage.style.display = 'block';
          this.drawingsCanvas.style.display = 'block';
          this.lightCanvas.style.display = 'block';
          this.indicatorCanvas.style.display = 'block';
          this.emptyBanner.style.display = 'none';
          this.syncImageDom();

          if (this.syncSettings.syncViewport && this.syncSettings.viewport) {
            this.viewport = { ...this.syncSettings.viewport };
            this.applyTransform();
          } else {
            this.fitToScreen();
          }

          this.renderAll();
          this.sync.send({ type: 'DISPLAY_PONG' });
          break;
        }

        case 'IMAGES_UPDATE': {
          this.scene = msg.scene;
          this.replaceImageBlobs(msg.imageBlobs);
          this.syncImageDom();
          this.renderAll();
          break;
        }

        case 'SCENE_UPDATE': {
          this.scene = msg.scene;
          this.syncImageDom();
          this.renderAll();
          break;
        }

        case 'DRAFT_STROKE_UPDATE': {
          this.draftStroke = msg.stroke;
          this.renderDrawingsOnly();
          break;
        }

        case 'ACTIVE_DRAG_LIGHTS': {
          this.handleActiveDragLights(msg.lightIds);
          break;
        }

        case 'VIEWPORT_UPDATE': {
          this.syncSettings = {
            syncViewport: msg.displaySync.syncViewport,
            viewport: msg.displaySync.viewport,
            showDragCrosshair: msg.displaySync.showDragCrosshair ?? true,
          };
          if (!this.syncSettings.showDragCrosshair) {
            this.clearDragIndicatorImmediate();
          }
          if (this.syncSettings.syncViewport && this.syncSettings.viewport) {
            this.viewport = { ...this.syncSettings.viewport };
            this.applyTransform();
          }
          break;
        }

        case 'FIT_DISPLAY':
          this.fitToScreen();
          break;
      }
    });
  }

  private handleActiveDragLights(lightIds: string[]): void {
    if (!this.syncSettings.showDragCrosshair) {
      this.clearDragIndicatorImmediate();
      return;
    }

    if (this.fadeRafId !== null) {
      cancelAnimationFrame(this.fadeRafId);
      this.fadeRafId = null;
    }

    if (lightIds.length > 0) {
      this.activeDragLightIds = lightIds;
      this.dragIndicatorAlpha = 1;
      this.indicatorCanvas.dataset.draggingLights = String(lightIds.length);
      this.renderIndicatorsOnly();
    } else if (this.activeDragLightIds.length > 0) {
      this.indicatorCanvas.dataset.draggingLights = '0';
      const startTime = performance.now();
      const durationMs = 200;
      const startAlpha = this.dragIndicatorAlpha;

      const step = (now: number) => {
        const elapsed = now - startTime;
        const progress = Math.min(1, elapsed / durationMs);
        this.dragIndicatorAlpha = startAlpha * (1 - progress);
        if (progress < 1) {
          this.renderIndicatorsOnly();
          this.fadeRafId = requestAnimationFrame(step);
        } else {
          this.fadeRafId = null;
          this.activeDragLightIds = [];
          this.dragIndicatorAlpha = 0;
          this.renderIndicatorsOnly();
        }
      };
      this.fadeRafId = requestAnimationFrame(step);
    } else {
      this.indicatorCanvas.dataset.draggingLights = '0';
    }
  }

  private clearDragIndicatorImmediate(): void {
    if (this.fadeRafId !== null) {
      cancelAnimationFrame(this.fadeRafId);
      this.fadeRafId = null;
    }
    this.activeDragLightIds = [];
    this.dragIndicatorAlpha = 0;
    this.indicatorCanvas.dataset.draggingLights = '0';
    this.renderIndicatorsOnly();
  }

  private replaceImageBlobs(payloads: SyncImagePayload[]): void {
    const incomingIds = new Set(payloads.map((p) => p.id));

    for (const [id, url] of this.imageUrls.entries()) {
      if (!incomingIds.has(id)) {
        URL.revokeObjectURL(url);
        this.imageUrls.delete(id);
      }
    }

    for (const item of payloads) {
      if (!this.imageUrls.has(item.id)) {
        this.imageUrls.set(item.id, URL.createObjectURL(item.blob));
      }
    }
  }

  private clearAllImages(): void {
    for (const url of this.imageUrls.values()) {
      URL.revokeObjectURL(url);
    }
    this.imageUrls.clear();
    this.imagesLayer.innerHTML = '';
  }

  private syncImageDom(): void {
    const existing = new Map<string, HTMLImageElement>();
    this.imagesLayer.querySelectorAll<HTMLImageElement>('img[data-img-id]').forEach((el) => {
      existing.set(el.dataset.imgId!, el);
    });

    const activeIds = new Set<string>();
    this.scene.images.forEach((item, index) => {
      const url = this.imageUrls.get(item.id);
      if (!url) return;
      activeIds.add(item.id);

      let el = existing.get(item.id);
      if (!el) {
        el = document.createElement('img');
        el.className = 'collage-image';
        el.dataset.imgId = item.id;
        el.alt = '';
        el.draggable = false;
        el.src = url;
        this.imagesLayer.appendChild(el);
      } else if (el.src !== url) {
        el.src = url;
      }

      el.style.left = `${item.x}px`;
      el.style.top = `${item.y}px`;
      el.style.width = `${item.width}px`;
      el.style.height = `${item.height}px`;
      el.style.opacity = String(item.opacity);
      el.style.zIndex = String(index + 1);
    });

    for (const [id, el] of existing.entries()) {
      if (!activeIds.has(id)) {
        el.remove();
      }
    }
  }

  private bindEvents(): void {
    const showHud = () => {
      this.controlsBar.classList.add('visible');
      if (this.hideControlsTimer !== null) window.clearTimeout(this.hideControlsTimer);
      this.hideControlsTimer = window.setTimeout(() => {
        this.controlsBar.classList.remove('visible');
      }, 2000);
    };

    window.addEventListener('mousemove', showHud);
    showHud();

    window.addEventListener('resize', () => {
      if (this.hasReceivedState) {
        if (!this.syncSettings.syncViewport) {
          this.fitToScreen();
        } else {
          this.renderAll();
        }
      }
    });

    this.stageContainer.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.button !== 1) return;
      this.isPanning = true;
      this.panStartX = e.clientX;
      this.panStartY = e.clientY;
      this.panOriginX = this.viewport.panX;
      this.panOriginY = this.viewport.panY;
      this.stageContainer.setPointerCapture(e.pointerId);
    });

    this.stageContainer.addEventListener('pointermove', (e) => {
      if (!this.isPanning) return;
      this.viewport.panX = this.panOriginX + (e.clientX - this.panStartX);
      this.viewport.panY = this.panOriginY + (e.clientY - this.panStartY);
      this.applyTransform();
    });

    const endPan = () => {
      this.isPanning = false;
    };
    this.stageContainer.addEventListener('pointerup', endPan);
    this.stageContainer.addEventListener('pointercancel', endPan);

    this.stageContainer.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
        this.zoomBy(factor, e.clientX, e.clientY);
      },
      { passive: false }
    );

    this.root.querySelector('#btn-disp-zoom-in')?.addEventListener('click', () => this.zoomBy(1.2));
    this.root.querySelector('#btn-disp-zoom-out')?.addEventListener('click', () => this.zoomBy(1 / 1.2));
    this.root.querySelector('#btn-disp-fit')?.addEventListener('click', () => this.fitToScreen());
    this.root.querySelector('#btn-disp-fullscreen')?.addEventListener('click', () => {
      this.toggleFullscreen();
    });

    window.addEventListener('keydown', (e) => {
      if (e.key === 'f' || e.key === 'F') this.toggleFullscreen();
      else if (e.key === '0') this.fitToScreen();
      else if (e.key === '+' || e.key === '=') this.zoomBy(1.2);
      else if (e.key === '-') this.zoomBy(1 / 1.2);
    });

    window.addEventListener('beforeunload', () => {
      if (this.readyIntervalId !== null) window.clearInterval(this.readyIntervalId);
      if (this.fadeRafId !== null) cancelAnimationFrame(this.fadeRafId);
      this.clearAllImages();
      this.sync.close();
    });
  }

  private toggleFullscreen(): void {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  }

  private zoomBy(factor: number, clientX?: number, clientY?: number): void {
    const prevZoom = this.viewport.zoom;
    const nextZoom = Math.max(0.15, Math.min(8, prevZoom * factor));
    const rect = this.stageContainer.getBoundingClientRect();
    const cx = clientX !== undefined ? clientX - rect.left - rect.width / 2 : 0;
    const cy = clientY !== undefined ? clientY - rect.top - rect.height / 2 : 0;

    const ratio = nextZoom / prevZoom;
    this.viewport.panX = cx - (cx - this.viewport.panX) * ratio;
    this.viewport.panY = cy - (cy - this.viewport.panY) * ratio;
    this.viewport.zoom = nextZoom;
    this.applyTransform();
  }

  private fitToScreen(): void {
    const rect = this.stageContainer.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const bounds = computeSceneImageBounds(this.scene);
    const scaleX = rect.width / Math.max(1, bounds.width);
    const scaleY = rect.height / Math.max(1, bounds.height);
    const zoom = Math.min(scaleX, scaleY);
    const cx = bounds.x + bounds.width / 2;
    const cy = bounds.y + bounds.height / 2;
    this.viewport.zoom = zoom;
    this.viewport.panX = -cx * zoom;
    this.viewport.panY = -cy * zoom;
    this.applyTransform();
  }

  private applyTransform(): void {
    this.worldStage.style.transform = `translate(${this.viewport.panX}px, ${this.viewport.panY}px) scale(${this.viewport.zoom})`;
    this.zoomLabel.textContent = `${Math.round(this.viewport.zoom * 100)}%`;
    this.renderAll();
  }

  private renderAll(): void {
    if (!this.hasReceivedState) return;
    this.renderDrawingsOnly();
    this.renderLightingOnly();
    this.renderIndicatorsOnly();
  }

  private renderDrawingsOnly(): void {
    if (!this.hasReceivedState) return;
    const rect = this.stageContainer.getBoundingClientRect();
    this.renderer.renderDrawings(this.drawingsCanvas, this.scene, {
      viewport: this.viewport,
      viewportWidth: rect.width || window.innerWidth,
      viewportHeight: rect.height || window.innerHeight,
      draftStroke: this.draftStroke,
    });
  }

  private renderLightingOnly(): void {
    if (!this.hasReceivedState) return;
    const rect = this.stageContainer.getBoundingClientRect();
    this.renderer.renderLightingMask(this.lightCanvas, this.scene, {
      fogOpacity: 1.0,
      viewport: this.viewport,
      viewportWidth: rect.width || window.innerWidth,
      viewportHeight: rect.height || window.innerHeight,
      clipToImages: false,
    });
  }

  private renderIndicatorsOnly(): void {
    if (!this.hasReceivedState) return;
    const rect = this.stageContainer.getBoundingClientRect();
    this.renderer.renderDisplayDragIndicators(this.indicatorCanvas, this.scene, {
      lightIds: this.activeDragLightIds,
      alpha: this.dragIndicatorAlpha,
      viewport: this.viewport,
      viewportWidth: rect.width || window.innerWidth,
      viewportHeight: rect.height || window.innerHeight,
    });
  }
}
