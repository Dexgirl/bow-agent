// Small helpers. Anything that came from the outside world (token names, model
// output) is treated as hostile and squeezed into safe plain text here.

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Token tickers/names are attacker-controlled. Keep letters, digits and a few symbols.
export function cleanTicker(s, max = 16) {
  return String(s ?? "").replace(/[^A-Za-z0-9$._-]/g, "").replace(/^\$+/, "").slice(0, max) || "UNKNOWN";
}

// Token names are attacker-chosen too: letters, digits, spaces and a little punctuation only.
export function cleanName(s, max = 32) {
  return String(s ?? "").replace(/[^A-Za-z0-9 .'&-]/g, "").replace(/\s+/g, " ").trim().slice(0, max);
}

// Model output: plain text only, no control chars, no markup, capped length.
export function cleanBar(s, max = 220) {
  return String(s ?? "")
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, "")
    .replace(/[<>`]/g, "")
    .replace(/\s*\n\s*/g, " / ")
    .replace(/\s{2,}/g, " ")
    .trim()
    .slice(0, max);
}

// Solana base58 address check, so nothing else gets spliced into a URL path.
export function isSolanaAddress(s) {
  return typeof s === "string" && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s);
}

export const pct = (from, to) => ((to - from) / from) * 100;

export function log(...args) {
  console.log(new Date().toISOString(), "[bow]", ...args);
}

export async function fetchJson(url, { timeoutMs = 15000, ...opts } = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...opts, signal: ctrl.signal });
    const text = await res.text();
    if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(url).host}: ${text.slice(0, 200)}`);
    return text ? JSON.parse(text) : null;
  } finally {
    clearTimeout(t);
  }
}
