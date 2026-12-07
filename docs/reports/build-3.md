# Build 3: rigid-body vehicles, seats, crashes and deployable kits, switch `CONFIG.features.chassis`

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

Build 3 files (new, untracked until the integrator commits):
- server/src/gameplay/systems/vehicles.ts and deploy.ts
- client/src/game/systems/vehicles.ts and seats.ts
- client/src/config/vehicles.ts
- client/src/vehicles/fx.ts and pose.ts
- client/src/ui/panels/vehicles.tsx, vehicles.css, seats.tsx and seats.css
- server/test/vehicles.test.ts, vehicles.scenes.test.ts, vehicles.kit.ts, deploy.test.ts and seats2.test.ts
- client/test/seats.test.ts and vehicles2.test.ts

Also already modified by Build 3 before this gate: server/src/gameplay/match.ts, systems/seats.ts and rooms/room.ts.

Gate edits to shared or integrator files (flagged for the integrator):
- **shared/src/config.ts**: `features.chassis: true`.
- **server/src/gameplay/systems/index.ts**: `vehicles` and `deploy` registered in BUILTIN.
- **shared/src/scenes.ts**: the veh-course and slice expectations were re-recorded under the chassis (`const C3 = CONFIG.features.chassis`). This is a re-record, not a retune: Build 3 still owes a course tuned for rigid bodies.
- **client/src/ui/App.tsx** with a new **client/src/ui/v1drive.tsx**: under the chassis switch, the v1 drive block draws nothing. Browser play showed two speedometers side by side: the new dashboard at 39 MPH and the v1 block at 0.0 MPH, because nothing steps the v1 prediction under the chassis.
- **client/src/game/systems/vehicles.ts** (a Build 3 file, fixed in this gate): leave the vehicle from the snapshot hook.
  - Found in the browser: after getting out, the chase camera and dashboard stayed on the parked car.
  - Cause: Game calls `reconcile` only until one system owns it, and on foot with move2 on that is movement. The vehicles system never heard that the player had left.

Test edits:
- client/test/vehicles2.test.ts gains two tests, one for each client fix. Each fails without its fix (shown by putting the old code back once, then restoring).
- Tests pinned to switches off or adapted for the chassis:
  - channel.test (`spawnVehicle` stubbed for the deny test);
  - knockdown (chassis off where v1 is meant);
  - match ('vehicles' describe off);
  - scenes (cast within 1 m, driver within 1 m of the car);
  - system (field test off);
  - vehicles, deploy, seats2 and vehicles.scenes restore the saved switches.

## Before and after

Golden hashes with the chassis switched on, move2 already on. Each change was explained by diffing dumped streams.

| switch | run | before -> after | reason |
|---|---|---|---|
| chassis on | A | e1c35271 -> 280efc69 | VSnap gains `y` and `q`; `f` goes 1 -> 17 (VF.grounded) |
| chassis on | B | 1af39004 -> 947996b8 | Same VSnap changes |
| chassis on | C | 7184f0ef -> 91564489 | Same VSnap changes. The driven taxi moves as a rigid body (sp, sa) and crashes: one `vhit` at 6.72 m/s, crash damage with w = CAUSE.crash (-9), then one kill and one respawn |

With every switch off the golden still hashes to the v1 values: A f2f0faff, B aa8e11c5, C ab3bccf5.

Check results:

| state | typecheck | vitest | protocol suite | two-browser suite |
|---|---|---|---|---|
| move2 + chassis, before the late client fixes | exit 0 | 66 files, 1579 tests passed | 12/12 | 29/29 (taxi 10.8 m/s under the chassis) |
| move2 + chassis, final | exit 0 | 66 files, 1581 tests passed | 12/12 | 29/29 |

## Captures

Real `page.screenshot` frames: PNG, deviceScaleFactor 1, LOW preset, browser on this box. Each one was looked at.
- 01 to 05 and 08 are from play run 9, after both client fixes.
- 06 and 07 are from run 8. That run already had the exit fix; A is on foot in those frames, so the speedometer fix does not show in them.
- 08 is a 960x540 crop of the centre: the full frame of the 39 m city was over 400 KB.

