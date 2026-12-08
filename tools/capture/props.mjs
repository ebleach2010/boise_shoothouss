// Prop kit contact sheets, measured budgets and checks. Opens the prop viewer (client/props.html) in headless Chromium,
// renders every sheet the viewer defines and saves each as one PNG, then renders every catalog entry alone (default
// parameters, every variant, and its most expensive legal parameters) and records its triangles and draw calls as
// reported by renderer.info, then runs the viewer's checks: z-fighting under the game camera, markers behind cover,
// price tags from a six-inch eye, the draw calls of the worst street. Exit code 1 if anything fails.
//   node tools/capture/props.mjs <outDir> [--only=sheet,sheet] [--no-budgets] [--no-checks] [--gpu]
// The viewer must be reachable at PROPS_URL (default http://localhost:5332/props.html). If nothing answers there,
// this starts "npx vite --port 5332" in client/ for the run and stops it again afterwards.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
const { chromium } = createRequire(import.meta.url)('playwright');
const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (n, d) => { const a = process.argv.find((x) => x.startsWith('--' + n + '=')); return a ? a.slice(n.length + 3) : d; };
const out = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : 'test-results/props';
const only = arg('only', '') ? arg('only', '').split(',') : null; const URL_ = process.env.PROPS_URL ?? 'http://localhost:5332/props.html';
fs.mkdirSync(out, { recursive: true });

