// Simulates two devices (PC and iPad) syncing through one fake GitHub repository.
import { test } from "node:test";
import assert from "node:assert/strict";
import { addEdge, addNode, createMap } from "../app/js/model.js";
import { sync, serializeForSync } from "../app/js/sync.js";
import { GitHubRemote, parseRepo, utf8ToBase64 } from "../app/js/github.js";

class FakeRemote {
  files = new Map(); // id -> { text, sha }
  n = 0;
  calls = [];
  async list() {
    return new Map([...this.files].map(([id, f]) => [id, f.sha]));
  }
  async get(id) {
    this.calls.push("get " + id);
    const f = this.files.get(id);
    if (!f) throw new Error("404");
    return f.text;
  }
  async put(id, text, sha) {
    this.calls.push("put " + id);
    const cur = this.files.get(id);
    if ((cur?.sha ?? null) !== sha) throw new Error("409 sha mismatch");
    const newSha = "sha" + ++this.n;
    this.files.set(id, { text, sha: newSha });
    return newSha;
  }
  async remove(id, sha) {
    this.calls.push("remove " + id);
    if (this.files.get(id)?.sha !== sha) throw new Error("409 sha mismatch");
    this.files.delete(id);
  }
}

class Device {
  maps = new Map();
  meta = new Map();
  tombs = new Map();
  listMaps() { return [...this.maps.values()].map((m) => structuredClone(m)); }
  saveMap(m) { this.maps.set(m.id, structuredClone(m)); }
  deleteMap(id) { this.maps.delete(id); }
  getMeta(id) { return this.meta.get(id) ?? null; }
  setMeta(id, m) { m ? this.meta.set(id, m) : this.meta.delete(id); }
  tombstones() { return new Map(this.tombs); }
  clearTombstone(id) { this.tombs.delete(id); }
  /** What the app does when the user deletes a map. */
  userDelete(id) {
    const m = this.meta.get(id);
    if (m) { this.tombs.set(id, m.sha); this.meta.delete(id); }
    this.maps.delete(id);
  }
  /** Simulates the user editing a map. */
  edit(id, fn, at) {
    const m = this.maps.get(id);
    fn(m);
    m.updatedAt = at;
  }
  titles() { return [...this.maps.values()].map((m) => m.title).sort(); }
}

function makeMap(title, at = 1000) {
  const m = createMap(title);
  const a = addNode(m, 0, 0, "Idea");
  const b = addNode(m, 200, 0, "Other ✓ ünïcödé");
  addEdge(m, a.id, b.id, "relates");
  m.updatedAt = at;
  return m;
}

const nothing = { uploaded: 0, downloaded: 0, deletedRemote: 0, deletedLocal: 0, conflicts: 0, errors: [] };

test("first sync uploads; second device downloads; repeat syncs do nothing", async () => {
  const gh = new FakeRemote(), pc = new Device(), ipad = new Device();
  const m = makeMap("Ideas");
  pc.saveMap(m);
  assert.equal((await sync(pc, gh)).uploaded, 1);
  assert.equal(gh.files.get(m.id).text, serializeForSync(m));

  assert.equal((await sync(ipad, gh)).downloaded, 1);
  assert.deepEqual(ipad.maps.get(m.id).nodes, m.nodes);

  gh.calls = [];
  assert.deepEqual(await sync(pc, gh), nothing);
  assert.deepEqual(await sync(ipad, gh), nothing);
  assert.deepEqual(gh.calls, [], "an idle sync only lists files");
});

test("edits flow both ways", async () => {
  const gh = new FakeRemote(), pc = new Device(), ipad = new Device();
  const m = makeMap("Ideas");
  pc.saveMap(m);
  await sync(pc, gh);
  await sync(ipad, gh);

  ipad.edit(m.id, (x) => (x.nodes[0].text = "Changed on iPad"), 2000);
  assert.equal((await sync(ipad, gh)).uploaded, 1);
  assert.equal((await sync(pc, gh)).downloaded, 1);
  assert.equal(pc.maps.get(m.id).nodes[0].text, "Changed on iPad");

  pc.edit(m.id, (x) => (x.title = "Renamed on PC"), 3000);
  await sync(pc, gh);
  await sync(ipad, gh);
  assert.equal(ipad.maps.get(m.id).title, "Renamed on PC");
});

