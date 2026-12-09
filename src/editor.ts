// The mind-map editor: infinite canvas, ideas, labelled connections, gestures, undo, autosave.
// One set of Pointer Events handles mouse, touch, and pen identically.

import {
  addEdge,
  addNode,
  boxExitPoint,
  clampZoom,
  deleteEdge,
  deleteNode,
  edgeGeometry,
  findEdge,
  findNode,
  fitViewport,
  LINE_COLOR_VALUES,
  NODE_COLORS,
  cleanLink,
  INK_COLORS,
  inkBounds,
  strokeHit,
  strokesInsideLoop,
  strokePath,
  createMap,
  nodeHasContent,
  reverseEdge,
  screenToWorld,
  zoomAt,
  type ArrowMode,
  type Box,
  type Connection,
  type IdeaImage,
  type IdeaNode,
  type InkColor,
  type InkStroke,
  type NodeColor,
  type LineColor,
  type LineStyle,
  type MapContent,
  type MindMap,
  type Point,
  type Viewport,
} from "./model.js";
import { History } from "./history.js";
import { listMaps, loadMap, saveMap } from "./storage.js";
import { fileToIdeaImage } from "./image.js";
import { exportMap, type ExportFormat } from "./export.js";
import { dashFor } from "./render-image.js";
import { searchMap, type Hit } from "./search.js";

export interface EditorOptions {
  /** Idea to select and centre on when the map opens (from a search result). */
  focusId?: string;
  /** Opens another map (for ideas that link to a map). */
  onOpenMap?: (id: string) => void;
}

const SVG_NS = "http://www.w3.org/2000/svg";

type PenKind = "draw" | "idea";
const PEN_KIND_KEY = "mindmap:settings:penkind";
function loadPenKind(): PenKind {
  return localStorage.getItem(PEN_KIND_KEY) === "idea" ? "idea" : "draw";
}

/** How handwritten ideas that also have text are shown. */
type InkView = "both" | "ink" | "text";
const INK_VIEWS: InkView[] = ["both", "ink", "text"];
const INK_VIEW_KEY = "mindmap:settings:inkview";
const INK_VIEW_LABEL: Record<InkView, string> = { both: "✎+Aa", ink: "✎ only", text: "Aa only" };
const INK_VIEW_TITLE: Record<InkView, string> = {
  both: "Showing handwriting and text",
  ink: "Showing handwriting only",
  text: "Showing text only (handwriting without text still shows)",
};
function loadInkView(): InkView {
  const v = localStorage.getItem(INK_VIEW_KEY);
  return v === "ink" || v === "text" ? v : "both";
}
/** Screen pixels a pointer must move before a press becomes a drag. */
const DRAG_THRESHOLD = 5;
const DOUBLE_TAP_MS = 350;
const DOUBLE_TAP_DIST = 30;
const SAVE_DELAY_MS = 400;
const GRID = 24;

type Selection = { kind: "node" | "edge"; id: string } | null;

interface EditState {
  kind: "node" | "edge";
  id: string;
  el: HTMLElement;
  /** True when the item was just created for this edit (its creation is already in history). */
  isNew: boolean;
  original: string;
  /** Removes the listeners added for this edit. */
  detach: () => void;
}

type Gesture =
  | { type: "none" }
  | { type: "pan"; start: Point; v0: Viewport; moved: boolean }
  | { type: "node"; id: string; start: Point; offset: Point; moved: boolean; ctl?: string }
  | { type: "edge"; id: string; start: Point }
  | { type: "link"; from: string; start: Point }
  | { type: "pinch"; d0: number; m0: Point; v0: Viewport }
  /** Writing/drawing: points in world coordinates; startNode = idea the stroke began on. */
  | { type: "ink"; points: number[]; startNode?: string }
  | { type: "erase"; recorded: boolean };

interface EdgeEls {
  g: SVGGElement;
  hit: SVGLineElement;
  line: SVGLineElement;
  arrows: SVGPathElement;
  label: HTMLDivElement;
}

export class Editor {
  private canvas!: HTMLDivElement;
  private world!: HTMLDivElement;
  private edgeLayer!: SVGGElement;
  private labelLayer!: HTMLDivElement;
  private nodeLayer!: HTMLDivElement;
  private tempLine!: SVGLineElement;
  private titleInput!: HTMLInputElement;
  private undoBtn!: HTMLButtonElement;
  private redoBtn!: HTMLButtonElement;
  private deleteBtn!: HTMLButtonElement;
  private edgeBar!: HTMLElement;
  private exportMenu!: HTMLElement;
  private hint!: HTMLElement;
  private help!: HTMLElement;
  private status!: HTMLElement;

  private nodeEls = new Map<string, HTMLDivElement>();
  private edgeEls = new Map<string, EdgeEls>();
  private sizes = new Map<string, { w: number; h: number }>();

  private history = new History();
  private selection: Selection = null;
  private editing: EditState | null = null;
  private gesture: Gesture = { type: "none" };
  private pointers = new Map<number, Point>();
  private lastTap: { time: number; p: Point; key: string } | null = null;
  private linkTarget: HTMLElement | null = null;
  private saveTimer: number | undefined;
  private cleanups: Array<() => void> = [];

  private nodeBar!: HTMLElement;
  private penBar!: HTMLElement;
  private penButton!: HTMLElement;
  private liveInk!: SVGPathElement;
  private penMode = false;
  private eraser = false;
  private inkColor: InkColor = "ink";
  private inkWidth = 3.5;
  /** Once a real pen is seen, fingers never draw (palm rejection). */
  private penSeen = false;
  /** Draw: pen strokes are plain ink. Idea: loops group ink into ideas, lines connect ideas. */
  private penKind: PenKind = loadPenKind();
  private inkView: InkView = loadInkView();
  private inkViewButton!: HTMLElement;
  private looseInkGroup!: SVGGElement;
  /** What the loose ink layer currently shows, so it's only redrawn when it changes. */
  private looseDrawn: { ref: InkStroke[] | null; len: number } = { ref: null, len: -1 };
  /** Loose strokes the current loop would group (highlighted while drawing). */
  private lassoHits: number[] = [];
  private lassoCheckAt = 0;
  private notePanel!: HTMLElement;
  private noteText!: HTMLTextAreaElement;
  private noteFor: string | null = null;
  private noteRecorded = false;
  private imageInput!: HTMLInputElement;
  private imageFor: string | null = null;
  /** What each idea element currently shows, so unchanged ideas aren't redrawn. */
  private decorated = new Map<string, { key: string; ink?: InkStroke[]; image?: IdeaImage }>();
  private searchBar!: HTMLElement;
  private searchInput!: HTMLInputElement;
  private searchCount!: HTMLElement;
  private searchHits: Hit[] = [];
  private searchIndex = 0;

  constructor(
    private root: HTMLElement,
    private map: MindMap,
    private onExit: () => void,
    private opts: EditorOptions = {},
  ) {
    this.build();
    this.render();
    if (map.nodes.length > 0 && map.viewport.x === 0 && map.viewport.y === 0 && map.viewport.zoom === 1) {
      this.fit();
    } else if (map.nodes.length === 0) {
      // Put the world origin in the middle of the screen for a fresh map.
      const r = this.canvas.getBoundingClientRect();
      this.map.viewport = { x: r.width / 2, y: r.height / 2, zoom: 1 };
      this.applyViewport();
    }
    const focus = opts.focusId ? findNode(this.content, opts.focusId) : undefined;
    if (focus) {
      this.selection = { kind: "node", id: focus.id };
      this.centerOn(focus);
      this.render();
    }
  }

  // ---------------------------------------------------------------- setup

