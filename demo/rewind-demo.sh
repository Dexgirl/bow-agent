#!/bin/sh
# Rewind demo: an "agent" edits a config file and breaks it. The check catches it,
# the receipt goes to GitHub, and the whole Sprite is restored to before the edit.
# Run it inside the Sprite with the same env as BOW (see README). Your console will end
# when the restore happens; reconnect and run:  cat ~/bow-agent/demo/workspace/config.json
set -e
cd "$(dirname "$0")/.."
mkdir -p demo/workspace
printf '{"price_feed":"dexscreener","max_trades_per_hour":20}\n' > demo/workspace/config.json
echo "Before the agent touches it:"; cat demo/workspace/config.json
node src/rewind.js run --label "agent edits trading config" --check "node demo/check-config.js" \
  -- sh demo/agent-edit.sh
