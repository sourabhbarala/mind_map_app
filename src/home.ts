// Home screen: list of maps with create, open, rename, delete, and JSON backup/import.

import { createMap, newId, parseMap } from "./model.js";
import { deleteMap, listMaps, loadMap, saveMap } from "./storage.js";
import { downloadBlob, safeFileName } from "./download.js";

export function renderHome(root: HTMLElement, open: (id: string) => void): void {
  const maps = listMaps();
  root.innerHTML = `
    <div class="home">
      <header class="home-header">
        <h1>Mind Maps</h1>
        <div class="home-actions">
          <button class="tb-btn" data-home="import" title="Open a map backup file (.json)">Import</button>
          <button class="tb-btn primary" data-home="new">＋ New map</button>
        </div>
        <input type="file" class="import-input" accept=".json,application/json" hidden>
      </header>
      <main class="map-list"></main>
      <p class="home-note">Maps are saved on this device, in this browser. Use ⤓ to keep a backup file.</p>
    </div>`;

  const list = root.querySelector(".map-list") as HTMLElement;
  if (maps.length === 0) {
    list.innerHTML = `<div class="no-maps"><p>No maps yet.</p><p>Create one to start capturing ideas.</p></div>`;
  }
  for (const m of maps) {
    const card = document.createElement("div");
    card.className = "map-card";
    card.tabIndex = 0;
    card.dataset.id = m.id;
    card.innerHTML = `
      <div class="map-card-main">
        <div class="map-title"></div>
        <div class="map-meta"></div>
      </div>
      <div class="map-card-actions">
        <button class="tb-btn icon" data-home="rename" title="Rename" aria-label="Rename">✎</button>
        <button class="tb-btn icon" data-home="export" title="Download backup (.json)" aria-label="Download backup">⤓</button>
        <button class="tb-btn icon danger" data-home="delete" title="Delete" aria-label="Delete">🗑</button>
      </div>`;
    (card.querySelector(".map-title") as HTMLElement).textContent = m.title;
    (card.querySelector(".map-meta") as HTMLElement).textContent =
      `${m.nodeCount} idea${m.nodeCount === 1 ? "" : "s"} · edited ${timeAgo(m.updatedAt)}`;
    list.appendChild(card);
  }

  const fileInput = root.querySelector(".import-input") as HTMLInputElement;
  fileInput.addEventListener("change", async () => {
    const file = fileInput.files?.[0];
    fileInput.value = "";
    if (!file) return;
    try {
      const map = parseMap(JSON.parse(await file.text()));
      if (!map) throw new Error("not a map");
      if (loadMap(map.id)) {
        // Never overwrite an existing map silently: import as a copy.
        map.id = newId();
        map.title += " (imported)";
      }
      if (!saveMap(map)) throw new Error("storage full");
      renderHome(root, open);
    } catch {
      alert("That file couldn't be imported. Choose a .json backup made by this app.");
    }
  });

  root.querySelector(".home")!.addEventListener("click", (e) => {
    const target = e.target as Element;
    const btn = target.closest<HTMLElement>("[data-home]");
    const card = target.closest<HTMLElement>(".map-card");
    const id = card?.dataset.id;

    switch (btn?.dataset.home) {
      case "new": {
        const map = createMap();
        saveMap(map);
        open(map.id);
        return;
      }
      case "import":
        fileInput.click();
        return;
      case "rename": {
        const map = id && loadMap(id);
        if (!map) return;
        const title = prompt("Rename map", map.title);
        if (title && title.trim()) {
          map.title = title.trim();
          saveMap(map);
          renderHome(root, open);
        }
        return;
      }
      case "export": {
        const map = id && loadMap(id);
        if (map) {
          const json = JSON.stringify(map, null, 2);
          downloadBlob(new Blob([json], { type: "application/json" }), `${safeFileName(map.title)}.mindmap.json`);
        }
        return;
      }
      case "delete": {
        const map = id && loadMap(id);
        if (map && confirm(`Delete "${map.title}"? This can't be undone.`)) {
          deleteMap(map.id);
          renderHome(root, open);
        }
        return;
      }
    }
    if (id) open(id);
  });

  root.querySelector(".home")!.addEventListener("keydown", (e) => {
    const ke = e as KeyboardEvent;
    const card = (ke.target as Element).closest<HTMLElement>(".map-card");
    if (ke.key === "Enter" && card && ke.target === card) open(card.dataset.id!);
  });
}

function timeAgo(t: number): string {
  const sec = Math.round((t - Date.now()) / 1000);
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
  const abs = Math.abs(sec);
  if (abs < 60) return rtf.format(sec, "second");
  if (abs < 3600) return rtf.format(Math.round(sec / 60), "minute");
  if (abs < 86400) return rtf.format(Math.round(sec / 3600), "hour");
  if (abs < 86400 * 30) return rtf.format(Math.round(sec / 86400), "day");
  return new Date(t).toLocaleDateString();
}
