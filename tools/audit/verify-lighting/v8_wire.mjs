// Skeptic probe 8 (no browser): two raw WebSocket clients against the live server on :2625.
// (1) is the flashlight strobe exploit reachable over the real wire protocol? (2) what does a client receive about an enemy it cannot possibly see?
import { wsClient, sleep } from './lib.mjs';
const A = await wsClient(), B = await wsClient(); const out = {};
A.send({ t: 'create', name: 'WireA' }); for (let i = 0; i < 100 && !A.last('joined'); i++) await sleep(20); const code = A.last('joined').code;
B.send({ t: 'join', code, name: 'WireB' }); for (let i = 0; i < 100 && B.you < 0; i++) await sleep(20);
B.send({ t: 'ready', v: true }); await sleep(200); A.send({ t: 'start' }); for (let i = 0; i < 200 && !A.lastSnap; i++) await sleep(20); await sleep(300);
const me = (c) => c.lastSnap.p.find((p) => p.i === c.you); const other = (c) => c.lastSnap.p.find((p) => p.i !== c.you);
// both on foot, 1 m apart on an open street
A.send({ t: 'dbg', c: 'tp', a: 216.189, b: -89.545 }); B.send({ t: 'dbg', c: 'tp', a: 217.189, b: -89.545 }); await sleep(400);
const aimAB = () => { const a = me(A), b = other(A); const dx = b.x - a.x, dy = b.h * 0.5 - a.h * 0.62, dz = b.z - a.z; const d = Math.hypot(dx, dy, dz); return [dx / d, dy / d, dz / d]; };
const dmgEvents = (c, from) => c.msgs.slice(from).filter((m) => m.t === 'ev' && m.e.k === 'dmg').map((m) => m.e);
// control: plain pistol shot
let n0 = B.msgs.length; A.send({ t: 'fire', d: aimAB() }); await sleep(500); const plain = dmgEvents(B, n0);
// strobe: flash-on, fire, flash-off sent back to back; record every snapshot B receives meanwhile
const flagSeen = []; const snapsBefore = B.snaps; const onMsg = (d) => { const m = JSON.parse(d.toString()); if (m.t === 'snap') flagSeen.push(!!(m.p.find((p) => p.i === A.you).f & 2)); }; B.ws.on('message', onMsg);
const strobe = [];
for (let i = 0; i < 3; i++) { n0 = B.msgs.length; A.send({ t: 'act', a: 'flash' }); A.send({ t: 'fire', d: aimAB() }); A.send({ t: 'act', a: 'flash' }); await sleep(450); strobe.push(...dmgEvents(B, n0)); }
// B shoots back at the strober
n0 = A.msgs.length; const aimBA = (() => { const b = me(B), a = other(B); const dx = a.x - b.x, dy = a.h * 0.5 - b.h * 0.62, dz = a.z - b.z; const d = Math.hypot(dx, dy, dz); return [dx / d, dy / d, dz / d]; })(); B.send({ t: 'fire', d: aimBA }); await sleep(450); const back = dmgEvents(A, n0);
B.ws.off('message', onMsg);
out.strobeOverTheWire = { plainPistolDamage: plain.map((e) => e.a), strobedPistolDamage: strobe.map((e) => e.a), returnFireDamageToStrober: back.map((e) => e.a), snapshotsBReceived: flagSeen.length, snapshotsShowingAsLightOn: flagSeen.filter(Boolean).length, lightsSoundEventsBroadcast: B.msgs.filter((m) => m.t === 'ev' && m.e.k === 'snd' && m.e.s === 'lights').length };
console.log('strobeOverTheWire', JSON.stringify(out.strobeOverTheWire));
// (2) interest management: opposite ends of the map (about 3 km apart, hundreds of buildings between)
A.send({ t: 'dbg', c: 'tp', a: -1450, b: 20 }); B.send({ t: 'dbg', c: 'tp', a: 1450, b: -20 }); await sleep(600);
const ta = me(A), sb = other(B); n0 = B.msgs.length; A.send({ t: 'fire', d: [0, 0, 1] }); await sleep(300);
const shotEv = B.msgs.slice(n0).find((m) => m.t === 'ev' && m.e.k === 'shot');
out.interest = { separationM: +Math.hypot(ta.x - me(B).x, ta.z - me(B).z).toFixed(0), aTrue: [ta.x, ta.z], aAsSentToB: [sb.x, sb.z], fieldsSentAboutEnemy: Object.keys(sb), enemyHpAmmoSentToB: { hp: sb.hp, mg: sb.mg, rs: sb.rs, inv: sb.inv, hk: sb.hk, gr: sb.gr }, shotEventSentToB: shotEv ? shotEv.e : null, snapshotBytes: Math.round(B.bytes / B.snaps), snapshotsPerSec: null };
const s0 = B.snaps; await sleep(2000); out.interest.snapshotsPerSec = (B.snaps - s0) / 2;
console.log('interest', JSON.stringify(out.interest));
import('node:fs').then((fs) => fs.writeFileSync('/tmp/claude-0/s/403591834359/scratchpad/audit/verify-lighting/out/v8-wire.json', JSON.stringify(out, null, 1)));
A.close(); B.close(); await sleep(200); console.log('done'); process.exit(0);
