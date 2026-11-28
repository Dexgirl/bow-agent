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
  const name = `${t.when.replace(/[:.]/g, "-")}-${t.ticker}.md`;
  const body = confession(t);

  if (config.mode !== "live") {
    const dir = path.join(config.dataDir, "dry-truth");
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, name), body);
    log("[dry] confessed", name);
    return name;
  }
  await viaConnector(config.githubConnector, `/repos/${owner}/${repo}/contents/${config.truthDir}/${name}`, {
    method: "PUT",
    headers: { ...ghHeaders, "content-type": "application/json" },
    body: JSON.stringify({
      message: `erased timeline: $${t.ticker} (${t.lossPct.toFixed(1)}%)`,
      content: Buffer.from(body).toString("base64"),
      branch: config.truthBranch,
    }),
  });
  log("confessed to GitHub", name);
  return name;
}

// How many timelines has BOW erased? (cached, the page asks often)
let cache = { at: 0, count: null };
export async function erasedCount() {
  if (Date.now() - cache.at < 60000 && cache.count !== null) return cache.count;
  let count = 0;
  try {
    if (config.mode !== "live") {
      count = (await fs.readdir(path.join(config.dataDir, "dry-truth")).catch(() => [])).length;
    } else {
      const list = await viaConnector(config.githubConnector,
        `/repos/${owner}/${repo}/contents/${config.truthDir}?ref=${encodeURIComponent(config.truthBranch)}`,
        { headers: ghHeaders });
      count = Array.isArray(list) ? list.filter((f) => f?.name?.endsWith(".md")).length : 0;
    }
  } catch (e) {
    if (!/HTTP 404/.test(e.message)) log("truth count failed:", e.message);
    count = cache.count ?? 0;
  }
  cache = { at: Date.now(), count };
  return count;
}
