// Character rig contact sheets: the clay figure photographed in the standalone viewer (client/rig.html) in fixed
// poses from fixed cameras, so two builds can be compared like for like. Nothing is drawn or edited afterwards: every
// tile is the viewer's own canvas with its caption; the sheets are the tiles laid out in a grid by the browser.
//   node tools/capture/rig.mjs <outDir> [--only=rest,walk,gaits,weapons,scale,extras,seats,strips,<strip group>,<strip name>] [--size=420x480] [--tile=300x360]
// Sheets: rest (front / side / three-quarter ...), walk (8 phases of one walk cycle from the side), gaits (run, sneak,
// strafe, back-pedal, cover), weapons (each weapon aimed level, up and down), scale (one walk pose at 0.15, 1.7, 19.5
// and 312 m), extras (recoil, slash, growth, skeleton), seats (every seat and what its controls do to the body).
// Strips: one per action, 6 to 8 moments of it left to right, photographed in ONE run of the action with its clock
// really running (strip-<name>.png), and the strips of a group stacked (sheet-<group>.png). Groups: care (bandage,
// drink, smoke, cough, eat), hands (throws, counter, crate, inject standing and running, disarm), roll, floor (dive, knock-downs, lying
// out, get-ups, trip, wall), hits (8 directions at three strengths), sizes (roll, get-up, bandage and drink again at
// 0.15 m and 19.5 m).
// Uses the dev server at RIG_URL (default http://localhost:$RIG_PORT, port 5321) if one answers, else starts vite there and stops it afterwards.
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const { chromium } = createRequire(import.meta.url)('playwright');
const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (n, d) => { const a = process.argv.find((x) => x.startsWith('--' + n + '=')); return a ? a.slice(n.length + 3) : d; };
const out = path.resolve(process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : 'test-results/rig'); fs.mkdirSync(out, { recursive: true });
const only = arg('only', '') ? arg('only', '').split(',') : null; const [W, H] = arg('size', '420x480').split('x').map(Number); const [TW, TH] = arg('tile', '300x360').split('x').map(Number);
const port = process.env.RIG_PORT ?? '5321'; let base = process.env.RIG_URL; let vite = null;
const up = async (u) => { try { return (await fetch(u + '/rig.html')).ok; } catch { return false; } };
if (!base) base = `http://localhost:${port}`;
if (await up(base)) console.log('using the server already at', base);
else {
  vite = spawn('npx', ['vite', '--port', port, '--strictPort'], { cwd: path.join(here, '../../client'), stdio: 'ignore', detached: true });
  for (let i = 0; !(await up(base)); i++) { if (i > 120) throw new Error('vite did not start on ' + base); await new Promise((r) => setTimeout(r, 250)); }
}
const stop = () => { if (vite) { try { process.kill(-vite.pid); } catch { /* already gone */ } vite = null; } };
process.on('exit', stop); process.on('SIGINT', () => { stop(); process.exit(1); });

