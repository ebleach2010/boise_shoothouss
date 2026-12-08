# Build 1: the night (static lights, light field, exposure, "!" marker, bots that see by the light), switch `CONFIG.features.lighting`

Gate run in the worktree wt-b1i (branch b1i, base 7efc149, where Builds 2 and 3 are already switched on). After this gate, `lighting`, `move2` and `chassis` are all on. Nothing is committed yet.

Where things were checked uses three labels:
- **unit test**: vitest in this repository.
- **headless scene**: a server Match run in Node, without a browser.
- **browser on this box**: real Chromium clients against one local server, in a Linux container with 4 cores, no GPU, and SwiftShader software rendering.

Not covered by this build:
- It was not exported as a Mac app.
- It was not tested on a physical MacBook.
- The Windows preset was not measured on Windows.
- **HIGH is very slow in software rendering** (about 2 fps here with lighting on). Real-GPU frame times are still unknown.

## Changed files and commits

commits: none. The integrator commits; this gate changed no git state. client/src/game/vehicles.ts still shows as conflicted (UU) in the git index from the integrator's 3-way apply. The file itself is resolved, but it needs `git add` before the commit.

Build 1 files (new, untracked until the integrator commits):
- server/src/gameplay/systems/light.ts (server half: exposure, sight, the "!" lists)
- client/src/lighting/ (system.ts, api.ts, bake.ts, dynamic.ts, fieldtex.ts, moon.ts, post.ts, shader.ts, sky.ts, dressing/, exposure/)
- client/src/game/systems/lighting.ts, client/src/config/lighting.ts
- client/src/ui/panels/lighting.tsx and lighting.css
- server/test/light.test.ts, light.sizes.test.ts, light.kit.ts
- client/test/lighting.test.ts, exposure.test.ts, exposureServer.test.ts, dressing.test.ts, lightingSwitch.test.ts
- tools/bench/light-server.ts
- The shared half (shared/src/lighting/) was already in the base commit.

Small edits to existing files (from the Build 1 worktree, ported by the integrator):
- client/src/game/passes.ts: setSceneDrawer.
- client/src/world/CityRenderer.ts: the lit branch.
- client/src/game/vehicles.ts: the taxi view is disposed in `remove()` behind the switch.
- server/src/gameplay/systems/bots.ts: a bot targets only someone `services.canSee` says it can make out.

Switch-on edits made by this gate:
- **shared/src/config.ts**: `features.lighting: true`.
- **server/src/gameplay/systems/index.ts**: `light` registered in BUILTIN.
- **server/src/gameplay/systems/light.ts**: the header comment now says the system is registered (comment only).
- **server/test/golden.test.ts**: GOLDEN.C re-recorded (91564489 -> 53b5532a), with the reason in a comment. GOLDEN_OFF unchanged.
- **server/test/systems.test.ts, server/test/hooks.test.ts**: the built-in lists now include `light`.
- **shared/test/config2.test.ts**: the switches that are on are now listed exactly as `['lighting', 'move2', 'chassis']`. It is no weaker than before: switching any of the three off, or any other switch on, fails it.

## Before and after

Golden hashes (server/test/golden.test.ts). Each change was explained by diffing dumped streams. The full table is in the gate's golden.md (scratchpad b1i/gate/golden.md).

| switch | run | before -> after | reason |
|---|---|---|---|
| lighting on | A | 280efc69 -> 280efc69 | Unchanged. No bots in A, and il / xp / ex are in MeSnap, which the golden does not hash. |
| lighting on | B | 947996b8 -> 947996b8 | Unchanged, same reason. |
| lighting on | C | 91564489 -> 53b5532a | C's two bots now chase only someone they can see. At night across the map they never can (canSee: 0 yes, 17,634 no), so they wander from tick 4. With canSee forced to true, C hashes 91564489 again. |

- The all-off golden still hashes to the v1 values with `light` registered: A f2f0faff, B aa8e11c5, C ab3bccf5.

