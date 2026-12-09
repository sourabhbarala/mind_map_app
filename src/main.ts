// Entry point: a tiny hash router between the map list (#/) and the editor (#/map/<id>).

import { Editor } from "./editor.js";
import { renderHome } from "./home.js";
import { loadMap, requestPersistentStorage } from "./storage.js";

const root = document.getElementById("app")!;
let editor: Editor | null = null;

function openMap(id: string): void {
  location.hash = `#/map/${encodeURIComponent(id)}`;
}

function route(): void {
  editor?.destroy();
  editor = null;
  const match = location.hash.match(/^#\/map\/(.+)$/);
  if (match) {
    const map = loadMap(decodeURIComponent(match[1]));
    if (map) {
      editor = new Editor(root, map, () => (location.hash = "#/"));
      return;
    }
    history.replaceState(null, "", "#/");
  }
  renderHome(root, openMap);
}

window.addEventListener("hashchange", route);
route();
requestPersistentStorage();

if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) {
  navigator.serviceWorker.register("./sw.js").catch(() => {});
}
