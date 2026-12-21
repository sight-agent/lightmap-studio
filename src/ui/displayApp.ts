import { createEmptyScene } from '../core/serialization';
import type { DisplaySyncSettings, SceneData, SyncMessage, ViewportTransform } from '../core/types';
import { LightingRenderer } from '../render/lightingRenderer';
import { WindowSyncChannel } from '../sync/windowSync';

/**
 * Window B (Display / Player Screen):
 * Shows ONLY the loaded image/GIF and the real-time darkness/light visibility mask (100% opaque
 * darkness outside illuminated regions, with zero editor chrome).
 */
export class DisplayApp {
  private root: HTMLElement;
  private sync: WindowSyncChannel;
  private renderer: LightingRenderer;

  private scene: SceneData = createEmptyScene();
  private imageObjectUrl: string | null = null;
  private hasReceivedState = false;

  private viewport: ViewportTransform = { panX: 0, panY: 0, zoom: 1 };
  private syncSettings: DisplaySyncSettings = { syncViewport: false, viewport: null };

  private stageContainer!: HTMLDivElement;
  private stageLayer!: HTMLDivElement;
  private mapImg!: HTMLImageElement;
  private lightCanvas!: HTMLCanvasElement;
  private emptyBanner!: HTMLDivElement;
  private controlsBar!: HTMLDivElement;
  private zoomLabel!: HTMLSpanElement;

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
    document.title = 'LightMap — Schermo B (Giocatori)';
    document.body.classList.add('mode-display');

    this.root.innerHTML = `
      <div class="display-root" data-testid="display-root">
        <div class="display-stage-viewport" id="display-viewport">
          <div class="stage-layer" id="display-stage-layer" style="display: none;">
            <img id="display-map-img" class="map-image" alt="Mappa illuminata" draggable="false" />
            <canvas id="display-lighting-canvas" class="lighting-canvas"></canvas>
          </div>
          <div class="display-empty" id="display-empty">
            <div class="display-empty-card">
              <div class="pulse-dot"></div>
              <h2>Schermo B pronto</h2>
              <p>In attesa della mappa dalla Finestra A.<br/>Trascina questa finestra sul secondo schermo e premi <strong>F11</strong> o il pulsante <strong>Schermo intero</strong>.</p>
            </div>
          </div>
        </div>
        <div class="display-hud" id="display-hud">
          <button type="button" class="hud-btn" id="btn-disp-zoom-out" title="Riduci zoom">−</button>
          <span class="hud-zoom" id="disp-zoom-label">100%</span>
          <button type="button" class="hud-btn" id="btn-disp-zoom-in" title="Aumenta zoom">+</button>
          <button type="button" class="hud-btn" id="btn-disp-fit" title="Adatta allo schermo (0)">Adatta</button>
          <button type="button" class="hud-btn hud-btn-primary" id="btn-disp-fullscreen" title="Schermo intero (F)">Schermo intero</button>
        </div>
      </div>
    `;

    this.stageContainer = this.root.querySelector('#display-viewport') as HTMLDivElement;
    this.stageLayer = this.root.querySelector('#display-stage-layer') as HTMLDivElement;
    this.mapImg = this.root.querySelector('#display-map-img') as HTMLImageElement;
    this.lightCanvas = this.root.querySelector('#display-lighting-canvas') as HTMLCanvasElement;
    this.emptyBanner = this.root.querySelector('#display-empty') as HTMLDivElement;
    this.controlsBar = this.root.querySelector('#display-hud') as HTMLDivElement;
    this.zoomLabel = this.root.querySelector('#disp-zoom-label') as HTMLSpanElement;

    this.bindEvents();
    this.bindSync();

    // Ask Window A for initial state repeatedly until first state arrives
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
          this.syncSettings = msg.displaySync;

          if (msg.imageBlob) {
            this.setImageBlob(msg.imageBlob);
          } else {
            this.clearImage();
          }

          if (this.scene.imageWidth > 0 && this.scene.imageHeight > 0) {
            this.stageLayer.style.width = `${this.scene.imageWidth}px`;
            this.stageLayer.style.height = `${this.scene.imageHeight}px`;
            this.stageLayer.style.display = 'block';
            this.emptyBanner.style.display = 'none';
          }

          if (msg.displaySync.syncViewport && msg.displaySync.viewport) {
            this.viewport = { ...msg.displaySync.viewport };
            this.applyTransform();
          } else {
            this.fitToScreen();
          }

