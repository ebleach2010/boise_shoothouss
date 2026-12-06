// Live wire-level checks against a REAL server process (two real sockets). Server: PORT=2624 DEBUG_HOOKS=1 npx tsx server/src/index.ts
// Run: node /tmp/claude-0/s/403591834359/scratchpad/audit/verify-weapons/livews.mjs
import { createRequire } from 'node:module';
const WebSocket = createRequire('/home/user/boise_shoothouss/server/package.json')('ws');
const URL_ = process.env.SERVER_URL ?? 'ws://localhost:2624/ws';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = (k, v) => console.log(('  ' + k).padEnd(86), typeof v === 'string' ? v : JSON.stringify(v));
const client = () => new Promise((res, rej) => { const ws = new WebSocket(URL_); const c = { ws, ev: [], snap: null, snaps: 0, start: null, joined: null, onSnap: null, send: (m) => ws.send(JSON.stringify(m)) };
  ws.on('message', (d) => { const m = JSON.parse(d.toString()); if (m.t === 'snap') { c.snap = m; c.snaps++; c.onSnap?.(m); } else if (m.t === 'ev') c.ev.push({ ...m.e, at: performance.now() }); else if (m.t === 'start') c.start = m; else if (m.t === 'joined') c.joined = m; });
  ws.on('open', () => res(c)); ws.on('error', rej); });
const until = async (f, ms = 5000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = f(); if (v) return v; await sleep(10); } return null; };
const me = (c) => c.snap.p.find((p) => p.i === c.joined.you);

const A = await client(); A.send({ t: 'create', name: 'Alice' }); await until(() => A.joined);
const B = await client(); B.send({ t: 'join', code: A.joined.code, name: 'Bob' }); await until(() => B.joined);
B.send({ t: 'ready', v: true }); A.send({ t: 'start' }); await until(() => A.start && B.start && A.snap && B.snap);
// keep both sockets "alive" like a client: 30 Hz idle input with a fixed yaw, 1 Hz ping reporting rtt 0
let seqA = 1, seqB = 1; const idle = setInterval(() => { A.send({ t: 'in', s: seqA++, mx: 0, my: 0, yw: 0, pt: 0, b: 0, th: 0, st: 0 }); B.send({ t: 'in', s: seqB++, mx: 0, my: 0, yw: 0, pt: 0, b: 0, th: 0, st: 0 }); }, 33);
A.send({ t: 'dbg', c: 'tp', a: 148, b: -279 }); B.send({ t: 'dbg', c: 'tp', a: 149.5, b: -279 }); await sleep(400);
out('match up; A,B positions (on foot, 1.5 m apart)', [me(A), me(B)].map((p) => [p.x, p.z, p.vh, p.h]));
const aimAB = () => { const a = me(A), b = me(B); const dx = b.x - a.x, dy = b.h * 0.5 - a.h * 0.62, dz = b.z - a.z; const d = Math.hypot(dx, dy, dz); return [dx / d, dy / d, dz / d]; };
const aimBA = () => { const a = me(B), b = me(A); const dx = b.x - a.x, dy = b.h * 0.5 - a.h * 0.62, dz = b.z - a.z; const d = Math.hypot(dx, dy, dz); return [dx / d, dy / d, dz / d]; };

console.log('\n=== T1. flashlight: on -> fire -> off sent back-to-back over the socket');
{
  let lit = 0, total = 0; B.onSnap = (s) => { total++; if (s.p.find((p) => p.i === A.joined.you).f & 2) lit++; };
  A.ev.length = 0; B.ev.length = 0; const hp0 = me(B).hp;
  for (let k = 0; k < 2; k++) { A.send({ t: 'act', a: 'flash' }); A.send({ t: 'fire', d: aimAB() }); A.send({ t: 'act', a: 'flash' }); await sleep(450); }
  B.onSnap = null;
  out('B hp before / damage events B received (pistol base 20)', [hp0, B.ev.filter((e) => e.k === 'dmg').map((e) => e.a)]);
  out(`snapshots B received during those 0.9 s: ${total}; with A's flashlight bit set`, lit);
  A.ev.length = 0; A.send({ t: 'dbg', c: 'hp', a: 100 }); B.send({ t: 'fire', d: aimBA() }); await sleep(300);
  out('B fires back at A: damage A takes (40 = A paid for the light)', A.ev.filter((e) => e.k === 'dmg' && e.i === A.joined.you).map((e) => e.a));
}

// emulate the client's own fire rule (Game.ts:238-243) on a frame clock
async function cadence(c, weaponIdx, intervalMs, fps, sends, evKind) {
  c.send({ t: 'act', a: 'weapon', v: weaponIdx }); await sleep(500); c.ev.length = 0;
  const frame = 1000 / fps; let lastFire = -1e9, sent = 0; const t0 = performance.now(); let f = 0; const sentAt = [];
  while (sent < sends) {
    const due = t0 + f * frame; while (performance.now() < due) await new Promise((r) => setImmediate(r)); f++;
    const now = performance.now(); if (now - lastFire < intervalMs) continue; lastFire = now; c.send({ t: 'fire', d: [0, 1, 0] }); sent++; sentAt.push(Math.round(now - t0));
  }
  await sleep(400); const acc = c.ev.filter((e) => e.k === evKind && e.i === c.joined.you);
  const gaps = acc.slice(1).map((e, i) => Math.round(e.at - acc[i].at));
  return { sent, accepted: acc.length, seconds: ((sentAt[sentAt.length - 1]) / 1000).toFixed(1), gaps };
}
console.log('\n=== T2. fire-rate gate on the live server: client rule "send when fireInterval has elapsed", evaluated once per frame');
{
  for (const fps of [60, 144, 30]) { const r = await cadence(A, 1, 450, fps, 40, 'melee'); out(`blade held (interval 450 ms) at ${fps} fps: sent ${r.sent} over ${r.seconds} s, swings the server performed`, `${r.accepted} (${Math.round((1 - r.accepted / r.sent) * 100)}% dropped); gaps between swings ms: ${r.gaps.slice(0, 14).join(',')}`); }
  A.send({ t: 'dbg', c: 'give' }); await sleep(200);
  for (const fps of [144, 60]) { A.send({ t: 'act', a: 'weapon', v: 2 }); await sleep(300); A.send({ t: 'act', a: 'reload' }); await sleep(2100); const r = await cadence(A, 2, 85, fps, 20, 'shot'); out(`SMG held (interval 85 ms) at ${fps} fps: sent ${r.sent}, shots the server fired`, `${r.accepted} (${Math.round((1 - r.accepted / r.sent) * 100)}% dropped)`); }
  let sent = 0, acc = 0;
  for (let burst = 0; burst < 4; burst++) { A.send({ t: 'act', a: 'weapon', v: 0 }); await sleep(300); A.send({ t: 'act', a: 'reload' }); await sleep(1500); const r = await cadence(A, 0, 280, 60, 7, 'shot'); sent += r.sent; acc += r.accepted; }
  out(`pistol clicked as fast as the client allows (280 ms) at 60 fps, 4 bursts of 7: sent ${sent}, shots fired`, `${acc} (${Math.round((1 - acc / sent) * 100)}% dropped)`);
}

console.log('\n=== T3. rocket vs a wall on the live server (blast origin on the surface)');
{
  // not attempted over the wire: needs map geometry; covered at unit level (v2.mts section C)
  out('skipped', 'unit-level only');
}
clearInterval(idle); A.ws.close(); B.ws.close(); await sleep(200); process.exit(0);
