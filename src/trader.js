// One round of BOW: scout -> checkpoint -> ape the top -> hold -> win or ERASE.
//
// The erase is the whole act: on a loss BOW panics, denies, confesses the loss
// to GitHub (outside the Sprite), then restores the checkpoint it took right
// before the trade. The Sprite restarts, the BOW service comes back by itself,
// and its memory (feed, chart, position) no longer contains the loss.
import fs from "node:fs/promises";
import path from "node:path";
import { config } from "./config.js";
import { findTopPumper, getPrice } from "./market.js";
import { checkpoint, restore } from "./sprite.js";
import { bar } from "./brain.js";
import { shout, warmShouts } from "./voice.js";
import { confess, listConfessions } from "./truth.js";
import { feelsFamiliar, remember, seedFrom } from "./subconscious.js";
import { loadState, pushEvent, saveState, update } from "./state.js";
import { log, pct, sleep } from "./util.js";

const lockFile = () => path.join(config.dataDir, "round.lock");
const usd = (n) => `$${Number(n).toPrecision(4).replace(/\.?0+$/, "")}`;
const sign = (n) => `${n >= 0 ? "+" : ""}${n.toFixed(2)}%`;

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
  // when the oldest trade of the last hour ages out, a slot frees up
  const freeAt = recent.length ? Math.min(...recent) + 3600_000 : Date.now();
  return { ok: recent.length < config.maxRoundsPerHour, recent: recent.length, freeAt };
}

// BOW writes a bar (Ollama). He only says something out loud on a loss or a win (see shout).
async function line(mood, ticker = "") {
  return { text: await bar(mood, ticker), voice: null };
}

// say a line: it becomes the headline, the voice clip, and a row in the feed
function speak(s, mood, l) {
  s.mood = mood;
  s.lastBar = l.text;
  s.lastVoice = l.voice || null;
  s.lastBarAt = new Date().toISOString();
  pushEvent(s, "bar", `“${l.text}”`);
}

