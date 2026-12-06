// Live-socket skeptic checks. Usage: node live.mjs <section> (server on SERVER, default ws://localhost:2627/ws)
import { createRequire } from 'node:module';
const WebSocket = createRequire('/home/user/boise_shoothouss/server/package.json')('ws');
const URL_ = process.env.SERVER ?? 'ws://localhost:2627/ws'; const HTTP = URL_.replace('ws', 'http').replace('/ws', '');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const client = (headers = {}) => new Promise((res, rej) => { const ws = new WebSocket(URL_, { headers }); const c = { ws, msgs: [], snapAt: [], closed: null, bytes: 0, send: (m) => ws.readyState === 1 && ws.send(typeof m === 'string' ? m : JSON.stringify(m)), last: (t) => c.msgs.filter((m) => m.t === t).at(-1), evs: (k) => c.msgs.filter((m) => m.t === 'ev' && m.e.k === k) };
  ws.on('message', (d) => { const s = d.toString(); c.bytes += s.length; const m = JSON.parse(s); if (m.t === 'snap') { c.snapAt.push(performance.now()); c.lastSnap = m; c.snapBytes = s.length; } else c.msgs.push(m); }); ws.on('close', (code) => { c.closed = code; }); ws.on('open', () => res(c)); ws.on('error', rej); });
const until = async (f, ms = 5000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = f(); if (v) return v; await sleep(20); } return null; };
const health = () => fetch(HTTP + '/health').then((r) => r.json()).catch((e) => ({ dead: String(e.cause?.code ?? e) }));
async function lobby(n) { const host = await client(); host.send({ t: 'create', name: 'H' }); const j = await until(() => host.last('joined')); const cs = [host]; host.me = j;
  for (let i = 1; i < n; i++) { const c = await client(); c.send({ t: 'join', code: j.code, name: 'G' + i }); c.me = await until(() => c.last('joined')); cs.push(c); }
  return { code: j.code, cs }; }
async function match(n) { const L = await lobby(n); L.cs[0].send({ t: 'start' }); await until(() => L.cs.every((c) => c.last('start') && c.lastSnap), 8000); return L; }
const mine = (c) => c.lastSnap.p.find((p) => p.i === c.me.you);
const sec = process.argv[2];

if (sec === 'cadence') {
  const { cs } = await match(4); await sleep(500);
  for (const c of cs) { c.snapAt.length = 0; c.bytes = 0; }
  // every client drives like a real one: 30 inputs/s + 1 ping/s
  let seq = 1; const iv = setInterval(() => { for (const c of cs) c.send({ t: 'in', s: seq, mx: 0, my: 0, yw: 0, pt: 0, b: 0, th: 0.4, st: 0.2 }); seq++; }, 1000 / 30);
  const t0 = mine(cs[0]).x; const time0 = cs[0].lastSnap.time; const w0 = performance.now();
  await sleep(6000); clearInterval(iv);
  const wall = performance.now() - w0; const c = cs[0]; const gaps = c.snapAt.slice(1).map((t, i) => Math.round(t - c.snapAt[i])); const hist = {}; for (const g of gaps) { const b = Math.round(g / 17) * 17; hist[b] = (hist[b] ?? 0) + 1; }
  console.log(`[cadence] 4 clients driving, ${wall.toFixed(0)} ms wall: snapshots ${c.snapAt.length} = ${(c.snapAt.length / wall * 1000).toFixed(2)} Hz; sim time advanced ${c.lastSnap.time - time0} ms; gap histogram(ms~count) ${JSON.stringify(hist)}; max gap ${Math.max(...gaps)} ms; snapshot ${c.snapBytes} B; downstream ${(c.bytes / wall * 1000 / 1024).toFixed(1)} KiB/s per client; taxi moved ${(mine(c).x - t0).toFixed(1)} m x`);
  for (const c of cs) c.ws.close();
}

if (sec === 'idle') {
  const { cs } = await match(2); const [a, b] = cs; await sleep(300);
  // b goes completely silent (no pings, no inputs) - what a half-open TCP connection looks like to the server
  const T = Number(process.argv[3] ?? 20); await sleep(T * 1000);
  const flag = !!(a.lastSnap.p.find((p) => p.i === b.me.you).f & 32); const lob = a.last('lobby').state.players.find((p) => p.id === b.me.you).connected;
  console.log(`[idle] silent client for ${T} s: socket readyState=${b.ws.readyState} (1=open) closedCode=${b.closed} snapshot 'connected' flag=${flag} lobby connected=${lob}; server pings received by client: n/a (ws lib auto-pongs)`);
  for (const c of cs) c.ws.close();
}

