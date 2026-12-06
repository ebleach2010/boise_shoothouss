// Proof without ears. Renders every sound of the game offline, in headless Chromium, through the SAME code the game
// runs (client/src/audio via client/audio.html -> window.__audio, an OfflineAudioContext with the real mixer, compressor
// and limiter, all volumes at 1), then measures each one and fails loudly if it is silent, contains NaN, is not as long
// as the catalogue says, is too loud for its rank IN FRONT of the compressor (after the limiter everything peaks under
// 0.98, so nothing can be judged there), leans on the compressor, or has drifted from tools/audio/reference.json (level,
// length, where its energy sits, how noisy it is, how many bursts). A sound turned into a beep or into plain noise, or
// made four times louder, fails here. For every sound: a WAV, a row in a spectrogram contact sheet, a row in the stats.
// Also: vehicles alone against the compressor, a footstep 3 m away, the guns told apart, a 30-voice pile-up, the voice
// pool (cap, stealing, streams, far fire against near steps), the continuous voices on a slow machine and at match end,
// hostile arguments to every call, what the per-frame calls allocate (with controls), and render cost.
//   node tools/audio/render.mjs <outDir> [--only name,name,:section] [--update-reference] [--port 5322] [--url http://localhost:5322]
//   node tools/audio/render.mjs <outDir> --self-test     (about half a minute)
//   npx vitest run --config tools/audio/vitest.config.ts  (the arithmetic and the real mixer on a fake context, no browser)
// --only takes sound and sweep names and these sections: :size :strength :range :hear :pileup :pool :flood :voices :safety :alloc :cost
// --update-reference rewrites reference.json from this run. Do that on purpose, after a retune, and commit the file.
// --self-test checks the checks: it breaks the library on purpose, one way at a time (MUTATIONS below: a sound far too loud,
// a sound replaced by a beep or by noise, a silent one, vehicles let loose on the compressor, ...), and fails unless this
// tool then fails for the right reason every time. Nothing on disk is changed: the breakage is applied in the page.
// Serves client/ itself on --port for the length of the run (the project's own vite config, with file watching off so
// that somebody saving a file elsewhere in the tree cannot reload the page in the middle of a measurement). With --url
// it uses a dev server that is already running instead.
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
const { chromium } = createRequire(import.meta.url)('playwright');

const argv = process.argv.slice(2), flag = (k, d) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : d; };
const out = argv.find((a, i) => !a.startsWith('--') && !(argv[i - 1] ?? '').startsWith('--')) ?? 'test-results/audio';
const PORT = Number(flag('port', '5322')), URL_ = flag('url', process.env.AUDIO_URL ?? `http://localhost:${PORT}`), ownServer = !flag('url', process.env.AUDIO_URL), only = (flag('only', '') || '').split(',').filter(Boolean);
const REF_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'reference.json'), updateRef = argv.includes('--update-reference');
const reference = fs.existsSync(REF_FILE) ? JSON.parse(fs.readFileSync(REF_FILE, 'utf8')) : {};
fs.mkdirSync(path.join(out, 'wav'), { recursive: true });

/**
 * Deliberate breakages for --self-test. `apply` runs in the page and changes the loaded modules (the catalogue and the
 * recipe table are plain objects); `only` is what to render; `expect` must appear among the failures.
 */
const MUTATIONS = {
  explosionLoud: { what: 'explosion level 1.2 -> 38', only: 'explosion', expect: 'explosion: linear peak', apply: async () => { (await import('/src/audio/catalogue.ts')).SOUNDS.explosion.gain = 38; } },
  sniperLoud: { what: 'sniper shot 12 dB up', only: 'shotSniper', expect: 'shotSniper: linear peak', apply: async () => { (await import('/src/audio/catalogue.ts')).SOUNDS.shotSniper.gain = 3.6; } },
  coughBeep: { what: 'cough replaced by a bare 1 kHz sine', only: 'cough', expect: 'cough: matches the reference', apply: async () => { const R = await import('/src/audio/oneshots.ts'), S = await import('/src/audio/synth.ts'); R.RECIPES.cough = (k) => S.tone(k, 0, 0.18, 'sine', 1000, 1000, 0.5); } },
  burpNoise: { what: 'burp replaced by plain noise', only: 'burp', expect: 'burp: matches the reference', apply: async () => { const R = await import('/src/audio/oneshots.ts'), S = await import('/src/audio/synth.ts'); R.RECIPES.burp = (k) => S.hit(k, 0, 0.39, 'highpass', 30, 30, 0.3, 0.7); } },
  clickSilent: { what: 'uiClick makes no sound', only: 'uiClick', expect: 'uiClick: not silent', apply: async () => { (await import('/src/audio/oneshots.ts')).RECIPES.uiClick = () => {}; } },
  doorLong: { what: 'door slam rings on for half a second', only: 'door', expect: 'door: duration within 20% of catalogue', apply: async () => { const R = await import('/src/audio/oneshots.ts'), S = await import('/src/audio/synth.ts'), was = R.RECIPES.door; R.RECIPES.door = (k) => { was(k); S.tone(k, 0, 0.5, 'sine', 90, 60, 0.3); }; } },
  vehiclesLoose: { what: 'engines and rotors three times louder and past their ceiling (as before the fix)', only: 'carPlusHeli', expect: 'carPlusHeli: compressor within', apply: async () => { const A = await import('/src/audio/Audio.ts'), was = A.GameAudio.prototype.attach; A.GameAudio.prototype.attach = function (ctx, o) { was.call(this, ctx, o); this.loops.disconnect(); this.loops.gain.value = 3; this.loops.connect(this.buses[1]); }; } },
  footstepFaint: { what: 'footstep level 0.7 -> 0.2', only: ':hear', expect: 'footstep@3m:', apply: async () => { (await import('/src/audio/catalogue.ts')).SOUNDS.footstep.gain = 0.2; } },
  pistolIsSmg: { what: 'pistol given the submachine gun recipe', only: 'shotPistol,shotSmg', expect: 'shotPistol and shotSmg are too alike', apply: async () => { const R = await import('/src/audio/oneshots.ts'); R.RECIPES.shotPistol = R.RECIPES.shotSmg; } },
  thudNoKnock: { what: 'body fall with everything above 200 Hz taken out', only: 'bodyThud', expect: 'bodyThud: ', apply: async () => { const R = await import('/src/audio/oneshots.ts'), S = await import('/src/audio/synth.ts'); R.RECIPES.bodyThud = (k) => S.tone(k, 0, 0.2, 'sine', 90, 44, 0.8, 0.02); } },
};
const mutate = flag('mutate', '');
if (mutate && (!MUTATIONS[mutate] || updateRef)) { console.error(mutate && !MUTATIONS[mutate] ? `no such mutation: ${mutate}. Known: ${Object.keys(MUTATIONS).join(', ')}` : 'a broken library must not become the reference'); process.exit(2); }

