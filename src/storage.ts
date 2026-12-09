// Local persistence in the browser's localStorage. Each map is one JSON document,
// the same shape that later versions will sync to GitHub as files.

import { parseMap, type MindMap } from "./model.js";

const PREFIX = "mindmap:map:";

export interface MapSummary {
  id: string;
  title: string;
  updatedAt: number;
  nodeCount: number;
}

export function listMaps(): MapSummary[] {
  const out: MapSummary[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key || !key.startsWith(PREFIX)) continue;
    const map = loadMap(key.slice(PREFIX.length));
    if (map) out.push({ id: map.id, title: map.title, updatedAt: map.updatedAt, nodeCount: map.nodes.length });
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt);
}

export function loadMap(id: string): MindMap | null {
  const raw = localStorage.getItem(PREFIX + id);
  if (!raw) return null;
  try {
    return parseMap(JSON.parse(raw));
  } catch {
    return null;
  }
}

/** Returns false if the browser refused to store it (e.g. storage full). */
export function saveMap(map: MindMap): boolean {
  try {
    localStorage.setItem(PREFIX + map.id, JSON.stringify(map));
    return true;
  } catch {
    return false;
  }
}

export function deleteMap(id: string): void {
  localStorage.removeItem(PREFIX + id);
}

/** Ask the browser not to evict our data under storage pressure (important on iPad Safari). */
export function requestPersistentStorage(): void {
  navigator.storage?.persist?.().catch(() => {});
}
