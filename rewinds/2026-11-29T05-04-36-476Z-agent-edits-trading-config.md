# Rewound: agent edits trading config

- When: 2026-11-29T05:04:36.476Z
- Checkpoint restored: v72
- Why: the check failed
- Step: `sh demo/agent-edit.sh` (exit code 0)
- Check: `node demo/check-config.js` (exit code 1)

Then the Sprite was restored to the checkpoint. Everything the step changed is gone; this file is what's left.
