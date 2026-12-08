import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const p = await (await browser.newContext()).newPage();
p.on('requestfailed', (r) => console.log('FAILED', r.url(), r.failure()?.errorText)); p.on('response', (r) => console.log(r.status(), r.url(), r.headers()['content-length'] ?? ''));
p.on('console', (m) => console.log('console', m.type(), m.text().slice(0, 200))); p.on('pageerror', (e) => console.log('pageerror', e.message));
try { await p.goto(process.argv[2], { timeout: 20000 }); await p.waitForSelector('.inp', { timeout: 10000 }); console.log('OK menu rendered'); } catch (e) { console.log('ERR', e.message.split('\n')[0]); }
await browser.close();