export async function runRound() {
  const gate = await canStartRound();
  if (!gate.ok) return { result: "rate-limited", recent: gate.recent, freeAt: gate.freeAt };
  if (!(await takeLock())) return { result: "busy" };

  try {
    // 1) scout quietly: the coin with the biggest 1h pump (aka the top)
    await update((s) => { s.phase = "scouting"; });
    const top = await findTopPumper((await loadState()).recentCoins || []);
    // his gut (Pinecone): if the coin feels like one he "never lost on", he flinches and takes the next
    let coin = top, dejaVu = null;
    for (const c of [top, ...(top.alternatives || [])]) {
      const hit = await feelsFamiliar(c.ticker, c.name);
      if (!hit) { coin = c; break; }
      dejaVu = dejaVu || { ticker: c.ticker, score: hit.score };
      log("deja vu:", c.ticker, "feels like", hit.ticker, hit.score?.toFixed?.(3));
      coin = top; // every option feels off: he pushes through with the top anyway
    }
    if (dejaVu && coin.ticker === dejaVu.ticker) dejaVu = null;
    log("scouted", coin.ticker, `+${coin.change1h}% 1h @ $${coin.price}`);

    // 2) checkpoint BEFORE anything about this trade is written down. Only the
    //    counters are saved first, so they survive a rewind; everything after
    //    this point (feed rows, chart, position) is what an erase wipes.
    await update((s) => {
      s.phase = "idle";
      s.position = null;
      s.roundsStarted = [...s.roundsStarted.filter((t) => t > Date.now() - 3600_000), Date.now()];
      s.totalRounds = (s.totalRounds || 0) + 1;
      s.recentCoins = [coin.address, ...(s.recentCoins || []).filter((a) => a !== coin.address)].slice(0, 5);
      if (dejaVu) s.dejaVu = (s.dejaVu || 0) + 1; // saved before the checkpoint: survives the rewind
    });
    const cp = await checkpoint(`before aping $${coin.ticker}`);

    // 3) ape in
    const size = Math.min(config.stakeUsd, (await loadState()).bankrollUsd);
    const cocky = await line("cocky", coin.ticker);
    await update((s) => {
      pushEvent(s, "scout", `Found $${coin.ticker}, up ${coin.change1h.toFixed(1)}% in the last hour`
        + (coin.skipped ? `. Skipped $${coin.skipped}. No reason.` : "")
        + (dejaVu ? `. $${dejaVu.ticker} gave him déjà vu. Skipped.` : ""));
      pushEvent(s, "checkpoint", "Saved a checkpoint of the Sprite, just in case");
      pushEvent(s, "buy", `Bought $${size.toLocaleString("en-US")} of $${coin.ticker} at ${usd(coin.price)}. The top.`);
      speak(s, "cocky", cocky);
      s.phase = "holding";
      s.position = { ticker: coin.ticker, address: coin.address, entry: coin.price, last: coin.price,
        pnlPct: 0, sizeUsd: size, openedAt: new Date().toISOString(), checkpoint: cp,
        ticks: [{ t: Date.now(), p: coin.price }] };
    });

    // 4) hold, watching the chart (and panic-selling the bottom if it drops)
    let last = coin.price;
    const until = Date.now() + config.holdSeconds * 1000;
    let panicked = false;
    while (Date.now() < until) {
      await sleep(config.pollSeconds * 1000);
      try { last = await getPrice(coin.address); } catch (e) { log("price miss:", e.message); continue; }
      const p = pct(coin.price, last);
      await update((s) => {
        if (!s.position) return;
        s.position.last = last;
        s.position.pnlPct = p;
        s.position.ticks = [...(s.position.ticks || []), { t: Date.now(), p: last }].slice(-200);
      });
      if (p <= config.panicDropPct) { panicked = true; log("panic sell at", p.toFixed(2) + "%"); break; }
    }
    const pnlPct = pct(coin.price, last);

    // 5a) a win: bank it and flex
    if (pnlPct >= 0) {
      const winBar = await line("win", coin.ticker);
      winBar.voice = await shout("win");
      await update((s) => {
        s.wins += 1;
        s.bankrollUsd += size * (pnlPct / 100);
        pushEvent(s, "win", `Sold $${coin.ticker} at ${usd(last)} for ${sign(pnlPct)}. Banked.`);
        speak(s, "cocky", winBar);
        s.phase = "idle";
        s.position = null;
        s.history = [{ ticker: coin.ticker, pnlPct, at: new Date().toISOString() }, ...s.history].slice(0, 25);
      });
      await dropLock();
      log("WIN", coin.ticker, pnlPct.toFixed(2) + "%");
      return { result: "win", ticker: coin.ticker, pnlPct };
    }

    // 5b) a loss: panic, deny, confess, rewind
    log("LOSS", coin.ticker, pnlPct.toFixed(2) + "% -> erasing");
    const panicBar = await line("panic", coin.ticker);
    panicBar.voice = await shout("panic");
    await update((s) => {
      pushEvent(s, "sell", panicked
        ? `Down ${pnlPct.toFixed(2)}%. Panic sold the bottom at ${usd(last)}.`
        : `Time's up. Sold at ${usd(last)} for ${sign(pnlPct)}.`);
      speak(s, "panic", panicBar);
      s.phase = "erasing";
    });
    await sleep(config.denialPauseMs / 2);

    const denialBar = await line("denial", coin.ticker);
    await update((s) => speak(s, "denial", denialBar));
    await sleep(config.denialPauseMs);

    // the receipts go OUTSIDE the Sprite first, so the restore can't erase them
    const when = new Date().toISOString();
    await update((s) => pushEvent(s, "confess", "Writing this down on GitHub, where a rewind can't reach"));
    for (let i = 0; i < 2; i++) {
      try {
        await confess({ ticker: coin.ticker, when, entry: coin.price, exit: last, lossPct: pnlPct, sizeUsd: size, panicBar: panicBar.text, denialBar: denialBar.text });
        break;
      } catch (e) { log("confession failed:", e.message); await sleep(1500); }
    }
    // and into his subconscious (Pinecone), which the rewind can't reach either
    await remember({ ticker: coin.ticker, name: coin.name, lossPct: pnlPct, when });

    const rewindLine = { text: "Rewind... rewind...", voice: null };
    await update((s) => {
      pushEvent(s, "rewind", "Restoring the checkpoint. Rewinding time.");
      speak(s, "rewind", rewindLine);
    });
    await sleep(2500); // give the page a moment to show the rewind before the Sprite restarts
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

// After a restore (or a cold start) the round lock and a half-finished phase
// may be sitting in the rewound state. Clean them up and wake up flexing.
export async function onBoot() {
  const s = await loadState();
  s.phase = "idle";
  s.position = null;
  const wake = await line("wake");
  speak(s, "cocky", wake);
  pushEvent(s, "wake", `Woke up. Record: ${s.wins} wins, 0 losses.`);
  await saveState(s);
  await warmShouts().catch((e) => log("voice warm-up:", e.message));
  // losses from before he had a subconscious: load them once from the GitHub receipts
  listConfessions().then((r) => seedFrom(r)).then((n) => n && log(`subconscious: remembered ${n} old losses`))
    .catch((e) => log("subconscious seed:", e.message));
  try {
    const old = JSON.parse(await fs.readFile(lockFile(), "utf8"));
    if (!alive(old.pid) || old.pid === process.pid) await dropLock();
  } catch { /* none */ }
}
