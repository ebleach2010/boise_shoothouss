// Interaction gallery: one real screenshot per interaction type in the visual brief, taken from a live match between
// two real clients. Nothing here draws, composites or edits a picture: each entry puts the match into a situation
// through normal play messages (plus the test-only debug commands for positioning), CHECKS the server-sent state
// that proves the interaction is really happening, and only then saves what the game rendered.
// An entry whose check fails is recorded as FAILED and its picture is not kept.
//
//   node tools/capture/interactions.mjs <outDir> [--only=id,id] [--build=1] [--quality=high] [--size=1280x720]
// Needs the server running with DEBUG_HOOKS=1 and the client reachable (CLIENT_URL, default http://localhost:5173).
// Interactions live in tools/capture/interactions/*.mjs, one file per build; see _example there for the shape.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
const { chromium } = createRequire(import.meta.url)('playwright');
const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (n, d) => { const a = process.argv.find((x) => x.startsWith('--' + n + '=')); return a ? a.slice(n.length + 3) : d; };
const out = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : 'test-results/interactions';
const only = arg('only', '') ? arg('only', '').split(',') : null; const onlyBuild = arg('build', ''); const quality = arg('quality', 'high'); const [W, H] = arg('size', '1280x720').split('x').map(Number);
const URL = process.env.CLIENT_URL ?? 'http://localhost:5173';
fs.mkdirSync(out, { recursive: true });

// ---- collect the interaction definitions
let list = [];
for (const f of fs.readdirSync(path.join(here, 'interactions')).filter((f) => f.endsWith('.mjs') && !f.startsWith('_')).sort()) list.push(...(await import(pathToFileURL(path.join(here, 'interactions', f)).href)).default);
if (only) list = list.filter((i) => only.includes(i.id)); if (onlyBuild) list = list.filter((i) => String(i.build) === onlyBuild);
if (!list.length) { console.log('no interactions selected'); process.exit(1); }

