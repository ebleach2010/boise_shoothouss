const { app, BrowserWindow } = require('electron'); const path = require('node:path'); const fs = require('node:fs');
const jobs = [];
for (const rev of ['170', '187']) for (const mode of ['webgpu', 'webgl2']) jobs.push([`three r${rev} WebGPURenderer mode=${mode} 4 shadowed spots`, `p${rev}.html`, `?mode=${mode}&n=4`]);
jobs.push(['three r187 WebGPURenderer mode=webgpu 20 shadowed spots', 'p187.html', '?mode=webgpu&n=20'], ['three r187 WebGPURenderer mode=webgl2 20 shadowed spots', 'p187.html', '?mode=webgl2&n=20']);
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const results = { versions: { electron: process.versions.electron, chrome: process.versions.chrome }, argv: process.argv.slice(2), jobs: [] };
  const flush = () => fs.writeFileSync(process.env.OUT, JSON.stringify(results, null, 1));
  for (const [name, file, query] of jobs) {
    const win = new BrowserWindow({ width: 640, height: 400, show: false, webPreferences: { backgroundThrottling: false } }); const logs = []; let crashed = null;
    win.webContents.on('console-message', (e) => { const lvl = e.level; if (lvl === 'error' || lvl === 3 || lvl === 'warning' || lvl === 2) logs.push(String(e.message).slice(0, 260)); });
    win.webContents.on('render-process-gone', (_e, d) => { crashed = 'renderer ' + d.reason; });
    const onGpu = (_e, d) => { if (d.type === 'GPU') crashed = 'GPU process ' + d.reason; }; app.on('child-process-gone', onGpu);
    let r = null; const t0 = Date.now();
    try { await win.loadURL('file://' + path.join(__dirname, file) + query);
      while (!r && !crashed && Date.now() - t0 < 150000) { r = await win.webContents.executeJavaScript('window.__probe || null').catch(() => null); if (!r) await new Promise((s) => setTimeout(s, 250)); }
    } catch (e) { crashed = crashed || String(e).slice(0, 200); }
    results.jobs.push({ name, seconds: +((Date.now() - t0) / 1000).toFixed(1), crashed, timeout: !r && !crashed, result: r, console: logs.slice(0, 5) }); flush();
    app.off('child-process-gone', onGpu); if (!win.isDestroyed()) win.destroy(); await new Promise((s) => setTimeout(s, 400));
  }
  results.gpuFeatureStatus = app.getGPUFeatureStatus(); flush(); app.quit();
});
