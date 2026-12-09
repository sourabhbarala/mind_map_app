// Core data model for a mind map. Pure logic: no DOM access, so it can be unit-tested in Node.

export const NODE_COLORS = ["white", "yellow", "blue", "green", "pink", "purple"] as const;
export type NodeColor = (typeof NODE_COLORS)[number];
/** Fill colours of ideas in exports (the light/paper look). On screen, CSS themes decide. */
export const NODE_COLOR_VALUES: Record<NodeColor, string> = {
  white: "#ffffff",
  yellow: "#fff3bf",
  blue: "#dbe4ff",
  green: "#d3f9d8",
  pink: "#ffdeeb",
  purple: "#eebefa",
};

export const INK_COLORS = ["ink", "blue", "red", "green"] as const;
export type InkColor = (typeof INK_COLORS)[number];
/** Ink colours in exports. On screen "ink" follows the theme's text colour. */
export const INK_COLOR_VALUES: Record<InkColor, string> = {
  ink: "#2b2a27",
  blue: "#3b5bdb",
  red: "#e03131",
  green: "#2f9e44",
};

/** One pen stroke. Points are x,y pairs in the idea's own drawing coordinates. */
export interface InkStroke {
  c: InkColor;
  /** Pen width. */
  w: number;
  p: number[];
}

export interface IdeaImage {
  /** A data: URL (JPEG/PNG), so images travel inside the map file. */
  src: string;
  w: number;
  h: number;
}

export interface IdeaNode {
  id: string;
  /** Centre of the idea, in world coordinates. */
  x: number;
  y: number;
  text: string;
  color?: NodeColor;
  /** A longer note hidden behind the idea. */
  note?: string;
  /** A web link (http/https only). */
  link?: string;
  /** To-do checkbox. */
  task?: "todo" | "done";
  image?: IdeaImage;
  /** Id of another map this idea opens. */
  mapLink?: string;
  /** Handwriting / sketch. Drawn above the text. */
  ink?: InkStroke[];
}

export type ArrowMode = "none" | "forward" | "both";
export type LineStyle = "solid" | "dashed" | "dotted";
export const LINE_COLORS = ["gray", "blue", "red", "green", "orange", "purple"] as const;
export type LineColor = (typeof LINE_COLORS)[number];

/** Actual colours for each line colour name (used on screen and in exports). */
export const LINE_COLOR_VALUES: Record<LineColor, string> = {
  gray: "#8f8a7e",
  blue: "#3b5bdb",
  red: "#e03131",
  green: "#2f9e44",
  orange: "#e8590c",
  purple: "#9c36b5",
};

export interface Connection {
  id: string;
  /** Direction matters for arrows: "forward" points from `from` to `to`. */
  from: string;
  to: string;
  /** How the two ideas relate, written on the line. May be empty. */
  label: string;
  arrow: ArrowMode;
  style: LineStyle;
  color: LineColor;
}

export interface Viewport {
  /** Screen position (px) of the world origin. */
  x: number;
  y: number;
  zoom: number;
}

export interface MindMap {
  version: 1;
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  nodes: IdeaNode[];
  edges: Connection[];
  viewport: Viewport;
  /** Which notebook (folder) the map lives in. Empty = none. */
  notebook?: string;
  tags?: string[];
  /** Loose handwriting and drawings on the canvas (not inside an idea), in world coordinates. */
  ink?: InkStroke[];
}

/** Just the editable content of a map: what undo/redo snapshots. */
export interface MapContent {
  nodes: IdeaNode[];
  edges: Connection[];
  ink?: InkStroke[];
}

export const MIN_ZOOM = 0.15;
export const MAX_ZOOM = 4;

