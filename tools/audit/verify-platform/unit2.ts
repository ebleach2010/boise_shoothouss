import { readFileSync } from 'node:fs';
import { World, MapData, LobbyPlayer, emptyInput, CONFIG } from '/home/user/boise_shoothouss/shared/src/index.ts';
import { Match } from '/home/user/boise_shoothouss/server/src/gameplay/match.ts';
const world = new World(JSON.parse(readFileSync('/home/user/boise_shoothouss/assets/maps/boise.json', 'utf8')) as MapData);
const roster = (n: number): LobbyPlayer[] => Array.from({ length: n }, (_, i) => ({ id: i, name: 'P' + i, color: i, ready: true, connected: true, bot: false }));
// 1. input starvation: a CONNECTED client that stops sending inputs
{
  const m = new Match(world, roster(2), { seed: 7 }); const evs: any[] = []; m.onEvent = (e) => evs.push(e);
  const [a, b] = [...m.players.values()]; const veh = m.vehicles[a.vehicle];
  for (const bl of world.buildings) m.destroyedSet.add(bl.id); // open ground so the taxi can get up to speed
  let seq = 1; for (let i = 0; i < 150; i++) { m.queueInput(a.id, { ...emptyInput(seq++), throttle: 1 }); m.tick(); }
  const v0 = { x: veh.x, z: veh.z, sp: veh.speed };
  for (let i = 0; i < 90; i++) m.tick(); // 3 s with the socket open and no inputs at all
  const v1 = { x: veh.x, z: veh.z, sp: veh.speed };
  m.action(b.id, 'exit'); b.protectedUntil = 0; b.x = veh.x + 0.3; b.z = veh.z; const hp0 = b.hp; evs.length = 0;
  m.tick();
  const dmg = evs.find((e) => e.k === 'dmg'); const kill = evs.find((e) => e.k === 'kill');
  console.log(`[starve] taxi at ${v0.sp.toFixed(1)} m/s; driver stays connected but sends nothing for 3 s: taxi moved ${Math.hypot(v1.x - v0.x, v1.z - v0.z).toFixed(3)} m, stored speed still ${v1.sp.toFixed(1)} m/s; a pedestrian who then touches the STATIONARY taxi: hp ${hp0} -> ${b.hp.toFixed(0)} dmg=${JSON.stringify(dmg)} kill=${JSON.stringify(kill)} attacker height now ${a.h}`);
}
// 2. same thing on foot: a connected-but-silent player is frozen, a disconnected one is stepped with empty inputs
{
  const m = new Match(world, roster(2), { seed: 7 }); const [a] = [...m.players.values()]; const veh = m.vehicles[a.vehicle];
  for (const bl of world.buildings) m.destroyedSet.add(bl.id);
  let seq = 1; for (let i = 0; i < 150; i++) { m.queueInput(a.id, { ...emptyInput(seq++), throttle: 1 }); m.tick(); }
  a.connected = false; const x0 = veh.x, z0 = veh.z; for (let i = 0; i < 90; i++) m.tick();
  console.log(`[starve] control: same taxi when the driver is flagged DISCONNECTED coasts ${Math.hypot(veh.x - x0, veh.z - z0).toFixed(1)} m in 3 s and slows to ${veh.speed.toFixed(1)} m/s`);
}
process.exit(0);