Check results (all in wt-b1i on this box):

| state | typecheck | vitest | protocol suite | two-browser suite |
|---|---|---|---|---|
| lighting off (before the flip) | exit 0 | 73 files, 1691 tests passed (golden and all-off golden unchanged) | 12/12 | 29/29 (default quality) |
| lighting on | exit 0 | 73 files, 1691 tests passed | 12/12 | LOW: 21/29, retry 21/29. Default: 19/29, retry 26/29 |

The two-browser failures with lighting on are timing, not game rules:
- At LOW, the shot misses, and the 7 rows that need that kill fail with it. The harness turns the camera onto the target over 4 x 90 ms. A lit LOW frame here takes about 170 to 200 ms, so the camera has not caught up when it fires. A scratch copy that only adds about 2 s (a frame-time measurement) before firing passed 29/29 at LOW, with the same 90 ms waits. The suite was not changed.
- At default quality (HIGH on a desktop), frames take about 420 to 480 ms. The taxi-throttle, walking, hit, kill-feed and reconnect rows fail on frame timing, as the integrator saw before (26/29 and 25/29).
- The integrator's earlier lighting-on run at LOW passed 29/29. So at LOW the result depends on timing.

## Captures

Real `page.screenshot` frames from one browser client (A) on this box, with a second player (B) on a raw socket. Both run against the real server. Each pair shows the same spot, size and camera, with the switch off and on, at quality HIGH, 1280x720, deviceScaleFactor 1. The two halves are scaled to 800x450 and put side by side. Every file is under 400 KB, and each one was looked at. The numbers come from the server's own MeSnap, read at the moment of the shot.