export function newId(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

export function createMap(title = "Untitled map"): MindMap {
  const now = Date.now();
  return {
    version: 1,
    id: newId(),
    title,
    createdAt: now,
    updatedAt: now,
    nodes: [],
    edges: [],
    viewport: { x: 0, y: 0, zoom: 1 },
  };
}

/** Deep copy: ideas contain nested data (ink, images) that later edits must not share. */
export function cloneContent(c: MapContent): MapContent {
  return structuredClone({ nodes: c.nodes, edges: c.edges, ink: c.ink ?? [] });
}

/** True if an idea has anything worth keeping (text, handwriting, or an image). */
export function nodeHasContent(n: IdeaNode): boolean {
  return n.text.trim() !== "" || (n.ink?.length ?? 0) > 0 || !!n.image;
}

/** Only http(s) links are allowed, so a link can never run script. */
export function cleanLink(raw: string): string | null {
  let s = raw.trim();
  if (!s) return null;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = "https://" + s;
  try {
    const u = new URL(s);
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}

/** Normalises tags: trimmed, no leading #, lower-case, unique, non-empty. */
export function cleanTags(tags: string[]): string[] {
  const out: string[] = [];
  for (const t of tags) {
    const v = t.trim().replace(/^#+/, "").toLowerCase().slice(0, 40);
    if (v && !out.includes(v)) out.push(v);
  }
  return out;
}

/** Bounding box of ink strokes in their own coordinates (null if empty). */
export function inkBounds(ink: InkStroke[]): { minX: number; minY: number; maxX: number; maxY: number } | null {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const s of ink) {
    const pad = s.w / 2;
    for (let i = 0; i + 1 < s.p.length; i += 2) {
      minX = Math.min(minX, s.p[i] - pad);
      maxX = Math.max(maxX, s.p[i] + pad);
      minY = Math.min(minY, s.p[i + 1] - pad);
      maxY = Math.max(maxY, s.p[i + 1] + pad);
    }
  }
  return Number.isFinite(minX) ? { minX, minY, maxX, maxY } : null;
}

/** Smooth SVG path through a stroke's points (quadratic curves through midpoints). */
export function strokePath(p: number[]): string {
  const n = p.length / 2;
  if (n === 0) return "";
  const f = (v: number) => Math.round(v * 10) / 10;
  if (n === 1) return `M${f(p[0])},${f(p[1])}l0.01,0`; // a dot
  let d = `M${f(p[0])},${f(p[1])}`;
  for (let i = 1; i < n - 1; i++) {
    const x = p[i * 2], y = p[i * 2 + 1];
    const mx = (x + p[i * 2 + 2]) / 2, my = (y + p[i * 2 + 3]) / 2;
    d += `Q${f(x)},${f(y)} ${f(mx)},${f(my)}`;
  }
  return d + `L${f(p[(n - 1) * 2])},${f(p[(n - 1) * 2 + 1])}`;
}

/** Distance from point to segment, for the eraser. */
export function distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** True if any part of the stroke passes within `r` of the point. */
export function strokeHit(s: InkStroke, x: number, y: number, r: number): boolean {
  const reach = r + s.w / 2;
  if (s.p.length === 2) return Math.hypot(x - s.p[0], y - s.p[1]) <= reach;
  for (let i = 0; i + 3 < s.p.length; i += 2) {
    if (distToSegment(x, y, s.p[i], s.p[i + 1], s.p[i + 2], s.p[i + 3]) <= reach) return true;
  }
  return false;
}

export function findNode(c: MapContent, id: string): IdeaNode | undefined {
  return c.nodes.find((n) => n.id === id);
}

export function findEdge(c: MapContent, id: string): Connection | undefined {
  return c.edges.find((e) => e.id === id);
}

export function addNode(c: MapContent, x: number, y: number, text = ""): IdeaNode {
  const node: IdeaNode = { id: newId(), x, y, text };
  c.nodes.push(node);
  return node;
}

/**
 * Connects two ideas. Returns the existing connection if the pair is already
 * connected (in either direction), or null for a self-connection or unknown ids.
 */
export function addEdge(c: MapContent, from: string, to: string, label = ""): Connection | null {
  if (from === to || !findNode(c, from) || !findNode(c, to)) return null;
  const existing = c.edges.find(
    (e) => (e.from === from && e.to === to) || (e.from === to && e.to === from),
  );
  if (existing) return existing;
  const edge: Connection = { id: newId(), from, to, label, arrow: "forward", style: "solid", color: "gray" };
  c.edges.push(edge);
  return edge;
}

/** Removes items matching `drop` from the array in place (callers may hold the same array). */
function removeWhere<T>(arr: T[], drop: (item: T) => boolean): void {
  let w = 0;
  for (const item of arr) if (!drop(item)) arr[w++] = item;
  arr.length = w;
}

/** Removes an idea together with every connection touching it. */
export function deleteNode(c: MapContent, id: string): void {
  removeWhere(c.nodes, (n) => n.id === id);
  removeWhere(c.edges, (e) => e.from === id || e.to === id);
}

/** Flips which way a connection points. */
export function reverseEdge(e: Connection): void {
  [e.from, e.to] = [e.to, e.from];
}

export function deleteEdge(c: MapContent, id: string): void {
  removeWhere(c.edges, (e) => e.id === id);
}

export function clampZoom(z: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));
}

export interface Point {
  x: number;
  y: number;
}

