// Native app previews: iOS simulators (Mac, through simctl + optional idb) and
// Android emulators or USB phones (any OS, through adb). Each device streams
// screenshots to the window and takes taps, swipes, typing and buttons.
const { execFile, spawn } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')

const IS_MAC = process.platform === 'darwin'
const IS_WIN = process.platform === 'win32'
const EXE = IS_WIN ? '.exe' : ''

function run(cmd, args, { timeout = 60000, binary = false } = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout, maxBuffer: 64 * 1024 * 1024, encoding: binary ? 'buffer' : 'utf8', windowsHide: true }, (err, stdout, stderr) => {
      if (err) { err.stderr = String(stderr || ''); return reject(err) }
      resolve(stdout)
    })
  })
}
const errText = (e) => (e && (e.stderr || e.message) ? String(e.stderr || e.message).trim().split('\n').slice(-2).join(' ') : 'Unknown error')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// ---------- tool discovery ----------
function sdkRoot() {
  const c = [
    process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT,
    IS_MAC && path.join(os.homedir(), 'Library/Android/sdk'),
    IS_WIN && process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Android', 'Sdk'),
    !IS_MAC && !IS_WIN && path.join(os.homedir(), 'Android/Sdk'),
  ].filter(Boolean)
  return c.find((p) => fs.existsSync(p)) || null
}
function aaptPath(root) {
  const dir = path.join(root, 'build-tools')
  if (!fs.existsSync(dir)) return null
  const vers = fs.readdirSync(dir).sort().reverse()
  for (const v of vers) {
    for (const name of ['aapt2', 'aapt']) {
      const p = path.join(dir, v, name + EXE)
      if (fs.existsSync(p)) return p
    }
  }
  return null
}
let idbCache
async function findIdb() {
  if (idbCache !== undefined) return idbCache
  idbCache = null
  if (!IS_MAC) return null
  const home = os.homedir()
  const guesses = ['/opt/homebrew/bin/idb', '/usr/local/bin/idb', path.join(home, '.local/bin/idb')]
  try { for (const d of fs.readdirSync(path.join(home, 'Library/Python'))) guesses.push(path.join(home, 'Library/Python', d, 'bin/idb')) } catch {}
  idbCache = guesses.find((p) => fs.existsSync(p)) || null
  if (!idbCache) {
    try { const p = (await run('/bin/zsh', ['-lc', 'command -v idb'], { timeout: 5000 })).trim(); if (p) idbCache = p } catch {}
  }
  return idbCache
}

async function tools() {
  const root = sdkRoot()
  const adb = root && fs.existsSync(path.join(root, 'platform-tools', 'adb' + EXE)) ? path.join(root, 'platform-tools', 'adb' + EXE) : null
  const emulator = root && fs.existsSync(path.join(root, 'emulator', 'emulator' + EXE)) ? path.join(root, 'emulator', 'emulator' + EXE) : null
  let xcode = false
  if (IS_MAC) { try { await run('xcrun', ['simctl', 'help'], { timeout: 8000 }); xcode = true } catch {} }
  return { platform: process.platform, xcode, idb: !!(await findIdb()), adb, emulator, aapt: root ? aaptPath(root) : null }
}

// ---------- device list ----------
// id: "ios:<udid>", "avd:<name>" (an emulator, maybe not running) or "adb:<serial>" (a USB phone)
const avdSerial = new Map() // avd name -> emulator serial once running
async function adbDevices(adb) {
  const out = await run(adb, ['devices', '-l'], { timeout: 10000 })
  return out.split('\n').slice(1).map((l) => l.trim()).filter(Boolean).map((l) => {
    const [serial, state] = l.split(/\s+/)
    const model = (l.match(/model:(\S+)/) || [])[1]
    return { serial, state, model: model ? model.replace(/_/g, ' ') : serial }
  })
}
async function emulatorName(adb, serial) {
  try {
    const out = await run(adb, ['-s', serial, 'emu', 'avd', 'name'], { timeout: 5000 })
    return out.split('\n')[0].trim()
  } catch { return null }
}

