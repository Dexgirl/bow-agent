// The check for the Rewind demo: is the agent's config still valid JSON with the keys BOW needs?
import fs from "node:fs";
const file = new URL("./workspace/config.json", import.meta.url);
try {
  const cfg = JSON.parse(fs.readFileSync(file, "utf8"));
  if (typeof cfg.max_trades_per_hour !== "number") throw new Error("max_trades_per_hour is missing");
  console.log("config OK");
} catch (e) {
  console.error("config is broken:", e.message);
  process.exit(1);
}
