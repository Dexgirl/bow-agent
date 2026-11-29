// Rewind: BOW's undo button, for any agent on a Fly.io Sprite.
//
// BOW uses this trick to erase his bad trades. The same machinery works for any risky
// step an agent takes: deploying code, editing a database, running a script.
//
//   1. checkpoint the whole Sprite
//   2. run the risky step
//   3. run a check
//   4. check passes -> keep everything
//      check fails  -> write a receipt to GitHub and a lesson to Pinecone (both live
//                      outside the Sprite, so the restore can't erase them), then
//                      restore the checkpoint. The step never happened, but it's on record.
//
// Before the step runs, Rewind also asks Pinecone whether something similar was undone
// before, and warns you if so.
//
// CLI (run it inside the Sprite):
//   node src/rewind.js run --label "migrate db" --check "npm test" -- node scripts/migrate.js
//   node src/rewind.js recall "migrate db"
//     --check "<shell command>"  exit code 0 = keep, anything else = rewind (required)
//     --label "<name>"           what the step is, for the receipt and the memory
//     --keep-output              put the step's last output lines in the receipt (off by default:
//                                receipts are public, and output can contain secrets)
//
// JS:
//   import { withRewind } from "./rewind.js";
//   const r = await withRewind({ label: "edit config", step: async () => {...}, check: async () => true });
//
// Needs BOW_MODE=live plus BOW_GITHUB_CONNECTOR (receipts) and optionally BOW_MEMORY_CONNECTOR (lessons).
// In any other mode it only rehearses: nothing is checkpointed or restored.
import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";
import { config } from "./config.js";
import { checkpoint, restore } from "./sprite.js";
import { receiptUrl, writeReceipt } from "./truth.js";
import { learnRewind, recallRewind } from "./subconscious.js";
import { log, sleep } from "./util.js";

export const REWIND_DIR = "rewinds";

// Receipts are public. Hide anything that looks like a key or token before it leaves the Sprite.
export function redact(s) {
  return String(s ?? "")
    .replace(/\b(bearer|basic)\s+[^\s'"]+/gi, "$1 [redacted]")
    .replace(/(token|secret|password|passwd|api[_-]?key)(["'\s:=]+)[^\s'"]+/gi, "$1$2[redacted]")
    .replace(/[A-Za-z0-9_+/=-]{24,}/g, "[redacted]")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "");
}

export const cleanLabel = (s) => redact(s).replace(/\s+/g, " ").trim().slice(0, 80) || "unnamed step";

export function receiptText(r) {
  const lines = [
    `# Rewound: ${r.label}`,
    "",
    `- When: ${r.when}`,
    `- Checkpoint restored: ${r.checkpoint}`,
    `- Why: ${r.reason}`,
  ];
  if (r.command) lines.push(`- Step: \`${redact(r.command)}\`${r.stepCode != null ? ` (exit code ${r.stepCode})` : ""}`);
  if (r.checkCommand) lines.push(`- Check: \`${redact(r.checkCommand)}\`${r.checkCode != null ? ` (exit code ${r.checkCode})` : ""}`);
  if (r.warning) lines.push(`- Rewind had warned: this looked like "${r.warning.label}", undone before`);
  if (r.output) lines.push("", "Last output of the step:", "", "```text", redact(r.output).slice(-2000), "```");
  lines.push("", "Then the Sprite was restored to the checkpoint. Everything the step changed is gone; this file is what's left.", "");
  return lines.join("\n");
}

const live = () => config.mode === "live";
const where = (file) => (live() ? receiptUrl(file) : `${config.dataDir}/dry-truth/${file} (rehearsal)`);
export const defaults = {
  recall: (label) => recallRewind(label),
  checkpoint: (comment) => (live() ? checkpoint(comment) : Promise.resolve("rehearsal")),
  writeReceipt: async (r) => {
    const name = `${r.when.replace(/[:.]/g, "-")}-${r.label.replace(/[^A-Za-z0-9_-]+/g, "-").slice(0, 40)}.md`;
    for (let i = 0; i < 2; i++) {
      try { return await writeReceipt(REWIND_DIR, name, receiptText(r), `rewound: ${r.label}`); }
      catch (e) { log("rewind: receipt failed:", e.message); await sleep(1500); }
    }
    return null;
  },
  learn: (r) => learnRewind(r),
  restore: (cp) => (live() ? restore(cp) : (log(`[rehearsal] would restore ${cp} now`), Promise.resolve())),
};

// The library entry point. Returns { result: "kept" | "rewound", ... }.
// In live mode a rewind restarts the Sprite, so the "rewound" result is mostly for rehearsals and tests.
export async function withRewind({ label, step, check, detail = {} }, deps = defaults) {
  const name = cleanLabel(label);
  const warning = await deps.recall(name);
  if (warning) log(`rewind: heads up, this looks like "${warning.label}", which was undone before (similarity ${warning.score.toFixed(2)})`);

  const cp = await deps.checkpoint(`rewind: before ${name}`);
  let stepResult, stepError = null, ok = false, checkError = null;
  try { stepResult = await step(); } catch (e) { stepError = e; }
  if (!stepError) {
    try { ok = Boolean(await check(stepResult)); } catch (e) { checkError = e; }
  }
  if (ok) return { result: "kept", checkpoint: cp, warning };

  const receipt = {
    label: name,
    when: new Date().toISOString(),
    checkpoint: cp,
    reason: stepError ? `the step failed (${redact(stepError.message).slice(0, 160)})`
      : checkError ? `the check crashed (${redact(checkError.message).slice(0, 160)})`
      : "the check failed",
    warning,
    ...detail,
  };
  receipt.file = await deps.writeReceipt(receipt); // GitHub first: the restore can't reach it
  await deps.learn(receipt);                       // then Pinecone, same reason
  await deps.restore(cp, receipt);                 // live: the Sprite restarts here
  return { result: "rewound", ...receipt };
}

// ---- CLI ----
function runShell(cmd, args, { capture = false } = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: ["inherit", capture ? "pipe" : "inherit", capture ? "pipe" : "inherit"] });
    let tail = "";
    const keep = (buf, out) => { out.write(buf); tail = (tail + buf.toString()).slice(-4000); };
    if (capture) {
      child.stdout.on("data", (b) => keep(b, process.stdout));
      child.stderr.on("data", (b) => keep(b, process.stderr));
    }
    child.on("error", (e) => resolve({ code: 127, tail: e.message }));
    child.on("close", (code) => resolve({ code: code ?? 1, tail }));
  });
}

