// Home screen: the list of maps, search across all maps, notebooks and tags, theme,
// create / open / rename / organise / delete, JSON backup / import, and sync status.

import { cleanTags, createMap, newId, parseMap } from "./model.js";
import { deleteMapByUser, getGitHubSettings, listMaps, loadAllMaps, loadMap, saveMap, type MapSummary } from "./storage.js";
import { downloadBlob, safeFileName } from "./download.js";
import { isSyncing, onSyncState, openSyncDialog, runSync, syncState, type SyncState } from "./sync-ui.js";
import { searchAll, type Hit } from "./search.js";
import { cycleTheme, themeName } from "./theme.js";

export type OpenMap = (id: string, focusId?: string) => void;

let unsubscribe: (() => void) | null = null;
/** Kept between visits to the home screen. */
const view = { query: "", notebook: null as string | null, tag: null as string | null };

export function renderHome(root: HTMLElement, open: OpenMap, autoSync = true): void {
  unsubscribe?.();
  unsubscribe = null;
  const maps = listMaps();
  const notebooks = [...new Set(maps.map((m) => m.notebook).filter((n): n is string => !!n))].sort((a, b) => a.localeCompare(b));
  const tags = [...new Set(maps.flatMap((m) => m.tags))].sort();
  if (view.notebook && !notebooks.includes(view.notebook)) view.notebook = null;
  if (view.tag && !tags.includes(view.tag)) view.tag = null;

  root.innerHTML = `
    <div class="home">
      <header class="home-header">
        <h1>Mind Maps</h1>
        <div class="home-actions">
          <button class="tb-btn" data-home="theme" title="Change the colour theme"></button>
          <button class="tb-btn" data-home="sync" title="Sync with GitHub">⟳ Sync</button>
          <button class="tb-btn icon" data-home="sync-settings" title="Sync settings" aria-label="Sync settings" ${getGitHubSettings() ? "" : "hidden"}>⚙</button>
          <button class="tb-btn" data-home="import" title="Open a map backup file (.json)">Import</button>
          <button class="tb-btn primary" data-home="new">＋ New map</button>
        </div>
        <input type="file" class="import-input" accept=".json,application/json" hidden>
      </header>
      <div class="sync-status" aria-live="polite"></div>
      <div class="home-search">
        <input class="home-search-input" type="search" placeholder="Search all maps" aria-label="Search all maps" enterkeyhint="search" autocomplete="off">
      </div>
      <nav class="filters" aria-label="Filter maps"></nav>
      <main class="map-list"></main>
      <p class="home-note"></p>
    </div>`;

  const home = root.querySelector(".home") as HTMLElement;
  const list = root.querySelector(".map-list") as HTMLElement;
  const filters = root.querySelector(".filters") as HTMLElement;
  const searchInput = root.querySelector(".home-search-input") as HTMLInputElement;
  const themeBtn = root.querySelector('[data-home="theme"]') as HTMLElement;
  themeBtn.textContent = `◐ ${themeName()}`;

  (root.querySelector(".home-note") as HTMLElement).textContent = getGitHubSettings()
    ? "Maps are saved on this device and synced to your private GitHub repository."
    : "Maps are saved on this device, in this browser. Use ⤓ to keep a backup file, or set up ⟳ Sync.";

  // ---- filters: notebooks and tags
  const chip = (label: string, attrs: string, active: boolean) =>
    `<button class="chip${active ? " active" : ""}" ${attrs} aria-pressed="${active}">${escapeHtml(label)}</button>`;
  if (notebooks.length || tags.length) {
    filters.innerHTML =
      (notebooks.length
        ? `<div class="chip-row" role="group" aria-label="Notebooks">${chip("All maps", 'data-notebook=""', !view.notebook)}${notebooks
            .map((n) => chip(`🗂 ${n}`, `data-notebook="${escapeHtml(n)}"`, view.notebook === n))
            .join("")}</div>`
        : "") +
      (tags.length
        ? `<div class="chip-row" role="group" aria-label="Tags">${tags.map((t) => chip(`#${t}`, `data-tag="${escapeHtml(t)}"`, view.tag === t)).join("")}</div>`
        : "");
  }

  // ---- list: either the maps (filtered) or search results
  const showList = () => {
    list.innerHTML = "";
    const q = view.query.trim();
    filters.hidden = !!q;
    if (q) return showResults(q);
    const shown = maps.filter((m) => (!view.notebook || m.notebook === view.notebook) && (!view.tag || m.tags.includes(view.tag)));
    if (maps.length === 0) {
      list.innerHTML = `<div class="no-maps"><p>No maps yet.</p><p>Create one to start capturing ideas.</p></div>`;
    } else if (shown.length === 0) {
      list.innerHTML = `<div class="no-maps"><p>No maps match this filter.</p></div>`;
    }
    for (const m of shown) list.appendChild(mapCard(m));
  };

  const showResults = (q: string) => {
    const results = searchAll(loadAllMaps(), q);
    if (!results.length) {
      list.innerHTML = `<div class="no-maps"><p>Nothing found for “${escapeHtml(q)}”.</p></div>`;
      return;
    }
    for (const r of results) {
      const card = document.createElement("div");
      card.className = "result-card";
      const head = document.createElement("button");
      head.className = "result-title";
      head.dataset.open = r.map.id;
      head.textContent = r.map.title;
      card.appendChild(head);
      for (const h of r.hits.slice(0, 5)) card.appendChild(hitRow(r.map.id, h));
      if (r.hits.length > 5) {
        const more = document.createElement("div");
        more.className = "result-more";
        more.textContent = `+ ${r.hits.length - 5} more in this map`;
        card.appendChild(more);
      }
      list.appendChild(card);
    }
  };

  searchInput.value = view.query;
  searchInput.addEventListener("input", () => {
    view.query = searchInput.value;
    showList();
  });
  searchInput.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      searchInput.value = view.query = "";
      showList();
    }
  });
  showList();

  // ---- sync status line, kept up to date while this screen is showing
  const statusEl = root.querySelector(".sync-status") as HTMLElement;
  const showStatus = (st: SyncState) => {
    statusEl.className = "sync-status " + st.kind;
    statusEl.textContent =
      st.kind === "off"
        ? ""
        : st.kind === "syncing"
          ? "Syncing with GitHub…"
          : st.kind === "error"
            ? "⚠ " + st.message
            : st.at
              ? `Synced ${timeAgo(st.at)}${st.summary ? " · " + st.summary : ""}`
              : "Not synced yet";
    home.classList.toggle("is-syncing", st.kind === "syncing");
  };
  showStatus(isSyncing() ? { kind: "syncing" } : syncState());
  unsubscribe = onSyncState(showStatus);

  const syncNow = async () => {
    const result = await runSync();
    const changed = result && result.uploaded + result.downloaded + result.deletedLocal + result.deletedRemote + result.conflicts > 0;
    // Re-draw the list if maps arrived or changed (but don't start another sync).
    if (changed && root.contains(home)) renderHome(root, open, false);
  };
  if (autoSync && getGitHubSettings()) void syncNow();

  /** Opening a map mid-sync could let the editor overwrite a map that is being updated. */
  const safeOpen = (id: string, focusId?: string) => {
    if (isSyncing()) {
      statusEl.textContent = "Syncing… the map will open in a moment.";
      void runSync().then(() => open(id, focusId));
      return;
    }
    open(id, focusId);
  };

  /** Saves a change made from this screen; bumps the edit time so sync treats it as the newest. */
  const saveChanged = (map: NonNullable<ReturnType<typeof loadMap>>) => {
    map.updatedAt = Date.now();
    saveMap(map);
    renderHome(root, open, false);
    if (getGitHubSettings()) void syncNow();
  };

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

  home.addEventListener("click", (e) => {
    const target = e.target as Element;
    const nb = target.closest<HTMLElement>("[data-notebook]");
    if (nb) {
      view.notebook = nb.dataset.notebook || null;
      return renderHome(root, open, false);
    }
    const tg = target.closest<HTMLElement>("[data-tag]");
    if (tg) {
      view.tag = view.tag === tg.dataset.tag ? null : tg.dataset.tag!;
      return renderHome(root, open, false);
    }
    const opener = target.closest<HTMLElement>("[data-open]");
    if (opener) return safeOpen(opener.dataset.open!, opener.dataset.focus || undefined);

    const btn = target.closest<HTMLElement>("[data-home]");
    const card = target.closest<HTMLElement>(".map-card");
    const id = card?.dataset.id;

    switch (btn?.dataset.home) {
      case "theme":
        cycleTheme();
        themeBtn.textContent = `◐ ${themeName()}`;
        return;
      case "sync":
        if (!getGitHubSettings() || (e as MouseEvent).shiftKey) openSyncDialog(() => renderHome(root, open));
        else void syncNow();
        return;
      case "sync-settings":
        openSyncDialog(() => renderHome(root, open));
        return;
      case "new": {
        const map = createMap();
        if (view.notebook) map.notebook = view.notebook; // new maps go into the notebook you're looking at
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
        if (title && title.trim() && title.trim() !== map.title) {
          map.title = title.trim();
          saveChanged(map);
        }
        return;
      }
      case "organise": {
        const map = id && loadMap(id);
        if (map) openOrganiseDialog(map.notebook ?? "", map.tags ?? [], notebooks, tags, (notebook, newTags) => {
          if (notebook) map.notebook = notebook;
          else delete map.notebook;
          if (newTags.length) map.tags = newTags;
          else delete map.tags;
          saveChanged(map);
        });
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
          deleteMapByUser(map.id);
          if (getGitHubSettings()) void syncNow();
          renderHome(root, open, false);
        }
        return;
      }
    }
    if (id) safeOpen(id);
  });

  home.addEventListener("keydown", (e) => {
    const ke = e as KeyboardEvent;
    const card = (ke.target as Element).closest<HTMLElement>(".map-card");
    if (ke.key === "Enter" && card && ke.target === card) safeOpen(card.dataset.id!);
  });
}

