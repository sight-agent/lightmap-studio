import { createDemoScene, generateDemoAnimatedGifBlob } from '../core/demo';
import {
  distance,
  pointToSegmentDistance,
  snapPoint,
} from '../core/geometry';
import { SceneStore } from '../core/sceneStore';
import { createEmptyScene, SceneSerializationError } from '../core/serialization';
import type {
  DisplaySyncSettings,
  EditorTool,
  LightSource,
  Point,
  SceneData,
  Segment,
  SelectionTarget,
  ViewportTransform,
} from '../core/types';
import {
  isImageFile,
  isJsonFile,
  loadImageBlobMetadata,
  openSceneFromFile,
  saveSceneToFile,
  type FileSystemFileHandleLike,
} from '../io/fileIO';
import { LightingRenderer } from '../render/lightingRenderer';
import { WindowSyncChannel } from '../sync/windowSync';

type DragState =
  | { type: 'pan'; startClientX: number; startClientY: number; originPanX: number; originPanY: number }
  | { type: 'light'; lightId: string; offsetX: number; offsetY: number; startedTx: boolean }
  | { type: 'lightRadius'; lightId: string; startedTx: boolean }
  | {
      type: 'endpoint';
      segmentId: string;
      end: 'start' | 'end';
      startedTx: boolean;
    }
  | {
      type: 'segment';
      segmentId: string;
      isDoor: boolean;
      startClientX: number;
      startClientY: number;
      startWorldX: number;
      startWorldY: number;
      origX1: number;
      origY1: number;
      origX2: number;
      origY2: number;
      moved: boolean;
      startedTx: boolean;
    };

export class EditorApp {
  private root: HTMLElement;
  private store: SceneStore;
  private sync: WindowSyncChannel;
  private renderer: LightingRenderer;

  private currentImageBlob: Blob | null = null;
  private currentImageUrl: string | null = null;
  private saveFileHandle: FileSystemFileHandleLike | null = null;
  private displayWindowRef: Window | null = null;

  private tool: EditorTool = 'select';
  private selection: SelectionTarget = null;
  private chainWalls = true;
  private vertexSnap = true;
  private gridSnap = false;
  private gridSize = 20;
  private showLightRadii = true;
  private gmFogOpacity = 0.56;
  private syncViewportToDisplay = false;

  private viewport: ViewportTransform = { panX: 0, panY: 0, zoom: 1 };

  private chainStart: Point | null = null;
  private cursorWorld: Point | null = null;
  private snapIndicator: { point: Point; kind: 'vertex' | 'grid' } | null = null;
  private hoveredSegmentId: string | null = null;
  private hoveredLightId: string | null = null;
  private hoveredEndpoint: { segmentId: string; end: 'start' | 'end' } | null = null;
  private hoveredRadiusHandle = false;

  private drag: DragState | null = null;
  private spacePressed = false;

  private displayConnected = false;
  private lastDisplayPongAt = 0;
  private pingIntervalId: number | null = null;
  private toastTimer: number | null = null;

  // DOM refs
  private canvasViewport!: HTMLDivElement;
  private stageLayer!: HTMLDivElement;
  private mapImg!: HTMLImageElement;
  private lightingCanvas!: HTMLCanvasElement;
  private overlayCanvas!: HTMLCanvasElement;
  private fileBadgeName!: HTMLSpanElement;
  private dirtyDot!: HTMLSpanElement;
  private displayStatusEl!: HTMLDivElement;
  private displayStatusText!: HTMLSpanElement;
  private btnUndo!: HTMLButtonElement;
  private btnRedo!: HTMLButtonElement;
  private zoomValEl!: HTMLSpanElement;
  private cursorCoordsEl!: HTMLSpanElement;
  private statsEl!: HTMLSpanElement;
  private toolHintEl!: HTMLDivElement;
  private inspectorBodyEl!: HTMLDivElement;
  private lightsListEl!: HTMLDivElement;
  private doorsListEl!: HTMLDivElement;
  private toastEl!: HTMLDivElement;
  private inputImageFile!: HTMLInputElement;
  private inputJsonFile!: HTMLInputElement;

  constructor(root: HTMLElement) {
    this.root = root;
    this.store = new SceneStore(createEmptyScene());
    this.sync = new WindowSyncChannel();
    this.renderer = new LightingRenderer();
  }

  mount(): void {
    document.title = 'LightMap Studio — Finestra A (Editor)';

    this.root.innerHTML = this.buildTemplate();
    this.cacheDom();
    this.bindDomEvents();
    this.bindStore();
    this.bindSync();

    // Load animated GIF demo map immediately so the app is ready to use & test right away
    void this.loadDemoProject();
  }

