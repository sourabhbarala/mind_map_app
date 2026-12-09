// Run with: npm test   (compiles first, then uses Node's built-in test runner)
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addEdge,
  addNode,
  boxExitPoint,
  createMap,
  deleteNode,
  fitViewport,
  parseMap,
  screenToWorld,
  zoomAt,
  MAX_ZOOM,
  MIN_ZOOM,
} from "../app/js/model.js";
import { History } from "../app/js/history.js";

test("addEdge connects ideas, rejects self-links and duplicates", () => {
  const m = createMap();
  const a = addNode(m, 0, 0, "A");
  const b = addNode(m, 100, 0, "B");
  const e = addEdge(m, a.id, b.id, "causes");
  assert.ok(e);
  assert.equal(addEdge(m, a.id, a.id), null);
  assert.equal(addEdge(m, b.id, a.id), e, "reverse direction returns the existing connection");
  assert.equal(addEdge(m, a.id, "nope"), null);
  assert.equal(m.edges.length, 1);
});

test("deleteNode removes its connections too", () => {
  const m = createMap();
  const a = addNode(m, 0, 0, "A");
  const b = addNode(m, 1, 0, "B");
  const c = addNode(m, 2, 0, "C");
  addEdge(m, a.id, b.id);
  addEdge(m, b.id, c.id);
  addEdge(m, a.id, c.id);
  // Deletion must work through a wrapper object that shares the arrays (as the editor uses it).
  deleteNode({ nodes: m.nodes, edges: m.edges }, b.id);
  assert.equal(m.nodes.length, 2);
  assert.deepEqual(m.edges.map((e) => [e.from, e.to]), [[a.id, c.id]]);
});

test("boxExitPoint lands on the box border", () => {
  const box = { x: 0, y: 0, w: 100, h: 40 };
  assert.deepEqual(boxExitPoint(box, { x: 500, y: 0 }, 0), { x: 50, y: 0 });
  assert.deepEqual(boxExitPoint(box, { x: 0, y: -500 }, 0), { x: 0, y: -20 });
  // Target inside the box: stays at the target.
  assert.deepEqual(boxExitPoint(box, { x: 10, y: 5 }, 0), { x: 10, y: 5 });
});

test("zoomAt keeps the point under the cursor fixed and clamps", () => {
  const v = { x: 30, y: -20, zoom: 1 };
  const cursor = { x: 200, y: 150 };
  const before = screenToWorld(v, cursor);
  const v2 = zoomAt(v, cursor, 2.5);
  const after = screenToWorld(v2, cursor);
  assert.ok(Math.abs(before.x - after.x) < 1e-9 && Math.abs(before.y - after.y) < 1e-9);
  assert.equal(zoomAt(v, cursor, 1000).zoom, MAX_ZOOM);
  assert.equal(zoomAt(v, cursor, 0.0001).zoom, MIN_ZOOM);
});

test("fitViewport centres content on screen", () => {
  const v = fitViewport([{ x: 1000, y: 500, w: 100, h: 50 }], 800, 600);
  assert.ok(Math.abs(1000 * v.zoom + v.x - 400) < 1e-9);
  assert.ok(Math.abs(500 * v.zoom + v.y - 300) < 1e-9);
});

test("parseMap round-trips and drops broken data", () => {
  const m = createMap("Ideas");
  const a = addNode(m, 0, 0, "A");
  const b = addNode(m, 1, 1, "B");
  addEdge(m, a.id, b.id, "rel");
  assert.deepEqual(parseMap(JSON.parse(JSON.stringify(m))), m);

  const broken = JSON.parse(JSON.stringify(m));
  broken.nodes.push({ id: "bad", x: "nope", y: 0 });
  broken.edges.push({ id: "dangling", from: a.id, to: "missing", label: "" });
  broken.viewport = null;
  const fixed = parseMap(broken);
  assert.equal(fixed.nodes.length, 2);
  assert.equal(fixed.edges.length, 1);
  assert.deepEqual(fixed.viewport, { x: 0, y: 0, zoom: 1 });

  assert.equal(parseMap(null), null);
  assert.equal(parseMap({ hello: 1 }), null);
});

test("History undo/redo restores snapshots", () => {
  const m = createMap();
  const h = new History();
  h.record(m);
  const a = addNode(m, 0, 0, "A");
  h.record(m);
  a.text = "changed";

  let c = h.undo(m);
  assert.equal(c.nodes[0].text, "A");
  c = h.undo(c);
  assert.equal(c.nodes.length, 0);
  assert.equal(h.undo(c), null);
  c = h.redo(c);
  assert.equal(c.nodes[0].text, "A");
  c = h.redo(c);
  assert.equal(c.nodes[0].text, "changed");
  assert.equal(h.canRedo, false);
});
