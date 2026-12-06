// Skeptic checks that need no sockets. Run: cd /home/user/boise_shoothouss && npx tsx <this file> [section]
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { World, MapData, LobbyPlayer, emptyInput, CONFIG, DT, heightForKills, WEAPONS } from '/home/user/boise_shoothouss/shared/src/index.ts';
import { Match } from '/home/user/boise_shoothouss/server/src/gameplay/match.ts';
import { LobbyManager } from '/home/user/boise_shoothouss/server/src/rooms/room.ts';

const only = process.argv[2];
const sec = (n: string, f: () => void) => { if (!only || only === n) { try { f(); } catch (e) { console.log(`[${n}] THREW`, e); } } };
const world = new World(JSON.parse(readFileSync('/home/user/boise_shoothouss/assets/maps/boise.json', 'utf8')) as MapData);
const roster = (n: number, bots = false): LobbyPlayer[] => Array.from({ length: n }, (_, i) => ({ id: i, name: 'P' + i, color: i, ready: true, connected: true, bot: bots }));
const sock = () => { const out: any[] = []; return { ws: { readyState: 1, send: (s: string) => out.push(JSON.parse(s)), close() {} } as any, out }; };
const inMsg = (s: number, my = 1) => ({ t: 'in', s, mx: 0, my, yw: 0, pt: 0, b: 0, th: 0, st: 0 }) as any;

sec('reconnect', () => {
  const lm = new LobbyManager(world, false); const room = lm.create(); const a = sock(), b = sock();
  const host = room.add(a.ws, 'Host') as any; const guest = room.add(b.ws, 'Guest') as any;
  room.handle(host, { t: 'start' }); const m = room.match!; const p = m.players.get(guest.id)!;
  m.action(p.id, 'exit');
  for (let s = 1; s <= 300; s++) { room.handle(guest, inMsg(s, s < 30 ? 1 : 0)); m.tick(); }
  const lastSeqBefore = p.lastSeq; const x0 = p.x, z0 = p.z;
  room.disconnect(guest); for (let i = 0; i < 30; i++) m.tick();
  const again = sock(); const r = room.rejoin(again.ws, guest.token);
  // the real client restarts at seq 1 after every 'start' message (Game.ts:97 seq = 0, :277 ++seq)
  let x1 = p.x, z1 = p.z;
  for (let s = 1; s <= 200; s++) { room.handle(guest, inMsg(s, 1)); m.tick(); }
  const moved200 = Math.hypot(p.x - x1, p.z - z1);
  x1 = p.x; z1 = p.z;
  for (let s = 201; s <= 400; s++) { room.handle(guest, inMsg(s, 1)); m.tick(); }
  const moved400 = Math.hypot(p.x - x1, p.z - z1);
  console.log(`[reconnect] rejoin ok=${r === guest} gotStart=${again.out.some((q) => q.t === 'start')} lastSeq before drop=${lastSeqBefore}; after rejoin inputs seq 1..200 moved ${moved200.toFixed(3)} m, seq 201..400 moved ${moved400.toFixed(3)} m (lastSeq now ${p.lastSeq}) pos0=(${x0.toFixed(2)},${z0.toFixed(2)})`);
  room.stop();
});

sec('ghost', () => {
  const lm = new LobbyManager(world, false); const room = lm.create(); const a = sock(), b = sock();
  const host = room.add(a.ws, 'Host') as any; const guest = room.add(b.ws, 'Guest') as any;
  room.handle(host, { t: 'start' });
  room.disconnect(guest); // dropped mid-match, seat held for the grace period
  room.handle(host, { t: 'lobby' }); // host returns everybody to the lobby
  const timer = (room as any).timer;
  const st = room.state();
  // nothing can remove the ghost now: the only remover of timed-out members is Room.loop(), which stop() has just cancelled
  const late = sock(); const add3 = room.add(late.ws, 'C'); const add4 = room.add(sock().ws, 'D'); const add5 = room.add(sock().ws, 'E');
  room.handle(host, { t: 'start' });
  console.log(`[ghost] after host 'lobby': phase=${st.phase} members=${st.players.map((p) => `${p.name}:${p.connected ? 'on' : 'OFF'}`).join(',')} loopTimer=${timer} ; later joins: C=${typeof add3} D=${typeof add4} E=${add5} ; host start -> phase=${room.phase} roster=${room.match ? [...room.match.players.values()].map((p) => `${p.name}:${p.connected ? 'on' : 'OFF'}`).join(',') : '-'}`);
  room.stop();
});

sec('ready', () => {
  const lm = new LobbyManager(world, false); const room = lm.create();
  const host = room.add(sock().ws, 'Host') as any; room.add(sock().ws, 'Guest');
  room.handle(host, { t: 'start' });
  console.log(`[ready] nobody ready -> phase=${room.phase}`); room.stop();
});