test("zoom/scroll position is per device and never causes an upload", async () => {
  const gh = new FakeRemote(), pc = new Device(), ipad = new Device();
  const m = makeMap("Ideas");
  pc.saveMap(m);
  await sync(pc, gh);
  await sync(ipad, gh);
  ipad.maps.get(m.id).viewport = { x: 5, y: 6, zoom: 2 };
  assert.deepEqual(await sync(ipad, gh), nothing);

  pc.edit(m.id, (x) => (x.nodes[0].text = "new"), 2000);
  await sync(pc, gh);
  await sync(ipad, gh);
  assert.deepEqual(ipad.maps.get(m.id).viewport, { x: 5, y: 6, zoom: 2 }, "download keeps the iPad's view");
});

test("conflict: both edited; newer keeps the map, older saved as a conflict copy on both devices", async () => {
  const gh = new FakeRemote(), pc = new Device(), ipad = new Device();
  const m = makeMap("Plan");
  pc.saveMap(m);
  await sync(pc, gh);
  await sync(ipad, gh);

  pc.edit(m.id, (x) => (x.nodes[0].text = "PC version"), 2000);
  ipad.edit(m.id, (x) => (x.nodes[0].text = "iPad version (newer)"), 3000);
  await sync(pc, gh);
  const r = await sync(ipad, gh);
  assert.equal(r.conflicts, 1);
  await sync(pc, gh);

  for (const dev of [pc, ipad]) {
    assert.deepEqual(dev.titles(), ["Plan", "Plan (conflict copy)"]);
    assert.equal(dev.maps.get(m.id).nodes[0].text, "iPad version (newer)");
    const copy = [...dev.maps.values()].find((x) => x.title.endsWith("(conflict copy)"));
    assert.equal(copy.nodes[0].text, "PC version", "the older edit is kept, not lost");
  }
  assert.equal(gh.files.size, 2);
  assert.deepEqual(await sync(pc, gh), nothing);
  assert.deepEqual(await sync(ipad, gh), nothing);
});

test("conflict where this device's edit is newer: it wins and the remote version becomes the copy", async () => {
  const gh = new FakeRemote(), pc = new Device(), ipad = new Device();
  const m = makeMap("Plan");
  pc.saveMap(m);
  await sync(pc, gh);
  await sync(ipad, gh);
  ipad.edit(m.id, (x) => (x.nodes[0].text = "iPad older"), 2000);
  await sync(ipad, gh);
  pc.edit(m.id, (x) => (x.nodes[0].text = "PC newer"), 3000);
  assert.equal((await sync(pc, gh)).conflicts, 1);
  await sync(ipad, gh);
  for (const dev of [pc, ipad]) {
    assert.equal(dev.maps.get(m.id).nodes[0].text, "PC newer");
    assert.equal([...dev.maps.values()].find((x) => x.title.endsWith("(conflict copy)")).nodes[0].text, "iPad older");
  }
});

test("deleting on one device deletes everywhere", async () => {
  const gh = new FakeRemote(), pc = new Device(), ipad = new Device();
  const keep = makeMap("Keep"), gone = makeMap("Delete me");
  pc.saveMap(keep);
  pc.saveMap(gone);
  await sync(pc, gh);
  await sync(ipad, gh);

  pc.userDelete(gone.id);
  assert.equal((await sync(pc, gh)).deletedRemote, 1);
  assert.equal(pc.tombs.size, 0, "tombstone cleared once done");
  assert.equal((await sync(ipad, gh)).deletedLocal, 1);
  assert.deepEqual(ipad.titles(), ["Keep"]);
});

test("deleted on one device but edited on the other: the edits are kept", async () => {
  const gh = new FakeRemote(), pc = new Device(), ipad = new Device();
  const m = makeMap("Important");
  pc.saveMap(m);
  await sync(pc, gh);
  await sync(ipad, gh);

  // Case A: iPad edits and syncs first, then the PC (which deleted it) syncs.
  ipad.edit(m.id, (x) => (x.nodes[0].text = "edited"), 2000);
  await sync(ipad, gh);
  pc.userDelete(m.id);
  const r = await sync(pc, gh);
  assert.equal(r.deletedRemote, 0);
  assert.equal(r.downloaded, 1, "brought back to the PC");
  assert.equal(pc.maps.get(m.id).nodes[0].text, "edited");

  // Case B: PC deletes and syncs first, then the iPad (which edited it) syncs.
  pc.userDelete(m.id);
  await sync(pc, gh);
  assert.equal(gh.files.size, 0);
  ipad.edit(m.id, (x) => (x.nodes[0].text = "edited again"), 3000);
  assert.equal((await sync(ipad, gh)).uploaded, 1, "restored to GitHub");
  await sync(pc, gh);
  assert.equal(pc.maps.get(m.id).nodes[0].text, "edited again");
});

