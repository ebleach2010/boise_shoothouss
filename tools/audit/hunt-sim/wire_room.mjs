// Wire-level lobby/room probes against a RUNNING server (default ws://localhost:2641/ws).
import { createRequire } from 'node:module';
const WebSocket = createRequire('/home/user/boise_shoothouss/server/package.json')('ws');
const URL_ = process.env.SERVER_URL ?? 'ws://localhost:2641/ws';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const client = () => new Promise((res, rej) => { const ws = new WebSocket(URL_); const c = { ws, msgs: [], send: (m) => ws.readyState === 1 && ws.send(JSON.stringify(m)), last: (t) => c.msgs.filter((m) => m.t === t).at(-1) };
  ws.on('message', (d) => c.msgs.push(JSON.parse(d.toString()))); ws.on('open', () => res(c)); ws.on('error', rej); });
const until = async (f, ms = 5000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = f(); if (v) return v; await sleep(20); } return null; };
const lobby = (c) => c.last('lobby').state;
const fmt = (s) => `phase=${s.phase} host=${s.host} players=[${s.players.map((p) => `${p.name}#${p.id}${p.connected ? '' : '(DISCONNECTED)'}${p.ready ? '' : '(not ready)'}`).join(', ')}]`;

const host = await client(); host.send({ t: 'create', name: 'Host' }); const j = await until(() => host.last('joined'));
const g1 = await client(); g1.send({ t: 'join', code: j.code, name: 'Dropper' }); await until(() => g1.last('joined'));
// A. ready is not enforced
host.send({ t: 'start' }); const started = await until(() => host.last('start'), 3000);
console.log(`A. host pressed start while the guest was NOT ready: match started=${!!started}  (${fmt(lobby(host))})`);
// B. guest's socket drops (no 'leave'), host returns everyone to the lobby inside the 45 s grace window
await sleep(500); g1.ws.terminate(); await until(() => lobby(host).players.some((p) => !p.connected));
host.send({ t: 'lobby' }); await until(() => lobby(host).phase === 'lobby'); console.log(`B. guest dropped mid-match, host returned to lobby: ${fmt(lobby(host))}`);
console.log('   waiting 50 s (reconnect grace is 45 s)...'); await sleep(50000);
console.log(`   50 s later the lobby still lists: ${fmt(lobby(host))}`);
const n1 = await client(); n1.send({ t: 'join', code: j.code, name: 'New1' }); await until(() => n1.last('joined') || n1.last('err'));
const n2 = await client(); n2.send({ t: 'join', code: j.code, name: 'New2' }); await until(() => n2.last('joined') || n2.last('err'));
const n3 = await client(); n3.send({ t: 'join', code: j.code, name: 'New3' }); const r3 = await until(() => n3.last('joined') || n3.last('err'));
console.log(`   three new players try to join a lobby that has ONE connected human: New1=${n1.last('joined') ? 'joined' : n1.last('err').code} New2=${n2.last('joined') ? 'joined' : n2.last('err').code} New3=${r3.t === 'joined' ? 'joined' : 'REJECTED: ' + r3.code + ' "' + r3.msg + '"'}`);
console.log(`   lobby now: ${fmt(lobby(host))}`);
// C. start: is the ghost put into the match?
host.msgs.length = 0; host.send({ t: 'start' }); const st2 = await until(() => host.last('start')); await sleep(700);
const snap = host.last('snap'); console.log(`C. next match started with roster of ${st2.players.length} (${st2.players.map((p) => p.name + (p.connected ? '' : '(DISCONNECTED)')).join(', ')}); first snapshots carry ${snap.p.length} players, ${snap.v.length} taxis; lobby: ${fmt(lobby(host))}`);
// D. host drops during the match: can anyone else control the room?
host.ws.terminate(); await sleep(600); n1.send({ t: 'lobby' }); await sleep(400); console.log(`D. host dropped mid-match; another player asks to return to lobby: ${fmt(lobby(n1))}`);
for (const c of [n1, n2, n3]) c.ws.close(); process.exit(0);