sec('tick', () => {
  for (const k of [0, 4, 7, 9, 11]) {
    const m = new Match(world, roster(4), { seed: 7 }); let ev = 0; m.onEvent = () => { ev++; };
    for (const p of m.players.values()) { m.action(p.id, 'exit'); m.debug(p.id, 'grow', k, 0); }
    const ts: number[] = []; let seq = 1; let snapBytes = 0;
    for (let i = 0; i < 300; i++) {
      for (const p of m.players.values()) m.queueInput(p.id, { ...emptyInput(seq), my: 1, yaw: i * 0.01 + p.id, rampage: true });
      seq++;
      const t0 = performance.now(); m.tick(); ts.push(performance.now() - t0);
      if (i % 30 === 0) snapBytes = Math.max(snapBytes, JSON.stringify(m.snapshot()).length);
    }
    ts.sort((a, b) => a - b); const avg = ts.reduce((a, b) => a + b, 0) / ts.length;
    console.log(`[tick] 4 players at ${k} kills (h=${heightForKills(k).toFixed(2)} m) walking with rampage: tick avg ${avg.toFixed(3)} ms, p99 ${ts[Math.floor(ts.length * 0.99)].toFixed(3)} ms, max ${ts[ts.length - 1].toFixed(3)} ms (budget ${(DT * 1000).toFixed(1)} ms); events ${ev}; destroyed ${m.destroyed.size}; snapshot ${snapBytes} B`);
  }
  // bots
  const m = new Match(world, roster(4, true), { seed: 7 }); const ts: number[] = [];
  for (let i = 0; i < 1800; i++) { const t0 = performance.now(); m.tick(); ts.push(performance.now() - t0); }
  ts.sort((a, b) => a - b);
  console.log(`[tick] 4 bots 60 s: tick avg ${(ts.reduce((a, b) => a + b, 0) / ts.length).toFixed(3)} ms, max ${ts[ts.length - 1].toFixed(3)} ms`);
});

sec('determinism', () => {
  const runOnce = (seed: number) => {
    const m = new Match(world, roster(4, true), { seed, winHeight: 40 }); const h = createHash('sha256'); let evs = 0, kills = 0;
    m.onEvent = (e) => { h.update(JSON.stringify(e)); evs++; if (e.k === 'kill') kills++; };
    for (const p of m.players.values()) { m.action(p.id, 'exit'); p.x = -300 + p.id * 3; p.z = -223; }
    let i = 0; for (; i < 30 * 600 && !m.over; i++) { m.tick(); if (i % 30 === 0) h.update(JSON.stringify(m.snapshot())); }
    return { hash: h.digest('hex').slice(0, 16), ticks: i, evs, kills, over: m.over };
  };
  const a = runOnce(99), b = runOnce(99), c = runOnce(100);
  console.log(`[determinism] seed 99 run1 ${JSON.stringify(a)} run2 ${JSON.stringify(b)} identical=${a.hash === b.hash && a.ticks === b.ticks}; seed 100 ${JSON.stringify(c)} differs=${c.hash !== a.hash}`);
});

sec('firerate', () => {
  // A client that fires as fast as its own limiter allows (Game.ts:242 `now - lastFire < fireInterval*1000`), sampled per frame.
  for (const [wname, fps, jitterMs] of [['smg', 60, 0], ['smg', 144, 0], ['smg', 60, 8], ['rifle', 60, 0], ['rifle', 60, 8], ['pistol', 60, 0]] as [string, number, number][]) {
    const m = new Match(world, roster(2), { seed: 7 }); let shots = 0; m.onEvent = (e) => { if (e.k === 'shot') shots++; };
    const p = m.players.get(0)!; m.action(0, 'exit'); m.debug(0, 'give', 0, 0); p.weapon = wname as any; p.protectedUntil = 0;
    const def = WEAPONS[wname as 'smg'];
    let rngS = 12345; const rnd = () => { rngS = (rngS * 1103515245 + 12345) & 0x7fffffff; return rngS / 0x7fffffff; };
    // event queue in wall-clock ms: server ticks every DT; client frames every 1000/fps; fire messages arrive after jitter
    const dur = 6000; let sent = 0; let lastFire = -1e9; const arrivals: number[] = [];
    for (let t = 0; t < dur; t += 1000 / fps) { if (t - lastFire >= def.fireInterval * 1000) { lastFire = t; sent++; arrivals.push(t + 20 + rnd() * jitterMs); } }
    arrivals.sort((a, b) => a - b); let ai = 0; let accepted = 0;
    for (let tick = 0; tick * DT * 1000 < dur + 100; tick++) {
      const wall = tick * DT * 1000;
      while (ai < arrivals.length && arrivals[ai] <= wall) { // message handlers run between ticks; match.time is the last tick's time
        const am = p.ammo[wname]; am.mag = def.magazine; p.reloadUntil = 0; const before = shots; m.fire(0, [0, 0, -1]); if (shots > before) accepted++; ai++;
      }
      m.tick();
    }
    console.log(`[firerate] ${wname} fireInterval ${def.fireInterval}s (config rate ${(1 / def.fireInterval).toFixed(2)}/s), client ${fps} fps, arrival jitter 0-${jitterMs} ms over ${dur / 1000}s: client sent ${sent} (${(sent / dur * 1000).toFixed(2)}/s), server accepted ${accepted} (${(accepted / dur * 1000).toFixed(2)}/s), silently dropped ${sent - accepted}`);
  }
});

sec('rewind', () => {
  const m = new Match(world, roster(2), { seed: 7 }); const [a, b] = [...m.players.values()];
  for (const p of [a, b]) { m.action(p.id, 'exit'); p.protectedUntil = 0; }
  // open spot from the stock helper's logic is not exported; use the same coordinates the bot test uses
  a.x = -300; a.z = -223; b.x = -300; b.z = -233; // b is 10 m "north" (-z) of a
  for (let i = 0; i < 20; i++) m.tick();
  const hp0 = b.hp; b.x += 3; for (let i = 0; i < 6; i++) m.tick(); // b side-stepped 3 m, 0.2 s ago
  const aimOld = [0, (b.h * 0.5 - a.h * 0.62) / 10, -1];
  m.fire(a.id, aimOld, 0); const hpNoRewind = b.hp;
  a.nextFireAt = 0; m.fire(a.id, aimOld, (1000 / 2 + 110) / 1000); const hpRewind = b.hp;
  console.log(`[rewind] target moved 3 m 0.2 s ago; shot at the OLD position: rewind 0 -> hp ${hp0}->${hpNoRewind}; rewind as if client reported r=1000 ms -> hp ${hpNoRewind}->${hpRewind}`);
});
process.exit(0);
