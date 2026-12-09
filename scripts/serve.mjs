// Minimal static file server for development. No dependencies.
//
//   node scripts/serve.mjs            -> http://localhost:5173 (this computer only)
//   node scripts/serve.mjs --lan      -> also reachable from your iPad/phone on the same Wi-Fi
//   node scripts/serve.mjs --watch    -> also recompiles TypeScript when you save a file
//   --port 8080                        -> pick a different port

import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { spawn } from "node:child_process";
import { networkInterfaces } from "node:os";
import { extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const lan = args.includes("--lan");
const watch = args.includes("--watch");
const portArg = args.indexOf("--port");
const port = portArg >= 0 ? Number(args[portArg + 1]) : 5173;

const projectDir = resolve(fileURLToPath(new URL("..", import.meta.url)));
const appDir = join(projectDir, "app");

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".map": "application/json; charset=utf-8",
  ".ico": "image/x-icon",
};

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? "/", "http://localhost");
    let rel = decodeURIComponent(url.pathname);
    if (rel.endsWith("/")) rel += "index.html";
    const file = normalize(join(appDir, rel));
    // Refuse anything outside the app folder (e.g. /../package.json).
    if (file !== appDir && !file.startsWith(appDir + sep)) {
      res.writeHead(403).end("Forbidden");
      return;
    }
    const info = await stat(file).catch(() => null);
    if (!info || !info.isFile()) {
      res.writeHead(404, { "Content-Type": "text/plain" }).end("Not found");
      return;
    }
    const body = await readFile(file);
    res.writeHead(200, {
      "Content-Type": TYPES[extname(file).toLowerCase()] ?? "application/octet-stream",
      "Cache-Control": "no-cache",
      "X-Content-Type-Options": "nosniff",
    });
    res.end(body);
  } catch {
    res.writeHead(500).end("Server error");
  }
});

server.listen(port, lan ? "0.0.0.0" : "127.0.0.1", () => {
  console.log(`\nMind Maps running at  http://localhost:${port}/`);
  if (lan) {
    for (const addrs of Object.values(networkInterfaces())) {
      for (const a of addrs ?? []) {
        if (a.family === "IPv4" && !a.internal) console.log(`On your iPad/phone:   http://${a.address}:${port}/`);
      }
    }
  } else {
    console.log("(add --lan to open it from your iPad or phone on the same Wi-Fi)");
  }
  console.log("Press Ctrl+C to stop.\n");
});

if (watch) {
  const tsc = spawn(process.execPath, [join(projectDir, "node_modules", "typescript", "bin", "tsc"), "--watch", "--preserveWatchOutput"], {
    cwd: projectDir,
    stdio: "inherit",
  });
  const stop = () => {
    tsc.kill();
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}