async function list() {
  const t = await tools()
  const devices = []
  const notes = []
  if (t.xcode) {
    const json = JSON.parse(await run('xcrun', ['simctl', 'list', 'devices', 'available', '-j']))
    for (const [runtime, list] of Object.entries(json.devices)) {
      const m = runtime.match(/SimRuntime\.(iOS)-(\d+)-(\d+)/)
      if (!m) continue
      for (const d of list) {
        devices.push({ id: 'ios:' + d.udid, platform: 'ios', name: d.name, os: `iOS ${m[2]}.${m[3]}`, running: d.state === 'Booted', kind: d.name.includes('iPad') ? 'tablet' : 'phone' })
      }
    }
  } else if (IS_MAC) notes.push('ios-no-xcode')
  else notes.push('ios-mac-only')

  if (t.adb) {
    const live = (await adbDevices(t.adb)).filter((d) => d.state === 'device')
    const byAvd = new Map()
    for (const d of live) {
      if (d.serial.startsWith('emulator-')) {
        const name = await emulatorName(t.adb, d.serial)
        if (name) { byAvd.set(name, d.serial); avdSerial.set(name, d.serial) }
      } else {
        devices.push({ id: 'adb:' + d.serial, platform: 'android', name: d.model, os: 'Android phone (USB)', running: true, kind: 'phone' })
      }
    }
    if (t.emulator) {
      const avds = (await run(t.emulator, ['-list-avds'], { timeout: 15000 })).split('\n').map((s) => s.trim()).filter((s) => s && !s.startsWith('INFO'))
      for (const name of avds) {
        devices.push({ id: 'avd:' + name, platform: 'android', name: name.replace(/_/g, ' '), os: 'Android emulator', running: byAvd.has(name), kind: /tablet|tab|pad/i.test(name) ? 'tablet' : 'phone' })
      }
      if (!avds.length) notes.push('android-no-avds')
    } else notes.push('android-no-emulator')
  } else notes.push('android-no-sdk')
  if (t.xcode && !t.idb) notes.push('ios-no-idb')
  return { devices, notes, tools: { xcode: t.xcode, idb: t.idb, adb: !!t.adb, emulator: !!t.emulator } }
}

// ---------- per-device helpers ----------
function parse(id) {
  const i = id.indexOf(':')
  return { type: id.slice(0, i), key: id.slice(i + 1) }
}
async function serialOf(id) {
  const { type, key } = parse(id)
  if (type === 'adb') return key
  if (type === 'avd') {
    if (avdSerial.has(key)) return avdSerial.get(key)
    const t = await tools()
    for (const d of await adbDevices(t.adb)) {
      if (d.serial.startsWith('emulator-') && (await emulatorName(t.adb, d.serial)) === key) { avdSerial.set(key, d.serial); return d.serial }
    }
  }
  return null
}
async function adbArgs(id, args, opts) {
  const t = await tools()
  const serial = await serialOf(id)
  if (!serial) throw new Error('This device is not running')
  return run(t.adb, ['-s', serial, ...args], opts)
}