          this.render();
          this.sync.send({ type: 'DISPLAY_PONG' });
          break;
        }

        case 'SCENE_UPDATE': {
          const dimsChanged =
            this.scene.imageWidth !== msg.scene.imageWidth ||
            this.scene.imageHeight !== msg.scene.imageHeight;
          this.scene = msg.scene;
          if (dimsChanged) {
            this.stageLayer.style.width = `${this.scene.imageWidth}px`;
            this.stageLayer.style.height = `${this.scene.imageHeight}px`;
            if (!this.syncSettings.syncViewport) {
              this.fitToScreen();
            }
          }
          this.render();
          break;
        }

        case 'VIEWPORT_UPDATE': {
          this.syncSettings = msg.displaySync;
          if (msg.displaySync.syncViewport && msg.displaySync.viewport) {
            this.viewport = { ...msg.displaySync.viewport };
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

  private setImageBlob(blob: Blob): void {
    if (this.imageObjectUrl) {
      URL.revokeObjectURL(this.imageObjectUrl);
    }
    this.imageObjectUrl = URL.createObjectURL(blob);
    this.mapImg.src = this.imageObjectUrl;
    this.mapImg.style.display = 'block';
  }

  private clearImage(): void {
    if (this.imageObjectUrl) {
      URL.revokeObjectURL(this.imageObjectUrl);
      this.imageObjectUrl = null;
    }
    this.mapImg.removeAttribute('src');
    this.mapImg.style.display = 'none';
  }

  private bindEvents(): void {
    const showHud = () => {
      this.controlsBar.classList.add('visible');
      if (this.hideControlsTimer !== null) {
        window.clearTimeout(this.hideControlsTimer);
      }
      this.hideControlsTimer = window.setTimeout(() => {
        this.controlsBar.classList.remove('visible');
      }, 2200);
    };

    window.addEventListener('mousemove', showHud);
    showHud();

    window.addEventListener('resize', () => {
      if (this.hasReceivedState && !this.syncSettings.syncViewport) {
        this.fitToScreen();
      }
    });

    // Pan by dragging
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

    // Wheel zoom
    this.stageContainer.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
        this.zoomBy(factor, e.clientX, e.clientY);
      },
      { passive: false }
    );

    // HUD Buttons
    this.root.querySelector('#btn-disp-zoom-in')?.addEventListener('click', () => {
      this.zoomBy(1.2);
    });
    this.root.querySelector('#btn-disp-zoom-out')?.addEventListener('click', () => {
      this.zoomBy(1 / 1.2);
    });
    this.root.querySelector('#btn-disp-fit')?.addEventListener('click', () => {
      this.fitToScreen();
    });
    this.root.querySelector('#btn-disp-fullscreen')?.addEventListener('click', () => {
      this.toggleFullscreen();
    });

    // Keyboard shortcuts
    window.addEventListener('keydown', (e) => {
      if (e.key === 'f' || e.key === 'F') {
        this.toggleFullscreen();
      } else if (e.key === '0') {
        this.fitToScreen();
      } else if (e.key === '+' || e.key === '=') {
        this.zoomBy(1.2);
      } else if (e.key === '-') {
        this.zoomBy(1 / 1.2);
      }
    });

    window.addEventListener('beforeunload', () => {
      if (this.readyIntervalId !== null) {
        window.clearInterval(this.readyIntervalId);
      }
      this.clearImage();
      this.sync.close();
    });
  }

  private toggleFullscreen(): void {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {
        // Ignore browser fullscreen rejection
      });
    } else {
      document.exitFullscreen?.().catch(() => {
        // Ignore
      });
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
    const scaleX = rect.width / Math.max(1, this.scene.imageWidth);
    const scaleY = rect.height / Math.max(1, this.scene.imageHeight);
    this.viewport.zoom = Math.min(scaleX, scaleY);
    this.viewport.panX = 0;
    this.viewport.panY = 0;
    this.applyTransform();
  }

  private applyTransform(): void {
    this.stageLayer.style.transform = `translate(-50%, -50%) translate(${this.viewport.panX}px, ${this.viewport.panY}px) scale(${this.viewport.zoom})`;
    this.zoomLabel.textContent = `${Math.round(this.viewport.zoom * 100)}%`;
  }

  private render(): void {
    // Window B ALWAYS renders with 100% opaque darkness outside illuminated regions
    this.renderer.renderLightingMask(this.lightCanvas, this.scene, {
      fogOpacity: 1.0,
    });
  }
}
