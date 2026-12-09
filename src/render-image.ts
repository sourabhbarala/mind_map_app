// Draws a whole map onto a canvas, for PNG and PDF export. Looks like the screen:
// same colours, connection geometry, arrows, line styles, and labels.

import { edgeGeometry, LINE_COLOR_VALUES, type Box, type LineStyle, type MindMap, type Point } from "./model.js";

const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
const C = { paper: "#faf8f3", card: "#ffffff", border: "#e3ded2", ink: "#2b2a27", muted: "#7a766c" };
const MARGIN = 48;
const NODE_PAD_X = 14;
const NODE_FONT = 15;
const NODE_LINE = 21;
const LABEL_FONT = 13;
const LABEL_LINE = 17.5;
/** Browsers (iPad Safari especially) refuse canvases above roughly 16 million pixels. */
const MAX_PIXELS = 16_000_000;
const MAX_SIDE = 8000;

export type SizeOf = (id: string) => { w: number; h: number } | undefined;

interface LabelBox extends Box {
  lines: string[];
  color: string;
}

export function renderMapToCanvas(map: MindMap, sizeOf: SizeOf, preferredScale = 2): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d")!;

  // 1. Measure ideas (use on-screen sizes when we have them, so lines meet borders exactly).
  ctx.font = `${NODE_FONT}px ${FONT}`;
  const nodeLayout = new Map<string, { box: Box; lines: string[] }>();
  for (const n of map.nodes) {
    const screen = sizeOf(n.id);
    // On-screen widths are rounded to whole pixels, so allow a little slack before wrapping.
    const maxText = (screen ? screen.w : 260) - NODE_PAD_X * 2 - 3 + 4;
    const lines = wrapText(ctx, n.text || " ", Math.max(20, maxText));
    const w = screen?.w ?? Math.max(70, Math.max(...lines.map((l) => ctx.measureText(l).width)) + NODE_PAD_X * 2 + 3);
    const h = screen?.h ?? lines.length * NODE_LINE + 23;
    nodeLayout.set(n.id, { box: { x: n.x, y: n.y, w, h }, lines });
  }

  // 2. Connections and their labels.
  ctx.font = `italic ${LABEL_FONT}px ${FONT}`;
  const edgeLayout = map.edges.flatMap((e) => {
    const a = nodeLayout.get(e.from);
    const b = nodeLayout.get(e.to);
    if (!a || !b) return [];
    const geo = edgeGeometry(a.box, b.box, e.arrow);
    let label: LabelBox | null = null;
    if (e.label.trim()) {
      const lines = wrapText(ctx, e.label.trim(), 184);
      const w = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 18;
      label = { x: geo.mid.x, y: geo.mid.y, w, h: lines.length * LABEL_LINE + 6, lines, color: e.color === "gray" ? C.muted : LINE_COLOR_VALUES[e.color] };
    }
    return [{ geo, label, style: e.style, color: LINE_COLOR_VALUES[e.color] }];
  });

  // 3. Bounds of everything, plus room for the title.
  const boxes: Box[] = [...[...nodeLayout.values()].map((l) => l.box), ...edgeLayout.flatMap((e) => (e.label ? [e.label] : []))];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const b of boxes) {
    minX = Math.min(minX, b.x - b.w / 2);
    maxX = Math.max(maxX, b.x + b.w / 2);
    minY = Math.min(minY, b.y - b.h / 2);
    maxY = Math.max(maxY, b.y + b.h / 2);
  }
  if (!Number.isFinite(minX)) [minX, minY, maxX, maxY] = [0, 0, 300, 100];
  ctx.font = `600 22px ${FONT}`;
  const titleW = ctx.measureText(map.title).width;
  const titleH = 44;
  const width = Math.max(maxX - minX, titleW) + MARGIN * 2;
  const height = maxY - minY + MARGIN * 2 + titleH;

  let scale = preferredScale;
  scale = Math.min(scale, MAX_SIDE / width, MAX_SIDE / height, Math.sqrt(MAX_PIXELS / (width * height)));
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));

  // 4. Draw. World point (minX, minY) lands at (MARGIN, MARGIN + titleH).
  // Paint every pixel first: an unpainted edge row shows up as a grey line in JPEG/PDF.
  ctx.fillStyle = C.paper;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.scale(scale, scale);
  ctx.fillStyle = C.ink;
  ctx.font = `600 22px ${FONT}`;
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  ctx.fillText(map.title, MARGIN, MARGIN + 6);
  ctx.translate(MARGIN - minX, MARGIN + titleH - minY);

  for (const e of edgeLayout) {
    ctx.strokeStyle = e.color;
    ctx.fillStyle = e.color;
    ctx.lineWidth = 2;
    ctx.lineCap = "round";
    ctx.setLineDash(dashFor(e.style));
    ctx.beginPath();
    ctx.moveTo(e.geo.lineStart.x, e.geo.lineStart.y);
    ctx.lineTo(e.geo.lineEnd.x, e.geo.lineEnd.y);
    ctx.stroke();
    ctx.setLineDash([]);
    for (const head of e.geo.heads) fillPolygon(ctx, head);
  }

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const e of edgeLayout) {
    const l = e.label;
    if (!l) continue;
    ctx.fillStyle = C.paper;
    roundRect(ctx, l.x - l.w / 2, l.y - l.h / 2, l.w, l.h, 6);
    ctx.fill();
    ctx.fillStyle = l.color;
    ctx.font = `italic ${LABEL_FONT}px ${FONT}`;
    drawLines(ctx, l.lines, l.x, l.y, LABEL_LINE);
  }

  for (const { box: b, lines } of nodeLayout.values()) {
    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,0.06)";
    ctx.shadowBlur = 3;
    ctx.shadowOffsetY = 1;
    ctx.fillStyle = C.card;
    roundRect(ctx, b.x - b.w / 2, b.y - b.h / 2, b.w, b.h, 10);
    ctx.fill();
    ctx.restore();
    ctx.strokeStyle = C.border;
    ctx.lineWidth = 1.5;
    roundRect(ctx, b.x - b.w / 2 + 0.75, b.y - b.h / 2 + 0.75, b.w - 1.5, b.h - 1.5, 9.5);
    ctx.stroke();
    ctx.fillStyle = C.ink;
    ctx.font = `${NODE_FONT}px ${FONT}`;
    drawLines(ctx, lines, b.x, b.y, NODE_LINE);
  }
  return canvas;
}