  private build(): void {
    this.root.innerHTML = `
      <div class="editor">
        <header class="toolbar">
          <button class="tb-btn back" data-action="back" title="Back to all maps">‹ Maps</button>
          <input class="title-input" aria-label="Map title" maxlength="120" spellcheck="false">
          <span class="save-status" aria-live="polite"></span>
          <div class="tb-group">
            <button class="tb-btn" data-action="add" title="Add an idea (or double-click the canvas)">＋ Idea</button>
            <button class="tb-btn icon" data-action="undo" title="Undo (Ctrl+Z)" aria-label="Undo">↶</button>
            <button class="tb-btn icon" data-action="redo" title="Redo (Ctrl+Shift+Z)" aria-label="Redo">↷</button>
            <button class="tb-btn icon" data-action="delete" title="Delete selected (Del)" aria-label="Delete">⌫</button>
            <button class="tb-btn icon" data-action="fit" title="Fit map to screen" aria-label="Fit to screen">⤢</button>
            <button class="tb-btn" data-action="ink-view" hidden></button>
            <button class="tb-btn" data-action="pen" title="Pen: write and draw (P)" aria-pressed="false">✎ Pen</button>
            <button class="tb-btn icon" data-action="search" title="Search this map (Ctrl+F)" aria-label="Search this map">🔍</button>
            <button class="tb-btn" data-action="export-menu" title="Export as image, PDF or outline" aria-haspopup="menu">Export</button>
            <button class="tb-btn icon" data-action="help" title="How to use" aria-label="Help">?</button>
          </div>
          <div class="export-menu" role="menu" hidden>
            <button class="menu-item" role="menuitem" data-export="png"><b>PNG image</b><span>Picture of the whole map</span></button>
            <button class="menu-item" role="menuitem" data-export="pdf"><b>PDF</b><span>One page, ready to print or send</span></button>
            <button class="menu-item" role="menuitem" data-export="md"><b>Markdown outline</b><span>The ideas as an indented text list</span></button>
          </div>
        </header>
        <div class="search-bar" role="search" hidden>
          <input class="search-input" type="search" placeholder="Search this map" aria-label="Search this map" enterkeyhint="search" autocomplete="off">
          <span class="search-count" aria-live="polite"></span>
          <button class="tb-btn icon" data-action="search-prev" title="Previous match (Shift+Enter)" aria-label="Previous match">▲</button>
          <button class="tb-btn icon" data-action="search-next" title="Next match (Enter)" aria-label="Next match">▼</button>
          <button class="tb-btn icon" data-action="search-close" title="Close search (Esc)" aria-label="Close search">✕</button>
        </div>
        <div class="canvas">
          <div class="world">
            <svg class="edges" width="1" height="1"><g class="edge-layer"></g><line class="temp-link" visibility="hidden"></line></svg>
            <div class="label-layer"></div>
            <div class="node-layer"></div>
            <svg class="ink-layer" width="1" height="1"><g class="loose-ink"></g><path class="live-ink"></path></svg>
          </div>
          <div class="empty-hint">Double-click or double-tap anywhere to add your first idea</div>
        </div>
        <div class="edge-bar" role="toolbar" aria-label="Connection style" hidden>
          <div class="bar-group" role="group" aria-label="Arrows">
            <button class="tb-btn icon" data-edge-arrow="none" title="No arrow" aria-label="No arrow">—</button>
            <button class="tb-btn icon" data-edge-arrow="forward" title="Arrow" aria-label="Arrow">→</button>
            <button class="tb-btn icon" data-edge-arrow="both" title="Arrows both ways" aria-label="Arrows both ways">↔</button>
            <button class="tb-btn icon" data-action="reverse" title="Reverse direction" aria-label="Reverse direction">⇄</button>
          </div>
          <div class="bar-group" role="group" aria-label="Line style">
            <button class="tb-btn icon" data-edge-style="solid" title="Solid line" aria-label="Solid line"><svg width="22" height="10" aria-hidden="true"><line x1="2" y1="5" x2="20" y2="5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></button>
            <button class="tb-btn icon" data-edge-style="dashed" title="Dashed line" aria-label="Dashed line"><svg width="22" height="10" aria-hidden="true"><line x1="2" y1="5" x2="20" y2="5" stroke="currentColor" stroke-width="2" stroke-dasharray="5 4"/></svg></button>
            <button class="tb-btn icon" data-edge-style="dotted" title="Dotted line" aria-label="Dotted line"><svg width="22" height="10" aria-hidden="true"><line x1="3" y1="5" x2="20" y2="5" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-dasharray="0.1 4.5"/></svg></button>
          </div>
          <div class="bar-group swatches" role="group" aria-label="Colour">
            ${(Object.keys(LINE_COLOR_VALUES) as LineColor[])
              .map((c) => `<button class="swatch swatch-${c}" data-edge-color="${c}" title="${c}" aria-label="${c}"></button>`)
              .join("")}
          </div>
          <button class="tb-btn" data-action="edit-label">Label</button>
        </div>
        <div class="pen-bar" role="toolbar" aria-label="Pen" hidden>
          <div class="bar-group segmented" role="group" aria-label="What the pen does">
            <button class="tb-btn" data-pen-kind="draw" title="Draw: everything is just ink">✎ Draw</button>
            <button class="tb-btn" data-pen-kind="idea" title="Idea: circle ink to make it an idea; draw a line between ideas to connect them">◯ Idea</button>
          </div>
          <div class="bar-group swatches" role="group" aria-label="Ink colour">
            ${INK_COLORS.map((c) => `<button class="swatch ink-swatch ink-swatch-${c}" data-ink-color="${c}" title="${c === "ink" ? "black" : c}" aria-label="${c === "ink" ? "black" : c} ink"></button>`).join("")}
          </div>
          <div class="bar-group" role="group" aria-label="Pen size">
            ${[2, 3.5, 6].map((w) => `<button class="tb-btn icon pen-size" data-ink-width="${w}" title="${w === 2 ? "Fine" : w === 3.5 ? "Medium" : "Thick"}" aria-label="${w === 2 ? "Fine" : w === 3.5 ? "Medium" : "Thick"} pen"><span class="dot" data-size="${w}"></span></button>`).join("")}
          </div>
          <div class="bar-group">
            <button class="tb-btn" data-action="eraser" aria-pressed="false" title="Eraser (E)">⌫ Eraser</button>
          </div>
          <button class="tb-btn primary" data-action="pen">Done</button>
        </div>
        <div class="node-bar" role="toolbar" aria-label="Idea options" hidden>
          <div class="bar-group swatches" role="group" aria-label="Idea colour">
            ${NODE_COLORS.map((c) => `<button class="swatch node-swatch node-swatch-${c}" data-node-color="${c}" title="${c}" aria-label="${c}"></button>`).join("")}
          </div>
          <div class="bar-group" role="group" aria-label="Add to idea">
            <button class="tb-btn icon" data-action="node-task" title="To-do checkbox" aria-label="To-do checkbox">☑</button>
            <button class="tb-btn icon" data-action="node-note" title="Note" aria-label="Note">📝</button>
            <button class="tb-btn icon" data-action="node-link" title="Web link" aria-label="Web link">🔗</button>
            <button class="tb-btn icon" data-action="node-image" title="Image" aria-label="Image">🖼</button>
            <button class="tb-btn icon" data-action="node-maplink" title="Link to another map" aria-label="Link to another map">↗</button>
          </div>
          <button class="tb-btn" data-action="edit-node">Edit</button>
        </div>
        <aside class="note-panel" hidden>
          <div class="note-head">
            <b class="note-title"></b>
            <button class="tb-btn icon" data-action="note-close" title="Close note" aria-label="Close note">✕</button>
          </div>
          <textarea class="note-text" placeholder="Write a longer note for this idea…"></textarea>
        </aside>
        <input type="file" class="image-input" accept="image/*" hidden>
        <aside class="help-panel" hidden>
          <h2>How to use</h2>
          <ul>
            <li><b>Add an idea:</b> double-click / double-tap empty space, or press ＋ Idea.</li>
            <li><b>Edit:</b> double-click / double-tap an idea or a line label. <kbd>Enter</kbd> finishes, <kbd>Shift</kbd>+<kbd>Enter</kbd> adds a new line.</li>
            <li><b>Move:</b> drag an idea.</li>
            <li><b>Connect:</b> drag the small dot on an idea's right side onto another idea, then type how they relate. Drop it on empty space to create a new connected idea.</li>
            <li><b>Label a line:</b> double-click / double-tap the line.</li>
            <li><b>Quick branch:</b> with an idea selected (or while typing in one) press <kbd>Tab</kbd> to add a connected idea.</li>
            <li><b>Pan:</b> drag empty space. <b>Zoom:</b> mouse wheel or pinch.</li>
            <li><b>Style a line:</b> tap it to select it. A bar appears to set arrows, reverse direction, dashed/dotted, and colour.</li>
            <li><b>Share:</b> Export saves a PNG image, a PDF, or a Markdown outline of the map.</li>
            <li><b>Write &amp; draw:</b> press ✎ Pen (or <kbd>P</kbd>). With an Apple Pencil or tablet pen you can write on empty space at any time; fingers still pan and zoom.</li>
            <li><b>Draw / Idea:</b> in <b>✎ Draw</b> everything is just ink. In <b>◯ Idea</b>, draw a loop around ink to turn it into an idea, and draw a line from one idea to another to connect them.</li>
            <li><b>Handwriting and text:</b> double-tap a handwritten idea to type text under it; the view button in the toolbar shows both, handwriting only, or text only.</li>
            <li><b>Idea extras:</b> select an idea for colours, a to-do checkbox, a 📝 note, a 🔗 web link, an 🖼 image, or ↗ a link to another map.</li>
            <li><b>Search:</b> 🔍 or <kbd>Ctrl</kbd>+<kbd>F</kbd>; <kbd>Enter</kbd> jumps to the next match.</li>
            <li><b>Delete:</b> select, then <kbd>Del</kbd> or ⌫. <b>Undo:</b> <kbd>Ctrl</kbd>+<kbd>Z</kbd>.</li>
          </ul>
          <p class="help-note">Everything saves automatically on this device.</p>
          <button class="tb-btn" data-action="help">Got it</button>
        </aside>
      </div>`;

    const q = <T extends Element>(sel: string) => this.root.querySelector(sel) as T;
    this.canvas = q(".canvas");
    this.world = q(".world");
    this.edgeLayer = q(".edge-layer");
    this.labelLayer = q(".label-layer");
    this.nodeLayer = q(".node-layer");
    this.tempLine = q(".temp-link");
    this.titleInput = q(".title-input");
    this.undoBtn = q('[data-action="undo"]');
    this.redoBtn = q('[data-action="redo"]');
    this.deleteBtn = q('.toolbar [data-action="delete"]');
    this.edgeBar = q(".edge-bar");
    this.nodeBar = q(".node-bar");
    this.penBar = q(".pen-bar");
    this.penButton = q('.toolbar [data-action="pen"]');
    this.liveInk = q(".live-ink");
    this.looseInkGroup = q(".loose-ink");
    this.inkViewButton = q('[data-action="ink-view"]');
    this.notePanel = q(".note-panel");
    this.noteText = q(".note-text");
    this.imageInput = q(".image-input");
    this.on(this.noteText, "input", () => this.onNoteInput());
    this.on(this.noteText, "keydown", (ev) => {
      if ((ev as KeyboardEvent).key === "Escape") this.closeNote();
    });
    this.on(this.imageInput, "change", () => void this.onImagePicked());
    this.exportMenu = q(".export-menu");
    this.searchBar = q(".search-bar");
    this.searchInput = q(".search-input");
    this.searchCount = q(".search-count");
    this.on(this.searchInput, "input", () => this.runSearch(false));
    this.on(this.searchInput, "keydown", (ev) => {
      const e = ev as KeyboardEvent;
      if (e.key === "Enter") {
        e.preventDefault();
        this.gotoHit(this.searchIndex + (e.shiftKey ? -1 : 1));
      } else if (e.key === "Escape") {
        e.preventDefault();
        this.closeSearch();
      }
    });
    this.hint = q(".empty-hint");
    this.help = q(".help-panel");
    this.status = q(".save-status");

    this.titleInput.value = this.map.title;
    this.on(this.titleInput, "input", () => {
      this.map.title = this.titleInput.value.trim() || "Untitled map";
      this.markDirty(true);
    });
    this.on(this.titleInput, "keydown", (e) => {
      if ((e as KeyboardEvent).key === "Enter") this.titleInput.blur();
    });

    this.on(this.root, "click", (e) => {
      const t = e.target as Element;
      const exportBtn = t.closest<HTMLElement>("[data-export]");
      if (exportBtn) {
        this.exportMenu.hidden = true;
        void this.doExport(exportBtn.dataset.export as ExportFormat);
        return;
      }
      const arrowBtn = t.closest<HTMLElement>("[data-edge-arrow]");
      if (arrowBtn) return this.styleSelectedEdge((edge) => (edge.arrow = arrowBtn.dataset.edgeArrow as ArrowMode));
      const styleBtn = t.closest<HTMLElement>("[data-edge-style]");
      if (styleBtn) return this.styleSelectedEdge((edge) => (edge.style = styleBtn.dataset.edgeStyle as LineStyle));
      const penKindBtn = t.closest<HTMLElement>("[data-pen-kind]");
      if (penKindBtn) {
        this.penKind = penKindBtn.dataset.penKind === "idea" ? "idea" : "draw";
        localStorage.setItem(PEN_KIND_KEY, this.penKind);
        this.eraser = false;
        return this.render();
      }
      const inkColorBtn = t.closest<HTMLElement>("[data-ink-color]");
      if (inkColorBtn) {
        this.inkColor = inkColorBtn.dataset.inkColor as InkColor;
        this.eraser = false;
        return this.render();
      }
      const inkWidthBtn = t.closest<HTMLElement>("[data-ink-width]");
      if (inkWidthBtn) {
        this.inkWidth = Number(inkWidthBtn.dataset.inkWidth);
        this.eraser = false;
        return this.render();
      }
      const nodeColorBtn = t.closest<HTMLElement>("[data-node-color]");
      if (nodeColorBtn) {
        const c = nodeColorBtn.dataset.nodeColor as NodeColor;
        return this.changeSelectedNode((n) => {
          if ((n.color ?? "white") === c) return false;
          if (c === "white") delete n.color;
          else n.color = c;
        });
      }
      const colorBtn = t.closest<HTMLElement>("[data-edge-color]");
      if (colorBtn) return this.styleSelectedEdge((edge) => (edge.color = colorBtn.dataset.edgeColor as LineColor));
      const btn = t.closest<HTMLElement>("[data-action]");
      if (btn) this.action(btn.dataset.action!);
    });

    this.on(this.canvas, "pointerdown", (e) => this.onPointerDown(e as PointerEvent));
    this.on(this.canvas, "pointermove", (e) => this.onPointerMove(e as PointerEvent));
    this.on(this.canvas, "pointerup", (e) => this.onPointerUp(e as PointerEvent, false));
    this.on(this.canvas, "pointercancel", (e) => this.onPointerUp(e as PointerEvent, true));
    // If the browser takes the pointer away without a pointerup, treat it as cancelled.
    this.on(this.canvas, "lostpointercapture", (e) => this.onPointerUp(e as PointerEvent, true));
    this.on(this.canvas, "wheel", (e) => this.onWheel(e as WheelEvent), { passive: false });
    this.on(this.canvas, "contextmenu", (e) => e.preventDefault());
    this.on(window, "keydown", (e) => this.onKeyDown(e as KeyboardEvent));
    this.on(window, "resize", () => this.render());
    this.on(document, "visibilitychange", () => {
      if (document.visibilityState === "hidden") this.flushSave();
    });
    this.on(window, "pagehide", () => this.flushSave());
  }