// ---------- boot / shutdown ----------
async function boot(id) {
  const { type, key } = parse(id)
  if (type === 'ios') {
    try { await run('xcrun', ['simctl', 'boot', key]) } catch (e) { if (!/Booted|current state/i.test(errText(e))) throw new Error(errText(e)) }
    await run('xcrun', ['simctl', 'bootstatus', key, '-b'], { timeout: 240000 })
    return true
  }
  if (type === 'avd') {
    const t = await tools()
    if (await serialOf(id)) return true
    const before = new Set((await adbDevices(t.adb)).map((d) => d.serial))
    const child = spawn(t.emulator, ['-avd', key, '-no-window', '-no-audio', '-no-boot-anim'], { detached: true, stdio: 'ignore', windowsHide: true })
    child.unref()
    const end = Date.now() + 240000
    let serial = null
    while (Date.now() < end && !serial) {
      await sleep(2000)
      for (const d of await adbDevices(t.adb)) {
        if (!before.has(d.serial) && d.serial.startsWith('emulator-') && (await emulatorName(t.adb, d.serial)) === key) serial = d.serial
      }
    }
    if (!serial) throw new Error('The emulator did not start. Open it once from Android Studio to check it works.')
    avdSerial.set(key, serial)
    while (Date.now() < end) {
      try { if ((await run(t.adb, ['-s', serial, 'shell', 'getprop', 'sys.boot_completed'], { timeout: 5000 })).trim() === '1') return true } catch {}
      await sleep(2000)
    }
    throw new Error('The emulator is taking too long to start')
  }
  return true // USB phones are already on
}
async function shutdown(id) {
  stopStream(id)
  const { type, key } = parse(id)
  if (type === 'ios') await run('xcrun', ['simctl', 'shutdown', key]).catch(() => {})
  if (type === 'avd') { await adbArgs(id, ['emu', 'kill']).catch(() => {}); avdSerial.delete(key) }
  return true
}

// ---------- app files ----------
async function inspectApp(file) {
  const ext = path.extname(file).toLowerCase()
  if (ext === '.app') {
    const plist = path.join(file, 'Info.plist')
    if (!fs.existsSync(plist)) throw new Error('This .app has no Info.plist')
    const id = (await run('plutil', ['-extract', 'CFBundleIdentifier', 'raw', '-o', '-', plist])).trim()
    let name = path.basename(file, '.app')
    try { name = (await run('plutil', ['-extract', 'CFBundleDisplayName', 'raw', '-o', '-', plist])).trim() || name } catch {}
    let platforms = ''
    try { platforms = (await run('plutil', ['-extract', 'CFBundleSupportedPlatforms', 'json', '-o', '-', plist])).trim() } catch {}
    if (platforms && !/Simulator/i.test(platforms)) throw new Error('This .app is built for real iPhones. Build it for a simulator (in Xcode pick a simulator, then Product > Build).')
    return { file, platform: 'ios', id, name }
  }
  if (ext === '.ipa') throw new Error('An .ipa only installs on real iPhones. Build the app for a simulator and choose the .app instead.')
  if (ext === '.apk') {
    const t = await tools()
    let id = null
    if (t.aapt) {
      try {
        const out = await run(t.aapt, ['dump', 'badging', file])
        id = (out.match(/package: name='([^']+)'/) || [])[1] || null
        const label = (out.match(/application-label:'([^']*)'/) || [])[1]
        return { file, platform: 'android', id, name: label || path.basename(file, '.apk') }
      } catch {}
    }
    return { file, platform: 'android', id, name: path.basename(file, '.apk') }
  }
  if (ext === '.aab') throw new Error('An .aab is for the Play Store. Build an .apk instead (for example ./gradlew assembleDebug).')
  throw new Error('Choose an iOS simulator .app or an Android .apk')
}

async function installAndLaunch(id, app) {
  const { type, key } = parse(id)
  if (type === 'ios') {
    if (app.platform !== 'ios') return { skipped: true }
    await run('xcrun', ['simctl', 'install', key, app.file], { timeout: 180000 })
    await run('xcrun', ['simctl', 'terminate', key, app.id]).catch(() => {})
    await run('xcrun', ['simctl', 'launch', key, app.id])
    return { ok: true }
  }
  if (app.platform !== 'android') return { skipped: true }
  let pkg = app.id
  let before = null
  if (!pkg) before = new Set((await adbArgs(id, ['shell', 'pm', 'list', 'packages', '-3'])).split('\n').map((s) => s.trim()))
  await adbArgs(id, ['install', '-r', '-t', app.file], { timeout: 300000 })
  if (!pkg) {
    const after = (await adbArgs(id, ['shell', 'pm', 'list', 'packages', '-3'])).split('\n').map((s) => s.trim())
    const fresh = after.find((p) => p && !before.has(p))
    pkg = fresh ? fresh.replace('package:', '') : null
  }
  if (pkg) {
    await adbArgs(id, ['shell', 'am', 'force-stop', pkg]).catch(() => {})
    await adbArgs(id, ['shell', 'monkey', '-p', pkg, '-c', 'android.intent.category.LAUNCHER', '1'])
  }
  return { ok: true, launched: !!pkg }
}

