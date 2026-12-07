# Build contracts (foundation for Builds 1-8)

The contract every build works against. It describes files that exist in this tree; where code and this page disagree,
the code's doc comments win and this page gets fixed. Status of the foundation (step S0): **types, tables, tunables and
small pure helpers are live and tested; everything that needs a build's real work throws `not implemented: <name>` and
is called from nowhere** (`shared/test/determinism.test.ts` enforces both). All `CONFIG.features` switches are `false`:
the game plays exactly as before and the golden traces are unchanged.

## 1. File tree and owners

"Owner" is the only agent that edits the file. `I` = integrator (frozen for builds; ask for a change), `Bn` = Build n.

```
shared/src/
  config.ts            I   all tunables (D9). A build edits ONLY its own banner section (see section 5)
  math.ts              I   + fnv1a, streamSeed (named random streams: a lossy mix of the secret stream key and the stream's name)
  protocol.ts          I   wire v2: flags, index tables, PSnap/VSnap/ItSnap/MeSnap, events, actions, dbg commands
  world.ts             I   v1 collision and rays (frozen) + gather, surfaceHeight, groundBelow, MapData.surf
  sim.ts               B2  stepPlayer/stepVehicle FROZEN; MoveV2 state, "who steps when", pack/hitbox helpers live; stepPlayer2, probeCircle, applyKnock stubs
  physics/dmath.ts     I   deterministic sin/cos/atan2 (live)
  physics/vec.ts       I   V3 / Quat helpers (live)
  physics/body.ts      I   13-number rigid body, impulses, semi-implicit Euler (live)
  physics/strike.ts    B2  StrikeResult, vehicleStrike (live)
  physics/contact.ts   B3  PhysEnv (others, actors), Contact, StepOut; collideBodyWorld, resolveContacts, resolveBodyPair, sweepGuard, boxClear stubs
  physics/chassis.ts   B3  ChassisState/Def, packChassis, driveInput live; chassisDef, makeChassis, stepChassis, seatPosition, wheelTelemetry stubs
  physics/heli.ts      B4  HeliState/Def, packHeli, heliInput live; heliDef, makeHeli, stepHeli, turretAim stubs
  physics/item.ts      B5  ItemBody/Def/Hit, itemDef live; stepItem, throwVelocity, itemStrike stubs
  lighting/lights.ts   B1  LIVE: StaticLight, DynLight, lightFalloff, generateStaticLights, collectDynamicLights (venue signs wait on B6's generateVenues)
  lighting/field.ts    B1  LIVE: LightField (tile, sample, peek, bake, invalidate); cache cap is per LOD (light.field.maxTiles is an array)
  lighting/illum.ts    B1  LIVE: luminance, heightFade, seeThreshold, quantIllum, exposureTicks, illuminationAt, actorIllumination, beamHits, canSeeTarget, canSeeMarker
  lighting/plan.ts     B1  internal: plan segment-crossing test shared by lights.ts and field.ts (not re-exported)
  venues.ts            B6  Venue, offersAt, venueOpen live; generateVenues, venueInReach stubs
  interact.ts          B3  reachFor live; pickInteraction, deployPose stubs
  scenes.ts            I   SceneDef, SceneStep (command / held input / act / fire / expect), SCENE_IDS live; buildProvingGround, sceneDef stubs (S5)
server/src/gameplay/
  match.ts             I   authoritative match; gains hook call sites at S1, loses moved code at S3
  system.ts            I   MatchSystem, MatchHost, Services, SYSTEMS order, call-site list, SystemRegistry (live, tested)
  systems/<id>.ts      one file per system, owner in the table inside system.ts (light B1, movement+knockdown B2,
                       vehicles+deploy and the v2 half of seats B3, heli B4, items+disarm+smoking+replay B5,
                       effects+economy+loot B6, wounds B7, channel+bag+scenes I, and the v1 moves at S3 by I:
                       bots, weapons, projectiles, pickups, rampage, v1 seats)
server/src/rooms/room.ts I  random match seed and SECRET stream key, per-member snapshots, private events, echo RTT, scene selection (S2, S5)
client/src/game/
  Game.ts, Input.ts    I   gain hook call sites, the GameCtx methods and the controls table reader at C1
  system.ts            I   GameSystem, GameCtx, HudSlices, HUD panel registry, CLIENT_SYSTEMS order, GameSystems (live, tested)
  systems/<id>.ts      one file per client system, owner in the table inside system.ts (bag, interact shell, scenes: I)
client/src/config/     controls.ts I (one row per control), settings.ts I (QUALITY keeps its shape),
                       <system>.ts owned by that system's build: client-only tunables and its Record<Quality, ...> table
client/src/ui/         App.tsx, styles.css I; panels/<system>.tsx + its CSS owned by that system's build
client/src/world/CityRenderer.ts, client/src/player/Character.ts, player/rig/*   I: reached through GameCtx
client/src/{lighting,vehicles,items,...}/   meshes, shaders, sounds of a build: owned by that build
desktop/app/main.cjs   I   passes ALLOW_SCENES=1 to the bundled server behind `--scenes` (S5), as it does DEBUG_HOOKS
tools/e2e/slice.mjs    B8  drives the `slice` scene through real clients (the directive's end-to-end vertical slice)
docs/reports/build-N.md  Bn  the directive's report, same seven headings every time: changed files / commits, before and
                       after, captures, gameplay checklist (working / partial / missing), benchmark device and frame
                       time per quality preset, multiplayer test result, blockers and next integration step
shared/test, server/test, client/test       each build adds `<topic>.test.ts`; never edits another build's tests
```