// ---------------------------------------------------------------- analysis (plain JS, no dependencies)
const f32 = (b64) => new Float32Array(new Uint8Array(Buffer.from(b64, 'base64')).buffer);
const dB = (v) => (v > 0 ? 20 * Math.log10(v) : -Infinity);
function fft(re, im) { // in place, length = power of two
  const n = re.length; for (let i = 1, j = 0; i < n; i++) { let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let len = 2; len <= n; len <<= 1) { const ang = (-2 * Math.PI) / len, wr = Math.cos(ang), wi = Math.sin(ang); for (let i = 0; i < n; i += len) { let cr = 1, ci = 0; for (let k = 0; k < len / 2; k++) { const a = i + k, b = a + len / 2, xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr; re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi; const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t; } } }
}
const hann = (n) => { const w = new Float64Array(n); for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)); return w; };
/**
 * peak, rms, NaN count, duration (first to last millisecond within 40 dB of the loudest), attack (10% -> 90% of the loudest
 * millisecond), spectral centroid, flatness (0 = pure tones, 1 = white noise) and how many separate bursts there are.
 */
function analyse(l, r, sr) {
  const n = l.length, hop = Math.round(sr / 1000), E = Math.floor(n / hop), env = new Float32Array(E), mono = new Float32Array(n); let peak = 0, bad = 0;
  for (let i = 0; i < n; i++) { const a = l[i], b = r[i]; if (!Number.isFinite(a) || !Number.isFinite(b)) { bad++; continue; } const p = Math.max(Math.abs(a), Math.abs(b)); if (p > peak) peak = p; mono[i] = (a + b) / 2; const e = (i / hop) | 0; if (e < E && p > env[e]) env[e] = p; }
  const thr = peak * 0.01; let first = -1, last = -1; for (let i = 0; i < E; i++) if (env[i] >= thr && peak > 0) { if (first < 0) first = i; last = i; }
  if (first < 0) return { peak, bad, rms: 0, duration: 0, onset: 0, attackMs: 0, centroid: 0, flatness: 0, bursts: 0, env, mono, first: 0, last: 0, over07: 0, dc: 0, rms150: 0, bands: null, over200Db: -Infinity, medianHz: 0, smallSpeakerDb: -Infinity };
  let sq = 0, over = 0, sum = 0; for (let i = first * hop; i < Math.min(n, (last + 1) * hop); i++) { sq += (l[i] * l[i] + r[i] * r[i]) / 2; sum += mono[i]; if (Math.abs(l[i]) > 0.7 || Math.abs(r[i]) > 0.7) over++; }
  // how loud it is to the ear when it happens: the louder channel over 150 ms around the loudest sample
  let at = 0, pk = 0; for (let i = 0; i < n; i++) { const p = Math.max(Math.abs(l[i]), Math.abs(r[i])); if (p > pk) { pk = p; at = i; } }
  const w0 = Math.max(0, at - Math.round(sr * 0.05)), w1 = Math.min(n, at + Math.round(sr * 0.1)); let sl = 0, sr2 = 0; for (let i = w0; i < w1; i++) { sl += l[i] * l[i]; sr2 += r[i] * r[i]; } const rms150 = Math.sqrt(Math.max(sl, sr2) / Math.max(1, w1 - w0));
  const len = (last - first + 1) * hop; let i10 = first, i90 = first; for (let i = first; i <= last; i++) if (env[i] >= 0.1 * peak) { i10 = i; break; } for (let i = i10; i <= last; i++) if (env[i] >= 0.9 * peak) { i90 = i; break; }
  // bursts: the 8 ms envelope climbing past 35% of the loudest after having dropped under 12%
  let bursts = 0, armed = true; for (let i = first; i <= last; i++) { let m = 0; for (let j = Math.max(first, i - 4); j <= Math.min(last, i + 4); j++) m = Math.max(m, env[j]); if (armed && m >= 0.35 * peak) { bursts++; armed = false; } else if (!armed && m < 0.12 * peak) armed = true; }
  // long-term power spectrum of the audible part
  const N = 2048, w = hann(N), P = new Float64Array(N / 2), re = new Float64Array(N), im = new Float64Array(N); let frames = 0;
  for (let s = first * hop - N / 2; s < (last + 1) * hop; s += N / 4) { for (let i = 0; i < N; i++) { const x = s + i; re[i] = x >= 0 && x < n ? mono[x] * w[i] : 0; im[i] = 0; } fft(re, im); for (let i = 1; i < N / 2; i++) P[i] += re[i] * re[i] + im[i] * im[i]; frames++; }
  let num = 0, den = 0, logSum = 0, cnt = 0; for (let i = 2; i < N / 2; i++) { const f = (i * sr) / N; num += f * P[i]; den += P[i]; if (f >= 80 && f <= 12000) { logSum += Math.log(P[i] / frames + 1e-20); cnt++; } }
  let arith = 0; for (let i = 2; i < N / 2; i++) { const f = (i * sr) / N; if (f >= 80 && f <= 12000) arith += P[i] / frames; }
  return { peak, bad, rms: Math.sqrt(sq / len), duration: len / sr, onset: (first * hop) / sr, attackMs: i90 - i10, centroid: den ? num / den : 0, flatness: arith ? Math.exp(logSum / cnt) / (arith / cnt) : 0, bursts, env, mono, first, last, over07: over / len, dc: sum / len, rms150, ...thirds(mono, first * hop, Math.min(n, (last + 1) * hop), sr) };
}
/**
 * Of mono[i0..i1]: third-octave band levels in dB under the strongest band (40 Hz to 20 kHz, floor -50); the share of the
 * energy above 200 Hz; the frequency that has half of the energy under it; and what is left of the loudest moment when
 * everything under 200 Hz is taken away, which is roughly what a phone or a laptop plays of it.
 */
