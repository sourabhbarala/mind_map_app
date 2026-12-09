// Draws a whole map onto a canvas, for PNG and PDF export. Looks like the screen:
// same colours, connection geometry, arrows, line styles, and labels.

import {
  edgeGeometry,
  INK_COLOR_VALUES,
  inkBounds,
  LINE_COLOR_VALUES,
  NODE_COLOR_VALUES,
  strokePath,
  type Box,
  type IdeaNode,
  type LineStyle,
  type MindMap,
  type Point,
} from "./model.js";

const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
const C = { paper: "#faf8f3", card: "#ffffff", border: "#e3ded2", ink: "#2b2a27", muted: "#7a766c" };
const MARGIN = 48;
const NODE_PAD_X = 14;
const NODE_PAD_Y = 10;
const NODE_BORDER = 1.5;
const GAP = 6; // between image / ink / text inside an idea
const CHECK = 18;
const CHECK_GAP = 7;
const IMAGE_MAX = 220;
const INK_PAD = 2;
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

interface NodeLayout {
  node: IdeaNode;
  box: Box;
  lines: string[];
  image?: { el: HTMLImageElement; w: number; h: number };
  ink?: { minX: number; minY: number; w: number; h: number };
}

/** Decodes every idea image first, so drawing can be synchronous. Broken images are skipped. */
async function loadImages(map: MindMap): Promise<Map<string, HTMLImageElement>> {
  const out = new Map<string, HTMLImageElement>();
  await Promise.all(
    map.nodes.map(async (n) => {
      if (!n.image) return;
      const img = new Image();
      img.src = n.image.src;
      try {
        await img.decode();
        out.set(n.id, img);
      } catch {
        /* skip */
      }
    }),
  );
  return out;
}

export async function renderMapToCanvas(map: MindMap, sizeOf: SizeOf, preferredScale = 2): Promise<HTMLCanvasElement> {
  const images = await loadImages(map);
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d")!;

  // 1. Measure ideas (use on-screen sizes when we have them, so lines meet borders exactly).
  //    Inside an idea, top to bottom: image, handwriting, then checkbox + text (as on screen).
  ctx.font = `${NODE_FONT}px ${FONT}`;
  const nodeLayout = new Map<string, NodeLayout>();
  for (const n of map.nodes) {
    const screen = sizeOf(n.id);
    const checkW = n.task ? CHECK + CHECK_GAP : 0;
    // On-screen widths are rounded to whole pixels, so allow a little slack before wrapping.
    const maxText = (screen ? screen.w : 260) - NODE_PAD_X * 2 - NODE_BORDER * 2 - checkW + 4;
    const lines = n.text.trim() ? wrapText(ctx, n.text, Math.max(20, maxText)) : [];
    const parts: number[] = [];
    let contentW = 0;
    const layout: NodeLayout = { node: n, box: { x: n.x, y: n.y, w: 0, h: 0 }, lines };
    const img = images.get(n.id);
    if (img && n.image) {
      const w = Math.min(IMAGE_MAX, n.image.w);
      layout.image = { el: img, w, h: Math.round((n.image.h * w) / n.image.w) };
      parts.push(layout.image.h);
      contentW = Math.max(contentW, w);
    }
    const inkB = n.ink?.length ? inkBounds(n.ink) : null;
    if (inkB) {
      const b = inkB;
      layout.ink = { minX: b.minX - INK_PAD, minY: b.minY - INK_PAD, w: b.maxX - b.minX + INK_PAD * 2, h: b.maxY - b.minY + INK_PAD * 2 };
      parts.push(layout.ink.h);
      contentW = Math.max(contentW, layout.ink.w);
    }
    if (lines.length || n.task) {
      parts.push(Math.max(lines.length * NODE_LINE, n.task ? CHECK + 1 : 0));
      contentW = Math.max(contentW, checkW + Math.max(0, ...lines.map((l) => ctx.measureText(l).width)));
    }
    if (n.note || n.link || n.mapLink) parts.push(18);
    if (!parts.length) parts.push(NODE_LINE);
    const contentH = parts.reduce((a, b) => a + b, 0) + GAP * (parts.length - 1);
    layout.box.w = screen?.w ?? Math.max(70, contentW + NODE_PAD_X * 2 + NODE_BORDER * 2);
    layout.box.h = screen?.h ?? contentH + NODE_PAD_Y * 2 + NODE_BORDER * 2;
    nodeLayout.set(n.id, layout);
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
  const loose = map.ink?.length ? inkBounds(map.ink) : null;
  if (loose) {
    const pad = 8;
    boxes.push({ x: (loose.minX + loose.maxX) / 2, y: (loose.minY + loose.maxY) / 2, w: loose.maxX - loose.minX + pad * 2, h: loose.maxY - loose.minY + pad * 2 });
  }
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

  for (const l of nodeLayout.values()) drawNode(ctx, l);
  // Loose drawings sit on top, as on screen.
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const st of map.ink ?? []) {
    ctx.strokeStyle = INK_COLOR_VALUES[st.c];
    ctx.lineWidth = st.w;
    ctx.stroke(new Path2D(strokePath(st.p)));
  }
  return canvas;
}

