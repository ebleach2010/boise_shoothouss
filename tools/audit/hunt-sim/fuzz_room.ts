// Hostile-message fuzz straight into Room.handle (production settings: no debug hooks), then tick and look for NaN / exceptions.
import { world, mulberry32 } from './common.ts';
import { Room } from '/home/user/boise_shoothouss/server/src/rooms/room.ts';
const w = world(); const rnd = mulberry32(4242);
const fake = () => ({ readyState: 1, sent: 0, send() { this.sent++; }, close() { this.readyState = 3; } }) as any;
const junk = [Infinity, -Infinity, 1e308, -1e308, 1e-320, null, undefined, {}, [], [1, 2, 3], 'x', '__proto__', true, false, 2 ** 31, -(2 ** 31) - 1, 2 ** 53, 0.5, -0.5, 0, 1, -1, 7, 1e9, NaN];
const J = () => junk[Math.floor(rnd() * junk.length)];
const acts = ['reload', 'flash', 'enter', 'exit', 'engine', 'lights', 'pickup', 'heal', 'weapon', 'constructor', '__proto__', 'toString', '', 'sethp'];
let exceptions = 0, nan = 0; const firstErr: string[] = [];
for (let round = 0; round < 6; round++) {
  const room = new Room('TEST' + round, w, true, {}); const ms = [0, 1, 2, 3].map((i) => room.add(fake(), 'P' + i) as any);
  room.handle(ms[0], { t: 'start' } as any); const match = room.match!; const loopTimer = (room as any).timer; clearInterval(loopTimer); // we tick by hand
  for (let i = 0; i < 20000; i++) {
    const m = ms[Math.floor(rnd() * 4)]; const r = rnd(); let msg: any;
    if (r < 0.45) msg = { t: 'in', s: rnd() < 0.7 ? i : J(), mx: rnd() < 0.5 ? rnd() * 2 - 1 : J(), my: rnd() < 0.5 ? 1 : J(), yw: rnd() < 0.5 ? rnd() * 6 : J(), pt: J(), b: rnd() < 0.5 ? Math.floor(rnd() * 16) : J(), th: rnd() < 0.5 ? 1 : J(), st: J() };
    else if (r < 0.65) msg = { t: 'fire', d: rnd() < 0.5 ? [rnd() - 0.5, rnd() - 0.5, rnd() - 0.5] : rnd() < 0.5 ? [J(), J(), J()] : J() };
    else if (r < 0.9) msg = { t: 'act', a: rnd() < 0.8 ? acts[Math.floor(rnd() * acts.length)] : J(), v: J() };
    else if (r < 0.93) msg = { t: 'dbg', c: ['tp', 'grow', 'give', 'hp'][Math.floor(rnd() * 4)], a: J(), b: J() };
    else if (r < 0.96) msg = { t: 'ping', c: J(), r: J() };
    else msg = { t: ['ready', 'color', 'bot', 'again', 'kill', 'win', 'ev'][Math.floor(rnd() * 7)], v: J(), c: J(), add: J() };
    try { room.handle(m, msg); if (i % 3 === 0) match.tick(); } catch (e) { exceptions++; if (firstErr.length < 3) firstErr.push(`${(e as Error).message} on ${JSON.stringify(msg)}`); }
    if (i % 50 === 0) { const s = JSON.stringify(match.snapshot()); if (s.includes('null')) { nan++; if (firstErr.length < 3) firstErr.push('non-finite value in snapshot: ' + s.slice(0, 200)); } }
  }
  const dbgUsed = [...match.players.values()].some((p) => p.kills > 0 && p.lifetimeKills === 0);
  console.log(`round ${round}: 20000 hostile messages, match time ${match.time.toFixed(0)} s, phase=${room.phase}, debug commands honoured without DEBUG_HOOKS=${dbgUsed}`); room.stop();
}
console.log(`exceptions thrown: ${exceptions}; snapshots containing NaN/Infinity: ${nan}`); for (const s of firstErr) console.log('  ', s);
process.exit(0);
