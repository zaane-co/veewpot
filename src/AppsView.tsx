import { useCallback, useEffect, useRef, useState } from 'react'
import {
  AppWindow, Camera, ChevronLeft, Circle, Link2, Moon, Play, Power, RefreshCw, RotateCw, Smartphone, Square, Sun,
  Upload, X, ZoomIn, ZoomOut, ExternalLink, Hand,
} from 'lucide-react'
import type { NativeApp, NativeDevice, NativeInput } from './global'

const api = () => window.breakpoint.native

function load<T>(key: string, fallback: T): T {
  try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback } catch { return fallback }
}
function useStored<T>(key: string, fallback: T) {
  const [v, setV] = useState<T>(() => load(key, fallback))
  useEffect(() => { localStorage.setItem(key, JSON.stringify(v)) }, [key, v])
  return [v, setV] as const
}

// Android can pretend to be another screen: one emulator, many sizes
const ANDROID_SCREENS: { id: string; label: string; size: { w: number; h: number; dpi: number } | null }[] = [
  { id: 'real', label: 'Its own screen', size: null },
  { id: 'small', label: 'Small phone 720 x 1280', size: { w: 720, h: 1280, dpi: 320 } },
  { id: 'medium', label: 'Phone 1080 x 2400', size: { w: 1080, h: 2400, dpi: 420 } },
  { id: 'large', label: 'Large phone 1440 x 3120', size: { w: 1440, h: 3120, dpi: 560 } },
  { id: 'fold', label: 'Foldable open 1812 x 2176', size: { w: 1812, h: 2176, dpi: 420 } },
  { id: 'tablet', label: 'Tablet 1600 x 2560', size: { w: 1600, h: 2560, dpi: 320 } },
]

const NOTES: Record<string, { title: string; body: string }> = {
  'ios-no-xcode': { title: 'iPhone and iPad', body: 'Install Xcode from the Mac App Store, open it once, then press Refresh.' },
  'ios-mac-only': { title: 'iPhone and iPad', body: 'Apple only lets iOS simulators run on a Mac. Android works here.' },
  'ios-no-idb': { title: 'Tapping on iOS', body: 'You can watch iOS screens now. To tap and type on them from here, install idb in Terminal: brew install facebook/fb/idb-companion, then pip3 install fb-idb. Or use Open in Simulator on a device.' },
  'android-no-sdk': { title: 'Android', body: 'Install Android Studio, open it once so it downloads the SDK, then press Refresh.' },
  'android-no-emulator': { title: 'Android', body: 'In Android Studio, open Settings > Android SDK > SDK Tools, tick Android Emulator and install it. Plugged-in Android phones with USB debugging on already work.' },
  'android-no-avds': { title: 'Android', body: 'Create a virtual device in Android Studio > Device Manager, then press Refresh. Plugged-in Android phones with USB debugging on show up too.' },
}

type Status = 'off' | 'starting' | 'on' | 'stopping'
interface Frame { url: string; w: number; h: number }
interface Toast { msg: string; kind?: 'error' }

export function ModeSwitch({ mode, onChange }: { mode: 'web' | 'apps'; onChange: (m: 'web' | 'apps') => void }) {
  return (
    <div className="mode-switch" role="tablist">
      <button className={mode === 'web' ? 'on' : ''} onClick={() => onChange('web')}>Websites</button>
      <button className={mode === 'apps' ? 'on' : ''} onClick={() => onChange('apps')}>Apps</button>
    </div>
  )
}