| file | what it shows |
|---|---|
| media/build-3/01-taxi-driving-0.15m-A.png | A at 15.2 cm drives the starter taxi at 37 MPH. One dashboard; the seat badge reads DRIVER, YOU. |
| media/build-3/02-car-1.22m-A-driver.png | A at 1.22 m in the driver seat of a car (four seats on the badge), with B ahead on the road. |
| media/build-3/03-moto-0.15m-B-rider.png | B on the motorcycle (MOTORCYCLE dashboard) beside a taxi. |
| media/build-3/04-after-car-hits-moto-B-still-seated.png | B's view right after A's car hit the motorcycle (`vhit` 12.21 m/s). B is still seated: the rider was not thrown (see the checklist). |
| media/build-3/05-passenger-seat-B.png | B in the taxi's front passenger seat (badge: DRIVER TAKEN, FRONT PASSENGER YOU). No dashboard for a passenger. |
| media/build-3/06-deploy-car-kit-channel-A.png | A deploying a car kit: a green ghost 5 m ahead, the DEPLOYING CAR channel bar, and the bag with Car kit and Bike kit. |
| media/build-3/07-deployed-car-and-blocked-moto-ghost-A.png | The deployed car stands where the ghost was. The motorcycle kit ghost is red: BLOCKED, SOMEONE IS IN THE WAY, MOVE SOMEWHERE OPEN. |
| media/build-3/08-giant-39m-too-big-to-board-A.png | A at 39 m beside the taxi: YOU ARE TOO BIG and TOO BIG TO FIT IN THE TAXI. |

## Gameplay checklist

| item | status | evidence (where verified) |
|---|---|---|
| drive the taxi | working | Browser runs 5, 6, 8, 9: 33 to 35.5 m in 4 s at about 17.5 m/s. VSnap carries y and q. Shot 01. Unit and scene tests: vehicles.test, vehicles.scenes.test, and vehicles2 exact replay. |
| both clients agree on a stopped vehicle | working | Browser run 8: A and B have the stopped taxi at the same spot, to 0.01 m. The focused run 7 agreed to 0.1 m. Run 9's check failed because the script held brake past zero and reversed (-6.97 m/s): a script fault. |
| drive a car | working | Browser: a car spawns (`veh+`, k 1, hp 400), and A at 1.22 m boards seat 0 with the client prediction an exact replay of the server's chassis step. Shot 02. Unit test: vehicles2 prediction bit for bit, against a real server Match. |
| ride a motorcycle | partial | Browser: B boards seat 0 in every run. It drove 40.6 m in run 5, but only 0 to 1.7 m in runs 6, 8 and 9, where the scripted spawn spot put it against a wall or a taxi (shot 03). Unit and scene tests cover moto stepping and lean. |
| drive a vehicle at 39 m | missing (by design) | Nobody taller than 1.4 m can board (chassis maxOccupantHeight). Browser runs 5, 6, 9: the server refuses with `deny` r 6 (tooBig), and the HUD says TOO BIG TO FIT IN THE TAXI (shot 08). |
| run someone over | working | See Build 2: `kd` c 0 by A, `dmg` w -3, B alive (browser runs 5, 6, 9). |
| crash two vehicles | working | Browser: the server emits `vhit` on vehicle-vehicle hits (runs 6, 7, 9 at 21.09, 8.24 and 12.21 m/s). Headless scene (golden C): a driven taxi crash gives `vhit` at 6.72 m/s and crash damage with w -9. |
| motorcycle rider thrown by a hit over 12 m/s | missing in play | Browser runs 6, 7, 9: a car hit B's standing, manned motorcycle; B was never thrown (no `kd`, still seated, shot 04). Reading server/src/gameplay/systems/vehicles.ts: the throw rule runs only in the pair pass, which skips asleep bodies. A standing motorcycle is asleep, so the moving car meets it as a fixed box and nothing throws the rider. This cause is from reading the code, not proven by a probe. A hit on a moving motorcycle should throw (shared motoThrownByHit, unit-tested). |
| ride as a passenger | working | Browser runs 6, 8, 9: PSnap.se 1 and VSnap.se [0, 1]; in one snapshot B is 0.39 m from the moving car. Only seat 0 drives: B's attempt to take the driver seat is refused with `deny` r 3 (full). Shot 05. Run 5's one-snapshot check caught B 3.41 m from the car (timing). |
| deploy a vehicle from a kit | partial | Browser runs 5 and 8: after the channel, `chanx` ok 1 and `veh+` (shots 06 and 07). Runs 6 and 9: refused with `deny` r 13 (someone in the way: the script left B near the spot). A kit is never placed onto a player: refused with r 13 in every run. Unit tests: deploy.test. **Kits only exist through the gate's scratch fixture** (`dbg item a=99` adds 2 car and 2 moto kits): nothing in the game hands out a kit yet. |
| getting out returns the camera and HUD to the player | working (fixed in this gate) | Found in the browser (camera stayed on the parked taxi), fixed, unit test in vehicles2.test.ts. Browser probe after the fix: vehIn -1, no dashboard, third-person view of the character. |
| one speedometer while driving | working (fixed in this gate) | Found in the browser: two speedometers. Fixed with v1drive.tsx and a unit test. Shot 01 shows one dashboard. |
| handbrake and course tuning | partial | Handbrake-only braking is weak, about 1.4 m/s² (headless probe). The veh-course and slice scenes were re-recorded, not retuned. |

