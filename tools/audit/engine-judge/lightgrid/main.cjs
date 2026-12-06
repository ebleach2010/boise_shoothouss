const { app, BrowserWindow, protocol, net } = require('electron'); const path = require('node:path'); const fs = require('node:fs'); const http = require('node:http');
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  // serve the probe directory over localhost so fetch() of scene.json works
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json' };
  const srv = http.createServer((q, s) => { const f = path.join(__dirname, path.basename(q.url.split('?')[0])); fs.readFile(f, (e, b) => { if (e) { s.writeHead(404); s.end(); } else { s.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }); s.end(b); } }); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r)); const port = srv.address().port;
  const win = new BrowserWindow({ width: 1000, height: 640, show: false, webPreferences: { backgroundThrottling: false } }); const logs = []; let crashed = null;
  win.webContents.on('console-message', (e) => { if (e.level === 'error' || e.level === 3) logs.push(String(e.message).slice(0, 300)); });
  win.webContents.on('render-process-gone', (_e, d) => { crashed = 'renderer ' + d.reason; });
  let r = null; const t0 = Date.now(); await win.loadURL(`http://127.0.0.1:${port}/probe.html`);
  while (!r && !crashed && Date.now() - t0 < 400000) { r = await win.webContents.executeJavaScript('window.__probe || null').catch(() => null); if (!r) await new Promise((s) => setTimeout(s, 300)); }
  const shots = await win.webContents.executeJavaScript('window.__shots || null').catch(() => null);
  if (shots) for (const k of Object.keys(shots)) fs.writeFileSync(path.join(__dirname, `lightgrid_${k}.png`), Buffer.from(shots[k].split(',')[1], 'base64'));
  fs.writeFileSync(process.env.OUT, JSON.stringify({ versions: { electron: process.versions.electron, chrome: process.versions.chrome }, seconds: (Date.now() - t0) / 1000, crashed, result: r, consoleErrors: logs.slice(0, 6) }, null, 1));
  srv.close(); app.quit();
});
