// Electron main process (feasibility probe): starts the bundled authoritative server on a free
// localhost port in a utility process, waits for /health, then opens the game window on it.
const { app, BrowserWindow, utilityProcess } = require('electron');
const net = require('node:net');
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');

const SMOKE = process.argv.includes('--smoke') || process.env.DR_SMOKE === '1';
const SMOKE_OUT = process.env.DR_SMOKE_OUT || path.join(app.getPath('temp'), 'dr-smoke');
// packaged: Contents/Resources/game (extraResource); dev: ./game
const GAME = app.isPackaged ? path.join(process.resourcesPath, 'game') : path.join(__dirname, 'game');

const freePort = () => new Promise((res, rej) => { const s = net.createServer(); s.unref(); s.on('error', rej); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const health = (port) => new Promise((res) => { const r = http.get({ host: '127.0.0.1', port, path: '/health', timeout: 1000 }, (m) => { let b = ''; m.on('data', (d) => (b += d)); m.on('end', () => { try { res(JSON.parse(b)); } catch { res(null); } }); }); r.on('error', () => res(null)); r.on('timeout', () => { r.destroy(); res(null); }); });

let server = null;
async function startServer() {
  const port = Number(process.env.DR_PORT) || (await freePort());
  server = utilityProcess.fork(path.join(GAME, 'server', 'server.js'), [], {
    serviceName: 'dr-game-server', stdio: 'pipe',
    env: { ...process.env, PORT: String(port), CLIENT_DIR: path.join(GAME, 'client'), MAP_FILE: path.join(GAME, 'assets', 'maps', 'boise.json'), ALLOW_BOTS: '1', NODE_ENV: 'production', ...(SMOKE ? { DEBUG_HOOKS: '1' } : {}) },
  });
  server.stdout?.on('data', (d) => process.stdout.write('[server] ' + d));
  server.stderr?.on('data', (d) => process.stderr.write('[server] ' + d));
  server.on('exit', (code) => { console.log('[main] server exited', code); if (!app.isQuitting) app.quit(); });
  for (let i = 0; i < 100; i++) { const h = await health(port); if (h?.ok) return { port, h }; await new Promise((r) => setTimeout(r, 100)); }
  throw new Error('bundled server did not become healthy');
}

async function smoke(win, port, h) {
  const wc = win.webContents; const out = { platform: process.platform, arch: process.arch, electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node, port, health: h, steps: [] };
  const js = (code) => wc.executeJavaScript(code, true);
  const waitFor = async (code, ms = 30000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await js(code).catch(() => false)) return true; await new Promise((r) => setTimeout(r, 200)); } return false; };
  try {
    out.gl = await js(`(() => { const c = document.createElement('canvas'); const g = c.getContext('webgl2'); if (!g) return null; const e = g.getExtension('WEBGL_debug_renderer_info'); return { version: g.getParameter(g.VERSION), renderer: e ? g.getParameter(e.UNMASKED_RENDERER_WEBGL) : g.getParameter(g.RENDERER), maxTex: g.getParameter(g.MAX_TEXTURE_SIZE) }; })()`);
    out.webgpu = await js(`(async () => { if (!navigator.gpu) return { present: false }; try { const a = await navigator.gpu.requestAdapter(); if (!a) return { present: true, adapter: null }; const i = a.info || {}; return { present: true, adapter: { vendor: i.vendor, architecture: i.architecture, device: i.device, description: i.description }, features: [...a.features].slice(0, 40) }; } catch (e) { return { present: true, error: String(e) }; } })()`);
    out.steps.push(['menu rendered', await waitFor(`!!document.querySelector('.inp')`)]);
    await js(`(() => { const i = document.querySelector('.inp'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, 'Smoke'); i.dispatchEvent(new Event('input', { bubbles: true })); [...document.querySelectorAll('button')].find((b) => /CREATE LOBBY/.test(b.textContent)).click(); })()`);
    out.steps.push(['lobby created with code', await waitFor(`!!document.querySelector('[data-testid=code]')`)]);
    out.code = await js(`document.querySelector('[data-testid=code]')?.textContent.trim()`);
    await js(`window.__dr.net.send({ t: 'bot', add: true })`);
    await new Promise((r) => setTimeout(r, 600));
    await js(`window.__dr.net.send({ t: 'ready', v: true }); window.__dr.net.send({ t: 'start' })`);
    out.steps.push(['match running with snapshots', await waitFor(`(() => { const s = window.__dr.game.debugState(); return s.running && !!s.snap; })()`, 40000)]);
    await new Promise((r) => setTimeout(r, 4000));
    out.state = await js(`(() => { const s = window.__dr.game.debugState(); return { you: s.you, x: s.x, z: s.z, h: s.h, vh: s.vh, players: s.players?.length, draws: s.draws, tris: s.tris, fps: window.__dr.hud.fps }; })()`);
    fs.mkdirSync(SMOKE_OUT, { recursive: true });
    const img = await wc.capturePage(); fs.writeFileSync(path.join(SMOKE_OUT, 'smoke.png'), img.toPNG());
  } catch (e) { out.error = String(e && e.stack || e); }
  out.ok = !out.error && out.steps.every((s) => s[1]);
  fs.mkdirSync(SMOKE_OUT, { recursive: true });
  fs.writeFileSync(path.join(SMOKE_OUT, 'smoke.json'), JSON.stringify(out, null, 2));
  console.log('[smoke]', JSON.stringify(out));
  app.exitCode = out.ok ? 0 : 1; app.isQuitting = true; app.quit();
}

app.whenReady().then(async () => {
  const { port, h } = await startServer();
  console.log(`[main] server healthy on 127.0.0.1:${port}`, JSON.stringify(h));
  const win = new BrowserWindow({ width: 1280, height: 720, backgroundColor: '#05070d', title: 'Downtown Rampage', show: !SMOKE || process.env.DR_SHOW === '1', webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
  win.webContents.on('console-message', (_e, level, msg) => { if (level >= 2) console.log('[renderer]', msg); });
  await win.loadURL(`http://127.0.0.1:${port}/`);
  if (SMOKE) smoke(win, port, h);
}).catch((e) => { console.error('[main] fatal', e); app.exit(2); });
app.on('before-quit', () => { app.isQuitting = true; server?.kill(); });
app.on('window-all-closed', () => app.quit());
