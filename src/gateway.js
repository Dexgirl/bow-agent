// Calls a third-party API through a Fly.io Sprites Connector.
// The Sprite sends a plain request to the gateway; Fly attaches the real
// credential on the way out. BOW never sees, stores or logs a key.
import { config } from "./config.js";
import { fetchJson } from "./util.js";

export function gatewayUrl(connector, upstreamPath) {
  if (!/^[a-z0-9-]+$/i.test(connector)) throw new Error("bad connector name");
  const p = upstreamPath.startsWith("/") ? upstreamPath : `/${upstreamPath}`;
  return `${config.gatewayBase}/${connector}${p}`;
}

export function viaConnector(connector, upstreamPath, opts = {}) {
  return fetchJson(gatewayUrl(connector, upstreamPath), { timeoutMs: config.httpTimeoutMs, ...opts });
}