export function dashFor(style: LineStyle): number[] {
  if (style === "dashed") return [8, 6];
  if (style === "dotted") return [0.1, 6];
  return [];
}

function drawLines(ctx: CanvasRenderingContext2D, lines: string[], cx: number, cy: number, lineH: number): void {
  const top = cy - ((lines.length - 1) * lineH) / 2;
  lines.forEach((line, i) => ctx.fillText(line, cx, top + i * lineH));
}

function fillPolygon(ctx: CanvasRenderingContext2D, pts: Point[]): void {
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (const p of pts.slice(1)) ctx.lineTo(p.x, p.y);
  ctx.closePath();
  ctx.fill();
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  r = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Word-wraps text to a pixel width (breaking very long words), keeping explicit line breaks. */
export function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const out: string[] = [];
  for (const para of text.split("\n")) {
    let line = "";
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const attempt = line ? `${line} ${word}` : word;
      if (ctx.measureText(attempt).width <= maxWidth) {
        line = attempt;
        continue;
      }
      if (line) out.push(line);
      line = "";
      // A single word too long for the line: break it across lines.
      let piece = "";
      for (const ch of word) {
        if (piece && ctx.measureText(piece + ch).width > maxWidth) {
          out.push(piece);
          piece = "";
        }
        piece += ch;
      }
      line = piece;
    }
    out.push(line);
  }
  return out;
}
