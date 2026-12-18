const { contextBridge, ipcRenderer } = require('electron')
contextBridge.exposeInMainWorld('breakpoint', {
  webviewPreload: ipcRenderer.sendSync('get-webview-preload'),
  saveScreenshot: (dataUrl, name) => ipcRenderer.invoke('save-screenshot', { dataUrl, name }),
  revealFile: (file) => ipcRenderer.invoke('reveal-file', file),
})
