// Wire-level repro against a RUNNING server (SERVER_URL, default ws://localhost:2641/ws):
// a player who drops and rejoins restarts its input sequence at 1, exactly like client/src/game/Game.ts start() does (this.seq = 0).
import { createRequire } from 'node:module';
const WebSocket = createRequire('/home/user/boise_shoothouss/server/package.json')('ws');
const URL_ = process.env.SERVER_URL ?? 'ws://localhost:2641/ws';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const client = () => new Promise((res, rej) => { const ws = new WebSocket(URL_); const c = { ws, msgs: [], send: (m) => ws.readyState === 1 && ws.send(JSON.stringify(m)), last: (t) => c.msgs.filter((m) => m.t === t).at(-1) };
  ws.on('message', (d) => c.msgs.push(JSON.parse(d.toString()))); ws.on('open', () => res(c)); ws.on('error', rej); });
const until = async (f, ms = 5000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = f(); if (v) return v; await sleep(20); } return null; };
const PRE = Number(process.env.PRE_SECONDS ?? 10);
const host = await client(); host.send({ t: 'create', name: 'Host' }); const j = await until(() => host.last('joined'));
let g = await client(); g.send({ t: 'join', code: j.code, name: 'Guest' }); const gj = await until(() => g.last('joined')); g.send({ t: 'ready', v: true }); await sleep(100);
host.send({ t: 'start' }); await until(() => g.last('start') && g.last('snap'));
const me = () => g.last('snap').p.find((p) => p.i === gj.you);
g.send({ t: 'act', a: 'exit' }); await until(() => me().vh < 0);
// walk around for PRE seconds at 30 Hz like a real client (alternate heading so we stay in the same area)
let seq = 0; const walk = async (seconds, startSeq) => { let s = startSeq; const p0 = { ...me() }; const n = Math.round(seconds * 30); for (let i = 0; i < n; i++) { g.send({ t: 'in', s: ++s, mx: 0, my: 1, yw: Math.floor(i / 45) % 2 ? Math.PI : 0, pt: 0, b: 0, th: 0, st: 0 }); await sleep(33); } await sleep(200); const p1 = me(); return { s, moved: Math.hypot(p1.x - p0.x, p1.z - p0.z), sq: p1.sq }; };
let r = await walk(PRE, 0); seq = r.s; console.log(`before the drop: sent ${seq} inputs over ${PRE} s, server acked sq=${r.sq}`);
r = await walk(1, seq); seq = r.s; console.log(`control: 1 s of walking moves the player ${r.moved.toFixed(2)} m (expected ~1.0 m at 6 inches)`);
// drop + rejoin on a new socket
g.ws.close(); await sleep(400); const hostSaw = host.last('lobby').state.players.find((p) => p.id === gj.you).connected;
g = await client(); g.send({ t: 'rejoin', code: j.code, token: gj.token }); const st = await until(() => g.last('start')); await until(() => g.last('snap'));
console.log(`dropped (host saw connected=${hostSaw}); rejoined: got joined=${!!g.last('joined')} start=${!!st}; server still remembers sq=${me().sq}`);
// the real client calls game.start(init) on that 'start' message, which resets this.seq = 0 -> next inputs are 1,2,3...
r = await walk(3, 0); console.log(`AFTER REJOIN, fresh sequence (1..${r.s}): 3 s of walking moved the player ${r.moved.toFixed(2)} m, server sq=${r.sq}   <-- expected ~3 m`);
const fireBefore = host.msgs.filter((m) => m.t === 'ev' && m.e.k === 'shot' && m.e.i === gj.you).length; g.send({ t: 'fire', d: [1, 0, 0] }); await sleep(200);
console.log(`   (firing still works while frozen: shot events ${fireBefore} -> ${host.msgs.filter((m) => m.t === 'ev' && m.e.k === 'shot' && m.e.i === gj.you).length})`);
console.log(`   frozen for as long as the player had already played: needs seq > ${me().sq}, i.e. another ${((me().sq - r.s) / 30).toFixed(1)} s of input`);
r = await walk(1, me().sq); console.log(`control: same socket, sequence continued above the old value: 1 s of walking moved ${r.moved.toFixed(2)} m`);
host.ws.close(); g.ws.close(); process.exit(0);