export default function AppsView({ onMode }: { onMode: (m: 'web' | 'apps') => void }) {
  const [devices, setDevices] = useState<NativeDevice[]>([])
  const [notes, setNotes] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useStored<string[]>('bp.nativeSelected', [])
  const [app, setApp] = useStored<NativeApp | null>('bp.nativeApp', null)
  const [sync, setSync] = useStored<boolean>('bp.nativeSync', false)
  const [height, setHeight] = useStored<number>('bp.nativeHeight', 560)
  const [scheme, setScheme] = useStored<'light' | 'dark'>('bp.nativeScheme', 'light')
  const [screens, setScreens] = useStored<Record<string, string>>('bp.nativeScreens', {})
  const [status, setStatus] = useState<Record<string, Status>>({})
  const [frames, setFrames] = useState<Record<string, Frame>>({})
  const [picker, setPicker] = useState(false)
  const [busy, setBusy] = useState('')
  const [toast, setToast] = useState<Toast | null>(null)
  const [focus, setFocus] = useState<string | null>(null)
  const [link, setLink] = useState('')
  const [linkOpen, setLinkOpen] = useState(false)
  const [dragging, setDragging] = useState(false)
  const toastTimer = useRef<number | undefined>(undefined)
  const typed = useRef<{ id: string; text: string; timer?: number } | null>(null)

  const say = useCallback((msg: string, kind?: 'error') => {
    setToast({ msg, kind })
    window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(null), kind === 'error' ? 7000 : 3500)
  }, [])

  const refresh = useCallback(async () => {
    setLoading(true)
    const r = await api().list()
    setLoading(false)
    if (!r.ok) return say(r.error, 'error')
    setDevices(r.value.devices)
    setNotes(r.value.notes)
    setStatus((s) => {
      const next = { ...s }
      for (const d of r.value.devices) if (!next[d.id] || next[d.id] === 'off' || next[d.id] === 'on') next[d.id] = d.running ? 'on' : 'off'
      return next
    })
  }, [say])

  useEffect(() => { refresh() }, [refresh])

  // live screens
  useEffect(() => api().onFrame((m) => {
    if (m.error) {
      setStatus((s) => ({ ...s, [m.id]: 'off' }))
      return
    }
    if (!m.frame) return
    const url = URL.createObjectURL(new Blob([m.frame as Uint8Array<ArrayBuffer>], { type: m.mime }))
    const img = new Image()
    img.onload = () => setFrames((f) => {
      if (f[m.id]) URL.revokeObjectURL(f[m.id].url)
      return { ...f, [m.id]: { url, w: img.naturalWidth, h: img.naturalHeight } }
    })
    img.src = url
  }), [])

  const shown = selected.map((id) => devices.find((d) => d.id === id)).filter(Boolean) as NativeDevice[]
  const running = shown.filter((d) => status[d.id] === 'on')

  // stream every shown device that is on, stop the rest
  const runningKey = running.map((d) => d.id).join(',')
  useEffect(() => {
    const ids = runningKey ? runningKey.split(',') : []
    ids.forEach((id) => api().stream(id, true))
    return () => ids.forEach((id) => api().stream(id, false))
  }, [runningKey])

  const start = async (d: NativeDevice) => {
    setStatus((s) => ({ ...s, [d.id]: 'starting' }))
    const r = await api().boot(d.id)
    if (!r.ok) { setStatus((s) => ({ ...s, [d.id]: 'off' })); return say(`${d.name}: ${r.error}`, 'error') }
    setStatus((s) => ({ ...s, [d.id]: 'on' }))
    api().appearance(d.id, scheme)
    const sc = ANDROID_SCREENS.find((x) => x.id === screens[d.id])
    if (d.platform === 'android' && sc?.size) api().screen(d.id, sc.size)
  }
  const stop = async (d: NativeDevice) => {
    if (d.id.startsWith('adb:')) return say('This is a real phone. Unplug it to stop.')
    setStatus((s) => ({ ...s, [d.id]: 'stopping' }))
    await api().shutdown(d.id)
    setStatus((s) => ({ ...s, [d.id]: 'off' }))
    setFrames((f) => { const n = { ...f }; if (n[d.id]) URL.revokeObjectURL(n[d.id].url); delete n[d.id]; return n })
  }
  const startAll = () => shown.filter((d) => status[d.id] === 'off').forEach(start)

  const useAppFile = async (file: string) => {
    const r = await api().inspect(file)
    if (!r.ok) return say(r.error, 'error')
    setApp(r.value)
    say(`${r.value.name} is ready to install`)
  }
  const chooseApp = async () => {
    const f = await api().pickApp()
    if (f) useAppFile(f)
  }
  const install = async () => {
    if (!app) return chooseApp()
    const targets = running.filter((d) => d.platform === app.platform)
    if (!targets.length) {
      return say(app.platform === 'ios' ? 'Start an iPhone or iPad first, then install.' : 'Start an Android device first, then install.', 'error')
    }
    setBusy(`Installing ${app.name} on ${targets.length} ${targets.length === 1 ? 'device' : 'devices'}...`)
    const results = await Promise.all(targets.map(async (d) => ({ d, r: await api().install(d.id, app) })))
    setBusy('')
    const failed = results.filter((x) => !x.r.ok)
    if (failed.length) say(failed.map((x) => `${x.d.name}: ${(x.r as { error: string }).error}`).join('  '), 'error')
    else say(`${app.name} is open on ${targets.length} ${targets.length === 1 ? 'device' : 'devices'}`)
  }

  const send = useCallback(async (from: string, ev: NativeInput) => {
    const targets = sync && ev.kind !== 'button'
      ? devices.filter((d) => selected.includes(d.id) && status[d.id] === 'on').map((d) => d.id)
      : [from]
    const results = await Promise.all(targets.map((id) => api().input(id, ev)))
    const bad = results.find((r) => !r.ok) as { ok: false; error: string } | undefined
    if (bad) say(bad.error === 'needs-idb' ? 'To tap and type on iOS from here, install idb (see the Devices menu), or use Open in Simulator.' : bad.error, 'error')
  }, [devices, selected, status, sync, say])

  // typing goes to the device you last clicked
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!focus || status[focus] !== 'on') return
      const t = e.target as HTMLElement
      if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA')) return
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (e.key === 'Enter' || e.key === 'Backspace') {
        e.preventDefault()
        flushTyped()
        send(focus, { kind: 'key', key: e.key === 'Enter' ? 'enter' : 'backspace' })
        return
      }
      if (e.key.length !== 1) return
      e.preventDefault()
      const cur = typed.current && typed.current.id === focus ? typed.current : { id: focus, text: '' }
      cur.text += e.key
      window.clearTimeout(cur.timer)
      cur.timer = window.setTimeout(flushTyped, 180)
      typed.current = cur
    }
    const flushTyped = () => {
      const cur = typed.current
      typed.current = null
      if (cur && cur.text) send(cur.id, { kind: 'text', text: cur.text })
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [focus, status, send])

  const allScheme = (s: 'light' | 'dark') => {
    setScheme(s)
    running.forEach((d) => api().appearance(d.id, s))
  }
  const shoot = async (d: NativeDevice) => {
    const r = await api().capture(d.id)
    if (!r.ok) return say(r.error, 'error')
    const file = await window.breakpoint.saveScreenshot(r.value, `${d.name}${app ? ' ' + app.name : ''}`)
    say(`Saved ${file.split(/[\\/]/).pop()}`)
  }
  const shootAll = async () => {
    for (const d of running) await shoot(d)
  }
  const openLink = async () => {
    const u = link.trim()
    if (!u) return
    await Promise.all(running.map((d) => api().openUrl(d.id, u)))
    setLinkOpen(false)
    say(`Opened ${u} on ${running.length} ${running.length === 1 ? 'device' : 'devices'}`)
  }
  const setScreen = async (d: NativeDevice, id: string) => {
    setScreens((s) => ({ ...s, [d.id]: id }))
    if (status[d.id] !== 'on') return
    const r = await api().screen(d.id, ANDROID_SCREENS.find((x) => x.id === id)?.size ?? null)
    if (!r.ok) say(r.error, 'error')
  }

  const toggle = (id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]))

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault()
    setDragging(false)
    const f = e.dataTransfer.files[0]
    if (f) useAppFile(window.breakpoint.pathForFile(f))
  }

  const ios = devices.filter((d) => d.platform === 'ios')
  const android = devices.filter((d) => d.platform === 'android')
  const noteList = notes.filter((n) => NOTES[n])

  return (
    <div
      className="app"
      onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setDragging(false) }}
      onDrop={onDrop}
    >
      <header className="toolbar na-bar">
        <div className="drag-space" />
        <svg className="brand-mark" viewBox="-67 -31 134 62" aria-label="Veewpot">
          <path className="l" d="M-66.5 -5.5 A31 31 0 0 1 -5.5 -5.5 Z M-66.5 5.5 H-32 V19 H-11.51 A31 31 0 0 1 -66.5 5.5 Z" />
          <path className="r" d="M66.5 -5.5 A31 31 0 0 0 5.5 -5.5 Z M66.5 5.5 H32 V19 H11.51 A31 31 0 0 0 66.5 5.5 Z" />
        </svg>
        <ModeSwitch mode="apps" onChange={onMode} />
        <button className="na-app" title={app ? app.file : 'Choose an iOS simulator .app or an Android .apk'} onClick={chooseApp}>
          <Upload size={16} />
          <span>{app ? app.name : 'Choose app'}</span>
          {app && <span className={`na-os ${app.platform}`}>{app.platform === 'ios' ? 'iOS' : 'Android'}</span>}
        </button>
        <button className="na-primary" disabled={!!busy} onClick={install} title="Install the app on every running device and open it">
          <Play size={15} /><span>{app ? 'Install and open' : 'Install'}</span>
        </button>
        <div className="drag-fill" />
        <button title="Start every device on screen" onClick={startAll}><Power size={16} /><span>Start all</span></button>
        <button className={sync ? 'on' : ''} title={sync ? 'Synced: taps, swipes and typing go to every device' : 'Each device is controlled on its own'} onClick={() => setSync(!sync)}>
          <Hand size={16} /><span>{sync ? 'Synced' : 'Sync'}</span>
        </button>
        <div className="picker-wrap">
          <button title="Open a link or deep link on every device" onClick={() => setLinkOpen(!linkOpen)}><Link2 size={16} /></button>
          {linkOpen && (
            <form className="picker na-link" onSubmit={(e) => { e.preventDefault(); openLink() }}>
              <p className="seg-label">Open a link or deep link on every running device</p>
              <input autoFocus value={link} onChange={(e) => setLink(e.target.value)} placeholder="myapp://profile or https://..." spellCheck={false} />
              <button className="na-primary" type="submit">Open</button>
            </form>
          )}
        </div>
        <button title={scheme === 'dark' ? 'Dark mode on every device' : 'Light mode on every device'} onClick={() => allScheme(scheme === 'dark' ? 'light' : 'dark')}>
          {scheme === 'dark' ? <Moon size={16} /> : <Sun size={16} />}
        </button>
        <button title="Screenshot every running device" onClick={shootAll}><Camera size={16} /></button>
        <div className="group">
          <button title="Smaller" onClick={() => setHeight((h) => Math.max(280, h - 80))}><ZoomOut size={16} /></button>
          <button title="Bigger" onClick={() => setHeight((h) => Math.min(1100, h + 80))}><ZoomIn size={16} /></button>
        </div>
        <div className="picker-wrap">
          <button className={picker ? 'on' : ''} onClick={() => setPicker(!picker)} title="Choose devices">
            <Smartphone size={16} /><span>Devices</span><span className="na-count">{shown.length}</span>
          </button>
          {picker && (
            <div className="picker na-picker">
              <div className="na-picker-head">
                <span>Devices</span>
                <button className="link" onClick={refresh}>{loading ? 'Looking...' : 'Refresh'}</button>
              </div>
              {ios.length > 0 && <p className="seg-label">iPhone and iPad simulators</p>}
              {ios.map((d) => (
                <label key={d.id} className="picker-row">
                  <input type="checkbox" checked={selected.includes(d.id)} onChange={() => toggle(d.id)} />
                  <span className="picker-name">{d.name}</span>
                  <span className="picker-size">{d.os}</span>
                  {status[d.id] === 'on' && <span className="na-dot" />}
                </label>
              ))}
              {android.length > 0 && <p className="seg-label">Android</p>}
              {android.map((d) => (
                <label key={d.id} className="picker-row">
                  <input type="checkbox" checked={selected.includes(d.id)} onChange={() => toggle(d.id)} />
                  <span className="picker-name">{d.name}</span>
                  <span className="picker-size">{d.id.startsWith('adb:') ? 'USB phone' : 'Emulator'}</span>
                  {status[d.id] === 'on' && <span className="na-dot" />}
                </label>
              ))}
              {!loading && devices.length === 0 && <p className="na-none">No simulators or emulators found yet.</p>}
              {noteList.map((n) => (
                <div key={n} className="na-note"><b>{NOTES[n].title}</b><span>{NOTES[n].body}</span></div>
              ))}
            </div>
          )}
        </div>
      </header>

      {busy && <div className="na-busy"><RefreshCw size={14} className="spin" />{busy}</div>}

      <main className="canvas" onClick={() => { if (picker) setPicker(false); if (linkOpen) setLinkOpen(false) }}>
        {shown.length === 0 && (
          <div className="na-empty">
            <AppWindow size={36} />
            <h2>Preview your iOS and Android app on many screens</h2>
            <p>Pick iPhone, iPad and Android devices from the Devices menu, start them, then choose your app and press Install and open.</p>
            <ol>
              <li><b>iOS:</b> build for a simulator in Xcode and choose the <code>.app</code> (Mac only).</li>
              <li><b>Android:</b> choose the <code>.apk</code>. Emulators and plugged-in phones both work.</li>
              <li>Drop the app file anywhere in this window to load it.</li>
            </ol>
            <button className="na-primary" onClick={() => { setPicker(true); if (!devices.length) refresh() }}><Smartphone size={15} />Choose devices</button>
            {noteList.length > 0 && (
              <div className="na-notes">
                {noteList.map((n) => <div key={n} className="na-note"><b>{NOTES[n].title}</b><span>{NOTES[n].body}</span></div>)}
              </div>
            )}
          </div>
        )}
        {shown.map((d) => (
          <DeviceCard
            key={d.id}
            d={d}
            height={height}
            status={status[d.id] || 'off'}
            frame={frames[d.id]}
            focused={focus === d.id}
            synced={sync}
            screen={screens[d.id] || 'real'}
            onFocus={() => setFocus(d.id)}
            onStart={() => start(d)}
            onStop={() => stop(d)}
            onRemove={() => toggle(d.id)}
            onInput={(ev) => send(d.id, ev)}
            onShot={() => shoot(d)}
            onRotate={async () => { const r = await api().rotate(d.id); if (!r.ok) say(r.error, 'error') }}
            onSimulator={async () => { const r = await api().openSimulator(d.id); if (!r.ok) say(r.error, 'error') }}
            onScreen={(id) => setScreen(d, id)}
          />
        ))}
      </main>

      {dragging && <div className="drop">Drop an .app or .apk to load it</div>}
      {toast && (
        <div className={`toast na-toast ${toast.kind === 'error' ? 'err' : ''}`}>
          <span>{toast.msg}</span>
          <button onClick={() => setToast(null)}><X size={14} /></button>
        </div>
      )}
    </div>
  )
}

