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

const fireAt = (c, from, to) => { const a = me(c, from), b = me(c, to); const dx = b.x - a.x, dy = b.h * 0.5 - a.h * 0.62, dz = b.z - a.z; const d = Math.hypot(dx, dy, dz); c.send({ t: 'fire', d: [dx / d, dy / d, dz / d] }); };
// ---------------------------------------------------------------- win over the wire (fresh lobby)
const w1 = await client(); w1.send({ t: 'create', name: 'Win' }); const jw = await until(() => w1.last('joined'));
const w2 = await client(); w2.send({ t: 'join', code: jw.code, name: 'Lose' }); const jl = await until(() => w2.last('joined'));
w1.send({ t: 'start' }); await until(() => w1.last('start') && w2.last('start')); await until(() => w1.snap && w2.snap);
w1.send({ t: 'dbg', c: 'tp', a: -300, b: -223 }); await sleep(200);
w1.send({ t: 'dbg', c: 'grow', a: 11 }); await sleep(300);
check('W1 debug grow to 11 kills (312 m, below 392 m) does not end the match', Math.abs(me(w2, jw.you).h - 312.1152) < 1e-6 && !w1.evs.some((e) => e.k === 'win') && w1.last('lobby').state.phase === 'match', me(w2, jw.you).h);
const o = me(w1, jw.you); w2.send({ t: 'dbg', c: 'tp', a: o.x + 25, b: o.z }); await sleep(300);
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
for (const c of [w1, w2]) try { c.ws.close(); } catch { /* */ }
console.log(`\n${pass}/${pass + fail} checks passed`); process.exit(fail ? 1 : 0);
