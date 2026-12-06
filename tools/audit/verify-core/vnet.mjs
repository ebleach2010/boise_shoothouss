// Skeptic wire-level checks against a running server (default ws://localhost:2621/ws, DEBUG_HOOKS=1).
import { createRequire } from 'node:module';
const WebSocket = createRequire('/home/user/boise_shoothouss/server/package.json')('ws');
const URL_ = process.env.SERVER_URL ?? 'ws://localhost:2621/ws';
const ONLY = (process.env.ONLY ?? '').split(',').filter(Boolean);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (n, v) => console.log(`${n}: ${typeof v === 'string' ? v : JSON.stringify(v)}`);
const client = () => new Promise((res, rej) => {
  const ws = new WebSocket(URL_); const c = { ws, msgs: [], closed: null, n: 0,
    send: (m) => ws.readyState === 1 && ws.send(JSON.stringify(m)), last: (t) => { for (let i = c.msgs.length - 1; i >= 0; i--) if (c.msgs[i].t === t) return c.msgs[i]; return null; },
    evs: (k) => c.msgs.filter((m) => m.t === 'ev' && m.e.k === k).map((m) => m.e) };
  ws.on('message', (d) => { const m = JSON.parse(d.toString()); if (m.t === 'snap') { c.snap = m; c.n++; return; } c.msgs.push(m); });
  ws.on('close', (code) => { c.closed = code; }); ws.on('open', () => res(c)); ws.on('error', rej);
});
const until = async (f, ms = 4000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = f(); if (v) return v; await sleep(20); } return null; };
async function lobby(n, names = ['A', 'B', 'C', 'D']) {
  const host = await client(); host.send({ t: 'create', name: names[0] }); const j = await until(() => host.last('joined')); host.me = j.you; host.token = j.token;
  const cs = [host];
  for (let i = 1; i < n; i++) { const c = await client(); c.send({ t: 'join', code: j.code, name: names[i] }); const jj = await until(() => c.last('joined')); c.me = jj.you; c.token = jj.token; cs.push(c); }
  return { code: j.code, cs };
}
async function started(n) { const L = await lobby(n); L.cs[0].send({ t: 'start' }); await until(() => L.cs.every((c) => c.last('start')), 8000); await until(() => L.cs.every((c) => c.snap)); return L; }
const me = (c) => c.snap.p.find((p) => p.i === c.me);
const pOf = (c, id) => c.snap.p.find((p) => p.i === id);
const idle = (c, s) => c.send({ t: 'in', s, mx: 0, my: 0, yw: 0, pt: 0, b: 0, th: 0, st: 0 });
const want = (k) => !ONLY.length || ONLY.includes(k);
async function killWith(a, b) { // a shoots b until dead (both on foot, b teleported next to a)
  const pa = me(a); b.send({ t: 'dbg', c: 'tp', a: pa.x + 1.0, b: pa.z }); await sleep(250);
  const d0 = pOf(a, b.me).d;
  for (let i = 0; i < 60 && pOf(a, b.me).d === d0; i++) {
    const A = me(a), B = pOf(a, b.me); const dx = B.x - A.x, dy = B.h * 0.5 - A.h * 0.62, dz = B.z - A.z; const l = Math.hypot(dx, dy, dz);
    a.send({ t: 'act', a: 'reload' }); a.send({ t: 'fire', d: [dx / l, dy / l, dz / l] }); await sleep(300);
    if (me(a).mg === 0) await sleep(1300);
  }
  return pOf(a, b.me).d > d0;
}

// ---------------------------------------------------------------- N1 host leaves a lobby that still holds a bot
if (want('N1')) {
  const { code, cs: [host] } = await lobby(1);
  host.send({ t: 'bot', add: true }); await until(() => host.last('lobby')?.state.players.length === 2);
  host.send({ t: 'leave' }); await sleep(300);
  const g = await client(); g.send({ t: 'join', code, name: 'Guest' }); const j = await until(() => g.last('joined')); await sleep(200);
  const st = g.last('lobby')?.state;
  say('N1 guest joined a lobby whose host left (bot still seated): my id, lobby.host, players', [j?.you, st?.host, st?.players.map((p) => [p.id, p.name, p.bot])]);
  g.send({ t: 'start' }); await sleep(500); g.send({ t: 'bot', add: false }); await sleep(300);
  say('N1 guest pressed start + remove bot: got start?, got err?, players now', [!!g.last('start'), g.last('err'), g.last('lobby')?.state.players.length, 'phase=' + g.last('lobby')?.state.phase]);
  g.ws.close();
}

