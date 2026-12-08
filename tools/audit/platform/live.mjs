import { createRequire } from 'node:module';
const WebSocket = createRequire('/home/user/boise_shoothouss/server/package.json')('ws');
const URL_ = process.env.SERVER_URL ?? 'ws://localhost:2607/ws'; const HTTP = URL_.replace('ws', 'http').replace('/ws', '');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const client = (headers = {}) => new Promise((res, rej) => { const ws = new WebSocket(URL_, { headers }); const c = { ws, msgs: [], at: [], bytes: 0, closed: null, send: (m) => ws.send(typeof m === 'string' ? m : JSON.stringify(m)), last: (t) => c.msgs.filter((m) => m.t === t).at(-1), all: (t) => c.msgs.filter((m) => m.t === t) };
  ws.on('message', (d) => { const s = d.toString(); const m = JSON.parse(s); c.msgs.push(m); if (m.t === 'snap') { c.at.push(performance.now()); c.bytes += s.length; } }); ws.on('close', (code) => { c.closed = code; }); ws.on('open', () => res(c)); ws.on('error', rej); });
const until = async (f, ms = 5000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = f(); if (v) return v; await sleep(20); } return null; };
const health = () => fetch(HTTP + '/health').then((r) => r.json());
const sect = process.argv[2] ?? 'all';

async function startTwo() { const a = await client(); a.send({ t: 'create', name: 'A' }); const j = await until(() => a.last('joined')); const b = await client(); b.send({ t: 'join', code: j.code, name: 'B' }); const jb = await until(() => b.last('joined')); a.send({ t: 'start' }); await until(() => a.last('start') && b.last('start')); await until(() => b.last('snap')); return { a, b, j, jb }; }