Two agents never share a file. Per-system state lives in the system or in fields it adds to `Player` / `Vehicle` /
`HudSlices` by declaration merging **in its own file**; systems reach each other only through `m.services` and hooks.
**Shared first**: a build has a server agent and a client agent. The server agent owns everything of that build under
`shared/` (step functions, stubs, its config section) and lands it with tests before the client agent starts
predicting with it; the client agent treats `shared/` as read-only and asks for changes.

## 2. Requirement -> file map

| Build | Requirement | Shared | Server system | Client system | Wire | Config | Switch |
|---|---|---|---|---|---|---|---|
| 1 | Static lights from the map; baked LightField both sides read | lighting/lights.ts, field.ts | light | lighting | `MatchInit.ws` | `light` | `lighting` |
| 1 | Illumination, flashlight 1.25 s / muzzle 0.4 s exposure, per-observer "!" (never through walls) | lighting/illum.ts | light (`afterFire`, `postTick`) | lighting | `MeSnap.il xp ex` | `exposure` | `lighting` |
| 1 | Bots see with the same rule | illum.ts `canSeeTarget` | light (`services.canSee`), bots | - | - | `exposure` | `lighting` |
| 1 | x2 dealt / x2 taken stays on the tactical flashlight only | - | (v1 `flashOn`; never applied by `damageExact`) | - | `F.flash` | `flashlight` | - |
| 2 | Sprint + stamina, roll, dive, trip, knockdown, stun / KO; no invulnerability, only the lower hitbox | sim.ts `stepPlayer2`, hitbox helpers | movement, knockdown; core `hitCylinder` | movement | `F.sprint`, `B.sprint/roll`, `PSnap.m mt`, `MeSnap.mv cv ow`, `kd` | `move`, `net` | `move2` |
| 2 | Run over = knock + capped damage, never an instant kill | physics/strike.ts | knockdown (`tick`: `services.vehicleBody` -> `damageExact`); core's v1 ram only while the switch is off | - | `kd`, `dmg.w`, `CAUSE.ram` | `strike` | `move2` |
| 3 | Rigid-body taxi, car, motorcycle; handbrake; crashes; mass matters between vehicles | physics/contact.ts, chassis.ts | vehicles (`move`, `tick`, `vehicleBody`, `damageVehicle`) | vehicles | `VSnap.k y q sa hp`, `VF.*`, `MeSnap.vs`, `vhit`, `shot.v` | `physics`, `vehicles`, `crash` | `chassis` |
| 3 | Seats replicated; passengers; only seat 0 drives | chassis.ts `seatPosition`, interact.ts | seats (`Player.y`, `eject`, `unseat`) | seats, interact | `PSnap.se`, `VSnap.se`, `act seat` | `vehicles`, `interact` | `chassis` |
| 3 | Deploy a vehicle from a kit, never onto a player or a vehicle | interact.ts `deployPose`, contact.ts `boxClear` | deploy (+ channel, bag) | vehicles (prompt), bag | `act item`, `veh+`, `veh-`, `deny` (`occupied`) | `deploy` | `chassis` |
| 3-7 | Bag: kits, packs, cigarettes, drinks, bandages | - | bag (I, S6: `bagCount/Add/Take`), weapons (`giveWeapon/takeWeapon`) | bag (I) | `MeSnap.bag` | `economy.bagMax` | - |
| 4 | Helicopter: 6 DOF, hover assist, landing, gunner turret; can be shot down | physics/heli.ts | heli (`move`, `onFire`, `damageVehicle`) | heli | `VSnap.ro hp`, `VF.assist`, `act hover`, `shot.tv`, `MeSnap.tr`, `CAUSE.turret/crash` | `heli` | `heli` |
| 5 | Physical items indoors and out; dropped weapons; disarm; held can | physics/item.ts (`stepItem`, `itemStrike`) | items, disarm | items | `ItSnap`, `ItemInit`, `it+ it- itr ith`, `PSnap.hd`, `FX.fumble`, `act take/throw` | `items`, `disarm`, `can` | `items` |
| 5 | Throwing knife + 5 s kill replay that delays the respawn | item.ts | items (`onFire`), replay (`respawnExtra`, `sendTo`) | replay | `ReplayData`, `replay` msg, `MeSnap.rp kn` | `knife`, `replay` | `items` |
| 5 | Smoking: bonus kill credit, cough | - | smoking | smoking | `FX.smoking/cough`, `kill.c`, `cough` | `smoke` | `items` |
| 6 | Money, bars / shops / gas, buying | venues.ts | economy | economy | `MeSnap.$`, `act buy`, `buy`, `kill.$` | `economy`, `venues` | `economy` |
| 6 | Loot crates (car common, motorcycle rare, helicopter very rare); static, outside the item cap | - | loot | economy | `crate` (public), `loot` (private), `act open` | `loot` | `economy` |
| 6 | Alcohol, energy drink, food overshield, growth shot (size only) | sim.ts `MM` bits, `MoveV2.ph` | effects (+ channel; `setHeightMult`) | effects | `PSnap.fx os bh ch`, `MeSnap.ef`, `fx`, `chan`, `chanx` | `effects` | `economy` |
| 7 | Minor / major wounds, bleeding, 3 s bandage with interrupts | - | wounds (+ channel, bag; `damageExact`) | wounds | `FX.bleed/bandaging`, `MeSnap.wd`, `wound`, `CAUSE.bleed` | `wounds` | `wounds` |
| 8 | Scenes that drive and assert, benchmarks, debug commands (D10), the vertical slice | scenes.ts (`slice`) | scenes | scenes | `scene` msg, `dbg` (`DebugCmd`), `scn`, `stat` | `scenes`, `bench` | `DEBUG_HOOKS`, `ALLOW_SCENES` |
| 1, 8 | Low / medium / high presets, measured | - | - | each system's `config/<system>.ts` | - | - | - |