// ---------------------------------------------------------------- N2 ghost seat after "return to lobby" while a player is in the reconnect grace
if (want('N2')) {
  const { code, cs: [a, b, c] } = await started(3);
  b.ws.close(); await sleep(400);
  a.send({ t: 'lobby' }); await until(() => a.last('lobby')?.state.phase === 'lobby'); await sleep(300);
  say('N2 after return-to-lobby with B dropped: players [id,name,connected]', a.last('lobby').state.players.map((p) => [p.id, p.name, p.connected]));
  const x = await client(); x.send({ t: 'join', code, name: 'X' }); await until(() => x.last('joined') || x.last('err'));
  const y = await client(); y.send({ t: 'join', code, name: 'Y' }); await until(() => y.last('joined') || y.last('err'));
  say('N2 two new players try to join the 3-seat lobby (one seat is a ghost): X, Y', [x.last('joined') ? 'joined' : x.last('err')?.code, y.last('joined') ? 'joined' : y.last('err')?.code]);
  console.log('N2 waiting 50 s (longer than the 45 s grace) in the lobby ...'); await sleep(50_000);
  say('N2 lobby after 50 s idle: players [id,name,connected]', a.last('lobby').state.players.map((p) => [p.id, p.name, p.connected]));
  a.send({ t: 'start' }); await until(() => a.last('start') && a.snap && a.snap.p.length >= 3, 6000); await sleep(300);
  say('N2 next match started: snapshot players [id, connected flag, alive]', a.snap.p.map((p) => [p.i, !!(p.f & 32), !!(p.f & 1)]));
  for (const q of [a, c, x, y]) q.ws.close();
}

// ---------------------------------------------------------------- N3 rejoin after the match has ended
if (want('N3')) {
  const { code, cs: [a, b] } = await started(2);
  a.send({ t: 'act', a: 'exit' }); b.send({ t: 'act', a: 'exit' }); await sleep(200);
  a.send({ t: 'dbg', c: 'grow', a: 11 }); await sleep(200);
  for (let i = 0; i < 30 && !a.evs('win').length; i++) { const A = me(a); b.send({ t: 'dbg', c: 'tp', a: A.x + 30, b: A.z }); await sleep(150); a.send({ t: 'in', s: 100 + i, mx: 0, my: 1, yw: -Math.PI / 2, pt: 0, b: 4, th: 0, st: 0 }); await sleep(100); }
  say('N3 win event seen by A, B', [a.evs('win')[0] ?? null, !!b.evs('win').length]);
  b.ws.close(); await sleep(300);
  const b2 = await client(); b2.send({ t: 'rejoin', code, token: b.token }); await sleep(1200);
  say('N3 B rejoins after the win: message types received (non-snap), lobby phase, win event resent?', [b2.msgs.map((m) => m.t === 'ev' ? 'ev:' + m.e.k : m.t), b2.last('lobby')?.state.phase, b2.evs('win').length > 0]);
  say('N3 does the start/lobby payload name the winner?', [Object.keys(b2.last('start') ?? {}), Object.keys(b2.last('lobby')?.state ?? {})]);
  a.ws.close(); b2.ws.close();
}

// ---------------------------------------------------------------- N4 a silent (frozen / half-open) client is never timed out
if (want('N4')) {
  const { cs: [a, b] } = await started(2);
  let s = 1; const t = setInterval(() => { idle(a, s++); a.send({ t: 'ping', c: 1, r: 20 }); }, 33);
  // B keeps its socket open but sends nothing at all from now on (no inputs, no pings)
  console.log('N4 B goes silent with the socket open; waiting 60 s ...'); await sleep(60_000);
  const pb = pOf(a, b.me);
  say('N4 after 60 s of silence from B: still in snapshot, connected flag, lobby connected, alive', [!!pb, pb ? !!(pb.f & 32) : null, a.last('lobby').state.players.find((p) => p.id === b.me)?.connected, pb ? !!(pb.f & 1) : null]);
  clearInterval(t); a.ws.close(); b.ws.close();
}

