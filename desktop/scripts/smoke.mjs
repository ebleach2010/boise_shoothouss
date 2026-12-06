// Launch test for the desktop app: starts it with --smoke (boots the embedded server, creates a lobby through the
// normal protocol, adds one bot, starts a match, measures frame times) and checks the result.
//   node scripts/smoke.mjs                       packaged app for this machine, from desktop/out
//   node scripts/smoke.mjs --dev                 unpackaged: electron + desktop/build/app
//   node scripts/smoke.mjs --app="/path/to/Downtown Rampage.app" [--seconds=8] [--out=result.json] [--software-gl]
//   node scripts/smoke.mjs --gl-fallback      if the launch fails (typically: a virtual machine whose GPU Chromium refuses), try again with software rendering
//   node scripts/smoke.mjs --bench [--bench-seconds=5] [--bench-quality=high]   also measure the fixed benchmark scenes (client/src/game/bench.ts)
// On a machine with no display it wraps the launch in xvfb-run; with no GPU pass --software-gl.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)); const desktop = path.resolve(here, '..'); const root = path.resolve(desktop, '..');
const arg = (n, d) => { const a = process.argv.find((x) => x.startsWith('--' + n + '=')); return a ? a.slice(n.length + 3) : d; };
const has = (n) => process.argv.includes('--' + n);
const seconds = arg('seconds', '8'); const outFile = path.resolve(arg('out', path.join(os.tmpdir(), `dr-smoke-${process.pid}.json`)));
let cmd, args = [];
if (has('dev')) { cmd = path.join(desktop, 'node_modules', '.bin', process.platform === 'win32' ? 'electron.cmd' : 'electron'); args = [path.join(desktop, 'build', 'app')]; }
else {
  let app = arg('app', '');
  if (!app) { const dir = path.join(desktop, 'out', `Downtown Rampage-${process.platform}-${process.arch}`); app = process.platform === 'darwin' ? path.join(dir, 'Downtown Rampage.app') : process.platform === 'win32' ? path.join(dir, 'Downtown Rampage.exe') : path.join(dir, 'downtown-rampage'); }
  cmd = app.endsWith('.app') ? path.join(app, 'Contents', 'MacOS', 'Downtown Rampage') : app;
}
if (!fs.existsSync(cmd)) { console.error('not found: ' + cmd + '\nbuild it first: npm run pack -w desktop'); process.exit(2); }
args.push('--smoke', `--smoke-seconds=${seconds}`, `--smoke-out=${outFile}`);
if (has('software-gl')) args.push('--software-gl');
const benching = has('bench'); const benchSeconds = Number(arg('bench-seconds', 5));
if (benching) { args.push('--bench', `--bench-seconds=${benchSeconds}`); if (arg('bench-quality', '')) args.push(`--bench-quality=${arg('bench-quality')}`); }
if (process.platform === 'linux' && (process.getuid?.() === 0 || has('no-sandbox'))) args.push('--no-sandbox');
if (process.platform === 'linux' && !process.env.DISPLAY) { args = ['-a', '-s', '-screen 0 1440x900x24', cmd, ...args]; cmd = 'xvfb-run'; }
function launch(extra) {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'dr-smoke-profile-'));
  fs.rmSync(outFile, { force: true });
  const r = spawnSync(cmd, [...args, ...extra, `--user-data-dir=${userData}`], { encoding: 'utf8', timeout: (Number(seconds) + 150 + (benching ? 12 * (benchSeconds + 4) : 0)) * 1000 });
  fs.rmSync(userData, { recursive: true, force: true });
  let res = null; try { res = JSON.parse(fs.readFileSync(outFile, 'utf8')); } catch { const m = /SMOKE_RESULT (\{.*\})/.exec(r.stdout ?? ''); if (m) res = JSON.parse(m[1]); }
  return res ?? { ok: false, error: 'no result from the app. exit=' + r.status + ' signal=' + r.signal, log: ((r.stdout ?? '') + '\n' + (r.stderr ?? '')).split('\n').slice(-25), platform: process.platform, arch: '?', electron: '?', packaged: '?' };
}
let res = launch([]);
if (!res.ok && has('gl-fallback') && !has('software-gl')) {
  console.log(`first launch FAILED with the machine's own graphics: ${res.error}\n${(res.log ?? []).filter((l) => /WebGL|gone|GPU/i.test(l)).slice(0, 4).join('\n')}\n-> retrying with software rendering`);
  const first = res; res = launch(['--software-gl']); res.hardwareGLFailed = first.error; fs.writeFileSync(outFile, JSON.stringify(res, null, 1));
}
const f = res.frameMs;
console.log(`${res.ok ? 'PASS' : 'FAIL'}  ${res.platform}-${res.arch}  Electron ${res.electron}  packaged=${res.packaged}${res.hardwareGLFailed ? '  (ONLY with software rendering; with this machine\'s own graphics: ' + res.hardwareGLFailed + ')' : ''}`);
if (res.ok) console.log(`  lobby ${res.code}, match running, ${res.players} players\n  ${res.fps} fps over ${res.seconds}s at ${res.window[0]}x${res.window[1]} @${res.window[2]}x  frame ms avg ${f.avg}  p50 ${f.p50}  p95 ${f.p95}  p99 ${f.p99}  max ${f.max}\n  GPU: ${res.renderer}\n  CPU: ${res.cpu} (${res.cores} cores, ${res.memGB} GB)${res.softwareGL ? '\n  NOTE: software rendering - frame times say nothing about a real GPU' : ''}`);
else console.log('  ' + res.error + '\n' + (res.log ?? []).join('\n'));
if (res.bench) {
  console.log(`\n  benchmark scenes, quality ${res.bench.environment.quality}, ${res.bench.seconds}s each:\n  | scene | height | fps | frame ms avg | p95 | p99 | max | cpu ms avg | draws | tris |\n  |---|---|---|---|---|---|---|---|---|---|`);
  for (const s of res.bench.results) console.log(s.skipped ? `  | ${s.scene} | skipped: ${s.skipped} |||||||||` : `  | ${s.scene} | ${s.height < 1 ? (s.height * 100).toFixed(0) + ' cm' : s.height.toFixed(1) + ' m'} | ${s.fps} | ${s.frameMs.avg} | ${s.frameMs.p95} | ${s.frameMs.p99} | ${s.frameMs.max} | ${s.cpuMs.avg} | ${s.draws} | ${(s.tris / 1000).toFixed(0)}k |`);
}
if (arg('out', '')) console.log('  result written to ' + outFile);
process.exit(res.ok ? 0 : 1);
