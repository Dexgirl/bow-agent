// Talks to the Sprite's own checkpoint system with `sprite-env`.
// Commands run with execFile and fixed arguments: no shell, nothing from the
// outside world is ever passed in except a sanitised comment string.
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { config } from "./config.js";
import { log } from "./util.js";

function run(args) {
  return new Promise((resolve, reject) => {
    execFile("sprite-env", args, { timeout: 60000, maxBuffer: 1 << 20 }, (err, stdout, stderr) => {
      if (err) return reject(new Error(`sprite-env ${args[0]} ${args[1]} failed: ${stderr || err.message}`));
      resolve(stdout);
    });
  });
}

// "before aping $WIF" -> checkpoint id like "v7"
export async function checkpoint(comment) {
  const safe = String(comment).replace(/[^A-Za-z0-9 $._:-]/g, "").slice(0, 80);
  if (config.mode !== "live") return dryCheckpoint(safe);
  const out = await run(["checkpoints", "create", "--comment", safe]);
  const m = out.match(/ID:\s*(v\d+)/);
  if (!m) throw new Error("could not read checkpoint id from sprite-env output");
  log("checkpoint", m[1], safe);
  return m[1];
}

// Rewinds the whole Sprite. In live mode this restarts the environment,
// so this process dies shortly after the call returns. That's the point.
export async function restore(id) {
  if (!/^v\d+$/.test(id)) throw new Error("bad checkpoint id");
  if (config.mode !== "live") return dryRestore(id);
  log("restoring", id, "- see you in the other timeline");
  await run(["checkpoints", "restore", id]);
}

// ---- dry mode: copies state.json aside and puts it back, to mimic a restore ----
const dryDir = () => path.join(config.dataDir, "dry-checkpoints");

async function dryCheckpoint(comment) {
  await fs.mkdir(dryDir(), { recursive: true });
  const n = (await fs.readdir(dryDir())).length + 1;
  const id = `v${n}`;
  const src = path.join(config.dataDir, "state.json");
  try {
    await fs.copyFile(src, path.join(dryDir(), `${id}.json`));
  } catch {
    await fs.writeFile(path.join(dryDir(), `${id}.json`), "{}");
  }
  log("[dry] checkpoint", id, comment);
  return id;
}

async function dryRestore(id) {
  const snap = path.join(dryDir(), `${id}.json`);
  const raw = await fs.readFile(snap, "utf8");
  if (raw.trim() === "{}") await fs.rm(path.join(config.dataDir, "state.json"), { force: true });
  else await fs.writeFile(path.join(config.dataDir, "state.json"), raw);
  log("[dry] restored", id);
}