function DeviceCard(p: {
  d: NativeDevice; height: number; status: Status; frame?: Frame; focused: boolean; synced: boolean; screen: string
  onFocus: () => void; onStart: () => void; onStop: () => void; onRemove: () => void
  onInput: (ev: NativeInput) => void; onShot: () => void; onRotate: () => void; onSimulator: () => void; onScreen: (id: string) => void
}) {
  const { d, frame, status } = p
  const down = useRef<{ x: number; y: number; t: number } | null>(null)
  const ratio = frame ? frame.w / frame.h : d.kind === 'tablet' ? 0.75 : 0.46
  const h = p.height
  const w = Math.round(h * ratio)
  const at = (e: React.PointerEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) }
  }
  const on = status === 'on'
  return (
    <div className={`device na-device ${p.focused ? 'locked' : ''}`} onMouseDown={p.onFocus}>
      <div className="device-bar" style={{ width: Math.max(w, 220) }}>
        <div className="device-title">
          <span className={`na-os ${d.platform}`}>{d.platform === 'ios' ? 'iOS' : 'Android'}</span>
          <span className="device-name">{d.name}</span>
          <span className="device-size">{frame ? `${frame.w} x ${frame.h}` : d.os}</span>
        </div>
        <div className="device-actions na-actions">
          {on && <button title="Home" onClick={() => p.onInput({ kind: 'button', button: 'home' })}><Circle size={13} /></button>}
          {on && d.platform === 'android' && <button title="Back" onClick={() => p.onInput({ kind: 'button', button: 'back' })}><ChevronLeft size={14} /></button>}
          {on && d.platform === 'android' && <button title="Recent apps" onClick={() => p.onInput({ kind: 'button', button: 'apps' })}><Square size={12} /></button>}
          {on && d.platform === 'android' && <button title="Rotate" onClick={p.onRotate}><RotateCw size={14} /></button>}
          {on && <button title="Screenshot" onClick={p.onShot}><Camera size={14} /></button>}
          {d.platform === 'ios' && on && <button title="Open in Simulator" onClick={p.onSimulator}><ExternalLink size={14} /></button>}
          {on && !d.id.startsWith('adb:') && <button title="Shut down" onClick={p.onStop}><Power size={14} /></button>}
          <button title="Remove from screen" onClick={p.onRemove}><X size={14} /></button>
        </div>
      </div>
      {d.platform === 'android' && (
        <select className="na-screen" value={p.screen} onChange={(e) => p.onScreen(e.target.value)} title="Make this Android device act like another screen size" style={{ width: Math.max(w, 220) }}>
          {ANDROID_SCREENS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
        </select>
      )}
      <div
        className={`na-screen-box ${d.kind}`}
        style={{ width: w, height: h }}
        onPointerDown={(e) => { if (!on) return; e.currentTarget.setPointerCapture(e.pointerId); down.current = { ...at(e), t: Date.now() } }}
        onPointerUp={(e) => {
          const s = down.current
          down.current = null
          if (!s || !on) return
          const end = at(e)
          const moved = Math.hypot(end.x - s.x, (end.y - s.y) / ratio)
          if (moved < 0.015) p.onInput({ kind: 'tap', x: s.x, y: s.y })
          else p.onInput({ kind: 'swipe', x: s.x, y: s.y, x2: end.x, y2: end.y, ms: Math.min(1000, Math.max(120, Date.now() - s.t)) })
        }}
      >
        {on && frame && <img src={frame.url} alt={`${d.name} screen`} draggable={false} />}
        {on && !frame && <div className="na-wait"><RefreshCw size={18} className="spin" /><span>Connecting to the screen...</span></div>}
        {status === 'starting' && <div className="na-wait"><RefreshCw size={18} className="spin" /><span>Starting {d.name}...</span><small>The first start can take a minute</small></div>}
        {status === 'stopping' && <div className="na-wait"><span>Shutting down...</span></div>}
        {status === 'off' && (
          <div className="na-wait">
            <button className="na-primary" onClick={p.onStart}><Power size={15} />Start</button>
            <small>{d.os}</small>
          </div>
        )}
        {p.synced && on && <span className="na-sync-badge">Synced</span>}
      </div>
    </div>
  )
}
