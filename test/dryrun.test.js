// Dry-run tests: fake market, fake checkpoint/restore, fake connectors.
// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "bow-test-"));
Object.assign(process.env, {
  BOW_MODE: "dry",
  BOW_DATA_DIR: dataDir,
  BOW_HOLD_SECONDS: "1",
  BOW_POLL_SECONDS: "0.2",
  BOW_DENIAL_PAUSE_MS: "50",
  BOW_MAX_ROUNDS_PER_HOUR: "3",
});
const { runRound } = await import("../src/trader.js");
const { loadState } = await import("../src/state.js");
const { erasedCount } = await import("../src/truth.js");
const { cleanBar, cleanName, cleanTicker, isSolanaAddress } = await import("../src/util.js");

test("hostile text is neutralised", () => {
  assert.equal(cleanTicker("WIF<script>alert(1)</script>"), "WIFscriptalert1s"); // capped at 16
  assert.equal(cleanTicker(""), "UNKNOWN");
  assert.equal(cleanTicker("$XMAS"), "XMAS"); // the page adds its own $
  assert.equal(cleanName("Christmas <b>Coin</b>\n\u0000"), "Christmas bCoinb");
  assert.ok(!cleanBar("<img src=x onerror=alert(1)> yo").includes("<"));
  assert.equal(cleanBar("line one\nline two"), "line one / line two");
  assert.ok(isSolanaAddress("So11111111111111111111111111111111111111112"));
  assert.ok(!isSolanaAddress("../../etc/passwd"));
});

test("a losing trade gets confessed, then erased from BOW's memory", async () => {
  process.env.BOW_DRY_TREND = "down";
  const r = await runRound();
  assert.equal(r.result, "erased");
  const s = await loadState();
  assert.equal(s.wins, 0);
  assert.equal(s.losses, 0, "BOW has never lost");
  assert.equal(s.position, null, "the trade is gone from memory");
  assert.equal(s.phase, "idle");
  assert.equal(s.roundsStarted.length, 1, "the rate limit survives the rewind");
  assert.equal(s.totalRounds, 1, "the round counter survives the rewind");
  assert.ok(!s.events.some((e) => /WIFscript|Panic|Rewinding/.test(e.text)), "the losing trade vanished from the feed");
  const files = await fs.readdir(path.join(dataDir, "dry-truth"));
  assert.equal(files.length, 1, "but the confession survives");
  const body = await fs.readFile(path.join(dataDir, "dry-truth", files[0]), "utf8");
  assert.match(body, /Erased timeline: \$WIFscript/);
  assert.ok(!body.includes("<script"), "hostile ticker never reaches GitHub");
  assert.equal(await erasedCount(), 1);
  assert.match(files[0], /-WIFscript-L\d+\.\d\.md$/, "the loss is in the filename");
  const { listConfessions } = await import("../src/truth.js");
  const [rec] = await listConfessions();
  assert.equal(rec.ticker, "WIFscript");
  assert.ok(rec.lossPct < 0);
});

test("a winning trade is banked and flexed", async () => {
  process.env.BOW_DRY_TREND = "up";
  const r = await runRound();
  assert.equal(r.result, "win");
  const s = await loadState();
  assert.equal(s.wins, 1);
  assert.ok(s.bankrollUsd > 10000);
  assert.equal(s.history[0].ticker, "WIFscript");
  assert.equal(s.position, null);
  const kinds = s.events.map((e) => e.kind);
  for (const k of ["scout", "checkpoint", "buy", "win"]) assert.ok(kinds.includes(k), `feed shows ${k}`);
});

test("hourly cap stops runaway rounds", async () => {
  process.env.BOW_DRY_TREND = "up";
  assert.equal((await runRound()).result, "win"); // 3rd round this hour
  assert.equal((await runRound()).result, "rate-limited");
});

test("his subconscious stays quiet without a Pinecone connector (and in dry mode)", async () => {
  const { feelsFamiliar, remember } = await import("../src/subconscious.js");
  assert.equal(await feelsFamiliar("XMAS", "Christmas"), null);
  assert.equal(await remember({ ticker: "XMAS", lossPct: -3, when: new Date().toISOString() }), false);
});
