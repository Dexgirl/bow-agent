// Market data from DexScreener (public, read-only, no key).
// BOW's "strategy": find the Solana memecoin that pumped the hardest in the
// last hour and buy it right at the top. Bought On the Wick.
import { config } from "./config.js";
import { cleanName, cleanTicker, fetchJson, isSolanaAddress } from "./util.js";

const DS = "https://api.dexscreener.com";

// pick the best (most liquid) pair for a token and turn it into a safe quote
function toQuote(pairs, address) {
  const p = (pairs || [])
    .filter((x) => x?.baseToken?.address === address && Number(x.priceUsd) > 0)
    .sort((a, b) => (b?.liquidity?.usd || 0) - (a?.liquidity?.usd || 0))[0];
  if (!p) return null;
  return {
    address,
    ticker: cleanTicker(p.baseToken.symbol),
    name: cleanName(p.baseToken.name),
    price: Number(p.priceUsd),
    change1h: Number(p?.priceChange?.h1 || 0),
    liquidityUsd: Number(p?.liquidity?.usd || 0),
  };
}

async function liveFindTopPumper(avoid = []) {
  const boosts = await fetchJson(`${DS}/token-boosts/top/v1`, { timeoutMs: config.httpTimeoutMs });
  const addrs = [...new Set((boosts || [])
    .filter((b) => b?.chainId === config.chain && isSolanaAddress(b.tokenAddress))
    .map((b) => b.tokenAddress))].slice(0, 30);
  if (!addrs.length) throw new Error("no Solana tokens trending right now");

  const pairs = await fetchJson(`${DS}/tokens/v1/${config.chain}/${addrs.join(",")}`, { timeoutMs: config.httpTimeoutMs });
  const quotes = addrs.map((a) => toQuote(pairs, a))
    .filter((q) => q && q.liquidityUsd >= config.minLiquidityUsd && q.change1h > 0);
  if (!quotes.length) throw new Error("nothing pumping hard enough for BOW");
  quotes.sort((a, b) => b.change1h - a.change1h); // the biggest green candle = the top
  // skip coins from his last few trades; if that's everything, he goes back anyway
  const fresh = quotes.filter((q) => !avoid.includes(q.address));
  if (!fresh.length) return { ...quotes[0], alternatives: quotes.slice(1, 3) };
  const skipped = quotes[0] !== fresh[0] ? quotes[0].ticker : null;
  return { ...fresh[0], skipped, alternatives: fresh.slice(1, 3) }; // backups, in case his gut says no
}

async function livePrice(address) {
  if (!isSolanaAddress(address)) throw new Error("bad address");
  const pairs = await fetchJson(`${DS}/tokens/v1/${config.chain}/${address}`, { timeoutMs: config.httpTimeoutMs });
  const q = toQuote(pairs, address);
  if (!q) throw new Error("no price");
  return q.price;
}

// ---- dry mode: a fake coin that pumps, then (usually) dumps on BOW's entry ----
const dry = { price: 0.0042, tick: 0 };
const DRY_ADDR = "So11111111111111111111111111111111111111112";

async function dryFindTopPumper() {
  dry.price = 0.0042;
  dry.tick = 0;
  // a hostile ticker on purpose: proves the page never renders raw token names
  const ticker = process.env.BOW_DRY_TICKER || "WIF<script>";
  return { address: DRY_ADDR, ticker: cleanTicker(ticker), price: dry.price, change1h: 187.5, liquidityUsd: 250000 };
}

async function dryPrice() {
  dry.tick += 1;
  const trend = process.env.BOW_DRY_TREND === "up" ? 1.012 : 0.985; // BOW bought the top
  dry.price *= trend;
  return dry.price;
}

export const findTopPumper = (...a) => (config.mode === "live" ? liveFindTopPumper(...a) : dryFindTopPumper(...a));
export const getPrice = (...a) => (config.mode === "live" ? livePrice(...a) : dryPrice(...a));
