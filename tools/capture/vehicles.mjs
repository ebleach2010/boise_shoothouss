// Vehicle contact sheets: every vehicle model photographed in the standalone viewer (client/veh.html) from fixed
// cameras and in fixed states, so two builds can be compared like for like. Nothing is drawn or edited afterwards:
// each tile is the viewer's own canvas with its caption (triangles and draw calls read from the model).
//   node tools/capture/vehicles.mjs <outDir> [--only=taxi,heli] [--size=960x540]
// Starts its own vite on VEH_PORT (default 5331) unless VEH_URL points at a running one.
import { createRequire } from 'node:module';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const { chromium } = createRequire(import.meta.url)('playwright');
const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (n, d) => { const a = process.argv.find((x) => x.startsWith('--' + n + '=')); return a ? a.slice(n.length + 3) : d; };
const out = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : 'test-results/vehicles'; fs.mkdirSync(out, { recursive: true });
const only = arg('only', '') ? arg('only', '').split(',') : null; const [W, H] = arg('size', '960x540').split('x').map(Number);
const port = process.env.VEH_PORT ?? '5331'; let base = process.env.VEH_URL; let vite = null;
if (!base) {
  base = `http://localhost:${port}`;
  vite = spawn('npx', ['vite', '--port', port, '--strictPort'], { cwd: path.join(here, '../../client'), stdio: 'ignore', detached: true });
  for (let i = 0; ; i++) { try { const r = await fetch(base + '/veh.html'); if (r.ok) break; } catch { /* not up yet */ } if (i > 120) throw new Error('vite did not start on ' + base); await new Promise((r) => setTimeout(r, 250)); }
}
const stop = () => { if (vite) { try { process.kill(-vite.pid); } catch { /* already gone */ } vite = null; } };
process.on('exit', stop); process.on('SIGINT', () => { stop(); process.exit(1); });