  private buildTemplate(): string {
    return `
      <div class="editor-shell" data-testid="editor-root">
        <header class="topbar">
          <div class="topbar-group">
            <div class="brand">
              <span class="brand-icon" aria-hidden="true">☀</span>
              <span>LightMap Studio</span>
            </div>
            <div class="file-badge" title="Immagine corrente">
              <span class="dirty-dot" id="dirty-dot"></span>
              <span id="file-badge-name">Nessuna mappa</span>
            </div>
            <div class="divider-v"></div>
            <button type="button" class="btn" id="btn-open-image" title="Apri immagine PNG, JPG, WebP o GIF animata">
              🖼 Apri Immagine/GIF
            </button>
            <button type="button" class="btn" id="btn-open-json" title="Carica file associato .light.json">
              📂 Apri JSON
            </button>
            <button type="button" class="btn btn-primary" id="btn-save" title="Salva file associato (Ctrl+S)">
              💾 Salva
            </button>
            <button type="button" class="btn" id="btn-save-as" title="Salva con nome">
              Salva come…
            </button>
            <button type="button" class="btn" id="btn-load-demo" title="Carica mappa dungeon GIF animata di esempio">
              ✨ Demo GIF
            </button>
            <div class="divider-v"></div>
            <button type="button" class="btn" id="btn-undo" title="Annulla (Ctrl+Z)" disabled>↶</button>
            <button type="button" class="btn" id="btn-redo" title="Ripeti (Ctrl+Y)" disabled>↷</button>
          </div>

          <div class="topbar-group">
            <div class="display-status" id="display-status">
              <span class="status-dot"></span>
              <span id="display-status-text">Schermo B chiuso</span>
            </div>
            <button type="button" class="btn" id="btn-fit-display" title="Adatta l'inquadratura sullo Schermo B">
              Adatta B
            </button>
            <button type="button" class="btn btn-green" id="btn-open-display" title="Apri la Finestra B indipendente per il secondo schermo">
              🖥 Apri Schermo B
            </button>
          </div>

          <input type="file" id="input-image-file" accept="image/*,.gif,.png,.jpg,.jpeg,.webp" hidden />
          <input type="file" id="input-json-file" accept=".json,application/json" hidden />
        </header>

        <aside class="left-panel">
          <div class="panel-section">
            <div class="section-title">Strumenti (Finestra A)</div>
            <div class="tool-grid">
              <button type="button" class="tool-btn active" data-tool="select">
                <span>↖ Seleziona / Porte</span>
                <span class="kbd">1</span>
              </button>
              <button type="button" class="tool-btn" data-tool="wall">
                <span>╱ Disegna Muro</span>
                <span class="kbd">2</span>
              </button>
              <button type="button" class="tool-btn tool-door" data-tool="door">
                <span>🚪 Inserisci Porta</span>
                <span class="kbd">3</span>
              </button>
              <button type="button" class="tool-btn tool-light" data-tool="light">
                <span>💡 Piazza Luce</span>
                <span class="kbd">4</span>
              </button>
            </div>
          </div>

          <div class="panel-section">
            <div class="section-title">Opzioni Disegno</div>
            <label class="toggle-row">
              <span>Concatena muri</span>
              <input type="checkbox" id="chk-chain" checked />
            </label>
            <label class="toggle-row">
              <span>Snap vertici (calamita)</span>
              <input type="checkbox" id="chk-vertex-snap" checked />
            </label>
            <label class="toggle-row">
              <span>Snap griglia (20px)</span>
              <input type="checkbox" id="chk-grid-snap" />
            </label>
            <label class="toggle-row">
              <span>Mostra raggi luci</span>
              <input type="checkbox" id="chk-show-radii" checked />
            </label>
            <label class="toggle-row">
              <span>Sincronizza vista su B</span>
              <input type="checkbox" id="chk-sync-viewport" />
            </label>
          </div>

          <div class="panel-section">
            <div class="section-title">Anteprima Finestra A</div>
            <div class="range-group">
              <div class="range-header">
                <span>Oscurità editor</span>
                <span id="fog-opacity-val">56%</span>
              </div>
              <input type="range" id="range-fog-opacity" min="0" max="100" value="56" />
            </div>
          </div>

          <div class="panel-section">
            <div class="section-title">Suggerimento</div>
            <div class="hint-box" id="tool-hint"></div>
          </div>

          <div class="panel-section" style="margin-top: auto;">
            <button type="button" class="btn btn-danger btn-block" id="btn-clear-scene">
              🗑 Pulisci muri e luci
            </button>
          </div>
        </aside>

        <main class="canvas-viewport" id="canvas-viewport">
          <div class="stage-layer" id="editor-stage-layer">
            <img id="editor-map-img" class="map-image" alt="Mappa" draggable="false" />
            <canvas id="editor-lighting-canvas" class="lighting-canvas"></canvas>
            <canvas id="editor-overlay-canvas" class="overlay-canvas"></canvas>
          </div>

          <div class="toast" id="editor-toast" role="status" aria-live="polite"></div>

          <div class="floating-zoom-bar">
            <button type="button" class="btn btn-sm" id="btn-zoom-out" title="Riduci zoom">−</button>
            <span class="zoom-val" id="zoom-val">100%</span>
            <button type="button" class="btn btn-sm" id="btn-zoom-in" title="Aumenta zoom">+</button>
            <button type="button" class="btn btn-sm" id="btn-zoom-fit" title="Adatta (0)">Adatta</button>
          </div>
        </main>

        <aside class="right-panel">
          <div class="panel-section">
            <div class="section-title">Proprietà Selezione</div>
            <div class="inspector-card" id="inspector-body"></div>
          </div>

          <div class="panel-section">
            <div class="section-title">
              <span>Porte interattive</span>
              <span id="doors-count">0</span>
            </div>
            <div class="item-list" id="doors-list"></div>
          </div>

          <div class="panel-section">
            <div class="section-title">
              <span>Fonti di Luce</span>
              <span id="lights-count">0</span>
            </div>
            <div class="item-list" id="lights-list"></div>
          </div>
        </aside>

        <footer class="statusbar">
          <div class="statusbar-group">
            <span id="status-coords">X: — , Y: —</span>
            <span id="status-stats">Muri: 0 · Porte: 0 · Luci: 0</span>
          </div>
          <div class="statusbar-group">
            <span>Trascina immagine/GIF o JSON per aprire · Spazio+Trascina o Rotella per navigare</span>
          </div>
        </footer>
      </div>
    `;
  }

  private cacheDom(): void {
    this.canvasViewport = this.root.querySelector('#canvas-viewport') as HTMLDivElement;
    this.stageLayer = this.root.querySelector('#editor-stage-layer') as HTMLDivElement;
    this.mapImg = this.root.querySelector('#editor-map-img') as HTMLImageElement;
    this.lightingCanvas = this.root.querySelector('#editor-lighting-canvas') as HTMLCanvasElement;
    this.overlayCanvas = this.root.querySelector('#editor-overlay-canvas') as HTMLCanvasElement;
    this.fileBadgeName = this.root.querySelector('#file-badge-name') as HTMLSpanElement;
    this.dirtyDot = this.root.querySelector('#dirty-dot') as HTMLSpanElement;
    this.displayStatusEl = this.root.querySelector('#display-status') as HTMLDivElement;
    this.displayStatusText = this.root.querySelector('#display-status-text') as HTMLSpanElement;
    this.btnUndo = this.root.querySelector('#btn-undo') as HTMLButtonElement;
    this.btnRedo = this.root.querySelector('#btn-redo') as HTMLButtonElement;
    this.zoomValEl = this.root.querySelector('#zoom-val') as HTMLSpanElement;
    this.cursorCoordsEl = this.root.querySelector('#status-coords') as HTMLSpanElement;
    this.statsEl = this.root.querySelector('#status-stats') as HTMLSpanElement;
    this.toolHintEl = this.root.querySelector('#tool-hint') as HTMLDivElement;
    this.inspectorBodyEl = this.root.querySelector('#inspector-body') as HTMLDivElement;
    this.lightsListEl = this.root.querySelector('#lights-list') as HTMLDivElement;
    this.doorsListEl = this.root.querySelector('#doors-list') as HTMLDivElement;
    this.toastEl = this.root.querySelector('#editor-toast') as HTMLDivElement;
    this.inputImageFile = this.root.querySelector('#input-image-file') as HTMLInputElement;
    this.inputJsonFile = this.root.querySelector('#input-json-file') as HTMLInputElement;
  }

  private bindStore(): void {
    this.store.subscribe((scene, { dirty }) => {
      this.syncStageDimensions(scene);
      this.renderCanvas();
      this.renderSidebar(scene);
      this.updateTopbarState(scene, dirty);

      // Push real-time update to Window B
      this.sync.sendSceneUpdate(scene);
    });
  }

  private bindSync(): void {
    this.sync.onMessage((msg) => {
      if (msg.type === 'DISPLAY_READY') {
        this.markDisplayConnected();
        this.sync.sendFullState(
          this.store.getScene(),
          this.currentImageBlob,
          this.getDisplaySyncSettings()
        );
      } else if (msg.type === 'DISPLAY_PONG') {
        this.markDisplayConnected();
      }
    });

    // Periodically ping Window B so the status indicator stays accurate
    this.pingIntervalId = window.setInterval(() => {
      this.sync.send({ type: 'EDITOR_PING' });
      if (this.displayConnected && Date.now() - this.lastDisplayPongAt > 5500) {
        this.displayConnected = false;
        this.updateDisplayStatusBadge();
      }
    }, 2200);
  }

  private markDisplayConnected(): void {
    this.displayConnected = true;
    this.lastDisplayPongAt = Date.now();
    this.updateDisplayStatusBadge();
  }