const browser = await chromium.launch({ args: process.argv.includes('--gpu') ? ['--ignore-gpu-blocklist'] : ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const errors = [];
async function client(name, w, h, q) {
  const c = await browser.newContext({ viewport: { width: w, height: h } }); await c.addInitScript((q) => localStorage.setItem('dr.settings.v1', JSON.stringify({ quality: q })), q);
  const p = await c.newPage(); p.on('pageerror', (e) => errors.push(`${name}: ${e.message}`)); await p.goto(URL); await p.waitForFunction(() => !!window.__dr, null, { timeout: 30000 }); return p;
}
/** A fresh two-player match for every interaction, so one cannot leak state into the next. */
async function match() {
  const a = await client('A', W, H, quality), b = await client('B', W, H, quality);
  await a.fill('.inp', 'Riley'); await a.click('text=CREATE LOBBY'); await a.waitForSelector('[data-testid=code]');
  const code = (await a.textContent('[data-testid=code]')).trim();
  await b.fill('.inp', 'Sam'); await b.click('text=JOIN LOBBY'); await b.fill('.inp.code', code); await b.click('button:has-text("JOIN")'); await b.waitForSelector('[data-testid=code]');
  await b.click('text=READY UP'); await a.waitForSelector('.tag.ok:has-text("READY")'); await a.click('text=START GAME');
  for (const p of [a, b]) { await p.waitForFunction(() => window.__dr.game.debugState().running && !!window.__dr.game.debugState().snap, null, { timeout: 90000 }); await p.evaluate(() => { const g = window.__dr.game; g.input.enabled = true; g.input.locked = true; window.__dr.hud.pointerLocked = true; }); }
  return { a, b, code };
}

const manifest = [];
for (const it of list) {
  const entry = { id: it.id, build: it.build, title: it.title, brief: it.brief, status: 'FAILED', file: '', shows: '', staged: it.staged ?? '', proof: [] };
  let m = null;
  try {
    m = await match(); const { a, b } = m;
    const ctx = {
      a, b, out,
      send: (p, msg) => p.evaluate((msg) => window.__dr.net.send(msg), msg),
      /** the page's own latest server snapshot of every player and its HUD state */
      state: (p) => p.evaluate(() => ({ ...window.__dr.game.debugState(), hud: JSON.parse(JSON.stringify(window.__dr.hud)) })),
      wait: (ms) => a.waitForTimeout(ms),
      until: (p, fn, argv, timeout = 15000) => p.waitForFunction(fn, argv, { timeout }),
      look: (p, yaw, pitch) => p.evaluate(([y, pt]) => { const g = window.__dr.game; g.camYaw = y; g.camPitch = pt; }, [yaw, pitch]),
      /** teleport and size a player with the test-only debug commands (server must run with DEBUG_HOOKS=1) */
      put: async (p, x, z, kills = 3) => { await p.evaluate(([x, z, k]) => { const n = window.__dr.net; n.send({ t: 'dbg', c: 'grow', a: k }); n.send({ t: 'dbg', c: 'tp', a: x, b: z }); n.send({ t: 'dbg', c: 'hp', a: 1e12 }); }, [x, z, kills]); },
      place: () => a.evaluate(() => window.__dr.bench.place()),
      /** record a fact read from game state that proves the interaction; throws (and fails the entry) if it is false */
      prove: (what, ok) => { if (!ok) throw new Error('not proven: ' + what); entry.proof.push(what); },
      /** save what a client is showing right now. Call only after prove(). */
      shot: async (p, shows) => { if (!entry.proof.length) throw new Error('shot() before any prove(): refusing to keep an unverified picture'); const file = `${String(it.build)}-${it.id}${entry.file ? '-' + (entry.files?.length ?? 1) : ''}.png`; await p.screenshot({ path: path.join(out, file) }); (entry.files ??= []).push(file); entry.file ||= file; entry.shows = entry.shows ? entry.shows + ' / ' + shows : shows; },
    };
    await it.stage(ctx);
    if (!entry.file) throw new Error('the interaction took no picture');
    entry.status = 'OK';
  } catch (e) { entry.error = String(e && e.message || e).split('\n')[0]; for (const f of entry.files ?? []) fs.rmSync(path.join(out, f), { force: true }); entry.file = ''; entry.files = []; }
  finally { if (m) { await m.a.context().close(); await m.b.context().close(); } }
  manifest.push(entry); console.log(`${entry.status.padEnd(6)} build ${it.build}  ${it.id}${entry.error ? '  - ' + entry.error : ''}`);
}
await browser.close();

fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify({ when: new Date().toISOString(), quality, size: [W, H], softwareRendering: !process.argv.includes('--gpu'), pageErrors: errors, interactions: manifest }, null, 1));
const ok = manifest.filter((e) => e.status === 'OK');
const md = ['# Interaction gallery', '', `Real screenshots from live two-client matches (${W}x${H}, quality ${quality}${process.argv.includes('--gpu') ? '' : ', software rendering'}). Each picture was kept only because the listed facts, read from the server-sent game state, were true when it was taken.`, '',
  ...manifest.flatMap((e) => [`## ${e.title}`, '', `Brief: ${e.brief} · Build ${e.build} · **${e.status}**${e.error ? ' — ' + e.error : ''}`, '', ...(e.files ?? []).map((f) => `![${e.title}](${f})`), '', e.shows ? `Shows: ${e.shows}` : '', e.staged ? `How it was staged: ${e.staged}` : '', e.proof.length ? `Checked before the shot: ${e.proof.join('; ')}` : '', ''])];
fs.writeFileSync(path.join(out, 'README.md'), md.join('\n'));
if (ok.length) { try { const files = ok.flatMap((e) => e.files); const cols = Math.min(4, Math.ceil(Math.sqrt(files.length))); const listFile = path.join(out, '.sheet.txt'); fs.writeFileSync(listFile, files.map((f) => `file '${f}'`).join('\n')); execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', listFile, '-vf', `scale=640:360,tile=${cols}x${Math.ceil(files.length / cols)}`, '-frames:v', '1', '-q:v', '3', path.join(out, 'contact-sheet.jpg')]); fs.rmSync(listFile); } catch { /* no ffmpeg: the individual pictures are still there */ } }
console.log(`\n${ok.length}/${manifest.length} interactions captured -> ${out}${errors.length ? `\npage errors: ${errors.length}` : ''}`);
process.exit(ok.length === manifest.length ? 0 : 1);
