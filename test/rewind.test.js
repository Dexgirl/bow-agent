// Rewind: BOW's undo, for any agent. The Sprite calls are swapped for recorders here.
import { test } from "node:test";
import assert from "node:assert/strict";

process.env.BOW_MODE = "dry";
const { withRewind, redact, parseArgs, receiptText } = await import("../src/rewind.js");

function recorder() {
  const calls = [];
  return {
    calls,
    deps: {
      recall: async () => null,
      checkpoint: async (c) => { calls.push(["checkpoint", c]); return "v9"; },
      writeReceipt: async (r) => { calls.push(["receipt", r.label, r.reason]); return "rewinds/x.md"; },
      learn: async (r) => { calls.push(["learn", r.label]); return true; },
      restore: async (cp) => { calls.push(["restore", cp]); },
    },
  };
}

test("a step that passes its check is kept, and nothing is restored", async () => {
  const { calls, deps } = recorder();
  const r = await withRewind({ label: "deploy", step: async () => 42, check: async (x) => x === 42 }, deps);
  assert.equal(r.result, "kept");
  assert.deepEqual(calls.map((c) => c[0]), ["checkpoint"]);
});

test("a failed check writes the receipt and the lesson BEFORE restoring", async () => {
  const { calls, deps } = recorder();
  const r = await withRewind({ label: "migrate db", step: async () => {}, check: async () => false }, deps);
  assert.equal(r.result, "rewound");
  assert.deepEqual(calls.map((c) => c[0]), ["checkpoint", "receipt", "learn", "restore"]);
  assert.equal(calls.at(-1)[1], "v9");
});

test("a step that throws is rewound too, and the check never runs", async () => {
  const { calls, deps } = recorder();
  let checked = false;
  const r = await withRewind({ label: "risky", step: async () => { throw new Error("boom"); }, check: async () => { checked = true; return true; } }, deps);
  assert.equal(r.result, "rewound");
  assert.equal(checked, false);
  assert.match(r.reason, /step failed \(boom\)/);
  assert.equal(calls.at(-1)[0], "restore");
});

test("receipts are public, so anything that looks like a secret is redacted", () => {
  const s = redact("curl -H 'Authorization: Bearer abc123' https://x.io?token=supersecret ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123");
  assert.doesNotMatch(s, /abc123|supersecret|ghp_ABC/);
  const body = receiptText({ label: "x", when: "2026-11-29T00:00:00Z", checkpoint: "v1", reason: "the check failed", command: "deploy --api-key=sk-live-123456789012345678901234" });
  assert.doesNotMatch(body, /sk-live-1234/);
});

test("the CLI reads its options and the command after --", () => {
  const a = parseArgs(["run", "--label", "edit config", "--check", "npm test", "--", "sh", "agent.sh"]);
  assert.deepEqual([a.cmd, a.label, a.check, a.command], ["run", "edit config", "npm test", ["sh", "agent.sh"]]);
});
