// Text search within a map and across maps. Case- and accent-insensitive; with several words,
// a field matches when it contains all of them (in any order).

import type { MindMap } from "./model.js";

export type HitField = "text" | "note" | "label" | "title" | "tag" | "notebook";

export interface Hit {
  /** The idea or connection the hit is in (absent for map-level hits: title, tag, notebook). */
  kind: "node" | "edge" | "map";
  id: string;
  field: HitField;
  snippet: Snippet;
}

export interface Snippet {
  before: string;
  match: string;
  after: string;
}

/** Lower-case and strip accents, keeping the string the same length index-for-index where possible. */
export function fold(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

function terms(query: string): string[] {
  return fold(query).split(/\s+/).filter(Boolean);
}

/**
 * Returns a short excerpt around the first matching term, or null if the text doesn't contain
 * every term. Matching works on the folded text; the excerpt keeps the original characters.
 */
export function matchText(text: string, query: string, radius = 36): Snippet | null {
  const ts = terms(query);
  if (!ts.length || !text) return null;
  // Fold character by character so indices map back to the original text.
  const chars = [...text];
  const folded = chars.map(fold);
  const flat = folded.join("");
  if (!ts.every((t) => flat.includes(t))) return null;
  // Map each folded-string index back to an original character index.
  const owner: number[] = [];
  folded.forEach((f, i) => {
    for (let k = 0; k < f.length; k++) owner.push(i);
  });
  const at = flat.indexOf(ts[0]);
  const start = owner[at];
  const end = owner[at + ts[0].length - 1] + 1;
  const from = Math.max(0, start - radius);
  const to = Math.min(chars.length, end + radius);
  const clean = (s: string) => s.replace(/\s+/g, " ");
  return {
    before: (from > 0 ? "…" : "") + clean(chars.slice(from, start).join("")),
    match: chars.slice(start, end).join(""),
    after: clean(chars.slice(end, to).join("")) + (to < chars.length ? "…" : ""),
  };
}

function readingOrder(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.abs(a.y - b.y) > 20 ? a.y - b.y : a.x - b.x;
}

/** All matches inside one map: idea text, idea notes, and connection labels, in reading order. */
export function searchMap(map: MindMap, query: string): Hit[] {
  if (!terms(query).length) return [];
  const hits: Hit[] = [];
  const byId = new Map(map.nodes.map((n) => [n.id, n]));
  const positioned: Array<{ x: number; y: number; hit: Hit }> = [];
  for (const n of map.nodes) {
    const t = matchText(n.text, query);
    if (t) positioned.push({ x: n.x, y: n.y, hit: { kind: "node", id: n.id, field: "text", snippet: t } });
    else {
      const note = n.note ? matchText(n.note, query) : null;
      if (note) positioned.push({ x: n.x, y: n.y, hit: { kind: "node", id: n.id, field: "note", snippet: note } });
    }
  }
  for (const e of map.edges) {
    const t = matchText(e.label, query);
    const a = byId.get(e.from), b = byId.get(e.to);
    if (t && a && b) positioned.push({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, hit: { kind: "edge", id: e.id, field: "label", snippet: t } });
  }
  positioned.sort(readingOrder);
  for (const p of positioned) hits.push(p.hit);
  return hits;
}

export interface MapResult {
  map: MindMap;
  hits: Hit[];
}

/** Search every map: map title, notebook and tags first, then contents. Best matches first. */
export function searchAll(maps: MindMap[], query: string): MapResult[] {
  const out: MapResult[] = [];
  for (const map of maps) {
    const hits: Hit[] = [];
    const title = matchText(map.title, query);
    if (title) hits.push({ kind: "map", id: map.id, field: "title", snippet: title });
    if (map.notebook) {
      const nb = matchText(map.notebook, query);
      if (nb) hits.push({ kind: "map", id: map.id, field: "notebook", snippet: nb });
    }
    for (const tag of map.tags ?? []) {
      const t = matchText(tag, query);
      if (t) hits.push({ kind: "map", id: map.id, field: "tag", snippet: t });
    }
    hits.push(...searchMap(map, query));
    if (hits.length) out.push({ map, hits });
  }
  // Title matches first, then by number of hits, then most recently edited.
  const titleHit = (r: MapResult) => (r.hits.some((h) => h.field === "title") ? 1 : 0);
  return out.sort((a, b) => titleHit(b) - titleHit(a) || b.hits.length - a.hits.length || b.map.updatedAt - a.map.updatedAt);
}