const EDGES = Array.from({ length: 28 }, (_, i) => 40 * Math.pow(2, i / 3));
function thirds(mono, i0, i1, sr) {
  const len = Math.min(i1 - i0, 1 << 18); let N = 4096; while (N < len) N <<= 1; const re = new Float64Array(N), im = new Float64Array(N); for (let i = 0; i < len; i++) re[i] = mono[i0 + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / Math.max(1, len - 1)));
  fft(re, im); const band = new Float64Array(27); let all = 0, hi = 0, b = 0;
  for (let i = 1; i < N / 2; i++) { const f = (i * sr) / N, p = re[i] * re[i] + im[i] * im[i]; all += p; if (f >= 200) hi += p; if (f < EDGES[0]) continue; while (b < 27 && f >= EDGES[b + 1]) b++; if (b < 27) band[b] += p; }
  let acc = 0, median = 0; for (let i = 1; i < N / 2; i++) { acc += re[i] * re[i] + im[i] * im[i]; if (acc >= all / 2) { median = (i * sr) / N; break; } }
  const top = Math.max(...band, 1e-30), out = { bands: Array.from(band, (v) => Math.max(-50, 10 * Math.log10(v / top + 1e-30))), over200Db: all ? 10 * Math.log10(hi / all + 1e-30) : -Infinity, medianHz: median };
  let pk = 0, pkHi = 0; re.fill(0); im.fill(0); for (let i = 0; i < len; i++) { re[i] = mono[i0 + i]; pk = Math.max(pk, Math.abs(re[i])); }
  fft(re, im); const cut = Math.ceil((200 * N) / sr); for (let i = 0; i < cut; i++) { re[i] = im[i] = 0; if (i) re[N - i] = im[N - i] = 0; }
  fft(im, re); for (let i = 0; i < len; i++) pkHi = Math.max(pkHi, Math.abs(re[i]) / N); // the transform with real and imaginary swapped is the way back
  return { ...out, smallSpeakerDb: pk ? dB(pkHi / pk) : -Infinity };
}
/** Log-frequency spectrogram of mono[t0..t1], W x H bytes (0 = 70 dB under the loudest cell, 255 = the loudest). */
function spectrogram(mono, sr, t0, t1, W, H, N) {
  const Pn = 4096, w = hann(N), re = new Float64Array(Pn), im = new Float64Array(Pn), mag = new Float32Array(W * H), FMIN = 40, FMAX = 20000, img = new Uint8Array(W * H); let top = 1e-12;
  const edge = new Float64Array(H + 1); for (let y = 0; y <= H; y++) edge[y] = (FMIN * Math.pow(FMAX / FMIN, 1 - y / H) * Pn) / sr; // bin at the top edge of row y
  for (let x = 0; x < W; x++) {
    const c = Math.round((t0 + ((x + 0.5) / W) * (t1 - t0)) * sr) - N / 2; re.fill(0); im.fill(0); for (let i = 0; i < N; i++) { const s = c + i; if (s >= 0 && s < mono.length) re[i] = mono[s] * w[i]; } fft(re, im);
    for (let y = 0; y < H; y++) { const hi = Math.min(Pn / 2 - 1, edge[y]), lo = Math.max(1, edge[y + 1]); let m = 0; if (hi - lo < 1) { const b = (hi + lo) / 2, i = Math.floor(b), f = b - i, a0 = Math.hypot(re[i], im[i]), a1 = Math.hypot(re[i + 1], im[i + 1]); m = a0 + (a1 - a0) * f; } else for (let i = Math.floor(lo); i <= hi; i++) m = Math.max(m, Math.hypot(re[i], im[i])); mag[y * W + x] = m; if (m > top) top = m; }
  }
  for (let i = 0; i < W * H; i++) img[i] = Math.max(0, Math.min(255, Math.round(255 * (1 + (20 * Math.log10(mag[i] / top + 1e-12)) / 70)))); return img;
}
function wav(file, l, r, sr) {
  const n = l.length, b = Buffer.alloc(44 + n * 4); b.write('RIFF', 0); b.writeUInt32LE(36 + n * 4, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22); b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 4, 40);
  const q = (v) => Math.max(-32768, Math.min(32767, Math.round((Number.isFinite(v) ? v : 0) * 32767))); for (let i = 0; i < n; i++) { b.writeInt16LE(q(l[i]), 44 + i * 4); b.writeInt16LE(q(r[i]), 46 + i * 4); } fs.writeFileSync(file, b);
}

// ---------------------------------------------------------------- browser
let vite = null;
const up = async () => { try { return (await fetch(`${URL_}/audio.html`)).ok; } catch { return false; } };
if (ownServer) {
  const client = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../client'), pkg = createRequire(path.join(client, 'package.json')).resolve('vite/package.json');
  const { createServer } = await import(pathToFileURL(path.join(path.dirname(pkg), 'dist/node/index.js')).href);
  try { vite = await createServer({ root: client, logLevel: 'error', clearScreen: false, server: { port: PORT, strictPort: true, hmr: false, watch: null } }); await vite.listen(); }
  catch (e) { console.error(`could not serve client/ on port ${PORT} (${e.message}). Stop whatever holds the port, or pass --url to use a running dev server.`); process.exit(2); }
}
if (!(await up())) { console.error(`nothing answers at ${URL_}/audio.html`); await vite?.close(); process.exit(2); }
const stopVite = async () => { const v = vite; vite = null; await v?.close(); };
if (argv.includes('--self-test')) {
  // one child run of this same tool per breakage, against the server that is already up
  let missed = 0; console.log(`self-test: ${Object.keys(MUTATIONS).length} deliberate breakages, each must make this tool fail for the stated reason\n`);
  for (const [name, m] of Object.entries(MUTATIONS)) {
    // not spawnSync: the server the child talks to lives in this process and must keep answering
    const r = await new Promise((done) => { const c = spawn(process.execPath, [fileURLToPath(import.meta.url), path.join(out, 'self-test', name), '--only', m.only, '--mutate', name, '--url', URL_]); let text = ''; c.stdout.on('data', (d) => (text += d)); c.stderr.on('data', (d) => (text += d)); c.on('close', (status) => done({ status, text })); });
    const text = r.text, line = text.split('\n').find((l) => l.trim().startsWith('- ') && l.includes(m.expect)), caught = r.status === 1 && !!line; if (!caught) missed++;
    console.log(`${caught ? 'caught' : 'MISSED'}  ${name.padEnd(16)} ${m.what}\n        ${caught ? line.trim().slice(2, 190) : `exit code ${r.status}; no failure containing "${m.expect}"`}`); fs.writeFileSync(path.join(out, 'self-test', `${name}.log`), text);
  }
  await stopVite(); console.log(missed ? `\n${missed} breakage(s) went unnoticed` : '\nevery breakage was caught'); process.exit(missed ? 1 : 0);
}
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-precise-memory-info', '--js-flags=--expose-gc --min-semi-space-size=32 --max-semi-space-size=32'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } }); const pageErrors = [];
page.on('pageerror', (e) => { pageErrors.push(e.message); console.log('PAGE ERROR', e.message); });
await page.goto(`${URL_}/audio.html`); await page.waitForFunction(() => !!window.__audio, null, { timeout: 30000 });
if (mutate) { await page.evaluate(MUTATIONS[mutate].apply); console.log(`MUTATED on purpose: ${MUTATIONS[mutate].what}`); }
const cat = await page.evaluate(() => ({ sounds: window.__audio.sounds, loops: window.__audio.loops, sweeps: window.__audio.sweeps, costs: window.__audio.costs }));

// ---------------------------------------------------------------- render + measure
const rows = [], fails = [], warns = [], newRef = {}, W = 660, H = 120;
const want = (name) => !only.length || only.includes(name), section = (name) => !only.length || only.includes(`:${name}`);
/**
 * How loud one sound may be, 1 m away, in front of the compressor (1.0 = digital full scale; the limiter starts to bend at
 * 0.7), and how far it may push the compressor down by itself. By rank: an explosion is allowed to shove everything
 * aside, a footstep is not. Interface cues are in your head at any distance, so they get the least.
 */