| file | what it shows |
|---|---|
| media/build-1/01-main-street-2.4m.png | West Main Street at 2.44 m. Off: flat blue night. On: street lamps, lit shopfronts, a warm road. A's illumination is 6/15. |
| media/build-1/02-shopfront-0.15m.png | A door light on a shopfront at 0.15 m. On: the wall and pavement are lit and A casts a shadow. A's illumination is 9/15. |
| media/build-1/03-interior-0.15m.png | Inside Union Block (restaurant) at 0.15 m. On: ceiling lamps and soft shadows. A's illumination is 15/15. |
| media/build-1/04-giant-39m.png | 39 m over Main Street. On: streets and windows lit across the city. |
| media/build-1/05-giant-312m.png | 312 m. `dbg grow` doubles the height, so it can set 312 m or 624 m but not 392 m; 312 m is the nearest. The server moved A to open ground (472, 191). On: the lamp grid of downtown. This file was reduced to 256 colours to stay under 400 KB. |
| media/build-1/06-flashlight-2.4m.png | A's flashlight on B, 7 m ahead in the dark. On: B is lit inside the cone and a "!" is over B. Server: B's xp = 37 (the beam sets it to 38 at each evaluation), and A's ex = [B]. |
| media/build-1/07-muzzle-flash-2.4m.png | B firing an SMG 8 m ahead, away from A. On: the muzzle lights the ground and A, and a "!" is over B. Server: B's xp = 12 (each shot exposes for 12 ticks), A's ex = [B], and A's own illumination is 15/15 from B's muzzle. Off: no light from the shots. |
| media/build-1/08-marker-exposed-2.4m.png | B firing 18 m ahead in open view. On: the "!" over B. Server: B's xp = 11, A's ex = [B]. |
| media/build-1/09-marker-hidden-2.4m.png | B firing behind the dark building ahead (27 m away; the spot was picked so no line reaches B from A's eye or camera). On: no "!" anywhere. Server: B's xp = 10, so B is exposed, but A's ex is empty, because the wall hides B. B itself is not visible in this picture; the server numbers are the evidence. |

Not shown: a flashlight at 39 m or 392 m. Exposure and the "!" at those sizes are covered by unit tests only (light.sizes.test.ts).

## Gameplay checklist

| item | status | evidence (where verified) |
|---|---|---|
| static lights from the map, same list on both sides | working | Unit test: light.test.ts, generateStaticLights gives the same list and bytes as the client builds from MatchInit.ws. Browser on this box: street, door and interior lights drawn (shots 01 to 05). |
| baked LightField read by server and client | working | Unit tests (shared lightingField, light.test.ts). Browser: the client's lit ground matches the field (shots 01 to 05). |
| my illumination (il 0..15) | working | Unit test: light.test.ts "il is always sent". Browser: il read from MeSnap during the captures (6, 9, 15, 15, 15). |
| flashlight exposes the target for 1.25 s (38 ticks) | working | Unit tests: light.test.ts "the beam time is exactly 38 ticks", light.sizes.test.ts at 0.1524, 2.4, 39 and 392 m. Browser: B's xp = 37 under A's beam (shot 06). |
| holding a lit flashlight does not expose the holder | working | Unit test: "the holder's own beam never exposes the holder", at five sizes and four pitches. |
| a firearm shot exposes the shooter for 0.4 s (12 ticks) | working | Unit tests: light.test.ts and light.sizes.test.ts. Browser: B's xp 10 to 12 while firing (shots 07 to 09). A blade or a grenade throw exposes nobody (unit test). |
| "!" over an exposed player, per observer | working | Unit test: light.test.ts lists. Browser: the "!" over B, A's ex = [B] (shots 06 to 08). |
| "!" never through walls | working | Unit test: "leaves it out for one behind a building". Browser: B exposed behind a building, A's ex empty, no "!" (shot 09). |
| no "!" over a dead player | working | Unit test: "a player who dies while exposed leaves every list". |
| bots see by the same rule (canSeeTarget) | working | Unit tests: light.test.ts (a bot does not chase a player in the dark; it does under a lamp at 30 m; never through walls) and light.sizes.test.ts at four sizes. Headless scene: golden C. |
| x2 dealt / taken stays on the tactical flashlight only | working | Unit test: "the light system has no damage hook; damageExact ignores a lit flashlight". HUD on this box shows "LIGHT ON · 2x DMG BOTH WAYS" (shot 06). |
| server authority | working | Exposure, sight and the "!" lists are computed in server/src/gameplay/systems/light.ts. The client only draws MeSnap il / xp / ex (client/test/exposureServer.test.ts, over a real socket). |
| lighting at 0.1524 / 2.4 / 39 / 392 m | partial | Unit tests at all four. Browser captures at 0.15, 2.44, 39 and 312 m: 392 m cannot be set with `dbg grow`. |
| a destroyed building's lights go dark | working | Unit test: "after a giant flattens a lit building ...". Not checked in the browser. |
| frame rate | partial | See below. Playable at LOW only, and only just, in software rendering. |

Small gaps found by this gate (not fixed here):
- client/test/exposure.test.ts "is not registered while CONFIG.features.lighting is off" can no longer fail now that the switch is on. lightingSwitch.test.ts still covers the off path.
- The client's `exposure.debug()` is not wired into the lighting system's debug hook, so the debug overlay shows no marker counts. Its own comment says so.

## Benchmark device and frame time

Measured on: **Linux container, 4 cores, no GPU, Chromium with SwiftShader software rendering: not representative of a Mac.**
- One browser at a time, 1280x720, deviceScaleFactor 1.
- Solo match via `__dr.bench.quickStart({ bots: 1 })`, with the bot told to stand still (`dbg bot`).
- On foot at 0.1524 m on West Main Street (the capture spot): 10 s standing still, then 10 s walking (W held, with A held for the middle 3 s).
- Taken from `__dr.perf.stats()` after `perf.reset()`.
- Other sessions' processes may have shared the 4 cores; this was not controlled.

| lighting | preset | state (10 s) | frames | fps | avg ms | p95 ms | max ms |
|---|---|---|---|---|---|---|---|
| off | LOW | standing | 148 | 14.7 | 67.9 | 83.3 | 100.0 |
| off | LOW | walking | 149 | 14.5 | 68.9 | 83.4 | 100.1 |
| off | MEDIUM | standing | 126 | 12.6 | 79.5 | 100.0 | 116.7 |
| off | MEDIUM | walking | 139 | 13.5 | 73.9 | 83.4 | 116.8 |
| off | HIGH | standing | 87 | 8.7 | 115.5 | 133.3 | 166.6 |
| off | HIGH | walking | 88 | 8.4 | 119.1 | 133.4 | 166.6 |
| on | LOW | standing | 57 | 5.7 | 176.3 | 200.0 | 233.3 |
| on | LOW | walking | 62 | 5.8 | 171.2 | 199.9 | 216.7 |
| on | MEDIUM | standing | 27 | 2.7 | 375.3 | 400.0 | 416.6 |
| on | MEDIUM | walking | 31 | 2.7 | 368.3 | 433.4 | 483.3 |
| on | HIGH | standing | 23 | 2.1 | 481.9 | 516.6 | 1349.9 |
| on | HIGH | walking | 28 | 2.4 | 417.8 | 466.7 | 483.3 |

- Match start (quickStart to first snapshot), off / on: LOW 2.5 s / 7.6 s, MEDIUM 2.8 s / 11.6 s, HIGH 2.9 s / 12.8 s.
- Distance walked in the 10 s: about 9.7 m in every run off and at LOW on. It was 5.3 m at MEDIUM on and 4.8 m at HIGH on. Below about 3 fps a held key moves the character less. This was seen, not diagnosed. It looks like the existing input and hold rules at very low frame rates, not a Build 1 rule.
- Server cost (integrator's bench, 4 players + 4 bots, 60 s): mean 0.52 ms per tick with the 1 ms bake-ahead budget, max 3.7 ms, 0 of 1,800 ticks over 4 ms.
- In software rendering, lighting on costs about 2.5x at LOW and 4x at HIGH. Whether a real GPU on a Mac or a Windows PC holds 60 fps is still unknown.

## Multiplayer test result

The repository's own suites, run in wt-b1i on this box:
- Lighting off: protocol 12/12, two-browser 29/29.
- Lighting on: protocol 12/12. Two-browser at LOW: 21/29 twice; at default quality: 19/29, then 26/29. The failures are frame-time failures (see "Before and after").
- In both browsers, every check reads the server's own messages in the other client.

Captures (above) used a real browser client and a second player on a raw socket. The server decided every exposure and every "!" list, and the client only drew what it was sent. No page errors were seen during the captures or the benchmark.

## Blockers and next integration step

Blockers and open items:
- **Frame time in software rendering**: lighting on is 2 to 6 fps here. The two-browser suite cannot pass reliably at HIGH on this box. A real-GPU measurement on a Mac and on Windows is needed before anyone relies on these numbers.
- **The light rule for big bodies** needs a decision: the server tests a flashlight beam against the side of the body facing the light, not its centre line. Without that, an ordinary flashlight could never expose a giant taller than about 100 m.
- **light.field.serverMsPerTick**: the integrator recommends lowering it to about 0.25. Not changed.
- **Dark ground for the largest giants** (luma about 48/255 at 624 m) is a look-tuning item and needs a HIGH-quality probe.
- **The "!" from a hidden shooter**: in a first try at shot 09, B's muzzle flash showed around a corner while the server correctly listed no "!" (judged from A's eye, not the over-the-shoulder camera). This is by design, but players may find it surprising.

Next integration step:
1. `git add client/src/game/vehicles.ts` to clear the UU state.
2. Commit Build 1 with the switch on: the files above, plus the golden re-record (C 91564489 -> 53b5532a, reason in golden.md).
3. Measure LOW, MEDIUM and HIGH on a real GPU (Mac and Windows) before deciding the default preset with lighting on.
4. Decide the big-body light rule and the serverMsPerTick budget.