// ---------------------------------------------------------------- N5 input flooding (speed hack)
if (want('N5')) {
  const { cs: [a, b] } = await started(2);
  a.send({ t: 'act', a: 'exit' }); b.send({ t: 'act', a: 'exit' }); await sleep(300);
  for (const c of [a, b]) c.send({ t: 'dbg', c: 'tp', a: -300 + (c === a ? 0 : 4), b: -223 }); await sleep(300);
  const a0 = { ...me(a) }, b0 = { ...me(b) }; let sa = 1, sb = 1; const T = 3000; const t0 = Date.now();
  while (Date.now() - t0 < T) { for (let k = 0; k < 6; k++) a.send({ t: 'in', s: sa++, mx: 0, my: 1, yw: 0, pt: 0, b: 0, th: 0, st: 0 }); b.send({ t: 'in', s: sb++, mx: 0, my: 1, yw: 0, pt: 0, b: 0, th: 0, st: 0 }); await sleep(33); }
  await sleep(300);
  say('N5 3 s of walking: honest client (30 inputs/s) moved m, flooding client (180 inputs/s) moved m, flooder still connected', [+Math.hypot(me(b).x - b0.x, me(b).z - b0.z).toFixed(2), +Math.hypot(me(a).x - a0.x, me(a).z - a0.z).toFixed(2), a.closed === null]);
  a.ws.close(); b.ws.close();
}

// ---------------------------------------------------------------- N6 privileged commands from a guest; full vs in_progress
if (want('N6')) {
  const { code, cs } = await lobby(4); const [a, b] = cs;
  b.send({ t: 'bot', add: true }); b.send({ t: 'start' }); await sleep(400);
  say('N6 guest start/bot in lobby: start received by anyone', cs.some((c) => c.last('start')));
  a.send({ t: 'start' }); await until(() => cs.every((c) => c.last('start')), 8000);
  b.send({ t: 'lobby' }); b.send({ t: 'again' }); await sleep(400);
  say('N6 guest "lobby"/"again" during match: phase', a.last('lobby').state.phase);
  const late = await client(); late.send({ t: 'join', code, name: 'Late' }); await until(() => late.last('err'));
  say('N6 5th player joins a RUNNING 4-player match: error', late.last('err'));
  for (const c of [...cs, late]) c.ws.close();
}

// ---------------------------------------------------------------- N7 leave at low health denies the kill, over the wire
if (want('N7')) {
  const { cs: [a, b, c] } = await started(3);
  for (const q of [a, b, c]) q.send({ t: 'act', a: 'exit' }); await sleep(300);
  let s = 1; const t = setInterval(() => { for (const q of [a, b, c]) if (q.closed === null) idle(q, s); s++; }, 33);
  const pa = me(a); b.send({ t: 'dbg', c: 'tp', a: pa.x + 1.0, b: pa.z }); await sleep(300);
  for (let i = 0; i < 4; i++) { const A = me(a), B = pOf(a, b.me); const dx = B.x - A.x, dy = B.h * 0.5 - A.h * 0.62, dz = B.z - A.z; const l = Math.hypot(dx, dy, dz); a.send({ t: 'fire', d: [dx / l, dy / l, dz / l] }); await sleep(320); }
  const hp = pOf(a, b.me)?.hp; b.send({ t: 'leave' }); await sleep(500);
  say('N7 B at hp', hp); say('N7 B sent leave: B in snapshot, A kills, kill events seen by A', [!!pOf(a, b.me), me(a).k, a.evs('kill')]);
  clearInterval(t); for (const q of [a, b, c]) q.ws.close();
}

// ---------------------------------------------------------------- N8 no cap on lobbies
if (want('N8')) {
  const before = await fetch(URL_.replace('ws', 'http').replace('/ws', '/health')).then((r) => r.json());
  const cs = []; for (let i = 0; i < 300; i++) { const c = await client(); c.send({ t: 'create', name: 'x' + i }); cs.push(c); }
  await sleep(500); const after = await fetch(URL_.replace('ws', 'http').replace('/ws', '/health')).then((r) => r.json());
  say('N8 lobbies before / after 300 creates from one host', [before.lobbies, after.lobbies]);
  for (const c of cs) c.ws.close();
}
console.log('done'); process.exit(0);
