const { contextBridge, ipcRenderer, webUtils } = require('electron')
const listen = (channel) => (cb) => {
  const f = (_e, m) => cb(m)
  ipcRenderer.on(channel, f)
  return () => ipcRenderer.removeListener(channel, f)
}
contextBridge.exposeInMainWorld('breakpoint', {
  webviewPreload: ipcRenderer.sendSync('get-webview-preload'),
  saveScreenshot: (dataUrl, name) => ipcRenderer.invoke('save-screenshot', { dataUrl, name }),
  captureAll: (list) => ipcRenderer.invoke('capture-all', list),
  revealFile: (file) => ipcRenderer.invoke('reveal-file', file),
  startDrag: (file) => ipcRenderer.send('start-drag', file),
  listServers: () => ipcRenderer.invoke('list-servers'),
  openSource: (pageUrl, hints) => ipcRenderer.invoke('open-source', { pageUrl, hints }),
  pathForFile: (file) => webUtils.getPathForFile(file),
  servePath: (p) => ipcRenderer.invoke('serve-path', p),
  pickFolder: () => ipcRenderer.invoke('pick-folder'),
  phoneStart: (url) => ipcRenderer.invoke('phone-start', url),
  phoneStop: () => ipcRenderer.invoke('phone-stop'),
  hubSend: (msg) => ipcRenderer.send('hub', msg),
  onHub: listen('hub'),
  onOpen: listen('bp-open'),
  pending: () => ipcRenderer.invoke('bp-pending'),
  popout: (info) => ipcRenderer.send('popout', info),
  setRecents: (list) => ipcRenderer.send('set-recents', list),
  shotsDir: () => ipcRenderer.invoke('shots-dir'),
  chooseShotsDir: () => ipcRenderer.invoke('shots-dir-choose'),
  listShots: () => ipcRenderer.invoke('shots-list'),
  openShot: (f) => ipcRenderer.invoke('shots-open', f),
  copyShot: (f) => ipcRenderer.invoke('shots-copy', f),
  trashShot: (f) => ipcRenderer.invoke('shots-trash', f),
  setColorScheme: (wcId, scheme) => ipcRenderer.invoke('set-color-scheme', { wcId, scheme }),
  setAppTheme: (theme) => ipcRenderer.send('set-app-theme', theme),
  setNetwork: (wcId, preset) => ipcRenderer.invoke('set-network', { wcId, preset }),
  setTouch: (wcId, on) => ipcRenderer.invoke('set-touch', { wcId, on }),
  setSafeArea: (wcId, insets) => ipcRenderer.invoke('set-safe-area', { wcId, insets }),
  platform: process.platform,
  loginWindow: (url) => ipcRenderer.invoke('login-window', url),
  loginBrowsers: () => ipcRenderer.invoke('login-browsers'),
  loginOpen: (id, url) => ipcRenderer.invoke('login-open', { id, url }),
  loginImport: (id, url) => ipcRenderer.invoke('login-import', { id, url }),
})
