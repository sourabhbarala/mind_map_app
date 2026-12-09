import { test } from "node:test";
import assert from "node:assert/strict";
import { addEdge, addNode, createMap } from "../app/js/model.js";
import { fold, matchText, searchAll, searchMap } from "../app/js/search.js";

test("fold ignores case and accents", () => {
  assert.equal(fold("Café ÜBER Naïve"), "cafe uber naive");
});

test("matchText: all words must appear; snippet keeps original text", () => {
  assert.deepEqual(matchText("The Café opens early", "cafe"), { before: "The ", match: "Café", after: " opens early" });
  assert.ok(matchText("budget for the trip", "trip budget"), "any word order");
  assert.equal(matchText("budget for the trip", "trip hotel"), null, "every word required");
  assert.equal(matchText("anything", "   "), null);
  const long = "a".repeat(100) + " needle " + "b".repeat(100);
  const s = matchText(long, "needle");
  assert.equal(s.match, "needle");
  assert.ok(s.before.startsWith("…") && s.after.endsWith("…"));
  assert.ok(s.before.length < 45 && s.after.length < 45);
});

test("searchMap finds idea text, notes, and line labels in reading order", () => {
  const m = createMap();
  const a = addNode(m, 0, 100, "Second: grow plants");
  const b = addNode(m, 0, 0, "First idea");
  b.note = "remember to water the plants";
  const c = addNode(m, 300, 0, "Unrelated");
  addEdge(m, a.id, c.id, "plants need light");
  const hits = searchMap(m, "plants");
  assert.deepEqual(hits.map((h) => [h.kind, h.field]), [["node", "note"], ["edge", "label"], ["node", "text"]]);
  assert.equal(hits[0].id, b.id);
  assert.deepEqual(searchMap(m, "zebra"), []);
});

test("searchAll ranks title matches first and covers tags and notebooks", () => {
  const recipes = createMap("Garden plans");
  addNode(recipes, 0, 0, "tomatoes");
  const work = createMap("Work");
  addNode(work, 0, 0, "garden party for the team");
  addNode(work, 0, 50, "garden budget");
  work.tags = ["garden"];
  const study = createMap("Study");
  study.notebook = "Garden club";
  const none = createMap("Nothing here");
  const res = searchAll([work, study, none, recipes], "garden");
  assert.deepEqual(res.map((r) => r.map.title), ["Garden plans", "Work", "Study"]);
  assert.deepEqual(res[1].hits.map((h) => h.field), ["tag", "text", "text"]);
  assert.equal(res[2].hits[0].field, "notebook");
});
