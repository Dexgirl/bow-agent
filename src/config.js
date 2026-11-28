// All settings come from environment variables with safe defaults.
// No API keys live here, or anywhere in this repo: every third-party call
// goes through a Fly.io Sprites Connector, which injects the key outside the Sprite.
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const env = process.env;
const num = (v, d) => (Number.isFinite(Number(v)) && v !== "" && v != null ? Number(v) : d);

export const config = {
  root,
  dataDir: env.BOW_DATA_DIR || path.join(root, "data"),
  publicDir: path.join(root, "public"),
  port: num(env.PORT, 8080),

  // "live" talks to DexScreener, sprite-env and the Fly gateway.
  // "dry" uses fake prices, a fake checkpoint and fake connectors (for local tests).
  mode: env.BOW_MODE === "live" ? "live" : "dry",

  // Fly.io Sprites Connectors gateway (the key is injected by Fly, never stored here)
  gatewayBase: (env.BOW_GATEWAY_BASE || "https://api.sprites.dev/v1/gateway").replace(/\/+$/, ""),
  // "<provider>/<connection id>" from the connector's "API Usage" box in the Fly dashboard
  ollamaConnector: env.BOW_OLLAMA_CONNECTOR || "ollama",
  githubConnector: env.BOW_GITHUB_CONNECTOR || "github",
  ollamaModel: env.BOW_OLLAMA_MODEL || "gpt-oss:120b",
  // reasoning models (gpt-oss) think before answering: keep it "low" so the bar isn't starved
  ollamaThink: env.BOW_OLLAMA_THINK || "",

  // where erased timelines get confessed (outside the Sprite, so restores can't erase them)
  truthRepo: env.BOW_TRUTH_REPO || "Dexgirl/bow-agent",
  truthBranch: env.BOW_TRUTH_BRANCH || "main",
  truthDir: "timelines",

  // trading (paper money only)
  chain: "solana",
  stakeUsd: num(env.BOW_STAKE_USD, 1000),
  holdSeconds: num(env.BOW_HOLD_SECONDS, 90),
  pollSeconds: num(env.BOW_POLL_SECONDS, 10),
  panicDropPct: num(env.BOW_PANIC_DROP_PCT, -3), // panic-sells the bottom at this drop
  minLiquidityUsd: num(env.BOW_MIN_LIQUIDITY_USD, 20000),

  // safety rails
  maxRoundsPerHour: num(env.BOW_MAX_ROUNDS_PER_HOUR, 12),
  httpTimeoutMs: num(env.BOW_HTTP_TIMEOUT_MS, 15000),
  denialPauseMs: num(env.BOW_DENIAL_PAUSE_MS, 4000),
};