export function parseArgs(argv) {
  const sep = argv.indexOf("--");
  const opts = sep === -1 ? argv : argv.slice(0, sep);
  const command = sep === -1 ? [] : argv.slice(sep + 1);
  const out = { cmd: opts[0], label: "", check: "", keepOutput: false, command, rest: [] };
  for (let i = 1; i < opts.length; i++) {
    if (opts[i] === "--label") out.label = opts[++i] ?? "";
    else if (opts[i] === "--check") out.check = opts[++i] ?? "";
    else if (opts[i] === "--keep-output") out.keepOutput = true;
    else out.rest.push(opts[i]);
  }
  return out;
}

async function main(argv) {
  const a = parseArgs(argv);
  if (a.cmd === "recall") {
    const hit = await recallRewind(a.rest.join(" ") || a.label);
    console.log(hit ? `Undone before: "${hit.label}" (similarity ${hit.score.toFixed(2)}), receipt: ${hit.file ? where(hit.file) : "-"}` : "Nothing like that has been undone before.");
    return 0;
  }
  if (a.cmd !== "run" || !a.check || !a.command.length) {
    console.log('usage: node src/rewind.js run --check "<shell command>" [--label "<name>"] [--keep-output] -- <command> [args...]');
    console.log('       node src/rewind.js recall "<label>"');
    return 2;
  }
  const label = a.label || a.command.join(" ");
  console.log(`${live() ? "" : "[rehearsal: BOW_MODE isn't live, nothing will be checkpointed or restored] "}Rewind: checkpointing, then running: ${a.command.join(" ")}`);
  let stepRun, checkRun;
  const r = await withRewind({
    label,
    step: async () => {
      stepRun = await runShell(a.command[0], a.command.slice(1), { capture: a.keepOutput });
      if (stepRun.code !== 0) throw new Error(`exit code ${stepRun.code}`);
    },
    check: async () => {
      console.log(`Rewind: checking with: ${a.check}`);
      checkRun = await runShell("/bin/sh", ["-c", a.check]); // the operator's own check, typed at the prompt
      return checkRun.code === 0;
    },
    detail: {
      get command() { return a.command.join(" "); },
      checkCommand: a.check,
      get stepCode() { return stepRun?.code ?? null; },
      get checkCode() { return checkRun?.code ?? null; },
      get output() { return a.keepOutput ? stepRun?.tail || "" : ""; },
    },
  }, {
    ...defaults,
    restore: async (cp, receipt) => {
      console.log(`Rewind: ${receipt.reason}. Receipt: ${receipt.file ? where(receipt.file) : "could not be written"}`);
      console.log(`Rewind: restoring the Sprite to ${cp}. If you're in a console, it ends now; reconnect in about 30 seconds.`);
      return defaults.restore(cp);
    },
  });
  if (r.result === "kept") console.log(`Rewind: the check passed. Kept everything (checkpoint ${r.checkpoint} is there if you need it).`);
  return r.result === "kept" ? 0 : 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (e) => { console.error("rewind:", e.message); process.exitCode = 1; });
}
