// Two-way sync between this device's maps and a remote folder of map files (a GitHub repo).
// Pure logic over two small interfaces, so it can be tested with in-memory fakes.
//
// For each map we remember (per device) the remote file version we last synced (`sha`) and a
// hash of the content at that moment. Comparing against those tells us who changed what:
//   only this device changed  -> upload        only the remote changed -> download
//   both changed              -> conflict: the newer edit keeps the map, the other version is
//                                saved as a separate "(conflict copy)" map. Nothing is lost.

import { newId, parseMap, type MindMap } from "./model.js";

export interface RemoteStore {
  /** Map id -> version (sha) of every map file in the remote. */
  list(): Promise<Map<string, string>>;
  get(id: string): Promise<string>;
  /** Creates (sha = null) or updates a file; returns the new sha. */
  put(id: string, text: string, sha: string | null, message: string): Promise<string>;
  remove(id: string, sha: string, message: string): Promise<void>;
}

export interface SyncMeta {
  sha: string;
  hash: string;
}

export interface LocalStore {
  listMaps(): MindMap[];
  saveMap(map: MindMap): void;
  deleteMap(id: string): void;
  getMeta(id: string): SyncMeta | null;
  setMeta(id: string, meta: SyncMeta | null): void;
  /** Maps deleted on this device since the last sync: id -> sha they had. */
  tombstones(): Map<string, string>;
  clearTombstone(id: string): void;
}

export interface SyncResult {
  uploaded: number;
  downloaded: number;
  deletedRemote: number;
  deletedLocal: number;
  conflicts: number;
  errors: string[];
}

/** Ids become file names, so only allow safe characters. */
const SAFE_ID = /^[A-Za-z0-9_-]{1,100}$/;

/** The text stored remotely. Excludes the viewport, which is per device. */
export function serializeForSync(map: MindMap): string {
  // parseMap rebuilds every object with a fixed field order, so equal maps give equal text.
  const { viewport, ...synced } = parseMap(map) ?? map;
  void viewport;
  return JSON.stringify(synced, null, 2) + "\n";
}

/** Fast 53-bit string hash (cyrb53). Used only to detect changes, not for security. */
export function hashText(s: string): string {
  let h1 = 0xdeadbeef ^ s.length, h2 = 0x41c6ce57 ^ s.length;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

const hashMap = (m: MindMap) => hashText(serializeForSync(m));

export async function sync(local: LocalStore, remote: RemoteStore): Promise<SyncResult> {
  const result: SyncResult = { uploaded: 0, downloaded: 0, deletedRemote: 0, deletedLocal: 0, conflicts: 0, errors: [] };
  const remoteFiles = await remote.list();
  const tombstones = local.tombstones();
  const seenRemote = new Set<string>();

  const parseRemote = (id: string, text: string): MindMap => {
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      throw new Error("the file in the repository isn't valid JSON");
    }
    const map = parseMap(raw);
    if (!map) throw new Error("the file in the repository isn't a mind map");
    map.id = id; // the file name is the source of truth
    return map;
  };

  const upload = async (map: MindMap, sha: string | null, verb: string) => {
    const newSha = await remote.put(map.id, serializeForSync(map), sha, `${verb} "${map.title}"`);
    local.setMeta(map.id, { sha: newSha, hash: hashMap(map) });
  };

  const saveDownloaded = (map: MindMap, sha: string, keepViewportOf?: MindMap) => {
    if (keepViewportOf) map.viewport = keepViewportOf.viewport;
    local.saveMap(map);
    local.setMeta(map.id, { sha, hash: hashMap(map) });
  };

  /** Both sides changed: the newer edit keeps the map; the older becomes a "(conflict copy)". */
  const resolveConflict = async (mine: MindMap, theirs: MindMap, theirSha: string) => {
    const mineIsNewer = mine.updatedAt >= theirs.updatedAt;
    const older = mineIsNewer ? theirs : mine;
    const copy: MindMap = { ...older, id: newId(), title: `${older.title} (conflict copy)`, viewport: mine.viewport };
    local.saveMap(copy);
    await upload(copy, null, "Save conflict copy of");
    if (mineIsNewer) await upload(mine, theirSha, "Update");
    else saveDownloaded(theirs, theirSha, mine);
    result.conflicts++;
  };

  for (let map of local.listMaps()) {
    try {
      if (!SAFE_ID.test(map.id)) {
        // e.g. an imported file with an odd id: give it a safe one before it becomes a file name.
        local.deleteMap(map.id);
        local.setMeta(map.id, null);
        map = { ...map, id: newId() };
        local.saveMap(map);
      }
      const meta = local.getMeta(map.id);
      const remoteSha = remoteFiles.get(map.id);
      seenRemote.add(map.id);
      const hash = hashMap(map);

      if (remoteSha === undefined) {
        if (meta && meta.hash === hash) {
          // It was synced before and is gone remotely: another device deleted it.
          local.deleteMap(map.id);
          local.setMeta(map.id, null);
          result.deletedLocal++;
        } else {
          // New here, or deleted elsewhere but edited here (keep the edits).
          await upload(map, null, meta ? "Restore" : "Add");
          result.uploaded++;
        }
        continue;
      }

      if (!meta) {
        // Exists on both sides but never synced from this device (e.g. imported on both).
        const theirs = parseRemote(map.id, await remote.get(map.id));
        if (hashMap(theirs) === hash) local.setMeta(map.id, { sha: remoteSha, hash });
        else await resolveConflict(map, theirs, remoteSha);
        continue;
      }

      const remoteChanged = remoteSha !== meta.sha;
      const localChanged = hash !== meta.hash;
      if (!remoteChanged && !localChanged) continue;
      if (!remoteChanged) {
        await upload(map, remoteSha, "Update");
        result.uploaded++;
        continue;
      }
      const theirs = parseRemote(map.id, await remote.get(map.id));
      if (!localChanged) {
        saveDownloaded(theirs, remoteSha, map);
        result.downloaded++;
      } else if (hashMap(theirs) === hash) {
        local.setMeta(map.id, { sha: remoteSha, hash }); // both made the same change
      } else {
        await resolveConflict(map, theirs, remoteSha);
      }
    } catch (err) {
      result.errors.push(`"${map.title}": ${errorText(err)}`);
    }
  }

  // Remote files with no map on this device: new from another device, or deleted here.
  for (const [id, sha] of remoteFiles) {
    if (seenRemote.has(id) || !SAFE_ID.test(id)) continue;
    try {
      const deletedSha = tombstones.get(id);
      if (deletedSha === sha) {
        await remote.remove(id, sha, "Delete map");
        result.deletedRemote++;
      } else {
        // New elsewhere, or deleted here but edited elsewhere since (keep those edits).
        saveDownloaded(parseRemote(id, await remote.get(id)), sha);
        result.downloaded++;
      }
      local.clearTombstone(id);
    } catch (err) {
      result.errors.push(`file ${id}.json: ${errorText(err)}`);
    }
  }
  // Deletions of maps that are already gone remotely are complete.
  for (const id of tombstones.keys()) if (!remoteFiles.has(id)) local.clearTombstone(id);

  return result;
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