const WEAPONS = ['pistol', 'blade', 'smg', 'rifle', 'sniper', 'grenade', 'rocket'];
const later = (query) => { const u = new URLSearchParams(); for (const [k, v] of new URLSearchParams(query)) u.set(k, v); return u.toString(); }; // a preset followed by its exceptions: the last value of a key wins
const shots = []; // [sheet, file, query, label]
const add = (sheet, name, query, label) => { if (!only || only.includes(sheet)) shots.push([sheet, name, query, label]); };
for (const [cam, label] of [['front', 'front'], ['side', 'right side'], ['34', 'three-quarter'], ['back', 'back'], ['rear34', 'rear three-quarter (the game camera side)'], ['face', 'face'], ['left', 'left side'], ['top', 'top']]) add('rest', cam, `cam=${cam}&t=2&color=${cam === 'face' ? 0 : 1}`, `at rest: ${label}`);
for (let i = 0; i < 8; i++) add('walk', `phase-${i}`, `cam=side&speed=0.5&sneak=0&t=3&phase=${i / 8}&ref=0`, `walk (half speed), phase ${i}/8`);
for (let i = 0; i < 4; i++) add('gaits', `run-${i}`, `cam=side&speed=1&t=3&phase=${i / 4}&ref=0`, `run, phase ${i}/4`);
for (let i = 0; i < 4; i++) add('gaits', `sneak-${i}`, `cam=side&speed=0.45&sneak=1&t=3&phase=${i / 4}&ref=0`, `sneak, phase ${i}/4`);
add('gaits', 'sprint', 'cam=side&speed=1.45&t=3&phase=0.3&ref=0', 'sprint (1.45 x run)');
add('gaits', 'run-34', 'cam=34&speed=1&t=3&phase=0.55&ref=0', 'run, three-quarter');
add('gaits', 'strafe-r', 'cam=front&speed=1&dir=90&t=3&phase=0.3&ref=0', 'strafe to its right, from the front');
add('gaits', 'strafe-l', 'cam=front&speed=1&dir=-90&t=3&phase=0.8&ref=0', 'strafe to its left, from the front');
for (let i = 0; i < 4; i++) add('gaits', `backpedal-${i}`, `cam=side&speed=1&dir=180&t=3&phase=${i / 4}&ref=0`, `back-pedal, phase ${i}/4`);
add('gaits', 'diagonal', 'cam=34&speed=1&dir=45&t=3&phase=0.3&ref=0', 'forward-right diagonal');
add('gaits', 'cover', 'cam=34&cover=1&t=2&ref=0', 'cover stance');
add('gaits', 'peek-l', 'cam=front&cover=1&peek=-1&t=2&ref=0', 'cover: peek to its left');
add('gaits', 'peek-r', 'cam=front&cover=1&peek=1&t=2&ref=0', 'cover: peek to its right');
add('gaits', 'idle', 'cam=34&t=6&ref=0&color=2', 'idle after 6 s (weight shift, breath)');
for (const w of WEAPONS) for (const [p, pl] of [[0, 'level'], [50, 'up 50'], [-50, 'down 50']]) add('weapons', `${w}-${pl.replace(' ', '')}`, `cam=side&weapon=${w}&pitch=${p}&t=2&ref=0&color=3`, `${w}: aimed ${pl}`);
for (const w of WEAPONS) add('weapons', `${w}-front`, `cam=34&az=-52&el=10&weapon=${w}&t=2&ref=0&color=3`, `${w}: both hands, from its left front`);
for (const hh of [0.15, 1.7, 19.5, 312]) add('scale', `h-${hh}`, `cam=34&h=${hh}&speed=0.5&sneak=0&t=3&phase=0.2&color=4`, `same walk pose, ${hh} m tall`);
for (const hh of [0.15, 1.7, 19.5, 312]) add('scale', `side-${hh}`, `cam=side&h=${hh}&speed=1&t=3&phase=0.3&color=4`, `same run pose, ${hh} m tall`);
for (const [n, qy, label] of [
  ['driver', 'seat=driver', 'car driver, wheel straight'], ['driver-left', 'seat=driver&steer=-1', 'car driver, full left lock'], ['driver-right', 'seat=driver&steer=1', 'car driver, full right lock'], ['passenger', 'seat=passenger', 'passenger'],
  ['rider', 'seat=rider&cam=side', 'motorcycle rider, from its right'], ['rider-left', 'seat=rider&lean=-1&steer=-0.6&cam=front', 'rider leaning into a left turn'], ['rider-right', 'seat=rider&lean=1&steer=0.6&cam=front', 'rider leaning into a right turn'], ['rider-34', 'seat=rider', 'motorcycle rider'],
  ['pilot', 'seat=pilot', 'heli pilot: right hand cyclic, left hand collective'], ['pilot-fwd', 'seat=pilot&sticky=1&stickx=0.8&collective=1', 'pilot: cyclic forward and right, collective up'], ['pilot-back', 'seat=pilot&sticky=-1&stickx=-0.8&collective=0', 'pilot: cyclic back and left, collective down'], ['pilot-side', 'seat=pilot&cam=side', 'pilot, from its right'],
  ['gunner', 'seat=gunner', 'heli gunner, gun level'], ['gunner-left', 'seat=gunner&aimyaw=45&pitch=-25', 'gunner: gun 45 left, 25 down'], ['gunner-right', 'seat=gunner&aimyaw=-45&pitch=20', 'gunner: gun 45 right, 20 up'], ['gunner-side', 'seat=gunner&cam=side&pitch=-30', 'gunner, gun 30 down, from its right'],
]) add('seats', n, later(`cam=34&${qy}&t=1.5&ref=0&color=5`), `seated: ${label}`);
add('extras', 'recoil', 'cam=side&weapon=rocket&kick=0.5&after=0.06&t=1&ref=0', 'rocket recoil, 60 ms after the shot');
add('extras', 'slash', 'cam=34&weapon=blade&slash=1&after=0.12&t=1&ref=0', 'blade slash, mid-cut');
add('extras', 'lob', 'cam=side&weapon=grenade&kick=0&after=0.1&t=1&ref=0', 'grenade throw (kick with the grenade out)');
add('extras', 'grow', 'cam=front&h=1.7&grow=0.85&after=0.06&t=1&ref=0', 'growth spurt 0.85 -> 1.7 m: squash and stretch');
add('extras', 'bones', 'cam=34&speed=1&t=3&phase=0.3&bones=1&ref=0', 'skeleton overlay on a run');