Size scaling everywhere uses the helpers at the bottom of `config.ts` (`secToTicks`, `charMass`, `kneeHeight`,
`stepHeight`, `sprintSpeed`, `bulbRange`, plus v1 `playerSpeed`, `playerRadius`, `sizeScale`). Every build tests its
rules at h = 0.1524, 2.4, 39 and 392 m.

## 3. Determinism rules

1. **Exact operations only** in `shared/src/physics` and `shared/src/lighting`: `+ - * /`, `Math.sqrt abs min max
   floor ceil round trunc sign imul`. No `Math.sin/cos/tan/atan2/pow/hypot/exp/log/random`, no `**`, no `Date`, no
   `performance`. Trigonometry comes from `physics/dmath.ts`. A unit test scans both folders. The same applies to
   `stepPlayer2`. The promise is **bit-identical on the same engine build** (Node and the Electron / Chrome client are
   both V8): frozen v1 code and `World` use `Math.hypot / cos / sin / pow`, so another engine may differ in the last
   bit, and there the next snapshot's exact state corrects it. Tests assert bit equality within one engine only.
2. **Fixed steps**: one call = one 30 Hz tick; chassis 4 sub-steps, helicopter 2, items by speed. `dt` is never measured.
3. **Fixed order**: players and vehicles ascending id; world candidates from `World.gather` (ascending); systems in
   `SYSTEMS` / `CLIENT_SYSTEMS` order; never iterate a `Set`/`Map` whose insertion order depends on timing.