export interface Box {
  /** Centre. */
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Point where the ray from the box centre towards `toward` leaves the box.
 * Used so connection lines start/end at the edge of an idea, not its middle.
 */
export function boxExitPoint(box: Box, toward: Point, padding = 4): Point {
  const dx = toward.x - box.x;
  const dy = toward.y - box.y;
  if (dx === 0 && dy === 0) return { x: box.x, y: box.y };
  const hw = box.w / 2 + padding;
  const hh = box.h / 2 + padding;
  const sx = dx !== 0 ? hw / Math.abs(dx) : Infinity;
  const sy = dy !== 0 ? hh / Math.abs(dy) : Infinity;
  const s = Math.min(sx, sy, 1);
  return { x: box.x + dx * s, y: box.y + dy * s };
}

export const ARROW_SIZE = 12;

export interface EdgeGeometry {
  /** Where the connection meets each idea's border. */
  start: Point;
  end: Point;
  /** The drawn line, pulled back from the ends that carry an arrowhead. */
  lineStart: Point;
  lineEnd: Point;
  /** Arrowhead triangles (0, 1 or 2 of them). */
  heads: Array<[Point, Point, Point]>;
  /** Middle of the connection, where the label sits. */
  mid: Point;
}

function arrowHead(tip: Point, from: Point, size: number): [Point, Point, Point] {
  const a = Math.atan2(tip.y - from.y, tip.x - from.x);
  const spread = 0.42;
  return [
    tip,
    { x: tip.x - size * Math.cos(a - spread), y: tip.y - size * Math.sin(a - spread) },
    { x: tip.x - size * Math.cos(a + spread), y: tip.y - size * Math.sin(a + spread) },
  ];
}

function pullBack(p: Point, toward: Point, by: number): Point {
  const d = Math.hypot(toward.x - p.x, toward.y - p.y);
  if (d < 1e-6) return p;
  const t = Math.min(by, d / 2) / d;
  return { x: p.x + (toward.x - p.x) * t, y: p.y + (toward.y - p.y) * t };
}

/** Geometry for drawing a connection from box `a` to box `b`. */
export function edgeGeometry(a: Box, b: Box, arrow: ArrowMode, size = ARROW_SIZE): EdgeGeometry {
  const start = boxExitPoint(a, b, arrow === "both" ? 3 : 4);
  const end = boxExitPoint(b, a, arrow === "none" ? 4 : 3);
  const heads: Array<[Point, Point, Point]> = [];
  let lineStart = start;
  let lineEnd = end;
  if (arrow !== "none") {
    heads.push(arrowHead(end, start, size));
    lineEnd = pullBack(end, start, size * 0.75);
  }
  if (arrow === "both") {
    heads.push(arrowHead(start, end, size));
    lineStart = pullBack(start, end, size * 0.75);
  }
  return { start, end, lineStart, lineEnd, heads, mid: { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 } };
}

/** Converts a screen point to world coordinates under a viewport. */
export function screenToWorld(v: Viewport, p: Point): Point {
  return { x: (p.x - v.x) / v.zoom, y: (p.y - v.y) / v.zoom };
}

/** Zooms by `factor` keeping the given screen point fixed. */
export function zoomAt(v: Viewport, screen: Point, factor: number): Viewport {
  const zoom = clampZoom(v.zoom * factor);
  const world = screenToWorld(v, screen);
  return { zoom, x: screen.x - world.x * zoom, y: screen.y - world.y * zoom };
}

/** Viewport that fits all boxes into a screen of size w×h. */
export function fitViewport(boxes: Box[], w: number, h: number, margin = 60): Viewport {
  if (boxes.length === 0) return { x: w / 2, y: h / 2, zoom: 1 };
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const b of boxes) {
    minX = Math.min(minX, b.x - b.w / 2);
    maxX = Math.max(maxX, b.x + b.w / 2);
    minY = Math.min(minY, b.y - b.h / 2);
    maxY = Math.max(maxY, b.y + b.h / 2);
  }
  const bw = Math.max(1, maxX - minX);
  const bh = Math.max(1, maxY - minY);
  const zoom = clampZoom(Math.min(1.5, (w - margin * 2) / bw, (h - margin * 2) / bh));
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  return { zoom, x: w / 2 - cx * zoom, y: h / 2 - cy * zoom };
}