// ---- action strips: [group, name, query, label, tiles]
const strips = []; const NEAR = 'cam=34&az=-30&el=8&dist=1.95&ty=0.64', SIDE = 'cam=side&dist=3.0&ty=0.45', LOW = 'cam=34&az=62&el=14&dist=3.3&ty=0.3', WIDE = 'cam=34&az=-34&el=12&dist=3.1&ty=0.42';
const strip = (group, name, action, times, extra, label) => { if (!only || only.includes('strips') || only.includes(group) || only.includes(name)) strips.push([group, name, later(`action=${action}&strip=${times.join(',')}&ref=0&${extra}`), label, times.length]); };
strip('care', 'bandage', 'bandage', [0.04, 0.14, 0.28, 0.42, 0.58, 0.74, 0.9, 1.12], `${NEAR}&color=6`, 'bandage: 3.0 s, the right hand winds the strip round the left forearm');
strip('care', 'bandage-crouched', 'bandage', [0.04, 0.2, 0.36, 0.52, 0.68, 0.84, 1.0], `${NEAR}&ty=0.5&sneak=1&color=6`, 'bandage, crouched');
strip('care', 'drink', 'drink_can', [0.05, 0.16, 0.26, 0.36, 0.5, 0.62, 0.75, 0.87], `${NEAR}&az=-50&color=2`, 'drink_can: raise, tilt, gulps, lower, burp, throw the empty over the shoulder line');
strip('care', 'drink-throw', 'throw_can', [0, 0.2, 0.38, 0.52, 0.6, 0.75, 1.0], `${SIDE}&dots=1&color=2`, 'throw_can from its right: release at 0.52 (red dot = heldPoint)');
strip('care', 'drink-glass', 'drink_glass', [0.05, 0.2, 0.35, 0.5, 0.65, 0.8, 0.95], `${NEAR}&az=-50&color=2`, 'drink_glass: a short glass at the bar');
strip('care', 'eat', 'eat', [0.05, 0.2, 0.35, 0.5, 0.65, 0.8, 0.95], `${NEAR}&az=-50&color=2`, 'eat: three bites');
strip('care', 'smoke', 'smoke', [0.05, 0.2, 0.36, 0.43, 0.52, 0.68, 0.84, 0.97], `${NEAR}&az=-40&dots=1&color=0`, 'smoke: take out, light behind a cupped hand, drag, hold, exhale (blue dot = mouth)');
strip('care', 'smoke-drag', 'smoke_drag', [0.05, 0.18, 0.28, 0.45, 0.6, 0.74, 0.9], `${NEAR}&az=-40&pre=smoke_hold&color=0`, 'smoke_drag: one more drag from the idle hold');
strip('care', 'cough', 'cough', [0.05, 0.18, 0.3, 0.45, 0.6, 0.78, 0.95], `${NEAR}&az=-55&pre=smoke_hold&color=0`, 'cough: 1 s fit, cigarette still in the hand');
strip('hands', 'throw-knife', 'throw_knife', [0, 0.16, 0.3, 0.42, 0.5, 0.6, 0.8, 1.0], `${SIDE}&dots=1&color=3`, 'throw_knife from its right: release at 0.5');
strip('hands', 'throw-knife-front', 'throw_knife', [0, 0.16, 0.3, 0.42, 0.5, 0.6, 0.8, 1.0], `${WIDE}&color=3`, 'throw_knife from its front left');
strip('hands', 'throw-grenade', 'throw', [0, 0.16, 0.3, 0.42, 0.52, 0.62, 0.8, 1.0], `${SIDE}&weapon=grenade&color=3`, 'throw (the grenade lob of stage 1), grenade out');
strip('hands', 'interact', 'interact', [0, 0.2, 0.4, 0.5, 0.65, 0.85, 1.0], `${NEAR}&az=62&dist=2.2&color=4`, 'interact: reach, take, back');
strip('hands', 'buy', 'buy', [0.04, 0.2, 0.36, 0.5, 0.64, 0.72, 0.86, 1.0], `${NEAR}&az=62&dist=2.2&color=4`, 'buy at a counter: cash out, cash down, pick the goods up');
strip('hands', 'crate', 'crate', [0, 0.15, 0.3, 0.45, 0.6, 0.75, 0.9, 1.0], `${WIDE}&az=-50&color=4`, 'open a crate: crouch, both hands under the lid, lift');
strip('hands', 'inject', 'inject', [0, 0.14, 0.28, 0.38, 0.5, 0.66, 0.82, 1.0], `${WIDE}&az=48&dist=2.3&color=4`, 'inject the growth shot: jab the right thigh');
strip('hands', 'inject-running', 'inject', [0, 0.14, 0.28, 0.38, 0.5, 0.66, 0.82, 1.0], `${WIDE}&az=48&dist=2.3&speed=1&inplace=1&t=1.5&color=4`, 'inject at a run: the fist rides the thigh');
strip('hands', 'disarm', 'disarm', [0, 0.2, 0.45, 0.8, 1.6, 3.0, 5.2, 5.8], `${WIDE}&az=30&disarm=1&rearm=5.3&color=1`, 'disarm(): weapon gone, hand knocked open, fists up; rearm() at 5.3');
strip('hands', 'disarmed-run', 'disarm', [0, 0.5, 1.5, 2.5, 3.5, 4.5, 5.5], `${SIDE}&disarm=1&speed=1&color=1`, 'disarmed on the run');
for (const [n, dir, cam, label] of [['f', 0, SIDE, 'forward, from its right'], ['b', 180, SIDE, 'backward, from its right'], ['l', -90, 'cam=front&dist=3.0&ty=0.45', 'to its left, from the front'], ['r', 90, 'cam=front&dist=3.0&ty=0.45', 'to its right, from the front']])
  strip('roll', `roll-${n}`, `roll_${n}`, [0, 0.14, 0.28, 0.42, 0.56, 0.7, 0.85, 1.0], `${cam}&speed=1&dir=${dir}&travel=1.55&t=1.5&color=1`, `dodge roll ${label}: off a run, tuck, over the shoulder, back into the run`);
