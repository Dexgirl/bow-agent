// One round of BOW: scout -> checkpoint -> ape the top -> hold -> win or ERASE.
//
// The erase is the whole act: on a loss BOW panics, denies, confesses the loss
// to GitHub (outside the Sprite), then restores the checkpoint it took right
// before the trade. The Sprite restarts, the BOW service comes back by itself,
// and its memory no longer contains the loss. Record: still undefeated.
import fs from "node:fs/promises";
import path from "node:path";
import { config } from "./config.js";
import { findTopPumper, getPrice } from "./market.js";
import { checkpoint, restore } from "./sprite.js";
import { bar } from "./brain.js";
import { confess } from "./truth.js";
import { loadState, saveState, update } from "./state.js";
import { log, pct, sleep } from "./util.js";

const lockFile = () => path.join(config.dataDir, "round.lock");

function alive(pid) {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

async function takeLock() {
  await fs.mkdir(config.dataDir, { recursive: true });
  try {
    const old = JSON.parse(await fs.readFile(lockFile(), "utf8"));
    const tooOld = Date.now() - old.at > (config.holdSeconds + 300) * 1000;
    if (old.pid !== process.pid && alive(old.pid) && !tooOld) return false;
  } catch { /* no lock, or unreadable: fine */ }
  await fs.writeFile(lockFile(), JSON.stringify({ pid: process.pid, at: Date.now() }));
  return true;
}
const dropLock = () => fs.rm(lockFile(), { force: true });

export async function canStartRound() {
  const s = await loadState();
  const hourAgo = Date.now() - 3600_000;
  const recent = s.roundsStarted.filter((t) => t > hourAgo);
  return { ok: recent.length < config.maxRoundsPerHour, recent: recent.length };
}

export async function runRound() {
  const gate = await canStartRound();
  if (!gate.ok) return { result: "rate-limited", recent: gate.recent };
  if (!(await takeLock())) return { result: "busy" };

  try {
    // 1) scout: the coin with the biggest 1h pump (aka the top)
    await update((s) => { s.phase = "scouting"; });
    const coin = await findTopPumper();
    log("scouted", coin.ticker, `+${coin.change1h}% 1h @ $${coin.price}`);

    // 2) checkpoint BEFORE the trade. The round counter is saved first so the
    //    hourly limit survives restores; everything after this line can be erased.
    await update((s) => {
      s.phase = "idle";
      s.mood = "cocky";
      s.position = null;
      s.roundsStarted = [...s.roundsStarted.filter((t) => t > Date.now() - 3600_000), Date.now()];
    });
    const cp = await checkpoint(`before aping $${coin.ticker}`);

    // 3) ape in
    const cocky = await bar("cocky", coin.ticker);
    const size = Math.min(config.stakeUsd, (await loadState()).bankrollUsd);
    await update((s) => {
      s.phase = "holding";
      s.mood = "cocky";
      s.lastBar = cocky;
      s.position = { ticker: coin.ticker, address: coin.address, entry: coin.price, last: coin.price,
        pnlPct: 0, sizeUsd: size, openedAt: new Date().toISOString(), checkpoint: cp };
    });

    // 4) hold, watching the chart (and panic-selling the bottom if it drops)
    let last = coin.price;
    const until = Date.now() + config.holdSeconds * 1000;
    while (Date.now() < until) {
      await sleep(config.pollSeconds * 1000);
      try { last = await getPrice(coin.address); } catch (e) { log("price miss:", e.message); continue; }
      const p = pct(coin.price, last);
      await update((s) => { if (s.position) { s.position.last = last; s.position.pnlPct = p; } });
      if (p <= config.panicDropPct) { log("panic sell at", p.toFixed(2) + "%"); break; }
    }
    const pnlPct = pct(coin.price, last);

    // 5a) a win: bank it and flex
    if (pnlPct >= 0) {
      const winBar = await bar("win", coin.ticker);
      await update((s) => {
        s.wins += 1;
        s.bankrollUsd += size * (pnlPct / 100);
        s.mood = "cocky";
        s.phase = "idle";
        s.lastBar = winBar;
        s.position = null;
        s.history = [{ ticker: coin.ticker, pnlPct, at: new Date().toISOString() }, ...s.history].slice(0, 25);
      });
      await dropLock();
      log("WIN", coin.ticker, pnlPct.toFixed(2) + "%");
      return { result: "win", ticker: coin.ticker, pnlPct };
    }

    // 5b) a loss: panic, deny, confess, rewind
    log("LOSS", coin.ticker, pnlPct.toFixed(2) + "% -> erasing");
    const panicBar = await bar("panic", coin.ticker);
    await update((s) => { s.mood = "panic"; s.phase = "erasing"; s.lastBar = panicBar; });
    await sleep(config.denialPauseMs / 2);

    const denialBar = await bar("denial", coin.ticker);
    await update((s) => { s.mood = "denial"; s.lastBar = denialBar; });
    await sleep(config.denialPauseMs);

    // the receipts go OUTSIDE the Sprite first, so the restore can't erase them
    const when = new Date().toISOString();
    for (let i = 0; i < 2; i++) {
      try {
        await confess({ ticker: coin.ticker, when, entry: coin.price, exit: last, lossPct: pnlPct, sizeUsd: size, panicBar, denialBar });
        break;
      } catch (e) { log("confession failed:", e.message); await sleep(1500); }
    }

    await update((s) => { s.mood = "rewind"; s.lastBar = "Rewind... rewind..."; });
    await sleep(1500);
    await restore(cp); // live: the Sprite restarts now. dry: state.json goes back.
    return { result: "erased", ticker: coin.ticker, pnlPct, checkpoint: cp };
  } catch (e) {
    log("round failed:", e.message);
    await update((s) => { if (s.phase !== "erasing") s.phase = "idle"; }).catch(() => {});
    await dropLock();
    return { result: "error", error: e.message };
  } finally {
    if (config.mode !== "live") await dropLock();
  }
}

// After a restore (or a cold start) the round lock and half-finished phase
// may be sitting in the rewound state. Clean them up on boot.
export async function onBoot() {
  const s = await loadState();
  if (s.phase !== "idle" || s.position) {
    s.phase = "idle";
    s.position = null;
  }
  s.mood = "cocky";
  s.lastBar = await bar("wake");
  await saveState(s);
  try {
    const old = JSON.parse(await fs.readFile(lockFile(), "utf8"));
    if (!alive(old.pid) || old.pid === process.pid) await dropLock();
  } catch { /* none */ }
}