/** Small pills along the bottom of an idea, as on screen: note, web link, link to a map. */
function drawBadges(ctx: CanvasRenderingContext2D, l: NodeLayout): void {
  const n = l.node;
  const labels = [n.note ? "📝" : "", n.link ? "🔗" : "", n.mapLink ? "↗ map" : ""].filter(Boolean);
  if (!labels.length) return;
  const b = l.box;
  ctx.font = `12px ${FONT}`;
  const widths = labels.map((t) => ctx.measureText(t).width + 12);
  const total = widths.reduce((a, w) => a + w, 0) + 4 * (labels.length - 1);
  let x = b.x - total / 2;
  const y = b.y + b.h / 2 - NODE_BORDER - NODE_PAD_Y - 18;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  labels.forEach((t, i) => {
    roundRect(ctx, x, y, widths[i], 18, 9);
    ctx.fillStyle = C.paper;
    ctx.fill();
    ctx.strokeStyle = C.border;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = t.startsWith("↗") ? "#4c6ef5" : C.ink;
    ctx.fillText(t, x + widths[i] / 2, y + 9.5);
    x += widths[i] + 4;
  });
}

function drawNode(ctx: CanvasRenderingContext2D, l: NodeLayout): void {
  const { box: b, lines, node: n } = l;
  // Handwriting on its own is drawn like ink on paper, without a card (as on screen).
  const bare = !!l.ink && !lines.length && !n.task && !l.image && !n.color;
  if (!bare) {
    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,0.06)";
    ctx.shadowBlur = 3;
    ctx.shadowOffsetY = 1;
    ctx.fillStyle = n.color ? NODE_COLOR_VALUES[n.color] : C.card;
    roundRect(ctx, b.x - b.w / 2, b.y - b.h / 2, b.w, b.h, 10);
    ctx.fill();
    ctx.restore();
    ctx.strokeStyle = C.border;
    ctx.lineWidth = NODE_BORDER;
    roundRect(ctx, b.x - b.w / 2 + 0.75, b.y - b.h / 2 + 0.75, b.w - 1.5, b.h - 1.5, 9.5);
    ctx.stroke();
  }
  drawBadges(ctx, l);

  let y = b.y - b.h / 2 + NODE_BORDER + NODE_PAD_Y;
  if (l.image) {
    const { el, w, h } = l.image;
    ctx.save();
    roundRect(ctx, b.x - w / 2, y, w, h, 6);
    ctx.clip();
    ctx.drawImage(el, b.x - w / 2, y, w, h);
    ctx.restore();
    y += h + GAP;
  }
  if (l.ink && n.ink) {
    const ink = l.ink;
    ctx.save();
    ctx.translate(b.x - ink.w / 2 - ink.minX, y - ink.minY);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (const s of n.ink) {
      ctx.strokeStyle = INK_COLOR_VALUES[s.c];
      ctx.lineWidth = s.w;
      ctx.stroke(new Path2D(strokePath(s.p)));
    }
    ctx.restore();
    y += ink.h + GAP;
  }
  if (!lines.length && !n.task) return;

  ctx.font = `${NODE_FONT}px ${FONT}`;
  const textW = Math.max(0, ...lines.map((t) => ctx.measureText(t).width));
  const rowW = (n.task ? CHECK + (lines.length ? CHECK_GAP : 0) : 0) + textW;
  let x = b.x - rowW / 2;
  if (n.task) {
    const done = n.task === "done";
    roundRect(ctx, x + 1, y + 2, CHECK - 2, CHECK - 2, 4);
    ctx.lineWidth = 2;
    ctx.strokeStyle = done ? "#4c6ef5" : C.muted;
    if (done) {
      ctx.fillStyle = "#4c6ef5";
      ctx.fill();
    }
    ctx.stroke();
    if (done) {
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 2.5;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      ctx.moveTo(x + 5, y + 10.5);
      ctx.lineTo(x + 8, y + 13.5);
      ctx.lineTo(x + 13.5, y + 6.5);
      ctx.stroke();
    }
    x += CHECK + CHECK_GAP;
  }
  if (!lines.length) return;
  ctx.fillStyle = n.task === "done" ? C.muted : C.ink;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  lines.forEach((t, i) => {
    const ty = y + NODE_LINE / 2 + i * NODE_LINE;
    const lx = x + (textW - ctx.measureText(t).width) / 2;
    ctx.fillText(t, lx, ty);
    if (n.task === "done") ctx.fillRect(lx, ty, ctx.measureText(t).width, 1.2);
  });
  ctx.textAlign = "center";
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