const ceilingFor = (def) => (def.category === 'ui' ? { peak: 0.6, red: 4 } : def.priority >= 9 ? { peak: 1.3, red: 10 } : def.priority >= 8 ? { peak: 1.0, red: 8 } : { peak: 0.7, red: 5 });
/** Continuous voices with nothing else playing: the compressor is for pile-ups, a vehicle must not live in it. */
const STEADY = { peak: 0.7, red: 3, dc: 0.03 };
/** How far a render may move from reference.json before the run fails. Tight enough that a sound replaced by a beep, by noise, or doubled in level is caught; loose enough for a different Chrome. */
const TOL = { levelDb: 1.5, centroid: 0.12, flatness: (v) => 0.04 + 0.15 * v, bursts: (v) => (v <= 4 ? 0 : v <= 10 ? 1 : Math.ceil(v * 0.2)), duration: (v) => 0.003 + 0.15 * v };
function measure(name, kind, r, note, opt = {}) {
  const l = f32(r.l), rr = f32(r.r), a = analyse(l, rr, r.sr), checks = [], pre = r.pre ?? 0, red = r.red ?? 0;
  const ck = (label, ok, detail) => { checks.push({ label, ok, detail }); if (!ok) fails.push(`${name}: ${label} (${detail})`); };
  const floor = opt.floor ?? 0.02; // "not silent" = louder than -34 dBFS at 1 m; the range rows pass their own floor
  if (!opt.expectSilent) ck('not silent', a.peak > floor && a.rms > floor * 0.15, `peak ${a.peak.toFixed(4)}, rms ${a.rms.toFixed(4)}`); else ck('silent', a.peak < 1e-4, `peak ${a.peak.toExponential(2)}`);
  ck('peak <= 1.0', a.peak <= 1.0, a.peak.toFixed(4)); ck('no NaN', a.bad === 0, `${a.bad} bad samples`);
  if (opt.durationS) ck('duration within 20% of catalogue', Math.abs(a.duration - opt.durationS) <= 0.2 * opt.durationS, `${a.duration.toFixed(3)} s measured, ${opt.durationS} s in the catalogue`);
  if (opt.limit) {
    ck(`linear peak <= ${opt.limit.peak}`, pre <= opt.limit.peak, `${pre.toFixed(3)} into the compressor`); ck(`compressor within ${opt.limit.red} dB`, red >= -opt.limit.red, `${red.toFixed(1)} dB at its deepest`);
    if (opt.limit.dc) ck(`DC offset under ${opt.limit.dc}`, Math.abs(a.dc) <= opt.limit.dc, a.dc.toFixed(4));
  }
  // drift against the committed reference
  if (!opt.expectSilent) {
    const now = { pre: +pre.toFixed(4), rmsDb: +dB(a.rms).toFixed(2), centroid: Math.round(a.centroid), flatness: +a.flatness.toFixed(3), bursts: a.bursts, duration: +a.duration.toFixed(4) }, ref = reference[name]; newRef[name] = now;
    if (!updateRef) {
      if (!ref) ck('has a reference', false, 'not in tools/audio/reference.json: run with --update-reference and commit the file');
      else {
        const d = [], lv = (x, y) => Math.abs(dB(x) - dB(y));
        if (lv(now.pre, ref.pre) > TOL.levelDb) d.push(`linear peak ${now.pre} was ${ref.pre}`); if (Math.abs(now.rmsDb - ref.rmsDb) > TOL.levelDb) d.push(`rms ${now.rmsDb} dB was ${ref.rmsDb}`);
        if (Math.abs(now.centroid - ref.centroid) > TOL.centroid * ref.centroid) d.push(`centroid ${now.centroid} Hz was ${ref.centroid}`); if (Math.abs(now.flatness - ref.flatness) > TOL.flatness(ref.flatness)) d.push(`flatness ${now.flatness} was ${ref.flatness}`);
        if (Math.abs(now.bursts - ref.bursts) > TOL.bursts(ref.bursts)) d.push(`${now.bursts} bursts, was ${ref.bursts}`); if (Math.abs(now.duration - ref.duration) > TOL.duration(ref.duration)) d.push(`${now.duration} s long, was ${ref.duration}`);
        ck('matches the reference', d.length === 0, d.join('; ') || 'level, length, centroid, flatness and bursts all within tolerance');
      }
    }
  }
  wav(path.join(out, 'wav', `${name}.wav`), l, rr, r.sr);
  const pad = Math.max(0.01, a.duration * 0.08), t0 = opt.whole ? 0 : Math.max(0, a.onset - pad), t1 = opt.whole ? r.seconds : Math.min(r.seconds, a.onset + a.duration + pad * 1.5), span = t1 - t0;
  const N = opt.fft || (span < 0.15 ? 512 : span > 5 ? 2048 : 1024), img = a.peak > 0 ? spectrogram(a.mono, r.sr, t0, t1, W, H, N) : new Uint8Array(W * H), strip = new Uint8Array(W);
  for (let x = 0; x < W; x++) { let m = 0; const e0 = Math.floor((t0 + (x / W) * span) * 1000), e1 = Math.max(e0 + 1, Math.floor((t0 + ((x + 1) / W) * span) * 1000)); for (let e = e0; e < e1 && e < a.env.length; e++) m = Math.max(m, a.env[e]); strip[x] = a.peak ? Math.round((255 * m) / a.peak) : 0; }
  const row = { name, kind, note: note ?? '', seconds: r.seconds, wallMs: r.wallMs, pre, red, dc: a.dc, rms150Db: dB(a.rms150), over200Db: a.over200Db, medianHz: a.medianHz, smallSpeakerDb: a.smallSpeakerDb, bands: a.bands, peak: a.peak, peakDb: dB(a.peak), rms: a.rms, rmsDb: dB(a.rms), energyDb: 10 * Math.log10(a.rms * a.rms * a.duration + 1e-20), duration: a.duration, onset: a.onset, attackMs: a.attackMs, centroid: a.centroid, flatness: a.flatness, bursts: a.bursts, over07: a.over07, catalogueS: opt.durationS ?? null, checks, ok: checks.every((c) => c.ok), view: { t0, t1, fft: N, img: Buffer.from(img).toString('base64'), strip: Buffer.from(strip).toString('base64') }, env: a.env };
  rows.push(row); console.log(`${row.ok ? 'ok  ' : 'FAIL'} ${name.padEnd(24)} linear ${pre.toFixed(3)}  comp ${red.toFixed(1).padStart(5)} dB  peak ${a.peak.toFixed(3)}  rms ${dB(a.rms).toFixed(1).padStart(6)} dB  dur ${a.duration.toFixed(3)} s${opt.durationS ? ` (cat ${opt.durationS})` : ''}  centroid ${a.centroid.toFixed(0)} Hz  attack ${a.attackMs} ms  bursts ${a.bursts}  flat ${a.flatness.toFixed(2)}`);
  return row;
}
const oneShot = (n, o) => page.evaluate(([n, o]) => window.__audio.oneShot(n, o), [n, o]);

console.log(`\n== one-shots (${Object.keys(cat.sounds).length} in the catalogue), each 1 m in front of the listener, human scale, strength 0.6`);
const shots = {};
for (const [name, def] of Object.entries(cat.sounds)) if (want(name)) shots[name] = measure(name, 'one-shot', await oneShot(name, {}), `${def.category}, radius ${def.radius} m, rank ${def.priority}`, { durationS: def.durationS, limit: ceilingFor(def) });

console.log('\n== continuous voices: parameter sweeps, driven 60 times per second of audio like the game does');
for (const [name, s] of Object.entries(cat.sweeps)) if (want(name)) measure(name, 'sweep', await page.evaluate((n) => window.__audio.sweep(n), name), s.note, { whole: true, fft: s.fft || 0, limit: { ...STEADY, ...s.limit } });