  private on(
    target: EventTarget,
    type: string,
    handler: (e: Event) => void,
    opts?: AddEventListenerOptions,
  ): void {
    target.addEventListener(type, handler, opts);
    this.cleanups.push(() => target.removeEventListener(type, handler, opts));
  }

  destroy(): void {
    this.commitEdit();
    this.flushSave();
    for (const c of this.cleanups) c();
    this.cleanups = [];
    this.root.innerHTML = "";
  }

  private get content(): MapContent {
    return { nodes: this.map.nodes, edges: this.map.edges, ink: this.looseInk };
  }

  private set content(c: MapContent) {
    this.map.nodes = c.nodes;
    this.map.edges = c.edges;
    this.map.ink = c.ink ?? [];
  }

  /** Loose drawings on the canvas (world coordinates). */
  private get looseInk(): InkStroke[] {
    return (this.map.ink ??= []);
  }

  // ---------------------------------------------------------------- actions

  private action(name: string): void {
    switch (name) {
      case "back":
        this.commitEdit();
        this.flushSave();
        this.onExit();
        break;
      case "add":
        this.commitEdit();
        if (this.selection?.kind === "node") this.addConnectedIdea(this.selection.id);
        else this.addIdeaAtScreenCentre();
        break;
      case "undo":
        this.undo();
        break;
      case "redo":
        this.redo();
        break;
      case "delete":
        this.commitEdit();
        this.deleteSelection();
        break;
      case "fit":
        this.fit();
        break;
      case "pen":
        this.setPenMode(!this.penMode);
        break;
      case "ink-view":
        this.inkView = INK_VIEWS[(INK_VIEWS.indexOf(this.inkView) + 1) % INK_VIEWS.length];
        localStorage.setItem(INK_VIEW_KEY, this.inkView);
        this.render();
        this.render(); // sizes change with the view; second pass re-routes the lines
        break;
      case "eraser":
        this.eraser = !this.eraser;
        this.render();
        break;
      case "node-task":
        this.changeSelectedNode((n) => {
          if (n.task) delete n.task;
          else n.task = "todo";
        });
        break;
      case "node-note":
        if (this.selection?.kind === "node") this.openNote(this.selection.id);
        break;
      case "note-close":
        this.closeNote();
        break;
      case "node-link":
        if (this.selection?.kind === "node") this.editLink(this.selection.id);
        break;
      case "node-image":
        if (this.selection?.kind === "node") this.pickImage(this.selection.id);
        break;
      case "node-maplink":
        if (this.selection?.kind === "node") this.openMapLinkDialog(this.selection.id);
        break;
      case "edit-node":
        if (this.selection?.kind === "node") this.startEdit("node", this.selection.id, false);
        break;
      case "reverse":
        this.styleSelectedEdge((edge) => reverseEdge(edge));
        break;
      case "edit-label":
        if (this.selection?.kind === "edge") this.startEdit("edge", this.selection.id, false);
        break;
      case "search":
        if (this.searchBar.hidden) this.openSearch();
        else this.closeSearch();
        break;
      case "search-next":
        this.gotoHit(this.searchIndex + 1);
        break;
      case "search-prev":
        this.gotoHit(this.searchIndex - 1);
        break;
      case "search-close":
        this.closeSearch();
        break;
      case "export-menu":
        this.commitEdit();
        this.exportMenu.hidden = !this.exportMenu.hidden;
        break;
      case "help":
        this.help.hidden = !this.help.hidden;
        break;
    }
  }

  /** Applies a style change to the selected connection, as one undoable step. */
  private styleSelectedEdge(change: (edge: Connection) => void): void {
    if (this.selection?.kind !== "edge") return;
    const id = this.selection.id;
    this.commitEdit();
    const edge = findEdge(this.content, id);
    if (!edge) return;
    const before = JSON.stringify(edge);
    this.history.record(this.content);
    change(edge);
    if (JSON.stringify(edge) === before) {
      this.history.dropLast(); // clicking the option that's already active changes nothing
      return;
    }
    this.selection = { kind: "edge", id };
    this.render();
    this.markDirty(true);
  }

  private async doExport(format: ExportFormat): Promise<void> {
    this.commitEdit();
    if (this.map.nodes.length === 0) {
      alert("This map is empty. Add some ideas first.");
      return;
    }
    try {
      await exportMap(this.map, format, (id) => this.sizes.get(id));
    } catch (err) {
      console.error(err);
      alert("Sorry, the export failed. If the map is very large, try the Markdown outline.");
    }
  }

  // ---------------------------------------------------------------- idea extras

  /** Applies a change to one idea as one undoable step. Return false from `change` for "no change". */
  private changeNode(id: string, change: (n: IdeaNode) => void | false): void {
    this.commitEdit();
    const node = findNode(this.content, id);
    if (!node) return;
    this.history.record(this.content);
    if (change(node) === false) {
      this.history.dropLast();
      return;
    }
    if (!nodeHasContent(node)) deleteNode(this.content, id); // e.g. removed the only image
    this.render();
    this.markDirty(true);
  }

  private changeSelectedNode(change: (n: IdeaNode) => void | false): void {
    if (this.selection?.kind === "node") this.changeNode(this.selection.id, change);
  }

  /** Taps on the small controls inside an idea. */
  private nodeControl(id: string, ctl: string): void {
    const node = findNode(this.content, id);
    if (!node) return;
    if (ctl === "check") {
      this.changeNode(id, (n) => {
        n.task = n.task === "done" ? "todo" : "done";
      });
    } else if (ctl === "note") {
      this.selection = { kind: "node", id };
      this.openNote(id);
    } else if (ctl === "link" && node.link) {
      window.open(node.link, "_blank", "noopener,noreferrer");
    } else if (ctl === "maplink" && node.mapLink) {
      if (!loadMap(node.mapLink)) {
        alert("The linked map no longer exists. Select the idea and press ↗ to link another map.");
        return;
      }
      this.commitEdit();
      this.flushSave();
      this.opts.onOpenMap?.(node.mapLink);
    }
  }