strip('roll', 'roll-f-34', 'roll_f', [0.1, 0.25, 0.4, 0.55, 0.7, 0.85, 1.0, 1.4], `${WIDE}&speed=1&dir=0&travel=1.55&t=1.5&color=1`, 'dodge roll forward, three-quarter, and the run after it');
strip('floor', 'dive', 'dive', [0, 0.06, 0.14, 0.3, 0.46, 0.56, 0.75, 1.0], `${SIDE}&dist=3.3&speed=1.45&travel=2&t=1.5&color=0`, 'dive: launch, flight, belly slide');
strip('floor', 'knock-front', 'knock_front', [0, 0.15, 0.3, 0.45, 0.6, 0.8, 1.0], `${LOW}&color=2`, 'knock_front: struck from behind, down on its face');
strip('floor', 'knock-back', 'knock_back', [0, 0.15, 0.3, 0.45, 0.6, 0.8, 1.0], `${LOW}&color=2`, 'knock_back: struck from the front, down on its back');
strip('floor', 'ko', 'ko_front', [0, 0.5, 1.0], `${LOW}&pre=knock_front&color=2`, 'ko_front: lying knocked out, face down (it breathes)');
strip('floor', 'ko-back', 'ko_back', [0, 0.5, 1.0], `${LOW}&pre=knock_back&color=2`, 'ko_back: lying knocked out, face up');
strip('floor', 'ko-back-around', 'ko_back', [0.2, 0.5, 0.8], `${SIDE}&ty=0.3&pre=knock_back&color=2`, 'ko_back from its right: seat, pack, heels and hands on the floor');
strip('floor', 'ko-back-top', 'ko_back', [0.2, 0.5, 0.8], 'cam=top&pre=knock_back&color=2', 'ko_back from above: the rifle lies flat by the hand');
strip('floor', 'getup-front', 'getup_front', [0, 0.14, 0.28, 0.42, 0.56, 0.7, 0.85, 1.0], `${LOW}&pre=ko_front&color=2`, 'getup_front: 1.2 s from face down');
strip('floor', 'getup-back', 'getup_back', [0, 0.14, 0.28, 0.42, 0.56, 0.7, 0.85, 1.0], `${LOW}&pre=ko_back&color=2`, 'getup_back: 1.2 s from face up');
strip('floor', 'stumble', 'stumble', [0, 0.15, 0.3, 0.45, 0.6, 0.8, 1.0, 1.3], `${SIDE}&speed=1&travel=0.7&t=1.5&color=3`, 'stumble (a light trip): catch-step and carry on');
strip('floor', 'trip', 'trip', [0, 0.15, 0.3, 0.45, 0.6, 0.8, 1.0], `${SIDE}&dist=3.3&speed=1.45&travel=0.8&t=1.5&color=3`, 'trip (a hard one): full fall');
strip('floor', 'wallhit', 'wallhit', [0, 0.1, 0.22, 0.36, 0.52, 0.7, 0.85, 1.0], `${SIDE}&color=3`, 'wallhit: ran into a wall, recoil and reel');
strip('floor', 'wallhit-ko', 'wallhit_ko', [0, 0.12, 0.26, 0.42, 0.6, 0.8, 1.0], `${SIDE}&dist=3.3&color=3`, 'wallhit_ko: hit it hard enough to go down');
const EIGHT = [180, 135, 90, 45, 0, 315, 270, 225];
for (const [n, str] of [['light', 0.4], ['hit', 1], ['heavy', 2.5]]) if (!only || only.includes('strips') || only.includes('hits')) strips.push(['hits', `hits-${n}`, `hits=${EIGHT.join(',')}&hitstr=${str}&cam=34&az=-30&dist=2.9&ref=0&color=5`, `hit reactions, strength ${str}, 90 ms after the blow, from 8 directions`, 8]);
if (!only || only.includes('strips') || only.includes('hits')) strips.push(['hits', 'hits-running', `hits=${EIGHT.join(',')}&hitstr=1.5&speed=1&inplace=1&cam=34&az=-30&dist=2.9&ref=0&color=5`, 'hit at a run, strength 1.5: the flinch rides on the gait', 8]);
for (const hh of [0.15, 19.5]) {
  strip('sizes', `roll-f-${hh}`, 'roll_f', [0, 0.14, 0.28, 0.42, 0.56, 0.7, 0.85, 1.0], `${SIDE}&h=${hh}&ref=1&speed=1&dir=0&travel=1.55&t=1.5&color=1`, `dodge roll forward at ${hh} m`);
  strip('sizes', `getup-front-${hh}`, 'getup_front', [0, 0.14, 0.28, 0.42, 0.56, 0.7, 0.85, 1.0], `${LOW}&h=${hh}&pre=ko_front&color=2`, `getup_front at ${hh} m`);
  strip('sizes', `bandage-${hh}`, 'bandage', [0.04, 0.14, 0.28, 0.42, 0.58, 0.74, 0.9, 1.12], `${NEAR}&h=${hh}&color=6`, `bandage at ${hh} m (3.0 s at every size)`);
  strip('sizes', `drink-${hh}`, 'drink_can', [0.05, 0.16, 0.26, 0.36, 0.5, 0.62, 0.75, 0.87], `${NEAR}&az=-50&h=${hh}&color=2`, `drink_can at ${hh} m`);
}

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await (await browser.newContext({ viewport: { width: W, height: H } })).newPage(); const errors = [];
page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if ((m.type() === 'error' || m.type() === 'warning') && !/GL Driver Message/.test(m.text())) errors.push(m.text()); }); // software GL complains about every readback
const manifest = []; const sheets = {};
/** Load one viewer page, wait until it has drawn, photograph it. The dev server reloads the page whenever a source file under it is saved, and other people
 *  work in this tree: a shot cut short by that is taken again (twice at most). A page that never gets ready is not retried. Returns the viewer's own report, or null.
 *  A reload that lands between the report and the photograph raises nothing and leaves a picture of an empty page (it happened: two of 143 shots), so every picture is
 *  checked: the mark put on the page before the photograph must still be there after it, and the file must be bigger than an empty page compresses to (an empty one
 *  is 0.02 bytes a pixel, the smallest real one 0.2). */
