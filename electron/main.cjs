const { app, BrowserWindow, ipcMain, dialog, shell, nativeImage } = require('electron')
const path = require('path')
const fs = require('fs')
const { pathToFileURL } = require('url')

const DEV_URL = process.env.VITE_DEV_URL

function createWindow() {
  const win = new BrowserWindow({
    width: 1600,
    height: 1000,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#0e0f12',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 14, y: 16 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      webviewTag: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  })
  if (DEV_URL) win.loadURL(DEV_URL)
  else win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'))

  // Links that try to open new windows go to the system browser
  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url)
    return { action: 'deny' }
  })
}

// Lock down every webview: force our preload, no node
app.on('web-contents-created', (_e, contents) => {
  contents.on('will-attach-webview', (_ev, webPreferences) => {
    webPreferences.preload = path.join(__dirname, 'webview-preload.cjs')
    webPreferences.nodeIntegration = false
    webPreferences.contextIsolation = true
  })
  if (contents.getType() === 'webview') {
    contents.setWindowOpenHandler(({ url }) => {
      contents.loadURL(url)
      return { action: 'deny' }
    })
  }
})

ipcMain.on('get-webview-preload', (e) => {
  e.returnValue = pathToFileURL(path.join(__dirname, 'webview-preload.cjs')).toString()
})

ipcMain.handle('save-screenshot', async (_e, { dataUrl, name }) => {
  const dir = path.join(app.getPath('pictures'), 'Breakpoint')
  fs.mkdirSync(dir, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const file = path.join(dir, `${name.replace(/[^a-z0-9-_]+/gi, '_')}_${stamp}.png`)
  fs.writeFileSync(file, nativeImage.createFromDataURL(dataUrl).toPNG())
  return file
})

ipcMain.handle('reveal-file', (_e, file) => shell.showItemInFolder(file))

app.whenReady().then(createWindow)
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow() })
