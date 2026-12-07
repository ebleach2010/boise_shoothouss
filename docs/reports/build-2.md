# Build 2: movement v2 (sprint, roll, dive, knockdown), switch `CONFIG.features.move2`

Gate run on branch foundation-wip (HEAD 9da4878) in the working tree, with `move2` and `chassis` both on, which is the shipped state of this gate.

Where things were checked uses three labels:
- **unit test**: vitest in this repository.
- **headless scene**: a server Match or a scripted scene run in Node, without a browser.
- **browser on this box**: two real Chromium clients against one local server, in a Linux container with 4 cores, no GPU, and SwiftShader software rendering.

Not covered by this build:
- It was not exported as a Mac app.
- It was not tested on a physical MacBook.
- The Windows preset was not measured on Windows.

## Changed files and commits

commits: see git log. The integrator commits; this gate changed no git state.

Build 2 files (new, untracked until the integrator commits):
- server/src/gameplay/systems/movement.ts
- server/src/gameplay/systems/knockdown.ts
- client/src/game/systems/movement.ts
- client/src/config/movement.ts
- client/src/player/moveanim.ts
- client/src/ui/panels/movement.tsx and movement.css
- server/test/movement.test.ts, knockdown.test.ts, knockdown.scenes.test.ts, owlag.test.ts
- client/test/movement.test.ts

Gate edits to shared or integrator files (flagged for the integrator):
- **shared/src/config.ts**: `features.move2: true`.
- **server/src/gameplay/systems/index.ts**: `movement` and `knockdown` registered in BUILTIN.
- **client/src/game/predict.ts**: the ack no longer splices `MeSnap.ow` commands off `pending`. ow is not a count of commands to drop. A live check showed ow stuck at 10 after a 1 s load, and the prediction drifted.
  - New test server/test/owlag.test.ts covers prediction under constant latency at 4 sizes. It fails with the old predict.ts (shown in a scratch copy).
- **shared/src/scenes.ts**: the phys-bench lanes gain a 9th field `still`; slot 3 was re-recorded for move2.
- **server/test/golden.test.ts**: re-recorded, plus a new all-off golden. See "Before and after".

Test edits:
- v1-specific tests are pinned to every switch off, with the saved switches restored afterwards: authority, defects, hooks, systems, reconnect, size, snapshotfor, scenes, match, system, and shared scenes replay.
- authority: the move2 run-over now expects one `dmg` with w = CAUSE.ram (-3).
- defects: a new move2 giant bound.
- client/test/game-hooks.test.ts: a new test checks that with move2 on, Shift is sprint (not sneak) on foot, C still sneaks, and Space is roll.

## Before and after

Golden hashes (server/test/golden.test.ts). Each change was explained by diffing dumped streams. The full table is in the gate's golden.md.

| switch | run | before -> after | reason |
|---|---|---|---|
| move2 on | A | f2f0faff -> e1c35271 | stepPlayer2 accelerates (accelTime 0.2 s x inertia) where v1 sets speed at once; positions differ from tick 1; on-foot path 174 m -> 145 m |
| move2 on | B | aa8e11c5 -> 1af39004 | Same cause; path 995 m -> 475 m; destroy events 11 -> 2, melee 73 -> 31 |
| move2 on | C | ab3bccf5 -> 7184f0ef | Same cause; positions only |

- No new PSnap keys and no `kd` events in the golden: its inputs never sprint, roll or dive.
- The all-off golden still hashes to the v1 values with every system registered: A f2f0faff, B aa8e11c5, C ab3bccf5.

Check results:

| state | typecheck | vitest | protocol suite | two-browser suite |
|---|---|---|---|---|
| all switches off | exit 0 | 65 files, 1572 tests passed | 12/12 | 29/29 |
| move2 on | exit 0 | 66 files, 1579 tests passed | 12/12 | 29/29 |
| move2 + chassis (final, after the late client fixes) | exit 0 | 66 files, 1581 tests passed | 12/12 | 29/29 |

## Captures

Real `page.screenshot` frames: PNG, 1280x720, deviceScaleFactor 1, LOW preset. They come from play run 9 of the gate's play script (browser on this box). Each one was looked at.

| file | what it shows |
|---|---|
| media/build-2/01-sprint-2.4m-A-own-view.png | A (red) at 2.44 m sprinting towards B (blue). The stamina bar (bottom left) is partly drained. |
| media/build-2/02-after-dive-2.4m-B-view.png | B's own view right after A's dive at 2.4 m. B's camera faces away, so A is not visible. The dive itself is proven by the snapshots: B received A in mode 2. |
| media/build-2/03-roll-2.4m-B-view.png | B's view during A's roll at 2.4 m. A is the small red figure beyond the taxi. |
| media/build-2/04-giant-39m-after-knockdown-A-own-view.png | A at 39.01 m in its own view, after the 39 m knockdown. The KNOCKED DOWN label had already cleared when the frame was taken; the label was read from the DOM at the time of the kd. |
| media/build-2/05-run-over-2.4m-B-own-view.png | B at 2.44 m tumbling after A's car ran it over. Health is 1270/1600: capped CAUSE.ram damage, and B is alive. |

## Gameplay checklist

