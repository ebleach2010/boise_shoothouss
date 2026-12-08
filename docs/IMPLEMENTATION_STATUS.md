# What works, what half-works, what doesn't exist

Written at the end of the first build, then corrected against the code after the Phase 0 audit. [AUDIT.md](AUDIT.md) is what the audit found by running the game at commit `c257c7e`. [BUILD_CONTRACTS.md](BUILD_CONTRACTS.md) is what is planned next. None of the planned mechanics are in the game: the contract code exists, no match runs it, and every `CONFIG.features` switch is off.

"Tested" below means one of three things, and each row says which:

- **unit**: `npm test`, 148 tests in 14 files. 41 of them run the real match and lobby code without a browser (`server/test/match.test.ts` 28, `lobby.test.ts` 7, `reconnect.test.ts` 2, `golden.test.ts` 4). The other 107 are for the foundation code of the planned builds (contracts, physics core, lighting maths, deterministic trig, system registries). None of that is switched on in a match; a few of those tests also call today's movement and map code. In the table, "unit" means those 41. The 4 golden tests drive random inputs and pin one hash per match: they catch a change, they do not check that anything is right.
- **browser**: `npm run test:e2e` (`tools/e2e/two-clients.mjs`), two separate headless Chromium windows (one desktop-sized, one emulating an iPhone 13 held sideways) connected to a real server. 29 checks. Positions, sizes and the final win are set up with debug teleport and grow commands. Aim and fire are written into the game object by the script, not sent as mouse events. Two of the 29 checks are a literal `true` after a wait.
- **socket**: `npm run test:protocol` (`tools/e2e/protocol.mjs`), four raw WebSocket clients plus hostile ones. 12 checks.

Last real results:

- unit: 148 of 148 passed at this commit (2026-12-06, Linux container, no graphics card).
- browser: **not reliably passing.** The suite uses fixed waits and is timing-sensitive on a machine without a graphics card. At the audited commit the audit pages record one pass (29/29) and at least eight failing runs: 28/29 at least four times ([platform](audit/07-platform.md), [core](audit/01-core.md)), 26/29 twice, one of those through a deliberately delayed connection ([core](audit/01-core.md), [vehicles](audit/02-vehicles.md)), 24/29 once under load ([platform](audit/07-platform.md)), and one failure with no score written down ([lighting](audit/05-lighting.md)). The pass is in [defects](audit/08-defects.md). One failing wait was fixed afterwards (`8bdf8dd`). Not run at this commit.
- socket: 12/12 at the audited commit, against the dev server and against `npm start`. At this commit: 12/12 against `npm start` in a scratch copy (2026-12-06; that run is not in [EVIDENCE_LOG.md](EVIDENCE_LOG.md)). Not run against the dev server at this commit.

A feature being "tested" means the named test touched it. It does not mean the feature is free of the bugs listed at the bottom of this page.

**What has not happened: no human has played this.** Not on a real phone, not on a physical Mac or PC, not four people at once, not over the internet, not from a second device on the same Wi-Fi. The only runs with graphics acceleration are automated launch tests on GitHub's virtual Mac runners ([EVIDENCE_LOG.md](EVIDENCE_LOG.md)). Everything below should be read with that in mind.

## Implemented

