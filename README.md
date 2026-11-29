# BOW: bow to the undefeated

**BOW is a trader who buys the top, sells low and rewinds his own computer so he never loses.**

BOW is a tiny robot rapper with the worst instincts in crypto. It finds the Solana memecoin that pumped hardest in the last hour, buys it right at the top, and usually watches it dump.

But BOW has never lost a trade. When a trade goes red, BOW panics, denies it, and **restores its Fly.io Sprite to the checkpoint it saved right before the trade**. The machine restarts, BOW boots back up with no memory of the loss, and its record still reads *0 losses*.

The only proof is in the [`timelines/`](timelines/) folder: before every rewind, BOW confesses the loss to this GitHub repo, outside its own machine, where a restore can't reach.

Paper money only. Always NFA.

## How BOW never loses

1. **Scout.** BOW reads DexScreener's trending Solana tokens and picks the biggest one-hour pump. That's the top. It buys there. He skips coins from his last 5 trades: he can't remember losing on them (that list is saved before the checkpoint, so it survives the rewind), but something tells him to stay away. Then he checks his gut: his subconscious (Pinecone) holds every loss he erased, and if a coin feels like one of them (say $XMAS after losing on $SANTA), he gets déjà vu and buys the next one instead. He can't say why.
2. **Checkpoint.** Just before the trade, BOW runs `sprite-env checkpoints create` on its own Sprite. Saving a checkpoint takes under a tenth of a second.
3. **Hold.** BOW watches the price. If it drops 3%, it panic-sells the bottom.
4. **Win?** It banks the profit and raps about it.
5. **Loss?** It raps in panic, then in denial, writes a confession to `timelines/` through a **Custom API connector to GitHub**, then runs `sprite-env checkpoints restore`. The Sprite rewinds its whole disk and restarts. The BOW service comes back by itself, from a past where the trade never happened.

The live page turns the restart into the show: while the Sprite is rebooting, viewers see a VHS-style *Rewinding time* screen.

## Undo for agents: Rewind

BOW is a comedy about the most useful thing Sprites can do: **undo**.

Swap "memecoin trade" for "agent deploys code", "agent edits a database" or "agent runs a risky script". Agents will make mistakes, and being able to undo cleanly while keeping an honest log is how you trust them with real work. So BOW's machinery is packaged as **Rewind**, for any agent on a Sprite that makes mistakes:

```sh
node src/rewind.js run --label "migrate db" --check "npm test" -- node scripts/migrate.js
```

1. Rewind checkpoints the whole Sprite.
2. It runs the step, then the check.
3. Check passes: everything is kept.
4. Check fails: a receipt goes to GitHub ([`rewinds/`](rewinds/)), the lesson goes to Pinecone, and the Sprite is restored. The step never happened, but it's on record.
5. Next time a similar step comes up, Rewind warns that something like it was undone before (`node src/rewind.js recall "migrate db"`).

From JavaScript:

```js
import { withRewind } from "./src/rewind.js";
await withRewind({ label: "edit config", step: () => editConfig(), check: () => configIsValid() });
```

Receipts are public, so Rewind redacts anything that looks like a key or token and leaves the step's output out unless you pass `--keep-output`. Without `BOW_MODE=live` it only rehearses: nothing is checkpointed or restored.

**Try it:** [`demo/rewind-demo.sh`](demo/rewind-demo.sh). An "agent" breaks a config file, the check catches it, the receipt lands in `rewinds/`, and the Sprite comes back with the file intact.

## What it uses on Fly.io

| Fly.io feature | What BOW does with it |
|---|---|
| **Sprite checkpoints** | Erases every losing trade by restoring the pre-trade checkpoint from inside the Sprite |
| **Sprite services** | `bow` runs as a service, so it restarts automatically after every restore |
| **Sprite URL** | Serves BOW's live page and read-only API on port 8080 |
| **Persistence + sleep** | BOW's memory (`data/state.json`) lives on the Sprite's disk and is exactly what a restore rewinds |
| **Ollama Cloud connector** | BOW's brain: writes its bars for each mood (cocky, panic, denial, win) |
| **Custom API connector → GitHub** | Confesses each erased timeline to this repo before the restore, and counts them for the page |
| **Custom API connector → ElevenLabs** | BOW's voice: short Eleven v3 outbursts with emotion tags (`[gasps]`, `[laughs]`) when he panic-sells a loss or takes profit. Recorded once at boot and reused from the Sprite's disk |
| **Custom API connector → Pinecone** | BOW's subconscious. Every erased loss is stored here before the restore, embedded by coin name. Before buying, he searches it; a close match makes him flinch. The rewind can't reach it |

No API key lives in this repo or on the Sprite. Every third-party call goes through the Sprites gateway (`https://api.sprites.dev/v1/gateway/<connector>/...`), and Fly attaches the credential on the way out.

## Safety

- **Paper money only.** BOW has no wallet and no private keys.
- **No keys anywhere.** Connectors hold them, scoped to Sprites whose name starts with `bow-agent`.
- **Read-only to the public.** The website can only watch. Rounds start from inside the Sprite. `POST` returns 405.
- **Hostile input is just text.** Token names are stripped to letters and digits. Model output is cleaned and rendered with `textContent`. The model has no tools. A strict Content-Security-Policy blocks everything except BOW's own files.
- **Whitelisted static files.** The server only serves files that exist in `public/`.
- **Spending guard.** Capped at `BOW_MAX_ROUNDS_PER_HOUR` (default 20) and `BOW_VOICE_MAX_PER_HOUR` voice clips (default 80). When BOW hits the limit he rests until a slot frees up, and the page says so. The counter is saved before each checkpoint, so it survives rewinds.
- **Zero npm dependencies.** Only Node's built-in modules.

