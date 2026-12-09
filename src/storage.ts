// Local persistence in the browser's localStorage. Each map is one JSON document,
// the same shape that later versions will sync to GitHub as files.

import { parseMap, type MindMap } from "./model.js";
import type { LocalStore, SyncMeta } from "./sync.js";
import type { GitHubSettings } from "./github.js";

const PREFIX = "mindmap:map:";

export interface MapSummary {
  id: string;
  title: string;
  updatedAt: number;
  nodeCount: number;
  notebook?: string;
  tags: string[];
}

export function listMaps(): MapSummary[] {
  const out: MapSummary[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key || !key.startsWith(PREFIX)) continue;
    const map = loadMap(key.slice(PREFIX.length));
    if (map) {
      out.push({ id: map.id, title: map.title, updatedAt: map.updatedAt, nodeCount: map.nodes.length, notebook: map.notebook, tags: map.tags ?? [] });
    }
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

// ---------------------------------------------------------------- sync bookkeeping

const META_PREFIX = "mindmap:sync:meta:";
const TOMBSTONES = "mindmap:sync:deleted";
const SETTINGS = "mindmap:settings:github";
const LAST_SYNC = "mindmap:sync:last";

export function loadAllMaps(): MindMap[] {
  return listMaps()
    .map((s) => loadMap(s.id))
    .filter((m): m is MindMap => m !== null);
}

function readJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export function getSyncMeta(id: string): SyncMeta | null {
  return readJson<SyncMeta>(META_PREFIX + id);
}

export function setSyncMeta(id: string, meta: SyncMeta | null): void {
  if (meta) localStorage.setItem(META_PREFIX + id, JSON.stringify(meta));
  else localStorage.removeItem(META_PREFIX + id);
}

export function getTombstones(): Map<string, string> {
  return new Map(Object.entries(readJson<Record<string, string>>(TOMBSTONES) ?? {}));
}

function writeTombstones(t: Map<string, string>): void {
  localStorage.setItem(TOMBSTONES, JSON.stringify(Object.fromEntries(t)));
}

export function clearTombstone(id: string): void {
  const t = getTombstones();
  if (t.delete(id)) writeTombstones(t);
}

/** Deletes a map the user chose to delete, remembering it so sync removes it remotely too. */
export function deleteMapByUser(id: string): void {
  const meta = getSyncMeta(id);
  if (meta) {
    const t = getTombstones();
    t.set(id, meta.sha);
    writeTombstones(t);
    setSyncMeta(id, null);
  }
  deleteMap(id);
}

export function getGitHubSettings(): GitHubSettings | null {
  return readJson<GitHubSettings>(SETTINGS);
}

export function setGitHubSettings(s: GitHubSettings | null): void {
  if (s) localStorage.setItem(SETTINGS, JSON.stringify(s));
  else localStorage.removeItem(SETTINGS);
}

export function getLastSync(): number | null {
  return readJson<number>(LAST_SYNC);
}

export function setLastSync(t: number): void {
  localStorage.setItem(LAST_SYNC, JSON.stringify(t));
}

/** Forgets all sync state (used when disconnecting, or connecting to a different repository). */
export function resetSyncState(): void {
  for (let i = localStorage.length - 1; i >= 0; i--) {
    const k = localStorage.key(i);
    if (k && k.startsWith(META_PREFIX)) localStorage.removeItem(k);
  }
  localStorage.removeItem(TOMBSTONES);
  localStorage.removeItem(LAST_SYNC);
}

export const browserLocalStore: LocalStore = {
  listMaps: loadAllMaps,
  saveMap: (m) => {
    if (!saveMap(m)) throw new Error("this device's storage is full");
  },
  deleteMap,
  getMeta: getSyncMeta,
  setMeta: setSyncMeta,
  tombstones: getTombstones,
  clearTombstone,
};
