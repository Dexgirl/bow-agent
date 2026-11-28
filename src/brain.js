// BOW's brain: Ollama Cloud, reached through the Fly "ollama" connector.
// It writes BOW's bars for each mood. It has no tools and can't take actions:
// the trading logic is plain code, and its words are cleaned before display.
import { config } from "./config.js";
import { viaConnector } from "./gateway.js";
import { cleanBar, cleanTicker, log } from "./util.js";

const SYSTEM = [
  "You are BOW, a tiny robot rapper and the most confident memecoin trader alive.",
  "You always buy the top and you never admit a loss.",
  "Reply with ONE or TWO short original rap lines, 25 words max, hip-hop flex style.",
  "No hashtags, no emojis, no slurs, no explicit content, no real people.",
  "Never give financial advice. Plain text only.",
].join(" ");

const MOOD_ASK = {
  cocky: (t) => `You just aped ${t} right at the top of a huge green candle. Flex about it.`,
  panic: (t) => `${t} is dumping hard right after you bought. Panic, breathless, voice cracking.`,
  denial: (t) => `You are about to rewind time so the ${t} loss never happened. Smug denial, "that ain't me".`,
  win: (t) => `${t} actually went up and you sold for a profit. Triumphant, call yourself undefeated.`,
  wake: () => `You just woke up. Your record is perfect. Remind everyone you have never lost.`,
};

// fallback lines if the brain is down, so the show never stops (all original)
const FALLBACK = {
  cocky: ["Aped {t} at the top with my chest out, no fear in me.", "Bought {t} on the wick, call it vision, call it me."],
  panic: ["Wait, {t} going red? Nah, nah, nah, that ain't me.", "Hold up, {t} bleeding, somebody stop the candle."],
  denial: ["Rewind, rewind. That {t} trade never happened.", "Roll it back. Ain't no L on my history."],
  win: ["{t} printed. Told you. Bow to the undefeated.", "Green on {t}, receipts for the fam, never defeated."],
  wake: ["Undefeated. Like always. Bow down.", "Woke up perfect. Zero L's. Look it up."],
};

// gpt-oss only accepts "low" | "medium" | "high"; other models take true/false
function thinkSetting() {
  const t = config.ollamaThink.toLowerCase();
  if (["low", "medium", "high"].includes(t)) return t;
  if (t === "true") return true;
  if (t === "false") return false;
  return /^gpt-oss/i.test(config.ollamaModel) ? "low" : false;
}

function fallback(mood, ticker) {
  const opts = FALLBACK[mood] || FALLBACK.cocky;
  return opts[Math.floor(Math.random() * opts.length)].replaceAll("{t}", ticker);
}

export async function bar(mood, rawTicker = "", { strict = false } = {}) {
  const t = `$${cleanTicker(rawTicker).replace(/^\$/, "")}`;
  if (config.mode !== "live") return cleanBar(fallback(mood, t));
  try {
    const res = await viaConnector(config.ollamaConnector, "/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: config.ollamaModel,
        stream: false, // the Fly gateway buffers responses, so streaming must be off
        think: thinkSetting(),
        options: { temperature: 0.9, num_predict: 400 },
        messages: [
          { role: "system", content: SYSTEM },
          // the ticker is data, already stripped to letters/digits
          { role: "user", content: (MOOD_ASK[mood] || MOOD_ASK.cocky)(t) },
        ],
      }),
    });
    const text = cleanBar(res?.message?.content);
    if (text.length >= 8) return text;
    throw new Error("empty bar");
  } catch (e) {
    if (strict) throw e; // for `cli.js bar`: show the real error instead of a fallback line
    log("brain fallback:", e.message);
    return cleanBar(fallback(mood, t));
  }
}