test("same map imported on both devices before ever syncing: no duplicate when identical", async () => {
  const gh = new FakeRemote(), pc = new Device(), ipad = new Device();
  const m = makeMap("Imported");
  pc.saveMap(m);
  ipad.saveMap(structuredClone(m));
  await sync(pc, gh);
  const r = await sync(ipad, gh);
  assert.equal(r.conflicts, 0);
  assert.equal(ipad.maps.size, 1);
});

test("unsafe ids are replaced before they become file names; broken remote files are reported, not fatal", async () => {
  const gh = new FakeRemote(), pc = new Device();
  const m = makeMap("Odd");
  m.id = "../../etc";
  pc.saveMap(m);
  gh.files.set("broken", { text: "{not json", sha: "x1" });
  const r = await sync(pc, gh);
  assert.equal(r.uploaded, 1);
  assert.ok([...gh.files.keys()].every((k) => /^[A-Za-z0-9_-]+$/.test(k)));
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0], /broken\.json.*valid JSON/);
  assert.equal(pc.maps.size, 1);
});

// ---- GitHub client, against a fake fetch ----

test("parseRepo accepts owner/repo and URLs", () => {
  assert.deepEqual(parseRepo("me/mind-maps"), { owner: "me", repo: "mind-maps" });
  assert.deepEqual(parseRepo("https://github.com/me/mind-maps.git"), { owner: "me", repo: "mind-maps" });
  assert.equal(parseRepo("not a repo"), null);
  assert.equal(parseRepo("a/b/c"), null);
});

test("GitHubRemote sends correct requests and maps errors to plain messages", async () => {
  const seen = [];
  const reply = (status, body) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
  let next = [];
  const fakeFetch = async (url, init) => {
    seen.push({ url, method: init.method ?? "GET", headers: init.headers, body: init.body && JSON.parse(init.body) });
    return next.shift();
  };
  const gh = new GitHubRemote({ owner: "me", repo: "maps", branch: "main", token: "TOKEN" }, fakeFetch);

  next = [reply(404, { message: "Not Found" })];
  assert.equal((await gh.list()).size, 0, "missing folder = nothing synced yet");

  next = [reply(200, [{ type: "file", name: "abc.json", sha: "s1" }, { type: "dir", name: "x", sha: "s2" }, { type: "file", name: "readme.md", sha: "s3" }])];
  assert.deepEqual([...(await gh.list())], [["abc", "s1"]]);

  next = [reply(201, { content: { sha: "s9" } })];
  const text = '{"title":"Ünïcödé ✓"}';
  assert.equal(await gh.put("abc", text, "s1", "Update"), "s9");
  const put = seen.at(-1);
  assert.equal(put.method, "PUT");
  assert.equal(put.url, "https://api.github.com/repos/me/maps/contents/maps/abc.json");
  assert.equal(put.headers.Authorization, "Bearer TOKEN");
  assert.equal(put.body.sha, "s1");
  assert.equal(put.body.branch, "main");
  assert.equal(Buffer.from(put.body.content, "base64").toString("utf8"), text, "UTF-8 survives base64");
  assert.equal(put.body.content, utf8ToBase64(text));

  next = [reply(401, { message: "Bad credentials" })];
  await assert.rejects(gh.list(), /rejected the token/);
  next = [reply(403, {})];
  await assert.rejects(gh.put("abc", "x", null, "m"), /Contents: Read and write/);
  next = [reply(409, {})];
  await assert.rejects(gh.put("abc", "x", "old", "m"), /Sync again/);

  next = [reply(200, { default_branch: "main", private: true, permissions: { push: true } })];
  assert.deepEqual(await gh.check(), { defaultBranch: "main", isPrivate: true, canWrite: true });
});