4. **Integer-tick timers** (`secToTicks`, `m.tickN`). v2 code never compares against the float seconds clock.
5. **Random streams**: a system draws from `m.stream('<its id>')` (`mulberry32(streamSeed(key, name))`). `Match.rng`
   belongs to v1 code only (also after it moves into a system at S3): one extra draw shifts every golden trace.
   **What is secret is the stream key, not the match seed.** The seed (`MatchOpts.seed`) drives `Match.rng`, whose
   first draws make the pickup table of the start message and whose later ones travel in every `destroy` event: a
   client can work it out from the first message of a match (measured: under a minute on one core) and then knows every
   later draw of `Match.rng`. The streams are keyed by a second number, `MatchOpts.sk`, which `Room` draws separately
   for every match and which nothing sent depends on (absent = the seed, so a test or a scene that fixes the seed
   fixes its streams). Whatever a client must not predict draws from a stream; a system sends outcomes, never raw
   draws. `MatchInit.ws` is a third, independent random number.
6. **Budgets inside shared code are counts** (rays, items), never clocks. The millisecond budgets of `light.field` are
   turned into ray counts by the caller, outside the deterministic bake. A budget may delay prefetching; it may never
   change an answer (`LightField.sample` bakes the few corners it needs on demand).
7. **Step functions are pure**: they read their arguments and `CONFIG`, allocate nothing, and report through an `out`
   object. Module-level scratch is allowed (single thread), re-entrancy is not.
8. **Prediction replays shared code from exact state**: `MeSnap.mv` / `cv` / `vs` are unrounded; public snapshot
   fields are rounded and are for interpolation only. Every alive player is stepped at least once per tick
   (sim.ts, "who steps when"); the client drops `MeSnap.ow` pending commands. Moving vehicle pairs and light
   characters are server only; sleeping vehicles and heavy characters are in `PhysEnv` on both sides.
9. **Golden traces**: with every switch off, `Match.snapshot()` bytes and the event stream are those of v1 (the
   prototype plus its rejoin fix `485495b`, which resets the input numbering on a rejoin). New public
   fields are omitted at their defaults. A build flips its switch in ONE commit that re-records
   `server/test/golden.test.ts` and says so in the message.

## 4. Wire rules (protocol.ts)

- Additive only; index tables are append-only; v1 actions keep the meaning of `v` (`weapon` with v = 7 stays refused
  until Build 5 appends the knife to `WEAPON_ORDER` in its switch-on commit). `w` in `shot / dmg / kill` may be a
  negative `CAUSE`: branch on the sign before indexing `WEAPON_ORDER`.
- `Match.snapshot()` stays the public, untailored form (the golden test hashes it). `Match.snapshotFor(id)` (S2) adds
  `tk` and the private `me`, and sends `mg rs gr hk inv rl` as 0 for every OTHER player: inventory is private.
- A public event never carries a private field: two events (`crate` to all, `loot` to the opener via `emitTo`).
- Clients send intents (`act`, `fire`, `in`); the server acts on its own state. Positions from clients are never used.
- Static pickups (`pk`/`pkr`) and grenades/rockets (`pr`) keep their v1 paths; items are a separate, new channel.

## 5. config.ts sections

`features, net, physics, scale` I - `light, exposure` B1 - `move, strike` B2 - `vehicles, crash, deploy` B3 - `heli` B4 -
`items, knife, can, disarm, smoke, replay` B5 - `economy, venues, loot, effects, interact` B6 - `wounds` B7 -
`scenes, bench` I. The SERVER-side agent of a build edits its section; client agents ask it for new values. New keys
only inside your own section; the integrator resolves the (rare) textual merge. Only numbers the SIMULATION reads
belong here; visual, audio and quality numbers go in `client/src/config/<system>.ts`. `configHash()` travels in
`MatchInit.cfg` so a client built from other numbers reloads instead of mispredicting.

## 6. Migration order

Server (each step keeps `npm run typecheck` and `npm test` green; S1-S4 leave the golden constants untouched):