  private updateDisplayStatusBadge(): void {
    this.displayStatusEl.classList.toggle('connected', this.displayConnected);
    this.displayStatusText.textContent = this.displayConnected
      ? 'Schermo B connesso'
      : 'Schermo B chiuso';
  }

  private getDisplaySyncSettings(): DisplaySyncSettings {
    return {
      syncViewport: this.syncViewportToDisplay,
      viewport: this.syncViewportToDisplay ? { ...this.viewport } : null,
    };
  }

  private bindDomEvents(): void {
    // Topbar file actions
    this.root.querySelector('#btn-open-image')?.addEventListener('click', () => {
      this.inputImageFile.value = '';
      this.inputImageFile.click();
    });
    this.root.querySelector('#btn-open-json')?.addEventListener('click', () => {
      this.inputJsonFile.value = '';
      this.inputJsonFile.click();
    });
    this.inputImageFile.addEventListener('change', () => {
      const file = this.inputImageFile.files?.[0];
      if (file) void this.handleLoadImageFile(file);
    });
    this.inputJsonFile.addEventListener('change', () => {
      const file = this.inputJsonFile.files?.[0];
      if (file) void this.handleLoadJsonFile(file);
    });

    this.root.querySelector('#btn-save')?.addEventListener('click', () => {
      void this.handleSave(false);
    });
    this.root.querySelector('#btn-save-as')?.addEventListener('click', () => {
      void this.handleSave(true);
    });
    this.root.querySelector('#btn-load-demo')?.addEventListener('click', () => {
      void this.loadDemoProject();
    });
    this.btnUndo.addEventListener('click', () => {
      if (this.store.undo()) this.showToast('Operazione annullata');
    });
    this.btnRedo.addEventListener('click', () => {
      if (this.store.redo()) this.showToast('Operazione ripristinata');
    });
    this.root.querySelector('#btn-open-display')?.addEventListener('click', () => {
      this.openDisplayWindow();
    });
    this.root.querySelector('#btn-fit-display')?.addEventListener('click', () => {
      this.sync.sendFitDisplay();
      this.showToast('Inquadratura adattata su Schermo B');
    });
    this.root.querySelector('#btn-clear-scene')?.addEventListener('click', () => {
      const scene = this.store.getScene();
      if (scene.segments.length === 0 && scene.lights.length === 0) return;
      this.selection = null;
      this.chainStart = null;
      this.store.clearAll();
      this.showToast('Muri, porte e luci rimossi (Ctrl+Z per annullare)');
    });

    // Tools
    const toolButtons = this.root.querySelectorAll<HTMLButtonElement>('[data-tool]');
    toolButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextTool = btn.dataset.tool as EditorTool;
        this.setTool(nextTool);
      });
    });

    // Options
    const chkChain = this.root.querySelector('#chk-chain') as HTMLInputElement;
    chkChain.addEventListener('change', () => {
      this.chainWalls = chkChain.checked;
      if (!this.chainWalls) this.chainStart = null;
      this.renderOverlayOnly();
    });

    const chkVertexSnap = this.root.querySelector('#chk-vertex-snap') as HTMLInputElement;
    chkVertexSnap.addEventListener('change', () => {
      this.vertexSnap = chkVertexSnap.checked;
    });

    const chkGridSnap = this.root.querySelector('#chk-grid-snap') as HTMLInputElement;
    chkGridSnap.addEventListener('change', () => {
      this.gridSnap = chkGridSnap.checked;
    });

    const chkShowRadii = this.root.querySelector('#chk-show-radii') as HTMLInputElement;
    chkShowRadii.addEventListener('change', () => {
      this.showLightRadii = chkShowRadii.checked;
      this.renderOverlayOnly();
    });

    const chkSyncViewport = this.root.querySelector('#chk-sync-viewport') as HTMLInputElement;
    chkSyncViewport.addEventListener('change', () => {
      this.syncViewportToDisplay = chkSyncViewport.checked;
      this.sync.sendViewportUpdate(this.getDisplaySyncSettings());
    });

    const rangeFog = this.root.querySelector('#range-fog-opacity') as HTMLInputElement;
    const fogVal = this.root.querySelector('#fog-opacity-val') as HTMLSpanElement;
    rangeFog.addEventListener('input', () => {
      const pct = Number(rangeFog.value);
      this.gmFogOpacity = pct / 100;
      fogVal.textContent = `${pct}%`;
      this.renderLightingOnly();
    });

    // Zoom controls
    this.root.querySelector('#btn-zoom-in')?.addEventListener('click', () => this.zoomBy(1.2));
    this.root.querySelector('#btn-zoom-out')?.addEventListener('click', () => this.zoomBy(1 / 1.2));
    this.root.querySelector('#btn-zoom-fit')?.addEventListener('click', () => this.fitToViewport());

    // Canvas pointer interactions
    this.canvasViewport.addEventListener('pointerdown', (e) => this.onPointerDown(e));
    this.canvasViewport.addEventListener('pointermove', (e) => this.onPointerMove(e));
    this.canvasViewport.addEventListener('pointerup', (e) => this.onPointerUp(e));
    this.canvasViewport.addEventListener('pointercancel', () => {
      this.drag = null;
    });
    this.canvasViewport.addEventListener('dblclick', () => {
      if (this.chainStart) {
        this.chainStart = null;
        this.renderOverlayOnly();
      }
    });
    this.canvasViewport.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (this.chainStart) {
        this.chainStart = null;
        this.renderOverlayOnly();
      }
    });

    this.canvasViewport.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
        this.zoomBy(factor, e.clientX, e.clientY);
      },
      { passive: false }
    );

    // Drag & drop files onto viewport
    this.canvasViewport.addEventListener('dragover', (e) => {
      e.preventDefault();
      this.canvasViewport.classList.add('drop-active');
    });
    this.canvasViewport.addEventListener('dragleave', () => {
      this.canvasViewport.classList.remove('drop-active');
    });
    this.canvasViewport.addEventListener('drop', (e) => {
      e.preventDefault();
      this.canvasViewport.classList.remove('drop-active');
      const files = Array.from(e.dataTransfer?.files ?? []);
      for (const file of files) {
        if (isImageFile(file)) {
          void this.handleLoadImageFile(file);
        } else if (isJsonFile(file)) {
          void this.handleLoadJsonFile(file);
        }
      }
    });

    // Global keyboard shortcuts
    window.addEventListener('keydown', (e) => this.onKeyDown(e));
    window.addEventListener('keyup', (e) => {
      if (e.code === 'Space') {
        this.spacePressed = false;
        this.updateCursor();
      }
    });

    window.addEventListener('resize', () => {
      this.applyTransform();
    });

    window.addEventListener('beforeunload', (e) => {
      if (this.pingIntervalId !== null) {
        window.clearInterval(this.pingIntervalId);
      }
      if (this.store.isDirty()) {
        e.preventDefault();
      }
    });

    this.updateToolHint();
  }

  private setTool(next: EditorTool): void {
    this.tool = next;
    this.chainStart = null;
    this.root.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tool === next);
    });
    this.updateToolHint();
    this.updateCursor();
    this.renderOverlayOnly();
  }

  private updateToolHint(): void {
    const hints: Record<EditorTool, string> = {
      select:
        '<strong>Click su una porta</strong> per aprirla/chiuderla subito. Trascina <strong>luci</strong>, <strong>raggio</strong> o <strong>estremi dei segmenti</strong>. Premi <strong>Canc</strong> per eliminare.',
      wall:
        'Click per iniziare un muro, click successivi per <strong>concatenare segmenti</strong>. <strong>Click destro</strong>, doppio click o <strong>Esc</strong> per chiudere la catena.',
      door:
        'Click punto 1 e punto 2 per posizionare una <strong>porta</strong> (calamita sui muri). Cliccala in modalità Seleziona o dalla barra destra per attivarla/disattivarla.',
      light:
        'Click sulla mappa per aggiungere una <strong>fonte di luce</strong>. Trascinala per spostarla e regola <strong>raggio</strong> e <strong>gradiente</strong> a destra.',
    };
    this.toolHintEl.innerHTML = hints[this.tool];
  }

  private updateCursor(): void {
    if (this.spacePressed || this.drag?.type === 'pan') {
      this.canvasViewport.style.cursor = this.drag?.type === 'pan' ? 'grabbing' : 'grab';
      return;
    }
    if (this.tool === 'wall' || this.tool === 'door' || this.tool === 'light') {
      this.canvasViewport.style.cursor = 'crosshair';
      return;
    }
    if (
      this.hoveredLightId ||
      this.hoveredEndpoint ||
      this.hoveredRadiusHandle ||
      this.hoveredSegmentId
    ) {
      this.canvasViewport.style.cursor = 'pointer';
      return;
    }
    this.canvasViewport.style.cursor = 'default';
  }

  private onKeyDown(e: KeyboardEvent): void {
    const target = e.target as HTMLElement | null;
    const isTyping =
      target &&
      (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      void this.handleSave(e.shiftKey);
      return;
    }

    if (isTyping) return;

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) {
        if (this.store.redo()) this.showToast('Operazione ripristinata');
      } else {
        if (this.store.undo()) this.showToast('Operazione annullata');
      }
      return;
    }

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      if (this.store.redo()) this.showToast('Operazione ripristinata');
      return;
    }

    if (e.code === 'Space') {
      e.preventDefault();
      this.spacePressed = true;
      this.updateCursor();
      return;
    }

    if (e.key === '1') this.setTool('select');
    else if (e.key === '2') this.setTool('wall');
    else if (e.key === '3') this.setTool('door');
    else if (e.key === '4') this.setTool('light');
    else if (e.key === '0') this.fitToViewport();
    else if (e.key === 'Escape') {
      if (this.chainStart) {
        this.chainStart = null;
      } else {
        this.selection = null;
        this.renderSidebar(this.store.getScene());
      }
      this.renderOverlayOnly();
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      if (this.selection) {
        e.preventDefault();
        if (this.selection.type === 'light') {
          this.store.removeLight(this.selection.id);
        } else {
          this.store.removeSegment(this.selection.id);
        }
        this.selection = null;
        this.renderSidebar(this.store.getScene());
        this.renderOverlayOnly();
      }
    }
  }

  private screenToWorld(clientX: number, clientY: number): Point {
    const rect = this.canvasViewport.getBoundingClientRect();
    const scene = this.store.getScene();
    const cx = clientX - rect.left - rect.width / 2 - this.viewport.panX;
    const cy = clientY - rect.top - rect.height / 2 - this.viewport.panY;
    return {
      x: cx / this.viewport.zoom + scene.imageWidth / 2,
      y: cy / this.viewport.zoom + scene.imageHeight / 2,
    };
  }

  private computeSnappedPoint(
    raw: Point,
    exclude?: { segmentId: string; end: 'start' | 'end' }
  ): Point {
    const snap = snapPoint(raw, this.store.getScene().segments, {
      vertexSnapEnabled: this.vertexSnap,
      vertexSnapRadius: 12 / this.viewport.zoom,
      gridSnapEnabled: this.gridSnap,
      gridSize: this.gridSize,
      excludeSegmentId: exclude?.segmentId,
      excludeEndpoint: exclude?.end,
    });
    this.snapIndicator = snap.snapped && snap.kind !== 'none' ? { point: snap.point, kind: snap.kind } : null;
    return snap.point;
  }

  private hitTest(world: Point): {
    radiusHandleLightId: string | null;
    lightId: string | null;
    endpoint: { segmentId: string; end: 'start' | 'end' } | null;
    segment: Segment | null;
  } {
    const scene = this.store.getScene();
    const invZ = 1 / this.viewport.zoom;

    // 1. Radius handle of currently selected light
    if (this.selection?.type === 'light') {
      const selLight = scene.lights.find((l) => l.id === this.selection?.id);
      if (selLight) {
        const handlePos = { x: selLight.x + selLight.radius, y: selLight.y };
        if (distance(world, handlePos) <= 12 * invZ) {
          return { radiusHandleLightId: selLight.id, lightId: null, endpoint: null, segment: null };
        }
      }
    }

    // 2. Light source centers
    const lightHitRadius = 15 * invZ;
    for (let i = scene.lights.length - 1; i >= 0; i--) {
      const l = scene.lights[i];
      if (distance(world, { x: l.x, y: l.y }) <= lightHitRadius) {
        return { radiusHandleLightId: null, lightId: l.id, endpoint: null, segment: null };
      }
    }

    // 3. Segment endpoints (prioritize currently selected segment)
    const epRadius = 10 * invZ;
    const orderedSegments = [...scene.segments].sort((a, b) => {
      const aSel = this.selection?.type === 'segment' && this.selection.id === a.id ? -1 : 0;
      const bSel = this.selection?.type === 'segment' && this.selection.id === b.id ? -1 : 0;
      return aSel - bSel;
    });
    for (const seg of orderedSegments) {
      if (distance(world, { x: seg.x1, y: seg.y1 }) <= epRadius) {
        return {
          radiusHandleLightId: null,
          lightId: null,
          endpoint: { segmentId: seg.id, end: 'start' },
          segment: seg,
        };
      }
      if (distance(world, { x: seg.x2, y: seg.y2 }) <= epRadius) {
        return {
          radiusHandleLightId: null,
          lightId: null,
          endpoint: { segmentId: seg.id, end: 'end' },
          segment: seg,
        };
      }
    }

    // 4. Segment body (prefer doors slightly so clicking a doorway is effortless)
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

    return { radiusHandleLightId: null, lightId: null, endpoint: null, segment: bestSeg };
  }

  private onPointerDown(e: PointerEvent): void {
    // Middle-click or Space+left-click -> pan
    if (e.button === 1 || (e.button === 0 && this.spacePressed)) {
      this.drag = {
        type: 'pan',
        startClientX: e.clientX,
        startClientY: e.clientY,
        originPanX: this.viewport.panX,
        originPanY: this.viewport.panY,
      };
      this.canvasViewport.setPointerCapture(e.pointerId);
      this.updateCursor();
      return;
    }

    if (e.button !== 0) return;

    const world = this.screenToWorld(e.clientX, e.clientY);

    if (this.tool === 'wall' || this.tool === 'door') {
      const snapped = this.computeSnappedPoint(world);
      if (!this.chainStart) {
        this.chainStart = snapped;
      } else {
        if (distance(this.chainStart, snapped) >= 3) {
          const created = this.store.addSegment(this.chainStart, snapped, this.tool);
          this.selection = { type: 'segment', id: created.id };
          if (this.tool === 'wall' && this.chainWalls) {
            this.chainStart = snapped;
          } else {
            this.chainStart = null;
          }
          this.renderSidebar(this.store.getScene());
        } else {
          this.chainStart = null;
        }
      }
      this.renderOverlayOnly();
      return;
    }

    if (this.tool === 'light') {
      // If clicking an existing light, drag it instead of stacking
      const hit = this.hitTest(world);
      if (hit.lightId) {
        const light = this.store.getScene().lights.find((l) => l.id === hit.lightId);
        if (light) {
          this.selection = { type: 'light', id: light.id };
          this.drag = {
            type: 'light',
            lightId: light.id,
            offsetX: light.x - world.x,
            offsetY: light.y - world.y,
            startedTx: false,
          };
          this.canvasViewport.setPointerCapture(e.pointerId);
          this.renderSidebar(this.store.getScene());
          this.renderOverlayOnly();
          return;
        }
      }

      const added = this.store.addLight(world);
      this.selection = { type: 'light', id: added.id };
      this.renderSidebar(this.store.getScene());
      this.renderOverlayOnly();
      return;
    }

    // SELECT / INTERACT mode
    const hit = this.hitTest(world);

    if (hit.radiusHandleLightId) {
      this.drag = {
        type: 'lightRadius',
        lightId: hit.radiusHandleLightId,
        startedTx: false,
      };
      this.canvasViewport.setPointerCapture(e.pointerId);
      return;
    }

    if (hit.lightId) {
      const light = this.store.getScene().lights.find((l) => l.id === hit.lightId);
      if (light) {
        this.selection = { type: 'light', id: light.id };
        this.drag = {
          type: 'light',
          lightId: light.id,
          offsetX: light.x - world.x,
          offsetY: light.y - world.y,
          startedTx: false,
        };
        this.canvasViewport.setPointerCapture(e.pointerId);
        this.renderSidebar(this.store.getScene());
        this.renderOverlayOnly();
        return;
      }
    }

    if (hit.endpoint) {
      this.selection = { type: 'segment', id: hit.endpoint.segmentId };
      this.drag = {
        type: 'endpoint',
        segmentId: hit.endpoint.segmentId,
        end: hit.endpoint.end,
        startedTx: false,
      };
      this.canvasViewport.setPointerCapture(e.pointerId);
      this.renderSidebar(this.store.getScene());
      this.renderOverlayOnly();
      return;
    }

    if (hit.segment) {
      this.selection = { type: 'segment', id: hit.segment.id };
      this.drag = {
        type: 'segment',
        segmentId: hit.segment.id,
        isDoor: hit.segment.kind === 'door',
        startClientX: e.clientX,
        startClientY: e.clientY,
        startWorldX: world.x,
        startWorldY: world.y,
        origX1: hit.segment.x1,
        origY1: hit.segment.y1,
        origX2: hit.segment.x2,
        origY2: hit.segment.y2,
        moved: false,
        startedTx: false,
      };
      this.canvasViewport.setPointerCapture(e.pointerId);
      this.renderSidebar(this.store.getScene());
      this.renderOverlayOnly();
      return;
    }

    // Clicked empty background -> deselect
    this.selection = null;
    this.renderSidebar(this.store.getScene());
    this.renderOverlayOnly();
  }

  private onPointerMove(e: PointerEvent): void {
    const world = this.screenToWorld(e.clientX, e.clientY);
    this.cursorWorld = world;
    this.cursorCoordsEl.textContent = `X: ${Math.round(world.x)} , Y: ${Math.round(world.y)}`;

    if (this.drag) {
      switch (this.drag.type) {
        case 'pan': {
          this.viewport.panX = this.drag.originPanX + (e.clientX - this.drag.startClientX);
          this.viewport.panY = this.drag.originPanY + (e.clientY - this.drag.startClientY);
          this.applyTransform();
          break;
        }
        case 'light': {
          if (!this.drag.startedTx) {
            this.store.beginTransaction();
            this.drag.startedTx = true;
          }
          const nx = world.x + this.drag.offsetX;
          const ny = world.y + this.drag.offsetY;
          this.store.updateLight(
            this.drag.lightId,
            { x: nx, y: ny },
            { recordHistory: false }
          );
          break;
        }
        case 'lightRadius': {
          const targetLightId = this.drag.lightId;
          const light = this.store.getScene().lights.find((l) => l.id === targetLightId);
          if (light) {
            if (!this.drag.startedTx) {
              this.store.beginTransaction();
              this.drag.startedTx = true;
            }
            const nextRadius = Math.max(10, Math.round(distance(world, { x: light.x, y: light.y })));
            this.store.updateLight(
              light.id,
              { radius: nextRadius },
              { recordHistory: false }
            );
          }
          break;
        }
        case 'endpoint': {
          if (!this.drag.startedTx) {
            this.store.beginTransaction();
            this.drag.startedTx = true;
          }
          const snapped = this.computeSnappedPoint(world, {
            segmentId: this.drag.segmentId,
            end: this.drag.end,
          });
          const patch =
            this.drag.end === 'start'
              ? { x1: snapped.x, y1: snapped.y }
              : { x2: snapped.x, y2: snapped.y };
          this.store.updateSegment(this.drag.segmentId, patch, { recordHistory: false });
          break;
        }
        case 'segment': {
          const screenMove = Math.hypot(
            e.clientX - this.drag.startClientX,
            e.clientY - this.drag.startClientY
          );
          if (screenMove > 5) {
            this.drag.moved = true;
            if (!this.drag.startedTx) {
              this.store.beginTransaction();
              this.drag.startedTx = true;
            }
            const dx = world.x - this.drag.startWorldX;
            const dy = world.y - this.drag.startWorldY;
            this.store.updateSegment(
              this.drag.segmentId,
              {
                x1: this.drag.origX1 + dx,
                y1: this.drag.origY1 + dy,
                x2: this.drag.origX2 + dx,
                y2: this.drag.origY2 + dy,
              },
              { recordHistory: false }
            );
          }
          break;
        }
      }
      return;
    }

    // Hover feedback
    if (this.tool === 'wall' || this.tool === 'door') {
      this.computeSnappedPoint(world);
      this.hoveredLightId = null;
      this.hoveredSegmentId = null;
      this.hoveredEndpoint = null;
      this.hoveredRadiusHandle = false;
      this.renderOverlayOnly();
    } else {
      this.snapIndicator = null;
      const hit = this.hitTest(world);
      this.hoveredRadiusHandle = hit.radiusHandleLightId !== null;
      this.hoveredLightId = hit.lightId;
      this.hoveredEndpoint = hit.endpoint;
      this.hoveredSegmentId = hit.segment?.id ?? null;
      this.updateCursor();
      this.renderOverlayOnly();
    }
  }

  private onPointerUp(e: PointerEvent): void {
    if (!this.drag) return;
    const finished = this.drag;
    this.drag = null;
    this.snapIndicator = null;

    if (this.canvasViewport.hasPointerCapture(e.pointerId)) {
      this.canvasViewport.releasePointerCapture(e.pointerId);
    }

    // Clean click (without drag) on a Door toggles it open/closed immediately!
    if (finished.type === 'segment' && finished.isDoor && !finished.moved) {
      const toggled = this.store.toggleDoor(finished.segmentId);
      if (toggled) {
        this.showToast(
          toggled.open
            ? `${toggled.label ?? 'Porta'} aperta (luce passante)`
            : `${toggled.label ?? 'Porta'} chiusa (blocca luce)`
        );
      }
    }

    this.updateCursor();
    this.renderOverlayOnly();
  }

  private syncStageDimensions(scene: SceneData): void {
    this.stageLayer.style.width = `${scene.imageWidth}px`;
    this.stageLayer.style.height = `${scene.imageHeight}px`;
  }

  private renderCanvas(): void {
    this.renderLightingOnly();
    this.renderOverlayOnly();
  }

  private renderLightingOnly(): void {
    this.renderer.renderLightingMask(this.lightingCanvas, this.store.getScene(), {
      fogOpacity: this.gmFogOpacity,
    });
  }

  private renderOverlayOnly(): void {
    const draftEnd =
      this.chainStart && this.cursorWorld
        ? (this.snapIndicator?.point ?? this.cursorWorld)
        : null;

    this.renderer.renderEditorOverlay(this.overlayCanvas, this.store.getScene(), {
      selection: this.selection,
      hoveredSegmentId: this.hoveredSegmentId,
      hoveredLightId: this.hoveredLightId,
      hoveredEndpoint: this.hoveredEndpoint,
      hoveredRadiusHandle: this.hoveredRadiusHandle,
      draftLine:
        this.chainStart && draftEnd && (this.tool === 'wall' || this.tool === 'door')
          ? { start: this.chainStart, end: draftEnd, kind: this.tool }
          : null,
      snapIndicator: this.snapIndicator,
      zoom: this.viewport.zoom,
      showLightRadii: this.showLightRadii,
    });
  }

  private updateTopbarState(scene: SceneData, dirty: boolean): void {
    this.fileBadgeName.textContent = scene.imageName ?? 'Mappa senza nome';
    this.dirtyDot.classList.toggle('active', dirty);
    this.btnUndo.disabled = !this.store.canUndo();
    this.btnRedo.disabled = !this.store.canRedo();

    const wallsCount = scene.segments.filter((s) => s.kind === 'wall').length;
    const doorsCount = scene.segments.filter((s) => s.kind === 'door').length;
    this.statsEl.textContent = `Muri: ${wallsCount} · Porte: ${doorsCount} · Luci: ${scene.lights.length}`;
  }

  private renderSidebar(scene: SceneData): void {
    this.renderInspector(scene);
    this.renderDoorsList(scene);
    this.renderLightsList(scene);
  }

  private renderInspector(scene: SceneData): void {
    if (!this.selection) {
      this.inspectorBodyEl.innerHTML = `
        <div class="inspector-empty">
          Seleziona una <strong>luce</strong>, un <strong>muro</strong> o una <strong>porta</strong> sulla mappa (o dalle liste sotto) per modificarne le proprietà.
        </div>
      `;
      return;
    }

    if (this.selection.type === 'light') {
      const light = scene.lights.find((l) => l.id === this.selection?.id);
      if (!light) {
        this.selection = null;
        this.renderInspector(scene);
        return;
      }
      this.renderLightInspector(light);
      return;
    }

    const seg = scene.segments.find((s) => s.id === this.selection?.id);
    if (!seg) {
      this.selection = null;
      this.renderInspector(scene);
      return;
    }
    this.renderSegmentInspector(seg);
  }

  private renderLightInspector(light: LightSource): void {
    this.inspectorBodyEl.innerHTML = `
      <div class="field-group">
        <label class="field-label" for="inp-light-label">Nome fonte di luce</label>
        <input id="inp-light-label" class="text-input" type="text" value="${escapeAttr(light.label ?? '')}" placeholder="Es. Torcia, Lanterna" />
      </div>

      <label class="toggle-row">
        <span>Luce accesa</span>
        <input id="inp-light-enabled" type="checkbox" ${light.enabled ? 'checked' : ''} />
      </label>

      <label class="toggle-row">
        <span>Gradiente sfumato</span>
        <input id="inp-light-gradient" type="checkbox" ${light.gradient ? 'checked' : ''} />
      </label>

      <div class="range-group">
        <div class="range-header">
          <span>Raggio illuminato</span>
          <strong id="lbl-light-radius">${Math.round(light.radius)} px</strong>
        </div>
        <input id="inp-light-radius-range" type="range" min="15" max="1400" step="5" value="${Math.round(light.radius)}" />
      </div>

      <div class="field-row">
        <div class="field-group">
          <label class="field-label" for="inp-light-radius-num">Raggio (px)</label>
          <input id="inp-light-radius-num" class="num-input" type="number" min="10" max="5000" value="${Math.round(light.radius)}" />
        </div>
        <div class="field-group">
          <label class="field-label" for="inp-light-intensity">Intensità (%)</label>
          <input id="inp-light-intensity" class="num-input" type="number" min="10" max="100" value="${Math.round(light.intensity * 100)}" />
        </div>
      </div>

      <div class="field-row">
        <div class="field-group">
          <label class="field-label" for="inp-light-x">Posizione X</label>
          <input id="inp-light-x" class="num-input" type="number" value="${Math.round(light.x)}" />
        </div>
        <div class="field-group">
          <label class="field-label" for="inp-light-y">Posizione Y</label>
          <input id="inp-light-y" class="num-input" type="number" value="${Math.round(light.y)}" />
        </div>
      </div>

      <div class="field-row">
        <button type="button" class="btn" id="btn-dup-light">Duplica</button>
        <button type="button" class="btn btn-danger" id="btn-del-light">Elimina</button>
      </div>
    `;

    const id = light.id;
    const inpLabel = this.inspectorBodyEl.querySelector('#inp-light-label') as HTMLInputElement;
    const inpEnabled = this.inspectorBodyEl.querySelector('#inp-light-enabled') as HTMLInputElement;
    const inpGradient = this.inspectorBodyEl.querySelector('#inp-light-gradient') as HTMLInputElement;
    const inpRadiusRange = this.inspectorBodyEl.querySelector('#inp-light-radius-range') as HTMLInputElement;
    const inpRadiusNum = this.inspectorBodyEl.querySelector('#inp-light-radius-num') as HTMLInputElement;
    const inpIntensity = this.inspectorBodyEl.querySelector('#inp-light-intensity') as HTMLInputElement;
    const inpX = this.inspectorBodyEl.querySelector('#inp-light-x') as HTMLInputElement;
    const inpY = this.inspectorBodyEl.querySelector('#inp-light-y') as HTMLInputElement;

    inpLabel.addEventListener('change', () => {
      this.store.updateLight(id, { label: inpLabel.value.trim() || undefined });
    });
    inpEnabled.addEventListener('change', () => {
      this.store.updateLight(id, { enabled: inpEnabled.checked });
    });
    inpGradient.addEventListener('change', () => {
      this.store.updateLight(id, { gradient: inpGradient.checked });
    });

    let radiusTxOpen = false;
    inpRadiusRange.addEventListener('pointerdown', () => {
      if (!radiusTxOpen) {
        this.store.beginTransaction();
        radiusTxOpen = true;
      }
    });
    inpRadiusRange.addEventListener('input', () => {
      const r = Number(inpRadiusRange.value);
      this.store.updateLight(id, { radius: r }, { recordHistory: false });
    });
    inpRadiusRange.addEventListener('change', () => {
      radiusTxOpen = false;
    });

    inpRadiusNum.addEventListener('change', () => {
      const r = Number(inpRadiusNum.value);
      if (Number.isFinite(r) && r >= 5) {
        this.store.updateLight(id, { radius: r });
      }
    });
    inpIntensity.addEventListener('change', () => {
      const pct = Number(inpIntensity.value);
      if (Number.isFinite(pct)) {
        this.store.updateLight(id, { intensity: Math.max(0.1, Math.min(1, pct / 100)) });
      }
    });
    inpX.addEventListener('change', () => {
      const val = Number(inpX.value);
      if (Number.isFinite(val)) this.store.updateLight(id, { x: val });
    });
    inpY.addEventListener('change', () => {
      const val = Number(inpY.value);
      if (Number.isFinite(val)) this.store.updateLight(id, { y: val });
    });

    this.inspectorBodyEl.querySelector('#btn-dup-light')?.addEventListener('click', () => {
      const dup = this.store.duplicateLight(id);
      if (dup) {
        this.selection = { type: 'light', id: dup.id };
        this.renderSidebar(this.store.getScene());
        this.renderOverlayOnly();
      }
    });
    this.inspectorBodyEl.querySelector('#btn-del-light')?.addEventListener('click', () => {
      this.store.removeLight(id);
      this.selection = null;
      this.renderSidebar(this.store.getScene());
      this.renderOverlayOnly();
    });
  }

  private renderSegmentInspector(seg: Segment): void {
    const isDoor = seg.kind === 'door';
    this.inspectorBodyEl.innerHTML = `
      <div style="display:flex; align-items:center; justify-content:space-between;">
        <strong>${isDoor ? '🚪 Porta' : '╱ Segmento Muro'}</strong>
        ${
          isDoor
            ? `<span class="pill ${seg.open ? 'pill-open' : 'pill-closed'}">${seg.open ? 'Aperta (disattiva)' : 'Chiusa (attiva)'}</span>`
            : `<span class="pill pill-off">Blocca luce</span>`
        }
      </div>

      ${
        isDoor
          ? `
        <div class="field-group">
          <label class="field-label" for="inp-seg-label">Nome porta</label>
          <input id="inp-seg-label" class="text-input" type="text" value="${escapeAttr(seg.label ?? '')}" placeholder="Es. Porta Nord" />
        </div>
        <button type="button" class="btn ${seg.open ? 'btn-amber' : 'btn-green'} btn-block" id="btn-toggle-door">
          ${seg.open ? '🔒 Chiudi Porta (blocca luce)' : '🔓 Apri Porta (lascia passare luce)'}
        </button>
      `
          : ''
      }

      <div class="field-group">
        <span class="field-label">Coordinate: (${Math.round(seg.x1)}, ${Math.round(seg.y1)}) → (${Math.round(seg.x2)}, ${Math.round(seg.y2)})</span>
      </div>

      <div class="field-row">
        <button type="button" class="btn" id="btn-convert-seg">
          ${isDoor ? 'Converti in Muro' : 'Converti in Porta'}
        </button>
        <button type="button" class="btn btn-danger" id="btn-del-seg">Elimina</button>
      </div>
    `;

    const id = seg.id;
    const inpLabel = this.inspectorBodyEl.querySelector('#inp-seg-label') as HTMLInputElement | null;
    inpLabel?.addEventListener('change', () => {
      this.store.updateSegment(id, { label: inpLabel.value.trim() || undefined });
    });

    this.inspectorBodyEl.querySelector('#btn-toggle-door')?.addEventListener('click', () => {
      this.store.toggleDoor(id);
    });
    this.inspectorBodyEl.querySelector('#btn-convert-seg')?.addEventListener('click', () => {
      this.store.updateSegment(id, {
        kind: isDoor ? 'wall' : 'door',
        open: false,
        label: isDoor ? undefined : 'Porta',
      });
    });
    this.inspectorBodyEl.querySelector('#btn-del-seg')?.addEventListener('click', () => {
      this.store.removeSegment(id);
      this.selection = null;
      this.renderSidebar(this.store.getScene());
      this.renderOverlayOnly();
    });
  }

  private renderDoorsList(scene: SceneData): void {
    const doors = scene.segments.filter((s) => s.kind === 'door');
    const countEl = this.root.querySelector('#doors-count');
    if (countEl) countEl.textContent = String(doors.length);

    if (doors.length === 0) {
      this.doorsListEl.innerHTML = `<div class="inspector-empty">Nessuna porta inserita.</div>`;
      return;
    }

    this.doorsListEl.innerHTML = doors
      .map((door, idx) => {
        const selected = this.selection?.type === 'segment' && this.selection.id === door.id;
        return `
          <div class="list-item ${selected ? 'selected' : ''}" data-select-seg="${escapeAttr(door.id)}">
            <div class="list-item-main">
              <div class="list-item-title">${escapeHtml(door.label || `Porta ${idx + 1}`)}</div>
              <div class="list-item-sub">${door.open ? 'Disattiva · Luce passante' : 'Attiva · Blocca luce'}</div>
            </div>
            <button type="button" class="pill ${door.open ? 'pill-open' : 'pill-closed'}" data-toggle-door="${escapeAttr(door.id)}">
              ${door.open ? 'Aperta' : 'Chiusa'}
            </button>
          </div>
        `;
      })
      .join('');

    this.doorsListEl.querySelectorAll<HTMLElement>('[data-select-seg]').forEach((el) => {
      el.addEventListener('click', () => {
        const id = el.dataset.selectSeg!;
        this.selection = { type: 'segment', id };
        this.renderSidebar(this.store.getScene());
        this.renderOverlayOnly();
      });
    });

    this.doorsListEl.querySelectorAll<HTMLButtonElement>('[data-toggle-door]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = btn.dataset.toggleDoor!;
        this.store.toggleDoor(id);
      });
    });
  }

  private renderLightsList(scene: SceneData): void {
    const countEl = this.root.querySelector('#lights-count');
    if (countEl) countEl.textContent = String(scene.lights.length);

    if (scene.lights.length === 0) {
      this.lightsListEl.innerHTML = `<div class="inspector-empty">Nessuna fonte di luce. Usa lo strumento Luce (4).</div>`;
      return;
    }

    this.lightsListEl.innerHTML = scene.lights
      .map((light, idx) => {
        const selected = this.selection?.type === 'light' && this.selection.id === light.id;
        return `
          <div class="list-item ${selected ? 'selected' : ''}" data-select-light="${escapeAttr(light.id)}">
            <div class="list-item-main">
              <div class="list-item-title">${escapeHtml(light.label || `Luce ${idx + 1}`)}</div>
              <div class="list-item-sub">R: ${Math.round(light.radius)}px · ${light.gradient ? 'Gradiente' : 'Bordo netto'}</div>
            </div>
            <button type="button" class="pill ${light.enabled ? 'pill-on' : 'pill-off'}" data-toggle-light="${escapeAttr(light.id)}">
              ${light.enabled ? 'ON' : 'OFF'}
            </button>
          </div>
        `;
      })
      .join('');

    this.lightsListEl.querySelectorAll<HTMLElement>('[data-select-light]').forEach((el) => {
      el.addEventListener('click', () => {
        const id = el.dataset.selectLight!;
        this.selection = { type: 'light', id };
        this.renderSidebar(this.store.getScene());
        this.renderOverlayOnly();
      });
    });

    this.lightsListEl.querySelectorAll<HTMLButtonElement>('[data-toggle-light]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = btn.dataset.toggleLight!;
        const target = this.store.getScene().lights.find((l) => l.id === id);
        if (target) {
          this.store.updateLight(id, { enabled: !target.enabled });
        }
      });
    });
  }

  private async loadDemoProject(): Promise<void> {
    try {
      const gifBlob = generateDemoAnimatedGifBlob();
      const loaded = await loadImageBlobMetadata(gifBlob, 'dungeon-demo.gif');
      this.applyLoadedImage(loaded.blob, loaded.objectUrl);
      this.saveFileHandle = null;
      this.selection = null;
      this.chainStart = null;
      const demoScene = createDemoScene();
      this.store.loadScene(demoScene, { resetHistory: true, markClean: true });
      this.fitToViewport();
      this.sync.sendFullState(
        this.store.getScene(),
        this.currentImageBlob,
        this.getDisplaySyncSettings()
      );
      this.showToast('Demo GIF animata caricata (acqua e rune animate!)');
    } catch (err) {
      this.showToast(
        err instanceof Error ? err.message : 'Errore nel caricamento della demo.',
        true
      );
    }
  }

  private async handleLoadImageFile(file: File): Promise<void> {
    try {
      const loaded = await loadImageBlobMetadata(file, file.name);
      this.applyLoadedImage(loaded.blob, loaded.objectUrl);
      this.store.setImageMetadata(loaded.name, loaded.width, loaded.height);
      this.fitToViewport();
      this.sync.sendFullState(
        this.store.getScene(),
        this.currentImageBlob,
        this.getDisplaySyncSettings()
      );
      this.showToast(`Immagine caricata: ${file.name} (${loaded.width}×${loaded.height})`);
    } catch (err) {
      this.showToast(
        err instanceof Error ? err.message : 'Impossibile aprire l\'immagine.',
        true
      );
    }
  }

  private async handleLoadJsonFile(file: File): Promise<void> {
    try {
      const parsed = await openSceneFromFile(file);
      // Keep current loaded image dimensions if an image is already loaded and matches/overrides
      const current = this.store.getScene();
      const merged: SceneData = this.currentImageBlob
        ? {
            ...parsed,
            imageName: current.imageName ?? parsed.imageName,
            imageWidth: current.imageWidth,
            imageHeight: current.imageHeight,
          }
        : parsed;

      this.selection = null;
      this.chainStart = null;
      this.store.loadScene(merged, { resetHistory: false, markClean: true });
      this.sync.sendFullState(
        this.store.getScene(),
        this.currentImageBlob,
        this.getDisplaySyncSettings()
      );
      this.showToast(`File associato caricato: ${file.name}`);
    } catch (err) {
      const msg =
        err instanceof SceneSerializationError
          ? err.message
          : 'Impossibile leggere il file JSON.';
      this.showToast(msg, true);
    }
  }

  private async handleSave(forceSaveAs: boolean): Promise<void> {
    try {
      const result = await saveSceneToFile(
        this.store.getScene(),
        this.saveFileHandle,
        forceSaveAs
      );
      if (result.handle) {
        this.saveFileHandle = result.handle;
      }
      this.store.markSaved();
      this.showToast(`Salvato: ${result.filename}`);
    } catch (err) {
      // User cancelled native file dialog -> ignore silently
      if (err instanceof DOMException && err.name === 'AbortError') return;
      this.showToast(
        err instanceof Error ? err.message : 'Errore durante il salvataggio.',
        true
      );
    }
  }

  private applyLoadedImage(blob: Blob, objectUrl: string): void {
    if (this.currentImageUrl) {
      URL.revokeObjectURL(this.currentImageUrl);
    }
    this.currentImageBlob = blob;
    this.currentImageUrl = objectUrl;
    this.mapImg.src = objectUrl;
  }

  private openDisplayWindow(): void {
    if (this.displayWindowRef && !this.displayWindowRef.closed) {
      this.displayWindowRef.focus();
      this.sync.sendFullState(
        this.store.getScene(),
        this.currentImageBlob,
        this.getDisplaySyncSettings()
      );
      return;
    }

    const url = new URL(window.location.href);
    url.searchParams.set('mode', 'display');

    const popup = window.open(
      url.toString(),
      'lightmap-display-window',
      'popup=yes,width=1120,height=740,menubar=no,toolbar=no,location=no,status=no'
    );

    if (!popup) {
      this.showToast(
        'Popup bloccato dal browser: consenti i popup per questa pagina per aprire Schermo B.',
        true
      );
      return;
    }

    this.displayWindowRef = popup;
    this.showToast('Schermo B aperto: trascinalo sul secondo monitor e premi F11!');
  }

  private zoomBy(factor: number, clientX?: number, clientY?: number): void {
    const prevZoom = this.viewport.zoom;
    const nextZoom = Math.max(0.15, Math.min(6, prevZoom * factor));
    const rect = this.canvasViewport.getBoundingClientRect();
    const cx = clientX !== undefined ? clientX - rect.left - rect.width / 2 : 0;
    const cy = clientY !== undefined ? clientY - rect.top - rect.height / 2 : 0;

    const ratio = nextZoom / prevZoom;
    this.viewport.panX = cx - (cx - this.viewport.panX) * ratio;
    this.viewport.panY = cy - (cy - this.viewport.panY) * ratio;
    this.viewport.zoom = nextZoom;
    this.applyTransform();
    this.renderOverlayOnly();
  }

  private fitToViewport(): void {
    const rect = this.canvasViewport.getBoundingClientRect();
    const scene = this.store.getScene();
    if (rect.width <= 0 || rect.height <= 0) return;
    const pad = 40;
    const scaleX = (rect.width - pad) / Math.max(1, scene.imageWidth);
    const scaleY = (rect.height - pad) / Math.max(1, scene.imageHeight);
    this.viewport.zoom = Math.max(0.15, Math.min(2, Math.min(scaleX, scaleY)));
    this.viewport.panX = 0;
    this.viewport.panY = 0;
    this.applyTransform();
    this.renderOverlayOnly();
  }

  private applyTransform(): void {
    this.stageLayer.style.transform = `translate(-50%, -50%) translate(${this.viewport.panX}px, ${this.viewport.panY}px) scale(${this.viewport.zoom})`;
    this.zoomValEl.textContent = `${Math.round(this.viewport.zoom * 100)}%`;

    if (this.syncViewportToDisplay) {
      this.sync.sendViewportUpdate(this.getDisplaySyncSettings());
    }
  }

  private showToast(message: string, isError = false): void {
    this.toastEl.textContent = message;
    this.toastEl.classList.toggle('error', isError);
    this.toastEl.classList.add('show');
    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
    }
    this.toastTimer = window.setTimeout(() => {
      this.toastEl.classList.remove('show');
    }, 2800);
  }
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeAttr(str: string): string {
  return escapeHtml(str).replace(/'/g, '&#39;');
}
