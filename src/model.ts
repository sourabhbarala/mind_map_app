// Core data model for a mind map. Pure logic: no DOM access, so it can be unit-tested in Node.

export interface IdeaNode {
  id: string;
  /** Centre of the idea, in world coordinates. */
  x: number;
  y: number;
  text: string;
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
}

/** Just the editable content of a map: what undo/redo snapshots. */
export interface MapContent {
  nodes: IdeaNode[];
  edges: Connection[];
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

export function cloneContent(c: MapContent): MapContent {
  return {
    nodes: c.nodes.map((n) => ({ ...n })),
    edges: c.edges.map((e) => ({ ...e })),
  };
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
    .map((n) => ({ id: n.id, x: n.x, y: n.y, text: typeof n.text === "string" ? n.text : "" }));
  const ids = new Set(nodes.map((n) => n.id));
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
  };
}