## Benchmark device and frame time

Measured on: **Linux container, 4 cores, no GPU, Chromium with SwiftShader software rendering: not representative of a Mac.**
- Same run as Build 2: one browser at a time, 1280x720, DSF 1.
- `quickStart({ bots: 1 })`, both switches on.
- 10 s driving the starter taxi (throttle, then a turn) and 10 s standing on foot after getting out.
- Other sessions' processes may have shared the 4 cores; this was not controlled.

| preset | driving fps (avg / p95 / max ms) | standing fps (avg / p95 / max ms) |
|---|---|---|
| LOW | 14.7 (68.2 / 83.4 / 100.1) | 19.5 (51.4 / 66.7 / 83.4) |
| MEDIUM | 12.7 (78.6 / 116.6 / 133.4) | 16.0 (62.7 / 83.3 / 100.1) |
| HIGH | 6.7 (149.8 / 183.4 / 266.7) | 4.5 (221.4 / 250.0 / 299.9) |

## Multiplayer test result

Two real browser clients went through the lobby against one server (both switches on, plus the scratch kit fixture).

Build 3 rows in the final run (run 9):
- start in own taxi, taxi drives, car spawns, 1.22 m driver boards with exact replay: PASS.
- B on the motorcycle, passenger seat, passenger moves with the car, only seat 0 drives: PASS.
- a kit never lands on a player, and a 39 m giant cannot board: PASS.
- FAIL: stopped-taxi agreement (script reversed past zero; this row passed in run 8).
- FAIL: the motorcycle drives (spawned against an obstacle; this row passed in run 5).
- FAIL: rider thrown (see the checklist).
- FAIL: deploy (someone in the way; this row passed in runs 5 and 8).

No page errors in either browser.

The repository's suites, both switches on: protocol 12/12 and two-clients 29/29.

## Blockers and next integration step

Blockers and open items:
1. **Rider thrown by a car into a standing motorcycle never happens.** The throw rule only runs between two awake bodies. The fix belongs in the shared physics or in the server pair pass: for example, wake a sleeper that a driven step touches, then let the pair pass resolve it. That change will move the golden and needs its own test.
2. **No source of kits in the game.** Deploying was only reachable through the scratch fixture.
3. **The vehicle course is re-recorded, not retuned.** The handbrake is weak.
4. **Nobody over 1.4 m drives.** This is by design, but it means "drive at 39 m" cannot be done.

Late client edits are only in the working tree, not in b23/gate/stage-chassis:
- client/src/game/systems/vehicles.ts
- client/src/ui/v1drive.tsx
- client/src/ui/App.tsx
- client/test/vehicles2.test.ts

Next integration step:
1. Commit chassis after move2, using the stage-chassis snapshot plus those four files.
2. Then make a decision on items 1 and 2 before Build 4 builds on vehicles.