const K = ['taxi', 'car', 'moto', 'heli'].filter((k) => !only || only.includes(k));
const shots = []; // [sheet, file, query, label]
for (const v of K) {
  const lit = v === 'heli' ? 'head,sign,interior' : 'head,brake,sign,interior';
  shots.push([v, 'front34', `v=${v}&cam=front34`, 'three-quarter front'], [v, 'side', `v=${v}&cam=side`, 'side'], [v, 'rear34', `v=${v}&cam=rear34&lights=brake`, 'rear, brake lamps on'], [v, 'top', `v=${v}&cam=top`, 'top'],
    [v, 'tiny', `v=${v}&cam=tiny&steer=0.35`, 'six-inch player eye level by the front wheel'], [v, 'night', `v=${v}&cam=front34&dark=1&lights=${lit}`, 'lights on in the dark'], [v, 'night-rear', `v=${v}&cam=rear34&dark=1&lights=${lit}`, 'lights on in the dark, rear'],
    [v, 'damaged', v === 'heli' ? `v=${v}&cam=rear34&crash=1&dmg=0.6,0.9,0.3,0.5` : `v=${v}&cam=front34&dmg=1,0.4,0.9,0.2&lights=head,deadl`, v === 'heli' ? 'crashed: tail boom broken, rotor bent' : 'damaged: front and left'],
    [v, 'debug', v === 'heli' ? `v=${v}&cam=front34&debug=1&spool=1&tilt=0.1,0.06&alt=1.5` : `v=${v}&cam=front34&debug=1&comp=0.15,0.9,0.5,0.7&steer=0.3&pose=0.05,-0.02,0`, 'debug overlay'],
    [v, 'seated', `v=${v}&cam=${v === 'moto' ? 'side' : 'front34'}&seats=1${v === 'moto' ? '' : '&dist=' + (v === 'heli' ? 9 : 5.2) + '&az=-0.5&el=0.2'}`, 'six-inch clay crew aboard']);
  if (v !== 'heli') shots.push([v, 'travel', `v=${v}&cam=side&comp=0,1&pose=0,0.03,0`, 'front wheels at full droop, rear on the bump stops'], [v, 'under', `v=${v}&cam=under`, 'underbody from the ground']);
  if (v === 'moto') shots.push([v, 'parked', `v=${v}&cam=rear34&stand=1&pose=-0.19,0,0&steer=0.45`, 'parked on the side stand'], [v, 'lean', `v=${v}&cam=front&pose=0.6,0,0&steer=0.12`, 'leaning from setChassis']);
  if (v === 'taxi' || v === 'car') shots.push([v, 'door', `v=${v}&cam=front34&door=1`, 'driver door open'], [v, 'door-behind', `v=${v}&door=1&az=3.75&el=0.2&dist=5.2`, 'driver door open, from behind']);
}
if (K.includes('heli')) {
  for (const s of [0, 0.5, 1]) shots.push(['heli-rotor', `spool-${s}`, `v=heli&cam=front34&spool=${s}`, `rotor spool ${s}`]);
  for (const [y, p] of [[1.2, -0.5], [0, 0.2], [-1.6, -0.9]]) shots.push(['heli-rotor', `gun-${y}`, `v=heli&cam=front&gun=${y},${p}&az=-0.3&el=0.02&dist=7.5&ty=0.9&tz=-1.5`, `gun yaw ${y} pitch ${p}`]);
  shots.push(['heli-rotor', 'cockpit', 'v=heli&cam=cockpit&spool=1&alt=126&kts=48&lights=interior&dark=1', 'cockpit camera, instruments'], ['heli-rotor', 'cockpit-day', 'v=heli&cam=cockpit&spool=0.4', 'cockpit camera'], ['heli-rotor', 'top-spin', 'v=heli&cam=top&spool=1', 'disc from above']);
}
// one frame per defect a review found, each from the angle that showed it
const fx = (k, name, query, label) => { if (K.includes(k)) shots.push(['fixes', `${k}-${name}`, `v=${k}&${query}`, `${k}: ${label}`]); };
fx('taxi', 'door-behind', 'door=1&az=3.75&el=0.2&dist=5.2', 'open driver door seen from behind: inner card, armrest, jambs, sill');
fx('car', 'door-both', 'door=1,1&az=3.14159&el=0.3&dist=6.5', 'both front doors open, from behind');
fx('taxi', 'door-right-front', 'door=0,1&az=0.75&el=0.18&dist=5.2', 'open passenger door from the front');
fx('car', 'rear-cabin', 'az=2.35&el=0.5&dist=4.4&ty=0.8&tz=0.9&fov=30', 'rear bench between the wheel-arch humps');
fx('taxi', 'lock-bump', 'cam=tiny&steer=0.62&comp=1,1,0.58,0.58', 'front wheels on full lock and on the bump stops, in their wells');
fx('taxi', 'static-under', 'cam=under&sag=1', 'underbody at the ride height the tuning predicts (springs 9 cm down)');
fx('taxi', 'static-side', 'cam=side&sag=1', 'side, at the ride height the tuning predicts');
fx('taxi', 'damage-left', 'cam=left&dmg=0,0,1,0', 'hit on the left: the doors cave in, stripes and letters stay on the metal');
fx('taxi', 'damage-all', 'cam=front34&dmg=1,1,1,1', 'wrecked all round');
fx('taxi', 'damage-rear', 'cam=rear34&dmg=0,1,0,0.6&lights=brake', 'rear and right');
fx('taxi', 'brake-night', 'az=2.75&el=0.22&dist=4.6&dark=1&lights=head,brake', 'brake lamps at night: the lens glows, the boot lid keeps its colour');
fx('moto', 'damage-left', 'az=-1.0&el=0.25&dist=3.6&dmg=0,0,1,0', 'dropped on its left: mirror hangs, tank caved and scraped');
fx('moto', 'damage-front', 'az=-0.5&el=0.25&dist=3.6&dmg=1,0,0,0&lights=head,deadl', 'frontal: bars and lamp knocked round on the forks');
fx('moto', 'damage-rear', 'az=2.5&el=0.25&dist=3.6&dmg=0,1,0,0', 'rear: tail unit kicked up and twisted');
fx('moto', 'rear-clean', 'az=2.5&el=0.25&dist=3.6', 'tail, clean: mudguard across the tyre, plate inside the collision box');
fx('moto', 'deploy-0', 'cam=front34&deploy=0&dist=2.2&ty=0.2', 'deploy t = 0: only the capsule');
fx('heli', 'tilt-aft-side', 'cam=side&spool=0&rphase=0&tilt=0.14,0', 'disc leaned fully aft, a blade over the tail: clear of fin and tail rotor');
fx('heli', 'tilt-aft-top', 'cam=top&spool=0&rphase=0&tilt=0.14,0', 'the same from above: fin and tail rotor behind the blade circle');
fx('heli', 'tilt-aft-tail', 'spool=0&rphase=0&tilt=0.14,0.14&az=2.2&el=0.12&dist=7&tz=5.2&ty=2.3', 'tail close-up, disc leaned aft and to the side');
fx('heli', 'gun-landed', 'gun=0.5,-1.2&az=-0.6&el=0.03&dist=6&ty=0.6&tz=-1.8', 'gun asked for -1.2 rad on the ground: it stops above it');
fx('heli', 'gun-air', 'gun=0.5,-1.2&alt=2.5&az=-0.6&el=0.03&dist=7&ty=2.6&tz=-1.8', 'the same request 2.5 m up: the full arc');
fx('heli', 'ghost-top', 'cam=top&ghost=ok', 'placement ghost from above: footprint to the tail rotor, rotor circle');
for (const v of K.filter((k) => k !== 'taxi')) for (const t of [0, 0.25, 0.5, 0.75, 1]) shots.push(['deploy', `${v}-${t}`, `v=${v}&cam=front34&deploy=${t}`, `${v} deploy ${t}`]);
for (const v of K.filter((k) => k !== 'taxi')) shots.push(['deploy', `${v}-ghost-ok`, `v=${v}&cam=front34&ghost=ok`, `${v} placement ghost: clear`], ['deploy', `${v}-ghost-bad`, `v=${v}&cam=front34&ghost=bad`, `${v} placement ghost: blocked`]);

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await (await browser.newContext({ viewport: { width: W, height: H } })).newPage(); const errors = [];
// software GL prints a "GPU stall due to ReadPixels" warning for every screenshot: not ours to report
page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if ((m.type() === 'error' || m.type() === 'warning') && !/GL Driver Message/.test(m.text())) errors.push(m.text()); });
const manifest = []; const sheets = {};
for (const [sheet, name, query, label] of shots) {
  const file = `${sheet}-${name}.png`; const n = errors.length;
  // The dev server reloads the page whenever anyone saves a file in the tree, which can land in the middle of a shot:
  // a navigation that gets interrupted, or a page that reloaded under the screenshot, is simply taken again.
  const url = `${base}/veh.html?${query}&label=${encodeURIComponent(sheet.split('-')[0] + ': ' + label)}`; let info = null;
  for (let attempt = 0; attempt < 6 && !info; attempt++) {
    try {
      if (attempt) await new Promise((r) => setTimeout(r, 1500 * attempt)); // saves come in bursts: give the tree a moment
      // leaving the old page first means its pending hot reload cannot cut this navigation short
      await page.goto('about:blank'); await page.goto(url); await page.waitForFunction(() => window.__veh && window.__veh.ready, null, { timeout: 60000 });
      const got = await page.evaluate(() => { window.__veh.shot = true; return window.__veh.info; }); await page.screenshot({ path: path.join(out, file) });
      if (await page.evaluate(() => !!(window.__veh && window.__veh.ready && window.__veh.shot))) info = got;
    } catch (e) { console.log('retry', file, String(e.message).split('\n')[0].slice(0, 90)); }
  }
  if (!info) { console.log('FAILED', file, errors.slice(n).join(' | ')); manifest.push({ file, query, label, failed: true, errors: errors.slice(n) }); continue; }
  manifest.push({ file, query, label, ...info, errors: errors.slice(n) }); (sheets[sheet] ??= []).push(file); console.log('shot', file, `${info.triangles} tris ${info.draws} draws`, errors.length > n ? 'WARN ' + errors.slice(n).join(' | ') : '');
}
await browser.close(); stop();
fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify({ when: new Date().toISOString(), size: [W, H], softwareRendering: true, shots: manifest }, null, 1));
for (const [sheet, files] of Object.entries(sheets)) {
  try { const cols = 3, rows = Math.ceil(files.length / cols); const listFile = path.join(out, '.sheet.txt'); fs.writeFileSync(listFile, files.map((f) => `file '${f}'`).join('\n'));
    execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', listFile, '-vf', `scale=640:360,tile=${cols}x${rows}`, '-frames:v', '1', '-q:v', '3', path.join(out, `sheet-${sheet}.jpg`)]); fs.rmSync(listFile); console.log('sheet', `sheet-${sheet}.jpg`, files.length, 'tiles');
  } catch (e) { console.log('no sheet for', sheet, String(e.message).split('\n')[0]); }
}
const bad = manifest.filter((m) => m.failed || m.errors.length);
console.log(`\n${manifest.length - manifest.filter((m) => m.failed).length}/${manifest.length} shots -> ${out}${bad.length ? `\n${bad.length} with errors or warnings (see manifest.json)` : ''}`);
process.exit(manifest.some((m) => m.failed) ? 1 : 0);
