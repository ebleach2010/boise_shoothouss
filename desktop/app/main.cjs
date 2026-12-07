/**
 * Downtown Rampage desktop shell.
 *
 * One window. Behind it, in a separate utility process, runs the very same authoritative game server that is used
 * for hosted play; it also hands out the built client, so the window simply opens http://127.0.0.1:<port>/.
 * Lobby codes work exactly as on the web. By default the server only listens on this computer; "Host on local
 * network" re-binds it to every interface so friends on the same network can join with the address it shows
 * (from this app via Game > Connect to a server, or from any browser).
 *
 * Flags:  --lan  --port=2567  --server=http://host:port (skip the local server)  --debug-hooks
 *         --scenes   the host may pick a debug scene in the lobby (the local server runs with ALLOW_SCENES=1)
 *         --smoke [--smoke-seconds=8] [--smoke-out=file.json]   automated launch test, see runSmoke()
 *         --bench [--bench-seconds=5] [--bench-out=file.json] [--bench-quality=low|medium|high]   frame times in the fixed benchmark scenes
 */
const { app, BrowserWindow, Menu, shell, dialog, utilityProcess, clipboard, ipcMain } = require('electron');
const path = require('node:path'); const fs = require('node:fs'); const os = require('node:os'); const net = require('node:net'); const http = require('node:http');

const argv = process.argv.slice(1);
const flag = (n) => argv.includes('--' + n);
const opt = (n, d) => { const a = argv.find((x) => x.startsWith('--' + n + '=')); return a ? a.slice(n.length + 3) : d; };
const BENCH = flag('bench'); const SMOKE = flag('smoke') || BENCH; // --bench is a launch test that goes on to measure the benchmark scenes
// software GL for machines with no GPU (CI containers). Never needed on a real Mac or PC.
if (flag('software-gl')) { app.commandLine.appendSwitch('use-gl', 'angle'); app.commandLine.appendSwitch('use-angle', 'swiftshader'); app.commandLine.appendSwitch('enable-unsafe-swiftshader'); app.commandLine.appendSwitch('ignore-gpu-blocklist'); }
if (SMOKE) app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

const settingsFile = () => path.join(app.getPath('userData'), 'desktop-settings.json');
const readSettings = () => { try { return JSON.parse(fs.readFileSync(settingsFile(), 'utf8')); } catch { return {}; } };
const writeSettings = (s) => { try { fs.mkdirSync(path.dirname(settingsFile()), { recursive: true }); fs.writeFileSync(settingsFile(), JSON.stringify(s, null, 1)); } catch { /* read-only profile: settings just do not persist */ } };

let settings = {}; let win = null; let server = null; let port = 0; let quitting = false; let remote = opt('server', '');
const logLines = [];
const log = (s) => { const line = String(s).trimEnd(); if (!line) return; logLines.push(line); if (logLines.length > 400) logLines.shift(); console.log(line); };

const freePort = (want, host) => new Promise((resolve) => {
  const s = net.createServer(); s.unref();
  s.once('error', () => { const t = net.createServer(); t.unref(); t.listen(0, host, () => { const p = t.address().port; t.close(() => resolve(p)); }); });
  s.listen(want, host, () => s.close(() => resolve(want)));
});
const health = (p) => new Promise((resolve) => {
  const r = http.get({ host: '127.0.0.1', port: p, path: '/health', timeout: 1000 }, (res) => { let b = ''; res.on('data', (d) => (b += d)); res.on('end', () => { try { resolve(JSON.parse(b)); } catch { resolve(null); } }); });
  r.on('error', () => resolve(null)); r.on('timeout', () => { r.destroy(); resolve(null); });
});
const lanUrls = () => Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => `http://${i.address}:${port}`);

