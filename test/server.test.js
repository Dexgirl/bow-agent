// The public server must be read-only, serve only whitelisted files, and send
// strict security headers.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 18000 + Math.floor(Math.random() * 1000);
const base = `http://127.0.0.1:${PORT}`;
let child;

before(async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "bow-srv-"));
  child = spawn(process.execPath, [path.join(root, "src/server.js")], {
    env: { ...process.env, BOW_MODE: "dry", BOW_DATA_DIR: dataDir, PORT: String(PORT) },
    stdio: "ignore",
  });
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(`${base}/healthz`)).ok) return; } catch { /* booting */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("server did not start");
});
after(() => child?.kill());

test("state API is public and safe", async () => {
  const res = await fetch(`${base}/api/state`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-security-policy"), /default-src 'self'/);
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  const s = await res.json();
  assert.equal(s.losses, 0);
  assert.ok(!("roundsStarted" in s), "internals stay private");
  assert.ok(!/"checkpoint"\s*:/.test(JSON.stringify(s)), "no checkpoint ids leak");
  assert.ok(Array.isArray(s.events), "the live feed is public");
});

test("receipts are listed", async () => {
  const r = await (await fetch(`${base}/api/receipts`)).json();
  assert.ok(Array.isArray(r.receipts));
  assert.equal(typeof r.count, "number");
});

test("only whitelisted files are served", async () => {
  assert.equal((await fetch(`${base}/`)).status, 200);
  assert.equal((await fetch(`${base}/app.js`)).status, 200);
  assert.equal((await fetch(`${base}/img/bow_2_panic.webp`)).status, 200);
  assert.equal((await fetch(`${base}/audio/rewind.mp3`)).status, 200);
  assert.equal((await fetch(`${base}/../package.json`)).status, 404);
  assert.equal((await fetch(`${base}/%2e%2e/src/config.js`)).status, 404);
  assert.equal((await fetch(`${base}/data/state.json`)).status, 404);
  assert.equal((await fetch(`${base}/voice/../state.json`)).status, 404);
  assert.equal((await fetch(`${base}/voice/0123456789abcdef.mp3`)).status, 404);
});

test("nobody on the internet can make BOW trade", async () => {
  assert.equal((await fetch(`${base}/api/state`, { method: "POST" })).status, 405);
  assert.equal((await fetch(`${base}/api/round`, { method: "POST" })).status, 405);
  assert.equal((await fetch(`${base}/api/round`)).status, 404);
});

test("files added after boot (a git pull) get served", async () => {
  const f = path.join(root, "public", `pulled-later-${PORT}.webp`);
  await fs.writeFile(f, "new");
  await new Promise((r) => setTimeout(r, 2100)); // the re-list is throttled to every 2 s
  try {
    assert.equal((await fetch(`${base}/pulled-later-${PORT}.webp`)).status, 200);
  } finally {
    await fs.rm(f, { force: true });
  }
});
