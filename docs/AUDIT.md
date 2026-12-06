# Phase 0 audit: what the prototype really did

This is the state of the game at commit `c257c7e`, the prototype as it stood before any work on the build directive. Seven auditors each took one area, ran the code (probe scripts against the real server classes, and live matches between real browser clients), and classed every feature the directive mentions. A second, independent agent per area then re-ran the evidence and tried to overturn each status; where the two disagreed, the verifier's status is the one shown and the change is listed at the bottom of that area's page. Two more agents hunted for bugs without a feature list, and a four-agent panel compared engines by building things, not by reading about them.

- **CURRENT**: works the way the directive wants, shown by a run.
- **PARTIAL**: some of it works; the row says which part does not.
- **MISSING**: not there.
- **BROKEN**: there, but a run showed it doing the wrong thing.

Anything nobody could show working by running it is MISSING. Everything was run on one Linux machine with no graphics card, on localhost. No row here is a result from a Mac, a real network or a human playing.

## Totals

| Area | CURRENT | PARTIAL | MISSING | BROKEN | Independently verified |
|---|---|---|---|---|---|
| [Core loop, lobby, growth, win](audit/01-core.md) | 16 | 6 | 8 | 5 | yes |
| [Vehicles](audit/02-vehicles.md) | 11 | 6 | 20 | 3 | yes |
| [Characters, movement, collision](audit/03-characters.md) | 7 | 9 | 14 | 3 | yes |
| [Weapons, flashlight, combat](audit/04-weapons.md) | 10 | 10 | 12 | 4 | yes |
| [Lighting, rendering, presets](audit/05-lighting.md) | 3 | 17 | 15 | 2 | yes |
| [World, map, interiors, shops](audit/06-world.md) | 9 | 6 | 18 | 0 | yes |
| [Platform, build, tests, performance](audit/07-platform.md) | 14 | 22 | 16 | 9 | yes |
| **All** | **70** | **76** | **103** | **26** | |

275 rows. Most of MISSING is the directive's new features (ragdolls, chassis physics, helicopter, shops, wounds), which nobody claimed existed. The BROKEN and PARTIAL rows are the ones that describe the prototype falling short of what it already claimed.

## The pages

| Page | What is in it |
|---|---|
| [Core loop, lobby, growth, win](audit/01-core.md) | every feature in the area: status, what a run showed, how to reproduce it, what the verifier changed |
| [Vehicles](audit/02-vehicles.md) | every feature in the area: status, what a run showed, how to reproduce it, what the verifier changed |
| [Characters, movement, collision](audit/03-characters.md) | every feature in the area: status, what a run showed, how to reproduce it, what the verifier changed |
| [Weapons, flashlight, combat](audit/04-weapons.md) | every feature in the area: status, what a run showed, how to reproduce it, what the verifier changed |
| [Lighting, rendering, presets](audit/05-lighting.md) | every feature in the area: status, what a run showed, how to reproduce it, what the verifier changed |
| [World, map, interiors, shops](audit/06-world.md) | every feature in the area: status, what a run showed, how to reproduce it, what the verifier changed |
| [Platform, build, tests, performance](audit/07-platform.md) | every feature in the area: status, what a run showed, how to reproduce it, what the verifier changed |
| [Defects found by the bug hunters](audit/08-defects.md) | bugs found by attacking the simulation and the client without a feature list |
| [Engine decision](audit/09-engine.md) | the three options, what each evaluator built, the judge's verdict and what it gives up |

The probe scripts, their output and the screenshots the pages cite are in [`tools/audit/`](../tools/audit/README.md). They are pinned to `c257c7e`.

## What is broken

The 26 BROKEN rows are about 20 separate defects, because three of them were found independently by more than one auditor (the frame-rate counter that cannot read below 10, giants being thrown across the map, and kill credit for explosives).

- **[Core loop, lobby, growth, win](audit/01-core.md):** Kill credit for projectiles across owner death/respawn and for simultaneous kills; Lobby host hand-over when the host leaves and only bots remain; Rejoin or reload after the match has ended; Return to lobby while a player is in the reconnect grace (ghost seat); Giant-scale movement with rampage off (9+ kills, 78 m and up).
- **[Vehicles](audit/02-vehicles.md):** Regression test 'taxis collide with buildings instead of driving through them'; e2e check 'engine and headlights toggle independently'; Vehicle speed independent of client frame rate.
- **[Characters, movement, collision](audit/03-characters.md):** Growing past 2.3 m while indoors (4th kill inside a building); Giant-scale collision with rampage off (about 39 m and up); Incidental (outside my area): HUD fps counter cannot read below 10.
- **[Weapons, flashlight, combat](audit/04-weapons.md):** Rocket blast at a wall: which side takes the damage; Rocket spawn point when the shooter is touching a wall; Kill attribution for explosives; Fire-rate gate vs legitimate clients.
- **[Lighting, rendering, presets](audit/05-lighting.md):** HUD FPS counter below 10 fps; Render resource cleanup between matches.
- **[Platform, build, tests, performance](audit/07-platform.md):** Networking: reconnect to a running match; HTTP server robustness (health / map / static files); Frame-time instrumentation (HUD performance readout); DOCS: IMPLEMENTATION_STATUS.md false claims; DOCS: GAME_DESIGN.md / CONTROLS.md false claims; Simulation speed follows the client's frame rate (below 10 fps); Input starvation: a connected client that stops sending inputs; Memory: instrumentation and leaks across matches; Lobby seat lifecycle (ghost seats, reload in lobby, ready flag).

None of these is fixed by this commit. Each gets a regression test when it is fixed, and the golden-trace hashes are re-recorded in the same commit with a note saying why they moved.

## What changed after the audited commit

