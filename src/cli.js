// Run BOW from inside the Sprite:
//   node src/cli.js round    one round (if it loses, the Sprite restores and this session ends)
//   node src/cli.js status   print the current state
import { runRound } from "./trader.js";
import { loadState, publicView } from "./state.js";
import { erasedCount } from "./truth.js";

const cmd = process.argv[2] || "status";
if (cmd === "round") {
  console.log("BOW is scouting the top...");
  const r = await runRound();
  console.log(JSON.stringify(r, null, 2));
} else if (cmd === "status") {
  console.log(JSON.stringify({ ...publicView(await loadState()), erasedTimelines: await erasedCount() }, null, 2));
} else {
  console.log("usage: node src/cli.js round | status");
  process.exitCode = 1;
}
