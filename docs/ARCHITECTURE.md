# Architecture

## The one idea that matters

The server runs the game. Browsers send what the player is *trying* to do (stick position, where they're looking, "I pressed fire"), and the server decides what actually happens: where you are, who got hit, who died, who grew, which building fell, who won. This is called a **server-authoritative** design, and it's why a modified client can't teleport, hand itself kills, or declare victory. Those messages simply don't exist.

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

It's an npm "workspaces" monorepo (one repository, three packages that can import each other).

**`shared/`** is imported by both sides as `@dr/shared`.
- `config.ts`: every balance number.
- `world.ts`: the map as collision geometry. Buildings are footprint polygons with a height, stored in a grid of 40 m cells so lookups only touch nearby buildings. It answers three questions: "can a circle of this size stand here?", "what does this ray hit first?", "is there a clear line between these two points?". It also generates interiors from a seed.
- `sim.ts`: `stepPlayer` and `stepVehicle`, which advance one player or taxi by 1/30 s.
- `protocol.ts`: the exact shape of every message.

**`server/`**
- `index.ts`: HTTP (`/health`, the map file, optionally the built client) and the WebSocket endpoint at `/ws`.
- `rooms/room.ts`: lobby codes, seats, colours, ready states, host, reconnect tokens, bots, starting and restarting matches.
- `gameplay/match.ts`: the match itself.
- `gameplay/bots.ts`: the optional test bots. They produce the same input messages a human would, so they can't do anything a player can't.

**`client/`**
- `game/Game.ts`: the frame loop, prediction, camera, turning server events into effects and sound.
- `world/CityRenderer.ts`: draws the city.
- `ui/App.tsx`: every screen that isn't the 3D view.

## Choices that differ from the suggested stack, and why

The brief suggested Colyseus, React Three Fiber and Rapier, and allowed substitutions with a reason.

- **Plain `ws` instead of Colyseus.** With one room type and four players, the room logic is about 200 lines. Colyseus would add a state-sync layer I'd then have to work around to send compact snapshots.
- **Three.js directly instead of React Three Fiber.** The game view rebuilds nothing through React; it mutates a few big meshes every frame. React is only used for menus and HUD, where it's good.
- **A small custom collision system instead of Rapier.** The world is prisms on flat ground, so collision is 2D polygons plus a height check. Writing it by hand means the **identical** code runs on the server and in the browser and gives the same answer on both, which is what makes prediction (below) work without rubber-banding. A general physics engine doesn't promise that across machines. The cost: no stacking, no ragdolls, no real vertical movement.
- **No audio files.** All sound is synthesized, which keeps the download small and sidesteps licensing.

## Networking

- **Tick rate:** the server simulates 30 times a second and sends a snapshot (everyone's position, health, height, etc.) 20 times a second. One-off things (a shot, a kill, a building falling) go as events.
- **Client prediction:** your own character and taxi move immediately on your screen using the shared sim, without waiting for the server. Each input carries a sequence number. When a snapshot arrives saying "I've processed up to input 812 and you were here", the client rewinds to that position and replays inputs 813 onward. If it predicted right (it nearly always does, since it's the same code), you see nothing.
- **Interpolation:** other players are drawn about 110 ms in the past, sliding between the last two snapshots, so they move smoothly instead of hopping 20 times a second.
- **Lag compensation (light):** when you fire, the server checks the shot against where targets were a moment ago, using a short position history, so you don't have to lead targets by your ping. How far back it looks is half your measured ping plus the 110 ms interpolation delay. It rewinds positions only, not buildings or taxis.
- **Reconnect:** on joining you get a random session token. If your connection drops mid-match your seat is held for 45 seconds and the client automatically rejoins with the token.
- **Victory:** the server checks height against the win height when a kill is applied, freezes the match, and broadcasts the result.

### What the server refuses

- Messages over 2 KB, binary messages, more than 240 messages a second from one socket: the socket is closed.
- Anything that isn't valid JSON with a known type: ignored.
- Numbers are clamped and checked (a stick can't be pushed past 1.0; NaN and infinities are dropped).
- Each player has an input budget tied to real time, so sending inputs faster doesn't move you faster.
- Firing checks the weapon, ammo, reload state and fire rate. The client sends only an aim direction; the shot always starts from where the server says you are.
- Starting the match, adding bots, and so on check that you're the host.
- Browser origin can be restricted with `ALLOWED_ORIGINS`.
- Names are stripped to letters, digits, spaces and `_ - . ! ?`, max 14 characters.

### Known gap

The server sends every player's position to every client, including enemies you can't see. A cheater reading network traffic could build a radar. Fixing it means only sending players who are visible or audible to you ("interest management"); it's on the to-do list. Also, the aim direction is taken at face value, so an aimbot (software that aims for you) would work, as it does in most shooters without dedicated anti-cheat.

## Rendering and performance

- The map is cut into 160 m **chunks**. Each chunk's buildings are merged into one mesh (so the graphics chip draws it in one go, a "draw call") the first time the camera gets near, at most two chunks per frame to avoid stutter. Far chunks are hidden, and very far ones are freed from memory.
- Windows aren't textures. A shader draws the window grid and decides which are lit from the building's id.
- Lights are expensive, so there's a fixed pool: 2, 4 or 8 spotlights depending on quality (shared between your flashlight/headlights and the nearest other players'), plus a couple for interiors and muzzle flashes.
- View distance grows with your height: at six inches you see a block or so through the fog; at 300 m you see the whole city.
- Interiors are only built for the few buildings nearest to you.
- Quality presets (Low/Medium/High) change resolution, light count, view distance, particle count and anti-aliasing.

Measured in headless Chromium with software rendering (no graphics card), start of a match on Medium: 87 draw calls, about 66,000 triangles. Frame rate there is around 10 fps, which says nothing about a real phone. **No real-device performance testing has been done.**

## Deployment

The server needs to be a long-running process that holds WebSocket connections and keeps matches in memory. That rules out "serverless functions" style hosting for the server.

**Simplest: one service.** `npm run build && npm start`, or the `Dockerfile`. The server serves the client files, the map, and the WebSocket from one port. Works on Fly.io, Railway, Render, a VPS. `fly.toml` is an example with a placeholder app name.

**Split:** put `client/dist` on any static host (Cloudflare Pages, Netlify, GitHub Pages) and the server elsewhere. Build the client with `VITE_SERVER_URL=https://your-server` and start the server with `ALLOWED_ORIGINS=https://your-client-site`.

Server environment variables (see `server/.env.example`): `PORT`, `ALLOWED_ORIGINS`, `ALLOW_BOTS`, `CLIENT_DIR`, `MAP_FILE`, and two for testing only, `DEBUG_HOOKS` and `DEBUG_WIN_HEIGHT`.

Limits to know about: matches live in one process's memory, so a restart ends all matches, and you can't run two copies behind a load balancer without sticky routing. The page must be served over HTTPS for phones to allow pointer lock and audio reliably.

None of this has been deployed. The production build and the Docker image's file layout were run locally; the Docker image itself was not built (no Docker daemon in the build environment).
