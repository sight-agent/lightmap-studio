import { createDemoScene, DEMO_IMAGE_ID, generateDemoAnimatedGifBlob } from '../core/demo';
import {
  computeResizedRect,
  computeSceneContentBounds,
  distance,
  normalizeRect,
  simplifyStrokePoints,
  snapPoint,
} from '../core/geometry';
import { SceneStore } from '../core/sceneStore';
import {
  computeMarqueeSelection,
  emptySelection,
  getSingleSelectedItem,
  hitTestScene,
  hitTestStroke,
  isItemSelected,
  isSelectionEmpty,
  pruneSelection,
  selectionCount,
  singleSelection,
  toggleItemInSelection,
} from '../core/selection';
import { createEmptyScene, SceneSerializationError } from '../core/serialization';
import type {
  DisplaySyncSettings,
  DrawingStroke,
  EditorTool,
  LightSource,
  MapImageItem,
  MultiSelection,
  Point,
  Rect,
  ResizeCorner,
  SceneData,
  Segment,
  SelectionItem,
  SyncImagePayload,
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
import {
  IndexedDBWorkspaceStorage,
  WorkspaceAutosaver,
  type WorkspaceStorage,
} from '../io/persistence';
import { onPwaInstallAvailability, triggerPwaInstall } from '../pwa/registerSW';
import { LightingRenderer } from '../render/lightingRenderer';
import { WindowSyncChannel } from '../sync/windowSync';
import { ICONS } from './icons';

export const DRAW_COLORS = [
  { hex: '#ef4444', name: 'Red' },
  { hex: '#f59e0b', name: 'Amber' },
  { hex: '#22c55e', name: 'Green' },
  { hex: '#38bdf8', name: 'Sky' },
  { hex: '#a855f7', name: 'Violet' },
  { hex: '#f8fafc', name: 'White' },
] as const;

export const DRAW_SIZES = [
  { size: 3, dot: 4, label: 'S' },
  { size: 6, dot: 7, label: 'M' },
  { size: 12, dot: 10, label: 'L' },
] as const;

type DragState =
  | {
      type: 'pan';
      startClientX: number;
      startClientY: number;
      originPanX: number;
      originPanY: number;
    }
  | {
      type: 'marquee';
      startClientX: number;
      startClientY: number;
      startWorld: Point;
      currentWorld: Point;
      baseSelection: MultiSelection;
      additive: boolean;
      clickedUnselectedImageId: string | null;
      moved: boolean;
    }
  | {
      type: 'moveSelection';
      startClientX: number;
      startClientY: number;
      lastWorld: Point;
      clickedDoorId: string | null;
      broadcastingLightIds: string[];
      moved: boolean;
      startedTx: boolean;
    }
  | {
      type: 'lightRadius';
      lightId: string;
      startedTx: boolean;
    }
  | {
      type: 'endpoint';
      segmentId: string;
      end: 'start' | 'end';
      startedTx: boolean;
    }
  | {
      type: 'resizeImage';
      imageId: string;
      corner: ResizeCorner;
      origRect: Rect;
      startedTx: boolean;
    }
  | {
      type: 'drawStroke';
      startWorld: Point;
      stroke: DrawingStroke;
    }
  | {
      type: 'eraseStrokes';
      startedTx: boolean;
    };

export class EditorApp {
  private root: HTMLElement;
  private store: SceneStore;
  private sync: WindowSyncChannel;
  private renderer: LightingRenderer;
  private storage: WorkspaceStorage;
  private autosaver: WorkspaceAutosaver;

  private imageBlobs = new Map<string, Blob>();
  private imageUrls = new Map<string, string>();
  private saveFileHandle: FileSystemFileHandleLike | null = null;
  private displayWindowRef: Window | null = null;

  private tool: EditorTool = 'select';
  private selection: MultiSelection = emptySelection();
  private chainWalls = true;
  private vertexSnap = true;
  private gridSnap = false;
  private gridSize = 20;
  private showLightRadii = true;
  private gmFogOpacity = 0.56;
  private syncViewportToDisplay = false;
  private showDragCrosshair = true;
  private inspectorOpen = true;
  private isHydrating = true;

  // Draw tool state
  private drawColor: string = DRAW_COLORS[0].hex;
  private drawWidth: number = DRAW_SIZES[1].size;
  private drawEraser = false;
  private draftStroke: DrawingStroke | null = null;

  private viewport: ViewportTransform = { panX: 0, panY: 0, zoom: 1 };

  private chainStart: Point | null = null;
  private cursorWorld: Point | null = null;
  private snapIndicator: { point: Point; kind: 'vertex' | 'grid' } | null = null;
  private hoveredSegmentId: string | null = null;
  private hoveredLightId: string | null = null;
  private hoveredImageId: string | null = null;
  private hoveredStrokeId: string | null = null;
  private hoveredEndpoint: { segmentId: string; end: 'start' | 'end' } | null = null;
  private hoveredRadiusHandle = false;
  private hoveredResizeHandle: { imageId: string; corner: ResizeCorner } | null = null;

  private drag: DragState | null = null;
  private spacePressed = false;

  private displayConnected = false;
  private lastDisplayPongAt = 0;
  private pingIntervalId: number | null = null;
  private toastTimer: number | null = null;
  private mountedInspectorKey: string | null = null;

  // DOM refs
  private canvasViewport!: HTMLDivElement;
  private worldStage!: HTMLDivElement;
  private imagesLayer!: HTMLDivElement;
  private drawingsCanvas!: HTMLCanvasElement;
  private lightingCanvas!: HTMLCanvasElement;
  private overlayCanvas!: HTMLCanvasElement;
  private drawBar!: HTMLDivElement;
  private fileNameEl!: HTMLSpanElement;
  private dirtyDot!: HTMLSpanElement;
  private displayStatusDot!: HTMLSpanElement;
  private btnUndo!: HTMLButtonElement;
  private btnRedo!: HTMLButtonElement;
  private zoomValEl!: HTMLButtonElement;
  private inspectorDock!: HTMLElement;
  private selectionCard!: HTMLDivElement;
  private imagesListEl!: HTMLDivElement;
  private doorsListEl!: HTMLDivElement;
  private lightsListEl!: HTMLDivElement;
  private imagesCountEl!: HTMLSpanElement;
  private doorsCountEl!: HTMLSpanElement;
  private lightsCountEl!: HTMLSpanElement;
  private toastEl!: HTMLDivElement;
  private fileMenu!: HTMLDivElement;
  private displayMenu!: HTMLDivElement;
  private shortcutsPopover!: HTMLDivElement;
  private syncCheckDot!: HTMLSpanElement;
  private crosshairCheckDot!: HTMLSpanElement;
  private inputImageFile!: HTMLInputElement;
  private inputJsonFile!: HTMLInputElement;

  constructor(root: HTMLElement, storage?: WorkspaceStorage) {
    this.root = root;
    this.store = new SceneStore(createEmptyScene());
    this.sync = new WindowSyncChannel();
    this.renderer = new LightingRenderer();
    this.storage = storage ?? new IndexedDBWorkspaceStorage();
    this.autosaver = new WorkspaceAutosaver(this.storage, 250);
  }

  mount(): void {
    document.title = 'LightMap';
    this.root.innerHTML = this.buildTemplate();
    this.cacheDom();
    this.bindDomEvents();
    this.bindStore();
    this.bindSync();

    void this.hydrateOrLoadDemo();
  }

  private buildTemplate(): string {
    const swatchesHtml = DRAW_COLORS.map(
      (c, i) => `
        <button type="button" class="swatch-btn ${i === 0 ? 'active' : ''}" data-draw-color="${c.hex}" title="${c.name}" aria-label="${c.name}">
          <span class="swatch-dot" style="background:${c.hex};"></span>
        </button>
      `
    ).join('');

    const sizesHtml = DRAW_SIZES.map(
      (s, i) => `
        <button type="button" class="size-btn ${i === 1 ? 'active' : ''}" data-draw-size="${s.size}" title="Size ${s.label}" aria-label="Size ${s.label}">
          <span class="size-dot" style="width:${s.dot}px;height:${s.dot}px;"></span>
        </button>
      `
    ).join('');

    return `
      <div class="editor-shell" data-testid="editor-root">
        <main class="canvas-viewport" id="canvas-viewport">
          <div class="world-stage" id="editor-world-stage">
            <div class="images-layer" id="editor-images-layer"></div>
          </div>
          <canvas id="editor-drawings-canvas" class="drawings-canvas"></canvas>
          <canvas id="editor-lighting-canvas" class="lighting-canvas"></canvas>
          <canvas id="editor-overlay-canvas" class="overlay-canvas"></canvas>
          <div class="toast" id="editor-toast" role="status" aria-live="polite"></div>
        </main>

        <!-- TOP-LEFT: File menu + filename + undo/redo -->
        <div class="hud-pill hud-top-left">
          <div class="menu-anchor">
            <button type="button" class="icon-btn" id="btn-file-menu" aria-haspopup="menu">
              ${ICONS.sun}
              <span>File</span>
              ${ICONS.chevronDown}
            </button>
            <div class="dropdown-menu" id="file-menu" role="menu">
              <button type="button" class="menu-item" id="btn-open-image">
                <span class="menu-item-left">${ICONS.fileImage}<span>Add Image / GIF</span></span>
              </button>
              <button type="button" class="menu-item" id="btn-open-json">
                <span class="menu-item-left">${ICONS.fileJson}<span>Open JSON</span></span>
              </button>
              <div class="menu-sep"></div>
              <button type="button" class="menu-item" id="btn-save">
                <span class="menu-item-left">${ICONS.save}<span>Save</span></span>
                <span class="shortcut-hint">Ctrl+S</span>
              </button>
              <button type="button" class="menu-item" id="btn-save-as">
                <span class="menu-item-left">${ICONS.save}<span>Save As…</span></span>
              </button>
              <div class="menu-sep"></div>
              <button type="button" class="menu-item" id="btn-load-demo">
                <span class="menu-item-left">${ICONS.sparkles}<span>Load Demo GIF</span></span>
              </button>
              <button type="button" class="menu-item" id="btn-install-app" style="display: none;">
                <span class="menu-item-left">${ICONS.download}<span>Install App</span></span>
              </button>
              <button type="button" class="menu-item danger" id="btn-clear-scene">
                <span class="menu-item-left">${ICONS.trash}<span>Clear Walls & Lights</span></span>
              </button>
              <button type="button" class="menu-item danger" id="btn-reset-cache">
                <span class="menu-item-left">${ICONS.trash}<span>Clear Cache & Reset</span></span>
              </button>
            </div>
          </div>

          <span class="file-name-chip">
            <span class="dirty-dot" id="dirty-dot"></span>
            <span id="file-badge-name">Untitled</span>
          </span>

          <div class="hud-sep"></div>

          <button type="button" class="icon-btn" id="btn-undo" title="Undo (Ctrl+Z)" disabled>${ICONS.undo}</button>
          <button type="button" class="icon-btn" id="btn-redo" title="Redo (Ctrl+Y)" disabled>${ICONS.redo}</button>
        </div>

        <!-- TOP-CENTER: Floating tool bar + iconic toggles -->
        <div class="hud-pill hud-top-center" role="toolbar" aria-label="Tools">
          <button type="button" class="icon-btn active" data-tool="select" title="Select / Box Select (V)">
            ${ICONS.select}<span>Select</span>
          </button>
          <button type="button" class="icon-btn" data-tool="wall" title="Wall (W)">
            ${ICONS.wall}<span>Wall</span>
          </button>
          <button type="button" class="icon-btn" data-tool="door" title="Door (D)">
            ${ICONS.door}<span>Door</span>
          </button>
          <button type="button" class="icon-btn" data-tool="light" title="Light (L)">
            ${ICONS.light}<span>Light</span>
          </button>
          <button type="button" class="icon-btn" data-tool="draw" title="Draw Marks (P)">
            ${ICONS.pen}<span>Draw</span>
          </button>

          <div class="hud-sep"></div>

          <button type="button" class="icon-btn toggle-on" id="btn-toggle-chain" title="Chain walls" aria-pressed="true">
            ${ICONS.chain}
          </button>
          <button type="button" class="icon-btn toggle-on" id="btn-toggle-snap" title="Snap vertices" aria-pressed="true">
            ${ICONS.magnet}
          </button>
          <button type="button" class="icon-btn" id="btn-toggle-grid" title="Snap grid (20px)" aria-pressed="false">
            ${ICONS.grid}
          </button>
          <button type="button" class="icon-btn toggle-on" id="btn-toggle-radii" title="Show light radii" aria-pressed="true">
            ${ICONS.radii}
          </button>
        </div>

        <!-- CONTEXTUAL DRAW SUB-PILL (visible only when Draw tool is active) -->
        <div class="hud-pill hud-draw-bar" id="draw-bar" role="toolbar" aria-label="Draw options">
          ${swatchesHtml}
          <div class="hud-sep"></div>
          ${sizesHtml}
          <div class="hud-sep"></div>
          <button type="button" class="icon-btn compact" id="btn-draw-eraser" title="Eraser (E)" aria-pressed="false">
            ${ICONS.eraser}
          </button>
          <button type="button" class="icon-btn compact danger" id="btn-clear-strokes" title="Clear Marks">
            ${ICONS.trash}
          </button>
        </div>

        <!-- TOP-RIGHT: Display window + inspector panel toggle -->
        <div class="hud-pill hud-top-right">
          <button type="button" class="icon-btn" id="btn-open-display" title="Open Display Window (Screen B)">
            <span class="status-dot" id="display-status-dot"></span>
            ${ICONS.monitor}
            <span>Display</span>
          </button>

          <div class="menu-anchor">
            <button type="button" class="icon-btn compact" id="btn-display-menu" title="Display options" aria-haspopup="menu">
              ${ICONS.chevronDown}
            </button>
            <div class="dropdown-menu align-right" id="display-menu" role="menu">
              <button type="button" class="menu-item" id="btn-fit-display">
                <span>Fit Display</span>
              </button>
              <button type="button" class="menu-item" id="btn-sync-viewport">
                <span>Sync Viewport</span>
                <span class="check-mark" id="sync-check-dot"></span>
              </button>
              <button type="button" class="menu-item" id="btn-toggle-drag-crosshair">
                <span>Drag Crosshair</span>
                <span class="check-mark on" id="crosshair-check-dot"></span>
              </button>
            </div>
          </div>

          <div class="hud-sep"></div>

          <button type="button" class="icon-btn toggle-on" id="btn-toggle-inspector" title="Toggle Inspector" aria-pressed="true">
            ${ICONS.panelRight}
          </button>
        </div>

        <!-- RIGHT FLOATING INSPECTOR & SCENE DOCK -->
        <aside class="inspector-dock" id="inspector-dock">
          <div class="dock-card" id="selection-card" style="display: none;"></div>

          <div class="dock-card scrollable">
            <div class="dock-header">
              <span class="dock-title">Images</span>
              <div class="dock-actions">
                <span class="dock-count" id="images-count">0</span>
                <button type="button" class="icon-btn compact" id="btn-add-image-inline" title="Add Image / GIF">${ICONS.plus}</button>
              </div>
            </div>
            <div class="compact-list" id="images-list"></div>

            <div class="menu-sep"></div>

            <div class="dock-header">
              <span class="dock-title">Doors</span>
              <span class="dock-count" id="doors-count">0</span>
            </div>
            <div class="compact-list" id="doors-list"></div>

            <div class="menu-sep"></div>

            <div class="dock-header">
              <span class="dock-title">Lights</span>
              <span class="dock-count" id="lights-count">0</span>
            </div>
            <div class="compact-list" id="lights-list"></div>
          </div>
        </aside>

        <!-- BOTTOM-LEFT: Zoom + Editor Fog opacity -->
        <div class="hud-pill hud-bottom-left">
          <button type="button" class="icon-btn compact" id="btn-zoom-out" title="Zoom out (-)">${ICONS.minus}</button>
          <button type="button" class="icon-btn compact zoom-btn-text" id="btn-zoom-fit" title="Fit (0)">100%</button>
          <button type="button" class="icon-btn compact" id="btn-zoom-in" title="Zoom in (+)">${ICONS.plus}</button>
          <div class="hud-sep"></div>
          <div class="fog-control" title="Editor Fog">
            ${ICONS.eye}
            <input type="range" class="slim-slider" id="range-fog-opacity" min="0" max="100" value="56" aria-label="Editor Fog" />
          </div>
        </div>

        <!-- BOTTOM-RIGHT: On-demand shortcuts popover -->
        <div class="hud-pill hud-bottom-right">
          <div class="menu-anchor">
            <button type="button" class="icon-btn compact" id="btn-shortcuts" title="Shortcuts">
              ${ICONS.help}
            </button>
            <div class="shortcuts-popover" id="shortcuts-popover">
              <div class="shortcut-row"><span>Select / Box</span><span class="kbd">V</span></div>
              <div class="shortcut-row"><span>Wall</span><span class="kbd">W</span></div>
              <div class="shortcut-row"><span>Door</span><span class="kbd">D</span></div>
              <div class="shortcut-row"><span>Light</span><span class="kbd">L</span></div>
              <div class="shortcut-row"><span>Draw Marks</span><span class="kbd">P</span></div>
              <div class="shortcut-row"><span>Straight Line</span><span class="kbd">Shift</span></div>
              <div class="shortcut-row"><span>Select All</span><span class="kbd">Ctrl+A</span></div>
              <div class="shortcut-row"><span>End Chain</span><span class="kbd">Esc</span></div>
              <div class="shortcut-row"><span>Pan</span><span class="kbd">Space</span></div>
              <div class="shortcut-row"><span>Fit View</span><span class="kbd">0</span></div>
              <div class="shortcut-row"><span>Delete</span><span class="kbd">Del</span></div>
              <div class="shortcut-row"><span>Undo / Redo</span><span class="kbd">Ctrl+Z/Y</span></div>
              <div class="shortcut-row"><span>Save</span><span class="kbd">Ctrl+S</span></div>
            </div>
          </div>
        </div>

        <input type="file" id="input-image-file" accept="image/*,.gif,.png,.jpg,.jpeg,.webp" multiple hidden />
        <input type="file" id="input-json-file" accept=".json,application/json" hidden />
      </div>
    `;
  }

  private cacheDom(): void {
    this.canvasViewport = this.root.querySelector('#canvas-viewport') as HTMLDivElement;
    this.worldStage = this.root.querySelector('#editor-world-stage') as HTMLDivElement;
    this.imagesLayer = this.root.querySelector('#editor-images-layer') as HTMLDivElement;
    this.drawingsCanvas = this.root.querySelector('#editor-drawings-canvas') as HTMLCanvasElement;
    this.lightingCanvas = this.root.querySelector('#editor-lighting-canvas') as HTMLCanvasElement;
    this.overlayCanvas = this.root.querySelector('#editor-overlay-canvas') as HTMLCanvasElement;
    this.drawBar = this.root.querySelector('#draw-bar') as HTMLDivElement;
    this.fileNameEl = this.root.querySelector('#file-badge-name') as HTMLSpanElement;
    this.dirtyDot = this.root.querySelector('#dirty-dot') as HTMLSpanElement;
    this.displayStatusDot = this.root.querySelector('#display-status-dot') as HTMLSpanElement;
    this.btnUndo = this.root.querySelector('#btn-undo') as HTMLButtonElement;
    this.btnRedo = this.root.querySelector('#btn-redo') as HTMLButtonElement;
    this.zoomValEl = this.root.querySelector('#btn-zoom-fit') as HTMLButtonElement;
    this.inspectorDock = this.root.querySelector('#inspector-dock') as HTMLElement;
    this.selectionCard = this.root.querySelector('#selection-card') as HTMLDivElement;
    this.imagesListEl = this.root.querySelector('#images-list') as HTMLDivElement;
    this.doorsListEl = this.root.querySelector('#doors-list') as HTMLDivElement;
    this.lightsListEl = this.root.querySelector('#lights-list') as HTMLDivElement;
    this.imagesCountEl = this.root.querySelector('#images-count') as HTMLSpanElement;
    this.doorsCountEl = this.root.querySelector('#doors-count') as HTMLSpanElement;
    this.lightsCountEl = this.root.querySelector('#lights-count') as HTMLSpanElement;
    this.toastEl = this.root.querySelector('#editor-toast') as HTMLDivElement;
    this.fileMenu = this.root.querySelector('#file-menu') as HTMLDivElement;
    this.displayMenu = this.root.querySelector('#display-menu') as HTMLDivElement;
    this.shortcutsPopover = this.root.querySelector('#shortcuts-popover') as HTMLDivElement;
    this.syncCheckDot = this.root.querySelector('#sync-check-dot') as HTMLSpanElement;
    this.crosshairCheckDot = this.root.querySelector('#crosshair-check-dot') as HTMLSpanElement;
    this.inputImageFile = this.root.querySelector('#input-image-file') as HTMLInputElement;
    this.inputJsonFile = this.root.querySelector('#input-json-file') as HTMLInputElement;
  }

  private getImagePayloads(): SyncImagePayload[] {
    const payloads: SyncImagePayload[] = [];
    for (const img of this.store.getScene().images) {
      const blob = this.imageBlobs.get(img.id);
      if (blob) payloads.push({ id: img.id, blob });
    }
    return payloads;
  }

  private scheduleCacheSave(): void {
    if (this.isHydrating) return;
    this.autosaver.schedule(() => ({
      scene: this.store.getScene(),
      imageBlobs: this.getImagePayloads(),
      updatedAt: Date.now(),
    }));
  }

  private bindStore(): void {
    this.store.subscribe((scene, { dirty }) => {
      this.selection = pruneSelection(this.selection, scene);
      this.syncImageDom(scene);
      this.renderCanvas();
      this.renderSidebar(scene);
      this.updateTopbarState(scene, dirty);
      this.sync.sendSceneUpdate(scene);
      this.scheduleCacheSave();
    });
  }

  private bindSync(): void {
    this.sync.onMessage((msg) => {
      if (msg.type === 'DISPLAY_READY') {
        this.markDisplayConnected();
        this.sync.sendFullState(
          this.store.getScene(),
          this.getImagePayloads(),
          this.getDisplaySyncSettings()
        );
      } else if (msg.type === 'DISPLAY_PONG') {
        this.markDisplayConnected();
      }
    });

    this.pingIntervalId = window.setInterval(() => {
      this.sync.send({ type: 'EDITOR_PING' });
      if (this.displayConnected && Date.now() - this.lastDisplayPongAt > 5500) {
        this.displayConnected = false;
        this.updateDisplayStatus();
      }
    }, 2200);
  }

  private markDisplayConnected(): void {
    this.displayConnected = true;
    this.lastDisplayPongAt = Date.now();
    this.updateDisplayStatus();
  }

  private updateDisplayStatus(): void {
    this.displayStatusDot.classList.toggle('connected', this.displayConnected);
  }

  private getDisplaySyncSettings(): DisplaySyncSettings {
    return {
      syncViewport: this.syncViewportToDisplay,
      viewport: this.syncViewportToDisplay ? { ...this.viewport } : null,
      showDragCrosshair: this.showDragCrosshair,
    };
  }

  private closeAllPopovers(): void {
    this.fileMenu.classList.remove('open');
    this.displayMenu.classList.remove('open');
    this.shortcutsPopover.classList.remove('open');
  }

  private bindDomEvents(): void {
    window.addEventListener('pointerdown', (e) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest('.menu-anchor')) {
        this.closeAllPopovers();
      }
    });

    // File menu
    this.root.querySelector('#btn-file-menu')?.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = !this.fileMenu.classList.contains('open');
      this.closeAllPopovers();
      if (willOpen) this.fileMenu.classList.add('open');
    });

    const openImagePicker = () => {
      this.closeAllPopovers();
      this.inputImageFile.value = '';
      this.inputImageFile.click();
    };
    this.root.querySelector('#btn-open-image')?.addEventListener('click', openImagePicker);
    this.root.querySelector('#btn-add-image-inline')?.addEventListener('click', openImagePicker);

    this.root.querySelector('#btn-open-json')?.addEventListener('click', () => {
      this.closeAllPopovers();
      this.inputJsonFile.value = '';
      this.inputJsonFile.click();
    });
    this.inputImageFile.addEventListener('change', () => {
      const files = Array.from(this.inputImageFile.files ?? []);
      if (files.length > 0) void this.handleAddImageFiles(files);
    });
    this.inputJsonFile.addEventListener('change', () => {
      const file = this.inputJsonFile.files?.[0];
      if (file) void this.handleLoadJsonFile(file);
    });

    this.root.querySelector('#btn-save')?.addEventListener('click', () => {
      this.closeAllPopovers();
      void this.handleSave(false);
    });
    this.root.querySelector('#btn-save-as')?.addEventListener('click', () => {
      this.closeAllPopovers();
      void this.handleSave(true);
    });
    this.root.querySelector('#btn-load-demo')?.addEventListener('click', () => {
      this.closeAllPopovers();
      void this.loadDemoProject(true);
    });
    const btnInstallApp = this.root.querySelector('#btn-install-app') as HTMLButtonElement | null;
    if (btnInstallApp) {
      onPwaInstallAvailability((available) => {
        btnInstallApp.style.display = available ? 'flex' : 'none';
      });
      btnInstallApp.addEventListener('click', () => {
        this.closeAllPopovers();
        void triggerPwaInstall().then((outcome) => {
          if (outcome === 'accepted') this.showToast('App installed');
        });
      });
    }
    this.root.querySelector('#btn-clear-scene')?.addEventListener('click', () => {
      this.closeAllPopovers();
      const scene = this.store.getScene();
      if (
        scene.segments.length === 0 &&
        scene.lights.length === 0 &&
        scene.strokes.length === 0
      ) {
        return;
      }
      this.selection = emptySelection();
      this.chainStart = null;
      this.store.clearAll({ includeImages: false });
      this.showToast('Cleared scene');
    });
    this.root.querySelector('#btn-reset-cache')?.addEventListener('click', () => {
      this.closeAllPopovers();
      void this.handleResetCache();
    });

    // Undo / Redo
    this.btnUndo.addEventListener('click', () => {
      if (this.store.undo()) {
        this.sync.sendImagesUpdate(this.store.getScene(), this.getImagePayloads());
        this.showToast('Undo');
      }
    });
    this.btnRedo.addEventListener('click', () => {
      if (this.store.redo()) {
        this.sync.sendImagesUpdate(this.store.getScene(), this.getImagePayloads());
        this.showToast('Redo');
      }
    });

    // Tools
    this.root.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.setTool(btn.dataset.tool as EditorTool);
      });
    });

    // Draw sub-pill controls
    this.drawBar.querySelectorAll<HTMLButtonElement>('[data-draw-color]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.drawColor = btn.dataset.drawColor!;
        this.setDrawEraser(false);
        this.drawBar.querySelectorAll<HTMLButtonElement>('[data-draw-color]').forEach((b) => {
          b.classList.toggle('active', b.dataset.drawColor === this.drawColor);
        });
      });
    });

    this.drawBar.querySelectorAll<HTMLButtonElement>('[data-draw-size]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.drawWidth = Number(btn.dataset.drawSize);
        this.setDrawEraser(false);
        this.drawBar.querySelectorAll<HTMLButtonElement>('[data-draw-size]').forEach((b) => {
          b.classList.toggle('active', Number(b.dataset.drawSize) === this.drawWidth);
        });
      });
    });

    this.drawBar.querySelector('#btn-draw-eraser')?.addEventListener('click', () => {
      this.setDrawEraser(!this.drawEraser);
    });

    this.drawBar.querySelector('#btn-clear-strokes')?.addEventListener('click', () => {
      if (this.store.clearStrokes()) {
        this.showToast('Marks cleared');
      }
    });

    // Iconic option toggles
    const btnChain = this.root.querySelector('#btn-toggle-chain') as HTMLButtonElement;
    btnChain.addEventListener('click', () => {
      this.chainWalls = !this.chainWalls;
      btnChain.classList.toggle('toggle-on', this.chainWalls);
      btnChain.setAttribute('aria-pressed', String(this.chainWalls));
      if (!this.chainWalls) this.chainStart = null;
      this.renderOverlayOnly();
    });

    const btnSnap = this.root.querySelector('#btn-toggle-snap') as HTMLButtonElement;
    btnSnap.addEventListener('click', () => {
      this.vertexSnap = !this.vertexSnap;
      btnSnap.classList.toggle('toggle-on', this.vertexSnap);
      btnSnap.setAttribute('aria-pressed', String(this.vertexSnap));
    });

    const btnGrid = this.root.querySelector('#btn-toggle-grid') as HTMLButtonElement;
    btnGrid.addEventListener('click', () => {
      this.gridSnap = !this.gridSnap;
      btnGrid.classList.toggle('toggle-on', this.gridSnap);
      btnGrid.setAttribute('aria-pressed', String(this.gridSnap));
    });

    const btnRadii = this.root.querySelector('#btn-toggle-radii') as HTMLButtonElement;
    btnRadii.addEventListener('click', () => {
      this.showLightRadii = !this.showLightRadii;
      btnRadii.classList.toggle('toggle-on', this.showLightRadii);
      btnRadii.setAttribute('aria-pressed', String(this.showLightRadii));
      this.renderOverlayOnly();
    });

    // Display window & menu
    this.root.querySelector('#btn-open-display')?.addEventListener('click', () => {
      this.openDisplayWindow();
    });

    this.root.querySelector('#btn-display-menu')?.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = !this.displayMenu.classList.contains('open');
      this.closeAllPopovers();
      if (willOpen) this.displayMenu.classList.add('open');
    });

    this.root.querySelector('#btn-fit-display')?.addEventListener('click', () => {
      this.closeAllPopovers();
      this.sync.sendFitDisplay();
      this.showToast('Display fitted');
    });

    this.root.querySelector('#btn-sync-viewport')?.addEventListener('click', () => {
      this.syncViewportToDisplay = !this.syncViewportToDisplay;
      this.syncCheckDot.classList.toggle('on', this.syncViewportToDisplay);
      this.sync.sendViewportUpdate(this.getDisplaySyncSettings());
    });

    this.root.querySelector('#btn-toggle-drag-crosshair')?.addEventListener('click', () => {
      this.showDragCrosshair = !this.showDragCrosshair;
      this.crosshairCheckDot.classList.toggle('on', this.showDragCrosshair);
      this.sync.sendViewportUpdate(this.getDisplaySyncSettings());
    });

    // Inspector dock toggle
    const btnInspector = this.root.querySelector('#btn-toggle-inspector') as HTMLButtonElement;
    btnInspector.addEventListener('click', () => {
      this.inspectorOpen = !this.inspectorOpen;
      this.inspectorDock.classList.toggle('collapsed', !this.inspectorOpen);
      btnInspector.classList.toggle('toggle-on', this.inspectorOpen);
      btnInspector.setAttribute('aria-pressed', String(this.inspectorOpen));
    });

    // Shortcuts popover
    this.root.querySelector('#btn-shortcuts')?.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = !this.shortcutsPopover.classList.contains('open');
      this.closeAllPopovers();
      if (willOpen) this.shortcutsPopover.classList.add('open');
    });

    // Fog slider & zoom
    const rangeFog = this.root.querySelector('#range-fog-opacity') as HTMLInputElement;
    rangeFog.addEventListener('input', () => {
      this.gmFogOpacity = Number(rangeFog.value) / 100;
      this.renderLightingOnly();
    });

    this.root.querySelector('#btn-zoom-in')?.addEventListener('click', () => this.zoomBy(1.2));
    this.root.querySelector('#btn-zoom-out')?.addEventListener('click', () => this.zoomBy(1 / 1.2));
    this.root.querySelector('#btn-zoom-fit')?.addEventListener('click', () => this.fitToViewport());

    // Canvas pointer interactions
    this.canvasViewport.addEventListener('pointerdown', (e) => this.onPointerDown(e));
    this.canvasViewport.addEventListener('pointermove', (e) => this.onPointerMove(e));
    this.canvasViewport.addEventListener('pointerup', (e) => this.onPointerUp(e));
    this.canvasViewport.addEventListener('pointercancel', () => {
      this.cancelActiveDrag();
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

    // Drag & drop multiple files onto canvas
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
      const imgFiles = files.filter(isImageFile);
      const jsonFiles = files.filter(isJsonFile);
      if (imgFiles.length > 0) {
        const dropWorld = this.screenToWorld(e.clientX, e.clientY);
        void this.handleAddImageFiles(imgFiles, dropWorld);
      }
      if (jsonFiles.length > 0) {
        void this.handleLoadJsonFile(jsonFiles[0]);
      }
    });

    window.addEventListener('keydown', (e) => this.onKeyDown(e));
    window.addEventListener('keyup', (e) => {
      if (e.code === 'Space') {
        this.spacePressed = false;
        this.updateCursor();
      }
    });

    window.addEventListener('blur', () => {
      this.cancelActiveDrag();
    });

    window.addEventListener('resize', () => {
      this.applyTransform();
      this.renderOverlayOnly();
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        void this.autosaver.flush();
      }
    });
    window.addEventListener('pagehide', () => {
      if (this.pingIntervalId !== null) window.clearInterval(this.pingIntervalId);
      this.sync.sendActiveDragLights([]);
      void this.autosaver.flush();
    });
  }

  private cancelActiveDrag(): void {
    if (this.drag?.type === 'moveSelection' && this.drag.broadcastingLightIds.length > 0) {
      this.sync.sendActiveDragLights([]);
    }
    if (this.drag?.type === 'drawStroke') {
      this.draftStroke = null;
      this.sync.sendDraftStrokeUpdate(null);
      this.renderDrawingsOnly();
    }
    this.drag = null;
    this.renderOverlayOnly();
  }

  private setDrawEraser(enabled: boolean): void {
    this.drawEraser = enabled;
    const btn = this.drawBar.querySelector('#btn-draw-eraser') as HTMLButtonElement | null;
    if (btn) {
      btn.classList.toggle('active', enabled);
      btn.setAttribute('aria-pressed', String(enabled));
    }
    this.updateCursor();
  }

  private setTool(next: EditorTool): void {
    this.tool = next;
    this.chainStart = null;
    this.root.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tool === next);
    });
    this.drawBar.classList.toggle('visible', next === 'draw');
    this.updateCursor();
    this.renderOverlayOnly();
  }

  private updateCursor(): void {
    if (this.spacePressed || this.drag?.type === 'pan') {
      this.canvasViewport.style.cursor = this.drag?.type === 'pan' ? 'grabbing' : 'grab';
      return;
    }
    if (
      this.tool === 'wall' ||
      this.tool === 'door' ||
      this.tool === 'light' ||
      this.tool === 'draw'
    ) {
      this.canvasViewport.style.cursor = 'crosshair';
      return;
    }
    if (this.hoveredResizeHandle) {
      const c = this.hoveredResizeHandle.corner;
      this.canvasViewport.style.cursor = c === 'nw' || c === 'se' ? 'nwse-resize' : 'nesw-resize';
      return;
    }
    if (
      this.hoveredLightId ||
      this.hoveredEndpoint ||
      this.hoveredRadiusHandle ||
      this.hoveredSegmentId ||
      this.hoveredStrokeId ||
      (this.hoveredImageId && this.selection.imageIds.includes(this.hoveredImageId))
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

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      const scene = this.store.getScene();
      this.selection = {
        lightIds: scene.lights.map((l) => l.id),
        segmentIds: scene.segments.map((s) => s.id),
        imageIds: scene.images.filter((i) => !i.locked).map((i) => i.id),
        strokeIds: scene.strokes.map((st) => st.id),
      };
      this.renderSidebar(scene);
      this.renderOverlayOnly();
      return;
    }

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) {
        if (this.store.redo()) {
          this.sync.sendImagesUpdate(this.store.getScene(), this.getImagePayloads());
          this.showToast('Redo');
        }
      } else {
        if (this.store.undo()) {
          this.sync.sendImagesUpdate(this.store.getScene(), this.getImagePayloads());
          this.showToast('Undo');
        }
      }
      return;
    }

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      if (this.store.redo()) {
        this.sync.sendImagesUpdate(this.store.getScene(), this.getImagePayloads());
        this.showToast('Redo');
      }
      return;
    }

    if (e.code === 'Space') {
      e.preventDefault();
      this.spacePressed = true;
      this.updateCursor();
      return;
    }

    const k = e.key.toLowerCase();
    if (k === 'v' || k === '1') this.setTool('select');
    else if (k === 'w' || k === '2') this.setTool('wall');
    else if (k === 'd' || k === '3') this.setTool('door');
    else if (k === 'l' || k === '4') this.setTool('light');
    else if (k === 'p' || k === '5') {
      this.setDrawEraser(false);
      this.setTool('draw');
    } else if (k === 'e' && this.tool === 'draw') {
      this.setDrawEraser(!this.drawEraser);
    } else if (k === '0') this.fitToViewport();
    else if (k === '+' || k === '=') this.zoomBy(1.2);
    else if (k === '-') this.zoomBy(1 / 1.2);
    else if (e.key === 'Escape') {
      this.closeAllPopovers();
      if (this.chainStart) {
        this.chainStart = null;
      } else {
        this.selection = emptySelection();
        this.renderSidebar(this.store.getScene());
      }
      this.renderOverlayOnly();
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      if (!isSelectionEmpty(this.selection)) {
        e.preventDefault();
        const removedImages = this.selection.imageIds.length > 0;
        this.store.removeSelection(this.selection);
        this.selection = emptySelection();
        if (removedImages) {
          this.sync.sendImagesUpdate(this.store.getScene(), this.getImagePayloads());
        }
        this.renderSidebar(this.store.getScene());
        this.renderOverlayOnly();
      }
    }
  }

  private screenToWorld(clientX: number, clientY: number): Point {
    const rect = this.canvasViewport.getBoundingClientRect();
    const sx = clientX - rect.left - rect.width / 2 - this.viewport.panX;
    const sy = clientY - rect.top - rect.height / 2 - this.viewport.panY;
    return {
      x: sx / this.viewport.zoom,
      y: sy / this.viewport.zoom,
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
    this.snapIndicator =
      snap.snapped && snap.kind !== 'none' ? { point: snap.point, kind: snap.kind } : null;
    return snap.point;
  }

  private onPointerDown(e: PointerEvent): void {
    this.closeAllPopovers();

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

    const world = this.screenToWorld(e.clientX, e.clientY);
    const scene = this.store.getScene();

    // ==================== DRAW / ERASE MARKS MODE ====================
    if (this.tool === 'draw') {
      // Right-click or Eraser mode erases strokes on touch
      if (e.button === 2 || (e.button === 0 && this.drawEraser)) {
        this.drag = { type: 'eraseStrokes', startedTx: false };
        this.canvasViewport.setPointerCapture(e.pointerId);
        this.eraseStrokeAt(world);
        return;
      }
      if (e.button !== 0) return;

      const draft: DrawingStroke = {
        id: 'draft-stroke',
        color: this.drawColor,
        width: this.drawWidth,
        points: [{ x: world.x, y: world.y }],
      };
      this.draftStroke = draft;
      this.drag = {
        type: 'drawStroke',
        startWorld: world,
        stroke: draft,
      };
      this.canvasViewport.setPointerCapture(e.pointerId);
      this.renderDrawingsOnly();
      this.sync.sendDraftStrokeUpdate(draft);
      return;
    }

    if (e.button !== 0) return;

    if (this.tool === 'wall' || this.tool === 'door') {
      const snapped = this.computeSnappedPoint(world);
      if (!this.chainStart) {
        this.chainStart = snapped;
      } else {
        if (distance(this.chainStart, snapped) >= 3) {
          const created = this.store.addSegment(this.chainStart, snapped, this.tool);
          this.selection = singleSelection({ type: 'segment', id: created.id });
          this.chainStart = this.tool === 'wall' && this.chainWalls ? snapped : null;
          this.renderSidebar(this.store.getScene());
        } else {
          this.chainStart = null;
        }
      }
      this.renderOverlayOnly();
      return;
    }

    if (this.tool === 'light') {
      const hit = hitTestScene(scene, world, this.viewport.zoom, this.selection);
      if (hit.lightId) {
        this.selection = singleSelection({ type: 'light', id: hit.lightId });
        const lightIds = [hit.lightId];
        this.drag = {
          type: 'moveSelection',
          startClientX: e.clientX,
          startClientY: e.clientY,
          lastWorld: world,
          clickedDoorId: null,
          broadcastingLightIds: lightIds,
          moved: false,
          startedTx: false,
        };
        this.sync.sendActiveDragLights(lightIds);
        this.canvasViewport.setPointerCapture(e.pointerId);
        this.renderSidebar(scene);
        this.renderOverlayOnly();
        return;
      }

      const added = this.store.addLight(world);
      this.selection = singleSelection({ type: 'light', id: added.id });
      this.renderSidebar(this.store.getScene());
      this.renderOverlayOnly();
      return;
    }

    // ==================== SELECT / MARQUEE / COLLAGE MODE ====================
    const hit = hitTestScene(scene, world, this.viewport.zoom, this.selection);

    // 1. Image corner resize handle
    if (hit.imageResizeHandle) {
      const img = scene.images.find((i) => i.id === hit.imageResizeHandle!.imageId);
      if (img) {
        this.drag = {
          type: 'resizeImage',
          imageId: img.id,
          corner: hit.imageResizeHandle.corner,
          origRect: { x: img.x, y: img.y, width: img.width, height: img.height },
          startedTx: false,
        };
        this.canvasViewport.setPointerCapture(e.pointerId);
        return;
      }
    }

    // 2. Single-light radius handle
    if (hit.radiusHandleLightId) {
      this.drag = {
        type: 'lightRadius',
        lightId: hit.radiusHandleLightId,
        startedTx: false,
      };
      this.canvasViewport.setPointerCapture(e.pointerId);
      return;
    }

    // 3. Segment endpoint handle (only when not multi-selecting)
    if (hit.endpoint && !e.shiftKey && selectionCount(this.selection) <= 1) {
      this.selection = singleSelection({ type: 'segment', id: hit.endpoint.segmentId });
      this.drag = {
        type: 'endpoint',
        segmentId: hit.endpoint.segmentId,
        end: hit.endpoint.end,
        startedTx: false,
      };
      this.canvasViewport.setPointerCapture(e.pointerId);
      this.renderSidebar(scene);
      this.renderOverlayOnly();
      return;
    }

    // 4. Clicked a Light, Segment, or Stroke
    const directItem: SelectionItem | null = hit.lightId
      ? { type: 'light', id: hit.lightId }
      : hit.segment
        ? { type: 'segment', id: hit.segment.id }
        : hit.stroke
          ? { type: 'stroke', id: hit.stroke.id }
          : null;

    if (directItem) {
      if (e.shiftKey) {
        this.selection = toggleItemInSelection(this.selection, directItem);
        this.renderSidebar(scene);
        this.renderOverlayOnly();
        return;
      }

      const alreadySelected = isItemSelected(this.selection, directItem);
      if (!alreadySelected) {
        this.selection = singleSelection(directItem);
      }

      const isSingleDoorClick =
        directItem.type === 'segment' &&
        hit.segment?.kind === 'door' &&
        selectionCount(this.selection) === 1;

      const dragLightIds = [...this.selection.lightIds];
      if (dragLightIds.length > 0) {
        this.sync.sendActiveDragLights(dragLightIds);
      }

      this.drag = {
        type: 'moveSelection',
        startClientX: e.clientX,
        startClientY: e.clientY,
        lastWorld: world,
        clickedDoorId: isSingleDoorClick ? directItem.id : null,
        broadcastingLightIds: dragLightIds,
        moved: false,
        startedTx: false,
      };
      this.canvasViewport.setPointerCapture(e.pointerId);
      this.renderSidebar(scene);
      this.renderOverlayOnly();
      return;
    }

    // 5. Clicked an already-selected unlocked image -> move entire selection!
    if (hit.image && isItemSelected(this.selection, { type: 'image', id: hit.image.id })) {
      if (e.shiftKey) {
        this.selection = toggleItemInSelection(this.selection, { type: 'image', id: hit.image.id });
        this.renderSidebar(scene);
        this.renderOverlayOnly();
        return;
      }

      const dragLightIds = [...this.selection.lightIds];
      if (dragLightIds.length > 0) {
        this.sync.sendActiveDragLights(dragLightIds);
      }

      this.drag = {
        type: 'moveSelection',
        startClientX: e.clientX,
        startClientY: e.clientY,
        lastWorld: world,
        clickedDoorId: null,
        broadcastingLightIds: dragLightIds,
        moved: false,
        startedTx: false,
      };
      this.canvasViewport.setPointerCapture(e.pointerId);
      return;
    }

    // 6. Empty canvas OR unselected image -> marquee box selection (or click to select image)
    this.drag = {
      type: 'marquee',
      startClientX: e.clientX,
      startClientY: e.clientY,
      startWorld: world,
      currentWorld: world,
      baseSelection: e.shiftKey ? this.selection : emptySelection(),
      additive: e.shiftKey,
      clickedUnselectedImageId: hit.image ? hit.image.id : null,
      moved: false,
    };
    this.canvasViewport.setPointerCapture(e.pointerId);
  }

  private eraseStrokeAt(world: Point): void {
    const hit = hitTestStroke(this.store.getScene().strokes, world, this.viewport.zoom);
    if (!hit) return;
    if (this.drag?.type === 'eraseStrokes' && !this.drag.startedTx) {
      this.store.beginTransaction();
      this.drag.startedTx = true;
    }
    this.store.removeStroke(hit.id, { recordHistory: false });
  }

  private onPointerMove(e: PointerEvent): void {
    const world = this.screenToWorld(e.clientX, e.clientY);
    this.cursorWorld = world;
    const scene = this.store.getScene();

    if (this.drag) {
      switch (this.drag.type) {
        case 'pan': {
          this.viewport.panX = this.drag.originPanX + (e.clientX - this.drag.startClientX);
          this.viewport.panY = this.drag.originPanY + (e.clientY - this.drag.startClientY);
          this.applyTransform();
          this.renderOverlayOnly();
          break;
        }
        case 'drawStroke': {
          if (e.shiftKey) {
            this.drag.stroke.points = [
              { x: this.drag.startWorld.x, y: this.drag.startWorld.y },
              { x: world.x, y: world.y },
            ];
          } else {
            const pts = this.drag.stroke.points;
            const prev = pts[pts.length - 1];
            if (!prev || distance(prev, world) >= 1.5 / Math.max(0.5, this.viewport.zoom)) {
              pts.push({ x: world.x, y: world.y });
            }
          }
          this.draftStroke = this.drag.stroke;
          this.renderDrawingsOnly();
          this.sync.sendDraftStrokeUpdate(this.drag.stroke);
          break;
        }
        case 'eraseStrokes': {
          this.eraseStrokeAt(world);
          break;
        }
        case 'marquee': {
          const moveDist = Math.hypot(
            e.clientX - this.drag.startClientX,
            e.clientY - this.drag.startClientY
          );
          if (moveDist > 4) {
            this.drag.moved = true;
          }
          this.drag.currentWorld = world;
          if (this.drag.moved) {
            const rect = normalizeRect(this.drag.startWorld, this.drag.currentWorld);
            this.selection = computeMarqueeSelection(
              scene,
              rect,
              this.drag.additive ? this.drag.baseSelection : undefined
            );
            this.renderSidebar(scene);
          }
          this.renderOverlayOnly();
          break;
        }
        case 'moveSelection': {
          const moveDist = Math.hypot(
            e.clientX - this.drag.startClientX,
            e.clientY - this.drag.startClientY
          );
          if (moveDist > 4) {
            this.drag.moved = true;
          }
          if (this.drag.moved) {
            const dx = world.x - this.drag.lastWorld.x;
            const dy = world.y - this.drag.lastWorld.y;
            if (Math.abs(dx) > 1e-4 || Math.abs(dy) > 1e-4) {
              if (!this.drag.startedTx) {
                this.store.beginTransaction();
                this.drag.startedTx = true;
              }
              this.drag.lastWorld = world;
              this.store.moveSelection(this.selection, dx, dy, { recordHistory: false });
            }
          }
          break;
        }
        case 'lightRadius': {
          const targetLightId = this.drag.lightId;
          const light = scene.lights.find((l) => l.id === targetLightId);
          if (light) {
            if (!this.drag.startedTx) {
              this.store.beginTransaction();
              this.drag.startedTx = true;
            }
            const nextRadius = Math.max(10, Math.round(distance(world, { x: light.x, y: light.y })));
            this.store.updateLight(light.id, { radius: nextRadius }, { recordHistory: false });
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
        case 'resizeImage': {
          if (!this.drag.startedTx) {
            this.store.beginTransaction();
            this.drag.startedTx = true;
          }
          const resized = computeResizedRect(this.drag.origRect, this.drag.corner, world, {
            preserveAspect: e.shiftKey,
            minSize: 32,
          });
          this.store.updateImage(
            this.drag.imageId,
            {
              x: resized.x,
              y: resized.y,
              width: resized.width,
              height: resized.height,
            },
            { recordHistory: false }
          );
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
      this.hoveredImageId = null;
      this.hoveredStrokeId = null;
      this.hoveredEndpoint = null;
      this.hoveredRadiusHandle = false;
      this.hoveredResizeHandle = null;
      this.renderOverlayOnly();
    } else if (this.tool === 'draw') {
      this.snapIndicator = null;
      this.hoveredLightId = null;
      this.hoveredSegmentId = null;
      this.hoveredImageId = null;
      this.hoveredEndpoint = null;
      this.hoveredRadiusHandle = false;
      this.hoveredResizeHandle = null;
      this.hoveredStrokeId = this.drawEraser
        ? (hitTestStroke(scene.strokes, world, this.viewport.zoom)?.id ?? null)
        : null;
      this.updateCursor();
      this.renderOverlayOnly();
    } else {
      this.snapIndicator = null;
      const hit = hitTestScene(scene, world, this.viewport.zoom, this.selection);
      this.hoveredResizeHandle = hit.imageResizeHandle;
      this.hoveredRadiusHandle = hit.radiusHandleLightId !== null;
      this.hoveredLightId = hit.lightId;
      this.hoveredEndpoint = hit.endpoint;
      this.hoveredSegmentId = hit.segment?.id ?? null;
      this.hoveredStrokeId = hit.stroke?.id ?? null;
      this.hoveredImageId = hit.image?.id ?? null;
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

    if (finished.type === 'moveSelection') {
      if (finished.broadcastingLightIds.length > 0) {
        this.sync.sendActiveDragLights([]);
      }
      if (finished.clickedDoorId && !finished.moved) {
        this.store.toggleDoor(finished.clickedDoorId);
      }
    } else if (finished.type === 'drawStroke') {
      const simplified = simplifyStrokePoints(finished.stroke.points, 2.0);
      this.draftStroke = null;
      this.sync.sendDraftStrokeUpdate(null);
      if (simplified.length > 0) {
        this.store.addStroke(simplified, finished.stroke.color, finished.stroke.width);
      } else {
        this.renderDrawingsOnly();
      }
    } else if (finished.type === 'marquee' && !finished.moved) {
      if (finished.clickedUnselectedImageId) {
        const imgItem: SelectionItem = { type: 'image', id: finished.clickedUnselectedImageId };
        this.selection = finished.additive
          ? toggleItemInSelection(finished.baseSelection, imgItem)
          : singleSelection(imgItem);
      } else if (!finished.additive) {
        this.selection = emptySelection();
      }
      this.renderSidebar(this.store.getScene());
    }

    this.updateCursor();
    this.renderOverlayOnly();
  }

  private syncImageDom(scene: SceneData): void {
    const existing = new Map<string, HTMLImageElement>();
    this.imagesLayer.querySelectorAll<HTMLImageElement>('img[data-img-id]').forEach((el) => {
      existing.set(el.dataset.imgId!, el);
    });

    const activeIds = new Set<string>();
    scene.images.forEach((item, index) => {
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

  private renderCanvas(): void {
    this.renderDrawingsOnly();
    this.renderLightingOnly();
    this.renderOverlayOnly();
  }

  private renderDrawingsOnly(): void {
    const rect = this.canvasViewport.getBoundingClientRect();
    this.renderer.renderDrawings(this.drawingsCanvas, this.store.getScene(), {
      viewport: this.viewport,
      viewportWidth: rect.width || window.innerWidth,
      viewportHeight: rect.height || window.innerHeight,
      draftStroke: this.draftStroke,
    });
  }

  private renderLightingOnly(): void {
    const rect = this.canvasViewport.getBoundingClientRect();
    this.renderer.renderLightingMask(this.lightingCanvas, this.store.getScene(), {
      fogOpacity: this.gmFogOpacity,
      viewport: this.viewport,
      viewportWidth: rect.width || window.innerWidth,
      viewportHeight: rect.height || window.innerHeight,
      clipToImages: true,
    });
  }

  private renderOverlayOnly(): void {
    const rect = this.canvasViewport.getBoundingClientRect();
    const draftEnd =
      this.chainStart && this.cursorWorld
        ? (this.snapIndicator?.point ?? this.cursorWorld)
        : null;

    const marqueeRect =
      this.drag?.type === 'marquee' && this.drag.moved
        ? normalizeRect(this.drag.startWorld, this.drag.currentWorld)
        : null;

    this.renderer.renderEditorOverlay(this.overlayCanvas, this.store.getScene(), {
      selection: this.selection,
      hoveredSegmentId: this.hoveredSegmentId,
      hoveredLightId: this.hoveredLightId,
      hoveredImageId: this.hoveredImageId,
      hoveredStrokeId: this.hoveredStrokeId,
      hoveredEndpoint: this.hoveredEndpoint,
      hoveredRadiusHandle: this.hoveredRadiusHandle,
      hoveredResizeHandle: this.hoveredResizeHandle,
      draftLine:
        this.chainStart && draftEnd && (this.tool === 'wall' || this.tool === 'door')
          ? { start: this.chainStart, end: draftEnd, kind: this.tool }
          : null,
      snapIndicator: this.snapIndicator,
      marqueeRect,
      viewport: this.viewport,
      viewportWidth: rect.width || window.innerWidth,
      viewportHeight: rect.height || window.innerHeight,
      showLightRadii: this.showLightRadii,
    });
  }

  private updateTopbarState(scene: SceneData, dirty: boolean): void {
    this.fileNameEl.textContent = scene.imageName ?? 'Untitled';
    this.dirtyDot.classList.toggle('active', dirty);
    this.btnUndo.disabled = !this.store.canUndo();
    this.btnRedo.disabled = !this.store.canRedo();
  }

  private renderSidebar(scene: SceneData): void {
    this.renderSelectionCard(scene);
    this.renderImagesList(scene);
    this.renderDoorsList(scene);
    this.renderLightsList(scene);
  }

  private renderSelectionCard(scene: SceneData): void {
    const total = selectionCount(this.selection);
    if (total === 0) {
      this.mountedInspectorKey = null;
      this.selectionCard.style.display = 'none';
      this.selectionCard.innerHTML = '';
      return;
    }

    this.selectionCard.style.display = 'flex';

    if (total > 1) {
      const bulkKey = `bulk:${this.selection.imageIds.join(',')}|${this.selection.segmentIds.join(',')}|${this.selection.lightIds.join(',')}|${this.selection.strokeIds.join(',')}`;
      if (this.mountedInspectorKey !== bulkKey) {
        this.mountedInspectorKey = bulkKey;
        this.renderBulkInspector(scene);
      }
      return;
    }

    const single = getSingleSelectedItem(this.selection)!;
    if (single.type === 'light') {
      const light = scene.lights.find((l) => l.id === single.id);
      if (!light) return;
      const key = `light:${light.id}`;
      if (this.mountedInspectorKey === key) {
        this.patchLightInspector(light);
      } else {
        this.mountedInspectorKey = key;
        this.renderLightInspector(light);
      }
    } else if (single.type === 'segment') {
      const seg = scene.segments.find((s) => s.id === single.id);
      if (!seg) return;
      const key = `segment:${seg.id}:${seg.kind}`;
      if (this.mountedInspectorKey === key) {
        this.patchSegmentInspector(seg);
      } else {
        this.mountedInspectorKey = key;
        this.renderSegmentInspector(seg);
      }
    } else if (single.type === 'stroke') {
      const st = scene.strokes.find((s) => s.id === single.id);
      if (!st) return;
      const key = `stroke:${st.id}`;
      if (this.mountedInspectorKey === key) {
        this.patchStrokeInspector(st);
      } else {
        this.mountedInspectorKey = key;
        this.renderStrokeInspector(st);
      }
    } else {
      const img = scene.images.find((i) => i.id === single.id);
      if (!img) return;
      const key = `image:${img.id}`;
      if (this.mountedInspectorKey === key) {
        this.patchImageInspector(img);
      } else {
        this.mountedInspectorKey = key;
        this.renderImageInspector(img);
      }
    }
  }

  private renderStrokeInspector(stroke: DrawingStroke): void {
    const id = stroke.id;
    const swatches = DRAW_COLORS.map(
      (c) => `
        <button type="button" class="swatch-btn ${stroke.color === c.hex ? 'active' : ''}" data-sel-stroke-color="${c.hex}" title="${c.name}">
          <span class="swatch-dot" style="background:${c.hex};"></span>
        </button>
      `
    ).join('');

    const sizes = DRAW_SIZES.map(
      (s) => `
        <button type="button" class="size-btn ${Math.round(stroke.width) === s.size ? 'active' : ''}" data-sel-stroke-size="${s.size}" title="Size ${s.label}">
          <span class="size-dot" style="width:${s.dot}px;height:${s.dot}px;"></span>
        </button>
      `
    ).join('');

    this.selectionCard.innerHTML = `
      <div class="dock-header">
        <span class="dock-title">Mark</span>
        <div class="dock-actions">
          <button type="button" class="icon-btn compact danger" id="btn-del-stroke" title="Delete">${ICONS.trash}</button>
        </div>
      </div>

      <div class="prop-row" style="gap: 4px; justify-content: flex-start;">${swatches}</div>
      <div class="prop-row">
        <span class="prop-label">Size</span>
        <div class="dock-actions">${sizes}</div>
      </div>
    `;

    this.selectionCard.querySelectorAll<HTMLButtonElement>('[data-sel-stroke-color]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.store.updateStroke(id, { color: btn.dataset.selStrokeColor! });
      });
    });

    this.selectionCard.querySelectorAll<HTMLButtonElement>('[data-sel-stroke-size]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.store.updateStroke(id, { width: Number(btn.dataset.selStrokeSize) });
      });
    });

    this.selectionCard.querySelector('#btn-del-stroke')?.addEventListener('click', () => {
      this.store.removeStroke(id);
      this.selection = emptySelection();
      this.renderSidebar(this.store.getScene());
      this.renderOverlayOnly();
    });
  }

  private patchStrokeInspector(stroke: DrawingStroke): void {
    this.selectionCard.querySelectorAll<HTMLButtonElement>('[data-sel-stroke-color]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.selStrokeColor === stroke.color);
    });
    this.selectionCard.querySelectorAll<HTMLButtonElement>('[data-sel-stroke-size]').forEach((btn) => {
      btn.classList.toggle('active', Number(btn.dataset.selStrokeSize) === Math.round(stroke.width));
    });
  }

  private renderBulkInspector(scene: SceneData): void {
    const total = selectionCount(this.selection);
    const selLights = scene.lights.filter((l) => this.selection.lightIds.includes(l.id));
    const selDoors = scene.segments.filter(
      (s) => s.kind === 'door' && this.selection.segmentIds.includes(s.id)
    );

    const parts: string[] = [];
    if (this.selection.imageIds.length) parts.push(`${this.selection.imageIds.length} img`);
    if (this.selection.segmentIds.length) parts.push(`${this.selection.segmentIds.length} seg`);
    if (selLights.length) parts.push(`${selLights.length} light`);
    if (this.selection.strokeIds.length) parts.push(`${this.selection.strokeIds.length} mark`);

    this.selectionCard.innerHTML = `
      <div class="dock-header">
        <span class="dock-title">${total} Selected</span>
        <div class="dock-actions">
          <button type="button" class="icon-btn compact danger" id="btn-del-bulk" title="Delete selected">${ICONS.trash}</button>
        </div>
      </div>

      <div class="prop-label">${parts.join(' · ')}</div>

      ${
        selLights.length > 0
          ? `
        <div class="prop-row">
          <span class="prop-label">Power</span>
          <div class="segmented" style="width: 112px;">
            <button type="button" class="seg-btn" data-bulk-power="on">On</button>
            <button type="button" class="seg-btn" data-bulk-power="off">Off</button>
          </div>
        </div>
        <div class="prop-row">
          <span class="prop-label">Falloff</span>
          <div class="segmented" style="width: 112px;">
            <button type="button" class="seg-btn" data-bulk-falloff="soft">Soft</button>
            <button type="button" class="seg-btn" data-bulk-falloff="hard">Hard</button>
          </div>
        </div>
      `
          : ''
      }

      ${
        selDoors.length > 0
          ? `
        <div class="prop-row">
          <span class="prop-label">Doors</span>
          <div class="segmented" style="width: 112px;">
            <button type="button" class="seg-btn" data-bulk-door="closed">Closed</button>
            <button type="button" class="seg-btn" data-bulk-door="open">Open</button>
          </div>
        </div>
      `
          : ''
      }
    `;

    this.selectionCard.querySelector('#btn-del-bulk')?.addEventListener('click', () => {
      const hadImages = this.selection.imageIds.length > 0;
      this.store.removeSelection(this.selection);
      this.selection = emptySelection();
      if (hadImages) {
        this.sync.sendImagesUpdate(this.store.getScene(), this.getImagePayloads());
      }
      this.renderSidebar(this.store.getScene());
      this.renderOverlayOnly();
    });

    this.selectionCard.querySelectorAll<HTMLButtonElement>('[data-bulk-power]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.store.setLightsPatchBulk(this.selection.lightIds, {
          enabled: btn.dataset.bulkPower === 'on',
        });
      });
    });

    this.selectionCard.querySelectorAll<HTMLButtonElement>('[data-bulk-falloff]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.store.setLightsPatchBulk(this.selection.lightIds, {
          gradient: btn.dataset.bulkFalloff === 'soft',
        });
      });
    });

    this.selectionCard.querySelectorAll<HTMLButtonElement>('[data-bulk-door]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.store.setDoorsStateBulk(
          selDoors.map((d) => d.id),
          btn.dataset.bulkDoor === 'open'
        );
      });
    });
  }

  private renderImageInspector(img: MapImageItem): void {
    const id = img.id;
    this.selectionCard.innerHTML = `
      <div class="dock-header">
        <span class="dock-title">Image</span>
        <div class="dock-actions">
          <button type="button" class="icon-btn compact" id="btn-img-up" title="Bring forward">${ICONS.arrowUp}</button>
          <button type="button" class="icon-btn compact" id="btn-img-down" title="Send backward">${ICONS.arrowDown}</button>
          <button type="button" class="icon-btn compact ${img.locked ? 'toggle-on' : ''}" id="btn-img-lock" title="${img.locked ? 'Unlock' : 'Lock'}">${img.locked ? ICONS.lock : ICONS.unlock}</button>
          <button type="button" class="icon-btn compact danger" id="btn-img-del" title="Delete">${ICONS.trash}</button>
        </div>
      </div>

      <input id="inp-img-name" class="text-input" type="text" value="${escapeAttr(img.name)}" placeholder="Name" />

      <div class="slider-row">
        <div class="slider-head">
          <span class="prop-label">Opacity</span>
          <span class="slider-val" id="val-img-opacity">${Math.round(img.opacity * 100)}%</span>
        </div>
        <input id="inp-img-opacity" class="slim-slider" type="range" min="10" max="100" step="5" value="${Math.round(img.opacity * 100)}" />
      </div>

      <div class="prop-grid-2">
        <label class="field-inline">
          <span class="field-prefix">X</span>
          <input id="inp-img-x" class="num-input" type="number" value="${Math.round(img.x)}" />
        </label>
        <label class="field-inline">
          <span class="field-prefix">Y</span>
          <input id="inp-img-y" class="num-input" type="number" value="${Math.round(img.y)}" />
        </label>
      </div>

      <div class="prop-grid-2">
        <label class="field-inline">
          <span class="field-prefix">W</span>
          <input id="inp-img-w" class="num-input" type="number" min="24" value="${Math.round(img.width)}" />
        </label>
        <label class="field-inline">
          <span class="field-prefix">H</span>
          <input id="inp-img-h" class="num-input" type="number" min="24" value="${Math.round(img.height)}" />
        </label>
      </div>
    `;

    const inpName = this.selectionCard.querySelector('#inp-img-name') as HTMLInputElement;
    inpName.addEventListener('change', () => {
      const trimmed = inpName.value.trim();
      if (trimmed) this.store.updateImage(id, { name: trimmed });
    });

    const inpOpacity = this.selectionCard.querySelector('#inp-img-opacity') as HTMLInputElement;
    let opTx = false;
    inpOpacity.addEventListener('pointerdown', () => {
      if (!opTx) {
        this.store.beginTransaction();
        opTx = true;
      }
    });
    inpOpacity.addEventListener('input', () => {
      this.store.updateImage(id, { opacity: Number(inpOpacity.value) / 100 }, { recordHistory: false });
    });
    inpOpacity.addEventListener('change', () => {
      opTx = false;
    });

    const inpX = this.selectionCard.querySelector('#inp-img-x') as HTMLInputElement;
    const inpY = this.selectionCard.querySelector('#inp-img-y') as HTMLInputElement;
    const inpW = this.selectionCard.querySelector('#inp-img-w') as HTMLInputElement;
    const inpH = this.selectionCard.querySelector('#inp-img-h') as HTMLInputElement;

    inpX.addEventListener('change', () => {
      const v = Number(inpX.value);
      if (Number.isFinite(v)) this.store.updateImage(id, { x: v });
    });
    inpY.addEventListener('change', () => {
      const v = Number(inpY.value);
      if (Number.isFinite(v)) this.store.updateImage(id, { y: v });
    });
    inpW.addEventListener('change', () => {
      const v = Number(inpW.value);
      if (Number.isFinite(v) && v >= 24) this.store.updateImage(id, { width: v });
    });
    inpH.addEventListener('change', () => {
      const v = Number(inpH.value);
      if (Number.isFinite(v) && v >= 24) this.store.updateImage(id, { height: v });
    });

    this.selectionCard.querySelector('#btn-img-up')?.addEventListener('click', () => {
      this.store.reorderImage(id, 'forward');
    });
    this.selectionCard.querySelector('#btn-img-down')?.addEventListener('click', () => {
      this.store.reorderImage(id, 'backward');
    });
    this.selectionCard.querySelector('#btn-img-lock')?.addEventListener('click', () => {
      const latest = this.store.getScene().images.find((i) => i.id === id);
      if (latest) this.store.updateImage(id, { locked: !latest.locked });
    });
    this.selectionCard.querySelector('#btn-img-del')?.addEventListener('click', () => {
      this.store.removeImage(id);
      this.selection = emptySelection();
      this.sync.sendImagesUpdate(this.store.getScene(), this.getImagePayloads());
      this.renderSidebar(this.store.getScene());
      this.renderOverlayOnly();
    });
  }

  private patchImageInspector(img: MapImageItem): void {
    const active = document.activeElement;
    const inpName = this.selectionCard.querySelector('#inp-img-name') as HTMLInputElement | null;
    if (inpName && active !== inpName) inpName.value = img.name;

    const opPct = String(Math.round(img.opacity * 100));
    const inpOp = this.selectionCard.querySelector('#inp-img-opacity') as HTMLInputElement | null;
    if (inpOp && active !== inpOp) inpOp.value = opPct;
    const valOp = this.selectionCard.querySelector('#val-img-opacity');
    if (valOp) valOp.textContent = `${opPct}%`;

    const inpX = this.selectionCard.querySelector('#inp-img-x') as HTMLInputElement | null;
    const inpY = this.selectionCard.querySelector('#inp-img-y') as HTMLInputElement | null;
    const inpW = this.selectionCard.querySelector('#inp-img-w') as HTMLInputElement | null;
    const inpH = this.selectionCard.querySelector('#inp-img-h') as HTMLInputElement | null;
    if (inpX && active !== inpX) inpX.value = String(Math.round(img.x));
    if (inpY && active !== inpY) inpY.value = String(Math.round(img.y));
    if (inpW && active !== inpW) inpW.value = String(Math.round(img.width));
    if (inpH && active !== inpH) inpH.value = String(Math.round(img.height));

    const btnLock = this.selectionCard.querySelector('#btn-img-lock') as HTMLButtonElement | null;
    if (btnLock) {
      btnLock.classList.toggle('toggle-on', img.locked);
      btnLock.title = img.locked ? 'Unlock' : 'Lock';
      btnLock.innerHTML = img.locked ? ICONS.lock : ICONS.unlock;
    }
  }

  private renderLightInspector(light: LightSource): void {
    const id = light.id;
    this.selectionCard.innerHTML = `
      <div class="dock-header">
        <span class="dock-title">Light</span>
        <div class="dock-actions">
          <button type="button" class="icon-btn compact" id="btn-dup-light" title="Duplicate">${ICONS.copy}</button>
          <button type="button" class="icon-btn compact danger" id="btn-del-light" title="Delete">${ICONS.trash}</button>
        </div>
      </div>

      <input id="inp-light-label" class="text-input" type="text" value="${escapeAttr(light.label ?? '')}" placeholder="Name" />

      <div class="prop-row">
        <span class="prop-label">Power</span>
        <div class="segmented" style="width: 112px;">
          <button type="button" class="seg-btn ${light.enabled ? 'active' : ''}" data-power="on">On</button>
          <button type="button" class="seg-btn ${!light.enabled ? 'active' : ''}" data-power="off">Off</button>
        </div>
      </div>

      <div class="prop-row">
        <span class="prop-label">Falloff</span>
        <div class="segmented" style="width: 112px;">
          <button type="button" class="seg-btn ${light.gradient ? 'active' : ''}" data-falloff="soft">Soft</button>
          <button type="button" class="seg-btn ${!light.gradient ? 'active' : ''}" data-falloff="hard">Hard</button>
        </div>
      </div>

      <div class="slider-row">
        <div class="slider-head">
          <span class="prop-label">Radius</span>
          <span class="slider-val" id="val-light-radius">${Math.round(light.radius)} px</span>
        </div>
        <input id="inp-light-radius-range" class="slim-slider" type="range" min="15" max="1400" step="5" value="${Math.round(light.radius)}" />
      </div>

      <div class="slider-row">
        <div class="slider-head">
          <span class="prop-label">Intensity</span>
          <span class="slider-val" id="val-light-intensity">${Math.round(light.intensity * 100)}%</span>
        </div>
        <input id="inp-light-intensity" class="slim-slider" type="range" min="10" max="100" step="5" value="${Math.round(light.intensity * 100)}" />
      </div>

      <div class="prop-grid-2">
        <label class="field-inline">
          <span class="field-prefix">X</span>
          <input id="inp-light-x" class="num-input" type="number" value="${Math.round(light.x)}" />
        </label>
        <label class="field-inline">
          <span class="field-prefix">Y</span>
          <input id="inp-light-y" class="num-input" type="number" value="${Math.round(light.y)}" />
        </label>
      </div>
    `;

    const inpLabel = this.selectionCard.querySelector('#inp-light-label') as HTMLInputElement;
    inpLabel.addEventListener('change', () => {
      this.store.updateLight(id, { label: inpLabel.value.trim() || undefined });
    });

    this.selectionCard.querySelectorAll<HTMLButtonElement>('[data-power]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.store.updateLight(id, { enabled: btn.dataset.power === 'on' });
      });
    });

    this.selectionCard.querySelectorAll<HTMLButtonElement>('[data-falloff]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.store.updateLight(id, { gradient: btn.dataset.falloff === 'soft' });
      });
    });

    const inpRadius = this.selectionCard.querySelector('#inp-light-radius-range') as HTMLInputElement;
    let radiusTx = false;
    inpRadius.addEventListener('pointerdown', () => {
      if (!radiusTx) {
        this.store.beginTransaction();
        radiusTx = true;
      }
    });
    inpRadius.addEventListener('input', () => {
      this.store.updateLight(id, { radius: Number(inpRadius.value) }, { recordHistory: false });
    });
    inpRadius.addEventListener('change', () => {
      radiusTx = false;
    });

    const inpIntensity = this.selectionCard.querySelector('#inp-light-intensity') as HTMLInputElement;
    let intensityTx = false;
    inpIntensity.addEventListener('pointerdown', () => {
      if (!intensityTx) {
        this.store.beginTransaction();
        intensityTx = true;
      }
    });
    inpIntensity.addEventListener('input', () => {
      this.store.updateLight(
        id,
        { intensity: Number(inpIntensity.value) / 100 },
        { recordHistory: false }
      );
    });
    inpIntensity.addEventListener('change', () => {
      intensityTx = false;
    });

    const inpX = this.selectionCard.querySelector('#inp-light-x') as HTMLInputElement;
    const inpY = this.selectionCard.querySelector('#inp-light-y') as HTMLInputElement;
    inpX.addEventListener('change', () => {
      const val = Number(inpX.value);
      if (Number.isFinite(val)) this.store.updateLight(id, { x: val });
    });
    inpY.addEventListener('change', () => {
      const val = Number(inpY.value);
      if (Number.isFinite(val)) this.store.updateLight(id, { y: val });
    });

    this.selectionCard.querySelector('#btn-dup-light')?.addEventListener('click', () => {
      const dup = this.store.duplicateLight(id);
      if (dup) {
        this.selection = singleSelection({ type: 'light', id: dup.id });
        this.renderSidebar(this.store.getScene());
        this.renderOverlayOnly();
      }
    });

    this.selectionCard.querySelector('#btn-del-light')?.addEventListener('click', () => {
      this.store.removeLight(id);
      this.selection = emptySelection();
      this.renderSidebar(this.store.getScene());
      this.renderOverlayOnly();
    });
  }

  private patchLightInspector(light: LightSource): void {
    const active = document.activeElement;
    const inpLabel = this.selectionCard.querySelector('#inp-light-label') as HTMLInputElement | null;
    if (inpLabel && active !== inpLabel) inpLabel.value = light.label ?? '';

    this.selectionCard.querySelectorAll<HTMLButtonElement>('[data-power]').forEach((btn) => {
      btn.classList.toggle('active', (btn.dataset.power === 'on') === light.enabled);
    });
    this.selectionCard.querySelectorAll<HTMLButtonElement>('[data-falloff]').forEach((btn) => {
      btn.classList.toggle('active', (btn.dataset.falloff === 'soft') === light.gradient);
    });

    const radStr = String(Math.round(light.radius));
    const inpRad = this.selectionCard.querySelector('#inp-light-radius-range') as HTMLInputElement | null;
    if (inpRad && active !== inpRad) inpRad.value = radStr;
    const valRad = this.selectionCard.querySelector('#val-light-radius');
    if (valRad) valRad.textContent = `${radStr} px`;

    const intStr = String(Math.round(light.intensity * 100));
    const inpInt = this.selectionCard.querySelector('#inp-light-intensity') as HTMLInputElement | null;
    if (inpInt && active !== inpInt) inpInt.value = intStr;
    const valInt = this.selectionCard.querySelector('#val-light-intensity');
    if (valInt) valInt.textContent = `${intStr}%`;

    const inpX = this.selectionCard.querySelector('#inp-light-x') as HTMLInputElement | null;
    const inpY = this.selectionCard.querySelector('#inp-light-y') as HTMLInputElement | null;
    if (inpX && active !== inpX) inpX.value = String(Math.round(light.x));
    if (inpY && active !== inpY) inpY.value = String(Math.round(light.y));
  }

  private renderSegmentInspector(seg: Segment): void {
    const isDoor = seg.kind === 'door';
    const id = seg.id;

    this.selectionCard.innerHTML = `
      <div class="dock-header">
        <span class="dock-title">${isDoor ? 'Door' : 'Wall'}</span>
        <div class="dock-actions">
          <button type="button" class="icon-btn compact" id="btn-convert-seg" title="${isDoor ? 'Convert to Wall' : 'Convert to Door'}">${ICONS.swap}</button>
          <button type="button" class="icon-btn compact danger" id="btn-del-seg" title="Delete">${ICONS.trash}</button>
        </div>
      </div>

      ${
        isDoor
          ? `
        <input id="inp-seg-label" class="text-input" type="text" value="${escapeAttr(seg.label ?? '')}" placeholder="Name" />
        <div class="segmented">
          <button type="button" class="seg-btn ${!seg.open ? 'active-amber' : ''}" data-door-state="closed">Closed</button>
          <button type="button" class="seg-btn ${seg.open ? 'active-green' : ''}" data-door-state="open">Open</button>
        </div>
      `
          : ''
      }
    `;

    const inpLabel = this.selectionCard.querySelector('#inp-seg-label') as HTMLInputElement | null;
    inpLabel?.addEventListener('change', () => {
      this.store.updateSegment(id, { label: inpLabel.value.trim() || undefined });
    });

    this.selectionCard.querySelectorAll<HTMLButtonElement>('[data-door-state]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.store.updateSegment(id, { open: btn.dataset.doorState === 'open' });
      });
    });

    this.selectionCard.querySelector('#btn-convert-seg')?.addEventListener('click', () => {
      this.store.updateSegment(id, {
        kind: isDoor ? 'wall' : 'door',
        open: false,
        label: isDoor ? undefined : 'Door',
      });
    });

    this.selectionCard.querySelector('#btn-del-seg')?.addEventListener('click', () => {
      this.store.removeSegment(id);
      this.selection = emptySelection();
      this.renderSidebar(this.store.getScene());
      this.renderOverlayOnly();
    });
  }

  private patchSegmentInspector(seg: Segment): void {
    const active = document.activeElement;
    const inpLabel = this.selectionCard.querySelector('#inp-seg-label') as HTMLInputElement | null;
    if (inpLabel && active !== inpLabel) inpLabel.value = seg.label ?? '';

    this.selectionCard.querySelectorAll<HTMLButtonElement>('[data-door-state]').forEach((btn) => {
      const isOpenBtn = btn.dataset.doorState === 'open';
      btn.classList.toggle('active-green', isOpenBtn && seg.open);
      btn.classList.toggle('active-amber', !isOpenBtn && !seg.open);
    });
  }

  private renderImagesList(scene: SceneData): void {
    this.imagesCountEl.textContent = String(scene.images.length);
    if (scene.images.length === 0) {
      this.imagesListEl.innerHTML = '';
      return;
    }

    const reversed = [...scene.images].reverse();
    this.imagesListEl.innerHTML = reversed
      .map((img) => {
        const selected = this.selection.imageIds.includes(img.id);
        return `
          <div class="list-row ${selected ? 'selected' : ''}" data-select-img="${escapeAttr(img.id)}">
            <span class="list-name">${escapeHtml(img.name)}</span>
            <button type="button" class="icon-btn compact ${img.locked ? 'toggle-on' : ''}" data-lock-img="${escapeAttr(img.id)}" title="${img.locked ? 'Unlock' : 'Lock'}">
              ${img.locked ? ICONS.lock : ICONS.unlock}
            </button>
          </div>
        `;
      })
      .join('');

    this.imagesListEl.querySelectorAll<HTMLElement>('[data-select-img]').forEach((el) => {
      el.addEventListener('click', (e) => {
        const item: SelectionItem = { type: 'image', id: el.dataset.selectImg! };
        this.selection = (e as MouseEvent).shiftKey
          ? toggleItemInSelection(this.selection, item)
          : singleSelection(item);
        this.renderSidebar(this.store.getScene());
        this.renderOverlayOnly();
      });
    });

    this.imagesListEl.querySelectorAll<HTMLButtonElement>('[data-lock-img]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = btn.dataset.lockImg!;
        const img = this.store.getScene().images.find((i) => i.id === id);
        if (img) this.store.updateImage(id, { locked: !img.locked });
      });
    });
  }

  private renderDoorsList(scene: SceneData): void {
    const doors = scene.segments.filter((s) => s.kind === 'door');
    this.doorsCountEl.textContent = String(doors.length);

    if (doors.length === 0) {
      this.doorsListEl.innerHTML = '';
      return;
    }

    this.doorsListEl.innerHTML = doors
      .map((door, idx) => {
        const selected = this.selection.segmentIds.includes(door.id);
        return `
          <div class="list-row ${selected ? 'selected' : ''}" data-select-seg="${escapeAttr(door.id)}">
            <span class="list-name">${escapeHtml(door.label || `Door ${idx + 1}`)}</span>
            <button type="button" class="state-pill ${door.open ? 'pill-open' : 'pill-closed'}" data-toggle-door="${escapeAttr(door.id)}">
              ${door.open ? 'Open' : 'Closed'}
            </button>
          </div>
        `;
      })
      .join('');

    this.doorsListEl.querySelectorAll<HTMLElement>('[data-select-seg]').forEach((el) => {
      el.addEventListener('click', (e) => {
        const item: SelectionItem = { type: 'segment', id: el.dataset.selectSeg! };
        this.selection = (e as MouseEvent).shiftKey
          ? toggleItemInSelection(this.selection, item)
          : singleSelection(item);
        this.renderSidebar(this.store.getScene());
        this.renderOverlayOnly();
      });
    });

    this.doorsListEl.querySelectorAll<HTMLButtonElement>('[data-toggle-door]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.store.toggleDoor(btn.dataset.toggleDoor!);
      });
    });
  }

  private renderLightsList(scene: SceneData): void {
    this.lightsCountEl.textContent = String(scene.lights.length);

    if (scene.lights.length === 0) {
      this.lightsListEl.innerHTML = '';
      return;
    }

    this.lightsListEl.innerHTML = scene.lights
      .map((light, idx) => {
        const selected = this.selection.lightIds.includes(light.id);
        return `
          <div class="list-row ${selected ? 'selected' : ''}" data-select-light="${escapeAttr(light.id)}">
            <span class="list-name">${escapeHtml(light.label || `Light ${idx + 1}`)}</span>
            <button type="button" class="state-pill ${light.enabled ? 'pill-on' : 'pill-off'}" data-toggle-light="${escapeAttr(light.id)}">
              ${light.enabled ? 'On' : 'Off'}
            </button>
          </div>
        `;
      })
      .join('');

    this.lightsListEl.querySelectorAll<HTMLElement>('[data-select-light]').forEach((el) => {
      el.addEventListener('click', (e) => {
        const item: SelectionItem = { type: 'light', id: el.dataset.selectLight! };
        this.selection = (e as MouseEvent).shiftKey
          ? toggleItemInSelection(this.selection, item)
          : singleSelection(item);
        this.renderSidebar(this.store.getScene());
        this.renderOverlayOnly();
      });
    });

    this.lightsListEl.querySelectorAll<HTMLButtonElement>('[data-toggle-light]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = btn.dataset.toggleLight!;
        const target = this.store.getScene().lights.find((l) => l.id === id);
        if (target) this.store.updateLight(id, { enabled: !target.enabled });
      });
    });
  }

  // ==================== PERSISTENCE & FILE I/O ====================

  private async hydrateOrLoadDemo(): Promise<void> {
    this.isHydrating = true;
    try {
      const cached = await this.storage.load();
      if (
        cached &&
        (cached.scene.images.length > 0 ||
          cached.scene.segments.length > 0 ||
          cached.scene.lights.length > 0 ||
          cached.scene.strokes.length > 0)
      ) {
        this.clearImageBlobs();
        for (const item of cached.imageBlobs) {
          this.registerImageBlob(item.id, item.blob);
        }
        this.selection = emptySelection();
        this.store.loadScene(cached.scene, { resetHistory: true, markClean: true });
        this.fitToViewport();
        this.sync.sendFullState(
          this.store.getScene(),
          this.getImagePayloads(),
          this.getDisplaySyncSettings()
        );
        this.isHydrating = false;
        return;
      }
    } catch {
      // Fall back to demo cleanly if IndexedDB is blocked
    }

    this.isHydrating = false;
    await this.loadDemoProject(false);
  }

  private async loadDemoProject(saveToCache: boolean): Promise<void> {
    try {
      const gifBlob = generateDemoAnimatedGifBlob();
      this.clearImageBlobs();
      this.registerImageBlob(DEMO_IMAGE_ID, gifBlob);
      this.saveFileHandle = null;
      this.selection = emptySelection();
      this.chainStart = null;
      this.store.loadScene(createDemoScene(), { resetHistory: true, markClean: true });
      this.fitToViewport();
      this.sync.sendFullState(
        this.store.getScene(),
        this.getImagePayloads(),
        this.getDisplaySyncSettings()
      );
      if (saveToCache) {
        this.scheduleCacheSave();
        this.showToast('Demo loaded');
      }
    } catch (err) {
      this.showToast(err instanceof Error ? err.message : 'Failed to load demo.', true);
    }
  }

  private async handleResetCache(): Promise<void> {
    this.autosaver.cancel();
    try {
      await this.storage.clear();
    } catch {
      // Ignore storage error
    }
    await this.loadDemoProject(false);
    this.showToast('Cache cleared');
  }

  private async handleAddImageFiles(files: File[], dropWorld?: Point): Promise<void> {
    const addedIds: string[] = [];
    const sceneBefore = this.store.getScene();
    const hadImages = sceneBefore.images.length > 0;

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      try {
        const loaded = await loadImageBlobMetadata(file, file.name);
        let x = 0;
        let y = 0;
        if (dropWorld) {
          x = Math.round(dropWorld.x - loaded.width / 2 + i * 32);
          y = Math.round(dropWorld.y - loaded.height / 2 + i * 32);
        } else if (hadImages || i > 0) {
          const bounds = computeSceneContentBounds(this.store.getScene());
          x = Math.round(bounds.x + bounds.width + 24);
          y = Math.round(bounds.y);
        }

        const item = this.store.addImage({
          name: loaded.name,
          x,
          y,
          width: loaded.width,
          height: loaded.height,
          naturalWidth: loaded.width,
          naturalHeight: loaded.height,
        });

        this.imageBlobs.set(item.id, loaded.blob);
        this.imageUrls.set(item.id, loaded.objectUrl);
        addedIds.push(item.id);
      } catch (err) {
        this.showToast(
          err instanceof Error ? err.message : `Failed to open ${file.name}.`,
          true
        );
      }
    }

    if (addedIds.length > 0) {
      this.selection = { lightIds: [], segmentIds: [], imageIds: addedIds, strokeIds: [] };
      this.syncImageDom(this.store.getScene());
      this.renderCanvas();
      this.renderSidebar(this.store.getScene());
      if (!hadImages) {
        this.fitToViewport();
      }
      this.sync.sendImagesUpdate(this.store.getScene(), this.getImagePayloads());
      this.scheduleCacheSave();
      this.showToast(
        addedIds.length === 1 ? `Added ${files[0].name}` : `Added ${addedIds.length} images`
      );
    }
  }

  private async handleLoadJsonFile(file: File): Promise<void> {
    try {
      const parsed = await openSceneFromFile(file);
      const current = this.store.getScene();

      const merged: SceneData =
        parsed.images.length === 0 && current.images.length > 0
          ? {
              ...parsed,
              images: current.images,
              imageName: current.imageName,
              imageWidth: current.imageWidth,
              imageHeight: current.imageHeight,
            }
          : parsed;

      this.selection = emptySelection();
      this.chainStart = null;
      this.store.loadScene(merged, { resetHistory: false, markClean: true });
      this.sync.sendFullState(
        this.store.getScene(),
        this.getImagePayloads(),
        this.getDisplaySyncSettings()
      );
      this.showToast(`Loaded ${file.name}`);
    } catch (err) {
      const msg =
        err instanceof SceneSerializationError ? err.message : 'Failed to read JSON file.';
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
      if (result.handle) this.saveFileHandle = result.handle;
      this.store.markSaved();
      void this.autosaver.flush();
      this.showToast(`Saved ${result.filename}`);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      this.showToast(err instanceof Error ? err.message : 'Save failed.', true);
    }
  }

  private registerImageBlob(id: string, blob: Blob): void {
    const prev = this.imageUrls.get(id);
    if (prev) URL.revokeObjectURL(prev);
    this.imageBlobs.set(id, blob);
    this.imageUrls.set(id, URL.createObjectURL(blob));
  }

  private clearImageBlobs(): void {
    for (const url of this.imageUrls.values()) {
      URL.revokeObjectURL(url);
    }
    this.imageUrls.clear();
    this.imageBlobs.clear();
  }

  private openDisplayWindow(): void {
    if (this.displayWindowRef && !this.displayWindowRef.closed) {
      this.displayWindowRef.focus();
      this.sync.sendFullState(
        this.store.getScene(),
        this.getImagePayloads(),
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
      this.showToast('Popup blocked — allow popups for Display window.', true);
      return;
    }

    this.displayWindowRef = popup;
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
    const bounds = computeSceneContentBounds(this.store.getScene());
    if (rect.width <= 0 || rect.height <= 0) return;
    const rightReserve = this.inspectorOpen ? 248 : 24;
    const availW = Math.max(200, rect.width - rightReserve - 36);
    const availH = Math.max(200, rect.height - 110);
    const scaleX = availW / Math.max(1, bounds.width);
    const scaleY = availH / Math.max(1, bounds.height);
    const zoom = Math.max(0.15, Math.min(2, Math.min(scaleX, scaleY)));
    const cx = bounds.x + bounds.width / 2;
    const cy = bounds.y + bounds.height / 2;
    const visualShiftX = this.inspectorOpen ? -110 : 0;

    this.viewport.zoom = zoom;
    this.viewport.panX = visualShiftX - cx * zoom;
    this.viewport.panY = 6 - cy * zoom;
    this.applyTransform();
    this.renderOverlayOnly();
  }

  private applyTransform(): void {
    this.worldStage.style.transform = `translate(${this.viewport.panX}px, ${this.viewport.panY}px) scale(${this.viewport.zoom})`;
    this.zoomValEl.textContent = `${Math.round(this.viewport.zoom * 100)}%`;
    this.renderDrawingsOnly();
    this.renderLightingOnly();

    if (this.syncViewportToDisplay) {
      this.sync.sendViewportUpdate(this.getDisplaySyncSettings());
    }
  }

  private showToast(message: string, isError = false): void {
    this.toastEl.textContent = message;
    this.toastEl.classList.toggle('error', isError);
    this.toastEl.classList.add('show');
    if (this.toastTimer !== null) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastEl.classList.remove('show');
    }, 2200);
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
