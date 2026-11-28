// BOW's real voice: ElevenLabs text-to-speech (Eleven v3, which reads [tags]
// as acting directions), called through a Fly.io Custom API connector so the
// key never touches the Sprite. Each line becomes a short mp3 in data/voice/.
// Those files live on the Sprite's disk, so an erase rewinds them too.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { config } from "./config.js";
import { gatewayUrl } from "./gateway.js";
import { log } from "./util.js";

// how BOW performs each mood (ElevenLabs audio tags)
const ACT = {
  cocky: (t) => `[mischievously] ${t} [laughs]`,
  panic: (t) => `[gasps] [worried] ${t}`,
  denial: (t) => `[sarcastic] ${t} [sighs]`,
  win: (t) => `[excited] [shouts] ${t} [laughs]`,
  wake: (t) => `[happily] ${t}`,
  rewind: (t) => `[whispers] ${t}`,
};

const dir = () => path.join(config.dataDir, "voice");
const made = []; // timestamps of clips made by this process (hourly budget)

// BOW only speaks when it hits hard: the panic sell on a loss, and taking profit.
// Short outbursts, recorded once at boot and reused, so they cost credits only once.
export const SHOUTS = {
  panic: ["Nah, nah, nah! Sell it!", "It's dumping! Get me out!", "Red?! That ain't me!", "Sell! Sell! SELL!"],
  win: ["Bow to the undefeated!", "Undefeated. Like always.", "Another W. Bow down.", "Green candles, baby!"],
};

export async function shout(mood) {
  const pool = SHOUTS[mood];
  return pool ? speakLine(mood, pool[Math.floor(Math.random() * pool.length)]) : null;
}

// Record every outburst before any trade starts, so they're saved in every checkpoint
// (a clip first made during a losing trade would be rewound along with it).
export async function warmShouts() {
  for (const [mood, pool] of Object.entries(SHOUTS)) for (const t of pool) await speakLine(mood, t);
}

export const voiceFile = (name) => (/^[a-f0-9]{16}\.mp3$/.test(name) ? path.join(dir(), name) : null);

export async function speakLine(mood, text) {
  if (config.mode !== "live" || !config.voiceConnector) return null;
  const hourAgo = Date.now() - 3600_000;
  while (made.length && made[0] < hourAgo) made.shift();
  if (made.length >= config.voiceMaxPerHour) return null; // budget guard: stay quiet instead of overspending

  const script = (ACT[mood] || ACT.cocky)(String(text).replace(/\$/g, ""));
  const name = crypto.createHash("sha256").update(`${config.voiceId}|${config.voiceModel}|${script}`).digest("hex").slice(0, 16) + ".mp3";
  const file = path.join(dir(), name);
  try {
    await fs.access(file);
    return `/voice/${name}`; // same line, same voice: reuse it
  } catch { /* not made yet */ }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), config.httpTimeoutMs);
  try {
    const url = gatewayUrl(config.voiceConnector, `/v1/text-to-speech/${encodeURIComponent(config.voiceId)}?output_format=mp3_44100_64`);
    const res = await fetch(url, {
      method: "POST",
      signal: ctrl.signal,
      headers: { "content-type": "application/json", accept: "audio/mpeg" },
      body: JSON.stringify({ text: script, model_id: config.voiceModel }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 160)}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 1000 || buf.length > 4_000_000) throw new Error(`odd audio size ${buf.length}`);
    await fs.mkdir(dir(), { recursive: true });
    await fs.writeFile(file, buf);
    made.push(Date.now());
    return `/voice/${name}`;
  } catch (e) {
    log("voice skipped:", e.message);
    return null;
  } finally {
    clearTimeout(timer);
  }
}
