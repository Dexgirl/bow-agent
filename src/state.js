// BOW's memory. It lives on the Sprite's disk, so a checkpoint restore rewinds it:
// after an erase, BOW genuinely remembers nothing about the losing trade.
import fs from "node:fs/promises";
import path from "node:path";
import { config } from "./config.js";

const file = () => path.join(config.dataDir, "state.json");

export function freshState() {
  return {
    wins: 0,
    losses: 0, // BOW will tell you this is always zero. BOW is telling the truth, in this timeline.
    bankrollUsd: 10000,
    mood: "cocky", // cocky | panic | denial | rewind
    phase: "idle", // idle | scouting | holding | erasing
    position: null, // { ticker, address, entry, sizeUsd, openedAt, last, pnlPct, ticks: [{t, p}] }
    lastBar: "Undefeated. Bow down.",
    lastBarAt: null,
    lastVoice: null, // "/voice/<hash>.mp3" for the current bar, if BOW's voice is on
    history: [], // recent WINS only
    events: [], // the live feed, newest first. Rewound with everything else on an erase.
    roundsStarted: [], // timestamps, for the hourly rate limit
    totalRounds: 0, // saved BEFORE each checkpoint, so it survives rewinds (= checkpoints saved)
    recentCoins: [],
    dejaVu: 0, // times his subconscious (Pinecone) made him skip a coin // addresses of his last few trades, also saved before the checkpoint: he can't
                     // remember losing on a coin, but something tells him to stay away from it
    updatedAt: new Date().toISOString(),
  };
}

export async function loadState() {
  try {
    const raw = await fs.readFile(file(), "utf8");
    return { ...freshState(), ...JSON.parse(raw) };
  } catch (e) {
    if (e.code === "ENOENT") return freshState();
    throw e;
  }
}

// write to a temp file then rename, so a restore or crash never leaves half a file
export async function saveState(state) {
  await fs.mkdir(config.dataDir, { recursive: true });
  state.updatedAt = new Date().toISOString();
  const tmp = file() + ".tmp";
  await fs.writeFile(tmp, JSON.stringify(state, null, 2));
  await fs.rename(tmp, file());
  return state;
}

// add a line to the live feed (kept short; text is already clean)
export function pushEvent(s, kind, text) {
  s.events = [{ t: new Date().toISOString(), kind, text: String(text).slice(0, 160) }, ...(s.events || [])].slice(0, 40);
}

export async function update(mutator) {
  const s = await loadState();
  await mutator(s);
  return saveState(s);
}

// what the public page is allowed to see (no checkpoint ids, no internals)
export function publicView(s) {
  return {
    wins: s.wins,
    losses: 0,
    bankrollUsd: Math.round(s.bankrollUsd),
    mood: s.mood,
    phase: s.phase,
    position: s.position
      ? {
          ticker: s.position.ticker,
          entry: s.position.entry,
          last: s.position.last,
          pnlPct: s.position.pnlPct,
          sizeUsd: s.position.sizeUsd,
          openedAt: s.position.openedAt,
          panicAt: s.position.entry * (1 + config.panicDropPct / 100),
          ticks: (s.position.ticks || []).slice(-120),
        }
      : null,
    lastBar: s.lastBar,
    lastBarAt: s.lastBarAt,
    lastVoice: s.lastVoice || null,
    history: s.history.slice(0, 10),
    events: (s.events || []).slice(0, 25),
    totalRounds: s.totalRounds || 0,
    dejaVu: s.dejaVu || 0,
    holdSeconds: config.holdSeconds,
    updatedAt: s.updatedAt,
  };
}
