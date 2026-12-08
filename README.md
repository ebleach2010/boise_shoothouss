# Downtown Rampage

A 4-player, third-person shooter in the browser, set in downtown Boise, Idaho at night. Everybody starts six inches tall in a yellow taxi. Every kill doubles your height and your max health. Die and you're six inches again. First player to stand four times taller than the tallest building on the map wins.

The city isn't made up: the building footprints, heights (where they exist), streets, parks and the river come from open map data for a 1-mile radius around 8th & Main. What that data does and doesn't cover is spelled out in [docs/ASSET_SOURCES.md](docs/ASSET_SOURCES.md).

**This is not deployed anywhere.** You run it yourself (below). A Dockerfile is included; nobody has built or run it.

**This is a prototype with known bugs.** [docs/AUDIT.md](docs/AUDIT.md) is what an audit found by running the game at commit `c257c7e`. [docs/BUILD_CONTRACTS.md](docs/BUILD_CONTRACTS.md) is what is planned next; none of the planned mechanics are in the game yet.

## Run it

You need Node 20 or newer.

```bash
npm install
npm run dev
```

That starts the game server on port 2567 and the client on port 5173. Open `http://localhost:5173`.

Playing with other people on the same Wi-Fi is meant to work like this: they open `http://<your-computer's-LAN-IP>:5173` on their phone or laptop, and the client talks to port 2567 on the same host. **Nobody has tried this from a second device.** Every run so far was on one machine. The only part checked is that the server answers on the machine's own network address.

## Start a match

1. Type a name, hit **CREATE LOBBY**. The server gives you a 6-character code.
2. Everyone else hits **JOIN LOBBY** and types that code.
3. The host hits **START GAME**. You need at least 2 players, max 4. **READY UP** only puts a ready tag next to your name; the host can start whether or not anyone is ready.

No friends handy? The host can add test bots from the lobby. They're tagged `[BOT]` everywhere and they're dumb on purpose. Bots are on by default. `NODE_ENV=production` turns them off unless `ALLOW_BOTS=1` is also set, and `ALLOW_BOTS=0` turns them off anywhere. `npm run dev` and `npm start` set neither, so both run with bots on. The Dockerfile sets `NODE_ENV=production`, which turns them off. The desktop app sets `NODE_ENV=production` and `ALLOW_BOTS=1`, so it has bots.

Controls are in [docs/CONTROLS.md](docs/CONTROLS.md). Short version: WASD + mouse on desktop, two thumbs on a phone held sideways.

## Tests

```bash
npm run typecheck      # TypeScript, all three packages
npm test               # 148 unit tests in 14 files (vitest), no browser needed
```

Last run at this commit (2026-12-06, Linux container): 148 of 148 passed. 41 of them run the real match and lobby code. The other 107 are for the foundation code of the planned builds (contracts, physics core, lighting maths, deterministic trig, system registries). None of that is switched on in a match. A few of those tests also call today's movement and map code.

Two more suites run against a live server:

```bash
# terminal 1
DEBUG_HOOKS=1 npm run dev
# terminal 2
npm run test:e2e        # two headless browser windows play through a match: 29 checks (needs Playwright with Chromium)
npm run test:protocol   # four raw WebSocket clients + a rejected fifth + hostile messages: 12 checks (no browser)
```

`DEBUG_HOOKS=1` turns on teleport/grow cheat commands that the browser test needs. Never set it on a real server.

The browser suite has not been run at this commit and is not reliably green. It uses fixed waits and is timing-sensitive on a machine without a graphics card. At the audited commit the audit pages record one pass (29/29) and at least eight failing runs: 28/29 at least four times, 26/29 twice (one of those through a deliberately delayed connection), 24/29 once under load, and one failure with no score written down. One of the failing waits was fixed afterwards (`8bdf8dd`). The protocol suite passed 12/12 at the audited commit. At this commit it passed 12/12 against `npm start` in a scratch copy (2026-12-06; that run is not in the evidence log), and it has not been run against the dev server. Playwright is not in `package.json`: install it yourself where Node can find it (the audit used a global install and `NODE_PATH=$(npm root -g)`).

## Mac app (and a Windows preset)

The same game in its own window with the server inside it. No browser, no hosting.

```bash
npm run desktop:install    # Electron + packager, once
npm run desktop:pack       # -> desktop/out/Downtown Rampage-darwin-arm64/Downtown Rampage.app (or -x64 on an Intel Mac)
npm run desktop:smoke      # launch test: boots the app, starts a bot match, prints frame times
```