const extra = {};
// ---- sounds that must be told apart by ear: at least `bands` third-octave bands (80 Hz to 10 kHz) 6 dB apart, and one at least `len` times as long as the other
const apart = (a, b) => { const A = shots[a], B = shots[b]; let n = 0; for (let i = 3; i < 24; i++) if (Math.abs(A.bands[i] - B.bands[i]) >= 6) n++; return { bands: n, length: Math.max(A.duration, B.duration) / Math.min(A.duration, B.duration) }; };
const PAIRS = [['shotPistol', 'shotSmg', 4, 1.3], ['shotPistol', 'shotRifle', 4, 1.3], ['shotSmg', 'shotRifle', 4, 1.3], ['shotRifle', 'shotSniper', 4, 1.3], ['shotPistol', 'shotSniper', 4, 1.3], ['uiClick', 'uiEmpty', 4, 1], ['exposureSting', 'pickup', 4, 1.3], ['ignitionOn', 'ignitionOff', 4, 1]];
if (PAIRS.some(([a, b]) => shots[a] && shots[b])) {
  console.log('\n== told apart: third-octave bands at least 6 dB different (of 21), and how many times longer the longer one is'); extra.apart = {};
  for (const [a, b, bands, len] of PAIRS) { if (!shots[a] || !shots[b]) continue; const d = apart(a, b), ok = d.bands >= bands && d.length >= len; extra.apart[`${a} / ${b}`] = { ...d, ok };
    if (!ok) fails.push(`${a} and ${b} are too alike: ${d.bands} bands differ by 6 dB (need ${bands}), length ratio ${d.length.toFixed(2)} (need ${len})`); console.log(`${ok ? 'ok  ' : 'FAIL'} ${`${a} / ${b}`.padEnd(30)} ${String(d.bands).padStart(2)} bands, ${d.length.toFixed(2)} x as long`); }
}
// ---- low thumps need a knock a phone speaker can play: with everything under 200 Hz removed, the loudest moment may drop by 12 dB at most
const knock = (row) => { const ok = row.smallSpeakerDb >= -12; (extra.knock ??= {})[row.name] = { smallSpeakerDb: row.smallSpeakerDb, energyOver200Db: row.over200Db, ok }; if (!ok) fails.push(`${row.name}: ${row.smallSpeakerDb.toFixed(1)} dB is left of its peak without the part under 200 Hz (need -12)`); console.log(`${ok ? 'ok  ' : 'FAIL'} ${row.name.padEnd(24)} peak without the part under 200 Hz ${row.smallSpeakerDb.toFixed(1)} dB (energy up there ${row.over200Db.toFixed(1)} dB)`); };
if (['heartbeat', 'bodyThud', 'bodySlam', 'door'].some((n) => shots[n])) { console.log('\n== low thumps on small speakers'); for (const n of ['heartbeat', 'bodyThud', 'bodySlam', 'door']) if (shots[n]) knock(shots[n]); }
if (section('size')) {
  console.log('\n== size: the same footstep and body fall from a six-inch player, a human and a 300 m giant');
  const sized = {}; for (const [tag, h] of [['tiny', 0.1524], ['human', 1.7], ['giant', 300]]) for (const n of ['footstep', 'bodyThud', 'cough']) sized[`${n}@${tag}`] = measure(`${n}@${tag}`, 'size', await oneShot(n, { scale: h / 1.7 }), `emitter ${h} m tall`);
  knock(sized['footstep@giant']); knock(sized['bodyThud@giant']);
  for (const n of ['footstep', 'bodyThud', 'cough']) {
    // "lower" is judged by the frequency with half the energy under it. The centroid would not do: a giant's step and fall carry a knock that stays near 400 Hz on purpose (small speakers), and that pulls a centroid up
    const t = sized[`${n}@tiny`], h = sized[`${n}@human`], g = sized[`${n}@giant`], ok = t.medianHz > h.medianHz && h.medianHz > g.medianHz && t.duration < h.duration && h.duration < g.duration;
    extra[`size:${n}`] = { ok, tinyHz: t.medianHz, humanHz: h.medianHz, giantHz: g.medianHz, tinyS: t.duration, humanS: h.duration, giantS: g.duration }; if (!ok) fails.push(`size:${n}: not lower and longer with size`);
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${n}: half the energy under ${t.medianHz.toFixed(0)} Hz (tiny) > ${h.medianHz.toFixed(0)} Hz (human) > ${g.medianHz.toFixed(0)} Hz (giant); length ${t.duration.toFixed(3)} / ${h.duration.toFixed(3)} / ${g.duration.toFixed(3)} s`);
  }
}
if (section('strength')) {
  console.log('\n== strength: body impacts soft to hard');
  for (const n of ['bodyThud', 'bodySlam', 'bodyCarHit', 'crashCrunch', 'suspThump']) { const a = measure(`${n}@soft`, 'strength', await oneShot(n, { strength: 0.1 }), 'strength 0.1'), b = measure(`${n}@hard`, 'strength', await oneShot(n, { strength: 1 }), 'strength 1.0'), ok = b.peak > a.peak && b.energyDb > a.energyDb + 1; // peak and total energy: a hard hit also has a longer tail, which lowers its average
    extra[`strength:${n}`] = { ok, softPeakDb: a.peakDb, hardPeakDb: b.peakDb, softEnergyDb: a.energyDb, hardEnergyDb: b.energyDb }; if (!ok) fails.push(`strength:${n}: hard is not louder than soft`);
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${n}: peak ${a.peakDb.toFixed(1)} -> ${b.peakDb.toFixed(1)} dBFS, energy ${a.energyDb.toFixed(1)} -> ${b.energyDb.toFixed(1)} dB`); }

}
if (section('range')) {
  console.log("\n== range: the smoker's cough (catalogue radius 750 m) heard from further and further away");
  extra.coughRange = []; const near = measure('cough@1m', 'range', await oneShot('cough', { distance: 1 }), '1 m away');
  for (const d of [1, 100, 375, 600, 700, 740]) {
    const r = d === 1 ? near : measure(`cough@${d}m`, 'range', await oneShot('cough', { distance: d }), `${d} m away`, { floor: 0.003 }), lag = r.onset - near.onset, expect = (d - 1) / 343, ok = Math.abs(lag - expect) < 0.02;
    extra.coughRange.push({ d, peakDb: r.peakDb, rmsDb: r.rmsDb, centroid: r.centroid, arrivesAfterS: lag + 1 / 343, expectedDelayS: d / 343, ok }); if (!ok) fails.push(`cough@${d}m: arrives ${lag.toFixed(3)} s late, expected ${expect.toFixed(3)} s`);
    console.log(`     ${String(d).padStart(4)} m: peak ${r.peakDb.toFixed(1)} dBFS, arrives ${(lag + 1 / 343).toFixed(3)} s after it is made (distance / 343 = ${(d / 343).toFixed(3)} s)`);
  }
  if (!extra.coughRange.every((c, i, all) => !i || c.peakDb < all[i - 1].peakDb)) fails.push('cough range: level does not fall with distance');
  measure('cough@760m', 'range', await oneShot('cough', { distance: 760, seconds: 3 }), '760 m away: outside the radius', { expectSilent: true });
  measure('cough@occluded', 'range', await oneShot('cough', { distance: 30, occluded: true }), '30 m away behind a building');
  measure('cough@open', 'range', await oneShot('cough', { distance: 30, occluded: false }), '30 m away in the open');

}
if (section('hear')) {
  console.log('\n== heard when it matters: steps 3 m away, on their own (rms of the louder channel over 150 ms; -35 dBFS is the least that is plainly there)');
  extra.hear = {};
  for (const [tag, n, o, least] of [['footstep@3m', 'footstep', { distance: 3 }, -35], ['footstepGravel@3m', 'footstepGravel', { distance: 3 }, -35], ['footstepSneak@2m', 'footstep', { distance: 2, radius: cat.sounds.footstep.radius * 0.35 }, -48], ['reload@5m', 'reload', { distance: 5 }, -45]]) {
    const r = measure(tag, 'hear', await oneShot(n, o), `${n} ${o.distance} m away${o.radius ? `, sneaking (heard to ${o.radius.toFixed(2)} m)` : ''}`, { floor: 0.003 }), ok = r.rms150Db >= least; extra.hear[tag] = { rms150Db: r.rms150Db, least, ok };
    if (!ok) fails.push(`${tag}: ${r.rms150Db.toFixed(1)} dBFS over 150 ms, need ${least}`); console.log(`${ok ? 'ok  ' : 'FAIL'} ${tag.padEnd(24)} ${r.rms150Db.toFixed(1)} dBFS over 150 ms (at least ${least})`);
  }
}
if (section('pileup')) {
  console.log('\n== pile-up: 30 of the loudest sounds inside 100 ms + a car at full throttle + a helicopter, every volume at 1');
  const pr = await page.evaluate(() => window.__audio.pileup(30)), p = measure('pileup30', 'pile-up', pr, `${pr.started} sounds started, ${pr.voices} voices sounding at once`, { whole: true });
  extra.pileup = { started: pr.started, voices: pr.voices, peak: p.peak, linearPeak: pr.pre, compressorDb: pr.red, rmsDb: p.rmsDb, shareOfSamplesInLimiterBend: p.over07 };
  if (pr.started !== 30) fails.push(`pile-up: only ${pr.started} sounds started`); if (pr.voices < 30) fails.push(`pile-up: only ${pr.voices} voices sounded at once`);
  console.log(`     ${pr.started} started, ${pr.voices} at once; ${pr.pre.toFixed(2)} into the compressor, which went ${pr.red.toFixed(1)} dB down; out: peak ${p.peak.toFixed(4)} (limit 1.0); ${(p.over07 * 100).toFixed(2)}% of samples above 0.7 where the limiter bends`);

}
if (section('pool')) {
  console.log('\n== voice pool');
  extra.pool = await page.evaluate(() => window.__audio.poolTest()); console.log('    ', JSON.stringify(extra.pool));
  const pl = extra.pool, need = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) fails.push(`voice pool: ${what}`); };
  need(pl.fullAt === pl.cap && pl.afterSteal === pl.cap && pl.afterFlood === pl.cap && pl.rifles === pl.cap, `never more than ${pl.cap} voices (${pl.fullAt}, ${pl.afterSteal}, ${pl.afterFlood})`);
  need(pl.highPlayed === 6 && pl.highStealsWhenFull, `explosions always get a voice (${pl.highPlayed} of 6 into a full pool)`); need(pl.lowestRefusedWhenFull, 'a drop of blood does not cut off a rifle shot');
  need(pl.streamVoices <= 4, `one gun firing holds ${pl.streamVoices} voices (at most 4)`); need(pl.farHeld <= pl.cap - 4 && pl.nearGetsVoice, `distant sounds hold ${pl.farHeld} voices and a footstep next to you still plays`);
  need(pl.floodAccepted <= 12 && pl.mixedAccepted <= pl.cap + 12, `500 plays in one frame build ${pl.floodAccepted} voices (same sound, ${pl.floodMs.toFixed(1)} ms) and ${pl.mixedAccepted} (whole catalogue, ${pl.mixedMs.toFixed(1)} ms)`);
}
if (section('flood')) {
  console.log('\n== far-off automatic fire against the sounds next to you (rendered, sound takes its time to arrive)');
  const fl = extra.flood = await page.evaluate(() => window.__audio.floodTest()); console.log('    ', JSON.stringify(fl));
  const ok = fl.refused === 0 && fl.giantRefused === 0 && fl.asked > 0 && fl.giantAsked > 0; if (!ok) fails.push(`flood: nearby sounds refused a voice ${fl.refused} of ${fl.asked} times (three SMGs 250 m off) and ${fl.giantRefused} of ${fl.giantAsked} (two giants 900 m off)`);
  console.log(`${ok ? 'ok  ' : 'FAIL'} nearby footstep, reload, bandage refused ${fl.refused} of ${fl.asked} and ${fl.giantRefused} of ${fl.giantAsked} times; most voices ${Math.max(fl.voices, fl.giantVoices)}, most sounds on their way ${Math.max(fl.pending, fl.giantPending)}`);
}
if (section('voices')) {
  console.log('\n== continuous voices when things go wrong');
  const v = extra.voices = await page.evaluate(() => window.__audio.voiceTest()), need = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) fails.push(`voices: ${what}`); };
  need(v.slowFramesMinOverMax > 0.6 && v.slowFramesRmsDb > -30, `at two frames a second the engine keeps running (quietest 50 ms is ${(v.slowFramesMinOverMax * 100).toFixed(0)}% of the loudest, ${v.slowFramesRmsDb.toFixed(1)} dBFS)`);
  need(v.lostRmsDbWhileUpdated > -30 && v.lostRmsDbOneSecondLater < -70, `a vehicle that stops being updated goes quiet (${v.lostRmsDbWhileUpdated.toFixed(1)} dBFS, then ${v.lostRmsDbOneSecondLater.toFixed(0)} a second later)`);
  need(v.helis === 2 && v.thirdHeliAfterDb > v.thirdHeliBeforeDb + 6, `a third helicopter overhead takes a voice from a distant one (${v.thirdHeliBeforeDb.toFixed(1)} -> ${v.thirdHeliAfterDb.toFixed(1)} dBFS, ${v.helis} voices)`);
  need(v.cutJump <= v.runningJump * 1.25 && v.afterCutPeak < 0.002, `stopAll() fades: biggest step at the cut ${v.cutJump.toFixed(3)} against ${v.runningJump.toFixed(3)} while playing; ${v.afterCutPeak.toFixed(4)} left after 250 ms`);
  need(v.firstBarFrameMs < 25, `the frame in which the first bar is heard costs ${v.firstBarFrameMs.toFixed(1)} ms (was 130)`);
}
if (section('safety')) {
  console.log('\n== nothing throws: before unlock(), with no Web Audio, and with hostile numbers in every argument');
  const sf = extra.safety = await page.evaluate(() => window.__audio.safetyTest()); console.log('    ', JSON.stringify(sf));
  if (!(sf.beforeUnlock && sf.noWebAudio) || sf.error) fails.push(`safety: before unlock ${sf.beforeUnlock}, no Web Audio ${sf.noWebAudio} ${sf.error}`);
  if (sf.hostileThrew.length || sf.hostileCases < 300) fails.push(`safety: ${sf.hostileThrew.length} of ${sf.hostileCases} hostile calls threw: ${sf.hostileThrew.slice(0, 6).join(' | ')}`);
  if (sf.rangelessPlayed.length) fails.push(`safety: a world sound with no range was played: ${sf.rangelessPlayed.join(' | ')}`);
  const hr = extra.hostileRender = await page.evaluate(() => window.__audio.hostileRender()), ratio = hr.shotPeak / hr.cleanShotPeak, ok = hr.threw === 0 && hr.badSamples === 0 && ratio > 0.8 && ratio < 1.25;
  if (!ok) fails.push(`safety: after ${hr.calls} hostile calls in one frame: ${hr.threw} threw, ${hr.badSamples} NaN samples, the next pistol shot peaks ${hr.shotPeak.toFixed(3)} against ${hr.cleanShotPeak.toFixed(3)} on a clean mixer`);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${sf.hostileCases} hostile calls one by one: ${sf.hostileThrew.length} threw; ${sf.rangeless} plays with no range: ${sf.rangelessPlayed.length} heard; ${hr.calls} in one frame of a rendering mixer: ${hr.threw} threw, ${hr.badSamples} NaN samples, pistol shot afterwards ${hr.shotPeak.toFixed(3)} (clean ${hr.cleanShotPeak.toFixed(3)})`);
}
if (section('alloc')) {
  console.log('\n== what the per-frame calls leave for the garbage collector (5 vehicles + taxi by speed = all 6 engine voices, helicopter, 200 emitters, drunk, muffle, listener)');
  // Each figure is the middle one of three runs: a garbage collection that lands inside a measured loop gives one wild reading (negative, or thousands of bytes), and one in three used to turn this whole tool red at random.
  // On a page of its own: V8 specialises the per-frame code for the kinds of values it has seen, and the hostile calls of the safety section (strings, nulls,
  // records with fields missing) leave that code in its slow, boxing form for the rest of the page's life (250 bytes a frame). A game only ever passes numbers.
  const clean = await browser.newPage(); clean.on('pageerror', (e) => pageErrors.push(e.message)); await clean.goto(`${URL_}/audio.html`); await clean.waitForFunction(() => !!window.__audio, null, { timeout: 30000 });
  const alloc = async (mode, frames, calls) => { const runs = []; for (let i = 0; i < 3; i++) runs.push(await clean.evaluate(([m, f, c]) => window.__audio.allocTest(m, f, c), [mode, frames, calls ?? 0])); runs.sort((x, y) => x.bytesPerFrame - y.bytesPerFrame); return { ...runs[1], spread: runs.map((r) => +r.bytesPerFrame.toFixed(1)) }; };
  const A = extra.alloc = { steady: await alloc('steady', 3000), steadyPlusObject: await alloc('steady+object', 3000), moving: await alloc('moving', 1500), movingHalf: await alloc('moving', 750) };
  A.bareCalls = await alloc('calls', 1500, Math.round(A.moving.writesPerFrame)); A.bytesPerBareCall = A.bareCalls.bytesPerFrame / A.bareCalls.writesPerFrame;
  for (const k of ['steady', 'steadyPlusObject', 'moving', 'movingHalf', 'bareCalls']) console.log(`     ${k.padEnd(17)} ${A[k].bytesPerFrame.toFixed(1).padStart(8)} bytes per frame   ${A[k].writesPerFrame.toFixed(1).padStart(6)} AudioParam writes, ${A[k].questionsPerFrame.toFixed(2)} line-of-sight questions per frame   (${A[k].frames} frames${A[k].exact ? '' : ', NOT exact'}; three runs: ${A[k].spread.join(', ')})`);
  console.log(`     a bare AudioParam.setTargetAtTime call with nothing around it: ${A.bytesPerBareCall.toFixed(1)} bytes`);
  if (A.steady.bytesPerFrame < 0) fails.push('allocation: this browser does not expose the heap size');
  else {
    // the budget: 36 bytes per question to the game (three numbers), one boxed number per write and per voice that writes, and 100 bytes for the numbers this test itself passes in
    const budget = (r) => r.questionsPerFrame * 40 + r.writesPerFrame * (A.bytesPerBareCall + 2) + 8 * 12 + 100;
    if (!(A.steadyPlusObject.bytesPerFrame >= A.steady.bytesPerFrame + 12)) fails.push(`allocation: the control (one object per frame) reads ${A.steadyPlusObject.bytesPerFrame} against ${A.steady.bytesPerFrame} without it, so the measurement cannot see allocations`);
    if (Math.abs(A.moving.bytesPerFrame - A.movingHalf.bytesPerFrame) > 0.1 * A.moving.bytesPerFrame + 16) warns.push(`allocation: ${A.moving.bytesPerFrame} bytes per frame over 1500 frames but ${A.movingHalf.bytesPerFrame} over 750 (medians of three): collections ran inside the loops, read the figures as approximate`);
    if (A.steady.writesPerFrame > 0 || A.steady.bytesPerFrame > A.steady.questionsPerFrame * 40 + 8) fails.push(`allocation: ${A.steady.bytesPerFrame} bytes and ${A.steady.writesPerFrame} writes per frame with every input holding still (${A.steady.questionsPerFrame} line-of-sight questions per frame explain 36 bytes each)`);
    if (A.moving.bytesPerFrame > budget(A.moving)) fails.push(`allocation: ${A.moving.bytesPerFrame} bytes per frame with everything moving; its ${A.moving.writesPerFrame} writes and ${A.moving.questionsPerFrame} questions explain ${budget(A.moving).toFixed(0)}`);
  }
  await clean.close();

}
if (section('cost')) {
  console.log('\n== render cost: wall-clock ms per second of audio, steady state, every layer sounding (software rendering, one thread)');
  extra.cost = {}; for (const n of cat.costs) { let best = Infinity, peak = 0; for (let i = 0; i < 3; i++) { const c = await page.evaluate((n) => window.__audio.cost(n, 5), n); best = Math.min(best, c.msPerSecond); peak = c.peak; } extra.cost[n] = { msPerSecond: best, peak }; console.log(`     ${n.padEnd(12)} ${best.toFixed(2)} ms/s  (${(best / 10).toFixed(2)}% of real time)`); }
  const single = ['carEngine', 'motoEngine', 'heliRotor', 'emitters20', 'drunkBed'].filter((n) => extra.cost[n]).sort((a, b) => extra.cost[b].msPerSecond - extra.cost[a].msPerSecond)[0];
  extra.worstContinuous = { name: single, msPerSecond: extra.cost[single].msPerSecond, overEmptyMixer: extra.cost[single].msPerSecond - extra.cost.emptyMixer.msPerSecond }; console.log(`     worst single continuous voice: ${single}, ${extra.cost[single].msPerSecond.toFixed(2)} ms per second of audio`);
}
if (pageErrors.length) fails.push(`page errors: ${pageErrors.join(' | ')}`);

// ---------------------------------------------------------------- contact sheets (drawn in the page: it has a canvas and fonts)
const PER = 14, sheets = [];
for (let i = 0; i < rows.length; i += PER) {
  const cells = rows.slice(i, i + PER).map((r) => ({ title: `${r.name}${r.ok ? '' : '   FAILED'}`, ok: r.ok, sub: `${r.duration.toFixed(3)} s${r.catalogueS ? ` (cat ${r.catalogueS})` : ''} · linear ${r.pre.toFixed(2)} · comp ${r.red.toFixed(1)} dB · out ${r.peak.toFixed(2)} · rms ${r.rmsDb.toFixed(0)} dB · centroid ${r.centroid.toFixed(0)} Hz · attack ${r.attackMs} ms · bursts ${r.bursts} · flat ${r.flatness.toFixed(2)}`, note: r.note, ...r.view }));
  const url = await page.evaluate(({ cells, W, H }) => {
    const CW = W + 50, CH = H + 92, cols = 2, c = document.createElement('canvas'); c.width = cols * CW + 10; c.height = Math.ceil(cells.length / cols) * CH + 10; const g = c.getContext('2d'); g.fillStyle = '#0b0f17'; g.fillRect(0, 0, c.width, c.height);
    const stops = [[0, 0, 4], [40, 11, 84], [101, 21, 110], [159, 42, 99], [212, 72, 66], [245, 125, 21], [250, 193, 39], [252, 255, 164]], lut = new Uint8Array(256 * 3);
    for (let i = 0; i < 256; i++) { const p = (i / 255) * (stops.length - 1), a = Math.min(stops.length - 2, Math.floor(p)), f = p - a; for (let k = 0; k < 3; k++) lut[i * 3 + k] = stops[a][k] + (stops[a + 1][k] - stops[a][k]) * f; }
    const bytes = (b) => Uint8Array.from(atob(b), (ch) => ch.charCodeAt(0)), fy = (f) => H * (1 - Math.log(f / 40) / Math.log(20000 / 40));
    cells.forEach((cell, n) => {
      const x0 = 5 + (n % cols) * CW + 44, y0 = 5 + Math.floor(n / cols) * CH + 44, img = g.createImageData(W, H), d = bytes(cell.img), s = bytes(cell.strip);
      for (let i = 0; i < W * H; i++) { img.data[i * 4] = lut[d[i] * 3]; img.data[i * 4 + 1] = lut[d[i] * 3 + 1]; img.data[i * 4 + 2] = lut[d[i] * 3 + 2]; img.data[i * 4 + 3] = 255; } g.putImageData(img, x0, y0);
      g.font = 'bold 13px sans-serif'; g.fillStyle = cell.ok ? '#ffffff' : '#ff6b6b'; g.textBaseline = 'alphabetic'; g.textAlign = 'left'; g.fillText(cell.title, x0 - 40, y0 - 30); g.font = '11px sans-serif'; g.fillStyle = '#9fb0c6'; g.fillText(cell.sub, x0 - 40, y0 - 17); g.fillStyle = '#6f7f96'; g.fillText(cell.note.slice(0, 118), x0 - 40, y0 - 5);
      g.font = '10px sans-serif'; g.textAlign = 'right'; for (const [f, t] of [[100, '100'], [1000, '1k'], [10000, '10k']]) { g.fillStyle = 'rgba(255,255,255,0.22)'; g.fillRect(x0, y0 + fy(f), W, 1); g.fillStyle = '#8fa0b8'; g.fillText(t, x0 - 4, y0 + fy(f) + 3); }
      g.fillStyle = '#101826'; g.fillRect(x0, y0 + H + 2, W, 24); g.fillStyle = '#5ad1c8'; for (let x = 0; x < W; x++) { const h = (s[x] / 255) * 24; g.fillRect(x0 + x, y0 + H + 26 - h, 1, h); }
      const span = cell.t1 - cell.t0, step = [0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5].find((v) => span / v <= 9) ?? 10; g.textAlign = 'center'; g.fillStyle = '#8fa0b8';
      for (let t = Math.ceil(cell.t0 / step) * step; t <= cell.t1 + 1e-9; t += step) { const x = x0 + ((t - cell.t0) / span) * W; g.fillRect(x, y0 + H + 26, 1, 4); g.fillText(step < 0.1 ? `${Math.round(t * 1000)}ms` : `${t.toFixed(step < 1 ? 1 : 0)}s`, x, y0 + H + 40); }
    });
    return c.toDataURL('image/png');
  }, { cells, W, H });
  const file = path.join(out, `sheet-${String(i / PER + 1).padStart(2, '0')}.png`); fs.writeFileSync(file, Buffer.from(url.split(',')[1], 'base64')); sheets.push(file);
}
await browser.close(); await stopVite();

// ---------------------------------------------------------------- stats table
const table = rows.map(({ view, env, bands, ...r }) => r);
fs.writeFileSync(path.join(out, 'stats.json'), JSON.stringify({ when: new Date().toISOString(), url: URL_, rows: table, extra, fails, warns }, null, 1));
const md = ['| sound | kind | length s | catalogue s | linear peak | compressor dB | out peak | rms dBFS | centroid Hz | attack ms | bursts | flatness | checks |', '|---|---|---|---|---|---|---|---|---|---|---|---|---|',
  ...table.map((r) => `| ${r.name} | ${r.kind} | ${r.duration.toFixed(3)} | ${r.catalogueS ?? ''} | ${r.pre.toFixed(3)} | ${r.red.toFixed(1)} | ${r.peak.toFixed(3)} | ${Number.isFinite(r.rmsDb) ? r.rmsDb.toFixed(1) : '-inf'} | ${r.centroid.toFixed(0)} | ${r.attackMs} | ${r.bursts} | ${r.flatness.toFixed(2)} | ${r.ok ? 'pass' : `FAIL: ${r.checks.filter((c) => !c.ok).map((c) => c.label).join('; ')}`} |`)];
fs.writeFileSync(path.join(out, 'stats.md'), `${md.join('\n')}\n\n\`\`\`json\n${JSON.stringify(extra, null, 1)}\n\`\`\`\n`);
if (updateRef) { const merged = { ...reference, ...newRef }; fs.writeFileSync(REF_FILE, `${JSON.stringify(Object.fromEntries(Object.keys(merged).sort().map((k) => [k, merged[k]])), null, 1)}\n`); console.log(`\nreference.json rewritten: ${Object.keys(newRef).length} rows from this run, ${Object.keys(merged).length} in all. Commit it.`); }
console.log(`\n${rows.length} renders, ${rows.filter((r) => r.ok).length} passed every check. ${sheets.length} contact sheets, ${rows.length} wavs, stats.md and stats.json in ${out}`);
for (const w of warns) console.log('  warning:', w);
if (fails.length) { console.log(`\n${fails.length} FAILED:`); for (const f of fails) console.log('  -', f); process.exit(1); }
console.log('all checks passed');
