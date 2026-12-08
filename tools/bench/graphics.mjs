// Graphics benchmark: starts a real match in a browser, visits the fixed scenes of client/src/game/bench.ts and
// reports frame times per scene. Needs the server running with DEBUG_HOOKS=1 and the client reachable.
//   node tools/bench/graphics.mjs [--quality=high] [--size=1280x720] [--seconds=5] [--gpu] [--label=text] [--out=dir]
// Without --gpu it forces software rendering (the only thing a GPU-less CI box has): those numbers compare builds
// with each other on the same machine and say nothing about a real GPU.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
const { chromium } = createRequire(import.meta.url)('playwright');
const arg = (n, d) => { const a = process.argv.find((x) => x.startsWith('--' + n + '=')); return a ? a.slice(n.length + 3) : d; };
const gpu = process.argv.includes('--gpu'); const quality = arg('quality', 'high'); const [w, h] = arg('size', '1280x720').split('x').map(Number); const seconds = Number(arg('seconds', 5));
const out = arg('out', 'test-results/bench'); const URL = process.env.CLIENT_URL ?? 'http://localhost:5173';
const browser = await chromium.launch({ args: gpu ? ['--ignore-gpu-blocklist'] : ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ viewport: { width: w, height: h } });
await ctx.addInitScript((q) => localStorage.setItem('dr.settings.v1', JSON.stringify({ quality: q })), quality);
const page = await ctx.newPage(); page.on('pageerror', (e) => console.log('PAGE ERROR', e.message));
await page.goto(URL); await page.waitForFunction(() => !!window.__dr?.bench, null, { timeout: 30000 });
await page.evaluate(() => window.__dr.bench.quickStart({ bots: 1 }));
const r = await page.evaluate((s) => window.__dr.bench.run({ seconds: s }), seconds);
await browser.close();
r.machine = { cpu: os.cpus()[0]?.model, cores: os.cpus().length, memGB: Math.round(os.totalmem() / 2 ** 30), platform: `${os.platform()} ${os.release()}`, softwareGL: !gpu }; r.label = arg('label', ''); r.when = new Date().toISOString();
fs.mkdirSync(out, { recursive: true }); const file = `${out}/graphics-${quality}-${w}x${h}${r.label ? '-' + r.label : ''}.json`; fs.writeFileSync(file, JSON.stringify(r, null, 1));
console.log(`\n${r.environment.renderer}\n${w}x${h} @${r.environment.pixelRatio}x, quality ${quality}, ${seconds}s per scene${gpu ? '' : '  (SOFTWARE RENDERING)'}\n`);
console.log('| scene | height | fps | frame ms avg | p95 | p99 | max | cpu ms avg | draws | tris |\n|---|---|---|---|---|---|---|---|---|---|');
for (const s of r.results) console.log(s.skipped ? `| ${s.scene} | skipped: ${s.skipped} |||||||||` : `| ${s.scene} | ${s.height < 1 ? (s.height * 100).toFixed(0) + ' cm' : s.height.toFixed(1) + ' m'} | ${s.fps} | ${s.frameMs.avg} | ${s.frameMs.p95} | ${s.frameMs.p99} | ${s.frameMs.max} | ${s.cpuMs.avg} | ${s.draws} | ${(s.tris / 1000).toFixed(0)}k |`);
console.log('\nwritten to ' + file);
