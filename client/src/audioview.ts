/**
 * Sound check page (client/audio.html, development only): every catalogue sound on a button, the continuous voices on
 * sliders, all through the real engine. Also exposes window.__audio, which tools/audio/render.mjs drives to render
 * everything offline and measure it.
 */
import { audio, SOUNDS, SOUND_NAMES, LOOPS, type SoundName, type VehicleSound, type HeliSound, type HumKind, type Category } from './audio/Audio';
import { renderOneShot, renderSweep, renderCost, renderPileup, poolTest, floodTest, voiceTest, safetyTest, hostileRender, allocTest, SWEEPS, COSTS, type Rendered } from './audio/offline';

const app = document.getElementById('app')!;
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, parent: HTMLElement, text = '', cls = '') => { const e = document.createElement(tag); if (text) e.textContent = text; if (cls) e.className = cls; parent.appendChild(e); return e; };
/** a labelled slider; returns a getter */
function slider(parent: HTMLElement, name: string, min: number, max: number, value: number, fmt: (v: number) => string = (v) => v.toFixed(2), log = false) {
  const l = el('label', parent, name), i = el('input', l), o = el('output', l); i.type = 'range'; i.min = '0'; i.max = '1000';
  const from = (p: number) => (log ? min * Math.pow(max / min, p) : min + (max - min) * p), to = (v: number) => (log ? Math.log(v / min) / Math.log(max / min) : (v - min) / (max - min));
  i.value = String(Math.round(to(value) * 1000)); const get = () => from(Number(i.value) / 1000), show = () => { o.textContent = fmt(get()); }; i.addEventListener('input', show); show(); return get;
}
function check(parent: HTMLElement, name: string, on = false) { const l = el('label', parent), i = el('input', l); i.type = 'checkbox'; i.checked = on; l.append(name); return () => i.checked; }
function toggle(parent: HTMLElement, name: string) { const b = el('button', parent, name); let on = false; b.addEventListener('click', () => { on = !on; b.classList.toggle('on', on); }); return () => on; }

el('h1', app, 'Sound check');
el('p', app, 'Every sound in the game, made in code. Click a name to hear it where the sliders put it.');
const bar = el('div', app, '', 'bar');
const dist = slider(bar, 'Distance', 0.5, 1000, 2, (v) => `${v < 10 ? v.toFixed(1) : v.toFixed(0)} m`, true);
const height = slider(bar, 'Height', 0.1524, 312, 1.7, (v) => `${v < 10 ? v.toFixed(2) : v.toFixed(0)} m`, true);
const strength = slider(bar, 'Strength', 0, 1, 0.6);
const side = slider(bar, 'Left / right', -1, 1, 0);
const occluded = check(bar, 'Behind a wall'), delayOn = check(bar, 'Sound takes time to arrive', true);
const meter = el('span', bar, '', ''); meter.id = 'meter';
const where = () => { const d = dist(), s = side(); return { x: d * s, y: 1.6, z: -d * Math.sqrt(1 - s * s) }; };

// ---- one-shots
const GROUPS: [string, (n: SoundName, c: Category) => boolean][] = [
  ['Weapons', (n) => /^(shot|explosion|destruction|impact|blade|reload|knife|weapon)/.test(n)],
  ['Bodies', (n) => /^(footstep|body|trip|dodge|cloth|cough|bandage|blood)/.test(n)],
  ['Drink and smoke', (n) => /^(can|gulp|burp|lighter|cig)/.test(n)],
  ['Shops, loot, deployables', (n) => /^(cash|purchase|shop|crate|growth|overshield|deploy|sprint)/.test(n)],
  ['Vehicles', (n, c) => c === 'vehicles' || /^(door|ignition)/.test(n)],
  ['Interface and your own body', (_n, c) => c === 'ui'],
];
const placed = new Set<SoundName>(); let last = 0;
for (const [title, pick] of GROUPS) {
  el('h2', app, title); const g = el('div', app, '', 'grid');
  for (const n of SOUND_NAMES) {
    const d = SOUNDS[n]; if (placed.has(n) || !pick(n, d.category)) continue; placed.add(n);
    const b = el('button', g, n); el('small', b, `${d.radius ? `${d.radius} m` : 'not in the world'} · ${d.durationS} s · rank ${d.priority}`);
    b.addEventListener('click', () => { audio.unlock(); audio.propagation = delayOn(); last = audio.play(n, { ...where(), scale: height() / 1.7, strength: strength(), occluded: occluded(), rate: n === 'heartbeat' ? bpm() : 0 }); });
  }
}
el('h2', app, 'Cut off'); const cutRow = el('div', app, '', 'grid');
el('button', cutRow, 'Stop the last sound').addEventListener('click', () => audio.stop(last));

