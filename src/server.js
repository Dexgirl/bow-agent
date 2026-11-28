// BOW's public page + read-only API, served on the Sprite's URL (port 8080).
// The public can WATCH. Nobody on the internet can make BOW trade or erase:
// rounds only start from inside the Sprite (cli.js) or the optional autoplay.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { config } from "./config.js";
import { loadState, publicView } from "./state.js";
import { erasedCount, listConfessions } from "./truth.js";
import { onBoot, runRound } from "./trader.js";
import { voiceFile } from "./voice.js";
import { log, sleep } from "./util.js";

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".webp": "image/webp", ".png": "image/png", ".mp3": "audio/mpeg",
  ".ico": "image/x-icon", ".svg": "image/svg+xml", ".woff2": "font/woff2" };

// whitelist: only files that exist in public/ at startup can ever be served
function buildRoutes() {
  const routes = new Map();
  const walk = (dir, prefix) => {
    if (!fs.existsSync(dir)) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full, `${prefix}${e.name}/`);
      else if (TYPES[path.extname(e.name)]) routes.set(`/${prefix}${e.name}`, full);
    }
  };
  walk(config.publicDir, "");
  routes.set("/", path.join(config.publicDir, "index.html"));
  return routes;
}
let routes = buildRoutes();
let routesBuiltAt = 0;

const SECURITY_HEADERS = {
  "content-security-policy": "default-src 'self'; img-src 'self' data:; media-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
};

function send(res, code, body, type = "text/plain; charset=utf-8", extra = {}) {
  res.writeHead(code, { "content-type": type, ...SECURITY_HEADERS, ...extra });
  res.end(body);
}

async function handle(req, res) {
  if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, "read-only");
  const url = new URL(req.url, "http://bow.local");

  if (url.pathname === "/api/state") {
    const s = await loadState();
    const body = JSON.stringify({
      ...publicView(s),
      autoplay: autoplayOn,
      nextRoundAt,
      resting,
      maxPerHour: config.maxRoundsPerHour,
      erasedTimelines: await erasedCount(),
      truthUrl: `https://github.com/${config.truthRepo}/tree/${config.truthBranch}/${config.truthDir}`,
      hasAnthem: routes.has("/audio/anthem.mp3"),
    });
    return send(res, 200, body, "application/json; charset=utf-8", { "cache-control": "no-store" });
  }
  if (url.pathname === "/api/receipts") {
    const list = (await listConfessions()).slice(0, 60);
    return send(res, 200, JSON.stringify({ count: (await listConfessions()).length, receipts: list }),
      "application/json; charset=utf-8", { "cache-control": "no-store" });
  }
  if (url.pathname === "/healthz") return send(res, 200, "ok");

  // BOW's voice clips (only exact hash-named mp3s from data/voice)
  if (url.pathname.startsWith("/voice/")) {
    const f = voiceFile(url.pathname.slice("/voice/".length));
    if (!f || !fs.existsSync(f)) return send(res, 404, "not found");
    res.writeHead(200, { "content-type": "audio/mpeg", "cache-control": "public, max-age=86400", ...SECURITY_HEADERS });
    if (req.method === "HEAD") return res.end();
    return fs.createReadStream(f).on("error", () => res.end()).pipe(res);
  }

  let file = routes.get(url.pathname);
  if (!file && Date.now() - routesBuiltAt > 2_000) {
    // a `git pull` may have added files since boot: re-list public/ (at most every 2 s)
    routes = buildRoutes();
    routesBuiltAt = Date.now();
    file = routes.get(url.pathname);
  }
  if (!file) return send(res, 404, "not found");
  const type = TYPES[path.extname(file)] || "application/octet-stream";
  res.writeHead(200, { "content-type": type, "cache-control": "public, max-age=300", ...SECURITY_HEADERS });
  if (req.method === "HEAD") return res.end();
  fs.createReadStream(file).on("error", () => res.end()).pipe(res);
}

// Optional: BOW trades on its own while the Sprite is awake (BOW_AUTOPLAY=1).
// After every erase the Sprite restarts, this service boots again, and the
// loop picks up from the rewound state. Capped by BOW_MAX_ROUNDS_PER_HOUR.
const autoplayOn = process.env.BOW_AUTOPLAY === "1";
let nextRoundAt = null; // shown on the page as "Next trade in 42s"
let resting = null; // "limit" while BOW waits out his trades-per-hour cap
async function autoplay() {
  const gap = Number(process.env.BOW_AUTOPLAY_GAP_SECONDS || 20) * 1000;
  const wait = async (ms) => { nextRoundAt = new Date(Date.now() + ms).toISOString(); await sleep(ms); nextRoundAt = null; };
  await wait(20000);
  for (;;) {
    const r = await runRound();
    log("autoplay round:", r.result);
    if (r.result === "rate-limited") {
      resting = "limit";
      await wait(Math.max(5000, (r.freeAt || 0) - Date.now() + 1000)); // exactly until a slot frees up
      resting = null;
    } else {
      await wait(gap);
    }
  }
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((e) => { log("request error:", e.message); send(res, 500, "error"); });
});
server.listen(config.port, async () => {
  log(`BOW listening on :${config.port} (${config.mode} mode)`);
  try { await onBoot(); } catch (e) { log("boot:", e.message); }
  routes = buildRoutes(); // pick up an anthem uploaded after deploy
  if (autoplayOn) autoplay();
});
