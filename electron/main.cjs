const {
  app, BrowserWindow, ipcMain, dialog, shell, nativeImage, globalShortcut,
  Tray, Menu, screen, webContents, session, nativeTheme,
} = require('electron')
const path = require('path')
const fs = require('fs')
const { pathToFileURL } = require('url')
const { execFile } = require('child_process')
const { listServers, cachedServers } = require('./servers.cjs')
const { openSource } = require('./source.cjs')
const staticServer = require('./static.cjs')
const phone = require('./phone.cjs')
const browserLogin = require('./browser-login.cjs')
const { fullPage: stitchFullPage } = require('./fullpage.cjs')
const native = require('./native.cjs')

const DEV_URL = process.env.VITE_DEV_URL
const APP_DIR = path.join(__dirname, '..')
const HOTKEY = process.platform === 'win32' ? 'Control+Shift+Alt+V' : 'Control+Shift+B'
let mainWindow = null
// Capture mode: VEEWPOT_CAPTURE=shots.json takes app screenshots, using a throwaway profile
const CAPTURE = process.env.VEEWPOT_CAPTURE
if (CAPTURE) app.setPath('userData', path.join(require('os').tmpdir(), 'veewpot-capture'))
let tray = null
let rendererReady = false
let recents = []
const pendingOpen = []

if (!app.requestSingleInstanceLock()) app.quit()
app.on('second-instance', (_e, argv, cwd) => { showMain(); handleArgs(argv.slice(1), cwd) })

// ---------- windows ----------
function makeWindow({ width, height, hash, minWidth = 900, minHeight = 600 }) {
  const win = new BrowserWindow({
    width, height, minWidth, minHeight,
    backgroundColor: '#0e0f12',
    ...(process.platform === 'darwin' ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 14, y: 16 } } : { autoHideMenuBar: true, icon: path.join(__dirname, 'icon.png') }),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), webviewTag: true, contextIsolation: true, nodeIntegration: false },
  })
  if (DEV_URL) win.loadURL(DEV_URL + (hash ? '#' + hash : ''))
  else win.loadFile(path.join(APP_DIR, 'dist', 'index.html'), hash ? { hash } : undefined)
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' } })
  return win
}

function showMain() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    mainWindow = makeWindow({ width: 1600, height: 1000 })
    mainWindow.webContents.on('did-start-loading', () => { rendererReady = false })
    mainWindow.on('closed', () => { mainWindow = null; rendererReady = false })
  }
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

function openInApp(payload) {
  if (mainWindow && rendererReady) mainWindow.webContents.send('bp-open', payload)
  else pendingOpen.push(payload)
}

// ---------- command line: bp <url|port|folder> --devices a,b ----------
async function handleArgs(args, cwd = process.cwd()) {
  let devices = [], target = ''
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a === '--devices' || a === '-d') { devices = (args[++i] || '').split(','); continue }
    if (a.startsWith('--devices=')) { devices = a.slice(10).split(','); continue }
    if (a.startsWith('-')) continue
    if (/^\d+$/.test(a)) { target = `http://localhost:${a}`; continue }
    const abs = path.resolve(cwd, a)
    if (abs === APP_DIR || abs === process.execPath) continue
    if (fs.existsSync(abs)) { try { target = await staticServer.serve(abs) } catch {} ; continue }
    if (/^(https?:\/\/|localhost|127\.|[\w-]+(\.[\w-]+)+)/i.test(a)) target = a
  }
  if (target || devices.length) openInApp({ url: target, devices: devices.filter(Boolean) })
}

// ---------- every webview: our preload, no node ----------
app.on('web-contents-created', (_e, contents) => {
  contents.on('will-attach-webview', (_ev, prefs) => {
    prefs.preload = path.join(__dirname, 'webview-preload.cjs')
    prefs.nodeIntegration = false
    prefs.contextIsolation = true
  })
  if (contents.getType() === 'webview') {
    contents.setWindowOpenHandler(({ url, disposition }) => {
      // Real popups (sign-in with Google etc.) open as a small window sharing the session
      if (disposition === 'new-window') {
        return { action: 'allow', overrideBrowserWindowOptions: { width: 520, height: 720, webPreferences: { partition: 'persist:breakpoint' } } }
      }
      contents.loadURL(url)
      return { action: 'deny' }
    })
  }
})

