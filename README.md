# Downtown Rampage

A 4-player, third-person shooter in the browser, set in downtown Boise, Idaho at night. Everybody starts six inches tall in a yellow taxi. Every kill doubles your height and your max health. Die and you're six inches again. First player to stand four times taller than the tallest building on the map wins.

The city isn't made up: the building footprints, heights (where they exist), streets, parks and the river come from open map data for a 1-mile radius around 8th & Main. What that data does and doesn't cover is spelled out in [docs/ASSET_SOURCES.md](docs/ASSET_SOURCES.md).

**This is not deployed anywhere.** You run it yourself (below), or deploy it with the included Dockerfile.

## Run it

You need Node 20 or newer.

```bash
npm install
npm run dev
```

That starts the game server on port 2567 and the client on port 5173. Open `http://localhost:5173`.

To play with other people on the same Wi-Fi, they open `http://<your-computer's-LAN-IP>:5173` on their phone or laptop. The client automatically talks to port 2567 on the same host.

## Start a match

1. Type a name, hit **CREATE LOBBY**. The server gives you a 6-character code.
2. Everyone else hits **JOIN LOBBY** and types that code.
3. Everyone hits **READY UP**, the host hits **START GAME**. You need at least 2 players, max 4.

No friends handy? In development the host can add test bots from the lobby. They're tagged `[BOT]` everywhere, they're dumb on purpose, and they're off by default in production (`ALLOW_BOTS=1` turns them on).

Controls are in [docs/CONTROLS.md](docs/CONTROLS.md). Short version: WASD + mouse on desktop, two thumbs on a phone held sideways.

## Tests

```bash
npm run typecheck      # TypeScript, all three packages
npm test               # server/gameplay tests (vitest), no browser needed
```

Two more suites run against a live server:

```bash
# terminal 1
DEBUG_HOOKS=1 npm run dev
# terminal 2  (needs Playwright with Chromium installed)
npm run test:e2e        # two real browser windows play a whole match: 29 checks
npm run test:protocol   # four raw WebSocket clients + a rejected fifth + hostile messages: 12 checks
```

`DEBUG_HOOKS=1` turns on teleport/grow cheat commands that the browser test needs. Never set it on a real server.

## Mac app (and a Windows preset)

The same game in its own window with the server inside it. No browser, no hosting.

```bash
npm run desktop:install    # Electron + packager, once
npm run desktop:pack       # -> desktop/out/Downtown Rampage-darwin-arm64/Downtown Rampage.app (or -x64 on an Intel Mac)
npm run desktop:smoke      # launch test: boots the app, starts a bot match, prints frame times
```

It is unsigned (no Apple developer account behind it), so a copy that came from another machine needs two Terminal
commands before its first launch. Those, how to host for friends on your network, and exactly what has and hasn't been
tested on which machine are in [docs/DESKTOP.md](docs/DESKTOP.md). Short honest version: built, ad-hoc signed and
launch-tested on GitHub's Apple Silicon macOS runner; never yet run on a physical MacBook; the Windows build launches on
GitHub's Windows runner and has never been played.

## Benchmarks

```bash
npm run bench:sim                          # server tick cost and snapshot size, headless
DEBUG_HOOKS=1 npm run dev                  # then, in another terminal:
npm run bench:graphics -- --gpu            # frame times in nine fixed scenes (drop --gpu on a machine without one)
npm run capture -- docs/media/after        # screenshots of the same nine scenes, for before/after comparisons
npm run desktop:smoke -- --bench           # the same scenes inside the packaged app
```

The scenes are defined once in `client/src/game/bench.ts` (same place, body size and camera pose every run). Results
so far, with the machine each one came from, are in [docs/EVIDENCE_LOG.md](docs/EVIDENCE_LOG.md).

## Production build

```bash
npm run build     # client -> client/dist, server -> server/dist/server.js
npm start         # one process serves the game, the map and the WebSocket on $PORT (default 2567)
```

Or `docker build -t downtown-rampage . && docker run -p 8080:8080 downtown-rampage`. There's an example `fly.toml`. Details and the split-hosting option (static client on a CDN, server elsewhere) are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#deployment).

## Rebuilding the map

The finished map is checked in at `assets/maps/boise.json`, so you don't need to do this. If you want to:

```bash
pip install -r tools/gis/requirements.txt
npm run map:fetch    # downloads Overture Maps data for the Boise bounding box
npm run map:build    # turns it into assets/maps/boise.json
```

## What's where

| Folder | What it is |
| --- | --- |
| `shared/` | Code both sides run: balance numbers, movement and driving physics, collision, the message format |
| `server/` | The authoritative game server: lobbies, the match simulation, bots |
| `client/` | The browser game: Three.js renderer, input, sound, menus and HUD |
| `desktop/` | The Electron shell that turns it into a Mac / Windows app |
| `tools/` | Map pipeline (Python), end-to-end tests, benchmarks, before/after capture |
| `assets/maps/` | The generated Boise map |
| `docs/` | [Architecture](docs/ARCHITECTURE.md) · [Game design](docs/GAME_DESIGN.md) · [Controls](docs/CONTROLS.md) · [Data sources & licenses](docs/ASSET_SOURCES.md) · [What works and what doesn't](docs/IMPLEMENTATION_STATUS.md) · [Desktop app](docs/DESKTOP.md) · [Evidence log](docs/EVIDENCE_LOG.md) |

## License notes

Map data: © OpenStreetMap contributors (ODbL), Microsoft building footprints (CDLA-Permissive-2.0), via Overture Maps Foundation. See [docs/ASSET_SOURCES.md](docs/ASSET_SOURCES.md). There are no third-party models, textures or audio files in this repo; everything else is generated by code.