The auditors read `c257c7e` and nothing newer, on purpose, so the audit would describe the prototype and not the work in progress. Fourteen commits were already on the branch by the time they finished. These rows are affected. "Addressed" here means a later commit targets the row; it does not mean an auditor re-verified it.

| Audit row | Status at `c257c7e` | Since then |
|---|---|---|
| Native macOS build, Apple Silicon and Intel targets, desktop shell, Windows preset | MISSING | `4d36a98`, `49baf0c`: an Electron shell with the server embedded (`desktop/`, [DESKTOP.md](DESKTOP.md)). GitHub's Apple Silicon runner builds the arm64 app, launches it and runs the benchmark; the Windows runner builds and launches it under software rendering. Never run on a physical MacBook or a Windows machine with a graphics card. |
| Code signing / notarization | MISSING | The Mac app is ad-hoc signed on the runner (enough to launch on Apple Silicon). It is not signed with a Developer ID and not notarized, so macOS will warn on first open. |
| CI configuration | MISSING | `.github/workflows/desktop.yml`: typecheck, unit tests, desktop build and launch test on macOS and Windows runners. |
| Benchmark scenes, bench scripts | MISSING | `77c4442`, `17b620e`: fixed benchmark scenes with frame-time percentiles, a capture tool, and a headless simulation benchmark (tick cost, snapshot size). |
| Frame-time instrumentation (HUD readout) | BROKEN | The benchmark measures real frame times from its own timer and does not use the HUD counter. The HUD counter's floor of 10 is still there. |
| Networking: reconnect to a running match | BROKEN | `485495b`: the reconnected player's input counter now resumes past the old one; a unit test covers it. |
| e2e check 'engine and headlights toggle independently' | BROKEN | `8bdf8dd`: the check waits for the HUD to show the flags instead of sleeping 400 ms. The other fixed waits the audit lists are still there. |
| Multiplayer determinism (no golden trace) | PARTIAL | `ca5a67d`: three seeded matches hashed end to end (`server/test/golden.test.ts`). Still one JS engine on one CPU type. |
| Evidence log, before captures | MISSING | `b36624a`, `202d39b`: [EVIDENCE_LOG.md](EVIDENCE_LOG.md) and `docs/media/before/`. |
| Protocol versioning | MISSING | `ccb0ec9` defines `PROTOCOL_VERSION = 2` in the contracts. The server does not refuse a mismatched client yet; that lands with the server refactor. |
| Physics engine / rigid bodies | MISSING | `ccb0ec9`: a tested rigid-body core (`shared/src/physics`: deterministic math, body integration, car-strike impulse). Chassis, helicopter, contacts and thrown items are declared and throw "not implemented". |
| False claims in the docs | BROKEN | Corrected in the commit after this one. |

## Engine decision, in short

The judge's verdict ([full page](audit/09-engine.md)): **keep the TypeScript client, the authoritative Node server and the lobby workflow; ship it as an Electron app (separate arm64 and x64 Mac apps, a Windows build); stay on Three.js's WebGL2 renderer for now; do not move to Godot, Unity, Unreal or Bevy.** Scores out of 10: keep the stack 8, same but switch to the WebGPU renderer now 7, Godot 5.

Why, in the judge's words: it is the only option where each of the eight builds can end as a tested, playable checkpoint from this machine, and it does not throw away working multiplayer code. What it gives up: an engine's built-in clustered lighting, global illumination and editor; the game is limited to roughly four shadow-casting local lights plus the moon; character animation has to be written as code. Godot's ceiling is higher, but nobody could cash it in here: no editor, no Mac, and its vehicle and physics-replay limits would have meant two different vehicle models on server and client. The judge says to revisit after the first measured run on a real Mac.

**One place the build does not follow the judge: physics.** The judge recommends Jolt (an open-source physics engine, compiled to WebAssembly so the same binary runs on server and client) for vehicles, characters and props. The build contracts ([BUILD_CONTRACTS.md](BUILD_CONTRACTS.md)) were written while the engine panel was still running, and they define the authoritative bodies (taxi chassis, helicopter, thrown items) as hand-written fixed-step TypeScript in `shared/src/physics`, restricted to arithmetic that gives the same bits on any CPU. This is the integrator's call, not a panel verdict, and the judge did not evaluate it (the panel compared the old 2.5D movement code against Jolt and Rapier). The reasoning:

- **Prediction stays exact and nearly free.** The judge measured 6 to 14 ms to rewind and replay Jolt for one correction, against 0.045 ms per tick for the game's own step function, and says a Jolt client must accept visible corrections in vehicle collisions. With one shared step function the client's car is where the server's car is.
- **Server and Mac agreeing does not rest on an untested claim.** The judge could not run Jolt on an arm64 CPU; its cross-CPU argument is from the WebAssembly specification. The hand-written code has a test that pins its results bit for bit.
- **The world is simple.** Flat ground, vertical-walled buildings, at most a few dozen moving bodies. A four-wheel raycast suspension with a slip-based tyre model is the same kind of vehicle model Jolt ships, and the judge found Jolt's drag, gearing and speed cap have to be written by hand either way.

What it risks is the part physics engines are good at: stable contact between a rolling, sliding chassis and walls or other cars. So there is a gate. Build 3's chassis has to pass its test course (rest without jitter, 120 mph into a wall without passing through, kerb strikes, rollover and recovery, car against car) at the fixed step. If it does not, Jolt goes in behind the same step interface, with thresholded correction as the judge describes. For Build 2's ragdoll, which is cosmetic and client-side by contract (the server sends state and impulses only), Jolt on the client is allowed and the judge's scale rule (motor frequency 2 Hz divided by the square root of size) is the starting point.