function mapCard(m: MapSummary): HTMLElement {
  const card = document.createElement("div");
  card.className = "map-card";
  card.tabIndex = 0;
  card.dataset.id = m.id;
  card.innerHTML = `
    <div class="map-card-main">
      <div class="map-title"></div>
      <div class="map-meta"></div>
      <div class="map-labels"></div>
    </div>
    <div class="map-card-actions">
      <button class="tb-btn icon" data-home="rename" title="Rename" aria-label="Rename">✎</button>
      <button class="tb-btn icon" data-home="organise" title="Notebook and tags" aria-label="Notebook and tags">🏷</button>
      <button class="tb-btn icon" data-home="export" title="Download backup (.json)" aria-label="Download backup">⤓</button>
      <button class="tb-btn icon danger" data-home="delete" title="Delete" aria-label="Delete">🗑</button>
    </div>`;
  (card.querySelector(".map-title") as HTMLElement).textContent = m.title;
  (card.querySelector(".map-meta") as HTMLElement).textContent =
    `${m.nodeCount} idea${m.nodeCount === 1 ? "" : "s"} · edited ${timeAgo(m.updatedAt)}`;
  const labels = card.querySelector(".map-labels") as HTMLElement;
  if (m.notebook) labels.append(label(`🗂 ${m.notebook}`, "nb"));
  for (const t of m.tags) labels.append(label(`#${t}`, "tag"));
  return card;
}

