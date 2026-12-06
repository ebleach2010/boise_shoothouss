import { readFileSync } from 'node:fs';
import { World, MapData, CONFIG, LobbyPlayer, emptyInput, playerSpeed, DT, ServerMsg } from '/home/user/boise_shoothouss/shared/src/index.ts';
import { Match } from '/home/user/boise_shoothouss/server/src/gameplay/match.ts';
import { LobbyManager } from '/home/user/boise_shoothouss/server/src/rooms/room.ts';
const data = JSON.parse(readFileSync('/home/user/boise_shoothouss/assets/maps/boise.json', 'utf8')) as MapData;
const w = new World(data);
const roster = (n: number): LobbyPlayer[] => Array.from({ length: n }, (_, i) => ({ id: i, name: 'P' + i, color: i, ready: true, connected: true, bot: false }));
function openSpot() { for (let x = -300; x < 300; x += 7) for (let z = -300; z < 300; z += 7) { let ok = true; for (let a = 0; a < 8 && ok; a++) for (const d of [0, 3, 6, 9, 12]) { const p = { x: x + Math.cos(a * 0.785) * d, z: z + Math.sin(a * 0.785) * d }; const q = { ...p }; if (w.collideCircle(q, 0.5, 1.2) || w.buildingAt(p.x, p.z)) { ok = false; break; } } if (ok) return { x, z }; } throw new Error('no spot'); }
const spot = openSpot();
function arena(n = 2) { const m = new Match(w, roster(n), { seed: 7 }); const ps = [...m.players.values()]; ps.forEach((p, i) => { m.action(p.id, 'exit'); p.x = spot.x + i * 0.5; p.z = spot.z; p.protectedUntil = 0; }); return { m, ps }; }

// 1. AIM TRUST: attacker's last input says he looks the opposite way (yaw away from target, pitch 0); fire direction points at target anyway.
{ const { m, ps: [a, b] } = arena();
  const yawAway = Math.atan2(-(a.x - b.x), -(a.z - b.z)); // facing directly away from b
  m.queueInput(a.id, { ...emptyInput(1), yaw: yawAway, pitch: 0 }); m.tick();
  const dx = b.x - a.x, dy = b.h * 0.5 - a.h * 0.62, dz = b.z - a.z, d = Math.hypot(dx, dy, dz);
  m.fire(a.id, [dx / d, dy / d, dz / d]);
  console.log(`[aim trust] attacker server yaw=${a.yaw.toFixed(2)} (facing away from target), fired at target anyway -> target hp ${b.hp} (100 = rejected, 80 = accepted)`); }

// 2. LAG-COMP REWIND IS CLIENT-CLAIMED: client self-reports rtt via ping 'r'; rewind = min(rtt/2+110ms, 300ms)
{ const lm = new LobbyManager(w, false); const room = lm.create(); const mk = () => { const out: ServerMsg[] = []; return { ws: { readyState: 1, send: (s: string) => out.push(JSON.parse(s)), close() {} } as any, out }; };
  const A = mk(), B = mk(); const a = room.add(A.ws, 'A') as any, b = room.add(B.ws, 'B') as any; room.handle(a, { t: 'start' });
  const m = room.match!; const pa = m.players.get(a.id)!, pb = m.players.get(b.id)!; for (const p of [pa, pb]) { m.action(p.id, 'exit'); p.protectedUntil = 0; }
  pa.x = spot.x; pa.z = spot.z; pb.x = spot.x + 3; pb.z = spot.z; for (let i = 0; i < 12; i++) m.tick(); // history: b stood at +3,0 for 0.4 s
  pb.x = spot.x + 3; pb.z = spot.z + 2; m.tick(); // b jumps 2 m sideways "now" (one tick ago)
  const aimOld = [1, (pb.h * 0.5 - pa.h * 0.62) / 3, 0]; // aim at where b USED to be
  room.handle(a, { t: 'ping', c: 1, r: 0 } as any); room.handle(a, { t: 'fire', d: aimOld });
  const hp1 = pb.hp;
  for (let i = 0; i < 12; i++) m.tick(); pb.x = spot.x + 3; pb.z = spot.z; for (let i = 0; i < 12; i++) m.tick(); pb.z = spot.z + 2; for (let i = 0; i < 6; i++) m.tick(); // b has now been 2 m away for 0.2 s
  room.handle(a, { t: 'ping', c: 1, r: 0 } as any); pa.nextFireAt = 0; room.handle(a, { t: 'fire', d: aimOld }); const hp2 = pb.hp;
  room.handle(a, { t: 'ping', c: 1, r: 1000 } as any); pa.nextFireAt = 0; room.handle(a, { t: 'fire', d: aimOld }); const hp3 = pb.hp;
  console.log(`[rewind] target moved 1 tick ago, honest rtt=0 (rewind 110ms): hp ${hp1}; target moved 0.2 s ago: rtt=0 -> hp ${hp2}; same shot after client CLAIMS rtt=1000ms -> hp ${hp3} (member.rtt=${a.rtt})`);
  room.stop(); }