// ---------- sync hub: windows <-> windows <-> phone ----------
function broadcast(msg, except) {
  for (const w of BrowserWindow.getAllWindows()) if (w.webContents !== except) w.webContents.send('hub', msg)
}
ipcMain.on('hub', (e, msg) => { broadcast(msg, e.sender); phone.forward(msg) })
phone.onMessage((msg) => broadcast(msg))

// The phone shares the desktop session: same cookies, same saved sign-ins
const bpSession = () => session.fromPartition('persist:breakpoint')
function parseSetCookie(url, header) {
  const [pair, ...attrs] = header.split(';')
  const i = pair.indexOf('=')
  if (i < 1) return null
  const c = { url, name: pair.slice(0, i).trim(), value: pair.slice(i + 1).trim() }
  for (const a of attrs) {
    const [k, ...v] = a.trim().split('=')
    const key = k.toLowerCase(), val = v.join('=')
    if (key === 'path') c.path = val
    else if (key === 'domain') c.domain = val
    else if (key === 'secure') c.secure = true
    else if (key === 'httponly') c.httpOnly = true
    else if (key === 'max-age') c.expirationDate = Date.now() / 1000 + Number(val)
    else if (key === 'expires' && c.expirationDate === undefined) { const t = Date.parse(val); if (!isNaN(t)) c.expirationDate = t / 1000 }
    else if (key === 'samesite') c.sameSite = { lax: 'lax', strict: 'strict', none: 'no_restriction' }[val.toLowerCase()] || 'unspecified'
  }
  return c
}
phone.configure({
  getCookies: async (url) => (await bpSession().cookies.get({ url })).map((c) => [c.name, c.value]),
  setCookie: async (url, header) => {
    const c = parseSetCookie(url, header)
    if (!c) return
    if (c.expirationDate !== undefined && c.expirationDate * 1000 < Date.now()) return bpSession().cookies.remove(url, c.name)
    return bpSession().cookies.set(c)
  },
  getStorage: async (origin) => {
    for (const wc of webContents.getAllWebContents()) {
      if (wc.getType() !== 'webview') continue
      try {
        if (new URL(wc.getURL()).origin !== origin) continue
        return await wc.executeJavaScript('JSON.stringify(Object.assign({}, localStorage))')
      } catch {}
    }
    return '{}'
  },
})

// ---------- screenshots ----------
const stamp = () => new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
const safe = (s) => s.replace(/[^a-z0-9-_]+/gi, '_')
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json')
const readSettings = () => { try { return JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) } catch { return {} } }
const writeSettings = (patch) => fs.writeFileSync(settingsFile(), JSON.stringify({ ...readSettings(), ...patch }, null, 2))
function shotsDir() {
  const chosen = readSettings().shotsDir
  const dir = chosen && fs.existsSync(chosen) ? chosen : path.join(app.getPath('pictures'), 'Veewpot')
  fs.mkdirSync(dir, { recursive: true })
  return dir
}
async function fullPage(wcId) {
  const wc = webContents.fromId(wcId)
  if (!wc) throw new Error('device gone')
  return stitchFullPage(wc)
}
ipcMain.handle('save-screenshot', (_e, { dataUrl, name }) => {
  // Save only. Copying happens in the window (clipboard.writeImage is gone in Electron 45).
  const png = nativeImage.createFromDataURL(dataUrl).toPNG()
  if (!png.length) throw new Error('The capture came back empty')
  const file = path.join(shotsDir(), `${safe(name)}_${stamp()}.png`)
  fs.writeFileSync(file, png)
  return file
})
ipcMain.handle('capture-all', async (_e, list) => {
  const dir = path.join(shotsDir(), `full-pages_${stamp()}`)
  fs.mkdirSync(dir, { recursive: true })
  let count = 0
  for (const { wcId, name } of list) {
    try { fs.writeFileSync(path.join(dir, `${safe(name)}.png`), await fullPage(wcId)); count++ } catch (err) { console.error(err) }
  }
  return { dir, count }
})
// ---------- screenshot folder + tray ----------
ipcMain.handle('shots-dir', () => shotsDir())
ipcMain.handle('shots-dir-choose', async (e) => {
  const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), {
    title: 'Save screenshots to', defaultPath: shotsDir(), buttonLabel: 'Save here', properties: ['openDirectory', 'createDirectory'],
  })
  if (!r.canceled) writeSettings({ shotsDir: r.filePaths[0] })
  return shotsDir()
})
const thumbs = new Map()
ipcMain.handle('shots-list', async () => {
  const dir = shotsDir()
  const files = []
  const walk = (d, depth) => {
    for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
      const f = path.join(d, ent.name)
      if (ent.isDirectory() && depth < 1) walk(f, depth + 1)
      else if (/\.png$/i.test(ent.name)) files.push({ file: f, mtime: fs.statSync(f).mtimeMs })
    }
  }
  try { walk(dir, 0) } catch {}
  files.sort((a, b) => b.mtime - a.mtime)
  return Promise.all(files.slice(0, 60).map(async ({ file, mtime }) => {
    const key = file + mtime
    if (!thumbs.has(key)) {
      try { thumbs.set(key, (await nativeImage.createThumbnailFromPath(file, { width: 320, height: 320 })).toDataURL()) }
      catch { thumbs.set(key, nativeImage.createFromPath(file).resize({ width: 320 }).toDataURL()) }
    }
    const rel = path.relative(dir, file)
    return { file, mtime, thumb: thumbs.get(key), name: path.basename(file, '.png'), group: rel.includes(path.sep) ? path.dirname(rel) : '' }
  }))
})
ipcMain.handle('shots-open', (_e, file) => shell.openPath(file))
ipcMain.handle('shots-copy', (_e, file) => nativeImage.createFromPath(file).toDataURL())
ipcMain.handle('shots-trash', (_e, file) => shell.trashItem(file))
ipcMain.on('start-drag', (e, file) => {
  e.sender.startDrag({ file, icon: nativeImage.createFromPath(file).resize({ width: 96 }) })
})
ipcMain.handle('reveal-file', (_e, file) => {
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) shell.openPath(file)
  else shell.showItemInFolder(file)
})

