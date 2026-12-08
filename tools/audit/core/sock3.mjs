import { createRequire } from 'node:module';
const WebSocket = createRequire('/home/user/boise_shoothouss/server/package.json')('ws');
const URL_ = process.env.SERVER_URL;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const client = () => new Promise((res, rej) => { const ws = new WebSocket(URL_); const c = { ws, msgs: [], evs: [], closed: null, send: (m) => ws.send(JSON.stringify(m)), last: (t) => c.msgs.filter((m) => m.t === t).at(-1) }; ws.on('message', (d) => { const m = JSON.parse(d.toString()); if (m.t === 'snap') { c.snap = m; return; } if (m.t === 'ev') c.evs.push(m.e); c.msgs.push(m); }); ws.on('close', (code) => { c.closed = code; }); ws.on('open', () => res(c)); ws.on('error', rej); });
// (b) socket drop while still in the LOBBY phase: seat is freed at once, token is useless
const h = await client(); h.send({ t: 'create', name: 'H' }); await sleep(250); const jh = h.last('joined');
const g = await client(); g.send({ t: 'join', code: jh.code, name: 'G' }); await sleep(250); const jg = g.last('joined');
g.ws.close(); await sleep(300);
console.log('B1 guest socket drops in lobby -> roster:', h.last('lobby').state.players.map((p) => p.name));
const g2 = await client(); g2.send({ t: 'rejoin', code: jh.code, token: jg.token }); await sleep(300);
console.log('B2 rejoin with the lobby-phase token:', g2.last('err') ?? g2.last('joined'));
g2.send({ t: 'join', code: jh.code, name: 'G' }); await sleep(250); const jg2 = g2.last('joined');
console.log('B3 can simply join again by code:', !!jg2, 'new id', jg2?.you);
// (c) host leaves mid-match
h.send({ t: 'start' }); await sleep(800);
h.send({ t: 'leave' }); await sleep(400);
const st = g2.last('lobby').state;
console.log('C1 host left mid-match -> host id now', st.host, '(guest id', jg2.you + ')', 'phase', st.phase, 'roster', st.players.map((p) => p.name), 'players in snapshot', g2.snap.p.length);
// the taxi of the player who left
console.log('C2 vehicles after host left (driver -1 = empty, still in the world):', g2.snap.v.map((v) => v.dr));
await sleep(500);
console.log('C3 win event for the last player standing?', g2.evs.some((e) => e.k === 'win'));
g2.send({ t: 'lobby' }); await sleep(300); console.log('C4 new host can return to lobby:', g2.last('lobby').state.phase);
g2.ws.close(); h.ws.close(); process.exit(0);
