// Runs in the page before the game does. The page gets no Node access: just this small, read-only description
// of where it is running, plus two requests it may make of the shell.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('drDesktop', {
  platform: process.platform, arch: process.arch, versions: { electron: process.versions.electron, chrome: process.versions.chrome },
  info: () => ipcRenderer.invoke('dr:info'),           // { port, lan, lanUrls, local, version }
  toggleFullscreen: () => ipcRenderer.invoke('dr:fullscreen'),
});