// ---------- servers, source, folders, phone ----------
const selfPorts = () => [staticServer.port(), phone.port(), DEV_URL ? +new URL(DEV_URL).port : 0].filter(Boolean)
ipcMain.handle('list-servers', () => listServers(selfPorts()))
ipcMain.handle('open-source', (e, { pageUrl, hints }) => openSource({
  pageUrl, hints, staticRoot: staticServer.root(), staticPort: staticServer.port(),
  servers: cachedServers(), win: BrowserWindow.fromWebContents(e.sender),
}))
ipcMain.handle('serve-path', (_e, p) => staticServer.serve(p))
ipcMain.handle('pick-folder', async (e) => {
  const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), {
    title: 'Preview a folder or HTML file', properties: ['openDirectory', 'openFile'],
  })
  return r.canceled ? null : staticServer.serve(r.filePaths[0])
})
// ---------- native apps (iOS simulators, Android emulators and phones) ----------
const nativeCall = (fn) => async (_e, ...args) => {
  try { return { ok: true, value: await fn(...args) } } catch (err) { return { ok: false, error: err.message === 'needs-idb' ? 'needs-idb' : native.errText(err) } }
}
ipcMain.handle('native-list', nativeCall(() => native.list()))
ipcMain.handle('native-boot', nativeCall((id) => native.boot(id)))
ipcMain.handle('native-shutdown', nativeCall((id) => native.shutdown(id)))
ipcMain.handle('native-inspect', nativeCall((file) => native.inspectApp(file)))
ipcMain.handle('native-install', nativeCall((id, appInfo) => native.installAndLaunch(id, appInfo)))
ipcMain.handle('native-input', nativeCall((id, ev) => native.input(id, ev)))
ipcMain.handle('native-appearance', nativeCall((id, scheme) => native.setAppearance(id, scheme)))
ipcMain.handle('native-rotate', nativeCall((id) => native.rotate(id)))
ipcMain.handle('native-screen', nativeCall((id, size) => native.setScreen(id, size)))
ipcMain.handle('native-open-url', nativeCall((id, url) => native.openUrl(id, url)))
ipcMain.handle('native-open-simulator', nativeCall((id) => native.openSimulator(id)))
ipcMain.handle('native-capture', nativeCall(async (id) => 'data:image/png;base64,' + (await native.capture(id)).toString('base64')))
ipcMain.on('native-stream', (e, { id, on }) => {
  if (!on) return native.stopStream(id)
  const wc = e.sender
  native.startStream(id, (msg) => { if (!wc.isDestroyed()) wc.send('native-frame', msg) })
})
ipcMain.handle('native-pick-app', async (e) => {
  const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), {
    title: 'Choose an iOS simulator .app or an Android .apk',
    properties: ['openFile'],
    filters: [{ name: 'Apps', extensions: ['app', 'apk', 'ipa', 'aab'] }],
  })
  return r.canceled ? null : r.filePaths[0]
})
ipcMain.handle('set-safe-area', async (_e, { wcId, insets }) => {
  const wc = webContents.fromId(wcId)
  if (!wc) return false
  const dbg = wc.debugger
  if (!insets && !dbg.isAttached()) return true
  try {
    if (!dbg.isAttached()) dbg.attach('1.3')
    await dbg.sendCommand('Emulation.setSafeAreaInsetsOverride', { insets: insets ? { top: insets.top, bottom: insets.bottom, left: 0, right: 0 } : {} })
    return true
  } catch { return false }
})
ipcMain.handle('set-color-scheme', async (_e, { wcId, scheme }) => {
  const wc = webContents.fromId(wcId)
  if (!wc) return false
  const dbg = wc.debugger
  if (!scheme && !dbg.isAttached()) return true
  try {
    if (!dbg.isAttached()) dbg.attach('1.3')
    await dbg.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme || '' }] })
    return true
  } catch { return false }
})
// Touch emulation for phones and tablets: touch events, pointer: coarse, hover: none,
// and mouse drags turned into finger swipes (like Chrome's device mode)
ipcMain.handle('set-touch', async (_e, { wcId, on }) => {
  const wc = webContents.fromId(wcId)
  if (!wc) return false
  const dbg = wc.debugger
  if (!on && !dbg.isAttached()) return true
  try {
    if (!dbg.isAttached()) dbg.attach('1.3')
    await dbg.sendCommand('Emulation.setTouchEmulationEnabled', on ? { enabled: true, maxTouchPoints: 5 } : { enabled: false })
    await dbg.sendCommand('Emulation.setEmitTouchEventsForMouse', on ? { enabled: true, configuration: 'mobile' } : { enabled: false })
    return true
  } catch { return false }
})
// Network throttling per device (speeds in bytes/sec, latency in ms; same presets as Chrome)
const NETWORKS = {
  fast4g: { offline: false, latency: 150, downloadThroughput: 1.44e6, uploadThroughput: 84375 },
  slow4g: { offline: false, latency: 562.5, downloadThroughput: 51200, uploadThroughput: 46875 },
  '3g': { offline: false, latency: 2000, downloadThroughput: 50000, uploadThroughput: 50000 },
  offline: { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 },
}
ipcMain.handle('set-network', async (_e, { wcId, preset }) => {
  const wc = webContents.fromId(wcId)
  if (!wc) return false
  const dbg = wc.debugger
  const cond = NETWORKS[preset]
  if (!cond && !dbg.isAttached()) return true
  try {
    if (!dbg.isAttached()) dbg.attach('1.3')
    await dbg.sendCommand('Network.enable')
    await dbg.sendCommand('Network.emulateNetworkConditions', cond || { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 })
    return true
  } catch { return false }
})
ipcMain.on('set-app-theme', (_e, theme) => { nativeTheme.themeSource = theme })
// Sign-in window: log in to the site in a full window that shares the devices' session
ipcMain.handle('login-window', (e, url) => new Promise((resolve) => {
  let host = url
  try { host = new URL(url).host } catch {}
  const win = new BrowserWindow({
    width: 1100, height: 820, title: `Sign in to ${host}`, parent: BrowserWindow.fromWebContents(e.sender) || undefined,
    webPreferences: { partition: 'persist:breakpoint', contextIsolation: true, nodeIntegration: false },
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'allow', overrideBrowserWindowOptions: { width: 520, height: 720, webPreferences: { partition: 'persist:breakpoint' } } }))
  win.loadURL(url).catch(() => {})
  win.on('closed', () => resolve(true))
}))
ipcMain.handle('login-browsers', () => browserLogin.listBrowsers())
ipcMain.handle('login-open', (_e, { id, url }) => browserLogin.openInBrowser(id, url))
ipcMain.handle('login-import', (_e, { id, url }) => browserLogin.importCookies(id, url, (c) => bpSession().cookies.set(c)))
ipcMain.handle('phone-start', (_e, url) => phone.start(url))
ipcMain.handle('phone-stop', () => phone.stop())
ipcMain.on('set-recents', (_e, list) => { recents = list })
ipcMain.handle('bp-pending', () => { rendererReady = true; return pendingOpen.splice(0) })
ipcMain.on('get-webview-preload', (e) => {
  e.returnValue = pathToFileURL(path.join(__dirname, 'webview-preload.cjs')).toString()
})

