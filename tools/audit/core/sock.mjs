// Socket-level audit of lobby / shared match / growth / respawn / reconnect / win against a RUNNING server.
// Usage: SERVER_URL=ws://localhost:2601/ws node sock.mjs   (server needs DEBUG_HOOKS=1)
import { createRequire } from 'node:module';
const WebSocket = createRequire('/home/user/boise_shoothouss/server/package.json')('ws');
const URL_ = process.env.SERVER_URL ?? 'ws://localhost:2601/ws';
const SKIP_GRACE = process.env.SKIP_GRACE === '1';
let pass = 0, fail = 0; const check = (n, ok, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${extra !== '' ? '  ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)) : ''}`); };
const info = (n, v) => console.log(`INFO  ${n}  ${typeof v === 'string' ? v : JSON.stringify(v)}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const client = () => new Promise((res, rej) => { const ws = new WebSocket(URL_); const c = { ws, msgs: [], evs: [], closed: null, send: (m) => ws.send(typeof m === 'string' ? m : JSON.stringify(m)), last: (t) => { for (let i = c.msgs.length - 1; i >= 0; i--) if (c.msgs[i].t === t) return c.msgs[i]; return undefined; }, snapN: 0 };
  ws.on('message', (d) => { const m = JSON.parse(d.toString()); if (m.t === 'snap') { c.snap = m; c.snapN++; return; } if (m.t === 'ev') c.evs.push(m.e); c.msgs.push(m); }); ws.on('close', (code) => { c.closed = code; }); ws.on('open', () => res(c)); ws.on('error', rej); });
const until = async (f, ms = 5000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = f(); if (v) return v; await sleep(20); } return null; };
const me = (c, id) => c.snap?.p.find((p) => p.i === id);

// ---------------------------------------------------------------- lobby
const h1 = await client(); h1.send({ t: 'create', name: 'HostA' }); const j1 = await until(() => h1.last('joined'));
const h2 = await client(); h2.send({ t: 'create', name: 'HostB' }); const j2 = await until(() => h2.last('joined'));
check('L1 server generates the code (client sent none); 6 chars from the unambiguous alphabet', /^[A-HJ-NP-Z2-9]{6}$/.test(j1.code) && /^[A-HJ-NP-Z2-9]{6}$/.test(j2.code), [j1.code, j2.code]);
check('L2 two creates give two different lobbies', j1.code !== j2.code && j1.you === 0 && j2.you === 0);
const g = await client(); g.send({ t: 'join', code: '  ' + j1.code.toLowerCase() + ' ', name: 'Guest' }); const jg = await until(() => g.last('joined'));
check('L3 join by code works (lower case + padding accepted)', !!jg && jg.code === j1.code && jg.you === 1, jg);
check('L4 host sees the guest in the lobby state', !!(await until(() => h1.last('lobby')?.state.players.length === 2)));
check('L5 the other lobby is unaffected (private)', h2.last('lobby').state.players.length === 1);
check('L6 session tokens are not broadcast in lobby state', !JSON.stringify(h1.last('lobby')).includes(jg.token) && !JSON.stringify(g.last('lobby')).includes(j1.token));
for (const [label, code] of [['unknown', 'ZZZZZZ'], ['empty', ''], ['number', 123456], ['object', { a: 1 }], ['too long', j1.code + 'A']]) {
  const c = await client(); c.send({ t: 'join', code, name: 'x' }); const e = await until(() => c.last('err'), 1500); check(`L7 invalid code (${label}) -> err not_found`, e?.code === 'not_found', e); c.ws.close();
}
const g3 = await client(); g3.send({ t: 'join', code: j1.code, name: 'Three' }); await until(() => g3.last('joined'));
const g4 = await client(); g4.send({ t: 'join', code: j1.code, name: 'Four' }); await until(() => g4.last('joined'));
const g5 = await client(); g5.send({ t: 'join', code: j1.code, name: 'Five' }); const e5 = await until(() => g5.last('err'));
check('L8 4-player cap: fifth join rejected with err full', e5?.code === 'full' && !g5.last('joined'), e5);
check('L9 lobby still has exactly 4', h1.last('lobby').state.players.length === 4);
g4.send({ t: 'leave' }); await until(() => h1.last('lobby')?.state.players.length === 3);
g5.send({ t: 'join', code: j1.code, name: 'Five' }); const j5 = await until(() => g5.last('joined'));
check('L10 after one leaves, the fifth client can take the seat', !!j5, j5);
// bot cannot exceed the cap either
h1.send({ t: 'bot', add: true }); const eb = await until(() => h1.last('err'), 1500);
check('L11 adding a bot to a full lobby is refused', eb?.code === 'full' && h1.last('lobby').state.players.length === 4, eb);
// trim to 2 players for the match
g3.send({ t: 'leave' }); g5.send({ t: 'leave' }); await until(() => h1.last('lobby')?.state.players.length === 2);
g.send({ t: 'start' }); await sleep(250); check('L12 guest cannot start', !h1.last('start'));
const readyState = h1.last('lobby').state.players.map((p) => p.ready);
h1.send({ t: 'start' }); const s1 = await until(() => h1.last('start')), sg = await until(() => g.last('start'));
check('L13 host start works; nobody had pressed ready (server does not require ready)', !!s1 && !!sg, { readyBeforeStart: readyState });
const late = await client(); late.send({ t: 'join', code: j1.code, name: 'Late' }); const el = await until(() => late.last('err'));
check('L14 joining a running match by code is refused (in_progress)', el?.code === 'in_progress', el); late.ws.close();

// ---------------------------------------------------------------- shared authoritative match
await until(() => h1.snap && g.snap);
const A = j1.you, B = jg.you;
check('M1 start msg: each client told who it is, same win height', s1.you === A && sg.you === B && s1.winHeight === 392 && sg.winHeight === 392 && s1.tallest === 98, { winHeight: s1.winHeight, tallest: s1.tallest, name: s1.tallestName });
check('M2 both start at 0.1524 m, 100/100 hp, in a vehicle, pistol(0) selected, inv = pistol+blade (bits 0,1)', [A, B].every((id) => { const p = me(h1, id); return Math.abs(p.h - 0.1524) < 1e-9 && p.hp === 100 && p.mh === 100 && p.vh >= 0 && p.w === 0 && p.inv === 3 && p.mg === 8 && p.rs === 16; }), me(h1, A));
check('M3 vehicles in snapshot: one per player, engine on, lights off, driver set', h1.snap.v.length === 2 && h1.snap.v.every((v) => v.f === 1 && v.dr >= 0), h1.snap.v);
check('M4 not spawn-protected at match start', !(me(h1, A).f & 16) && !(me(h1, B).f & 16));
await sleep(300);
const same = () => { const a = h1.snap, b = g.snap; if (a.time !== b.time) return null; return JSON.stringify(a.p) === JSON.stringify(b.p) && JSON.stringify(a.v) === JSON.stringify(b.v); };
let eq = null; for (let i = 0; i < 100 && eq === null; i++) { eq = same(); await sleep(10); }
check('M5 two sockets receive the identical snapshot for the same server time', eq === true);
// B teleports next to A (debug hook), A moves by real input: B's stream must show it
const a0 = me(h1, A);
h1.send({ t: 'dbg', c: 'tp', a: -300, b: -223 }); await sleep(250);
g.send({ t: 'dbg', c: 'tp', a: -299.4, b: -223 }); await sleep(300);
const aS = me(g, A), bS = me(h1, B);
check('M6 each client sees the other at the server position, on foot', aS.vh === -1 && bS.vh === -1 && Math.hypot(aS.x + 300, aS.z + 223) < 0.5 && Math.hypot(bS.x + 299.4, bS.z + 223) < 0.5, { aS: [aS.x, aS.z], bS: [bS.x, bS.z], moved: Math.hypot(aS.x - a0.x, aS.z - a0.z) > 1 });
let seq = 1; for (let i = 0; i < 30; i++) { h1.send({ t: 'in', s: seq++, mx: 0, my: -1, yw: Math.atan2(-1, 0), pt: 0, b: 0, th: 0, st: 0 }); await sleep(33); }
await sleep(200); const aM = me(g, A);
check('M7 A walks by input; B observes the movement', Math.hypot(aM.x - aS.x, aM.z - aS.z) > 0.3, { dist: +Math.hypot(aM.x - aS.x, aM.z - aS.z).toFixed(2) });
// ---------------------------------------------------------------- combat -> kill -> growth
const fireAt = (c, from, to) => { const a = me(c, from), b = me(c, to); const dx = b.x - a.x, dy = b.h * 0.5 - a.h * 0.62, dz = b.z - a.z; const d = Math.hypot(dx, dy, dz); c.send({ t: 'fire', d: [dx / d, dy / d, dz / d] }); };
const place = async (c, id, other, gap = 0.5) => { const o = me(c, other); c.send({ t: 'dbg', c: 'tp', a: o.x + gap, b: o.z }); await sleep(200); };
await place(g, B, A);
h1.send({ t: 'dbg', c: 'hp', a: 40 }); await sleep(150); // A at 40% so we can see the percentage rule
const hpB0 = me(h1, B).hp; fireAt(h1, A, B); await sleep(200);
check('C1 one pistol hit: target loses 20 hp on both clients', me(h1, B).hp === hpB0 - 20 && me(g, B).hp === hpB0 - 20, { before: hpB0, after: me(g, B).hp });
g.send(JSON.stringify({ t: 'ev', e: { k: 'kill', v: A, by: B } })); g.send(JSON.stringify({ t: 'act', a: 'sethp', v: 9999 })); g.send(JSON.stringify({ t: 'in', s: 9999, mx: 0, my: 0, yw: 0, pt: 0, b: 0, th: 0, st: 0, h: 500, hp: 9999, k: 12 })); await sleep(250);
check('C2 forged kill / hp / height from the victim are ignored', me(h1, B).hp === hpB0 - 20 && me(h1, B).k === 0 && Math.abs(me(h1, B).h - 0.1524) < 1e-9);
h1.evs.length = 0; g.evs.length = 0; let tKill = 0;
for (let i = 0; i < 12 && (me(h1, B).f & 1); i++) { fireAt(h1, A, B); await sleep(310); }
tKill = Date.now();
await sleep(150);
const aK = me(g, A), bK = me(h1, B);
check('G1 victim dead on both clients', !(bK.f & 1) && !(me(g, B).f & 1) && bK.d === 1);
check('G2 killer height doubled 0.1524 -> 0.3048 (seen by the OTHER client)', Math.abs(aK.h - 0.3048) < 1e-9, aK.h);
check('G3 killer max health doubled 100 -> 200 and health % kept (40% -> 80/200)', aK.mh === 200 && aK.hp === 80, { hp: aK.hp, mh: aK.mh });
check('G4 killer streak k=1, lifetime lk=1', aK.k === 1 && aK.lk === 1);
const kev = g.evs.find((e) => e.k === 'kill'); check('G5 kill event broadcast to the victim with by / weapon / new height', kev && kev.v === B && kev.by === A && kev.w === 0 && Math.abs(kev.h - 0.3048) < 1e-9, kev);
// ---------------------------------------------------------------- respawn
const alive = await until(() => (me(g, B).f & 1) ? Date.now() : 0, 6000);
info('R0 respawn observed after (ms, includes up to ~460 ms polling/fire-loop slack)', alive - tKill);
const bR = me(g, B);
check('R1 victim respawns at 0.1524 m, 100/100 hp, streak 0, deaths 1, on foot', Math.abs(bR.h - 0.1524) < 1e-9 && bR.hp === 100 && bR.mh === 100 && bR.k === 0 && bR.d === 1 && bR.vh === -1, bR);
check('R2 respawn has the protected flag', !!(bR.f & 16));
const sp = g.evs.find((e) => e.k === 'spawn'); check('R3 spawn event sent', !!sp, sp);
const tProt = Date.now(); const unprot = await until(() => !(me(g, B).f & 16) ? Date.now() : 0, 6000);
info('R4 protection flag lasted (ms)', unprot - alive);
check('R5 respawn delay ~3 s and protection ~3 s', alive - tKill > 2400 && alive - tKill < 3700 && unprot - alive > 2600 && unprot - alive < 3500, { respawnMs: alive - tKill, protMs: unprot - alive });
void tProt;
// A kills B once more, then B kills A: lifetime kills survive death, streak does not
await place(g, B, A); for (let i = 0; i < 12 && (me(h1, B).f & 1); i++) { fireAt(h1, A, B); await sleep(310); }
await sleep(150); check('G6 second kill: 0.6096 m, 400 max hp', Math.abs(me(g, A).h - 0.6096) < 1e-9 && me(g, A).mh === 400 && me(g, A).k === 2, me(g, A).h);
await until(() => me(g, B).f & 1, 6000); await sleep(3200);
await place(g, B, A, 0.8);
h1.send({ t: 'dbg', c: 'hp', a: 1 }); await sleep(150);
for (let i = 0; i < 20 && (me(g, A).f & 1); i++) { fireAt(g, B, A); await sleep(310); }
await sleep(200);
check('D1 the grown player died', !(me(g, A).f & 1) && me(g, A).d === 1, me(g, A));
check('D2 killer B grew to 0.3048', Math.abs(me(h1, B).h - 0.3048) < 1e-9 && me(h1, B).k === 1);
await until(() => me(h1, A).f & 1, 6000);
const aD = me(g, A);
check('D3 death reset: 0.1524 m, 100/100 hp, streak k=0; lifetime lk stays 2', Math.abs(aD.h - 0.1524) < 1e-9 && aD.mh === 100 && aD.hp === 100 && aD.k === 0 && aD.lk === 2, { h: aD.h, mh: aD.mh, k: aD.k, lk: aD.lk, d: aD.d });
check('D4 death reset inventory to pistol+blade, 8/16', aD.inv === 3 && aD.mg === 8 && aD.rs === 16 && aD.gr === 0 && aD.hk === 0, { inv: aD.inv, mg: aD.mg, rs: aD.rs });

// ---------------------------------------------------------------- reconnect into the running match
h1.send({ t: 'dbg', c: 'grow', a: 3 }); await sleep(200); // A at 1.2192 m so state survival is visible
const beforeDrop = me(g, A);
h1.ws.close(); await until(() => h1.closed);
const off = await until(() => g.last('lobby')?.state.players.find((p) => p.id === A)?.connected === false);
check('X1 drop is visible to the other player (lobby state connected=false, snapshot flag cleared)', !!off && !(me(g, A).f & 32));
check('X2 the dropped player stays in the match (still in snapshots, alive, same size)', !!me(g, A) && !!(me(g, A).f & 1) && Math.abs(me(g, A).h - beforeDrop.h) < 1e-9);
const bad = await client(); bad.send({ t: 'rejoin', code: j1.code, token: 'deadbeefdeadbeefdeadbeef' }); const eBad = await until(() => bad.last('err'));
check('X3 rejoin with a wrong token is refused', eBad?.code === 'rejoin_failed', eBad); bad.ws.close();
const bad2 = await client(); bad2.send({ t: 'rejoin', code: j1.code, token: jg.token.toUpperCase() }); const eBad2 = await until(() => bad2.last('err')); check('X3b token is case-sensitive / exact', eBad2?.code === 'rejoin_failed'); bad2.ws.close();
await sleep(1500);
const h1b = await client(); h1b.send({ t: 'rejoin', code: j1.code, token: j1.token });
const rj = await until(() => h1b.last('joined')), rs = await until(() => h1b.last('start'));
check('X4 rejoin with the right token: joined (same id) + a fresh start/init message', rj?.you === A && rs?.you === A && rs.winHeight === 392, { you: rj?.you, startTime: rs?.time });
await until(() => h1b.snap); await sleep(200);
const aR = me(h1b, A);
check('X5 state survived the reconnect: height, streak, lifetime kills, deaths', Math.abs(aR.h - beforeDrop.h) < 1e-9 && aR.k === beforeDrop.k && aR.lk === beforeDrop.lk && aR.d === beforeDrop.d && !!(aR.f & 32), { h: aR.h, k: aR.k, lk: aR.lk, d: aR.d });
check('X6 other player sees connected=true again', !!(await until(() => g.last('lobby')?.state.players.find((p) => p.id === A)?.connected === true)));
seq = 5000; const x0 = me(g, A).x; for (let i = 0; i < 20; i++) { h1b.send({ t: 'in', s: seq++, mx: 0, my: 1, yw: Math.atan2(-1, 0), pt: 0, b: 0, th: 0, st: 0 }); await sleep(33); } await sleep(200);
check('X7 the reconnected socket controls the same player', Math.abs(me(g, A).x - x0) > 0.3, { dx: +(me(g, A).x - x0).toFixed(2) });
// same token used by a second socket while the first is still open: first is kicked
const dup = await client(); dup.send({ t: 'rejoin', code: j1.code, token: j1.token }); const dj = await until(() => dup.last('joined'));
const kicked = await until(() => h1b.closed, 2000);
info('X8 rejoin while the seat is still connected: new socket joined / old socket closed', { joined: !!dj, oldClosed: kicked });
let hA = dup; // current socket for A

// ---------------------------------------------------------------- grace period expiry
if (!SKIP_GRACE) {
  g.ws.close(); await until(() => g.closed); const t0 = Date.now();
  await until(() => hA.last('lobby')?.state.players.find((p) => p.id === B)?.connected === false);
  info('Y0 waiting 47 s for the 45 s reconnect grace to lapse…', '');
  await sleep(47000 - (Date.now() - t0));
  const gone = !me(hA, B) && !hA.last('lobby').state.players.some((p) => p.id === B);
  check('Y1 after 45 s the dropped player is removed from the match and the lobby roster', gone, { inSnap: !!me(hA, B), roster: hA.last('lobby').state.players.map((p) => p.name) });
  const lateR = await client(); lateR.send({ t: 'rejoin', code: j1.code, token: jg.token }); const eL = await until(() => lateR.last('err'));
  check('Y2 rejoin after the grace period is refused', eL?.code === 'rejoin_failed', eL); lateR.ws.close();
  const again = await client(); again.send({ t: 'join', code: j1.code, name: 'Guest' }); const eA = await until(() => again.last('err'));
  check('Y3 and the code cannot be re-joined either (match in progress) -> that player is locked out', eA?.code === 'in_progress', eA); again.ws.close();
  await sleep(500);
  check('Y4 the match is still running with ONE player and no winner (no forfeit rule)', hA.last('lobby').state.phase === 'match' && !hA.evs.some((e) => e.k === 'win'), hA.last('lobby').state.phase);
}
hA.send({ t: 'leave' }); await sleep(200); hA.ws.close();

// ---------------------------------------------------------------- win over the wire (fresh lobby)
const w1 = await client(); w1.send({ t: 'create', name: 'Win' }); const jw = await until(() => w1.last('joined'));
const w2 = await client(); w2.send({ t: 'join', code: jw.code, name: 'Lose' }); const jl = await until(() => w2.last('joined'));
w1.send({ t: 'start' }); await until(() => w1.last('start') && w2.last('start')); await until(() => w1.snap && w2.snap);
w1.send({ t: 'dbg', c: 'tp', a: -300, b: -223 }); await sleep(200);
w1.send({ t: 'dbg', c: 'grow', a: 11 }); await sleep(300);
check('W1 debug grow to 11 kills (312 m, below 392 m) does not end the match', Math.abs(me(w2, jw.you).h - 312.1152) < 1e-6 && !w1.evs.some((e) => e.k === 'win') && w1.last('lobby').state.phase === 'match', me(w2, jw.you).h);
const o = me(w1, jw.you); w2.send({ t: 'dbg', c: 'tp', a: o.x + 120, b: o.z }); await sleep(300);
w1.send({ t: 'act', a: 'weapon', v: 1 }); await sleep(400); // blade: reach scales with size
const bpos = me(w1, jl.you); info('W1b victim position after tp (giant radius 87 m pushes it out)', { dist: +Math.hypot(bpos.x - o.x, bpos.z - o.z).toFixed(1) });
for (let i = 0; i < 12 && !w1.evs.some((e) => e.k === 'win'); i++) { fireAt(w1, jw.you, jl.you); await sleep(500); }
const win1 = w1.evs.find((e) => e.k === 'win'), win2 = w2.evs.find((e) => e.k === 'win');
check('W2 12th kill in one life -> win event to both clients (h 624.23 m >= 392 m)', !!win1 && !!win2 && win1.i === jw.you && Math.abs(win1.h - 624.2304) < 1e-6, win1);
check('W3 lobby phase becomes ended for both', (await until(() => w1.last('lobby').state.phase === 'ended' && w2.last('lobby').state.phase === 'ended')) === true);
const tA = w1.snap.time; await sleep(400); check('W4 simulation clock is frozen after the win', w1.snap.time === tA, { t: w1.snap.time });
w2.send({ t: 'again' }); await sleep(300); check('W5 guest cannot restart', w1.last('lobby').state.phase === 'ended');
const nStart = w1.msgs.filter((m) => m.t === 'start').length; w1.send({ t: 'again' }); await until(() => w1.msgs.filter((m) => m.t === 'start').length > nStart);
await sleep(300); check('W6 host PLAY AGAIN starts a fresh match: everyone back to 0.1524 m, lifetime kills 0', w1.last('lobby').state.phase === 'match' && w1.snap.p.every((p) => Math.abs(p.h - 0.1524) < 1e-9 && p.lk === 0 && p.vh >= 0), w1.snap.p.map((p) => [p.h, p.lk, p.vh]));
w1.send({ t: 'lobby' }); check('W7 host RETURN TO LOBBY puts both back in the lobby phase', (await until(() => w2.last('lobby').state.phase === 'lobby')) === true);
for (const c of [h2, g3, g4, g5, w1, w2]) try { c.ws.close(); } catch { /* */ }
console.log(`\n${pass}/${pass + fail} checks passed`); process.exit(fail ? 1 : 0);