// ---- continuous voices
el('h2', app, 'Continuous');
el('p', app, 'Switch one on, then move its sliders. Distance and left / right above place it.');
const pv = el('div', app, '', 'panel'); el('b', pv, 'Car or motorcycle');
const vOn = toggle(pv, 'Run'), vMoto = check(pv, 'Motorcycle'), vEngine = check(pv, 'Engine on', true), vOwn = check(pv, 'I am inside');
const vRpm = slider(pv, 'Revs', 0, 1, 0), vThr = slider(pv, 'Throttle', 0, 1, 0), vLoad = slider(pv, 'Load', 0, 1, 0.2), vSlip = slider(pv, 'Tyre slip', 0, 1, 0), vRum = slider(pv, 'Gravel / kerb', 0, 1, 0), vSpeed = slider(pv, 'Speed', 0, 54, 0, (v) => `${v.toFixed(0)} m/s`);
const p1 = el('div', app, '', 'panel'); el('b', p1, 'Taxi by speed only');
const sOn = toggle(p1, 'Run'), sSpeed = slider(p1, 'Speed', 0, 54, 0, (v) => `${v.toFixed(1)} m/s`), sEngine = check(p1, 'Engine on', true);
const ph = el('div', app, '', 'panel'); el('b', ph, 'Helicopter');
const hOn = toggle(ph, 'Run'), hSpool = slider(ph, 'Rotor speed', 0, 1, 0), hLoad = slider(ph, 'Collective', 0, 1, 0.3), hBank = slider(ph, 'Bank', 0, 1, 0), hCabin = slider(ph, 'Outside / cabin', 0, 1, 0), hOwn = check(ph, 'I am inside'), hWarn = check(ph, 'Low rotor warning');
const pe = el('div', app, '', 'panel'); el('b', pe, 'Hums');
for (const k of ['neonBuzz', 'lampHum', 'fridgeHum', 'barMurmur'] as HumKind[]) el('button', pe, `Add ${k}`).addEventListener('click', () => { audio.unlock(); const w = where(); audio.addEmitter(k, w.x, w.y, w.z); });
el('button', pe, 'Remove all').addEventListener('click', () => audio.clearEmitters());
const ps = el('div', app, '', 'panel'); el('b', ps, 'Your state');
const drunk = slider(ps, 'Drunk', 0, 1, 0), muffle = slider(ps, 'Muffled', 0, 1, 0), beatOn = toggle(ps, 'Heartbeat'), bpm = slider(ps, 'Beats per minute', 40, 180, 80, (v) => v.toFixed(0)), coughOn = toggle(ps, 'Smoker cough');

const veh: VehicleSound = { kind: 'car', x: 0, y: 0.8, z: -6, rpm: 0, load: 0, throttle: 0, slip: 0, rumble: 0, speed: 0, on: true, radius: 400, own: false };
const hel: HeliSound = { x: 0, y: 1.6, z: 0, spool: 0, load: 0, bank: 0, cabin: 0, lowRotor: false, radius: 0, own: false };
let shown = 0;
function frame(now: number) {
  requestAnimationFrame(frame); audio.setListener(0, 1.6, 0, 1, 0); const w = where();
  if (vOn()) { veh.kind = vMoto() ? 'moto' : 'car'; veh.x = w.x; veh.z = w.z; veh.rpm = vRpm(); veh.throttle = vThr(); veh.load = vLoad(); veh.slip = vSlip(); veh.rumble = vRum(); veh.speed = vSpeed(); veh.on = vEngine(); veh.own = vOwn(); audio.vehicle(veh.kind === 'moto' ? 2 : 1, veh); }
  if (sOn()) audio.engine(3, w.x, 0.8, w.z, sSpeed(), sEngine(), 400, false);
  if (hOn()) { hel.x = w.x; hel.z = w.z; hel.spool = hSpool(); hel.load = hLoad(); hel.bank = hBank(); hel.cabin = hCabin(); hel.own = hOwn(); hel.lowRotor = hWarn(); audio.heli(1, hel); }
  audio.drunk(drunk()); audio.muffle(muffle()); audio.heartbeat(beatOn() ? bpm() : 0); if (coughOn()) audio.coughing(1, w.x, w.y, w.z, height() / 1.7);
  if (now - shown > 250) { shown = now; const d = audio.debug(); meter.textContent = audio.ctx ? `${d.voices} voices · ${d.pending} on the way · ${d.engines} engines · ${d.helis} helicopters · ${d.emittersPlaying}/${d.emitters} hums · compressor ${d.reduction.toFixed(1)} dB` : 'Click to start audio'; }
}
requestAnimationFrame(frame);
window.addEventListener('pointerdown', () => audio.unlock(), { passive: true });

// ---- for tools/audio/render.mjs: renders come back as base64 float32 (left then right)
const b64 = (f: Float32Array) => { const u = new Uint8Array(f.buffer, f.byteOffset, f.byteLength); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
const pack = (r: Rendered) => ({ sr: r.sr, seconds: r.seconds, wallMs: r.wallMs, pre: r.pre, red: r.red, l: b64(r.l), r: b64(r.r) });
const api = {
  sounds: SOUNDS, loops: LOOPS, sweeps: Object.fromEntries(Object.entries(SWEEPS).map(([k, v]) => [k, { seconds: v.seconds, note: v.note, fft: v.fft ?? 0, limit: v.limit ?? {} }])), costs: Object.keys(COSTS),
  oneShot: async (n: SoundName, o?: Parameters<typeof renderOneShot>[1]) => pack(await renderOneShot(n, o)),
  sweep: async (n: string) => pack(await renderSweep(n)),
  pileup: async (n?: number) => { const r = await renderPileup(n); return { ...pack(r), voices: r.voices, started: r.started }; },
  cost: renderCost, poolTest, floodTest, voiceTest, safetyTest, hostileRender, allocTest,
};
(window as unknown as { __audio: typeof api }).__audio = api;
