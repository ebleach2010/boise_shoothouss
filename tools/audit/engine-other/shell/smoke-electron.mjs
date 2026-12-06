// Drives the Electron shell with Playwright: embedded server boots, the real client connects over WebSocket,
// creates a lobby, adds a bot, starts a match, receives authoritative snapshots, and renders.
import { createRequire } from 'node:module';
const { _electron } = createRequire('/opt/node-tools/node_modules/')('playwright');
const out = new URL('./', import.meta.url).pathname; const results = []; const check = (n, ok, x = '') => { results.push({ n, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n} ${x}`); };
const app = await _electron.launch({ executablePath: out + 'node_modules/electron/dist/electron', args: [out + 'app', '--no-sandbox'], env: { ...process.env, ALLOW_BOTS: '1' } });
app.process().stdout.on('data', (d) => process.stdout.write('[main] ' + d)); app.process().stderr.on('data', (d) => { const s = String(d); if (/error|fatal/i.test(s)) process.stdout.write('[main:err] ' + s.slice(0, 300)); });
const page = await app.firstWindow(); page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
const versions = await app.evaluate(() => ({ electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node }));
check('electron main process is up', !!versions.electron, JSON.stringify(versions));
await page.waitForSelector('.inp', { timeout: 30000 }); check('existing client UI loaded from the embedded server', true, page.url());
const gpu = await page.evaluate(async () => ({ secure: window.isSecureContext, hasGpu: !!navigator.gpu, adapter: navigator.gpu ? !!(await navigator.gpu.requestAdapter().catch(() => null)) : false, webgl2: !!document.createElement('canvas').getContext('webgl2') }));
check('renderer capabilities reported', true, JSON.stringify(gpu));
await page.fill('.inp', 'Shell'); await page.click('text=CREATE LOBBY'); await page.waitForSelector('[data-testid=code]', { timeout: 15000 });
const code = (await page.textContent('[data-testid=code]')).trim(); check('lobby code issued by the embedded authoritative server', /^[A-Z2-9]{6}$/.test(code), code);
await page.evaluate(() => window.__dr.net.send({ t: 'bot', add: true })); await page.waitForFunction(() => document.querySelectorAll('.prow:not(.empty)').length >= 2, null, { timeout: 10000 });
await page.screenshot({ path: out + 'electron-lobby.png' });
await page.click('text=START GAME');
await page.waitForFunction(() => { const s = window.__dr.game.debugState(); return s.running && !!s.snap; }, null, { timeout: 60000 });
const st = await page.evaluate(() => { const s = window.__dr.game.debugState(); return { you: s.you, h: s.h, vh: s.vh, players: s.players?.length ?? null, x: s.x, z: s.z }; });
check('match running with authoritative snapshots inside the shell', true, JSON.stringify(st));
// drive the taxi: engine on, hold throttle through the real input path, and confirm the authoritative position moves
const before = await page.evaluate(() => { const s = window.__dr.game.debugState(); return { x: s.x, z: s.z, hp: s.snap?.hp, draws: s.draws, tris: s.tris }; });
await page.keyboard.down('KeyW'); await page.waitForTimeout(3000); const mid = await page.evaluate(() => window.__dr.game.debugState().speed); await page.keyboard.up('KeyW');
await page.screenshot({ path: out + 'electron-match.png' });
const after = await page.evaluate(() => { const s = window.__dr.game.debugState(); return { x: s.x, z: s.z, speed: s.speed, draws: s.draws, tris: s.tris }; });
const moved = Math.hypot(after.x - before.x, after.z - before.z);
check('taxi driven via keyboard through server authority + prediction inside the shell', moved > 1, JSON.stringify({ before, after, midSpeedMps: mid, movedM: +moved.toFixed(2) }));
await app.close(); console.log(`${results.filter(r => r.ok).length}/${results.length} checks passed`);