const up = async () => { try { return (await fetch(URL_)).ok; } catch { return false; } };
let vite = null;
if (!(await up())) {
  const port = new URL(URL_).port || '5332';
  vite = spawn('npx', ['vite', '--port', port, '--strictPort'], { cwd: path.join(here, '../../client'), stdio: 'ignore', detached: true });
  for (let i = 0; i < 60 && !(await up()); i++) await new Promise((r) => setTimeout(r, 500));
  if (!(await up())) { try { process.kill(-vite.pid); } catch { /* already gone */ } console.log('could not start the viewer at', URL_); process.exit(1); }
  console.log('started vite for this run');
}
const browser = await chromium.launch({ args: process.argv.includes('--gpu') ? ['--ignore-gpu-blocklist'] : ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const errors = []; let failed = 0;
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  // Open the viewer at `query`, wait for it to finish and hand the page to `fn`. The dev server reloads every open page
  // when anyone saves a file under client/ or shared/, which kills whatever was running in it: so each job gets three tries,
  // and only errors from a try that went through are kept.
  const job = async (query, fn) => {
    for (let attempt = 1; ; attempt++) {
      const p = await ctx.newPage(), seen = []; p.on('pageerror', (e) => seen.push(`${query}: ${e.message}`));
      try {
        await p.goto(URL_ + query); await p.waitForFunction(() => window.__props?.done === true, null, { timeout: 600000 }); const err = await p.evaluate(() => window.__props.error); if (err) throw new Error(err);
        const r = await fn(p); errors.push(...seen); return r;
      } catch (e) { if (attempt >= 3) throw e; console.log('  retry', query, '-', String(e.message ?? e).split('\n')[0].slice(0, 120)); } finally { await p.close().catch(() => {}); }
    }
  };
  const info = await job('?obj=cash_s&still=1&w=320&h=240', (p) => p.evaluate(() => { const gl = window.__props.renderer.getContext(), e = gl.getExtension('WEBGL_debug_renderer_info'); return { sheets: window.__props.sheets, renderer: e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : 'unknown' }; }));
  const sheets = info.sheets.filter((s) => !only || only.includes(s)), manifest = { when: new Date().toISOString(), url: URL_, renderer: info.renderer, sheets: [] };
  for (const name of sheets) {
    const t0 = Date.now();
    try {
      const { data, size } = await job('?sheet=' + name, (p) => p.evaluate(() => { const c = document.getElementById('sheet'); return { data: c.toDataURL('image/png'), size: [c.width, c.height] }; })); const file = path.join(out, name + '.png');
      fs.writeFileSync(file, Buffer.from(data.split(',')[1], 'base64')); manifest.sheets.push({ name, file, size, ms: Date.now() - t0 }); console.log('sheet', name, size.join('x'), `${Date.now() - t0} ms`);
    } catch (e) { failed++; console.log('SHEET FAILED', name, String(e.message ?? e).split('\n')[0]); }
  }
  if (!process.argv.includes('--no-budgets')) {
    // every entry alone: default and variants against maxTris / maxDraws, the worst legal parameters against their own ceiling; `stated` is what the prop says of itself
    const { rows, leak } = await job('?obj=cash_s&still=1&w=320&h=240', (p) => p.evaluate(() => { const rows = []; for (const e of window.__props.catalog) { for (const v of [undefined, ...e.variants]) rows.push({ variant: v ?? null, worst: false, ...window.__props.measure(e.id, v) });
      if (e.worst) { const m = window.__props.measure(e.id, e.worst.p); rows.push({ variant: e.worst.p, worst: true, ...m, max: { tris: e.worst.maxTris, draws: e.worst.maxDraws } }); } } return { rows, leak: window.__props.liveResources() }; }));
    let over = 0; for (const r of rows) { r.ok = r.tris <= r.stated.tris && r.draws <= r.stated.draws && r.stated.tris <= r.max.tris && r.stated.draws <= r.max.draws; if (!r.ok) over++; } // a prop states its cost with every part showing; a looted crate draws less than that
    fs.writeFileSync(path.join(out, 'budgets.json'), JSON.stringify({ measuredWith: 'renderer.info after rendering each prop alone', leakAfterAll: leak, rows }, null, 1));
    console.log('id'.padEnd(20), 'tris'.padStart(6), 'max'.padStart(6), 'draws'.padStart(6), 'max'.padStart(4), ' | worst legal parameters:', 'tris'.padStart(6), 'max'.padStart(6), 'draws'.padStart(6), 'max'.padStart(4));
    const seen = new Set(); for (const r of rows) { if (seen.has(r.id)) continue; seen.add(r.id); const mine = rows.filter((x) => x.id === r.id && !x.worst), top = mine.reduce((a, b) => (b.tris > a.tris ? b : a)), draws = Math.max(...mine.map((x) => x.draws)), w = rows.find((x) => x.id === r.id && x.worst);
      console.log(r.id.padEnd(20), String(top.tris).padStart(6), String(r.max.tris).padStart(6), String(draws).padStart(6), String(r.max.draws).padStart(4), w ? ' |' + ' '.repeat(25) + String(w.tris).padStart(6) + ' ' + String(w.max.tris).padStart(6) + ' ' + String(w.draws).padStart(6) + ' ' + String(w.max.draws).padStart(4) + '  ' + JSON.stringify(w.variant) : '', rows.filter((x) => x.id === r.id).every((x) => x.ok) ? '' : '  OVER BUDGET OR MIS-STATED'); }
    console.log(over ? `${over} measurement(s) over budget or mis-stated` : 'all within budget, and no prop draws more than it states', '| kit resources still alive after disposing everything:', JSON.stringify(leak)); failed += over;
  }
  if (!process.argv.includes('--no-checks')) {
    const rows = await job('?obj=cash_s&still=1&w=320&h=240', (p) => p.evaluate(() => window.__props.checks())); fs.writeFileSync(path.join(out, 'checks.json'), JSON.stringify(rows, null, 1));
    let bad = 0; for (const r of rows) { if (!r.ok) bad++; console.log(r.ok ? 'ok  ' : 'FAIL', r.check.padEnd(10), String(r.value).padStart(7), r.limit.padEnd(18), r.what, r.note ? `(${r.note})` : ''); }
    console.log(bad ? `${bad} check(s) failed` : `all ${rows.length} checks passed`); failed += bad;
  }
  fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 1));
  if (errors.length) { console.log('page errors:'); for (const e of errors) console.log(' ', e); failed += errors.length; }
} finally {
  await browser.close(); if (vite) { try { process.kill(-vite.pid); } catch { /* already gone */ } }
}
process.exit(failed ? 1 : 0);
