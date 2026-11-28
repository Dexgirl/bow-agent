// Calls a third-party API through a Fly.io Sprites Connector.
// The Sprite sends a plain request to the gateway; Fly attaches the real
// credential on the way out. BOW never sees, stores or logs a key.
import { config } from "./config.js";
import { fetchJson } from "./util.js";

// connector = "<provider>/<connection id>", e.g. "ollama/ap2Fh9_7ahasjGoSNZe2JA" or "custom_api/<id>",
// exactly as shown under "API Usage" on the connector's page in the Fly dashboard.
export function gatewayUrl(connector, upstreamPath) {
  if (!/^[a-z0-9_-]+(\/[A-Za-z0-9_-]+)?$/i.test(connector)) throw new Error("bad connector name");
  const p = upstreamPath.startsWith("/") ? upstreamPath : `/${upstreamPath}`;
  return `${config.gatewayBase}/${connector}${p}`;
}

export function viaConnector(connector, upstreamPath, opts = {}) {
  return fetchJson(gatewayUrl(connector, upstreamPath), { timeoutMs: config.httpTimeoutMs, ...opts });
}