- **S0 (done)** contracts in this page.
- **S1** `Match` implements `MatchHost` (`tickN`, `seed`, `ws`, `services`, `systems`, `emitTo`, `sendTo`, `stream`,
  `damageExact`, `hitCylinder`, `hitscan`, `fired`) and calls the hooks at the points listed at the top of `system.ts`:
  per-player `playerPre / onInput / move / playerPost`, `onFire` before the v1 fire checks, `afterFire`,
  `onDestroy`, `respawnExtra`. Core installs the v1 answers of `vehicleBody` / `damageVehicle`; vehicle slots become
  tombstones instead of being removed. No system registered yet: byte-identical.
  **`postMove` is declared but has no call site yet**: it follows `stepPlayer2` in the on-foot step, and both join
  `Match.exec` in ONE integrator edit when Build 2 lands the step (the determinism test allows no caller of a stub).
  Until then a `postMove` on a system never runs: Build 2 asks for that edit, it is not already made.
- **S2** `Match.snapshotFor(id)` (private `me`, other players' inventory zeroed, `hidePlayer`); `Room` draws the match
  seed, the stream key and `ws` from `crypto.randomBytes` (scenes and tests fix them through `MatchOpts`), sends
  per-member snapshots (the public part built once per send) and private events, measures RTT with `echo`, sends
  `MatchInit.pv / cfg / ws`. Unlike everything in `Match`, these Room changes are behind no switch: a client that
  answers `echo` is rewound by the server's measured round trip, not by its own `ping.r` claim (a v1 client, which
  never answers, keeps the v1 rule and its v1 bound, `net.rewindMaxMs`).
- **S3** pure moves, byte-identical: bots (`playerPre`), weapons (reload in `playerPost`), pickups, rampage (stomp in
  `playerPost`), projectiles (`tick`), and v1 enter / exit / engine / lights / eject into `seats` (seat 0 only drives).
- **S4** players are created with `makeMoveState`; core keeps `baseH` and `h = baseH * hMult`; history entries gain
  `y, hh, hr` and every hit test goes through `hitCylinder`; `MeSnap.mv` is sent; the client reconciles from it.
- **S5** scenes: `buildProvingGround`, `sceneDef`, the `scene` message, `dbg` routed through `onDebug`, headless `runScene`
  that plays `inp` steps and fails on an `expect`; `desktop/app/main.cjs --scenes`.
- **S6** `channel` (timed actions with interrupts) and `bag` (the one inventory): deploy, drinks, smoking, bandage and
  crates all need both.

Client: **C0 (done)** contracts - **C1** `Game` implements `GameCtx` (views, holds, controls table, city and pass
hooks) and calls the hooks; `event` goes to every system - **C2** `HudSlices` in the store, the panel registry drawn by
`App.tsx`, the `bag` system - **C3** scene picker and debug overlay.

Builds then proceed behind their switches. Hard dependencies: 4 needs 3 (seats, vehicle list); 8 is last. Builds 1, 2,
3, 5, 6, 7 touch disjoint files and may run in parallel after S6 and C2; where one needs another's service
(`services.knock`, `services.wound`, `services.spawnItem`), the inert default makes the feature a no-op until both land.

## 7. Open questions for the owner (defaults are in place; none blocks a build)

- Leaving a helicopter on a roof: roofs are landable but characters cannot walk on them yet, so exit is ground only.
- Venue names: generic labels (`venues.useMapNames: false`) rather than real business names from the map data.
- Money on death is kept (`economy.deathDropFrac: 0`); a bleed-out credits the wounder for `wounds.major.creditSeconds`.
- Keys (`client/src/config/controls.ts`): with `move2` on, Shift becomes sprint and sneak keeps C; Space rolls on foot.
- Pistol and blade are never lost on disarm (the holder fumbles instead), so nobody is ever left unarmed.
- Hiding unseen players from the wire (`exposure.cullHidden`, `F.hidden`, `hidePlayer`) stays off: public events
  (`shot.o`, `spawn`, `kd`, `ith`, `vhit`, `buy`, `it-`) still carry positions and need per-recipient filtering first.
  Until then a modified client can read positions of players it should not see.
- The stream key is 32 bits (the match seed is not a secret at all: determinism rule 5). Nothing sent depends on the
  key today, because no system draws from a stream yet. Once one does, its visible outcomes let a patient cheat search
  that stream's 2^32 seeds, and from one stream's seed the key, and with it every other stream, is a second search of
  the same size. Proposal before the first build ships a stream whose outcomes matter (loot, wounds): a wider key
  (two 32-bit words) and a generator with as much state, instead of `mulberry32(streamSeed(key, name))`.