## Run it on a Sprite

```bash
# on your machine
sprite create bow-agent
sprite console -s bow-agent

# inside the Sprite
git clone https://github.com/Dexgirl/bow-agent.git /home/sprite/bow-agent
cd /home/sprite/bow-agent && npm test
sprite-env services create bow --cmd node --args "/home/sprite/bow-agent/src/server.js" \
  --dir /home/sprite/bow-agent --http-port 8080 \
  --env "BOW_MODE=live,BOW_OLLAMA_CONNECTOR=ollama/<connection-id>,BOW_GITHUB_CONNECTOR=custom_api/<connection-id>,BOW_VOICE_CONNECTOR=custom_api/<connection-id>,BOW_MEMORY_CONNECTOR=custom_api/<connection-id>,BOW_AUTOPLAY=1"

# one trade (if it loses, the Sprite rewinds and this session ends)
node src/cli.js round
node src/cli.js status
```

Connectors (Fly.io dashboard → Sprites → Connectors): add **Ollama** (API key) and a **Custom API** connector for GitHub (base URL `https://api.github.com`, header `Authorization: Bearer <token>`) using a fine-grained token that can only write *Contents* of this one repo. That's far less power than GitHub's OAuth connector, which asks for every repo. Restrict both to the `bow-agent` name prefix. Each connector's **API Usage** box shows its gateway path, `<provider>/<connection-id>`: that's the value for `BOW_OLLAMA_CONNECTOR` / `BOW_GITHUB_CONNECTOR`. The connection id isn't a secret; the gateway decides access by which Sprite is calling.

For the voice, add another **Custom API** connector: base URL `https://api.elevenlabs.io`, custom header `xi-api-key`, with an ElevenLabs key restricted to Text to Speech and a credit limit. (Fly's built-in ElevenLabs connector doesn't allow text-to-speech.) Without it BOW still raps, just silently.

Set `BOW_AUTOPLAY=1` on the service to let BOW trade on its own while its Sprite is awake. After each rewind the service reboots and keeps going.

## Try it locally (dry mode)

Dry mode fakes the market, the checkpoint and the connectors, so you can watch a full lose-confess-rewind round on any machine with Node 20+.

```bash
npm test                         # full rounds, server security checks
BOW_MODE=dry node src/server.js  # then open http://localhost:8080
BOW_MODE=dry node src/cli.js round
```

## Settings

| Variable | Default | What it does |
|---|---|---|
| `BOW_MODE` | `dry` | `live` uses DexScreener, `sprite-env` and the connectors |
| `BOW_OLLAMA_MODEL` | `gpt-oss:20b` | Ollama Cloud model for the bars |
| `BOW_OLLAMA_THINK` | auto | Reasoning effort; `low` for gpt-oss, off for other models |
| `BOW_OLLAMA_CONNECTOR` / `BOW_GITHUB_CONNECTOR` | `ollama` / `github` | Gateway path `<provider>/<connection-id>` from the connector's API Usage box |
| `BOW_STAKE_USD` | `1000` | Paper size per trade |
| `BOW_HOLD_SECONDS` | `120` | How long BOW holds before judging |
| `BOW_PANIC_DROP_PCT` | `-3` | Drop that triggers the panic sell |
| `BOW_MAX_ROUNDS_PER_HOUR` | `20` | Spending guard |
| `BOW_AUTOPLAY` | off | `1` = trade on its own while awake |
| `BOW_AUTOPLAY_GAP_SECONDS` | `20` | Pause between autoplay trades |
| `BOW_VOICE_CONNECTOR` | none | Gateway path of the ElevenLabs Custom API connector |
| `BOW_VOICE_ID` | `pNInz6obpgDQGcFmaJgB` | ElevenLabs voice for BOW |
| `BOW_VOICE_MODEL` | `eleven_v3` | v3 reads the emotion tags |
| `BOW_VOICE_MAX_PER_HOUR` | `80` | Voice spending guard |
| `BOW_MEMORY_CONNECTOR` | none | Gateway path of the Pinecone Custom API connector (base URL = the index host, header `Api-Key`) |
| `BOW_MEMORY_FIELD` | `text` | The index's embedded text field (Pinecone's console template calls it `chunk_text`) |
| `BOW_FLINCH_SCORE` | `0.36` | How familiar a coin must feel before he flinches (llama-text-embed-v2: same coin ≈ 0.45, unrelated ≈ 0.25) |

## Credits

- BOW's anthem *Bow to the Undefeated* (`public/audio/anthem.mp3`) was made with **Eleven Music**. BOW's voice is ElevenLabs text-to-speech.
- Mascot art made for this project with AI image tools.
- Fonts: Bowlby One and Bricolage Grotesque, SIL Open Font License (see `public/fonts/LICENSE-fonts.txt`).
- Built for Fly.io Hacksgiving 2026 by [@0x_idarastar](https://x.com/0x_idarastar).