function label(text: string, kind: string): HTMLElement {
  const s = document.createElement("span");
  s.className = `map-label ${kind}`;
  s.textContent = text;
  return s;
}

const FIELD_NAMES: Record<Hit["field"], string> = {
  text: "",
  note: "note",
  label: "line",
  title: "title",
  tag: "tag",
  notebook: "notebook",
};

function hitRow(mapId: string, h: Hit): HTMLElement {
  const row = document.createElement("button");
  row.className = "result-hit";
  row.dataset.open = mapId;
  if (h.kind === "node") row.dataset.focus = h.id;
  if (FIELD_NAMES[h.field]) {
    const kind = document.createElement("span");
    kind.className = "hit-kind";
    kind.textContent = FIELD_NAMES[h.field];
    row.append(kind);
  }
  const mark = document.createElement("mark");
  mark.textContent = h.snippet.match;
  row.append(h.snippet.before, mark, h.snippet.after);
  return row;
}

function openOrganiseDialog(
  notebook: string,
  tags: string[],
  allNotebooks: string[],
  allTags: string[],
  onSave: (notebook: string, tags: string[]) => void,
): void {
  const dialog = document.createElement("dialog");
  dialog.className = "sync-dialog";
  dialog.innerHTML = `
    <form>
      <h2>Organise map</h2>
      <label>Notebook
        <input name="notebook" list="nb-list" placeholder="e.g. Study, Work, Ideas" maxlength="60" autocomplete="off">
        <datalist id="nb-list"></datalist>
      </label>
      <label>Tags
        <input name="tags" placeholder="e.g. physics, exam, project-x" autocomplete="off" autocapitalize="off">
      </label>
      <p class="dialog-note">Separate tags with commas. Leave the notebook empty to take the map out of its notebook.</p>
      <p class="dialog-note existing-tags"></p>
      <div class="dialog-actions">
        <span class="spacer"></span>
        <button type="button" class="tb-btn" data-dlg="cancel">Cancel</button>
        <button type="submit" class="tb-btn primary">Save</button>
      </div>
    </form>`;
  document.body.appendChild(dialog);
  const form = dialog.querySelector("form")!;
  const nbInput = form.elements.namedItem("notebook") as HTMLInputElement;
  const tagInput = form.elements.namedItem("tags") as HTMLInputElement;
  const dl = dialog.querySelector("datalist")!;
  for (const n of allNotebooks) {
    const o = document.createElement("option");
    o.value = n;
    dl.appendChild(o);
  }
  if (allTags.length) (dialog.querySelector(".existing-tags") as HTMLElement).textContent = `Existing tags: ${allTags.join(", ")}`;
  nbInput.value = notebook;
  tagInput.value = tags.join(", ");
  const close = () => {
    dialog.close();
    dialog.remove();
  };
  dialog.querySelector('[data-dlg="cancel"]')!.addEventListener("click", close);
  dialog.addEventListener("cancel", (e) => {
    e.preventDefault();
    close();
  });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    close();
    onSave(nbInput.value.trim().slice(0, 60), cleanTags(tagInput.value.split(",")));
  });
  dialog.showModal();
  nbInput.focus();
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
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
