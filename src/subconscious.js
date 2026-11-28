// BOW's subconscious, kept in Pinecone through a Fly.io Sprites connector.
//
// A rewind wipes BOW's memory, but just before each restore every erased loss is
// also written here, outside the Sprite, where the rewind can't reach. BOW never
// reads it on purpose. Before he buys, he only asks: "does this coin feel familiar?"
// Pinecone embeds who the coin is (its name), so a loss on $SANTA can make $XMAS
// feel off. When it does, he flinches and buys something else. He can't say why.
import fs from "node:fs/promises";
import path from "node:path";
import { config } from "./config.js";
import { viaConnector } from "./gateway.js";
import { cleanName, cleanTicker, log } from "./util.js";

const NS = "losses";
// "documents" = Pinecone document index (API 2026-07); "records" = integrated index (Records API).
// Whichever kind was made in the Pinecone console, BOW figures it out on the first call.
let mode = null;

export const subconsciousOn = () => config.mode === "live" && Boolean(config.memoryConnector);

// what gets embedded: who the coin is, not the numbers
export function memoryText(ticker, name) {
  const t = cleanTicker(ticker);
  const n = cleanName(name);
  return n && n.toLowerCase() !== t.toLowerCase() ? `${n} ($${t})` : `$${t}`;
}

export const memoryId = (ticker, when) => `${cleanTicker(ticker)}-${Date.parse(when) || 0}`;

function call(upstream, body, version, ndjson = false) {
  return viaConnector(config.memoryConnector, upstream, {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": ndjson ? "application/x-ndjson" : "application/json",
      "x-pinecone-api-version": version,
    },
    body: ndjson ? body : JSON.stringify(body),
    timeoutMs: 8000,
  });
}

// a 400 on the documents API means this is a records-style index (and vice versa)
const wrongApi = (e) => /HTTP 400\b/.test(e.message);
const noNamespaceYet = (e) => /HTTP 404\b/.test(e.message);

async function upsert(docs) {
  const F = config.memoryField;
  const rows = docs.map((d) => ({ _id: d.id, [F]: d.text, ticker: d.ticker, lossPct: d.lossPct, when: d.when }));
  if (mode !== "records") {
    try {
      await call(`/namespaces/${NS}/documents/upsert`, { documents: rows }, "2026-07");
      mode = "documents";
      return;
    } catch (e) { if (mode === "documents" || !wrongApi(e)) throw e; }
  }
  await call(`/records/namespaces/${NS}/upsert`, rows.map((r) => JSON.stringify(r)).join("\n") + "\n", "2025-10", true);
  mode = "records";
}

async function nearest(text) {
  const F = config.memoryField;
  if (mode !== "records") {
    try {
      const r = await call(`/namespaces/${NS}/documents/search`,
        { score_by: [{ type: "embed", field: F, query: text }], top_k: 1, include_fields: ["ticker", "lossPct"] }, "2026-07");
      mode = "documents";
      const m = r?.matches?.[0];
      return m ? { score: Number(m._score), ticker: m.ticker, lossPct: m.lossPct } : null;
    } catch (e) {
      if (noNamespaceYet(e)) return null;
      if (mode === "documents" || !wrongApi(e)) throw e;
    }
  }
  try {
    const r = await call(`/records/namespaces/${NS}/search`, { query: { inputs: { text }, top_k: 1 }, fields: ["ticker", "lossPct"] }, "2025-10");
    mode = "records";
    const h = r?.result?.hits?.[0];
    return h ? { score: Number(h._score), ticker: h.fields?.ticker, lossPct: h.fields?.lossPct } : null;
  } catch (e) {
    if (noNamespaceYet(e)) return null;
    throw e;
  }
}

// called on a loss, after the GitHub confession and before the restore
export async function remember({ ticker, name, lossPct, when }) {
  if (!subconsciousOn()) return false;
  try {
    await upsert([{ id: memoryId(ticker, when), text: memoryText(ticker, name), ticker: cleanTicker(ticker), lossPct: Number(lossPct) || 0, when }]);
    return true;
  } catch (e) { log("subconscious: couldn't store the loss:", e.message); return false; }
}

// null = nothing comes to mind. Otherwise the memory it brushed against, and how strongly.
export async function feelsFamiliar(ticker, name) {
  if (!subconsciousOn()) return null;
  try {
    const hit = await nearest(memoryText(ticker, name));
    return hit && hit.score >= config.flinchScore ? hit : null;
  } catch (e) { log("subconscious: no answer:", e.message); return null; }
}

// for `bow memory <ticker> [name]`: the raw nearest memory and its score, to tune the flinch
export async function probe(ticker, name) {
  return { text: memoryText(ticker, name), threshold: config.flinchScore, nearest: await nearest(memoryText(ticker, name)) };
}

// losses confessed before the subconscious existed: load them once from the GitHub receipts
export async function seedFrom(receipts) {
  if (!subconsciousOn() || !receipts?.length) return 0;
  const marker = path.join(config.dataDir, "subconscious-seeded");
  try { await fs.access(marker); return 0; } catch { /* not seeded yet */ }
  const docs = receipts.slice(0, 90).map((r) => ({
    id: memoryId(r.ticker, r.when), text: memoryText(r.ticker), ticker: cleanTicker(r.ticker), lossPct: Number(r.lossPct) || 0, when: r.when,
  }));
  await upsert(docs);
  await fs.writeFile(marker, new Date().toISOString());
  return docs.length;
}
