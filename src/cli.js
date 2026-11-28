// Run BOW from inside the Sprite:
//   node src/cli.js round              one round (if it loses, the Sprite restores and this session ends)
//   node src/cli.js status             print the current state
//   node src/cli.js scout              find today's top without trading (checks the market feed)
//   node src/cli.js bar <mood> <coin>  ask the brain for one bar, showing real errors (checks Ollama)
//   node src/cli.js memory seed        load past losses from GitHub into his subconscious (checks Pinecone)
//   node src/cli.js memory <coin> [name]  how familiar a coin feels to him, with the raw score
import { runRound } from "./trader.js";
import { loadState, publicView } from "./state.js";
import { erasedCount, listConfessions } from "./truth.js";
import { probe, seedFrom } from "./subconscious.js";
import { findTopPumper } from "./market.js";
import { bar } from "./brain.js";
import { config } from "./config.js";

const [cmd = "status", ...args] = process.argv.slice(2);
try {
  if (cmd === "round") {
    console.log("BOW is scouting the top...");
    console.log(JSON.stringify(await runRound(), null, 2));
  } else if (cmd === "status") {
    console.log(JSON.stringify({ ...publicView(await loadState()), erasedTimelines: await erasedCount() }, null, 2));
  } else if (cmd === "scout") {
    console.log(`mode: ${config.mode}`);
    console.log(JSON.stringify(await findTopPumper(), null, 2));
  } else if (cmd === "bar") {
    const [mood = "cocky", coin = "WIF"] = args;
    console.log(`mode: ${config.mode}, model: ${config.ollamaModel}, connector: ${config.ollamaConnector}`);
    const t0 = Date.now();
    console.log(await bar(mood, coin, { strict: true }));
    console.log(`(${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  } else if (cmd === "memory") {
    console.log(`mode: ${config.mode}, connector: ${config.memoryConnector || "(none)"}, field: ${config.memoryField}`);
    if (args[0] === "seed") console.log("remembered", await seedFrom(await listConfessions()), "past losses");
    else console.log(JSON.stringify(await probe(args[0] || "BRUH", args.slice(1).join(" ")), null, 2));
  } else {
    console.log("usage: node src/cli.js round | status | scout | bar <mood> <coin> | memory seed | memory <coin> [name]");
    process.exitCode = 1;
  }
} catch (e) {
  console.error("error:", e.message);
  process.exitCode = 1;
}