// ---------- pop a device out into its own window ----------
ipcMain.on('popout', (_e, { id, name, url, width, height }) => {
  const wa = screen.getPrimaryDisplay().workAreaSize
  const zoom = Math.min(1, (wa.height - 140) / height, (wa.width - 80) / width)
  const hash = new URLSearchParams({ popout: id, url, zoom: String(+zoom.toFixed(3)) }).toString()
  const w = makeWindow({ width: Math.max(260, Math.round(width * zoom) + 48), height: Math.round(height * zoom) + 112, hash, minWidth: 200, minHeight: 200 })
  w.setTitle(name)
})

// ---------- grab the URL from the browser you're looking at ----------
const osa = (script) => new Promise((r) => execFile('osascript', ['-e', script], { timeout: 3000 }, (_e, out) => r((out || '').trim())))
// Windows: read the address bar of the browser in front, using accessibility (UI Automation)
const WIN_URL_SCRIPT = `
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
Add-Type @"
using System; using System.Runtime.InteropServices;
public class Fg { [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p); }
"@
$h = [Fg]::GetForegroundWindow(); $procId = 0; [void][Fg]::GetWindowThreadProcessId($h, [ref]$procId)
$name = (Get-Process -Id $procId).ProcessName
if ($name -notmatch '^(chrome|msedge|brave|vivaldi|opera|arc)$') { exit }
$root = [System.Windows.Automation.AutomationElement]::FromHandle($h)
$cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Edit)
$e = $root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $cond)
if ($e) { $e.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).Current.Value }
`
function winBrowserUrl() {
  const encoded = Buffer.from(WIN_URL_SCRIPT, 'utf16le').toString('base64')
  return new Promise((r) => execFile('powershell', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
    { timeout: 6000 }, (_e, out) => {
      const v = (out || '').trim().split(/\r?\n/).pop() || ''
      r(!v ? '' : /^[a-z]+:\/\//i.test(v) ? v : 'https://' + v)
    }))
}
async function frontBrowserUrl() {
  if (process.platform === 'win32') return winBrowserUrl()
  const front = await osa('tell application "System Events" to get name of first application process whose frontmost is true')
  if (front === 'Safari') return osa('tell application "Safari" to get URL of front document')
  if (['Google Chrome', 'Brave Browser', 'Arc', 'Microsoft Edge', 'Chromium', 'Vivaldi', 'Opera'].includes(front)) {
    return osa(`tell application "${front}" to get URL of active tab of front window`)
  }
  return ''
}
async function grabFromBrowser() {
  const url = await frontBrowserUrl()
  showMain()
  if (/^https?:/.test(url)) openInApp({ url })
}

// ---------- menu bar icon ----------
function trayIcon() {
  if (process.platform !== 'darwin') return nativeImage.createFromPath(path.join(__dirname, 'icon.png')).resize({ width: 16, height: 16 })
  const img = nativeImage.createFromPath(path.join(__dirname, 'trayTemplate.png'))
  img.setTemplateImage(true)
  return img
}
function trayMenu() {
  const servers = cachedServers()
  const go = (url) => () => { showMain(); openInApp({ url }) }
  return Menu.buildFromTemplate([
    { label: 'Open Veewpot', click: showMain },
    { label: 'Preview current browser tab', accelerator: HOTKEY, click: grabFromBrowser },
    { type: 'separator' },
    { label: 'Local servers', enabled: false },
    ...(servers.length ? servers.map((s) => ({ label: `${s.name}   :${s.port}`, click: go(s.url) })) : [{ label: 'None running', enabled: false }]),
    ...(recents.length ? [{ type: 'separator' }, { label: 'Recent', enabled: false },
      ...recents.slice(0, 8).map((u) => ({ label: u.replace(/^https?:\/\//, '').slice(0, 48), click: go(u) }))] : []),
    { type: 'separator' },
    { label: 'Quit Veewpot', role: 'quit' },
  ])
}

app.whenReady().then(() => {
  // A plain Chrome user agent: some sign-in pages refuse anything that says Electron
  const ua = app.userAgentFallback.replace(/\s(Electron|breakpoint|veewpot)\/\S+/gi, '')
  app.userAgentFallback = ua
  bpSession().setUserAgent(ua)
  if (process.platform === 'darwin' && !app.isPackaged) app.dock.setIcon(path.join(__dirname, '..', 'build', 'icon.png'))
  showMain()
  if (CAPTURE) return runCapture()
  handleArgs(process.argv.slice(1))
  tray = new Tray(trayIcon())
  tray.setToolTip('Veewpot')
  const pop = async () => { await listServers(selfPorts()).catch(() => {}); tray.popUpContextMenu(trayMenu()) }
  tray.on('click', pop)
  tray.on('right-click', pop)
  globalShortcut.register(HOTKEY, grabFromBrowser)
})
app.on('will-quit', () => { globalShortcut.unregisterAll(); native.stopAll() })
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
app.on('activate', () => { if (!mainWindow) showMain() })

async function runCapture() {
  const plan = JSON.parse(fs.readFileSync(CAPTURE, 'utf8'))
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const wc = mainWindow.webContents
  setTimeout(() => app.exit(1), 10 * 60 * 1000)
  mainWindow.setAlwaysOnTop(true, 'screen-saver')
  await new Promise((r) => (wc.isLoading() ? wc.once('did-finish-load', r) : r()))
  await wait(2000)
  for (const shot of plan.shots) {
    mainWindow.setContentSize(shot.width || 1600, shot.height || 1000)
    await wc.executeJavaScript(`localStorage.clear(); Object.entries(${JSON.stringify(shot.state || {})}).forEach(([k, v]) => localStorage.setItem(k, JSON.stringify(v)))`)
    wc.reload()
    await new Promise((r) => wc.once('did-finish-load', r))
    if (plan.css) await wc.insertCSS(plan.css)
    await wait(shot.wait || 6000)
    if (shot.js) { await wc.executeJavaScript(shot.js); await wait(shot.after || 1500) }
    if (shot.altClick) {
      // Real Alt+click then Alt+hover on an element in the last device
      const views = webContents.getAllWebContents().filter((c) => c.getType() === 'webview')
      const v = views[views.length - 1]
      const r = await v.executeJavaScript(`(() => { const b = document.querySelector(${JSON.stringify(shot.altClick)}).getBoundingClientRect(); return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) } })()`)
      const ev = (type, extra = {}) => v.sendInputEvent({ type, x: r.x, y: r.y, modifiers: ['alt'], ...extra })
      ev('mouseMove'); ev('mouseDown', { button: 'left', clickCount: 1 }); ev('mouseUp', { button: 'left', clickCount: 1 })
      await wait(2500)
      ev('mouseMove'); await wait(400)
    }
    // Settle pages that animate text in and out, so every device shows its content
    const settle = `(() => { try { document.getAnimations().forEach((a) => { try { a.finish() } catch {} });
      for (const el of document.querySelectorAll('h1,h2,h3,p,a,button,span,img,div')) {
        const r = el.getBoundingClientRect(); if (r.top > innerHeight || r.bottom < 0 || !r.width || r.width * r.height > innerWidth * innerHeight * 0.5) continue
        const cs = getComputedStyle(el); if (cs.visibility === 'hidden' || cs.display === 'none') continue
        if (parseFloat(cs.opacity) < 1) { el.style.setProperty('opacity', '1', 'important'); el.style.setProperty('transform', 'none', 'important'); el.style.setProperty('filter', 'none', 'important') }
      } } catch {} })()`
    for (const c of webContents.getAllWebContents()) if (c.getType() === 'webview') { try { await c.executeJavaScript(settle) } catch {} }
    await wait(800)
    mainWindow.show(); mainWindow.focus()
    let img = null
    for (let i = 0; i < 4 && !img; i++) { try { img = await wc.capturePage() } catch { await wait(1500) } }
    if (!img) { console.error('capture failed: ' + shot.name); continue }
    fs.writeFileSync(path.join(plan.out, shot.name + '.png'), img.toPNG())
  }
  app.exit(0)
}
