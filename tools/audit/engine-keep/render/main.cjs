const { app, BrowserWindow } = require('electron'); const path = require('node:path'); const fs = require('node:fs');
const jobs = [];
for (const t of ['Basic', 'PCF', 'PCFSoft', 'VSM']) jobs.push([`webgl 2 spot ${t}`, 'probe.html', `?t=lights&spot=2&type=${t}`]);
for (const n of [4, 8, 10, 11, 12, 13, 14, 16]) jobs.push([`webgl ${n} shadowed spots`, 'probe.html', `?t=lights&spot=${n}`]);
for (const n of [1, 2, 4]) jobs.push([`webgl 2 spot + ${n} shadowed point`, 'probe.html', `?t=lights&spot=2&point=${n}`]);
jobs.push(['webgl 4 spot + PMREM + GTAO/bloom + light probe', 'probe.html', '?t=lights&spot=4&full=1'], ['webgl CSM 3 cascades', 'probe.html', '?t=csm'], ['WebGPURenderer 8 shadowed spots + TSL bloom', 'probe_webgpu.html', '?n=8'], ['WebGPURenderer 20 shadowed spots + TSL bloom', 'probe_webgpu.html', '?n=20']);
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const results = { versions: { electron: process.versions.electron, chrome: process.versions.chrome }, jobs: [] };
  const flush = () => fs.writeFileSync(process.env.OUT, JSON.stringify(results, null, 1));
  for (const [name, file, query] of jobs) {
    const win = new BrowserWindow({ width: 960, height: 540, show: false, webPreferences: { backgroundThrottling: false } }); const logs = []; let crashed = null;
    win.webContents.on('console-message', (e) => { if (e.level === 'error' || e.level === 3) logs.push(String(e.message).slice(0, 300)); });
    win.webContents.on('render-process-gone', (_e, d) => { crashed = 'renderer ' + d.reason; });
    const onGpu = (_e, d) => { if (d.type === 'GPU') crashed = 'GPU process ' + d.reason; }; app.on('child-process-gone', onGpu);
    let r = null; const t0 = Date.now();
    try { await win.loadURL('file://' + path.join(__dirname, file) + query);
      while (!r && !crashed && Date.now() - t0 < 240000) { r = await win.webContents.executeJavaScript('window.__probe || null').catch(() => null); if (!r) await new Promise((s) => setTimeout(s, 250)); }
    } catch (e) { crashed = crashed || String(e).slice(0, 200); }
    results.jobs.push({ name, seconds: +((Date.now() - t0) / 1000).toFixed(1), crashed, timeout: !r && !crashed, result: r, consoleErrors: logs.slice(0, 4) }); flush();
    app.off('child-process-gone', onGpu); if (!win.isDestroyed()) win.destroy(); await new Promise((s) => setTimeout(s, 400));
  }
  results.gpuFeatureStatus = app.getGPUFeatureStatus(); flush(); app.quit();
});
