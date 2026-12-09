// Entry point: a tiny hash router between the map list (#/) and the editor (#/map/<id>).

import { Editor } from "./editor.js";
import { renderHome } from "./home.js";
import { loadMap, requestPersistentStorage } from "./storage.js";
import { runSync } from "./sync-ui.js";
import { applyTheme } from "./theme.js";

applyTheme();

const root = document.getElementById("app")!;
let editor: Editor | null = null;

/** Opens a map, optionally centred on one idea (`#/map/<id>?n=<ideaId>`). */
function openMap(id: string, focusId?: string): void {
  location.hash = `#/map/${encodeURIComponent(id)}${focusId ? "?n=" + encodeURIComponent(focusId) : ""}`;
}

function route(): void {
  editor?.destroy();
  editor = null;
  const match = location.hash.match(/^#\/map\/([^?]+)(?:\?n=(.+))?$/);
  if (match) {
    const map = loadMap(decodeURIComponent(match[1]));
    if (map) {
      editor = new Editor(root, map, () => (location.hash = "#/"), {
        focusId: match[2] ? decodeURIComponent(match[2]) : undefined,
        onOpenMap: (id) => openMap(id),
      });
      return;
    }
    history.replaceState(null, "", "#/");
  }
  renderHome(root, openMap);
}

window.addEventListener("hashchange", route);
// Back online: catch up, but only from the map list (never while a map is open in the editor).
window.addEventListener("online", () => {
  if (!editor) void runSync().then((r) => r && route());
});
route();
requestPersistentStorage();

if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) {
  navigator.serviceWorker.register("./sw.js").catch(() => {});
}
