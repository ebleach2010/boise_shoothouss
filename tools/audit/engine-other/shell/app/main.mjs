// Native shell: Electron main process. Starts the EXISTING authoritative Node server (unmodified esbuild bundle) inside the
// app on a free localhost port, then opens the EXISTING client build in a window. Lobby codes keep working: other players
// join this host over LAN/tunnel, or the app can point at a remote dedicated server with DR_SERVER_URL.
import { app, BrowserWindow } from 'electron';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const freePort = () => new Promise((ok, bad) => { const s = net.createServer(); s.once('error', bad); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
if (process.platform === 'linux') { app.commandLine.appendSwitch('use-gl', 'angle'); app.commandLine.appendSwitch('use-angle', 'swiftshader'); app.commandLine.appendSwitch('enable-unsafe-swiftshader'); app.commandLine.appendSwitch('ignore-gpu-blocklist'); }
app.whenReady().then(async () => {
  let url = process.env.DR_SERVER_URL;
  if (!url) {
    const port = Number(process.env.DR_PORT) || await freePort();
    process.env.PORT = String(port); process.env.CLIENT_DIR = path.join(here, 'client'); process.env.MAP_FILE = path.join(here, 'assets/maps/boise.json');
    process.env.ALLOW_BOTS ??= '1';
    await import(pathToFileURL(path.join(here, 'server/server.js')).href); // the unmodified server bundle
    url = `http://127.0.0.1:${port}/`;
  }
  const win = new BrowserWindow({ width: 1280, height: 720, backgroundColor: '#000000', title: 'Downtown Rampage', webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
  console.log('[shell] loading', url, 'electron', process.versions.electron, 'chrome', process.versions.chrome, 'node', process.versions.node, process.platform, process.arch);
  await win.loadURL(url);
});
app.on('window-all-closed', () => app.quit());
