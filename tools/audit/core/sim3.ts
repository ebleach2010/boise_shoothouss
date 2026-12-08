import { readFileSync } from 'node:fs';
import { World, MapData, CONFIG, WEAPONS, heightForKills, maxHealthForKills, winHeight, killsToWin, LobbyPlayer } from '/home/user/boise_shoothouss/shared/src/index.ts';
import { Match } from '/home/user/boise_shoothouss/server/src/gameplay/match.ts';
const data = JSON.parse(readFileSync('/home/user/boise_shoothouss/assets/maps/boise.json', 'utf8')) as MapData;
const world = new World(data);
const roster = (n: number): LobbyPlayer[] => Array.from({ length: n }, (_, i) => ({ id: i, name: 'P' + i, color: i, ready: true, connected: true, bot: false }));
// 1. win height follows the map, not a constant
const d2 = JSON.parse(JSON.stringify(data)) as MapData; d2.meta.tallest = { i: 0, h: 50, n: 'Fake' };
const w2 = new World(d2); const m2 = new Match(w2, roster(2));
console.log('N1 map with tallest=50 -> winH, killsToWin:', m2.winH, killsToWin(w2.tallest), '| real map:', new Match(world, roster(2)).winH, killsToWin(world.tallest));
// World trusts meta.tallest; it does not recompute it from the building list
const d3 = JSON.parse(JSON.stringify(data)) as MapData; d3.meta.tallest = { i: 0, h: 10, n: 'Stale' };
console.log('N2 stale meta (10 m) while buildings go to 98 m -> winH:', new Match(new World(d3), roster(2)).winH, '(World does not cross-check meta against buildings)');
// 2. raw rules when both exponents are 0
const dmg = (ka: number, kb: number) => { const m = new Match(world, roster(2), { seed: 7 }); const [a, b] = [...m.players.values()]; m.action(0, 'exit'); m.action(1, 'exit'); a.x = -300; a.z = -223; b.x = -299; b.z = -223;
  a.kills = ka; a.h = heightForKills(ka); b.kills = kb; b.h = heightForKills(kb); b.maxHp = maxHealthForKills(kb); b.hp = b.maxHp; return +m.damage(b, a, WEAPONS.pistol.damage, 0, 1).toFixed(2); };
console.log('N3 shipped config: pistol dmg (atk kills, tgt kills) (0,0),(3,0),(0,3):', dmg(0, 0), dmg(3, 0), dmg(0, 3));
const g = CONFIG.growth as { attackerDamageExponent: number; underdogDamageExponent: number }; const sv = { ...g };
g.attackerDamageExponent = 0; g.underdogDamageExponent = 0;
console.log('N4 both exponents 0:   pistol dmg (0,0),(3,0),(0,3):', dmg(0, 0), dmg(3, 0), dmg(0, 3));
Object.assign(g, sv);
console.log('N5 winHeight(98):', winHeight(98));
