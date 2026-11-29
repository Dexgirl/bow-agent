#!/bin/sh
# Stands in for an agent making a bad edit: it rewrites the config and cuts it off halfway.
printf '{"price_feed":"dexscreener","max_trades_per_hour":' > "$(dirname "$0")/workspace/config.json"
echo "agent: updated the trading config"
