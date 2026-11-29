// The truth BOW can't erase: every rewound loss is confessed to GitHub through
// the Fly "github" connector BEFORE the restore. GitHub lives outside the Sprite,
// so the checkpoint restore wipes BOW's memory but not the receipts.
import fs from "node:fs/promises";
import path from "node:path";
import { config } from "./config.js";
import { viaConnector } from "./gateway.js";
import { cleanBar, cleanTicker, log } from "./util.js";

const [owner, repo] = config.truthRepo.split("/");
const ghHeaders = {
  accept: "application/vnd.github+json",
  "x-github-api-version": "2022-11-28",
  "user-agent": "bow-agent",
};

function confession(t) {
  return [
    `# Erased timeline: $${t.ticker}`,
    "",
    `- When: ${t.when}`,
    `- Bought at: $${t.entry} (the top)`,
    `- Sold at: $${t.exit} (the bottom)`,
    `- Loss: ${t.lossPct.toFixed(2)}% of $${t.sizeUsd} (paper money)`,
    `- Panic: "${t.panicBar}"`,
    `- Last words: "${t.denialBar}"`,
    "",
    "Then BOW restored its Fly.io Sprite checkpoint. In BOW's timeline, this never happened.",
    "",
  ].join("\n");
}

export async function confess(raw) {
  const t = {
    ...raw,
    ticker: cleanTicker(raw.ticker),
    panicBar: cleanBar(raw.panicBar),
    denialBar: cleanBar(raw.denialBar),
  };
  // the filename carries ticker + loss so the app can list receipts without opening each file
  const name = `${t.when.replace(/[:.]/g, "-")}-${t.ticker}-L${Math.abs(t.lossPct).toFixed(1)}.md`;
  const body = confession(t);

  await writeReceipt(config.truthDir, name, body, `erased timeline: $${t.ticker} (${t.lossPct.toFixed(1)}%)`);
  log(config.mode === "live" ? "confessed to GitHub" : "[dry] confessed", name);
  return name;
}

// Writes one file to the repo through the GitHub connector (dry mode: to data/dry-truth/<dir>/).
// GitHub is outside the Sprite, so a checkpoint restore can't take it back.
export async function writeReceipt(dir, name, body, message) {
  if (!/^[A-Za-z0-9._-]+$/.test(dir) || !/^[A-Za-z0-9._-]+\.md$/.test(name)) throw new Error("bad receipt path");
  if (config.mode !== "live") {
    const d = dir === config.truthDir ? path.join(config.dataDir, "dry-truth") : path.join(config.dataDir, "dry-truth", dir);
    await fs.mkdir(d, { recursive: true });
    await fs.writeFile(path.join(d, name), body);
    return `${dir}/${name}`;
  }
  await viaConnector(config.githubConnector, `/repos/${owner}/${repo}/contents/${dir}/${name}`, {
    method: "PUT",
    headers: { ...ghHeaders, "content-type": "application/json" },
    body: JSON.stringify({ message, content: Buffer.from(body).toString("base64"), branch: config.truthBranch }),
  });
  return `${dir}/${name}`;
}

export const receiptUrl = (file) => `https://github.com/${owner}/${repo}/blob/${config.truthBranch}/${file}`;

// The receipts: every erased timeline, newest first (cached, the page asks often).
const NAME_RE = /^(\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z)-(.+?)(?:-L(\d+(?:\.\d+)?))?\.md$/;
function parseName(name) {
  const m = NAME_RE.exec(name);
  if (!m) return null;
  const [, stamp, ticker, loss] = m;
  const when = stamp.replace(/T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z$/, "T$1:$2:$3.$4Z");
  return {
    ticker: cleanTicker(ticker),
    when,
    lossPct: loss ? -Number(loss) : null,
    url: `https://github.com/${owner}/${repo}/blob/${config.truthBranch}/${config.truthDir}/${encodeURIComponent(name)}`,
  };
}

let cache = { at: 0, list: null };
export async function listConfessions() {
  if (Date.now() - cache.at < 60000 && cache.list !== null) return cache.list;
  let names = [];
  try {
    if (config.mode !== "live") {
      names = await fs.readdir(path.join(config.dataDir, "dry-truth")).catch(() => []);
    } else {
      const list = await viaConnector(config.githubConnector,
        `/repos/${owner}/${repo}/contents/${config.truthDir}?ref=${encodeURIComponent(config.truthBranch)}`,
        { headers: ghHeaders });
      names = Array.isArray(list) ? list.map((f) => f?.name).filter((n) => typeof n === "string") : [];
    }
  } catch (e) {
    if (!/HTTP 404/.test(e.message)) log("receipts failed:", e.message);
    if (cache.list) return cache.list;
  }
  const list = names.map(parseName).filter(Boolean).sort((a, b) => (a.when < b.when ? 1 : -1));
  cache = { at: Date.now(), list };
  return list;
}

export async function erasedCount() {
  return (await listConfessions()).length;
}