if (sect === 'all' || sect === 'cadence') {
  const { a, b, j, jb } = await startTwo(); a.at.length = 0; a.bytes = 0; const t0 = performance.now(); const s0 = a.last('snap').time; await sleep(5000);
  const gaps = a.at.slice(1).map((t, i) => t - a.at[i]); gaps.sort((x, y) => x - y); const el = (performance.now() - t0) / 1000;
  const hist = {}; for (const g of gaps) { const k = Math.round(g / 16.67) * 16.67 | 0; hist[k] = (hist[k] ?? 0) + 1; }
  console.log(`[cadence] ${a.at.length} snapshots in ${el.toFixed(2)} s = ${(a.at.length / el).toFixed(1)} Hz; gap min/median/p95/max = ${gaps[0].toFixed(1)}/${gaps[gaps.length >> 1].toFixed(1)}/${gaps[Math.floor(gaps.length * 0.95)].toFixed(1)}/${gaps.at(-1).toFixed(1)} ms; gap histogram(ms:count) ${JSON.stringify(hist)}`);
  console.log(`[cadence] bytes/s per client (2 players, JSON text) ${(a.bytes / el).toFixed(0)}; sim time advanced ${(a.last('snap').time - s0)} ms in ${(el * 1000).toFixed(0)} ms wall`);
  // --- live reconnect + seq
  const drive = async (c, from, n) => { for (let i = 0; i < n; i++) { c.send({ t: 'in', s: from + i, mx: 0, my: 0, yw: 0, pt: 0, b: 0, th: 0.3, st: 0 }); await sleep(33); } };
  const pos = (c, id) => { const p = c.last('snap').p.find((p) => p.i === id); return p; };
  let p0 = pos(a, jb.you); await drive(b, 1, 150); await sleep(200); let p1 = pos(a, jb.you);
  console.log(`[live reconnect] before drop: B moved ${Math.hypot(p1.x - p0.x, p1.z - p0.z).toFixed(1)} m with 150 inputs, server sq=${p1.sq}`);
  b.ws.terminate(); await sleep(500); const disc = a.last('lobby').state.players.find((p) => p.id === jb.you).connected;
  const b2 = await client(); b2.send({ t: 'rejoin', code: j.code, token: jb.token }); await until(() => b2.last('start')); await sleep(300); const rec = a.last('lobby').state.players.find((p) => p.id === jb.you).connected;
  // stop the taxi first (it coasts), then try to drive with a fresh sequence, as the real client does (Game.start resets seq to 0)
  await sleep(4000); p0 = pos(a, jb.you); await drive(b2, 1, 100); await sleep(200); p1 = pos(a, jb.you);
  console.log(`[live reconnect] shown disconnected=${disc === false}, reconnected=${rec === true}; after rejoin 100 fresh inputs seq 1..100 (3.3 s throttle): moved ${Math.hypot(p1.x - p0.x, p1.z - p0.z).toFixed(2)} m, server sq still ${p1.sq}`);
  p0 = pos(a, jb.you); await drive(b2, 1000, 100); await sleep(200); p1 = pos(a, jb.you);
  console.log(`[live reconnect] control: same socket, seq 1000..1099: moved ${Math.hypot(p1.x - p0.x, p1.z - p0.z).toFixed(2)} m`);
  // --- idle client: stop sending anything for 8 s
  const before = a.last('lobby').state.players.find((p) => p.id === jb.you).connected; await sleep(8000); const after = a.last('lobby').state.players.find((p) => p.id === jb.you).connected; const fl = pos(a, jb.you).f;
  console.log(`[idle] client silent for 8 s (no pings, no inputs): lobby connected ${before}->${after}, snapshot F.connected=${!!(fl & 32)}, socket closed by server=${b2.closed}`);
  a.ws.close(); b2.ws.close();
}
if (sect === 'all' || sect === 'abuse') {
  const h0 = await health();
  const c = await client(); const t0 = Date.now(); for (let i = 0; i < 200; i++) c.send({ t: 'join', code: 'AAAA' + String(i).padStart(2, 'A').slice(-2).replace(/\d/g, (d) => 'BCDEFGHJKL'[d]), name: 'x' }); await sleep(800);
  console.log(`[code guessing] 200 wrong codes on one socket in ${Date.now() - t0} ms: ${c.all('err').filter((e) => e.code === 'not_found').length} 'not_found' replies, socket closed=${c.closed}`);
  const s = await client(); for (let i = 0; i < 100; i++) { s.send({ t: 'create', name: 'spam' }); s.send({ t: 'leave' }); } await sleep(700); const h1 = await health();
  console.log(`[lobby spam] one socket, 100 create+leave pairs: lobbies ${h0.lobbies} -> ${h1.lobbies}, socket closed=${s.closed}`);
  const many = []; let ok = 0, bad = 0; for (let i = 0; i < 300; i++) many.push(client().then((c) => { ok++; return c; }, () => { bad++; return null; })); const cs = await Promise.all(many);
  console.log(`[connections] 300 simultaneous sockets from one IP: accepted ${ok}, refused ${bad}`); for (const x of cs) x?.ws.close(); c.ws.close(); s.ws.close();
}
if (sect === 'all' || sect === 'fuzz') {
  const { a, b } = await startTwo(); const rnd = () => Math.random();
  const vals = [null, true, false, 0, -1, 1e308, -1e308, 1e-320, NaN, 'x', '', '__proto__', 'constructor', [], {}, [1, 2, 3], ['a', 'b', 'c'], [1e308, 1e308, 1e308], [0, 0, 0], [NaN, 1, 1], { length: 3 }, 999999999999, -999999999999, 2 ** 31, 2 ** 53];
  const types = ['in', 'fire', 'act', 'ping', 'dbg', 'ready', 'color', 'start', 'bot', 'again', 'create', 'join', 'rejoin', 'ev', 'snap', 'toString', 'hasOwnProperty'];
  const keys = ['s', 'mx', 'my', 'yw', 'pt', 'b', 'th', 'st', 'd', 'a', 'v', 'c', 'r', 'add', 'name', 'code', 'token', '__proto__'];
  const acts = ['reload', 'flash', 'enter', 'exit', 'engine', 'lights', 'pickup', 'heal', 'weapon', 'constructor'];
  let sent = 0;
  for (let round = 0; round < 40; round++) { for (let i = 0; i < 100; i++) { const m = { t: types[(rnd() * types.length) | 0] }; for (const k of keys) if (rnd() < 0.5) m[k] = vals[(rnd() * vals.length) | 0]; if (m.t === 'act' && rnd() < 0.7) m.a = acts[(rnd() * acts.length) | 0]; if (m.t === 'dbg') m.c = ['tp', 'grow', 'give', 'hp'][(rnd() * 4) | 0];
      let s = JSON.stringify(m, (k, v) => (typeof v === 'number' && !Number.isFinite(v) ? (Number.isNaN(v) ? '@@NaN' : v > 0 ? '@@1e999' : '@@-1e999') : v)).replace(/"@@NaN"/g, 'null').replace(/"@@(-?1e999)"/g, '$1');
      (i % 2 ? a : b).send(s); sent++; } await sleep(1050); }
  const h = await health().catch((e) => ({ ok: false, err: String(e) })); console.log(`[fuzz] sent ${sent} random messages incl. dbg tp/grow with extreme numbers (DEBUG_HOOKS on); server alive=${h.ok}; a.closed=${a.closed} b.closed=${b.closed}; last snap finite=${a.last('snap').p.every((p) => Number.isFinite(p.x) && Number.isFinite(p.z) && Number.isFinite(p.hp))}`);
  console.log('[fuzz] last snap players', JSON.stringify(a.last('snap').p.map((p) => ({ i: p.i, x: p.x, z: p.z, h: p.h, hp: p.hp, f: p.f }))));
  a.ws.close(); b.ws.close();
}
process.exit(0);