const snap = async (query, label, file, timeout) => {
  for (let i = 0; ; i++) {
    try {
      await page.goto(`${base}/rig.html?${query}&label=${encodeURIComponent(label)}`); await page.waitForFunction(() => window.__rig && window.__rig.ready, null, { timeout });
      const info = await page.evaluate(() => { window.__shot = 1; return window.__rig.info(); }); await page.screenshot({ path: path.join(out, file) });
      const v = page.viewportSize(), kept = await page.evaluate(() => window.__shot === 1 && !!window.__rig && window.__rig.ready);
      if (!kept || fs.statSync(path.join(out, file)).size < v.width * v.height * 0.06) throw new Error('empty picture: the page was reloaded under the camera');
      return info;
    } catch (e) { if (i >= 2 || e.name === 'TimeoutError') { fs.rmSync(path.join(out, file), { force: true }); return null; } console.log('again', file, String(e.message).split('\n')[0].slice(0, 140)); await new Promise((r) => setTimeout(r, 800)); }
  }
};
for (const [sheet, name, query, label] of shots) {
  const file = `${sheet}-${name}.png`; const n = errors.length;
  const info = await snap(query, label, file, 90000); if (!info) { console.log('FAILED', file, errors.slice(n).join(' | ')); manifest.push({ file, query, label, failed: true, errors: errors.slice(n) }); continue; }
  manifest.push({ file, query, label, ...info, errors: errors.slice(n) }); (sheets[sheet] ??= []).push([file, label]); console.log('shot', file, `phase ${info.phase.toFixed(2)} ${info.calls} calls`, errors.length > n ? 'WARN ' + errors.slice(n).join(' | ') : '');
}
const stacks = {};
for (const [group, name, query, label, n] of strips) {
  const file = `strip-${name}.png`, e0 = errors.length; await page.setViewportSize({ width: n * TW, height: TH });
  const info = await snap(query, label, file, 120000); if (!info) { console.log('FAILED', file, errors.slice(e0).join(' | ')); manifest.push({ file, query, label, failed: true, errors: errors.slice(e0) }); continue; }
  manifest.push({ file, query, label, ...info, errors: errors.slice(e0) }); (stacks[group] ??= []).push([file, n]);
  console.log('strip', file, `${n} tiles, ${info.calls} calls,`, info.events.map(([m, t]) => `${m}@${t}`).join(' ') || 'no marks', errors.length > e0 ? 'WARN ' + errors.slice(e0).join(' | ') : '');
}
for (const [group, files] of Object.entries(stacks)) { // the strips of a group, one under the other
  const html = path.join(out, `.sheet-${group}.html`), wide = Math.max(...files.map(([, n]) => n)) * TW;
  fs.writeFileSync(html, `<body style="margin:0;background:#111;width:${wide}px">${files.map(([f, n]) => `<img src="${pathToFileURL(path.join(out, f))}" width="${n * TW}" height="${TH}" style="display:block;margin-bottom:2px">`).join('')}</body>`);
  await page.setViewportSize({ width: wide, height: files.length * (TH + 2) - 2 }); await page.goto(pathToFileURL(html).href); await page.waitForLoadState('load');
  await page.screenshot({ path: path.join(out, `sheet-${group}.png`) }); fs.rmSync(html); console.log('sheet', `sheet-${group}.png`, `${files.length} strips`);
}
// contact sheets: the tiles in a grid, laid out and photographed by the same browser
const cols = { rest: 4, walk: 4, gaits: 4, weapons: 7, scale: 4, extras: 5, seats: 4 };
for (const [sheet, files] of Object.entries(sheets)) {
  const c = cols[sheet] ?? 4, html = path.join(out, `.sheet-${sheet}.html`);
  // the weapons sheet reads down each column: level, up, down, both hands
  const order = sheet === 'weapons' ? [0, 1, 2].flatMap((r) => WEAPONS.map((_, w) => files[w * 3 + r])).concat(files.slice(21)) : files;
  fs.writeFileSync(html, `<body style="margin:0;background:#111;display:grid;grid-template-columns:repeat(${c},${W}px);gap:2px">${order.filter(Boolean).map(([f]) => `<img src="${pathToFileURL(path.join(out, f))}" width="${W}" height="${H}">`).join('')}</body>`);
  const rows = Math.ceil(files.length / c); if (!files.length) continue; await page.setViewportSize({ width: c * (W + 2) - 2, height: rows * (H + 2) - 2 }); await page.goto(pathToFileURL(html).href); await page.waitForLoadState('load');
  await page.screenshot({ path: path.join(out, `sheet-${sheet}.png`) }); fs.rmSync(html); console.log('sheet', `sheet-${sheet}.png`, `${files.length} tiles`);
}
await browser.close(); stop();
fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify({ when: new Date().toISOString(), size: [W, H], softwareRendering: true, shots: manifest }, null, 1));
const bad = manifest.filter((m) => m.failed || m.errors.length); console.log(`${manifest.length} shots, ${bad.length} with errors -> ${out}`); process.exit(bad.some((m) => m.failed) ? 1 : 0);