It is not signed with an Apple Developer ID and not notarized (a copy built on a Mac gets only an ad-hoc signature), so a
copy that came from another machine needs two Terminal commands before its first launch. Those, how to host for friends
on your network, and exactly what has and hasn't been tested on which machine are in [docs/DESKTOP.md](docs/DESKTOP.md).
Short honest version: built, ad-hoc signed and launch-tested on GitHub's Apple Silicon macOS runner; never yet run on a
physical MacBook; the Intel (x64) Mac build is unproven (1 pass and 2 fails under Rosetta, and GitHub's Intel runner has
no usable graphics); the Windows build launches on GitHub's Windows runner under software rendering and has never been
played.

## Benchmarks

```bash
npm run bench:sim                          # server tick cost and snapshot size, headless
DEBUG_HOOKS=1 npm run dev                  # then, in another terminal:
npm run bench:graphics -- --gpu            # frame times in nine fixed scenes (drop --gpu on a machine without one)
npm run capture -- docs/media/after        # screenshots of the same nine scenes, for before/after comparisons
npm run desktop:smoke -- --bench           # the same scenes inside the packaged app
```

`bench:graphics` and `capture` need Playwright too (not in `package.json`, see Tests). `capture` always renders in software.

The scenes are defined once in `client/src/game/bench.ts` (same place, body size and camera pose every run). Results
so far, with the machine each one came from, are in [docs/EVIDENCE_LOG.md](docs/EVIDENCE_LOG.md). There is no recorded run
of `bench:graphics -- --gpu` on a machine with a graphics card. The Mac frame times in the log come from
`desktop:smoke -- --bench` on GitHub's runners; everything else was measured with software rendering.

## Production build

```bash
npm run build     # client -> client/dist, server -> server/dist/server.js
npm start         # one process serves the game, the map and the WebSocket on $PORT (default 2567)
```

These two commands were run on a clean copy of the audited commit and worked. They were run again in a scratch copy of this commit (2026-12-06): the build finished, and the server served the page and passed the protocol suite. One known problem, reproduced in that run: a single malformed web request (`GET //`) crashes the server and ends every match (see [known bugs](docs/IMPLEMENTATION_STATUS.md#known-bugs-and-rough-edges)).

There is also a `Dockerfile` (`docker build -t downtown-rampage . && docker run -p 8080:8080 downtown-rampage`) and an example `fly.toml`. **Nobody has ever run either.** The image has never been built and nothing has been deployed. Details and the split-hosting option (static client on a CDN, server elsewhere, also never deployed) are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#deployment).

## Rebuilding the map

The finished map is checked in at `assets/maps/boise.json`, so you don't need to do this. If you want to:

```bash
pip install -r tools/gis/requirements.txt
npm run map:fetch    # downloads Overture Maps data for the Boise bounding box
npm run map:build    # turns it into assets/maps/boise.json
```

There is no record of anyone re-running this since the map was first built. The audit could not: its machine lacked the Python packages (`pyarrow`, `shapely`), and `tools/gis/requirements.txt` pins no versions.

## What's where

| Folder | What it is |
| --- | --- |
| `shared/` | Code both sides run: balance numbers, movement and driving physics, collision, the message format |
| `server/` | The authoritative game server: lobbies, the match simulation, bots |
| `client/` | The browser game: Three.js renderer, input, sound, menus and HUD |
| `desktop/` | The Electron shell that turns it into a Mac / Windows app |
| `tools/` | Map pipeline (Python), end-to-end tests, benchmarks, before/after capture, trailer recording (`tools/video`), the audit's probe scripts (`tools/audit`) |
| `assets/maps/` | The generated Boise map |
| `docs/` | [Architecture](docs/ARCHITECTURE.md) · [Game design](docs/GAME_DESIGN.md) · [Controls](docs/CONTROLS.md) · [Data sources & licenses](docs/ASSET_SOURCES.md) · [What works and what doesn't](docs/IMPLEMENTATION_STATUS.md) · [Audit](docs/AUDIT.md) · [Planned work (build contracts)](docs/BUILD_CONTRACTS.md) · [Desktop app](docs/DESKTOP.md) · [Evidence log](docs/EVIDENCE_LOG.md) |

## License notes

Map data: © OpenStreetMap contributors (ODbL), Microsoft building footprints (CDLA-Permissive-2.0), via Overture Maps Foundation. See [docs/ASSET_SOURCES.md](docs/ASSET_SOURCES.md). There are no third-party models, textures or audio files in this repo; everything else is generated by code.

There is no licence file for the code itself.