// ---------- screen stream ----------
const streams = new Map() // id -> { stop }
async function screenshot(id, type = 'jpeg') {
  const { type: t, key } = parse(id)
  if (t === 'ios') return run('xcrun', ['simctl', 'io', key, 'screenshot', '--type=' + type, '-'], { binary: true, timeout: 15000 })
  return adbArgs(id, ['exec-out', 'screencap', '-p'], { binary: true, timeout: 15000 })
}
function startStream(id, send) {
  if (streams.has(id)) return
  const s = { stopped: false, fast: 0 }
  streams.set(id, s)
  ;(async () => {
    let last = null
    let fails = 0
    while (!s.stopped) {
      const t0 = Date.now()
      try {
        const buf = await screenshot(id)
        fails = 0
        if (!last || !buf.equals(last)) { last = buf; send({ id, frame: buf, mime: parse(id).type === 'ios' ? 'image/jpeg' : 'image/png' }) }
      } catch (e) {
        if (++fails >= 3) { send({ id, error: errText(e) }); break }
      }
      // faster right after input, slower when nothing is happening
      const gap = Date.now() < s.fast ? 60 : 350
      await sleep(Math.max(0, gap - (Date.now() - t0)))
    }
    streams.delete(id)
  })()
}
function stopStream(id) { const s = streams.get(id); if (s) s.stopped = true }
function nudge(id) { const s = streams.get(id); if (s) s.fast = Date.now() + 2500 }
function stopAll() { for (const s of streams.values()) s.stopped = true }

// ---------- input ----------
// x, y are fractions of the screen (0..1) so one gesture can go to every device.
const idbScale = new Map()
async function iosPoints(udid) {
  if (idbScale.has(udid)) return idbScale.get(udid)
  const idb = await findIdb()
  const out = JSON.parse(await run(idb, ['describe', '--udid', udid, '--json'], { timeout: 15000 }))
  const dim = out.screen_dimensions || {}
  const size = { w: dim.width_points || dim.width / (dim.density || 1), h: dim.height_points || dim.height / (dim.density || 1) }
  idbScale.set(udid, size)
  return size
}
async function androidSize(id) {
  const out = await adbArgs(id, ['shell', 'wm', 'size'])
  const m = out.match(/Override size: (\d+)x(\d+)/) || out.match(/Physical size: (\d+)x(\d+)/)
  let w = Number(m[1]); let h = Number(m[2])
  const rot = (await adbArgs(id, ['shell', 'dumpsys', 'input']).catch(() => '')).match(/SurfaceOrientation: (\d)/)
  if (rot && (rot[1] === '1' || rot[1] === '3')) [w, h] = [h, w]
  return { w, h }
}
const ANDROID_KEYS = { home: 'KEYCODE_HOME', back: 'KEYCODE_BACK', apps: 'KEYCODE_APP_SWITCH', enter: 'KEYCODE_ENTER', backspace: 'KEYCODE_DEL' }
const IOS_KEYS = { enter: '40', backspace: '42' }

