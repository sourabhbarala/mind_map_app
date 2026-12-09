# Mind Maps

A fast, notebook-like mind map app: put ideas anywhere on an endless canvas and connect them
with lines that say *how* they relate. Web first (works on PC and iPad); native Windows, Linux,
macOS, Android and iOS apps later, from the same code.

## Run it

You need [Node.js](https://nodejs.org) (already installed on this PC).

```sh
npm install        # first time only: installs the TypeScript compiler (the only dependency)
npm run dev        # compiles, starts the server, and recompiles when you edit src/
```

Open **http://localhost:5173** in your browser.

### On your iPad (same Wi-Fi)

```sh
npm run build
node scripts/serve.mjs --lan
```

The server prints an address such as `http://192.168.1.20:5173`. Open it in Safari on the iPad.
Windows may ask whether to allow Node.js on private networks: allow it.

> Over a plain `http://` LAN address the iPad can use the app, but it can't install it for offline
> use. That needs `https://`, which arrives with hosting on GitHub Pages (see `PRIORITIES.md`).

## Using it

| To | Do this |
|---|---|
| Add an idea | Double-click / double-tap empty space, or press **＋ Idea** |
| Edit an idea or label | Double-click / double-tap it. **Enter** finishes, **Shift+Enter** for a new line |
| Move an idea | Drag it |
| Connect two ideas | Drag the blue dot on an idea's right side onto another idea, then type the relationship |
| New connected idea | Drop the blue dot on empty space, or select an idea and press **Tab** (also works while typing, for fast chains) |
| Label a line | Double-click / double-tap the line (or select it and press **Label**) |
| Style a line | Tap a line to select it: a bar appears for arrows (none / → / ↔), **⇄** to reverse, solid / dashed / dotted, and colour |
| Write / draw | Press **✎ Pen** (or **P**). With an Apple Pencil or tablet pen, just write on empty space at any time: fingers keep panning. Writing stays loose ink until you make it an idea. Eraser: **⌫ Eraser** in the pen bar, or the eraser end of a tablet pen |
| Draw / Idea switch | In the pen bar. **✎ Draw**: everything is just ink (circles and lines included). **◯ Idea**: draw a loop around ink to turn it into one idea (the ink inside lights up before you lift the pen), and draw a line from one idea to another to connect them |
| Text under handwriting | Double-tap a handwritten idea and type (or use iPad Scribble). The **✎+Aa** button in the toolbar switches between handwriting + text, handwriting only, and text only |
| Colour, to-do, note, link, image | Select an idea: a bar appears with colours, ☑ checkbox (tap it to tick), 📝 note, 🔗 web link, 🖼 image |
| Link to another map | Select an idea → **↗**, pick a map (or create one). Tap the ↗ badge to open it |
| Search | 🔍 or **Ctrl+F** in a map (**Enter** / **Shift+Enter** jump between matches). On the home screen, the search box looks through every map, notes and line labels included |
| Organise | 🏷 on a map card: put it in a notebook and add tags; filter with the chips on the home screen |
| Theme | The theme button on the home screen: paper, clean, dark |
| Share | **Export** → PNG image, PDF (one page), or Markdown outline. On iPad, files go to the Files app (Downloads) |
| Pan / zoom | Drag empty space; mouse wheel or pinch |
| Delete | Select, then **Del** or ⌫ (empty ideas disappear on their own) |
| Undo / redo | **Ctrl+Z** / **Ctrl+Shift+Z** (or the ↶ ↷ buttons) |
| Fit everything on screen | ⤢ or **Ctrl+0** |

Maps save automatically in the browser on this device. Use ⤓ on the home screen to download a
backup file, and **Import** to load one.

## Sync between devices (GitHub)

Press **⟳ Sync** on the home screen and follow the steps in the dialog. In short:

1. Create a **private** GitHub repository for your data, for example `mind-maps-data`.
2. Create a [fine-grained token](https://github.com/settings/personal-access-tokens/new) with access to
   **only that repository** and **Contents: Read and write**.
3. Enter `your-name/mind-maps-data` and the token. Do the same on each device.

Each map is stored as `maps/<id>.json` in that repository, so GitHub keeps a full history of every
change. The app syncs when it opens, when you leave a map, after deleting, when you come back online,
and whenever you press **⟳ Sync**.

- **Edited on two devices before syncing?** The newer edit keeps the map; the older version is saved as
  a separate map called "… (conflict copy)". Nothing is lost.
- **Deleted on one device?** It's deleted everywhere, unless it was edited elsewhere in the meantime, in
  which case it's kept.
- Your zoom and scroll position is per device and isn't synced.
- The app refuses public repositories. The token is stored only in the browser on that device.

## Publishing the app (GitHub Pages)

Hosting the app on GitHub Pages gives it an `https://` address, so the iPad can **Add to Home Screen**
and use it offline, without your PC running.

1. Create a **separate** GitHub repository for the app code, for example `mind-map-app`. On a free plan
   GitHub Pages needs this repository to be **public**. It only contains code, never your maps.
2. In that repository: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
3. Push this project to it (`git remote add origin …` then `git push -u origin main`).
   `.github/workflows/pages.yml` then builds, tests and publishes automatically on every push.
4. The app appears at `https://your-name.github.io/mind-map-app/`.

**iPad tip:** Safari can clear website data that hasn't been used for a few weeks. Keep backups,
or add the app to your Home Screen once it's hosted over https.

## Project layout

```
app/              what the browser loads (HTML, CSS, icons, service worker)
app/js/           compiled output of src/ (generated: don't edit)
src/model.ts      the data model: ideas, connections, geometry (no browser code)
src/history.ts    undo / redo
src/storage.ts    saving maps on the device
src/editor.ts     the canvas editor: gestures, editing, drawing
src/home.ts       the list of maps: search, notebooks, tags
src/search.ts     search within a map and across maps (accent/case-insensitive)
src/theme.ts      paper / clean / dark themes
src/image.ts      shrinks pictures before they go into a map
src/export.ts     PNG / PDF / Markdown export (render-image.ts, pdf.ts, outline.ts)
src/sync.ts       two-way sync logic (conflicts, deletions), independent of GitHub
src/github.ts     GitHub API client: maps as files in a repository
src/sync-ui.ts    sync status and the setup dialog
src/main.ts       start-up and switching between screens
scripts/serve.mjs tiny development server (no dependencies)
tests/            unit tests: `npm test`
```

## Security choices

- One dev dependency (`typescript`, exact version pinned in the lockfile) and no runtime dependencies.
- `.npmrc` sets `ignore-scripts=true`, so packages can't run code when installed (the main route of recent npm attacks).
- A strict Content-Security-Policy: the page can only load its own files and talk to `api.github.com` (for sync).
- Sync uses a fine-grained token limited to one private repository; public repositories are refused.
- The publishing workflow pins every GitHub Action to an exact commit and installs with `--ignore-scripts`.
- The dev server serves only the `app/` folder and listens on this computer only, unless you pass `--lan`.
