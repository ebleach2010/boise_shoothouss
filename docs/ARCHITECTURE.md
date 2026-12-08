# Architecture

## The one idea that matters

The server runs the game. Browsers send what the player is *trying* to do (stick position, where they're looking, "I pressed fire"), and the server decides what actually happens: where you are, who got hit, who died, who grew, which building fell, who won. This is called a **server-authoritative** design, and it's why a modified client can't teleport, hand itself kills, or declare victory. Those messages don't exist on a normal server. The one exception is the test-only `dbg` message (teleport, grow, give weapons, set health), which the server obeys only when it is started with `DEBUG_HOOKS=1`.

```
 phone / laptop browser                         Node.js server (one process)
┌──────────────────────────┐   WebSocket    ┌────────────────────────────────┐
│ React: menu, lobby, HUD  │  JSON messages │ LobbyManager: codes, rooms     │
│ Three.js: the 3D city    │ ─────────────▶ │ Room: who's in, ready, host    │
│ Input: keys/mouse/touch  │   inputs 30/s  │ Match: the simulation, 30/s    │
│ Prediction + smoothing   │ ◀───────────── │   movement, shots, damage,     │
│ Web Audio: all sound     │  snapshots 20/s│   growth, pickups, rampage, win│
└──────────────────────────┘   + events     └────────────────────────────────┘
            ▲                                             ▲
            └────────────── shared/ ──────────────────────┘
       same movement, driving and collision code on both sides
```

## Packages

It's an npm "workspaces" monorepo (one repository, three packages that can import each other). The Electron shell in `desktop/` is a fourth folder with its own `package.json`, outside the workspaces ([DESKTOP.md](DESKTOP.md)).

**`shared/`** is imported by both sides as `@dr/shared`.
- `config.ts`: every balance number.
- `world.ts`: the map as collision geometry. Buildings are footprint polygons with a height, stored in a grid of 40 m cells so lookups only touch nearby buildings. It answers three questions: "can a circle of this size stand here?", "what does this ray hit first?", "is there a clear line between these two points?". It also generates interiors from a seed.
- `sim.ts`: `stepPlayer` and `stepVehicle`, which advance one player or taxi by 1/30 s.
- `protocol.ts`: the exact shape of every message.

**`server/`**
- `index.ts`: HTTP (`/health`, the map file, optionally the built client) and the WebSocket endpoint at `/ws`.
- `rooms/room.ts`: lobby codes, seats, colours, ready tags, host, reconnect tokens, bots, starting and restarting matches.
- `gameplay/match.ts`: the match itself.
- `gameplay/bots.ts`: the optional test bots. They run inside the server. Each tick a bot returns the same input record a human's client would send for movement, and it calls the match's action and fire functions directly. No socket or message is involved, so the message checks in `room.ts` do not apply to bots.

**`client/`**
- `game/Game.ts`: the frame loop, prediction, camera, turning server events into effects and sound.
- `world/CityRenderer.ts`: draws the city.
- `ui/App.tsx`: every screen that isn't the 3D view.

**Contracts for planned work, not running.** `shared/src/physics/`, `shared/src/lighting/`, `venues.ts`, `interact.ts`, `scenes.ts`, the v2 message types in `protocol.ts`, `server/src/gameplay/system.ts` and `client/src/game/system.ts` are interfaces and tested helpers for the builds described in [BUILD_CONTRACTS.md](BUILD_CONTRACTS.md). No match calls them and every `CONFIG.features` switch is `false`. This page describes only what runs today.

## Choices that differ from the suggested stack, and why

The brief suggested Colyseus, React Three Fiber and Rapier, and allowed substitutions with a reason.

- **Plain `ws` instead of Colyseus.** With one room type and four players, the room logic is 145 lines (`room.ts`). Colyseus would add a state-sync layer I'd then have to work around to send compact snapshots.
- **Three.js directly instead of React Three Fiber.** The game view rebuilds nothing through React; it mutates a few big meshes every frame. React is only used for menus and HUD, where it's good.
- **A small custom collision system instead of Rapier.** The world is prisms on flat ground, so collision is 2D polygons plus a height check. Writing it by hand means the **identical** code runs on the server and in the browser and gives the same answer on both, which is what makes prediction (below) work without rubber-banding. A general physics engine doesn't promise that across machines. "Same answer on both" has only ever been checked on one JavaScript engine (V8, in Node and Chromium) on one type of processor. The cost: no stacking, no ragdolls, no real vertical movement.
- **No audio files.** All sound is synthesized, which keeps the download small and sidesteps licensing.

## Networking

- **Tick rate:** the server simulates 30 times a second and sends a snapshot (everyone's position, health, height, etc.) 20 times a second. One-off things (a shot, a kill, a building falling) go as events.
- **Client prediction:** your own character and taxi move immediately on your screen using the shared sim, without waiting for the server. Each input carries a sequence number. When a snapshot arrives saying "I've processed up to input 812 and you were here", the client rewinds to that position and replays inputs 813 onward. If it predicted right (it nearly always does, since it's the same code), you see nothing. By the code this holds while the client draws 10 frames a second or more. The server moves a connected player one step per input it receives, and the client caps a frame at 0.1 s, so below 10 fps it sends fewer than 30 inputs a second and you move slower than real time. The audit measured 35% of normal speed at 3.9 fps.
- **Interpolation:** other players are drawn about 110 ms in the past, sliding between the last two snapshots, so they move smoothly instead of hopping 20 times a second. Your own character and camera are not smoothed between 30 Hz steps and judder.
- **Lag compensation (light):** when you fire, the server checks the shot against where targets were a moment ago, using a short position history, so you don't have to lead targets by your ping. How far back it looks is half the ping the client reports about itself plus the 110 ms interpolation delay, capped at 0.3 s. The server does not measure the ping, so a modified client can claim a high one and always get the full 0.3 s. It rewinds players on foot only, not buildings or taxis, and only for bullets. No test asserts it: `golden.test.ts` passes a random rewind with every shot but checks only a whole-match hash.
- **Reconnect:** on joining you get a random session token. If your connection drops mid-match your seat is held for 45 seconds and the client automatically rejoins with the token. At the audited commit a rejoined player could not move. Commit `485495b` resets the server's input counter on rejoin, and a unit test covers a client that restarts its numbering, as a page reload does. Nobody has re-checked it in a browser. The fix covers a page reload. Still open: after a network drop with the page left open, the client keeps its old input numbering until the server's `start` reply arrives, and any input sent in that gap makes the server ignore the player's inputs again until the new count passes the old one. By the code this is expected whenever that reply takes longer than one input step (33 ms). It was shown by calling the match code directly, not in a browser (see [IMPLEMENTATION_STATUS.md](IMPLEMENTATION_STATUS.md#known-bugs-and-rough-edges)). Also, a rejoin after the match has ended does not bring back the victory screen. The 45-second limit is only enforced while a match is running.
- **Victory:** the server checks height against the win height when a kill is applied, freezes the match, and broadcasts the result.

### What the server refuses

- Messages over 2 KB, binary messages, more than 240 messages a second from one socket: the socket is closed.
- Anything that isn't valid JSON with a known type: ignored.
- Numbers are clamped and checked (a stick can't be pushed past 1.0; NaN and infinities are dropped).
- Each player has an input budget tied to real time, so sending inputs faster doesn't move you faster. It only limits speeding up. A client that sends fewer inputs moves slower, and a connected client that sends none is not moved at all.
- Firing checks the weapon, ammo, reload state and fire rate. The client sends only an aim direction; the shot always starts from where the server says you are. The fire-rate check also drops some correctly timed shots from the normal client (known bug).
- Starting the match, adding bots, and so on check that you're the host.
- Browser origin can be restricted with `ALLOWED_ORIGINS`. The default is `*`, and a request with no Origin header always passes, so this stops other websites, not scripts. No test covers it.
- Names are stripped to letters, digits, spaces and `_ - . ! ?`, max 14 characters.

### Known gaps

The server sends every player's position to every client, including enemies you can't see. A cheater reading network traffic could build a radar. Fixing it means only sending players who are visible or audible to you ("interest management"); it's on the to-do list. Also, the aim direction is taken at face value, so an aimbot (software that aims for you) would work, as it does in most shooters without dedicated anti-cheat.

The audit found more ([audit/07-platform.md](audit/07-platform.md)). All are still in the code:

- One malformed web request (`GET //`, or `GET /%E0%A4%A` when the server also serves the client) throws inside the HTTP handler and takes the whole process down, with every lobby and match. There is no try/catch around the HTTP or message handlers and no handler for uncaught errors.
- There is no heartbeat. A client that goes silent without closing its socket keeps its seat for the whole match and is never stepped; its taxi keeps its stored speed and still hurts on contact.
- The server does not check the protocol version. A client built from another commit would exchange mismatched messages with nothing detecting it.

## Rendering and performance

- The map is cut into 160 m **chunks**. Each chunk's buildings are merged into one mesh (so the graphics chip draws it in one go, a "draw call") the first time the camera gets near, at most two chunks per frame to avoid stutter. Far chunks are hidden, and very far ones are freed from memory.
- Windows aren't textures. A shader draws the window grid and decides which are lit from the building's id.
- Lights are expensive, so there's a fixed pool: 2, 4 or 8 spotlights depending on quality (shared between your flashlight/headlights and the nearest other players'), plus two point lights for interiors and two for muzzle flashes and explosions. There are no street lights.
- View distance grows with your height: at six inches you see a block or so through the fog; at 300 m you see the whole city.
- Interiors are only built for the few buildings nearest to you.
- Quality presets (Low/Medium/High) set resolution, light count, view distance, particle count, interior count and anti-aliasing. All of them apply at page load. Changed in a running game, resolution and view distance apply at once, light count, particles and interiors from the next match, and anti-aliasing only after a page reload.

Measured at the audited commit in headless Chromium with software rendering (no graphics card), start of a match: 78 to 92 draw calls and 62,000 to 76,000 triangles, depending on spawn point and preset. The real frame rate there was 2 to 6 frames a second at 1280×720. An earlier version of this page said "around 10 fps". That was wrong: 10 is the lowest number the on-screen counter can show, and it is still the floor at this commit. The benchmark tool measures real frame times; on GitHub's virtual Apple Silicon runners the benchmark scenes ran at 58 to 60 fps in a 1024×642 window ([EVIDENCE_LOG.md](EVIDENCE_LOG.md)). **No physical device has been tested**, phone or computer.

## Deployment

The server needs to be a long-running process that holds WebSocket connections and keeps matches in memory. That rules out "serverless functions" style hosting for the server.

**Simplest: one service.** `npm run build && npm start`, or the `Dockerfile`. The server serves the client files, the map, and the WebSocket from one port. This is meant for Fly.io, Railway, Render or a VPS; it has not been run on any of them. `fly.toml` is an example with a placeholder app name and has never been used.

**Split:** put `client/dist` on any static host (Cloudflare Pages, Netlify, GitHub Pages) and the server elsewhere. Build the client with `VITE_SERVER_URL=https://your-server` and start the server with `ALLOWED_ORIGINS=https://your-client-site`. This has not been deployed either. The only thing tried is the dev client pointed at a server on another local port with `VITE_SERVER_URL`.

Server environment variables: `PORT`, `HOST` (the address to listen on; unset means every network interface), `ALLOWED_ORIGINS`, `ALLOW_BOTS`, `CLIENT_DIR`, `MAP_FILE`, and two for testing only, `DEBUG_HOOKS` and `DEBUG_WIN_HEIGHT`. `server/.env.example` lists `PORT`, `ALLOWED_ORIGINS`, `ALLOW_BOTS` and the two testing ones. Two things to know:

- Bots are on by default. `NODE_ENV=production` turns them off unless `ALLOW_BOTS=1` is also set, and `ALLOW_BOTS=0` turns them off anywhere. `npm start` sets neither, so a server started that way has bots on. The Dockerfile sets `NODE_ENV=production` and `fly.toml` sets `ALLOW_BOTS=0`, so both turn them off. The desktop app sets `NODE_ENV=production` and `ALLOW_BOTS=1`, so it has bots.
- `DEBUG_HOOKS` and `DEBUG_WIN_HEIGHT` are honoured in a production build if they are set. Do not set them on a real server.

Limits to know about: matches live in one process's memory, so a restart ends all matches, and you can't run two copies behind a load balancer without sticky routing. Nothing restarts the process if it crashes, and one malformed request can crash it (see Known gaps). The page must be served over HTTPS for phones to allow pointer lock and audio reliably.

None of this has been deployed. `npm run build` and `npm start` were run locally: by the audit on a clean copy of `c257c7e`, and once in a scratch copy of this commit (2026-12-06), where the server served the page and passed the socket suite 12/12. The audit also ran the Dockerfile's build steps outside Docker and started the built server with `NODE_ENV=production`. Not checked: the Docker build itself, the Alpine image, the final `npm install ws@8` step, the health check, running as user `node`. The Docker image has never been built by anyone (no Docker daemon in the build or audit environment).