/** Validates/normalises data loaded from storage. Returns null if unusable. */
export function parseMap(raw: unknown): MindMap | null {
  if (!raw || typeof raw !== "object") return null;
  const m = raw as Partial<MindMap>;
  if (typeof m.id !== "string" || !Array.isArray(m.nodes) || !Array.isArray(m.edges)) return null;
  const nodes: IdeaNode[] = m.nodes
    .filter((n) => n && typeof n.id === "string" && Number.isFinite(n.x) && Number.isFinite(n.y))
    .map(parseNode);
  const ids = new Set(nodes.map((n) => n.id));
  const looseInk = parseInk(m.ink);
  const edges: Connection[] = m.edges
    .filter((e) => e && typeof e.id === "string" && ids.has(e.from) && ids.has(e.to))
    .map((e) => ({
      id: e.id,
      from: e.from,
      to: e.to,
      label: typeof e.label === "string" ? e.label : "",
      // Lines from version 1 had no arrows, so a missing value means "none".
      arrow: e.arrow === "forward" || e.arrow === "both" ? e.arrow : "none",
      style: e.style === "dashed" || e.style === "dotted" ? e.style : "solid",
      color: (LINE_COLORS as readonly string[]).includes(e.color) ? e.color : "gray",
    }));
  const v = m.viewport;
  const viewport: Viewport =
    v && Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.zoom)
      ? { x: v.x, y: v.y, zoom: clampZoom(v.zoom) }
      : { x: 0, y: 0, zoom: 1 };
  const now = Date.now();
  return {
    version: 1,
    id: m.id,
    title: typeof m.title === "string" && m.title.trim() ? m.title : "Untitled map",
    createdAt: Number.isFinite(m.createdAt) ? (m.createdAt as number) : now,
    updatedAt: Number.isFinite(m.updatedAt) ? (m.updatedAt as number) : now,
    nodes,
    edges,
    viewport,
    ...(typeof m.notebook === "string" && m.notebook.trim() ? { notebook: m.notebook.trim().slice(0, 60) } : {}),
    ...(Array.isArray(m.tags) && cleanTags(m.tags.filter((t) => typeof t === "string")).length
      ? { tags: cleanTags(m.tags.filter((t) => typeof t === "string")) }
      : {}),
    ...(looseInk.length ? { ink: looseInk } : {}),
  };
}

const MAX_INK_POINTS = 200_000;

function parseNode(n: IdeaNode): IdeaNode {
  const out: IdeaNode = { id: n.id, x: n.x, y: n.y, text: typeof n.text === "string" ? n.text : "" };
  if ((NODE_COLORS as readonly string[]).includes(n.color as string) && n.color !== "white") out.color = n.color;
  if (typeof n.note === "string" && n.note.trim()) out.note = n.note;
  if (typeof n.link === "string") {
    const link = cleanLink(n.link);
    if (link) out.link = link;
  }
  if (n.task === "todo" || n.task === "done") out.task = n.task;
  const img = n.image;
  if (
    img && typeof img.src === "string" && /^data:image\/(png|jpeg|webp|gif);base64,/.test(img.src) &&
    Number.isFinite(img.w) && Number.isFinite(img.h) && img.w > 0 && img.h > 0
  ) {
    out.image = { src: img.src, w: img.w, h: img.h };
  }
  if (typeof n.mapLink === "string" && n.mapLink) out.mapLink = n.mapLink;
  const ink = parseInk(n.ink);
  if (ink.length) out.ink = ink;
  return out;
}

function parseInk(raw: unknown): InkStroke[] {
  if (!Array.isArray(raw)) return [];
  let budget = MAX_INK_POINTS;
  return (raw as InkStroke[])
    .filter((s) => s && Array.isArray(s.p) && s.p.length >= 2 && s.p.length % 2 === 0 && s.p.every(Number.isFinite))
    .map((s) => ({
      c: (INK_COLORS as readonly string[]).includes(s.c) ? s.c : "ink",
      w: Number.isFinite(s.w) ? Math.min(30, Math.max(0.5, s.w)) : 3,
      p: s.p,
    }))
    .filter((s) => (budget -= s.p.length) >= 0);
}

/** Is a point inside a closed polygon given as flat [x0, y0, x1, y1, …]? (ray casting) */
export function pointInPolygon(x: number, y: number, poly: number[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 2; i < poly.length; j = i, i += 2) {
    const xi = poly[i], yi = poly[i + 1], xj = poly[j], yj = poly[j + 1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * If a stroke is a closed loop, returns the indexes of the strokes it goes around
 * (most of each stroke's points inside). Otherwise, or if it surrounds nothing, returns [].
 * `closeGap` is how far apart the ends may be, in the same units as the points.
 */
export function strokesInsideLoop(loop: number[], strokes: InkStroke[], closeGap: number): number[] {
  if (loop.length < 16) return [];
  let perimeter = 0;
  for (let i = 2; i < loop.length; i += 2) perimeter += Math.hypot(loop[i] - loop[i - 2], loop[i + 1] - loop[i - 1]);
  const gap = Math.hypot(loop[0] - loop[loop.length - 2], loop[1] - loop[loop.length - 1]);
  if (gap > Math.max(closeGap, perimeter * 0.18) || gap > perimeter * 0.4) return [];
  const out: number[] = [];
  strokes.forEach((s, idx) => {
    let inside = 0;
    for (let i = 0; i < s.p.length; i += 2) if (pointInPolygon(s.p[i], s.p[i + 1], loop)) inside++;
    if (inside / (s.p.length / 2) >= 0.75) out.push(idx);
  });
  return out;
}
