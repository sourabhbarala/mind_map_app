// Turns a map (a graph of ideas) into a readable Markdown outline.
// Ideas nobody points to become top-level items; each connection becomes a nested item,
// written as "*label* → Idea". An idea reached a second time is noted as "(see above)"
// rather than repeated, so cycles and shared ideas are handled.

import type { Connection, IdeaNode, MindMap } from "./model.js";

/** Optional: looks up another map's title, for links between maps. */
export type TitleOf = (mapId: string) => string | undefined;

const ARROW_SYMBOL: Record<Connection["arrow"], string> = { forward: "→", both: "↔", none: "—" };

function escapeMd(s: string): string {
  return s.replace(/([\\*_[\]`])/g, "\\$1");
}

/** Top-to-bottom, then left-to-right: the order you'd read a page in. */
function readingOrder(a: IdeaNode, b: IdeaNode): number {
  return Math.abs(a.y - b.y) > 20 ? a.y - b.y : a.x - b.x;
}

function ideaText(node: IdeaNode): string {
  if (node.text.trim()) return node.text.trim();
  if (node.ink?.length) return "(handwritten)";
  if (node.image) return "(image)";
  return "(empty)";
}

export function mapToMarkdown(map: MindMap, titleOf: TitleOf = () => undefined): string {
  const nodes = new Map(map.nodes.map((n) => [n.id, n]));
  const outgoing = new Map<string, Connection[]>();
  const hasIncoming = new Set<string>();
  for (const e of map.edges) {
    if (!nodes.has(e.from) || !nodes.has(e.to)) continue;
    if (!outgoing.has(e.from)) outgoing.set(e.from, []);
    outgoing.get(e.from)!.push(e);
    hasIncoming.add(e.to);
  }
  for (const list of outgoing.values()) {
    list.sort((a, b) => readingOrder(nodes.get(a.to)!, nodes.get(b.to)!));
  }

  const lines: string[] = [`# ${escapeMd(map.title)}`, ""];
  const visited = new Set<string>();

  const visit = (id: string, depth: number, via?: Connection) => {
    const node = nodes.get(id)!;
    const indent = "  ".repeat(depth);
    const rel = via && via.label.trim() ? `*${escapeMd(via.label.trim())}* ${ARROW_SYMBOL[via.arrow]} ` : "";
    const [first, ...rest] = ideaText(node).split("\n").map(escapeMd);
    const box = node.task === "done" ? "[x] " : node.task === "todo" ? "[ ] " : "";
    if (visited.has(id)) {
      lines.push(`${indent}- ${box}${rel}${first} *(see above)*`);
      return;
    }
    visited.add(id);
    let head = `${indent}- ${box}${rel}${first}`;
    if (node.link) head += ` — <${node.link}>`;
    if (node.mapLink) head += ` — ↗ *${escapeMd(titleOf(node.mapLink) ?? "another map")}*`;
    lines.push(head);
    for (const more of rest) lines.push(`${indent}  ${more}`);
    if (node.note?.trim()) {
      for (const noteLine of node.note.trim().split("\n")) lines.push(`${indent}  > ${escapeMd(noteLine)}`);
    }
    for (const e of outgoing.get(id) ?? []) visit(e.to, depth + 1, e);
  };

  const ordered = [...map.nodes].sort(readingOrder);
  // Starting points: ideas nothing points to. Then anything left over (ideas only in cycles).
  for (const n of ordered) if (!hasIncoming.has(n.id) && !visited.has(n.id)) visit(n.id, 0);
  for (const n of ordered) if (!visited.has(n.id)) visit(n.id, 0);

  if (map.nodes.length === 0 && !map.ink?.length) lines.push("*(This map is empty.)*");
  if (map.ink?.length) lines.push("", "*(This map also has drawings: export it as PNG or PDF to see them.)*");
  return lines.join("\n") + "\n";
}