async function startServer() {
  const lan = !!settings.lan; const host = lan ? '0.0.0.0' : '127.0.0.1';
  port = await freePort(Number(opt('port', settings.port || 2567)), host);
  const env = { ...process.env, PORT: String(port), HOST: host, NODE_ENV: 'production', ALLOW_BOTS: '1',
    CLIENT_DIR: path.join(__dirname, 'client'), MAP_FILE: path.join(__dirname, 'maps', 'boise.json'), DEBUG_HOOKS: SMOKE || flag('debug-hooks') ? '1' : '0', ALLOW_SCENES: flag('scenes') ? '1' : '0' };
  const child = utilityProcess.fork(path.join(__dirname, 'server', 'server.mjs'), [], { env, stdio: 'pipe', serviceName: 'Downtown Rampage server' });
  child.stdout.on('data', (d) => log('[server] ' + d)); child.stderr.on('data', (d) => log('[server] ' + d));
  child.on('exit', (code) => { if (server === child) server = null; if (!quitting && !restarting) { log(`[shell] server exited with code ${code}`); if (SMOKE) finishSmoke({ ok: false, error: 'server exited: ' + code }); else dialog.showErrorBox('Downtown Rampage', 'The local game server stopped unexpectedly.\n\n' + logLines.slice(-12).join('\n')); } });
  server = child;
  for (let i = 0; i < 100; i++) { const h = await health(port); if (h && h.ok) { log(`[shell] local server ready on ${host}:${port} (${h.buildings} buildings)`); return h; } await new Promise((r) => setTimeout(r, 150)); }
  throw new Error('The local game server did not start.\n\n' + logLines.slice(-12).join('\n'));
}
let restarting = false;
async function restartServer() {
  restarting = true;
  if (server) { const old = server; await new Promise((r) => { old.once('exit', r); old.kill(); setTimeout(r, 2000); }); }
  restarting = false; await startServer();
}
const localUrl = () => `http://127.0.0.1:${port}/`;
const gameUrl = () => (remote ? remote.replace(/\/?$/, '/') : localUrl());

function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 960, minHeight: 540, show: false, backgroundColor: '#05070c', title: 'Downtown Rampage', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false },
  });
  win.once('ready-to-show', () => { if (!flag('hidden')) win.show(); });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(gameUrl())) { e.preventDefault(); if (/^https?:/.test(url)) shell.openExternal(url); } });
  win.webContents.on('console-message', (_e, level, message) => { if (level >= 2 || SMOKE) log('[page] ' + message); });
  win.webContents.on('render-process-gone', (_e, d) => { log(`[shell] renderer gone: ${d.reason} (exit code ${d.exitCode})`); if (SMOKE) finishSmoke({ ok: false, error: `renderer process gone: ${d.reason} (exit code ${d.exitCode})`, log: logLines.slice(-20) }); });
  if (SMOKE) { // extra breadcrumbs for a failed launch test
    win.webContents.on('did-start-navigation', (_e, url, inPlace, mainFrame) => { if (mainFrame) log('[shell] navigation: ' + url + (inPlace ? ' (in page)' : '')); });
    win.webContents.on('did-fail-load', (_e, code, desc, url) => log(`[shell] load failed ${code} ${desc} ${url}`));
  }
  win.on('closed', () => { win = null; });
  return win.loadURL(gameUrl());
}