// 3. INPUT FLOOD: 10 inputs per tick for 3 s vs honest 1 per tick
{ const dist = (perTick: number) => { const { m, ps: [a] } = arena(); a.h = 1.7; const x0 = a.x, z0 = a.z; let seq = 1; for (const bl of w.buildings) m.destroyedSet.add(bl.id);
    for (let t = 0; t < 90; t++) { for (let k = 0; k < perTick; k++) m.queueInput(a.id, { ...emptyInput(seq++), my: 1, yaw: 0 }); m.tick(); } return Math.hypot(a.x - x0, a.z - z0); };
  const honest = dist(1), flood = dist(10); console.log(`[input flood] 3 s walking: honest ${honest.toFixed(2)} m, 10x flood ${flood.toFixed(2)} m (expected max ${ (playerSpeed(1.7) * 3).toFixed(2)} m + burst)`);
  // burst: hold inputs 0.2 s then send 6 at once
  const { m, ps: [a] } = arena(); a.h = 1.7; for (const bl of w.buildings) m.destroyedSet.add(bl.id); for (let t = 0; t < 30; t++) m.tick(); const x0 = a.x, z0 = a.z; for (let k = 0; k < 10; k++) m.queueInput(a.id, { ...emptyInput(k + 1), my: 1, yaw: 0 }); m.tick();
  console.log(`[input burst] after idling, 10 inputs in one tick moved ${Math.hypot(a.x - x0, a.z - z0).toFixed(3)} m in one 33 ms tick (one honest step = ${(playerSpeed(1.7) * DT).toFixed(3)} m)`); }

// 4. RECONNECT + INPUT SEQUENCE: client restarts seq at 1 after rejoin (Game.start sets seq=0)
{ const lm = new LobbyManager(w, false); const room = lm.create(); const mk = () => { const out: ServerMsg[] = []; return { ws: { readyState: 1, send: (s: string) => out.push(JSON.parse(s)), close() {} } as any, out }; };
  const A = mk(), B = mk(); const a = room.add(A.ws, 'A') as any, b = room.add(B.ws, 'B') as any; room.handle(a, { t: 'start' });
  const m = room.match!; const pb = m.players.get(b.id)!;
  const drive = (from: number, n: number) => { for (let i = 0; i < n; i++) { room.handle(b, { t: 'in', s: from + i, mx: 0, my: 0, yw: 0, pt: 0, b: 0, th: 0.3, st: 0 }); m.tick(); } };
  let x0 = pb.x, z0 = pb.z; drive(1, 300); const before = Math.hypot(pb.x - x0, pb.z - z0);
  room.disconnect(b); for (let i = 0; i < 60; i++) m.tick(); const B2 = mk(); const r = room.rejoin(B2.ws, b.token); m.vehicles[pb.vehicle].speed = 0;
  x0 = pb.x; z0 = pb.z; drive(1, 200); const after = Math.hypot(pb.x - x0, pb.z - z0);
  console.log(`[reconnect] rejoin ok=${!!r}; lastSeq on server=${pb.lastSeq}; moved ${before.toFixed(1)} m in 10 s before drop; after rejoin, 200 fresh inputs (seq 1..200, 6.7 s of throttle) moved ${after.toFixed(2)} m`);
  x0 = pb.x; z0 = pb.z; drive(201, 200); console.log(`[reconnect] inputs seq 201..400 (still <= old lastSeq 300 until 301): moved ${Math.hypot(pb.x - x0, pb.z - z0).toFixed(2)} m`);
  room.stop(); }

// 5. START IGNORES READY FLAGS + action spam emits broadcast events with no cooldown
{ const lm = new LobbyManager(w, false); const room = lm.create(); const mk = () => { const out: ServerMsg[] = []; return { ws: { readyState: 1, send: (s: string) => out.push(JSON.parse(s)), close() {} } as any, out }; };
  const A = mk(), B = mk(); const a = room.add(A.ws, 'A') as any; const b = room.add(B.ws, 'B') as any;
  room.handle(a, { t: 'start' }); console.log(`[ready] guest ready=${b.ready}, host ready=${a.ready}, host sent start -> phase=${room.phase}`);
  const n0 = B.out.length; for (let i = 0; i < 200; i++) room.handle(a, { t: 'act', a: i % 2 ? 'enter' : 'exit' }); const ev = B.out.slice(n0).filter((m) => m.t === 'ev').length;
  console.log(`[action spam] 200 enter/exit toggles from one client in one tick -> ${ev} 'ev' messages pushed to the OTHER client (no cooldown)`);
  room.stop(); }
// 6. after victory the room timer keeps broadcasting snapshots
{ const lm = new LobbyManager(w, false, { winHeight: 0.2 }); const room = lm.create(); const mk = () => { const out: ServerMsg[] = []; return { ws: { readyState: 1, send: (s: string) => out.push(JSON.parse(s)), close() {} } as any, out }; };
  const A = mk(), B = mk(); const a = room.add(A.ws, 'A') as any; const b = room.add(B.ws, 'B') as any; room.handle(a, { t: 'start' }); const m = room.match!;
  const pa = m.players.get(a.id)!, pb = m.players.get(b.id)!; for (const p of [pa, pb]) { m.action(p.id, 'exit'); p.protectedUntil = 0; } pb.x = pa.x + 0.3; pb.z = pa.z; m.damage(pb, pa, 999, 0, 1);
  console.log(`[post-win] over=${m.over} phase=${room.phase}`);
  setTimeout(() => { const n = A.out.filter((x) => x.t === 'snap').length; setTimeout(() => { const n2 = A.out.filter((x) => x.t === 'snap').length; console.log(`[post-win] snapshots still broadcast after victory: +${n2 - n} in 1 s`); room.stop(); process.exit(0); }, 1000); }, 300); }
