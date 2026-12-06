// Hit registration vs. latency: A shoots at where B is DISPLAYED (interpolated 110 ms in the past, like the real client), B strafes.
import { createRequire } from 'node:module';
const WebSocket = createRequire('/home/user/boise_shoothouss/server/package.json')('ws');
const URL_ = process.env.SERVER_URL ?? 'ws://localhost:2621/ws'; const K = Number(process.env.K ?? 2); const REPORT = process.env.REPORT ?? 'true';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const client = () => new Promise((res, rej) => { const ws = new WebSocket(URL_); const c = { ws, msgs: [], snaps: [], rtt: 0, send: (m) => ws.readyState === 1 && ws.send(JSON.stringify(m)), last: (t) => c.msgs.filter((m) => m.t === t).at(-1) };
  ws.on('message', (d) => { const m = JSON.parse(d.toString()); if (m.t === 'snap') { c.snaps.push({ at: performance.now(), s: m }); if (c.snaps.length > 40) c.snaps.shift(); return; } if (m.t === 'pong') { const r = performance.now() - m.c; c.rtt = c.rtt ? c.rtt * 0.7 + r * 0.3 : r; return; } c.msgs.push(m); }); ws.on('open', () => res(c)); ws.on('error', rej); });
const until = async (f, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = f(); if (v) return v; await sleep(20); } return null; };
const a = await client(); a.send({ t: 'create', name: 'A' }); const j = await until(() => a.last('joined')); a.me = j.you;
const b = await client(); b.send({ t: 'join', code: j.code, name: 'B' }); b.me = (await until(() => b.last('joined'))).you;
a.send({ t: 'start' }); await until(() => a.snaps.length && b.snaps.length);
for (const c of [a, b]) { c.send({ t: 'act', a: 'exit' }); c.send({ t: 'dbg', c: 'grow', a: K }); } await sleep(400);
a.send({ t: 'dbg', c: 'tp', a: -300, b: -223 }); b.send({ t: 'dbg', c: 'tp', a: -300, b: -223 - 5 }); a.send({ t: 'dbg', c: 'give' }); b.send({ t: 'dbg', c: 'hp', a: 1e9 }); await sleep(500);
let seq = 1, dir = 1, legStart = performance.now();
const pingT = setInterval(() => { for (const c of [a, b]) c.send({ t: 'ping', c: performance.now(), r: REPORT === 'true' ? c.rtt : Number(REPORT) }); }, 500);
const hpT = setInterval(() => b.send({ t: 'dbg', c: 'hp', a: 1e9 }), 150);
const moveT = setInterval(() => { if (performance.now() - legStart > 3000) { dir = -dir; legStart = performance.now(); } b.send({ t: 'in', s: seq, mx: 0, my: 1, yw: dir > 0 ? -Math.PI / 2 : Math.PI / 2, pt: 0, b: 0, th: 0, st: 0 }); a.send({ t: 'in', s: seq, mx: 0, my: 0, yw: 0, pt: 0, b: 0, th: 0, st: 0 }); seq++; }, 1000 / 30);
await sleep(2500);
// what the real client would draw for B right now (Game.sample at now + timeOffset - interpDelay)
function displayed(c, id) { const L = c.snaps.at(-1); const rt = L.s.time + (performance.now() - L.at) - 110; let i = c.snaps.length - 1; while (i > 0 && c.snaps[i].s.time > rt) i--; const A = c.snaps[i].s, B = c.snaps[Math.min(i + 1, c.snaps.length - 1)].s; const pa = A.p.find((p) => p.i === id), pb = B.p.find((p) => p.i === id); const k = B.time > A.time ? Math.min(1, Math.max(0, (rt - A.time) / (B.time - A.time))) : 0; return { x: pa.x + (pb.x - pa.x) * k, z: pa.z + (pb.z - pa.z) * k, h: pb.h }; }
let shots = 0, hits = 0; const before = a.msgs.length;
while (shots < 16) {
  if (performance.now() - legStart < 900 || performance.now() - legStart > 2600) { await sleep(30); continue; }
  const A = a.snaps.at(-1).s.p.find((p) => p.i === a.me); const B = displayed(a, b.me);
  if (A.mg === 0) { a.send({ t: 'act', a: 'reload' }); await sleep(1500); continue; }
  const dx = B.x - A.x, dy = B.h * 0.5 - A.h * 0.62, dz = B.z - A.z, l = Math.hypot(dx, dy, dz);
  a.send({ t: 'fire', d: [dx / l, dy / l, dz / l] }); shots++; await sleep(420);
}
await sleep(600); clearInterval(pingT); clearInterval(moveT);
const ev = a.msgs.slice(before).filter((m) => m.t === 'ev' && m.e.k === 'shot' && m.e.i === a.me).map((m) => m.e); hits = ev.filter((e) => e.hit === b.me).length;
const B = a.snaps.at(-1).s.p.find((p) => p.i === b.me);
console.log(JSON.stringify({ url: URL_, measuredRttMs: Math.round(a.rtt), reportedRtt: REPORT, targetHeight: B.h, targetRadius: +(B.h * 0.28).toFixed(3), shotsFired: shots, shotEventsSeen: ev.length, hitsOnTarget: hits }));
process.exit(0);
