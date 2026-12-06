// Wire-level test against a RUNNING server: four real WebSocket clients fill a lobby, a fifth is turned away,
// junk and oversized messages are survived, and all four receive the same authoritative match.
// Usage: node tools/e2e/protocol.mjs   (server on SERVER_URL, default ws://localhost:2567/ws)
import { createRequire } from 'node:module';
const WebSocket = createRequire(new URL('../../server/package.json', import.meta.url))('ws');
const URL_ = process.env.SERVER_URL ?? 'ws://localhost:2567/ws';
let pass = 0, fail = 0; const check = (n, ok, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${extra ? '  ' + extra : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const client = (headers = {}) => new Promise((res, rej) => { const ws = new WebSocket(URL_, { headers }); const c = { ws, msgs: [], closed: null, send: (m) => ws.send(typeof m === 'string' ? m : JSON.stringify(m)), last: (t) => c.msgs.filter((m) => m.t === t).at(-1) };
  ws.on('message', (d) => c.msgs.push(JSON.parse(d.toString()))); ws.on('close', (code) => { c.closed = code; }); ws.on('open', () => res(c)); ws.on('error', rej); });
const until = async (f, ms = 4000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = f(); if (v) return v; await sleep(25); } return null; };

const host = await client(); host.send({ t: 'create', name: 'One' }); const j = await until(() => host.last('joined'));
check('server issues a six-character code', !!j && /^[A-HJ-NP-Z2-9]{6}$/.test(j.code), j?.code);
const others = []; for (const n of ['Two', 'Three', 'Four']) { const c = await client(); c.send({ t: 'join', code: j.code, name: n }); await until(() => c.last('joined')); others.push(c); }
check('four players are in the lobby', (await until(() => host.last('lobby')?.state.players.length === 4)) === true);
const fifth = await client(); fifth.send({ t: 'join', code: j.code, name: 'Five' }); check('a fifth player is rejected as full', (await until(() => fifth.last('err')))?.code === 'full');
const lost = await client(); lost.send({ t: 'join', code: 'ZZZZZZ', name: 'x' }); check('a wrong code is rejected', (await until(() => lost.last('err')))?.code === 'not_found');

others[0].send({ t: 'start' }); await sleep(200); check('a guest cannot start the match', !host.last('start'));
// hostile input: junk, wrong types, absurd numbers. None of it may crash the server or move anyone.
for (const junk of ['not json', '{"t":5}', '[]', 'null', '{"t":"in","s":"x","mx":1e308,"my":null,"yw":{},"pt":[],"b":-1,"th":"NaN","st":9e99}', '{"t":"fire","d":"boom"}', '{"t":"act","a":"__proto__"}', '{"t":"color","c":999}', '{"t":"dbg","c":"grow","a":20}']) others[1].send(junk);
const big = await client(); big.send(JSON.stringify({ t: 'create', name: 'x'.repeat(5000) })); check('an oversized message closes that socket only', (await until(() => big.closed)) === 1009);
const flood = await client(); for (let i = 0; i < 400; i++) flood.send({ t: 'ping', c: i }); check('a flooding socket is cut off', (await until(() => flood.closed)) === 1008);

for (const c of others) c.send({ t: 'ready', v: true }); host.send({ t: 'start' });
const all = [host, ...others]; check('all four receive the match start', (await until(() => all.every((c) => c.last('start')), 8000)) === true);
await sleep(600);
const snaps = all.map((c) => c.last('snap')); check('all four receive snapshots with four players', snaps.every((s) => s && s.p.length === 4));
const st = host.last('start'); check('match start carries the win height, tallest building and the pickup table', st.winHeight === st.tallest * 4 && st.pickups.length > 0, `win ${st.winHeight} m = 4 x ${st.tallestName} (${st.tallest} m), ${st.pickups.length} pickups`);
// a client claims to be at the far side of the map and to have won; the server must ignore both
const before = host.last('snap').p.find((p) => p.i === j.you);
host.send({ t: 'in', s: 1, mx: 0, my: 0, yw: 0, pt: 0, b: 0, th: 0, st: 0, x: 900, z: 900, h: 9999 }); host.send({ t: 'win' }); host.send({ t: 'kill', target: 1 }); await sleep(400);
const after = host.last('snap').p.find((p) => p.i === j.you);
check('forged position / kill / win fields are ignored', Math.hypot(after.x - before.x, after.z - before.z) < 1 && after.k === before.k && !host.msgs.some((m) => m.t === 'ev' && m.e.k === 'win'));
const hlth = await fetch(URL_.replace('ws', 'http').replace('/ws', '/health')).then((r) => r.json()); check('health endpoint reports the lobby', hlth.ok && hlth.lobbies >= 1);
for (const c of [...all, fifth, lost]) c.ws.close();
console.log(`\n${pass}/${pass + fail} checks passed`); process.exit(fail ? 1 : 0);
