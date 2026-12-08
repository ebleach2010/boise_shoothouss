import { createRequire } from 'node:module';
const WebSocket = createRequire('/home/user/boise_shoothouss/server/package.json')('ws');
const URL_ = process.env.SERVER_URL;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const client = () => new Promise((res, rej) => { const ws = new WebSocket(URL_); const c = { ws, msgs: [], evs: [], send: (m) => ws.send(JSON.stringify(m)), last: (t) => c.msgs.filter((m) => m.t === t).at(-1) }; ws.on('message', (d) => { const m = JSON.parse(d.toString()); if (m.t === 'snap') { c.snap = m; return; } if (m.t === 'ev') c.evs.push(m.e); c.msgs.push(m); }); ws.on('open', () => res(c)); ws.on('error', rej); });
const h = await client(); h.send({ t: 'create', name: 'H' }); await sleep(300);
console.log('dev default allowBots:', h.last('lobby').state.allowBots);
for (let i = 0; i < 4; i++) { h.send({ t: 'bot', add: true }); await sleep(150); }
console.log('roster:', h.last('lobby').state.players.map((p) => ({ name: p.name, bot: p.bot, ready: p.ready })), 'err:', h.last('err'));
const g = await client(); g.send({ t: 'join', code: h.last('joined').code, name: 'G' }); await sleep(300);
console.log('human joining a lobby filled with bots:', g.last('err') ?? g.last('joined'));
g.send({ t: 'bot', add: true }); await sleep(200);
h.send({ t: 'start' }); await sleep(1000);
console.log('started with 1 human + 3 bots:', !!h.last('start'), 'snapshot bot flags:', h.snap.p.map((p) => !!(p.f & 128)), 'bot vehicle state (bots leave the taxi immediately):', h.snap.p.map((p) => p.vh));
// put everyone together and let the bots fight for 40 s
h.send({ t: 'dbg', c: 'tp', a: -300, b: -223 });
await sleep(40000);
console.log('after 40 s: positions', h.snap.p.map((p) => [Math.round(p.x), Math.round(p.z), p.k, p.lk, p.d]), 'kill events', h.evs.filter((e) => e.k === 'kill').length);
h.ws.close(); g.ws.close(); process.exit(0);
