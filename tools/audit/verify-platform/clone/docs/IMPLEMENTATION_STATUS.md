# What works, what half-works, what doesn't exist

Written at the end of the first build. "Tested" below means one of three things, and I say which:

- **unit**: `npm test`, 35 automated tests that run the real server simulation without a browser.
- **browser**: `npm run test:e2e`, two separate headless Chromium windows (one desktop-sized, one emulating an iPhone 13 held sideways) connected to a real server, playing a whole match. 29 checks.
- **socket**: `npm run test:protocol`, four raw WebSocket clients plus hostile ones. 12 checks.

All three pass, against both the dev setup and the production build.

**What has not happened: no human has played this.** Not on a real phone, not on a real graphics card, not four people at once, not over the internet. Everything below should be read with that in mind.

## Fully implemented

| Feature | Tested how |
| --- | --- |
| Real-data Boise map, 1-mile radius, 4,723 buildings, streets, parks, river | unit (loads, tallest building, collision) |
| Lobby: server-made 6-character codes, join by code, wrong code rejected, 4 max, 5th rejected, colours, ready, host-only start, return to lobby, play again | unit, browser, socket |
| Server-authoritative simulation; forged position/kill/win messages ignored | unit, browser, socket |
| Start at six inches in a taxi with pistol + blade | unit, browser |
| Height and max health double per kill, health % kept | unit, browser (seen on both screens) |
| Death resets to six inches; lifetime kills kept; respawn delay and spawn protection | unit, browser |
| Win at 4× the tallest building (392 m, 12 straight kills), computed from the map | unit (a real 12-kill run), browser (victory screen) |
| Taxis: analog throttle, 120 mph cap, steering, brake, reverse, enter/exit, giants don't fit | unit, browser |
| Engine and headlights as separate switches, synced to other players | unit, browser |
| Speed-to-loudness curve for taxis | unit (the curve), not judged by ear |
| Seven weapons, magazines, reloads, reserve ammo, central balance file | unit |
| Weapon flashlight: 2× dealt, 2× taken, visible beam, synced | unit, browser |
| Grenades and rockets: blast damage with falloff, walls block blast, self-damage | unit |
| Pickups: seeded placement, server-decided, respawn, health packs heal 30% | unit, browser (ammo count) |
| Cover with real wall protection; peek | unit; **camera feel not judged by a person** |
| Rampage: off = solid, on = destroys only shorter buildings, taller ones block, synced by id + seed, rubble built on each client | unit, browser (both screens) |
| Enterable buildings with seeded interiors that collide the same on server and client | unit (collision), browser (walked a player into a restaurant) |
| Reconnect to a running match with a session token | unit, browser (connection killed and restored) |
| Client prediction, reconciliation, interpolation | browser |
| Mobile touch controls, desktop keyboard/mouse | browser (touch layout renders and drives the game in phone emulation) |
| HUD: health, weapon, ammo, height, growth multiplier, kills, kills still needed, height ladder, minimap, context prompts, vehicle status, kill feed, scoreboard | browser (rendered; I looked at screenshots) |
| Victory screen: winner, final height, multiplier, kills, match length, slow orbit camera around the winner, Return to Lobby, Play Again | browser |
| Night scene: moon, stars, fog, lit windows, street lights | screenshots |
| Chunk streaming, three quality presets, performance readout | browser (counters read) |
| Test bots, labelled `[BOT]`, off in production | unit (four bots play a match to a kill) |
| Rate limits, size limits, origin check, input validation | socket |
| Health endpoint, production build, single-service serving | run locally |

## Partially implemented

- **Sound.** Everything is synthesized and positioned in 3D, with muffling behind buildings. It runs without errors, but headless browsers have no speakers: **nobody has listened to it.** It may sound bad. Distances are enforced by the mixer, not verified by ear.
- **Performance on phones.** The streaming, pooling and quality settings exist. Real-device frame rates are unknown.
- **Building heights.** 1,379 of 4,723 are estimates (flagged in the data). See ASSET_SOURCES.md.
- **Building shapes.** Straight extrusions only. No roof shapes, no setbacks.
- **Interiors.** Ground floor only, one generated room per building, a handful of furniture types. Not real floor plans. Garages are one level.
- **Lag compensation.** The server rewinds player positions by half your ping plus the interpolation delay when checking a shot. Only tested with near-zero ping on one machine.
- **Balance.** The anti-snowball rules and the stomp are my additions (GAME_DESIGN.md explains them). Numbers are first guesses.
- **Cover.** Works mechanically. Snaps to building walls only, not to cars or furniture.
- **Grenade/rocket visuals, pickup models, kill effects.** Present and simple.
- **Deployment.** Dockerfile and fly.toml are written. The image's file layout was simulated and run; the image itself was not built and nothing is deployed.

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
- Building collapse is instant: rubble appears, there's no falling animation.
- Estimated-height buildings can look wrong next to real ones (a too-tall garage, a too-short hall).
- A few Overture footprints overlap each other; you can see flickering faces where they do.
- The client's JavaScript is one 768 KB file (217 KB compressed). It's not split.
- Touch: the double-tap-for-cover gesture can fire accidentally when you tap quickly to look around.
- If the host leaves mid-match the match continues, but only the new host can restart it; that handoff is tested in the lobby, not mid-match.

## What I'd do next, in order

1. Get four real people on real phones for 20 minutes. Most of the unknowns above collapse after that.
2. Listen to the audio and fix whatever is ugly.
3. Only send each client the enemies it could plausibly see or hear.
4. Tune growth balance from real matches.
5. Use `building_part` data and a real height source (City of Boise or USGS LiDAR) to replace the estimated heights.
6. Deploy to one small server and test over mobile data.
