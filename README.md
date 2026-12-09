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
| Share | **Export** → PNG image, PDF (one page), or Markdown outline. On iPad, files go to the Files app (Downloads) |
| Pan / zoom | Drag empty space; mouse wheel or pinch |
| Delete | Select, then **Del** or ⌫ (empty ideas disappear on their own) |
| Undo / redo | **Ctrl+Z** / **Ctrl+Shift+Z** (or the ↶ ↷ buttons) |
| Fit everything on screen | ⤢ or **Ctrl+0** |

Maps save automatically in the browser on this device. Use ⤓ on the home screen to download a
backup file, and **Import** to load one, which is also how you move a map between devices until sync arrives.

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
src/home.ts       the list of maps
src/export.ts     PNG / PDF / Markdown export (render-image.ts, pdf.ts, outline.ts)
src/main.ts       start-up and switching between screens
scripts/serve.mjs tiny development server (no dependencies)
tests/            unit tests: `npm test`
```

## Security choices

- One dev dependency (`typescript`, exact version pinned in the lockfile) and no runtime dependencies.
- `.npmrc` sets `ignore-scripts=true`, so packages can't run code when installed (the main route of recent npm attacks).
- A strict Content-Security-Policy: the page can only load its own files and can't talk to other servers.
- The dev server serves only the `app/` folder and listens on this computer only, unless you pass `--lan`.