  private decorateNode(el: HTMLDivElement, node: IdeaNode): void {
    const linkedTitle = node.mapLink ? (loadMap(node.mapLink)?.title ?? null) : undefined;
    const key = [node.color, node.task, node.note ? node.note.slice(0, 80) : "", node.link, node.mapLink, linkedTitle].join("|");
    const prev = this.decorated.get(node.id);
    if (prev && prev.key === key && prev.ink === node.ink && prev.image === node.image) return;
    this.decorated.set(node.id, { key, ink: node.ink, image: node.image });

    if (node.color) el.style.setProperty("--node-bg", `var(--node-${node.color})`);
    else el.style.removeProperty("--node-bg");

    const img = el.querySelector<HTMLImageElement>(".node-image")!;
    if (node.image) {
      if (img.getAttribute("src") !== node.image.src) img.src = node.image.src;
      const w = Math.min(220, node.image.w);
      img.width = w;
      img.height = Math.round((node.image.h * w) / node.image.w);
      img.hidden = false;
    } else {
      img.hidden = true;
      img.removeAttribute("src");
    }

    this.renderInk(el, node);

    const check = el.querySelector<HTMLElement>(".node-check")!;
    check.hidden = !node.task;
    check.setAttribute("aria-checked", String(node.task === "done"));
    el.classList.toggle("done", node.task === "done");

    const badges = el.querySelector<HTMLElement>(".node-badges")!;
    badges.replaceChildren();
    const badge = (ctl: string, icon: string, title: string, extra = "") => {
      const b = document.createElement("span");
      b.className = `badge ${extra}`;
      b.dataset.ctl = ctl;
      b.textContent = icon;
      b.title = title;
      badges.append(b);
    };
    if (node.note) badge("note", "📝", node.note.slice(0, 200));
    if (node.link) badge("link", "🔗", node.link);
    if (node.mapLink) badge("maplink", linkedTitle ? `↗ ${linkedTitle}` : "↗ missing map", linkedTitle ? `Open “${linkedTitle}”` : "Linked map not found", linkedTitle ? "maplink" : "maplink missing");
    badges.hidden = !badges.childElementCount;
  }

  /** Draws an idea's handwriting. The SVG is drawn 1:1 in world units, positioned by its viewBox. */
  private renderInk(el: HTMLDivElement, node: IdeaNode): void {
    const svg = el.querySelector<SVGSVGElement>(".node-ink")!;
    const b = node.ink?.length ? inkBounds(node.ink) : null;
    el.classList.toggle("has-ink", !!b);
    if (!b || !node.ink) {
      svg.setAttribute("hidden", "");
      svg.replaceChildren();
      return;
    }
    const pad = 2;
    const vb = [b.minX - pad, b.minY - pad, b.maxX - b.minX + pad * 2, b.maxY - b.minY + pad * 2];
    svg.removeAttribute("hidden");
    svg.setAttribute("viewBox", vb.join(" "));
    svg.setAttribute("width", String(vb[2]));
    svg.setAttribute("height", String(vb[3]));
    svg.dataset.vb = vb.join(",");
    svg.replaceChildren(
      ...node.ink.map((s) => {
        const path = document.createElementNS(SVG_NS, "path");
        path.setAttribute("d", strokePath(s.p));
        path.setAttribute("class", `ink-${s.c}`);
        path.setAttribute("stroke-width", String(s.w));
        return path;
      }),
    );
  }

  private openNote(id: string): void {
    const node = findNode(this.content, id);
    if (!node) return;
    this.commitEdit();
    this.noteFor = id;
    this.noteRecorded = false;
    this.noteText.value = node.note ?? "";
    (this.notePanel.querySelector(".note-title") as HTMLElement).textContent = node.text.trim() || "Note";
    this.notePanel.hidden = false;
    this.noteText.focus();
  }

  private onNoteInput(): void {
    const node = this.noteFor ? findNode(this.content, this.noteFor) : undefined;
    if (!node) return this.closeNote();
    if (!this.noteRecorded) {
      this.history.record(this.content); // one undo step per note-editing session
      this.noteRecorded = true;
    }
    if (this.noteText.value.trim()) node.note = this.noteText.value;
    else delete node.note;
    this.render();
    this.markDirty(true);
  }

  private closeNote(): void {
    if (this.notePanel.hidden) return;
    this.notePanel.hidden = true;
    this.noteFor = null;
    this.noteText.blur();
  }

  private editLink(id: string): void {
    const node = findNode(this.content, id);
    if (!node) return;
    const raw = prompt("Web link for this idea (leave empty to remove):", node.link ?? "https://");
    if (raw === null) return;
    if (!raw.trim() || raw.trim() === "https://") {
      this.changeNode(id, (n) => (n.link ? void delete n.link : false));
      return;
    }
    const link = cleanLink(raw);
    if (!link) {
      alert("That doesn't look like a web address. Try something like https://example.com");
      return;
    }
    this.changeNode(id, (n) => (n.link === link ? false : void (n.link = link)));
  }

  private pickImage(id: string): void {
    const node = findNode(this.content, id);
    if (!node) return;
    if (node.image) {
      if (confirm("Remove the image from this idea?")) this.changeNode(id, (n) => void delete n.image);
      return;
    }
    this.imageFor = id;
    this.imageInput.click();
  }

  private async onImagePicked(): Promise<void> {
    const file = this.imageInput.files?.[0];
    this.imageInput.value = "";
    const id = this.imageFor;
    this.imageFor = null;
    if (!file || !id) return;
    try {
      const image = await fileToIdeaImage(file);
      this.changeNode(id, (n) => void (n.image = image));
    } catch (err) {
      alert(err instanceof Error ? err.message : "That image couldn't be added.");
    }
  }

