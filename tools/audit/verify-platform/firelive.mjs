// Live fire-rate check: a client that fires exactly as fast as the client limiter allows at a given display refresh rate.
import { createRequire } from 'node:module';
const WebSocket = createRequire('/home/user/boise_shoothouss/server/package.json')('ws');
const URL_ = process.env.SERVER ?? 'ws://localhost:2627/ws'; const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const client = () => new Promise((res, rej) => { const ws = new WebSocket(URL_); const c = { ws, msgs: [], send: (m) => ws.send(JSON.stringify(m)), last: (t) => c.msgs.filter((m) => m.t === t).at(-1) }; ws.on('message', (d) => { const m = JSON.parse(d.toString()); if (m.t === 'snap') c.snap = m; else c.msgs.push(m); }); ws.on('open', () => res(c)); ws.on('error', rej); });
const until = async (f, ms = 5000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = f(); if (v) return v; await sleep(10); } return null; };
const a = await client(); a.send({ t: 'create', name: 'A' }); const j = await until(() => a.last('joined')); const b = await client(); b.send({ t: 'join', code: j.code, name: 'B' }); await until(() => b.last('joined'));
a.send({ t: 'start' }); await until(() => a.snap); a.send({ t: 'act', a: 'exit' }); await sleep(300); a.send({ t: 'dbg', c: 'give' }); await sleep(200);
const W = { smg: [2, 0.085], pistol: [0, 0.28], rifle: [3, 0.14] };
for (const [w, hz] of [['smg', 60], ['smg', 120], ['smg', 144], ['rifle', 120], ['pistol', 60], ['pistol', 120]]) {
  const [idx, interval] = W[w]; a.send({ t: 'dbg', c: 'give' }); a.send({ t: 'act', a: 'weapon', v: idx }); await sleep(1200);
  const frame = 1000 / hz; const step = Math.ceil(interval * 1000 / frame - 1e-9) * frame; // the client fires on the first frame at or after fireInterval
  const n0 = a.msgs.filter((m) => m.t === 'ev' && m.e.k === 'shot' && m.e.i === j.you).length; const N = w === 'pistol' ? 8 : w === 'rifle' ? 18 : 24;
  const t0 = performance.now(); let sent = 0;
  await new Promise((res) => { const loop = () => { const due = t0 + sent * step; if (performance.now() >= due) { a.send({ t: 'fire', d: [0, 0.3, -1] }); sent++; if (sent >= N) return res(); } setImmediate(loop); }; loop(); });
  const dur = performance.now() - t0; await sleep(500);
  const got = a.msgs.filter((m) => m.t === 'ev' && m.e.k === 'shot' && m.e.i === j.you).length - n0;
  console.log(`[firelive] ${w} (fireInterval ${interval}s = ${(1 / interval).toFixed(2)}/s in config) on a ${hz} Hz client: fire sent every ${step.toFixed(1)} ms, ${sent} sent in ${(dur / 1000).toFixed(2)} s; server fired ${got} (${(got / (dur + step) * 1000).toFixed(2)}/s), silently dropped ${sent - got}`);
  await sleep(w === 'pistol' ? 1500 : 500);
}
a.ws.close(); b.ws.close(); process.exit(0);
