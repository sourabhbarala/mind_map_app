import { test } from "node:test";
import assert from "node:assert/strict";
import { addEdge, addNode, createMap, edgeGeometry, parseMap, reverseEdge } from "../app/js/model.js";
import { mapToMarkdown } from "../app/js/outline.js";
import { jpegToPdf } from "../app/js/pdf.js";

test("new connections point forward, solid, gray", () => {
  const m = createMap();
  const a = addNode(m, 0, 0, "A");
  const b = addNode(m, 100, 0, "B");
  const e = addEdge(m, a.id, b.id);
  assert.equal(e.arrow, "forward");
  assert.equal(e.style, "solid");
  assert.equal(e.color, "gray");
  reverseEdge(e);
  assert.equal(e.from, b.id);
  assert.equal(e.to, a.id);
});

test("version-1 maps load with no arrows; bad style values are reset", () => {
  const old = {
    id: "m1", title: "Old", nodes: [{ id: "a", x: 0, y: 0, text: "A" }, { id: "b", x: 1, y: 1, text: "B" }],
    edges: [{ id: "e", from: "a", to: "b", label: "x" }, { id: "f", from: "b", to: "a", label: "", arrow: "sideways", style: "wavy", color: "pink" }],
  };
  const m = parseMap(old);
  assert.deepEqual(
    m.edges.map((e) => [e.arrow, e.style, e.color]),
    [["none", "solid", "gray"], ["none", "solid", "gray"]],
  );
});

test("edgeGeometry: arrowheads and shortened lines", () => {
  const a = { x: 0, y: 0, w: 100, h: 40 };
  const b = { x: 300, y: 0, w: 100, h: 40 };
  const none = edgeGeometry(a, b, "none");
  assert.equal(none.heads.length, 0);
  assert.deepEqual(none.lineEnd, none.end);

  const fwd = edgeGeometry(a, b, "forward");
  assert.equal(fwd.heads.length, 1);
  assert.deepEqual(fwd.heads[0][0], fwd.end, "arrow tip sits on the target's border");
  assert.ok(fwd.lineEnd.x < fwd.end.x, "line stops before the arrow tip");
  assert.ok(fwd.heads[0][1].x < fwd.end.x && fwd.heads[0][2].x < fwd.end.x, "arrow points toward the target");

  const both = edgeGeometry(a, b, "both");
  assert.equal(both.heads.length, 2);
  assert.ok(both.lineStart.x > both.start.x);
  assert.deepEqual(both.mid, { x: (both.start.x + both.end.x) / 2, y: 0 });
});

test("Markdown outline follows connections, labels, and handles cycles", () => {
  const m = createMap("Plan *v2*");
  const goal = addNode(m, 0, 0, "Goal");
  const s1 = addNode(m, 200, -10, "Step one");
  const s2 = addNode(m, 200, 50, "Step two\nwith detail");
  const shared = addNode(m, 400, 0, "Shared");
  addNode(m, 0, 400, "Loose idea");
  addEdge(m, goal.id, s1.id, "starts with");
  addEdge(m, s1.id, s2.id, "enables").arrow = "both";
  addEdge(m, s2.id, goal.id, "feeds back"); // closes a cycle: Goal -> Step one -> Step two -> Goal
  addEdge(m, goal.id, shared.id);
  addEdge(m, s1.id, shared.id); // Shared is reached twice

  // Only "Loose idea" has nothing pointing to it; the cycle is entered at its first idea in reading order.
  assert.equal(
    mapToMarkdown(m),
    [
      "# Plan \\*v2\\*",
      "",
      "- Loose idea",
      "- Goal",
      "  - *starts with* → Step one",
      "    - Shared",
      "    - *enables* ↔ Step two",
      "      with detail",
      "      - *feeds back* → Goal *(see above)*",
      "  - Shared *(see above)*",
      "",
    ].join("\n"),
  );
  assert.match(mapToMarkdown(createMap("Empty")), /This map is empty/);
});

test("PDF: valid structure with correct cross-reference offsets", () => {
  const fakeJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]);
  const pdf = jpegToPdf(fakeJpeg, 1200, 800);
  const text = Buffer.from(pdf).toString("latin1");
  assert.ok(text.startsWith("%PDF-1.4"));
  assert.ok(text.trimEnd().endsWith("%%EOF"));
  assert.match(text, /\/MediaBox \[0 0 841\.89 595\.28\]/, "wide image gets a landscape page");
  assert.match(text, /\/Width 1200 \/Height 800/);
  assert.match(text, new RegExp(`/Length ${fakeJpeg.length} `));

  const startxref = Number(text.match(/startxref\n(\d+)/)[1]);
  assert.ok(text.slice(startxref).startsWith("xref"), "startxref points at the xref table");
  const offsets = [...text.slice(startxref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
  assert.equal(offsets.length, 5);
  offsets.forEach((off, i) => assert.ok(text.slice(off).startsWith(`${i + 1} 0 obj`), `object ${i + 1} offset`));
  // The JPEG bytes are embedded unchanged.
  const at = Buffer.from(pdf).indexOf(Buffer.from(fakeJpeg));
  assert.ok(at > 0);

  assert.match(Buffer.from(jpegToPdf(fakeJpeg, 500, 900)).toString("latin1"), /\/MediaBox \[0 0 595\.28 841\.89\]/, "tall image gets a portrait page");
});

test("markdown outline includes to-dos, links, notes, map links and handwriting", () => {
  const map = createMap("Rich");
  const a = addNode(map, 0, 0, "Plan");
  a.task = "todo";
  a.link = "https://example.com/";
  a.note = "first line\nsecond line";
  const b = addNode(map, 200, 0, "Done thing");
  b.task = "done";
  b.mapLink = "other";
  const c = addNode(map, 400, 0, "");
  c.ink = [{ c: "ink", w: 3, p: [0, 0, 10, 10] }];
  addEdge(map, a.id, b.id);
  const md = mapToMarkdown(map, (id) => (id === "other" ? "Other map" : undefined));
  assert.match(md, /^- \[ \] Plan — <https:\/\/example\.com\/>$/m);
  assert.match(md, /^  > first line$/m);
  assert.match(md, /^  > second line$/m);
  assert.match(md, /^  - \[x\] Done thing — ↗ \*Other map\*$/m);
  assert.match(md, /^- \(handwritten\)$/m);
});