"Implemented" means the feature is in the game and runs. Many rows have defects the audit found; they are under [Known bugs](#known-bugs-and-rough-edges).

| Feature | Tested how |
| --- | --- |
| Real-data Boise map, 1-mile radius, 4,723 buildings, streets, parks, river | unit (map loads with more than 3,000 buildings, tallest is Eighth & Main, walls stop players and bullets). The exact counts are printed by `tools/audit/platform/facts.ts` (the script has the audit machine's paths hard-coded); no test asserts them |
| Lobby: server-made 6-character codes, join by code, wrong code rejected, 4 max, 5th rejected, colours, ready tag, host-only start, return to lobby, play again | unit (codes, 4 max, 5th rejected, host-only start, 2-player minimum, host passes on when the host leaves the lobby); socket (code, 4 join, 5th rejected, wrong code, guest cannot start); browser (create, join, wrong code, ready tag, return to lobby). **Not tested:** changing colour, play again. The ready tag gates nothing: the host can start with nobody ready |
| Server-authoritative simulation; forged position/kill/win messages ignored | browser and socket (forged fields ignored); unit (a shot fired too fast is refused). The same test's "while dead" step tests nothing: its own half second of ticks respawns the player about 880 m away, and the shot is fired |
| Start at six inches in a taxi with pistol + blade | unit; browser (taxi and height only) |
| Height and max health double per kill, health % kept | unit; browser (height on both clients, max health on the killer's client only; health % kept is unit only) |
| Death resets to six inches; lifetime kills kept; respawn delay and spawn protection | unit; browser (respawn at six inches with 100 health only) |
| Win at 4× the tallest building (392 m, 12 straight kills), computed from the map | unit (12 blade kills in a row with every building removed first); browser (player grown to one kill short with a debug command, then one kill; a victory record on both clients) |
| Taxis, one per player: analog throttle, 120 mph cap, steering, brake, reverse, enter/exit, giants don't fit | unit (crawl speed, engine off, enter/exit, giants don't fit); browser (`W` accelerates, the other client sees it move). The 120 mph cap is not tested: the only assertion on it runs with the taxi at 20 mph. **No test asserts** steering, brake or reverse: `golden.test.ts` drives taxis with random steering, brake and reverse but checks only a whole-match hash. The unit test "taxis collide with buildings" passes but tests nothing ([audit](audit/02-vehicles.md)) |
| Engine and headlights as separate switches, synced to other players | unit (two independent switches); browser (the driver's own HUD shows both). Sync to the other player's screen is not tested |
| Speed-to-loudness curve for taxis | unit (two points on the curve); not judged by ear. The curve only sets sound volume on each client; the server does not use it |
| Seven weapons, magazines, reloads, reserve ammo, central balance file | unit (`match.test.ts` fires the pistol, blade, grenade and rocket and checks the result; the SMG is only picked up. `golden.test.ts` fires the SMG, rifle and sniper with random inputs but checks only a whole-match hash. No test checks their damage, magazines or reloads) |
| Weapon flashlight: 2× dealt, 2× taken, visible beam, synced | unit (2× dealt, 2× taken, flag in the snapshot); browser (flag reaches both clients). The beam being visible is not asserted |
| Grenades and rockets: blast damage, self-damage | unit (grenade area damage, rocket hit and kill, death by your own grenade). **Not tested:** falloff, walls blocking the blast. Rocket blasts at walls are wrong about half the time (known bugs) |
| Pickups: seeded placement, server-decided, respawn, health packs heal 30% | unit (two players on one item, respawn, heal amount); socket (the pickup table is in the match start). No browser test takes a pickup |
| Cover: snap to a wall, slide, peek; walls stop bullets | unit (snap, slide, peek and leave on one solid building; bullets stopped by a building is a separate test). Not in any browser test. **Camera feel not judged by a person** |
| Rampage: off = solid, on = destroys only shorter buildings, taller ones block, synced by id + seed, rubble built on each client | unit (at 4.9 m and 9.8 m); browser (at 19.5 m: no building destroyed with rampage off, at least one with it on and the same count on the other client, a taller building blocks the giant). The rubble is not checked |
| Enterable buildings with seeded interiors that collide the same on server and client | unit (door openings, collision); browser (a six-inch player is placed 1 m inside a door with a debug teleport and checked to be inside the footprint; nobody walks in) |
| Client prediction, reconciliation, interpolation | browser: one check (after 1.2 s of walking, the predicted position is within 0.5 m of the server's). Interpolation of other players is not checked |
| Desktop keyboard/mouse, mobile touch controls | browser (keyboard drives the desktop client; aim and fire are set by the script, so **no repo test sends an in-game mouse event**). The phone-emulation client only fills in the menu and taps lobby buttons: **no repo test uses the in-game touch controls.** The audit drove them with its own scripts in Chromium phone emulation ([audit](audit/07-platform.md)). Never on a real phone |
| HUD: health, weapon, ammo, height, growth multiplier, kills, kills still needed, height ladder, minimap, context prompts, vehicle status, kill feed, scoreboard | browser (the test reads the engine and light flags, the kill feed and the victory record from the HUD state; everything else was only looked at in screenshots by the author) |
| Victory screen: winner, final height, multiplier, kills, match length, slow orbit camera around the winner, Return to Lobby, Play Again | browser (a victory record on both clients, the height read on the winner's client only; Return to Lobby clicked and both pages return to the lobby). **Not tested:** Play Again, the orbit camera, the other figures on the screen |
| Night scene: moon, stars, fog, lit windows. There are no street lights | screenshots |
| Chunk streaming, three quality presets, performance readout | Not covered by the three suites. The benchmark tool (`tools/bench/graphics.mjs`) reads frame times, draw calls and triangles. No test switches presets. The FPS number cannot read below 10 (known bugs) |
| Test bots, labelled `[BOT]`. On by default; off under `NODE_ENV=production` unless `ALLOW_BOTS=1`; off with `ALLOW_BOTS=0`. On under `npm start` and in the desktop app | unit (one seat held by a silent stand-in plus three bots, win height lowered to 1.2 m, run until a kill; bots refused when the server flag is off) |
| Rate limits, size limits, origin check, input validation | socket (oversized message, flooding socket, forged fields). **The origin check has no test** |
| Health endpoint, production build, single-service serving | socket (`/health`). The audit ran `npm run build` and `npm start` by hand on a clean copy of `c257c7e`. At this commit both were run once in a scratch copy (2026-12-06): the build finished, and the server served the page and passed the socket suite 12/12. One malformed request crashes the server (known bugs, reproduced in that run) |

## Partially implemented

- **Sound.** Everything is synthesized. Sounds get quieter with distance and are panned left or right (stereo only, no front/back), with muffling behind buildings. It runs without errors, but headless browsers have no speakers: **nobody has listened to it.** It may sound bad. Distances are enforced by the mixer, not verified by ear.
- **Performance on phones.** The streaming, pooling and quality settings exist. Real-device frame rates are unknown.
- **Building heights.** 1,379 of 4,723 are estimates (flagged in the data). See ASSET_SOURCES.md.
- **Building shapes.** Straight extrusions only. No roof shapes, no setbacks.
- **Interiors.** Ground floor only. One generated layout per building: a front room and, in 717 of 804 buildings, a back room behind one dividing wall. Ten furniture types. Not real floor plans. Garages are one level.
- **Reconnect to a running match with a session token.** Your seat is held for 45 seconds and the client rejoins on its own. At the audited commit this was broken: the rejoined player could not move. Commit `485495b` resets the server's input counter on rejoin. Tested by unit only (`server/test/reconnect.test.ts`: a client that restarts its input numbering, as a page reload does; `lobby.test.ts`: seat kept, wrong token refused). The browser check asserts only that the player shows as connected again, never that it can move. **Not re-verified in a browser by anyone.** The fix covers a page reload. A network drop with the page left open is still expected to freeze the player (known bugs).
- **Lag compensation.** When checking a bullet, the server rewinds players on foot by half the ping the client reports about itself, plus the interpolation delay, capped at 0.3 s. The server does not measure the ping. Taxis are not rewound. **No test asserts it.** `golden.test.ts` passes a random rewind with every shot but checks only a whole-match hash.
- **Balance.** The anti-snowball rules and the stomp are my additions (GAME_DESIGN.md explains them). Numbers are first guesses.
- **Cover.** Works in the unit test on a solid building. Snaps to building walls only, not to cars or furniture. The snap can carry you through a wall, and peeking fails for small players on enterable buildings (known bugs).
- **Grenade/rocket visuals, pickup models, kill effects.** Present and simple.
- **Deployment.** Dockerfile and fly.toml are written. The audit ran the Dockerfile's build steps outside Docker and started the built server with `NODE_ENV=production`. Not checked: the Docker build itself, the Alpine image, the final `npm install ws@8` step, the health check, running as user `node`. The image has never been built by anyone and nothing is deployed.

## Not implemented

- Hiding out-of-sight enemies from the network stream (a radar cheat is possible).
- Any anti-aimbot measures.
- Terrain elevation; the map is flat.
- Upper floors, stairs, roofs you can stand on. Giants and six-inch players all live on the ground plane, and there's no jumping.
- Multi-storey parking garages.
- Overture `building_part` detail (the data is fetched, then ignored).
- Traffic, pedestrians, weather.
- Voice chat (deliberately: the brief says no microphone audio).
- Accounts, matchmaking, persistence. Lobbies vanish when the server restarts.
- Running more than one server process.
- Spectating while dead beyond the respawn countdown.
- Gamepad support.
- Portrait orientation (the game shows a "turn your phone sideways" screen instead).

## Known bugs and rough edges

- Collision is 2.5D (flat shapes with a height). A 50 m player's body is still a circle on the ground, so a giant "fits" between two towers if its feet do.
- A giant can't shoot down at a tiny player reliably; the stomp exists to cover that, and it's a blunt instrument.
- Building collapse is instant on the server. Each client plays its own falling-slab and dust effect and leaves a flat rubble field. The rubble has no collision: you can stand inside it.
- Estimated-height buildings can look wrong next to real ones (a too-tall garage, a too-short hall).
- A few Overture footprints overlap each other; you can see flickering faces where they do.
- The client's JavaScript is one 775 KB file (220 KB compressed), measured at this commit. It's not split.
- Touch: the double-tap-for-cover gesture can fire accidentally when you tap quickly to look around.
- If the host leaves mid-match the match continues, but only the new host can restart it; that handoff is tested in the lobby, not mid-match. If the host leaves a lobby where only bots remain, nobody becomes host and the next person to join cannot start ([audit](audit/01-core.md)).

Found by the Phase 0 audit at `c257c7e`. The code behind each is unchanged at this commit unless the line says otherwise. One line each; the audit page has the evidence.

Server and network:

- One malformed web request (`GET //`, or `GET /%E0%A4%A` when the server also serves the client) crashes the server and ends every match. Nothing catches errors in the request or message handlers ([audit](audit/07-platform.md)). `GET //` was reproduced at this commit on 2026-12-06.
- Reconnect: the audited bug (a rejoined player cannot move, [audit](audit/07-platform.md)) has a fix and a unit test, with no browser re-check. The fix covers a page reload. Still open, found after the audit: after a network drop with the page left open, the client keeps its old input numbering until the server's `start` reply arrives. Any input sent in that gap makes the server ignore the player's inputs again until the new count passes the old one. By the code this is expected whenever that reply takes longer than one input step (33 ms). Shown on 2026-12-06 by calling the match code directly (`rejoined()`, one input numbered 331, then inputs 1 to 90: moved 0 m), not in a browser.
- Ghost seat: if the host returns everyone to the lobby while a dropped player's seat is being held, that seat never expires, blocks a place and is put into the next match ([audit](audit/01-core.md)).
- Reloading the page in the lobby loses your seat ("the lobby is gone") ([audit](audit/07-platform.md)).
- Reloading or reconnecting on the victory screen loses the screen and its buttons. If the host does it, nobody can restart. A failed rejoin leaves a dead game screen with no message ([audit](audit/01-core.md), [defects](audit/08-defects.md)).
- A dropped player stays in the match as a standing target for the 45 s grace and can be killed for growth ([audit](audit/01-core.md)).
- Below 10 frames a second the client sends fewer inputs, so your player and taxi move slower than real time (35% of normal speed at 3.9 fps) ([audit](audit/07-platform.md)).
- A connected client that stops sending inputs is not moved at all. Its taxi stops dead, keeps its stored speed and still kills on contact. No heartbeat detects a silent client ([audit](audit/07-platform.md)).
- `DEBUG_HOOKS` and `DEBUG_WIN_HEIGHT` are honoured in a production build if someone sets them ([audit](audit/01-core.md)).

Movement and collision:

- Giants with rampage off (the default) are thrown tens to hundreds of metres in one tick, or pinned, by building collision. Fine up to 19.5 m, degraded at 39 m, unusable from 78 m (9 kills) ([audit](audit/03-characters.md)).
- A kill that takes you past 2.3 m while you are indoors throws you out through a wall (up to 23 to 25 m in the audit's runs) and can leave you inside a solid building ([audit](audit/03-characters.md), [defects](audit/08-defects.md)).
- Taking cover moves you up to 1.6 body heights in one tick with no path check, so it can put you through a wall. Peeking fails at 0.30 m tall on enterable buildings, and at about a quarter of corners at six inches ([audit](audit/03-characters.md)).
- The camera ends up inside a solid building whenever a wall is close on your right ([defects](audit/08-defects.md)).
- Your own character, taxi and camera are not smoothed between 30 Hz steps, so they judder ([defects](audit/08-defects.md)).

Taxis:

- Taxis do not collide with each other or with players on foot; they pass through ([audit](audit/02-vehicles.md)).
- Getting in and out ignores walls: you can get in through a wall, and getting out can put you inside the building beside the taxi ([audit](audit/02-vehicles.md)).
- A ram kills a full-health six-inch player in one hit from about 37 mph, and a spawn-protected player can ram while still protected ([audit](audit/03-characters.md), [audit](audit/01-core.md)).
- `S` does not brake with the engine off; `Space` does ([audit](audit/02-vehicles.md)).
- `E` gets into a taxi in reach instead of picking up the weapon at your feet ([audit](audit/04-weapons.md)).
- Keys held when the host returns everyone to the lobby stay pressed: the next match can start with your taxi at full throttle ([defects](audit/08-defects.md)).

Weapons:

- Kill credit for grenades and rockets is wrong in three cases. Owner already dead: nobody gets the kill and the feed says the victim "eliminated themselves". Owner respawned: the new six-inch life gets the kill and the damage is multiplied. Two players killing each other with one grenade: credit depends on player id order. Rocket kills are also reported with the grenade's weapon code ([audit](audit/04-weapons.md)).
- A rocket that hits a wall, parked car or tree does no blast damage to a player standing in the open beside it in about half of impacts, and can hurt someone behind the wall instead ([audit](audit/04-weapons.md)).
- A rocket fired while you are touching a wall starts behind the wall face and flies through the whole building ([audit](audit/04-weapons.md)).
- The server's fire-rate check drops correctly timed shots from the normal client: roughly 20 to 50% of blade and pistol shots and up to 30% of SMG shots at 60 and 144 fps, none at 30 fps ([audit](audit/04-weapons.md)).
- The flashlight has no cooldown: switch it on for the shot and off again and you get double damage without the risk ([audit](audit/04-weapons.md)).
- Pickups can be taken through a wall: there is no line-of-sight check ([audit](audit/04-weapons.md)).

Client:

- The FPS readout cannot show less than 10. Every "10 fps" recorded from a machine without a graphics card was this floor; real rates there were 2 to 6. The p95 frame time shown next to it is real ([audit](audit/05-lighting.md)).
- Graphics memory grows on every rematch and is never freed while the page stays open. Each grenade and rocket also leaks a little ([audit](audit/05-lighting.md), [defects](audit/08-defects.md)).
- The mouse wheel acts once per wheel event, so a trackpad swipe skips several weapons or slams the throttle limit to one end ([audit](audit/07-platform.md)). It also switches weapons while the settings panel is open ([defects](audit/08-defects.md)).
- Changing graphics quality during a match applies only in part; anti-aliasing changes only after a page reload ([defects](audit/08-defects.md)).
- Touch: the exit-taxi (**USE**) and **LAMPS** buttons overlap ([defects](audit/08-defects.md)). There is no touch control for sneak or the scoreboard (by code, `client/src/game/Input.ts`).

## What I'd do next, in order

This list was written before the audit and does not take its findings into account. The broken rows are listed in [AUDIT.md](AUDIT.md#what-is-broken).

1. Get four real people on real phones for 20 minutes. Most of the unknowns above collapse after that.
2. Listen to the audio and fix whatever is ugly.
3. Only send each client the enemies it could plausibly see or hear.
4. Tune growth balance from real matches.
5. Use `building_part` data and a real height source (City of Boise or USGS LiDAR) to replace the estimated heights.
6. Deploy to one small server and test over mobile data.