if (sec === 'edge') {
  const { cs } = await match(2); const [a, b] = cs; await sleep(300); const before = mine(a);
  const msgs = [
    { t: 'in', s: 2147483648, mx: 5, my: -5, yw: 1e300, pt: 99, b: 255, th: 9, st: -9 }, { t: 'in', s: -1 }, { t: 'in' }, { t: 'in', s: 0, my: 1 },
    { t: 'fire', d: [0, 1, 0] }, { t: 'fire', d: [0, -1, 0] }, { t: 'fire', d: [1e-300, 0, 0] }, { t: 'fire', d: [1e308, 1e308, 1e308] }, { t: 'fire', d: [1, 2] }, { t: 'fire', d: [null, 1, 1] }, { t: 'fire', d: { length: 3, every: 1 } },
    { t: 'act', a: 'weapon', v: -1 }, { t: 'act', a: 'weapon', v: 1e99 }, { t: 'act', a: 'weapon', v: 6 }, { t: 'act', a: 'weapon', v: 5 }, { t: 'act', a: 'toString' }, { t: 'act', a: 'constructor' }, { t: 'act', a: 'heal' }, { t: 'act', a: 'pickup' },
    { t: 'act', a: 'exit' }, { t: 'act', a: 'engine' }, { t: 'act', a: 'lights' }, { t: 'act', a: 'exit' }, { t: 'act', a: 'enter' }, { t: 'act', a: 'enter' },
    { t: 'color', c: 1.5 }, { t: 'color', c: -0 }, { t: 'color', c: '1' }, { t: 'ready', v: {} }, { t: 'bot', add: 1 }, { t: 'again' }, { t: 'start' }, { t: 'ping' }, { t: 'ping', c: 'x', r: -5 }, { t: 'ping', c: 1e400, r: 1e400 },
    { t: 'dbg', c: 'tp', a: 1e308, b: 0 }, { t: 'dbg', c: 'grow', a: 20 }, { t: 'dbg', c: 'hp', a: 1 }, { t: 'dbg', c: 'give' }, { t: 'create', name: 'x' }, { t: 'join', code: 5 }, { t: 'rejoin', code: {}, token: [] },
    { t: 'constructor' }, { t: '__proto__' }, { t: 'hasOwnProperty' }, { __proto__: { t: 'start' } },
  ];
  for (const m of msgs) b.send(m); for (const raw of ['{"t":"in","s":1e999}', '{"t":"fire","d":[1e999,0,0]}', '\u0000', '{}', '[{"t":"start"}]', '"start"', '{"t":"in","__proto__":{"my":1}}']) b.send(raw);
  await sleep(800);
  const h = await health(); const pb = mine(b); const pa = mine(a);
  console.log(`[edge] ${msgs.length + 7} edge messages from guest in-match: server ${h.ok ? 'alive' : 'DEAD ' + JSON.stringify(h)}; guest socket ${b.closed ?? 'open'}; guest h=${pb.h} hp=${pb.hp} pos=(${pb.x},${pb.z}) finite=${Number.isFinite(pb.x + pb.z + pb.yw)} vh=${pb.vh} weapon=${pb.w}; host unchanged=${pa.x === before.x && pa.hp === 100}; phase=${a.last('lobby').state.phase}`);
  for (const c of cs) c.ws.close();
}

if (sec === 'burst') {
  // A legitimate client whose connection stalls: the browser keeps queueing 30 inputs/s + 1 ping/s and TCP delivers them in one burst.
  for (const stall of [4, 7, 8, 10]) {
    const { cs } = await match(2); const [a, b] = cs; await sleep(300);
    let seq = 1; const n = Math.round(stall * 30) + stall; const parts = []; for (let i = 0; i < stall * 30; i++) parts.push(JSON.stringify({ t: 'in', s: seq++, mx: 0, my: 0, yw: 0, pt: 0, b: 0, th: 0.3, st: 0 })); for (let i = 0; i < stall; i++) parts.push(JSON.stringify({ t: 'ping', c: i, r: 50 }));
    for (const p of parts) b.ws.send(p);
    await sleep(700);
    console.log(`[burst] ${stall} s stall then ${n} queued messages delivered at once: guest socket ${b.closed ? 'CLOSED ' + b.closed : 'open'}`);
    for (const c of cs) c.ws.close(); await sleep(100);
  }
}

if (sec === 'twosock') {
  // rejoin from a second socket with the same token; the first socket object is still referenced by its handler closure
  const { code, cs } = await match(2); const [a, b] = cs; await sleep(300);
  const b2 = await client(); b2.send({ t: 'rejoin', code, token: b.me.token }); await until(() => b2.last('start')); await sleep(200);
  console.log(`[twosock] second socket rejoined with the same token: first socket closed=${b.closed} second got start=${!!b2.last('start')}`);
  for (const c of [...cs, b2]) c.ws.close();
}

if (sec === 'lobbyreload') {
  // page reload while in the LOBBY: client reconnects and sends rejoin with its stored token (main.tsx:26)
  const { code, cs } = await lobby(2); const [a, b] = cs; await sleep(200);
  b.ws.close(); await sleep(300); const b2 = await client(); b2.send({ t: 'rejoin', code, token: b.me.token }); const err = await until(() => b2.last('err'), 2000);
  const still = (await health()).lobbies;
  console.log(`[lobbyreload] guest reloads the page in the lobby -> rejoin answer: ${JSON.stringify(err)}; lobby still exists (lobbies=${still}), host sees ${a.last('lobby').state.players.length} player(s)`);
  for (const c of [a, b2]) c.ws.close();
}

if (sec === 'http') {
  const tries = [['GET /', '/'], ['GET /health', '/health'], ['HEAD-ish /maps/boise.json gzip', '/maps/boise.json'], ['/assets/x.js (missing)', '/assets/nope.js'], ['/..%2f..%2fpackage.json', '/..%2f..%2fpackage.json'], ['/%2e%2e/%2e%2e/package.json', '/%2e%2e/%2e%2e/package.json']];
  for (const [n, p] of tries) { const r = await fetch(HTTP + p, { headers: { 'accept-encoding': 'gzip' } }).catch((e) => ({ status: 'ERR ' + (e.cause?.code ?? e) })); const body = r.arrayBuffer ? (await r.arrayBuffer()).byteLength : 0; console.log(`[http] ${n}: ${r.status} ${r.headers?.get('content-type') ?? ''} enc=${r.headers?.get('content-encoding') ?? '-'} cache=${r.headers?.get('cache-control') ?? '-'} bytes=${body}`); }
}
process.exit(0);
