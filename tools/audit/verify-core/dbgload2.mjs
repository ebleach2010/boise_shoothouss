import { createRequire } from 'node:module';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const mk = async (name, opts = {}) => { const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, ...opts }); const p = await ctx.newPage();
  p.on('requestfailed', (r) => console.log(name, 'FAILED', r.url(), r.failure()?.errorText)); p.on('response', (r) => console.log(name, r.status(), r.url()));
  p.on('console', (m) => m.type() === 'error' && console.log(name, 'console', m.text().slice(0, 200))); p.on('pageerror', (e) => console.log(name, 'pageerror', e.message));
  const t = Date.now(); await p.goto(process.argv[2]); console.log(name, 'goto done ms', Date.now() - t); return p; };
const a = await mk('A'), b = await mk('B', { ...devices['iPhone 13 landscape'] });
for (const [n, p] of [['A', a], ['B', b]]) { try { await p.waitForSelector('.inp', { timeout: 10000 }); console.log(n, 'menu OK'); } catch (e) { console.log(n, 'NO MENU', await p.evaluate(() => document.body.innerHTML.slice(0, 300))); } }
await browser.close();
