import { readFileSync } from 'node:fs';
import { World, MapData, LobbyPlayer, emptyInput } from '/home/user/boise_shoothouss/shared/src/index.ts';
import { Match } from '/home/user/boise_shoothouss/server/src/gameplay/match.ts';
const w = new World(JSON.parse(readFileSync('/home/user/boise_shoothouss/assets/maps/boise.json', 'utf8')) as MapData);
const roster: LobbyPlayer[] = [0, 1].map((i) => ({ id: i, name: 'P' + i, color: i, ready: true, connected: true, bot: false }));
const m = new Match(w, roster, { seed: 7 }); const which = process.argv[2];
const t0 = performance.now();
if (which === 'tp') { console.log('dbg tp a=1e308 ...'); m.debug(0, 'tp', 1e308, 0); }
if (which === 'tp12') { console.log('dbg tp a=999999999999 ...'); m.debug(0, 'tp', 999999999999, 0); }
if (which === 'grow') { console.log('dbg grow 20 then one walk tick ...'); m.debug(0, 'grow', 20, 0); m.queueInput(0, { ...emptyInput(1), my: 1 }); m.tick(); }
console.log(which, 'returned after', (performance.now() - t0).toFixed(0), 'ms; pos', m.players.get(0)!.x, m.players.get(0)!.z, 'h', m.players.get(0)!.h);
