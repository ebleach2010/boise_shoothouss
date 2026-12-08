import { createRequire } from 'node:module';
import fs from 'node:fs';
const { chromium } = createRequire('/opt/node-tools/node_modules/')('playwright');
const map = JSON.parse(fs.readFileSync('/home/user/boise_shoothouss/assets/maps/boise.json', 'utf8'));
const name = process.argv[2] ?? 'default'; const args = process.argv.slice(3).filter(a => a.startsWith('--')); const opts = JSON.parse(process.env.PROBE_OPTS ?? '{}');
const browser = await chromium.launch({ args });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const logs = []; page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push(m.text().slice(0, 200)); }); page.on('pageerror', (e) => logs.push('PAGEERROR ' + e.message.slice(0, 300)));
// navigator.gpu only exists in a secure context, so serve from http://localhost instead of about:blank
const http = await import('node:http');
const bundle = fs.readFileSync(new URL('./bundle.js', import.meta.url).pathname);
const srv = http.createServer((q, r) => { if (q.url === '/bundle.js') { r.setHeader('content-type', 'text/javascript'); r.end(bundle); } else { r.setHeader('content-type', 'text/html'); r.end('<!doctype html><html><body style="margin:0;background:#000"><script src="/bundle.js"></script></body></html>'); } });
await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
await page.goto(`http://localhost:${srv.address().port}/`);
await page.waitForFunction(() => typeof window.runRenderProbe === 'function');
let res; try { res = await page.evaluate(([m, o]) => window.runRenderProbe(m, o), [map, opts]); } catch (e) { res = { error: String(e).slice(0, 500) }; }
if (res.png) { fs.writeFileSync(new URL(`./readback-${name}.png`, import.meta.url).pathname, Buffer.from(res.png.split(',')[1], 'base64')); delete res.png; }
await page.screenshot({ path: new URL(`./shot-${name}.png`, import.meta.url).pathname });
const secure = await page.evaluate(() => window.isSecureContext).catch(() => null);
console.log(JSON.stringify({ name, args, secureContext: secure, chromium: browser.version(), ...res, logs: logs.slice(0, 6) }, null, 1));
await browser.close(); srv.close();