  private openMapLinkDialog(id: string): void {
    const node = findNode(this.content, id);
    if (!node) return;
    this.commitEdit();
    const others = listMaps().filter((m) => m.id !== this.map.id);
    const dialog = document.createElement("dialog");
    dialog.className = "sync-dialog maplink-dialog";
    dialog.innerHTML = `
      <h2>Link this idea to a map</h2>
      <p class="dialog-note">Tapping ↗ on the idea will open the map.</p>
      <div class="maplink-list"></div>
      <div class="dialog-actions">
        <button type="button" class="tb-btn danger" data-ml="remove" ${node.mapLink ? "" : "hidden"}>Remove link</button>
        <span class="spacer"></span>
        <button type="button" class="tb-btn" data-ml="cancel">Cancel</button>
      </div>`;
    const list = dialog.querySelector(".maplink-list")!;
    const add = (label: string, value: string, current = false) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "menu-item" + (current ? " current" : "");
      b.dataset.ml = value;
      b.textContent = label;
      list.append(b);
    };
    const newTitle = node.text.trim().split("\n")[0].slice(0, 80) || "New map";
    add(`＋ New map: “${newTitle}”`, "new");
    for (const m of others) add(m.title + (m.id === node.mapLink ? "  ✓" : ""), "map:" + m.id, m.id === node.mapLink);
    document.body.appendChild(dialog);
    const close = () => {
      dialog.close();
      dialog.remove();
    };
    dialog.addEventListener("cancel", (e) => {
      e.preventDefault();
      close();
    });
    dialog.addEventListener("click", (e) => {
      const v = (e.target as Element).closest<HTMLElement>("[data-ml]")?.dataset.ml;
      if (!v) return;
      close();
      if (v === "remove") this.changeNode(id, (n) => void delete n.mapLink);
      else if (v === "new") {
        const m = createMap(newTitle);
        if (this.map.notebook) m.notebook = this.map.notebook;
        saveMap(m);
        this.changeNode(id, (n) => void (n.mapLink = m.id));
      } else if (v.startsWith("map:")) {
        const target = v.slice(4);
        this.changeNode(id, (n) => (n.mapLink === target ? false : void (n.mapLink = target)));
      }
    });
    dialog.showModal();
  }

  // ---------------------------------------------------------------- pen

  private setPenMode(on: boolean): void {
    this.commitEdit();
    this.penMode = on;
    this.eraser = false;
    if (on) this.selection = null;
    this.render();
  }

  /** Is an idea's handwriting on screen? (The text-only view hides it.) */
  private inkShown(node: IdeaNode): boolean {
    const svg = this.nodeEls.get(node.id)?.querySelector<SVGSVGElement>(".node-ink");
    return !!svg && !svg.hasAttribute("hidden") && svg.getClientRects().length > 0;
  }

  /** World position of an idea's ink coordinate origin (where local 0,0 is drawn). */
  private inkOrigin(node: IdeaNode): Point {
    const svg = this.nodeEls.get(node.id)?.querySelector<SVGSVGElement>(".node-ink");
    if (!svg || !this.inkShown(node) || !svg.dataset.vb) return { x: node.x, y: node.y };
    const [vx, vy] = svg.dataset.vb.split(",").map(Number);
    const r = svg.getBoundingClientRect();
    const c = this.canvas.getBoundingClientRect();
    const topLeft = screenToWorld(this.map.viewport, { x: r.left - c.left, y: r.top - c.top });
    return { x: topLeft.x - vx, y: topLeft.y - vy };
  }

  /**
   * Changes an idea's ink while keeping existing strokes exactly where they are on screen.
   * (Adding or removing strokes changes the idea's size, which would otherwise shift them.)
   */
  private changeInk(node: IdeaNode, change: (origin: Point) => void): void {
    const before = this.inkOrigin(node);
    change(before);
    this.render();
    if (!findNode(this.content, node.id) || !node.ink?.length) return;
    const after = this.inkOrigin(node);
    node.x += before.x - after.x;
    node.y += before.y - after.y;
    this.render();
  }

  private setLassoHits(hits: number[]): void {
    if (hits.length === this.lassoHits.length && hits.every((h, i) => h === this.lassoHits[i])) return;
    const paths = this.looseInkGroup.children;
    for (const i of this.lassoHits) paths[i]?.classList.remove("lasso-hit");
    for (const i of hits) paths[i]?.classList.add("lasso-hit");
    this.lassoHits = hits;
  }

  private finishInk(points: number[], startNode: string | undefined, e: PointerEvent): void {
    const stroke: InkStroke = { c: this.inkColor, w: this.inkWidth, p: points.map((v) => Math.round(v * 10) / 10) };

    if (this.penKind === "idea") {
      // 1. A line drawn from one idea to another connects them.
      const endNode = this.nodeAtClientPoint(e.clientX, e.clientY)?.dataset.id;
      let length = 0;
      for (let i = 2; i < points.length; i += 2) length += Math.hypot(points[i] - points[i - 2], points[i + 1] - points[i - 1]);
      if (startNode && endNode && startNode !== endNode && length * this.map.viewport.zoom > 40) {
        const existing = this.content.edges.find(
          (x) => (x.from === startNode && x.to === endNode) || (x.from === endNode && x.to === startNode),
        );
        if (existing) this.selection = { kind: "edge", id: existing.id };
        else {
          this.history.record(this.content);
          const edge = addEdge(this.content, startNode, endNode);
          if (edge) this.selection = { kind: "edge", id: edge.id };
          this.markDirty(true);
        }
        this.render();
        return;
      }
      // 2. A loop around loose ink turns that ink into one idea. The loop itself goes away.
      const inside = strokesInsideLoop(points, this.looseInk, 40 / this.map.viewport.zoom);
      if (inside.length) {
        this.groupIntoIdea(inside);
        return;
      }
    }

    // 3. Everything else is a drawing on the canvas.
    this.history.record(this.content);
    this.looseInk.push(stroke);
    this.render();
    this.markDirty(true);
  }

  /** Moves loose strokes into a new idea, keeping them exactly where they were drawn. */
  private groupIntoIdea(indexes: number[]): void {
    this.history.record(this.content);
    const take = new Set(indexes);
    const strokes = this.looseInk.filter((_, i) => take.has(i));
    this.map.ink = this.looseInk.filter((_, i) => !take.has(i));
    const b = inkBounds(strokes)!;
    const node = addNode(this.content, (b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2);
    this.render();
    this.changeInk(node, (origin) => {
      node.ink = strokes.map((st) => ({
        ...st,
        p: st.p.map((v, i) => Math.round((v - (i % 2 === 0 ? origin.x : origin.y)) * 10) / 10),
      }));
    });
    this.selection = { kind: "node", id: node.id };
    this.render();
    this.markDirty(true);
  }

  private eraseAt(p: Point): void {
    const g = this.gesture;
    if (g.type !== "erase") return;
    const w = screenToWorld(this.map.viewport, p);
    const r = 10 / this.map.viewport.zoom;
    const record = () => {
      if (!g.recorded) {
        this.history.record(this.content);
        g.recorded = true;
      }
    };
    // Loose drawings
    const keepLoose = this.looseInk.filter((st) => !strokeHit(st, w.x, w.y, r));
    if (keepLoose.length !== this.looseInk.length) {
      record();
      this.map.ink = keepLoose;
      this.render();
    }
    // Handwriting inside ideas (only where it's visible)
    for (const node of [...this.map.nodes]) {
      if (!node.ink?.length || !this.inkShown(node)) continue;
      const s = this.sizes.get(node.id);
      if (s && (Math.abs(w.x - node.x) > s.w / 2 + r || Math.abs(w.y - node.y) > s.h / 2 + r)) continue;
      const origin = this.inkOrigin(node);
      const lx = w.x - origin.x, ly = w.y - origin.y;
      const keep = node.ink.filter((st) => !strokeHit(st, lx, ly, r));
      if (keep.length === node.ink.length) continue;
      record();
      this.changeInk(node, () => {
        if (keep.length) node.ink = keep;
        else delete node.ink;
        if (!nodeHasContent(node)) deleteNode(this.content, node.id);
      });
    }
  }

  private renderLooseInk(): void {
    const ink = this.looseInk;
    if (this.looseDrawn.ref === ink && this.looseDrawn.len === ink.length) return;
    this.looseDrawn = { ref: ink, len: ink.length };
    this.lassoHits = [];
    this.looseInkGroup.replaceChildren(
      ...ink.map((st) => {
        const path = document.createElementNS(SVG_NS, "path");
        path.setAttribute("d", strokePath(st.p));
        path.setAttribute("class", `ink-${st.c}`);
        path.setAttribute("stroke-width", String(st.w));
        return path;
      }),
    );
  }

  // ---------------------------------------------------------------- search

  private openSearch(): void {
    this.commitEdit();
    this.searchBar.hidden = false;
    this.searchInput.focus();
    this.searchInput.select();
    this.runSearch(false);
  }

  private closeSearch(): void {
    this.searchBar.hidden = true;
    this.searchHits = [];
    this.searchInput.blur();
    this.render();
  }

  /** Re-runs the search. keepPlace: stay on the same match (used after edits), else jump to the first. */
  private runSearch(keepPlace: boolean): void {
    const current = this.searchHits[this.searchIndex];
    this.searchHits = this.searchBar.hidden ? [] : searchMap(this.map, this.searchInput.value);
    if (keepPlace && current) {
      const i = this.searchHits.findIndex((h) => h.id === current.id);
      this.searchIndex = i >= 0 ? i : 0;
      this.updateSearchCount();
      return;
    }
    this.searchIndex = 0;
    if (this.searchHits.length) this.gotoHit(0);
    else {
      this.updateSearchCount();
      this.render();
    }
  }

  private updateSearchCount(): void {
    const n = this.searchHits.length;
    this.searchCount.textContent = !this.searchInput.value.trim() ? "" : n ? `${this.searchIndex + 1} of ${n}` : "No matches";
    this.searchCount.classList.toggle("none", !!this.searchInput.value.trim() && n === 0);
  }

  private gotoHit(i: number): void {
    const n = this.searchHits.length;
    if (!n) return;
    this.searchIndex = ((i % n) + n) % n;
    const hit = this.searchHits[this.searchIndex];
    if (hit.kind === "node") {
      const node = findNode(this.content, hit.id);
      if (node) this.centerOn(node);
    } else {
      const e = findEdge(this.content, hit.id);
      const a = e && findNode(this.content, e.from), b = e && findNode(this.content, e.to);
      if (a && b) this.centerOn({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    }
    this.updateSearchCount();
    this.render();
  }

  /** Moves the view so a world point is in the middle of the screen (zooming in if very far out). */
  private centerOn(p: Point): void {
    const r = this.canvas.getBoundingClientRect();
    const zoom = Math.max(this.map.viewport.zoom, 0.8);
    this.map.viewport = { zoom, x: r.width / 2 - p.x * zoom, y: r.height / 2 - p.y * zoom };
    this.applyViewport();
    this.markDirty(false);
  }

  private undo(): void {
    this.commitEdit();
    const prev = this.history.undo(this.content);
    if (!prev) return;
    this.content = prev;
    this.afterContentRestore();
  }

  private redo(): void {
    this.commitEdit();
    const next = this.history.redo(this.content);
    if (!next) return;
    this.content = next;
    this.afterContentRestore();
  }

  private afterContentRestore(): void {
    this.closeNote();
    const s = this.selection;
    if (s && !(s.kind === "node" ? findNode(this.content, s.id) : findEdge(this.content, s.id))) {
      this.selection = null;
    }
    this.render();
    this.markDirty(true);
  }

  private deleteSelection(): void {
    const s = this.selection;
    if (!s) return;
    this.history.record(this.content);
    if (s.kind === "node") deleteNode(this.content, s.id);
    else deleteEdge(this.content, s.id);
    this.selection = null;
    this.render();
    this.markDirty(true);
  }

  private createIdeaAt(world: Point): void {
    this.history.record(this.content);
    const node = addNode(this.content, world.x, world.y);
    this.selection = { kind: "node", id: node.id };
    this.render();
    this.startEdit("node", node.id, true);
  }

  private addIdeaAtScreenCentre(): void {
    const r = this.canvas.getBoundingClientRect();
    let p = screenToWorld(this.map.viewport, { x: r.width / 2, y: r.height / 2 });
    // Nudge down until we find free space, so repeated presses don't stack ideas.
    for (let i = 0; i < 20 && this.overlapsAny({ x: p.x, y: p.y, w: 160, h: 50 }); i++) {
      p = { x: p.x, y: p.y + 60 };
    }
    this.createIdeaAt(p);
  }

  /** Adds a new idea connected to `parentId`, placed to its right in free space, and edits it. */
  private addConnectedIdea(parentId: string): void {
    const parent = findNode(this.content, parentId);
    if (!parent) return;
    const size = this.sizes.get(parentId) ?? { w: 120, h: 40 };
    const x = parent.x + size.w / 2 + 160;
    let y = parent.y;
    for (let k = 0; k < 40; k++) {
      const offset = Math.ceil(k / 2) * 70 * (k % 2 === 1 ? 1 : -1);
      const candidate = parent.y + offset;
      if (!this.overlapsAny({ x, y: candidate, w: 160, h: 50 })) {
        y = candidate;
        break;
      }
    }
    this.history.record(this.content);
    const node = addNode(this.content, x, y);
    addEdge(this.content, parentId, node.id);
    this.selection = { kind: "node", id: node.id };
    this.render();
    this.ensureVisible({ x, y });
    this.startEdit("node", node.id, true);
  }

  private overlapsAny(b: Box): boolean {
    return this.map.nodes.some((n) => {
      const s = this.sizes.get(n.id) ?? { w: 120, h: 40 };
      return Math.abs(n.x - b.x) < (s.w + b.w) / 2 && Math.abs(n.y - b.y) < (s.h + b.h) / 2;
    });
  }

  private fit(): void {
    const r = this.canvas.getBoundingClientRect();
    this.map.viewport = fitViewport(this.boxes(), r.width, r.height);
    this.applyViewport();
    this.markDirty(false);
  }

  private boxes(): Box[] {
    const boxes = this.map.nodes.map((n) => {
      const s = this.sizes.get(n.id) ?? { w: 120, h: 40 };
      return { x: n.x, y: n.y, w: s.w, h: s.h };
    });
    const b = this.looseInk.length ? inkBounds(this.looseInk) : null;
    if (b) boxes.push({ x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2, w: b.maxX - b.minX, h: b.maxY - b.minY });
    return boxes;
  }

  /** Pans so that a world point is comfortably on screen. */
  private ensureVisible(world: Point): void {
    const r = this.canvas.getBoundingClientRect();
    const v = this.map.viewport;
    const sx = world.x * v.zoom + v.x;
    const sy = world.y * v.zoom + v.y;
    const m = 120;
    let dx = 0, dy = 0;
    if (sx < m) dx = m - sx;
    else if (sx > r.width - m) dx = r.width - m - sx;
    if (sy < m) dy = m - sy;
    else if (sy > r.height - m) dy = r.height - m - sy;
    if (dx || dy) {
      this.map.viewport = { ...v, x: v.x + dx, y: v.y + dy };
      this.applyViewport();
      this.markDirty(false);
    }
  }

  // ---------------------------------------------------------------- text editing

  private startEdit(kind: "node" | "edge", id: string, isNew: boolean): void {
    this.commitEdit();
    let el: HTMLElement | undefined;
    let original = "";
    if (kind === "node") {
      const node = findNode(this.content, id);
      el = this.nodeEls.get(id)?.querySelector<HTMLElement>(".node-text") ?? undefined;
      if (!node || !el) return;
      original = node.text;
      this.nodeEls.get(id)!.classList.add("editing");
    } else {
      const edge = findEdge(this.content, id);
      el = this.edgeEls.get(id)?.label;
      if (!edge || !el) return;
      original = edge.label;
    }
    if (!isNew) this.history.record(this.content);
    this.selection = { kind, id };
    el.textContent = original;
    el.contentEditable = "plaintext-only";
    if (el.contentEditable !== "plaintext-only") el.contentEditable = "true";
    el.classList.add("editing");
    el.hidden = false; // an empty label is hidden, and hidden elements can't take focus
    el.spellcheck = true;
    const onBlur = () => {
      if (this.editing?.el === el) this.commitEdit();
    };
    const onPaste = (e: ClipboardEvent) => {
      // Only matters for the contentEditable="true" fallback: keep pasted content as plain text.
      if (el!.contentEditable !== "true") return;
      e.preventDefault();
      const text = e.clipboardData?.getData("text/plain") ?? "";
      document.execCommand("insertText", false, text);
    };
    el.addEventListener("blur", onBlur);
    el.addEventListener("paste", onPaste);
    const target = el;
    const detach = () => {
      target.removeEventListener("blur", onBlur);
      target.removeEventListener("paste", onPaste);
    };
    this.editing = { kind, id, el, isNew, original, detach };
    el.focus();
    placeCaretAtEnd(el);
    this.render();
  }

  private commitEdit(): void {
    const ed = this.editing;
    if (!ed) return;
    this.editing = null;
    ed.detach();
    const text = (ed.el.innerText ?? ed.el.textContent ?? "").replace(/ /g, " ").trim();
    ed.el.contentEditable = "false";
    ed.el.classList.remove("editing");
    ed.el.blur();
    this.nodeEls.get(ed.id)?.classList.remove("editing");

    if (ed.kind === "node") {
      const node = findNode(this.content, ed.id);
      if (node) {
        if (text === "" && !nodeHasContent({ ...node, text: "" })) {
          // An empty idea is removed. If it was just created, it's as if it never existed.
          deleteNode(this.content, ed.id);
          if (ed.isNew) this.history.dropLast();
          if (this.selection?.id === ed.id) this.selection = null;
        } else {
          node.text = text;
          if (!ed.isNew && text === ed.original) this.history.dropLast();
        }
      }
    } else {
      const edge = findEdge(this.content, ed.id);
      if (edge) {
        edge.label = text;
        if (!ed.isNew && text === ed.original) this.history.dropLast();
      }
    }
    // Force the element's text to be re-rendered from the model.
    ed.el.textContent = "";
    this.render();
    this.markDirty(true);
  }

  // ---------------------------------------------------------------- pointer input

  private localPoint(e: { clientX: number; clientY: number }): Point {
    const r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private onPointerDown(e: PointerEvent): void {
    // While the pen is writing, ignore every touch: it's the palm resting on the screen.
    if ((this.gesture.type === "ink" || this.gesture.type === "erase") && e.pointerType === "touch") return;
    const target = e.target as Element;
    // Let the browser handle clicks inside the text being edited (caret placement, selection).
    if (this.editing && this.editing.el.contains(target)) return;
    if (e.pointerType === "mouse" && e.button !== 0 && e.button !== 1) return;
    e.preventDefault();
    this.commitEdit();
    if (!this.help.hidden) this.help.hidden = true;
    this.exportMenu.hidden = true;

    // A primary pointer means no other pointer is down right now. Any pointers we still track are
    // stale: their "up" never arrived (iPad Safari can drop it, e.g. when the keyboard appears).
    // Without this, a stale finger turns a one-finger pan into a lopsided pinch-zoom.
    if (e.isPrimary && this.pointers.size > 0) {
      this.abandonGesture();
    }

    const p = this.localPoint(e);
    this.pointers.set(e.pointerId, p);
    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch {
      /* pointer already gone */
    }

    if (this.pointers.size === 2) {
      this.startPinch();
      return;
    }
    if (this.pointers.size > 2) return;

    const middle = e.pointerType === "mouse" && e.button === 1;
    const handle = target.closest<HTMLElement>(".handle");
    const nodeEl = target.closest<HTMLElement>(".node");
    const edgeEl = target.closest<Element>("[data-edge]");

    // Pen input: in pen mode everything draws (except fingers once a real pen has been used);
    // a real pen draws on empty space even outside pen mode.
    const isPen = e.pointerType === "pen";
    if (isPen) this.penSeen = true;
    const onEmpty = !nodeEl && !edgeEl;
    const drawing = !middle && ((this.penMode && !(e.pointerType === "touch" && this.penSeen)) || (isPen && onEmpty));
    if (drawing) {
      const eraserTip = isPen && (e.buttons & 32) !== 0; // tablet pens: the eraser end
      if (eraserTip || (this.penMode && this.eraser)) {
        this.gesture = { type: "erase", recorded: false };
        this.eraseAt(p);
      } else {
        const w = screenToWorld(this.map.viewport, p);
        this.gesture = { type: "ink", points: [w.x, w.y], startNode: nodeEl?.dataset.id };
        this.liveInk.setAttribute("stroke-width", String(this.inkWidth));
        this.liveInk.setAttribute("class", `live-ink ink-${this.inkColor}`);
        this.liveInk.setAttribute("d", strokePath([w.x, w.y]));
        this.lassoHits = [];
      }
      return;
    }

    if (!middle && handle && nodeEl) {
      this.gesture = { type: "link", from: nodeEl.dataset.id!, start: p };
    } else if (!middle && nodeEl) {
      const node = findNode(this.content, nodeEl.dataset.id!);
      if (!node) return;
      const w = screenToWorld(this.map.viewport, p);
      const ctl = target.closest<HTMLElement>("[data-ctl]")?.dataset.ctl;
      this.gesture = { type: "node", id: node.id, start: p, offset: { x: w.x - node.x, y: w.y - node.y }, moved: false, ctl };
    } else if (!middle && edgeEl) {
      this.gesture = { type: "edge", id: edgeEl.getAttribute("data-edge")!, start: p };
    } else {
      this.gesture = { type: "pan", start: p, v0: { ...this.map.viewport }, moved: false };
    }
  }

  private onPointerMove(e: PointerEvent): void {
    if (!this.pointers.has(e.pointerId)) return;
    const p = this.localPoint(e);
    this.pointers.set(e.pointerId, p);
    const g = this.gesture;

    switch (g.type) {
      case "pinch":
        this.updatePinch();
        break;
      case "pan": {
        if (!g.moved && dist(p, g.start) < DRAG_THRESHOLD) return;
        g.moved = true;
        this.map.viewport = { ...g.v0, x: g.v0.x + p.x - g.start.x, y: g.v0.y + p.y - g.start.y };
        this.applyViewport();
        break;
      }
      case "node": {
        if (!g.moved) {
          if (dist(p, g.start) < DRAG_THRESHOLD) return;
          g.moved = true;
          this.history.record(this.content);
          this.selection = { kind: "node", id: g.id };
          this.nodeEls.get(g.id)?.classList.add("dragging");
        }
        const node = findNode(this.content, g.id);
        if (!node) return;
        const w = screenToWorld(this.map.viewport, p);
        node.x = w.x - g.offset.x;
        node.y = w.y - g.offset.y;
        this.render();
        break;
      }
      case "link": {
        const from = findNode(this.content, g.from);
        if (!from) return;
        const size = this.sizes.get(g.from) ?? { w: 0, h: 0 };
        const w = screenToWorld(this.map.viewport, p);
        const a = boxExitPoint({ x: from.x, y: from.y, ...size }, w);
        this.tempLine.setAttribute("x1", String(a.x));
        this.tempLine.setAttribute("y1", String(a.y));
        this.tempLine.setAttribute("x2", String(w.x));
        this.tempLine.setAttribute("y2", String(w.y));
        this.tempLine.setAttribute("visibility", "visible");
        const over = this.nodeAtClientPoint(e.clientX, e.clientY);
        const target = over && over.dataset.id !== g.from ? over : null;
        if (target !== this.linkTarget) {
          this.linkTarget?.classList.remove("link-target");
          target?.classList.add("link-target");
          this.linkTarget = target;
        }
        break;
      }
      case "ink": {
        // Coalesced events give every sample the pen produced, for smooth fast strokes.
        const samples = typeof e.getCoalescedEvents === "function" ? e.getCoalescedEvents() : [];
        const minStep = 0.6 / this.map.viewport.zoom;
        for (const ev of samples.length ? samples : [e]) {
          const w = screenToWorld(this.map.viewport, this.localPoint(ev));
          const n = g.points.length;
          if (Math.hypot(w.x - g.points[n - 2], w.y - g.points[n - 1]) >= minStep) g.points.push(w.x, w.y);
        }
        this.liveInk.setAttribute("d", strokePath(g.points));
        if (this.penKind === "idea" && performance.now() - this.lassoCheckAt > 60) {
          this.lassoCheckAt = performance.now();
          this.setLassoHits(strokesInsideLoop(g.points, this.looseInk, 40 / this.map.viewport.zoom));
        }
        break;
      }
      case "erase":
        this.eraseAt(p);
        break;
      case "edge":
      case "none":
        break;
    }
  }

  private onPointerUp(e: PointerEvent, cancelled: boolean): void {
    if (!this.pointers.has(e.pointerId)) return;
    const p = this.localPoint(e);
    this.pointers.delete(e.pointerId);
    const g = this.gesture;

    if (g.type === "pinch") {
      // Ignore the remaining finger until everything is lifted.
      if (this.pointers.size < 2) this.gesture = { type: "none" };
      this.markDirty(false);
      return;
    }
    if (this.pointers.size > 0) return;
    this.gesture = { type: "none" };

    if (g.type === "ink") {
      this.liveInk.setAttribute("d", "");
      this.setLassoHits([]);
      if (!cancelled) this.finishInk(g.points, g.startNode, e);
      return;
    }
    if (g.type === "erase") {
      if (g.recorded) this.markDirty(true);
      return;
    }

    if (cancelled) {
      this.endLinkPreview();
      this.render();
      return;
    }

    switch (g.type) {
      case "pan":
        if (g.moved) this.markDirty(false);
        else this.tap("canvas", p, () => (this.selection = null), () => this.createIdeaAt(screenToWorld(this.map.viewport, p)));
        break;
      case "node":
        this.nodeEls.get(g.id)?.classList.remove("dragging");
        if (g.moved) this.markDirty(true);
        else if (g.ctl) this.nodeControl(g.id, g.ctl);
        else
          this.tap(
            "node:" + g.id,
            p,
            () => (this.selection = { kind: "node", id: g.id }),
            () => this.startEdit("node", g.id, false),
          );
        break;
      case "edge":
        this.tap(
          "edge:" + g.id,
          p,
          () => (this.selection = { kind: "edge", id: g.id }),
          () => this.startEdit("edge", g.id, false),
        );
        break;
      case "link":
        this.finishLink(g.from, g.start, p, e);
        break;
      case "none":
        break;
    }
    this.render();
  }

  /** Runs `single` on a tap, or `double` if this tap completes a double-tap on the same thing. */
  private tap(key: string, p: Point, single: () => void, double: () => void): void {
    const now = performance.now();
    const last = this.lastTap;
    if (last && last.key === key && now - last.time < DOUBLE_TAP_MS && dist(last.p, p) < DOUBLE_TAP_DIST) {
      this.lastTap = null;
      double();
    } else {
      this.lastTap = { time: now, p, key };
      single();
    }
  }

  private finishLink(fromId: string, start: Point, p: Point, e: PointerEvent): void {
    this.endLinkPreview();
    const targetEl = this.nodeAtClientPoint(e.clientX, e.clientY);
    const toId = targetEl?.dataset.id;
    if (toId && toId !== fromId) {
      const existing = this.content.edges.find(
        (x) => (x.from === fromId && x.to === toId) || (x.from === toId && x.to === fromId),
      );
      if (existing) {
        this.selection = { kind: "edge", id: existing.id };
        return;
      }
      this.history.record(this.content);
      const edge = addEdge(this.content, fromId, toId);
      if (!edge) {
        this.history.dropLast();
        return;
      }
      this.render();
      this.startEdit("edge", edge.id, true);
    } else if (!targetEl && dist(start, p) > 30) {
      // Dropped on empty space: create a new idea there, already connected.
      this.history.record(this.content);
      const w = screenToWorld(this.map.viewport, p);
      const node = addNode(this.content, w.x, w.y);
      addEdge(this.content, fromId, node.id);
      this.selection = { kind: "node", id: node.id };
      this.render();
      this.startEdit("node", node.id, true);
    }
  }

  /** Forgets all tracked pointers and ends the current gesture cleanly (keeping any moves made). */
  private abandonGesture(): void {
    const g = this.gesture;
    if (g.type === "node") {
      this.nodeEls.get(g.id)?.classList.remove("dragging");
      if (g.moved) this.markDirty(true);
    } else if (g.type === "pan" || g.type === "pinch") {
      this.markDirty(false);
    }
    this.endLinkPreview();
    this.liveInk.setAttribute("d", "");
    this.pointers.clear();
    this.gesture = { type: "none" };
  }

  private endLinkPreview(): void {
    this.tempLine.setAttribute("visibility", "hidden");
    this.linkTarget?.classList.remove("link-target");
    this.linkTarget = null;
  }

  private nodeAtClientPoint(x: number, y: number): HTMLElement | null {
    const el = document.elementFromPoint(x, y);
    return el?.closest<HTMLElement>(".node") ?? null;
  }

  private startPinch(): void {
    // A second finger turns whatever was happening into a pinch.
    const g = this.gesture;
    if (g.type === "node" && g.moved) {
      this.nodeEls.get(g.id)?.classList.remove("dragging");
      this.markDirty(true);
    }
    this.endLinkPreview();
    const [a, b] = [...this.pointers.values()];
    this.gesture = { type: "pinch", d0: Math.max(1, dist(a, b)), m0: mid(a, b), v0: { ...this.map.viewport } };
  }

  private updatePinch(): void {
    const g = this.gesture;
    if (g.type !== "pinch" || this.pointers.size < 2) return;
    const [a, b] = [...this.pointers.values()];
    const m = mid(a, b);
    const zoom = clampZoom(g.v0.zoom * (dist(a, b) / g.d0));
    const w = screenToWorld(g.v0, g.m0);
    this.map.viewport = { zoom, x: m.x - w.x * zoom, y: m.y - w.y * zoom };
    this.applyViewport();
  }

  private onWheel(e: WheelEvent): void {
    e.preventDefault();
    let dy = e.deltaY;
    if (e.deltaMode === 1) dy *= 16; // lines
    else if (e.deltaMode === 2) dy *= 400; // pages
    // Trackpad pinch arrives as ctrl+wheel with small deltas; scale it up a little.
    const factor = Math.exp(-dy * (e.ctrlKey ? 0.01 : 0.0015));
    this.map.viewport = zoomAt(this.map.viewport, this.localPoint(e), factor);
    this.applyViewport();
    this.markDirty(false);
  }

  // ---------------------------------------------------------------- keyboard

  private onKeyDown(e: KeyboardEvent): void {
    if (this.editing) {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        this.commitEdit();
      } else if (e.key === "Escape") {
        e.preventDefault();
        this.commitEdit();
      } else if (e.key === "Tab" && this.editing.kind === "node") {
        e.preventDefault();
        const id = this.editing.id;
        this.commitEdit();
        if (findNode(this.content, id)) this.addConnectedIdea(id);
      }
      return;
    }
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    if (mod && key === "f") {
      e.preventDefault(); // our search instead of the browser's, which can't move the canvas
      this.openSearch();
      return;
    }
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;

    if (mod && key === "z") {
      e.preventDefault();
      if (e.shiftKey) this.redo();
      else this.undo();
    } else if (mod && key === "y") {
      e.preventDefault();
      this.redo();
    } else if (e.key === "Delete" || e.key === "Backspace") {
      if (this.selection) {
        e.preventDefault();
        this.deleteSelection();
      }
    } else if ((e.key === "Enter" || e.key === "F2") && this.selection) {
      e.preventDefault();
      this.startEdit(this.selection.kind, this.selection.id, false);
    } else if (e.key === "Tab" && this.selection?.kind === "node") {
      e.preventDefault();
      this.addConnectedIdea(this.selection.id);
    } else if (e.key === "Escape") {
      this.selection = null;
      this.help.hidden = true;
      this.exportMenu.hidden = true;
      this.render();
    } else if (!mod && key === "p") {
      this.setPenMode(!this.penMode);
    } else if (!mod && key === "e" && this.penMode) {
      this.eraser = !this.eraser;
      this.render();
    } else if (mod && key === "0") {
      e.preventDefault();
      this.fit();
    }
  }

  // ---------------------------------------------------------------- rendering

  private render(): void {
    const sel = this.selection;
    const ed = this.editing;

    // Search highlights (kept in step with edits while the search bar is open).
    if (!this.searchBar.hidden && this.searchInput.value.trim()) {
      const before = this.searchHits.map((h) => h.id).join();
      this.searchHits = searchMap(this.map, this.searchInput.value);
      if (this.searchHits.map((h) => h.id).join() !== before) {
        this.searchIndex = Math.min(this.searchIndex, Math.max(0, this.searchHits.length - 1));
        this.updateSearchCount();
      }
    }
    const hitIds = new Set(this.searchHits.map((h) => h.id));
    const currentHit = this.searchHits[this.searchIndex]?.id;

    // Ideas
    const seenNodes = new Set<string>();
    for (const node of this.map.nodes) {
      seenNodes.add(node.id);
      let el = this.nodeEls.get(node.id);
      if (!el) {
        el = document.createElement("div");
        el.className = "node";
        el.dataset.id = node.id;
        el.innerHTML =
          `<img class="node-image" alt="" draggable="false" hidden><svg class="node-ink" hidden></svg>` +
          `<div class="node-body"><span class="node-check" data-ctl="check" role="checkbox" aria-label="Done" hidden></span>` +
          `<div class="node-text"></div></div><div class="node-badges"></div><div class="handle" title="Drag to connect"></div>`;
        this.nodeLayer.appendChild(el);
        this.nodeEls.set(node.id, el);
      }
      el.style.left = `${node.x}px`;
      el.style.top = `${node.y}px`;
      this.decorateNode(el, node);
      el.classList.toggle("no-text", node.text.trim() === "");
      const textEl = el.querySelector(".node-text") as HTMLElement;
      if (!(ed?.kind === "node" && ed.id === node.id) && textEl.textContent !== node.text) {
        textEl.textContent = node.text;
      }
      el.classList.toggle("selected", sel?.kind === "node" && sel.id === node.id);
      el.classList.toggle("search-hit", hitIds.has(node.id));
      el.classList.toggle("search-current", currentHit === node.id);
    }
    for (const [id, el] of this.nodeEls) {
      if (!seenNodes.has(id)) {
        el.remove();
        this.nodeEls.delete(id);
        this.sizes.delete(id);
        this.decorated.delete(id);
      }
    }
    for (const [id, el] of this.nodeEls) {
      this.sizes.set(id, { w: el.offsetWidth, h: el.offsetHeight });
    }

    // Connections
    const seenEdges = new Set<string>();
    for (const edge of this.map.edges) {
      const a = findNode(this.content, edge.from);
      const b = findNode(this.content, edge.to);
      if (!a || !b) continue;
      seenEdges.add(edge.id);
      let els = this.edgeEls.get(edge.id);
      if (!els) {
        const g = document.createElementNS(SVG_NS, "g");
        g.setAttribute("class", "edge");
        g.setAttribute("data-edge", edge.id);
        const hit = document.createElementNS(SVG_NS, "line");
        hit.setAttribute("class", "edge-hit");
        const line = document.createElementNS(SVG_NS, "line");
        line.setAttribute("class", "edge-line");
        const arrows = document.createElementNS(SVG_NS, "path");
        arrows.setAttribute("class", "edge-arrows");
        g.append(hit, line, arrows);
        this.edgeLayer.appendChild(g);
        const label = document.createElement("div");
        label.className = "edge-label";
        label.setAttribute("data-edge", edge.id);
        this.labelLayer.appendChild(label);
        els = { g, hit, line, arrows, label };
        this.edgeEls.set(edge.id, els);
      }
      const sa = this.sizes.get(a.id) ?? { w: 0, h: 0 };
      const sb = this.sizes.get(b.id) ?? { w: 0, h: 0 };
      const geo = edgeGeometry({ x: a.x, y: a.y, ...sa }, { x: b.x, y: b.y, ...sb }, edge.arrow);
      setLine(els.hit, geo.start, geo.end);
      setLine(els.line, geo.lineStart, geo.lineEnd);
      const dash = dashFor(edge.style).join(" ");
      if (dash) els.line.setAttribute("stroke-dasharray", dash);
      else els.line.removeAttribute("stroke-dasharray");
      els.arrows.setAttribute(
        "d",
        geo.heads.map((h) => `M${h[0].x},${h[0].y}L${h[1].x},${h[1].y}L${h[2].x},${h[2].y}Z`).join(""),
      );
      const color = LINE_COLOR_VALUES[edge.color];
      els.g.style.setProperty("--edge-color", color);
      els.label.style.setProperty("--edge-color", edge.color === "gray" ? "" : color);
      const selected = sel?.kind === "edge" && sel.id === edge.id;
      const editingThis = ed?.kind === "edge" && ed.id === edge.id;
      els.g.classList.toggle("selected", selected);
      els.label.classList.toggle("selected", selected);
      els.label.classList.toggle("search-hit", hitIds.has(edge.id));
      els.label.classList.toggle("search-current", currentHit === edge.id);
      els.label.style.left = `${geo.mid.x}px`;
      els.label.style.top = `${geo.mid.y}px`;
      if (!editingThis && els.label.textContent !== edge.label) els.label.textContent = edge.label;
      els.label.hidden = edge.label === "" && !selected && !editingThis;
    }
    for (const [id, els] of this.edgeEls) {
      if (!seenEdges.has(id)) {
        els.g.remove();
        els.label.remove();
        this.edgeEls.delete(id);
      }
    }

    this.undoBtn.disabled = !this.history.canUndo;
    this.redoBtn.disabled = !this.history.canRedo;
    this.deleteBtn.disabled = !sel;
    const selEdge = sel?.kind === "edge" ? findEdge(this.content, sel.id) : undefined;
    this.edgeBar.hidden = !selEdge || this.penMode;
    const selNode = sel?.kind === "node" && !ed ? findNode(this.content, sel.id) : undefined;
    this.nodeBar.hidden = !selNode || this.penMode;
    this.penBar.hidden = !this.penMode;
    this.penButton.setAttribute("aria-pressed", String(this.penMode));
    this.canvas.classList.toggle("pen-mode", this.penMode);
    this.canvas.classList.toggle("eraser-mode", this.penMode && this.eraser);
    if (this.penMode) {
      for (const b of this.penBar.querySelectorAll<HTMLElement>("[data-ink-color]"))
        b.setAttribute("aria-pressed", String(!this.eraser && b.dataset.inkColor === this.inkColor));
      for (const b of this.penBar.querySelectorAll<HTMLElement>("[data-ink-width]"))
        b.setAttribute("aria-pressed", String(!this.eraser && Number(b.dataset.inkWidth) === this.inkWidth));
      this.penBar.querySelector('[data-action="eraser"]')!.setAttribute("aria-pressed", String(this.eraser));
      for (const b of this.penBar.querySelectorAll<HTMLElement>("[data-pen-kind]"))
        b.setAttribute("aria-pressed", String(b.dataset.penKind === this.penKind));
    }
    this.canvas.classList.toggle("pen-idea", this.penKind === "idea");
    this.renderLooseInk();
    const anyHandwriting = this.map.nodes.some((n) => n.ink?.length);
    this.inkViewButton.hidden = !anyHandwriting;
    this.inkViewButton.textContent = INK_VIEW_LABEL[this.inkView];
    this.inkViewButton.title = INK_VIEW_TITLE[this.inkView] + " (click to change)";
    this.canvas.classList.toggle("view-ink", this.inkView === "ink");
    this.canvas.classList.toggle("view-text", this.inkView === "text");
    if (selNode) {
      for (const b of this.nodeBar.querySelectorAll<HTMLElement>("[data-node-color]"))
        b.setAttribute("aria-pressed", String(b.dataset.nodeColor === (selNode.color ?? "white")));
      const pressed: Record<string, boolean> = {
        "node-task": !!selNode.task,
        "node-note": !!selNode.note,
        "node-link": !!selNode.link,
        "node-image": !!selNode.image,
        "node-maplink": !!selNode.mapLink,
      };
      for (const [action, on] of Object.entries(pressed))
        this.nodeBar.querySelector(`[data-action="${action}"]`)!.setAttribute("aria-pressed", String(on));
    }
    if (this.noteFor && !findNode(this.content, this.noteFor)) this.closeNote();
    if (selEdge) {
      for (const b of this.edgeBar.querySelectorAll<HTMLElement>("[data-edge-arrow]"))
        b.setAttribute("aria-pressed", String(b.dataset.edgeArrow === selEdge.arrow));
      for (const b of this.edgeBar.querySelectorAll<HTMLElement>("[data-edge-style]"))
        b.setAttribute("aria-pressed", String(b.dataset.edgeStyle === selEdge.style));
      for (const b of this.edgeBar.querySelectorAll<HTMLElement>("[data-edge-color]"))
        b.setAttribute("aria-pressed", String(b.dataset.edgeColor === selEdge.color));
      this.edgeBar.querySelector<HTMLButtonElement>('[data-action="reverse"]')!.disabled = selEdge.arrow !== "forward";
    }
    this.hint.hidden = this.map.nodes.length > 0 || this.looseInk.length > 0;
    this.applyViewport();
  }

  private applyViewport(): void {
    const { x, y, zoom } = this.map.viewport;
    this.world.style.transform = `translate(${x}px, ${y}px) scale(${zoom})`;
    let grid = GRID * zoom;
    while (grid < 12) grid *= 2;
    this.canvas.style.backgroundSize = `${grid}px ${grid}px`;
    this.canvas.style.backgroundPosition = `${x}px ${y}px`;
  }

  // ---------------------------------------------------------------- saving

  private markDirty(contentChanged: boolean): void {
    if (contentChanged) this.map.updatedAt = Date.now();
    window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => this.flushSave(), SAVE_DELAY_MS);
  }

  private flushSave(): void {
    window.clearTimeout(this.saveTimer);
    this.saveTimer = undefined;
    const ok = saveMap(this.map);
    this.status.textContent = ok ? "Saved" : "Not saved: storage full";
    this.status.classList.toggle("error", !ok);
  }
}

function setLine(l: SVGLineElement, a: Point, b: Point): void {
  l.setAttribute("x1", String(a.x));
  l.setAttribute("y1", String(a.y));
  l.setAttribute("x2", String(b.x));
  l.setAttribute("y2", String(b.y));
}

function dist(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function mid(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

function placeCaretAtEnd(el: HTMLElement): void {
  const range = document.createRange();
  range.selectNodeContents(el);
  range.collapse(false);
  const s = window.getSelection();
  s?.removeAllRanges();
  s?.addRange(range);
}