| item | status | evidence (where verified) |
|---|---|---|
| walk 2.4 m | working | Browser on this box, runs 5, 6, 8, 9: moved 6.5 to 7.1 m, with the client's prediction an exact replay of the server (`mvExact` true). Also unit tests in server/test/movement.test.ts and client/test/movement.test.ts. |
| walk 39 m | working | Browser runs 5, 6, 8, 9: moved 9 to 40 m, exact replay true. |
| sprint 2.4 m / 39 m | working | Browser: B's snapshots carry F.sprint (512) for A and A's stamina drops (0.74 at 2.4 m, 0.80 to 0.87 at 39 m). Shot 01. Unit test for the key mapping (Shift = sprint, C = sneak) in client/test/game-hooks.test.ts. |
| roll 2.4 m / 39 m | working | Browser runs 5, 6, 8, 9: B received A in mode 1 at both sizes. Shot 03. |
| dive 2.4 m | working | Browser runs 5, 6, 8, 9: the server put A in mode 2 and B saw it. Headless probe: mode 2 after a sprint run-up. |
| dive 39 m | partial | Browser: every run became a roll (mode 1, never 2). The A page ran at 1.8 to 3.4 fps, and frame gaps over 200 ms trip the hold rule, which resets the sprint timer that a dive needs. A headless probe at 39 m could not show it either: the sprinting giant trips on low obstacles first (mode 3). Not verified at 39 m. |
| dive into someone | missing | Browser at 2.4 m: a dive into B gives no kd on B; the characters pass through each other. No rule for a diving body hitting a player exists in this build. |
| knockdown (trip) 2.4 m / 39 m | working | Browser: `kd` event (c 7), B sees mode 3, and A's screen shows the label KNOCKED DOWN, at both sizes. Unit and scene tests in knockdown.test.ts and knockdown.scenes.test.ts. |
| no firing while down | working | Browser at 2.4 m (runs 5, 6, 8, 9) and at 39 m (run 9): magazine 8 -> 8 while down. In runs 5, 6 and 8 the 39 m click was processed after the get-up, because the page ran at under 2 fps (inconclusive). A headless probe at both sizes shows the server refuses fire while down. |
| get run over (2.4 m) | working | Browser runs 5, 6, 9: `kd` c 0 by A, `dmg` w -3 (CAUSE.ram) of 330 to 518, and B stays alive. Shot 05. Run 8 failed to line the car up on B (setup, not a game fault). Unit test: authority runOver expects one capped dmg. |
| get run over at 39 m | missing | Not possible in this build: nobody over 1.4 m can drive (chassis maxOccupantHeight), and a car cannot knock a 39 m giant down. |
| prediction under latency (MeSnap.ow) | working | Unit test server/test/owlag.test.ts. A live check before the fix showed ow stuck at 10. |
| giant step bound | partial | stepPlayer2 lets a giant pop out of overlap up to one radius per tick ("speed + one radius" in the contract). Measured: 44.8 m of the 46.2 m allowed in one tick at 156 m. The new defects test bounds it, but the v1 bound (run step only) does not hold under move2. A design concern. |

## Benchmark device and frame time

Measured on: **Linux container, 4 cores, no GPU, Chromium with SwiftShader software rendering: not representative of a Mac.**
- One browser at a time, 1280x720, deviceScaleFactor 1.
- Solo match via `__dr.bench.quickStart({ bots: 1 })`.
- Both switches on.
- `__dr.perf.stats()` after `perf.reset()`.
- Other sessions' processes may have shared the 4 cores; this was not controlled.

| preset | state (10 s) | frames | fps | avg ms | p95 ms | max ms |
|---|---|---|---|---|---|---|
| LOW | standing on foot | 196 | 19.5 | 51.4 | 66.7 | 83.4 |
| LOW | driving the starter taxi | 151 | 14.7 | 68.2 | 83.4 | 100.1 |
| MEDIUM | standing on foot | 160 | 16.0 | 62.7 | 83.3 | 100.1 |
| MEDIUM | driving | 131 | 12.7 | 78.6 | 116.6 | 133.4 |
| HIGH | standing on foot | 46 | 4.5 | 221.4 | 250.0 | 299.9 |
| HIGH | driving | 70 | 6.7 | 149.8 | 183.4 | 266.7 |

During two-browser play (two pages rendering at once, LOW), A ran at 7.5 to 8.3 fps at 2.4 m and 1.8 to 3.4 fps at 39 m.

## Multiplayer test result

Two real browser clients (Alice and Bob) went through the lobby (create, join by code, ready, start) against one server on this box. The server ran the tree with both switches on, plus a scratch test fixture that only adds kits for Build 3.

Every check reads the server's own messages (snapshots and events) in the other client.

Build 2 rows in the final run (run 9):
- walk, sprint, roll and knockdown at 2.4 m and 39 m: PASS.
- dive at 2.4 m: PASS.
- no firing while down at 2.4 m and at 39 m: PASS (the 39 m row was inconclusive in runs 5, 6 and 8).
- run over: PASS.
- dive at 39 m: FAIL. It became a roll, as explained above.

The whole run: 24 passed, 5 failed (4 of them Build 3 rows). No page errors in either browser.

The repository's own suites, both switches on: protocol 12/12 and two-clients 29/29.

## Blockers and next integration step

Blockers and open items:
- **Dive into a person** has no effect: there is no body-on-body rule for a dive.
- **Dive at very low frame rates** turns into a roll: the hold rule resets the sprint timer.
- **The giant pop-out bound** is one radius per tick (see the checklist).
- **The predict.ts change** is in an integrator file. Please review it with owlag.test.ts.

Next integration step:
1. The integrator commits move2 from b23/gate/stage-move2.
2. Then chassis from stage-chassis.
3. Then the three late client edits that are only in the working tree (see build-3.md).
4. Decide whether dive-into-person belongs to Build 2 or a later build.
5. Decide whether the dive's sprint requirement should survive hold-rule gaps.