/** A one-field dialog (Electron has no prompt()). Resolves with the text, or null when cancelled. */
function ask(title, label, value) {
  return new Promise((resolve) => {
    const w = new BrowserWindow({ parent: win ?? undefined, modal: !!win, width: 460, height: 190, resizable: false, minimizable: false, maximizable: false, title, autoHideMenuBar: true, backgroundColor: '#0b0f18',
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
    const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const html = `<!doctype html><meta charset="utf-8"><title>${esc(title)}</title><style>body{font:14px system-ui,sans-serif;background:#0b0f18;color:#e8ecf4;margin:18px}input{width:100%;box-sizing:border-box;padding:9px;margin:10px 0 14px;border-radius:6px;border:1px solid #33405a;background:#141b2a;color:#fff;font-size:14px}button{padding:8px 16px;border-radius:6px;border:0;background:#ffcf33;font-weight:700;cursor:pointer}a{color:#9fb0cc;margin-left:14px}</style>
      <form><label>${esc(label)}</label><input id="v" value="${esc(value ?? '')}" autofocus><button>OK</button><a href="#cancel">Cancel</a></form>
      <script>document.querySelector('form').onsubmit=(e)=>{e.preventDefault();location.hash='ok='+encodeURIComponent(document.getElementById('v').value)}</script>`;
    let done = false; const fin = (v) => { if (done) return; done = true; resolve(v); if (!w.isDestroyed()) w.close(); };
    w.webContents.on('did-navigate-in-page', (_e, url) => { const h = url.split('#')[1] ?? ''; if (h.startsWith('ok=')) fin(decodeURIComponent(h.slice(3))); else if (h === 'cancel') fin(null); });
    w.on('closed', () => fin(null));
    w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
  });
}

async function connectTo() {
  const v = await ask('Connect to a server', 'Address of the game server (for example http://192.168.1.20:2567):', settings.lastServer || '');
  if (v == null) return; let url = v.trim(); if (!url) return; if (!/^https?:\/\//i.test(url)) url = 'http://' + url;
  try { new URL(url); } catch { return dialog.showErrorBox('Downtown Rampage', 'That is not a valid address.'); }
  settings.lastServer = url; writeSettings(settings); remote = url; buildMenu(); win?.loadURL(gameUrl()).catch(() => dialog.showErrorBox('Downtown Rampage', 'Could not reach ' + url));
}
async function playLocal() { remote = ''; if (!server) await startServer(); buildMenu(); win?.loadURL(gameUrl()); }
async function toggleLan(on) {
  settings.lan = on; writeSettings(settings);
  try { await restartServer(); } catch (e) { dialog.showErrorBox('Downtown Rampage', String(e.message || e)); }
  buildMenu(); if (!remote) win?.loadURL(gameUrl());
  if (on) dialog.showMessageBox(win, { type: 'info', message: 'Hosting on your local network', detail: 'Friends on the same network can join at:\n\n' + (lanUrls().join('\n') || '(no network address found)') + '\n\nThey open that address in this app (Game > Connect to a server) or in a browser, then enter your lobby code. Your computer may ask whether to allow incoming connections.' });
}

function buildMenu() {
  const mac = process.platform === 'darwin';
  const game = { label: 'Game', submenu: [
    { label: 'Play on this computer', type: 'radio', checked: !remote, click: playLocal },
    { label: remote ? `Connected to ${remote}` : 'Connect to a server…', type: 'radio', checked: !!remote, click: connectTo },
    { type: 'separator' },
    { label: 'Host on local network', type: 'checkbox', checked: !!settings.lan, click: (i) => toggleLan(i.checked) },
    { label: 'Copy network address', enabled: !!settings.lan && !remote, click: () => clipboard.writeText(lanUrls()[0] ?? '') },
    { type: 'separator' },
    { label: 'Show server log', click: () => dialog.showMessageBox(win, { type: 'info', message: 'Server log (latest lines)', detail: logLines.slice(-25).join('\n') || '(empty)' }) },
    ...(mac ? [] : [{ type: 'separator' }, { role: 'quit' }]),
  ] };
  const view = { label: 'View', submenu: [{ role: 'togglefullscreen' }, { role: 'reload' }, { role: 'forceReload' }, { type: 'separator' }, { role: 'resetZoom' }, { role: 'toggleDevTools' }] };
  Menu.setApplicationMenu(Menu.buildFromTemplate([...(mac ? [{ role: 'appMenu' }] : []), game, { role: 'editMenu' }, view, { role: 'windowMenu' }]));
}

// ---------------------------------------------------------------------------------------------------------------
// Smoke test: boot everything, start a real match against one bot through the normal lobby protocol, measure
// frame times for a few seconds, print one line "SMOKE_RESULT {json}" and exit 0 (pass) / 1 (fail).
// ---------------------------------------------------------------------------------------------------------------
let smokeDone = false;
function finishSmoke(result) {
  if (smokeDone) return; smokeDone = true;
  const out = { ...result, platform: process.platform, arch: process.arch, electron: process.versions.electron, chrome: process.versions.chrome, osRelease: os.release(), cpu: os.cpus()[0]?.model ?? '', cores: os.cpus().length, memGB: Math.round(os.totalmem() / 2 ** 30), packaged: app.isPackaged, softwareGL: flag('software-gl') };
  const file = opt('smoke-out', ''); if (file) { try { fs.writeFileSync(file, JSON.stringify(out, null, 1)); } catch (e) { log('[shell] could not write ' + file + ': ' + e.message); } }
  console.log('SMOKE_RESULT ' + JSON.stringify(out));
  quitting = true; setTimeout(() => app.exit(out.ok ? 0 : 1), 100);
}
async function runSmoke() {
  const seconds = Number(opt('smoke-seconds', 8));
  setTimeout(() => finishSmoke({ ok: false, error: 'timeout', log: logLines.slice(-20) }), (seconds + 120 + (BENCH ? 12 * (Number(opt('bench-seconds', 5)) + 4) : 0)) * 1000);
  const script = `(async () => {
    const wait = (fn, ms, what) => new Promise((res, rej) => { const t0 = performance.now(); const tick = () => { let v; try { v = fn(); } catch (e) {} if (v) res(v); else if (performance.now() - t0 > ms) rej(new Error('timed out waiting for ' + what)); else setTimeout(tick, 50); }; tick(); });
    const dr = await wait(() => window.__dr, 20000, 'the game to load');
    dr.net.connect(); dr.net.send({ t: 'create', name: 'Smoke' });
    await wait(() => dr.hud.lobby && dr.hud.lobby.code, 15000, 'a lobby code');
    const code = dr.hud.lobby.code;
    dr.net.send({ t: 'bot', add: true });
    await wait(() => dr.hud.lobby.players.length >= 2, 10000, 'the bot to join');
    dr.net.send({ t: 'start' });
    await wait(() => dr.game.debugState().running && dr.game.debugState().snap, 90000, 'the match to start');
    await new Promise((r) => setTimeout(r, 1500));
    const frames = []; let last = performance.now(); const t0 = last;
    await new Promise((res) => { const f = (t) => { frames.push(t - last); last = t; if (t - t0 < ${seconds * 1000}) requestAnimationFrame(f); else res(); }; requestAnimationFrame(f); });
    frames.shift(); const s = [...frames].sort((a, b) => a - b); const q = (p) => +s[Math.min(s.length - 1, Math.floor(p * s.length))].toFixed(2);
    const gl = document.createElement('canvas').getContext('webgl2'); const ext = gl && gl.getExtension('WEBGL_debug_renderer_info');
    const st = dr.game.debugState();
    return { code, frames: frames.length, seconds: ${seconds}, fps: +(frames.length / ${seconds}).toFixed(1), frameMs: { avg: +(frames.reduce((a, b) => a + b, 0) / frames.length).toFixed(2), p50: q(0.5), p95: q(0.95), p99: q(0.99), max: +s[s.length - 1].toFixed(2) },
      renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unknown', window: [innerWidth, innerHeight, devicePixelRatio], players: st.players ? st.players.length : undefined, draws: st.draws, tris: st.tris, you: st.you };
  })()`;
  try {
    const r = await win.webContents.executeJavaScript(script, true);
    if (BENCH) { // already in a running match: now walk the fixed scenes (client/src/game/bench.ts)
      const q = opt('bench-quality', '');
      const bench = await win.webContents.executeJavaScript(`(async () => { ${q ? `localStorage.setItem('dr.settings.v1', JSON.stringify({ ...JSON.parse(localStorage.getItem('dr.settings.v1') || '{}'), quality: '${q.replace(/[^a-z]/g, '')}' }));` : ''} return window.__dr.bench.run({ seconds: ${Number(opt('bench-seconds', 5))} }); })()`, true);
      const file = opt('bench-out', ''); if (file) fs.writeFileSync(file, JSON.stringify(bench, null, 1));
      console.log('BENCH_RESULT ' + JSON.stringify(bench)); r.bench = bench;
    }
    const ok = r.frames >= 2 && /^[A-Z0-9]{4,8}$/.test(r.code); // pass = a real match is running and drawing; how FAST it draws is reported, not judged, here
    finishSmoke({ ok, ...(ok ? {} : { error: `match started but only ${r.frames} frames were drawn (lobby code ${r.code})` }), ...r });
  } catch (e) { await new Promise((r) => setTimeout(r, 1500)); finishSmoke({ ok: false, error: String(e && e.message || e), log: logLines.slice(-20) }); } // the pause lets a crash report (above) win over its symptom
}

ipcMain.handle('dr:info', () => ({ port, lan: !!settings.lan, lanUrls: settings.lan ? lanUrls() : [], local: !remote, version: app.getVersion() }));
ipcMain.handle('dr:fullscreen', () => { if (win) win.setFullScreen(!win.isFullScreen()); });

app.on('child-process-gone', (_e, d) => log(`[shell] ${d.type} process gone: ${d.reason} (exit code ${d.exitCode})`));
if (!app.requestSingleInstanceLock() && !SMOKE) app.quit();
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.on('before-quit', () => { quitting = true; if (server) server.kill(); });
  app.on('window-all-closed', () => { if (SMOKE) finishSmoke({ ok: false, error: 'the window closed before the test finished', log: logLines.slice(-20) }); else app.quit(); });
  app.whenReady().then(async () => {
    settings = readSettings(); if (flag('lan')) settings.lan = true; if (SMOKE) settings.lan = false;
    buildMenu();
    try { if (!remote) await startServer(); await createWindow(); if (SMOKE) await runSmoke(); }
    catch (e) { log('[shell] ' + (e.stack || e)); if (SMOKE) finishSmoke({ ok: false, error: String(e.message || e), log: logLines.slice(-20) }); else { dialog.showErrorBox('Downtown Rampage', String(e.message || e)); app.exit(1); } }
  });
}