async function input(id, ev) {
  nudge(id)
  const { type, key } = parse(id)
  if (type === 'ios') {
    const idb = await findIdb()
    if (!idb) throw new Error('needs-idb')
    if (ev.kind === 'button') { if (ev.button === 'home') await run(idb, ['ui', 'button', 'HOME', '--udid', key]); return true }
    if (ev.kind === 'text') { await run(idb, ['ui', 'text', ev.text, '--udid', key]); return true }
    if (ev.kind === 'key') { if (IOS_KEYS[ev.key]) await run(idb, ['ui', 'key', IOS_KEYS[ev.key], '--udid', key]); return true }
    const p = await iosPoints(key)
    const X = (f) => String(Math.round(f * p.w)); const Y = (f) => String(Math.round(f * p.h))
    if (ev.kind === 'tap') await run(idb, ['ui', 'tap', X(ev.x), Y(ev.y), '--udid', key])
    if (ev.kind === 'swipe') await run(idb, ['ui', 'swipe', X(ev.x), Y(ev.y), X(ev.x2), Y(ev.y2), '--duration', String((ev.ms || 300) / 1000), '--udid', key])
    return true
  }
  if (ev.kind === 'button' || ev.kind === 'key') {
    const k = ANDROID_KEYS[ev.button || ev.key]
    if (k) await adbArgs(id, ['shell', 'input', 'keyevent', k])
    return true
  }
  if (ev.kind === 'text') {
    // adb input text needs spaces as %s and shell characters escaped
    const safe = ev.text.replace(/ /g, '%s').replace(/([\\"'`$&|;<>()*?!#~])/g, '\\$1')
    await adbArgs(id, ['shell', 'input', 'text', safe])
    return true
  }
  const s = await androidSize(id)
  const X = (f) => String(Math.round(f * s.w)); const Y = (f) => String(Math.round(f * s.h))
  if (ev.kind === 'tap') await adbArgs(id, ['shell', 'input', 'tap', X(ev.x), Y(ev.y)])
  if (ev.kind === 'swipe') await adbArgs(id, ['shell', 'input', 'swipe', X(ev.x), Y(ev.y), X(ev.x2), Y(ev.y2), String(ev.ms || 300)])
  return true
}

// ---------- device settings ----------
async function setAppearance(id, scheme) {
  nudge(id)
  const { type, key } = parse(id)
  if (type === 'ios') await run('xcrun', ['simctl', 'ui', key, 'appearance', scheme])
  else await adbArgs(id, ['shell', 'cmd', 'uimode', 'night', scheme === 'dark' ? 'yes' : 'no'])
  return true
}
async function rotate(id) {
  nudge(id)
  if (parse(id).type === 'ios') throw new Error('Rotate this one from the Simulator window (Open in Simulator)')
  const cur = (await adbArgs(id, ['shell', 'settings', 'get', 'system', 'user_rotation'])).trim()
  await adbArgs(id, ['shell', 'settings', 'put', 'system', 'accelerometer_rotation', '0'])
  await adbArgs(id, ['shell', 'settings', 'put', 'system', 'user_rotation', cur === '1' ? '0' : '1'])
  return true
}
// Android emulators and phones can pretend to be another screen size
async function setScreen(id, size) {
  nudge(id)
  if (parse(id).type === 'ios') throw new Error('iOS screen sizes come from the simulator you pick')
  if (!size) { await adbArgs(id, ['shell', 'wm', 'size', 'reset']); await adbArgs(id, ['shell', 'wm', 'density', 'reset']); return true }
  await adbArgs(id, ['shell', 'wm', 'size', `${size.w}x${size.h}`])
  if (size.dpi) await adbArgs(id, ['shell', 'wm', 'density', String(size.dpi)])
  return true
}
async function openUrl(id, url) {
  nudge(id)
  const { type, key } = parse(id)
  if (type === 'ios') await run('xcrun', ['simctl', 'openurl', key, url])
  else await adbArgs(id, ['shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', url])
  return true
}
async function openSimulator(id) {
  const { type, key } = parse(id)
  if (type !== 'ios') throw new Error('Only for iOS')
  await run('open', ['-a', 'Simulator', '--args', '-CurrentDeviceUDID', key])
  return true
}
async function capture(id) {
  return screenshot(id, 'png')
}

module.exports = {
  list, boot, shutdown, inspectApp, installAndLaunch, startStream, stopStream, stopAll,
  input, setAppearance, rotate, setScreen, openUrl, openSimulator, capture, errText,
}
