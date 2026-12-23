import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ArrowLeft, ArrowRight, FolderOpen, Images, Lock, LockOpen, MonitorSmartphone, Plus, RefreshCw,
  Copy, Folder, Frame, Hand, Wifi, WifiOff, Moon, Sun, LogIn, ScanSearch, Trash2, Smartphone, X, ZoomIn, ZoomOut,
} from 'lucide-react'
import DeviceFrame, { type Overflow } from './DeviceFrame'
import { DEFAULT_ENABLED, PRESETS, type Device } from './devices'
import { buildSheet, type SheetItem, type SheetOptions } from './sheet'
import { copyImage } from './clipboard'
import AppsView, { ModeSwitch } from './AppsView'

const HASH = new URLSearchParams(location.hash.slice(1))
const POPOUT = HASH.get('popout')
const RELAY: Record<string, string> = { 'bp-scroll': 'bp-scroll-to', 'bp-click': 'bp-click-at', 'bp-input': 'bp-input-set' }

function load<T>(key: string, fallback: T): T {
  try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback } catch { return fallback }
}
const NETWORK_LABELS: Record<string, string> = { none: 'Full speed', fast4g: 'Fast 4G', slow4g: 'Slow 4G', '3g': '3G', offline: 'Offline' }

function useStored<T>(key: string, fallback: T, initial?: T) {
  const [v, setV] = useState<T>(() => (initial !== undefined ? initial : load(key, fallback)))
  useEffect(() => { if (!POPOUT) localStorage.setItem(key, JSON.stringify(v)) }, [key, v])
  return [v, setV] as const
}
function normalize(input: string) {
  const s = input.trim()
  if (!s) return ''
  if (/^\d+$/.test(s)) return 'http://localhost:' + s
  if (/^:\d+/.test(s)) return 'http://localhost' + s
  if (/^[a-z]+:\/\//i.test(s)) return s
  if (/^(localhost|127\.|\d+\.\d+\.\d+\.\d+)/.test(s)) return 'http://' + s
  return 'https://' + s
}
const portOf = (u: string) => {
  try { const x = new URL(u); return /^(localhost|127\.0\.0\.1)$/.test(x.hostname) ? Number(x.port) : 0 } catch { return 0 }
}

interface Server { port: number; url: string; name: string; title: string }
interface AuditIssue { type: string; selector: string; detail: string }
interface AuditResult { issues: AuditIssue[]; total: number }
const ISSUE_LABEL: Record<string, string> = {
  overflow: 'Sideways scroll', clipped: 'Text cut off', overlap: 'Overlap', tap: 'Small tap target',
  'small-text': 'Tiny text', image: 'Oversized image', fixed: 'Covers the screen',
}
interface Toast { msg: string; file?: string; thumb?: string; dir?: string }

export default function App() {
  const [url, setUrl] = useStored('bp.url', 'https://example.com', POPOUT ? HASH.get('url') ?? undefined : undefined)
  const [address, setAddress] = useState(url)
  const [zoom, setZoom] = useStored('bp.zoom', 0.5, POPOUT ? Number(HASH.get('zoom') || 1) : undefined)
  const [enabled, setEnabled] = useStored<string[]>('bp.enabled', DEFAULT_ENABLED)
  const [custom, setCustom] = useStored<Device[]>('bp.custom', [])
  const [rotated, setRotated] = useStored<Record<string, boolean>>('bp.rotated', {})
  const [locked, setLocked] = useStored<Record<string, boolean>>('bp.locked', {})
  const [origins, setOrigins] = useStored<Record<string, string>>('bp.origins', {})
  const [appTheme, setAppTheme] = useStored<'system' | 'light' | 'dark'>('bp.appTheme', 'system')
  const [siteScheme, setSiteScheme] = useStored<'auto' | 'light' | 'dark'>('bp.siteScheme', 'auto')
  const [touch, setTouch] = useStored<boolean>('bp.touch', true)
  const [network, setNetwork] = useStored<string>('bp.network', 'none')
  const [mode, setMode] = useStored<'web' | 'apps'>('bp.mode', 'web')
  const [netMenu, setNetMenu] = useState(false)
  const [appearance, setAppearance] = useState(false)
  const [frameMode, setFrameMode] = useStored<'off' | 'browser' | 'home'>('bp.frameMode', 'off')
  const [login, setLogin] = useState<{ browsers: { id: string; name: string }[]; id: string; busy: boolean } | null>(null)
  const [audit, setAudit] = useState<{ running: boolean; results: Record<string, AuditResult> } | null>(null)
  const [linked, setLinked] = useStored('bp.linked', true)
  const [recents, setRecents] = useStored<string[]>('bp.recents', [])
  const [picker, setPicker] = useState(false)
  const [toast, setToast] = useState<Toast | null>(null)
  const [servers, setServers] = useState<Server[]>([])
  const [overflow, setOverflow] = useState<Record<string, Overflow | null>>({})
  const [phone, setPhone] = useState<{ url: string; qr: string; open: boolean } | null>(null)
  const [dragging, setDragging] = useState(false)
  const views = useRef(new Map<string, WebviewTag>())
  const current = useRef(url)
  const toastTimer = useRef(0)
  const lastNotice = useRef(0)
  const dragDepth = useRef(0)
  const historyUntil = useRef(0)
  const capturing = useRef(false)
  const canvasRef = useRef<HTMLElement | null>(null)
  // While the pointer is over a device, scrolling belongs to that page, not the grid
  const holdCanvas = useCallback((over: boolean) => { canvasRef.current?.classList.toggle('hold', over) }, [])
  const [shotMenu, setShotMenu] = useState(false)
  const [shotsDir, setShotsDir] = useState('')
  const [shelf, setShelf] = useState<{ file: string; mtime: number; thumb: string; name: string; group: string }[] | null>(null)
  const shelfTimer = useRef(0)
  const [sheet, setSheet] = useState<{ items: SheetItem[]; opts: SheetOptions; preview: string; busy: boolean } | null>(null)

  const all = [...PRESETS, ...custom]
  const shown = POPOUT
    ? all.filter((d) => d.id === POPOUT)
    : enabled.map((id) => all.find((d) => d.id === id)).filter((d): d is Device => !!d)

  // A device with its own address keeps its own site but follows the page path
  const mapUrl = (id: string, target: string) => {
    const o = origins[id]
    if (!o) return target
    try { const u = new URL(target); return /^https?:$/.test(u.protocol) ? o + u.pathname + u.search + u.hash : target } catch { return target }
  }
  const toMain = (id: string, to: string) => {
    const o = origins[id]
    try {
      const u = new URL(to)
      if (o && u.origin === o) return new URL(current.current).origin + u.pathname + u.search + u.hash
    } catch {}
    return to
  }

  const showToast = (t: Toast) => {
    setToast(t)
    clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(null), 5000)
  }
  const register = useCallback((id: string, el: WebviewTag | null) => {
    el ? views.current.set(id, el) : views.current.delete(id)
  }, [])

  const relayLocal = (channel: string, data: unknown, except?: string) =>
    views.current.forEach((v, id) => { if (id !== except && !locked[id]) v.send(channel, data) })

  const navigateAll = (target: string, opts: { except?: string; skipLocked?: boolean; broadcast?: boolean } = {}) => {
    current.current = target
    setUrl(target)
    setAddress(target)
    if (!POPOUT) setRecents((r) => [target, ...r.filter((x) => x !== target)].slice(0, 10))
    views.current.forEach((v, id) => {
      if (id === opts.except || (opts.skipLocked && locked[id])) return
      const t = mapUrl(id, target)
      if (v.getURL() !== t) v.loadURL(t).catch(() => {})
    })
    if (opts.broadcast !== false) window.breakpoint.hubSend({ channel: 'bp-nav', data: { url: target } })
  }

  const openSource = async ({ pageUrl, hints }: { pageUrl: string; hints: unknown[] }) => {
    showToast({ msg: 'Finding the source...' })
    try {
      const r = await window.breakpoint.openSource(pageUrl, hints)
      showToast({ msg: r.ok ? `Opened ${r.rel}:${r.line} in VS Code` : r.reason || 'Not found' })
    } catch { showToast({ msg: 'Could not open the source' }) }
  }

  const onOverflow = (from: string, data: Overflow | null) => {
    const was = overflow[from]
    setOverflow((o) => ({ ...o, [from]: data }))
    if (data && !was && !document.hasFocus() && Date.now() - lastNotice.current > 8000) {
      lastNotice.current = Date.now()
      const name = all.find((d) => d.id === from)?.name ?? from
      new Notification('Layout overflow', { body: `${name}: the page is ${data.px}px wider than the screen` })
    }
  }

  const onMessage = (from: string, channel: string, data: any) => {
    if (channel === 'bp-overflow') return onOverflow(from, data)
    if (capturing.current && channel === 'bp-scroll') return // full-page capture scrolls each device on its own
    if (channel === 'bp-audit-result') return setAudit((a) => (a ? { ...a, results: { ...a.results, [from]: data } } : a))
    if (channel === 'bp-source') return openSource(data)
    const to = RELAY[channel]
    if (!to || !linked || locked[from]) return
    relayLocal(to, data, from)
    window.breakpoint.hubSend({ channel, data })
  }

  const onNavigate = (from: string, to: string) => {
    const main = toMain(from, to)
    // Back / forward: every device walks its own history, so don't re-sync them
    if (Date.now() < historyUntil.current) {
      if (main !== current.current) {
        current.current = main
        setUrl(main)
        setAddress(main)
        window.breakpoint.hubSend({ channel: 'bp-nav', data: { url: main } })
      }
      return
    }
    if (!linked || locked[from] || main === current.current) return
    navigateAll(main, { except: from, skipLocked: true })
  }

  const onHub = (msg: { channel: string; data: any }) => {
    if (!linked) return
    const to = RELAY[msg.channel]
    if (to) return relayLocal(to, msg.data)
    if (msg.channel === 'bp-nav' && msg.data?.url && msg.data.url !== current.current) {
      navigateAll(msg.data.url, { skipLocked: true, broadcast: false })
    }
  }

  const onOpen = ({ url: u, devices }: { url?: string; devices?: string[] }) => {
    if (devices?.length) {
      const toks = devices.map((t) => t.toLowerCase().trim().replace(/\s+/g, '-'))
      const ids = all.filter((d) => toks.some((t) => d.id.includes(t))).map((d) => d.id)
      if (ids.length) setEnabled(ids)
    }
    const t = u && normalize(u)
    if (t) setTimeout(() => navigateAll(t), 50)
  }

  // App theme: system / light / dark
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: light)')
    const apply = () => { document.documentElement.dataset.theme = appTheme === 'system' ? (mq.matches ? 'light' : 'dark') : appTheme }
    apply()
    window.breakpoint.setAppTheme(appTheme)
    mq.addEventListener('change', apply)
    return () => mq.removeEventListener('change', apply)
  }, [appTheme])

  const live = useRef({ onHub, onOpen })
  live.current = { onHub, onOpen }

  useEffect(() => {
    const offHub = window.breakpoint.onHub((m) => live.current.onHub(m))
    if (POPOUT) return offHub
    const offOpen = window.breakpoint.onOpen((m) => live.current.onOpen(m))
    window.breakpoint.pending().then((list) => list.forEach((m) => live.current.onOpen(m)))
    let alive = true
    const tick = () => window.breakpoint.listServers().then((s) => alive && setServers(s)).catch(() => {})
    tick()
    const t = setInterval(tick, 5000)
    return () => { alive = false; clearInterval(t); offHub(); offOpen() }
  }, [])
  useEffect(() => { if (!POPOUT) window.breakpoint.setRecents(recents) }, [recents])

  const each = (fn: (v: WebviewTag) => void) => views.current.forEach(fn)
  const toggle = (id: string) => setEnabled((e) => (e.includes(id) ? e.filter((x) => x !== id) : [...e, id]))

  const addCustom = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const width = Number(f.get('w')), height = Number(f.get('h'))
    if (!width || !height) return
    const name = String(f.get('name') || `${width} x ${height}`)
    const d: Device = { id: 'custom-' + Date.now(), name, width, height, kind: width < 600 ? 'phone' : 'desktop', custom: true }
    setCustom((c) => [...c, d])
    setEnabled((en) => [...en, d.id])
    e.currentTarget.reset()
  }

  const setDeviceUrl = (id: string, input: string) => {
    const v = views.current.get(id)
    const t = normalize(input)
    let origin = ''
    try { origin = t ? new URL(t).origin : '' } catch { return showToast({ msg: 'That address does not look right' }) }
    let mainOrigin = ''
    try { mainOrigin = new URL(current.current).origin } catch {}
    const next = { ...origins }
    if (!origin || origin === mainOrigin) delete next[id]
    else next[id] = origin
    setOrigins(next)
    const dest = t || (next[id] ? t : current.current)
    v?.loadURL(dest).catch(() => {})
  }

  const duplicate = (d: Device) => {
    const n = all.filter((x) => x.name === d.name || x.name.startsWith(d.name + ' (')).length + 1
    const copy: Device = { ...d, id: 'custom-' + Date.now(), name: `${d.name} (${n})`, custom: true }
    setCustom((c) => [...c, copy])
    setEnabled((en) => { const i = en.indexOf(d.id); const out = [...en]; out.splice(i + 1, 0, copy.id); return out })
  }

  const openPath = async (p: string, label: string) => {
    try { navigateAll(await window.breakpoint.servePath(p)); showToast({ msg: `Previewing ${label} with live reload` }) }
    catch { showToast({ msg: 'Could not open that file' }) }
  }
  const pickFolder = async () => {
    const u = await window.breakpoint.pickFolder()
    if (u) { navigateAll(u); showToast({ msg: 'Previewing folder with live reload' }) }
  }
  const onDrop = (e: React.DragEvent) => {
    e.preventDefault()
    dragDepth.current = 0
    setDragging(false)
    const f = e.dataTransfer.files[0]
    if (f) return openPath(window.breakpoint.pathForFile(f), f.name)
    const link = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain')
    const t = link && normalize(link.split('\n')[0])
    if (t) navigateAll(t)
  }

  const runAudit = () => {
    setAudit({ running: true, results: {} })
    views.current.forEach((v) => v.send('bp-audit'))
    setTimeout(() => setAudit((a) => a && { ...a, running: false }), 3000)
  }

  const stepHistory = (dir: 'back' | 'forward') => {
    historyUntil.current = Date.now() + 1500
    views.current.forEach((v, id) => {
      if (linked && locked[id]) return
      if (dir === 'back') { if (v.canGoBack()) v.goBack() } else if (v.canGoForward()) v.goForward()
    })
  }

  const prettyDir = (d: string) => d.replace(/^\/Users\/[^/]+/, '~')
  const changeShotsDir = async () => setShotsDir(await window.breakpoint.chooseShotsDir())
  const openShelf = async () => {
    clearTimeout(shelfTimer.current)
    if (shelf) return
    setShelf([])
    const [list, dir] = await Promise.all([window.breakpoint.listShots(), window.breakpoint.shotsDir()])
    setShotsDir(dir)
    setShelf(list)
  }
  const closeShelfSoon = () => { clearTimeout(shelfTimer.current); shelfTimer.current = window.setTimeout(() => setShelf(null), 350) }
  const ago = (t: number) => {
    const m = Math.round((Date.now() - t) / 60000)
    if (m < 1) return 'just now'
    if (m < 60) return `${m} min ago`
    const h = Math.round(m / 60)
    return h < 24 ? `${h} h ago` : new Date(t).toLocaleDateString()
  }

  const SHEET_BGS = ['#0e0f12', '#f2f3f5', '#4f7cff', '#ffffff']
  const openSheet = async () => {
    setShotMenu(false)
    showToast({ msg: 'Capturing devices...' })
    const items: SheetItem[] = []
    for (const d of shown) {
      const v = views.current.get(d.id)
      if (v) items.push({ device: d, rotated: !!rotated[d.id], dataUrl: (await v.capturePage()).toDataURL() })
    }
    let title = ''
    try { title = new URL(current.current).host } catch {}
    const opts: SheetOptions = { bg: SHEET_BGS[0], frames: true, labels: true, title }
    setToast(null)
    setSheet({ items, opts, preview: await buildSheet(items, opts), busy: false })
  }
  const updateSheet = async (patch: Partial<SheetOptions>) => {
    if (!sheet) return
    const opts = { ...sheet.opts, ...patch }
    setSheet({ ...sheet, opts })
    const preview = await buildSheet(sheet.items, opts)
    setSheet((s) => s && { ...s, opts, preview })
  }
  const saveSheet = async () => {
    if (!sheet) return
    setSheet({ ...sheet, busy: true })
    try {
      const file = await window.breakpoint.saveScreenshot(sheet.preview, `sheet_${sheet.opts.title || 'veewpot'}`)
      const copied = await copyImage(sheet.preview)
      setSheet(null)
      showToast({ msg: copied ? 'Screenshot sheet saved and copied' : 'Screenshot sheet saved', file, thumb: sheet.preview })
    } catch (err) {
      setSheet({ ...sheet, busy: false })
      showToast({ msg: errMsg(err, 'Could not save the screenshot sheet') })
    }
  }

  const captureAll = async () => {
    setShotMenu(false)
    const list = shown.flatMap((d) => {
      const v = views.current.get(d.id)
      return v ? [{ name: d.name, wcId: v.getWebContentsId() }] : []
    })
    capturing.current = true
    showToast({ msg: `Capturing ${list.length} full pages, scrolling through each one...` })
    try {
      const r = await window.breakpoint.captureAll(list)
      showToast({ msg: `Saved ${r.count} full-page screenshots`, dir: r.dir })
    } catch {
      showToast({ msg: 'Full-page capture failed' })
    } finally {
      capturing.current = false
    }
  }


  const errMsg = (err: any, fallback: string) =>
    String(err?.message || fallback).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
  const browserName = login?.browsers.find((b) => b.id === login.id)?.name || 'browser'
  const openLogin = async () => {
    if (login) return setLogin(null)
    const browsers = await window.breakpoint.loginBrowsers()
    setLogin({ browsers, id: browsers[0]?.id || '', busy: false })
  }
  const signInWindow = async () => {
    setLogin(null)
    await window.breakpoint.loginWindow(current.current)
    each((v) => v.reload())
    showToast({ msg: 'Sign-in window closed. Devices reloaded with your login.' })
  }
  const bringBack = async () => {
    if (!login) return
    const name = browserName
    setLogin({ ...login, busy: true })
    try {
      const n = await window.breakpoint.loginImport(login.id, current.current)
      if (n) {
        showToast({ msg: `Logged in: brought ${n} cookies back from ${name}` })
        each((v) => v.reload())
        setLogin(null)
      } else {
        showToast({ msg: `No login for this site found in ${name}. Log in there first.` })
        setLogin((l) => l && { ...l, busy: false })
      }
    } catch (err) {
      showToast({ msg: errMsg(err, 'Could not bring the login back') })
      setLogin((l) => l && { ...l, busy: false })
    }
  }

  const togglePhone = async () => {
    if (phone) return setPhone({ ...phone, open: !phone.open })
    try {
      const r = await window.breakpoint.phoneStart(current.current)
      setPhone({ ...r, open: true })
    } catch (err: any) {
      showToast({ msg: String(err?.message || 'Could not start phone preview').replace(/^Error invoking remote method '[^']+': (Error: )?/, '') })
    }
  }
  const stopPhone = async () => { await window.breakpoint.phoneStop(); setPhone(null) }

  const frames = shown.map((d) => {
    const rot = !!rotated[d.id]
    return (
      <DeviceFrame
        key={d.id}
        device={d}
        url={mapUrl(d.id, url)}
        zoom={zoom}
        ownOrigin={origins[d.id]}
        frameMode={frameMode}
        colorScheme={siteScheme === 'auto' ? null : siteScheme}
        touch={touch}
        network={network}
        onSetUrl={(input) => setDeviceUrl(d.id, input)}
        onDuplicate={POPOUT ? undefined : () => duplicate(d)}
        rotated={rot}
        locked={!!locked[d.id]}
        overflow={overflow[d.id]}
        onLock={() => setLocked((l) => ({ ...l, [d.id]: !l[d.id] }))}
        onRotate={() => setRotated((r) => ({ ...r, [d.id]: !r[d.id] }))}
        onHide={POPOUT ? undefined : () => toggle(d.id)}
        onPopout={POPOUT ? undefined : () => window.breakpoint.popout({
          id: d.id, name: d.name, url: views.current.get(d.id)?.getURL() || url,
          width: rot ? d.height : d.width, height: rot ? d.width : d.height,
        })}
        register={register}
        onMessage={onMessage}
        onNavigate={onNavigate}
        onHover={holdCanvas}
        onShot={(name, file, thumb, copied, err) => {
          if (err) return showToast({ msg: errMsg(err, `Could not save the ${name} screenshot`) })
          if (!file) return showToast({ msg: `Taking ${name} screenshot...` })
          showToast({ msg: copied ? `${name} saved and copied` : `${name} saved`, file, thumb })
        }}
      />
    )
  })

  const toastEl = toast && (
    <div className="toast">
      {toast.thumb && (
        <img
          className="toast-thumb" src={toast.thumb} draggable title="Drag into any app"
          onDragStart={(e) => { e.preventDefault(); window.breakpoint.startDrag(toast.file!) }}
        />
      )}
      <span>{toast.msg}</span>
      {(toast.file || toast.dir) && (
        <button className="link" onClick={() => window.breakpoint.revealFile((toast.file || toast.dir)!)}>Show in Finder</button>
      )}
    </div>
  )

  if (!POPOUT && mode === 'apps') return <AppsView onMode={setMode} />

  if (POPOUT) {
    return (
      <div className="app">
        <div className="pop-bar">{shown[0]?.name}</div>
        <main className="canvas center">{frames}</main>
        {toastEl}
      </div>
    )
  }

  const activePort = portOf(url)
  const auditTotal = audit ? Object.values(audit.results).reduce((s, r) => s + (r?.total || 0), 0) : 0
  const auditDone = !!audit && (!audit.running || Object.keys(audit.results).length >= shown.length)

  return (
    <div
      className="app"
      onDragEnter={(e) => { e.preventDefault(); dragDepth.current++; setDragging(true) }}
      onDragOver={(e) => e.preventDefault()}
      onDragLeave={() => { dragDepth.current = Math.max(0, dragDepth.current - 1); if (!dragDepth.current) setDragging(false) }}
      onDrop={onDrop}
    >
      <header className="toolbar">
        <div className="drag-space" />
        <svg className="brand-mark" viewBox="-67 -31 134 62" aria-label="Veewpot">
          <path className="l" d="M-66.5 -5.5 A31 31 0 0 1 -5.5 -5.5 Z M-66.5 5.5 H-32 V19 H-11.51 A31 31 0 0 1 -66.5 5.5 Z" />
          <path className="r" d="M66.5 -5.5 A31 31 0 0 0 5.5 -5.5 Z M66.5 5.5 H32 V19 H11.51 A31 31 0 0 0 66.5 5.5 Z" />
        </svg>
        <ModeSwitch mode="web" onChange={setMode} />
        <button title="Back" onClick={() => stepHistory('back')}><ArrowLeft size={16} /></button>
        <button title="Forward" onClick={() => stepHistory('forward')}><ArrowRight size={16} /></button>
        <button title="Reload all" onClick={() => each((v) => v.reload())}><RefreshCw size={16} /></button>
        <form className="address" onSubmit={(e) => { e.preventDefault(); const t = normalize(address); if (t) navigateAll(t) }}>
          <input value={address} onChange={(e) => setAddress(e.target.value)} spellCheck={false} placeholder="Enter a URL, a port like 3000, or drop a folder" />
        </form>
        <button title="Preview a folder or HTML file" onClick={pickFolder}><FolderOpen size={16} /></button>
        <div className="group">
          <button title="Zoom out" onClick={() => setZoom((z) => Math.max(0.2, +(z - 0.1).toFixed(2)))}><ZoomOut size={16} /></button>
          <span className="zoom-label">{Math.round(zoom * 100)}%</span>
          <button title="Zoom in" onClick={() => setZoom((z) => Math.min(1.5, +(z + 0.1).toFixed(2)))}><ZoomIn size={16} /></button>
        </div>
        <button
          className={linked ? 'on' : ''}
          title={linked ? 'Locked: all devices scroll, click, type and navigate together' : 'Unlocked: each device is independent'}
          onClick={() => setLinked(!linked)}
        >
          {linked ? <Lock size={16} /> : <LockOpen size={16} />}
          <span>{linked ? 'Locked' : 'Unlocked'}</span>
        </button>
        <button className={audit ? 'on' : ''} title="Check every device for layout problems" onClick={() => (audit ? setAudit(null) : runAudit())}>
          <ScanSearch size={16} />
          {auditTotal > 0 && <span>{auditTotal}</span>}
        </button>
        <button
          className={frameMode !== 'off' ? 'on' : ''}
          title="Device frames: off, browser, or home-screen app (notch and home bar over the page)"
          onClick={() => setFrameMode((m) => (m === 'off' ? 'browser' : m === 'browser' ? 'home' : 'off'))}
        >
          <Frame size={16} />
          {frameMode !== 'off' && <span>{frameMode === 'home' ? 'Home screen' : 'Browser'}</span>}
        </button>
        <button
          className={touch ? 'on' : ''}
          title="Touch mode: phones and tablets get touch events and no hover, and dragging scrolls like a finger"
          onClick={() => setTouch(!touch)}
        >
          <Hand size={16} />
        </button>
        <div className="picker-wrap">
          <button
            className={network !== 'none' ? 'on' : ''}
            title="Network speed: preview on slow mobile data or offline"
            onClick={() => setNetMenu(!netMenu)}
          >
            {network === 'offline' ? <WifiOff size={16} /> : <Wifi size={16} />}
            {network !== 'none' && <span>{NETWORK_LABELS[network]}</span>}
          </button>
          {netMenu && (
            <div className="picker appearance">
              <p className="seg-label">Network speed for every device</p>
              <div className="seg seg-col">
                {Object.keys(NETWORK_LABELS).map((v) => (
                  <button key={v} className={network === v ? 'on' : ''} onClick={() => { setNetwork(v); setNetMenu(false) }}>
                    {NETWORK_LABELS[v]}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
        <div className="picker-wrap">
          <button className={appearance ? 'on' : ''} title="Appearance: app theme and light or dark previews" onClick={() => setAppearance(!appearance)}>
            {siteScheme === 'dark' || (siteScheme === 'auto' && appTheme === 'dark') ? <Moon size={16} /> : <Sun size={16} />}
          </button>
          {appearance && (
            <div className="picker appearance">
              <p className="seg-label">Preview pages in</p>
              <div className="seg">
                {(['auto', 'light', 'dark'] as const).map((v) => (
                  <button key={v} className={siteScheme === v ? 'on' : ''} onClick={() => setSiteScheme(v)}>
                    {v === 'auto' ? 'Mac setting' : v === 'light' ? 'Light' : 'Dark'}
                  </button>
                ))}
              </div>
              <p className="seg-label">Veewpot theme</p>
              <div className="seg">
                {(['system', 'light', 'dark'] as const).map((v) => (
                  <button key={v} className={appTheme === v ? 'on' : ''} onClick={() => setAppTheme(v)}>
                    {v === 'system' ? 'Mac setting' : v === 'light' ? 'Light' : 'Dark'}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
        <div className="picker-wrap">
          <button className={login ? 'on' : ''} title="Log in through your browser" onClick={openLogin}><LogIn size={16} /></button>
          {login && (
            <div className="picker login">
              <h4>Log in through your browser</h4>
              {login.browsers.length === 0 ? null : (
                <>
                  <div className="login-browsers">
                    {login.browsers.map((b) => (
                      <button key={b.id} className={b.id === login.id ? 'chip on' : 'chip'} onClick={() => setLogin({ ...login, id: b.id })}>{b.name}</button>
                    ))}
                  </div>
                  <p className="login-note"><b>1.</b> Open this site in your browser and log in as usual.</p>
                  <button className="login-btn" onClick={() => window.breakpoint.loginOpen(login.id, current.current)}>Open in {browserName}</button>
                  <p className="login-note"><b>2.</b> Come back and bring the login into Veewpot. Your Mac will ask for your password to allow it.</p>
                  <button className="login-btn primary" disabled={login.busy} onClick={bringBack}>
                    {login.busy ? 'Bringing it back...' : "I'm logged in, bring it back"}
                  </button>
                  <p className="login-divider">or</p>
                </>
              )}
              <p className="login-note">
                <b>{login.browsers.length ? 'Sign in inside Veewpot.' : 'Sign in window.'}</b> Opens this site in a full window. Log in, then close it, and every device is logged in.
              </p>
              <button className="login-btn" onClick={signInWindow}>Open sign-in window</button>
            </div>
          )}
        </div>
        <div className="picker-wrap">
          <button className={shotMenu ? 'on' : ''} title="Screenshots" onClick={() => { if (!shotMenu) window.breakpoint.shotsDir().then(setShotsDir); setShotMenu(!shotMenu) }}><Images size={16} /></button>
          {shotMenu && (
            <div className="picker shot-menu">
              <button onClick={openSheet}><b>Screenshot sheet</b><span>Every device framed on one image</span></button>
              <button onClick={captureAll}><b>Full-page screenshots</b><span>One full-length PNG per device</span></button>
              <div className="shot-dir">
                <span title={shotsDir}>Saves to {prettyDir(shotsDir)}</span>
                <button className="link" onClick={changeShotsDir}>Change</button>
              </div>
            </div>
          )}
        </div>
        <button className={phone ? 'on' : ''} title="Open on your phone" onClick={togglePhone}><Smartphone size={16} /></button>
        <div className="picker-wrap">
          <button className={picker ? 'on' : ''} title="Devices" onClick={() => setPicker(!picker)}><MonitorSmartphone size={16} /><span>{shown.length}</span></button>
          {picker && (
            <div className="picker">
              {all.map((d) => (
                <label key={d.id} className="picker-row">
                  <input type="checkbox" checked={enabled.includes(d.id)} onChange={() => toggle(d.id)} />
                  <span className="picker-name">{d.name}</span>
                  <span className="picker-size">{d.width} x {d.height}</span>
                  {d.custom && (
                    <button className="link" onClick={(e) => { e.preventDefault(); setCustom((c) => c.filter((x) => x.id !== d.id)) }}>Remove</button>
                  )}
                </label>
              ))}
              <form className="picker-add" onSubmit={addCustom}>
                <input name="name" placeholder="Name" />
                <input name="w" type="number" placeholder="W" />
                <input name="h" type="number" placeholder="H" />
                <button type="submit" title="Add device"><Plus size={14} /></button>
              </form>
            </div>
          )}
        </div>
      </header>

      {servers.length > 0 && (
        <div className="servers">
          <span className="servers-label">Running locally</span>
          {servers.map((s) => (
            <button key={s.port} className={s.port === activePort ? 'chip on' : 'chip'} title={s.title || s.url} onClick={() => navigateAll(s.url)}>
              <span className="dot" />{s.name}<span className="chip-port">:{s.port}</span>
            </button>
          ))}
        </div>
      )}

      <main ref={canvasRef} className="canvas" onClick={() => picker && setPicker(false)}>
        {shown.length === 0 && <div className="empty">No devices selected. Pick some from the devices menu.</div>}
        {frames}
      </main>

      {audit && (
        <aside className="audit">
          <div className="audit-head">
            <h3>Layout check</h3>
            <div className="audit-actions">
              <button className="link" onClick={runAudit}>Run again</button>
              <button title="Close" onClick={() => setAudit(null)}><X size={16} /></button>
            </div>
          </div>
          {!auditDone && <p className="audit-note">Checking {shown.length} devices...</p>}
          {auditDone && auditTotal === 0 && <p className="audit-note">No problems found on {shown.length} devices.</p>}
          {shown.map((d) => {
            const r = audit.results[d.id]
            if (!r || !r.total) return null
            return (
              <section key={d.id} className="audit-device">
                <h4>{d.name}<span>{r.total}</span></h4>
                {r.issues.map((it, i) => (
                  <button key={i} className="issue" title="Show it on the device" onClick={() => views.current.get(d.id)?.send('bp-highlight', { selector: it.selector })}>
                    <span className={`issue-dot t-${it.type}`} />
                    <span className="issue-text"><b>{ISSUE_LABEL[it.type] || it.type}</b>{it.detail}</span>
                  </button>
                ))}
                {r.total > r.issues.length && <p className="audit-more">+{r.total - r.issues.length} more like these</p>}
              </section>
            )
          })}
        </aside>
      )}

      {sheet && (
        <div className="modal-back" onClick={() => !sheet.busy && setSheet(null)}>
          <div className="sheet-modal" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-preview"><img src={sheet.preview} alt="Screenshot sheet preview" /></div>
            <div className="sheet-side">
              <div className="modal-head">
                <h3>Screenshot sheet</h3>
                <button onClick={() => setSheet(null)}><X size={16} /></button>
              </div>
              <label className="sheet-field">
                <span>Title</span>
                <input value={sheet.opts.title} placeholder="Optional" onChange={(e) => updateSheet({ title: e.target.value })} />
              </label>
              <div className="sheet-field">
                <span>Background</span>
                <div className="swatches">
                  {SHEET_BGS.map((c) => (
                    <button key={c} className={c === sheet.opts.bg ? 'swatch on' : 'swatch'} style={{ background: c }} onClick={() => updateSheet({ bg: c })} />
                  ))}
                </div>
              </div>
              <label className="sheet-check"><input type="checkbox" checked={sheet.opts.frames} onChange={(e) => updateSheet({ frames: e.target.checked })} />Device frames</label>
              <label className="sheet-check"><input type="checkbox" checked={sheet.opts.labels} onChange={(e) => updateSheet({ labels: e.target.checked })} />Device names</label>
              <button className="login-btn primary sheet-save" disabled={sheet.busy} onClick={saveSheet}>{sheet.busy ? 'Saving...' : 'Save and copy'}</button>
              <p className="login-note">Saved to Pictures/Veewpot and copied, ready to paste into Slack, Figma or an email.</p>
            </div>
          </div>
        </div>
      )}

      {!shelf && <div className="shelf-zone" onMouseEnter={openShelf}><span className="shelf-tab">Screenshots</span></div>}
      {shelf && (
        <div className="shelf" onMouseEnter={() => clearTimeout(shelfTimer.current)} onMouseLeave={closeShelfSoon}>
          <div className="shelf-head">
            <b>Screenshots</b>
            <span className="shelf-dir" title={shotsDir}>{prettyDir(shotsDir)}</span>
            <button className="link" onClick={changeShotsDir}>Change folder</button>
            <button className="link" onClick={() => window.breakpoint.revealFile(shotsDir)}>Open folder</button>
          </div>
          {shelf.length === 0 ? (
            <p className="shelf-empty">No screenshots yet. Take one from a device menu or the screenshot button.</p>
          ) : (
            <div className="shelf-row">
              {shelf.map((s) => (
                <div key={s.file} className="shot">
                  <img
                    src={s.thumb} alt={s.name} draggable title="Click to open, drag into any app"
                    onClick={() => window.breakpoint.openShot(s.file)}
                    onDragStart={(e) => { e.preventDefault(); window.breakpoint.startDrag(s.file) }}
                  />
                  <div className="shot-meta">
                    <span className="shot-name" title={s.name}>{s.name.replace(/_\d{4}-\d\d-\d\dT[\d-]+$/, '').replace(/_/g, ' ')}</span>
                    <span className="shot-time">{s.group ? `${s.group.replace(/_\d{4}-.*$/, '').replace(/-/g, ' ')} · ` : ''}{ago(s.mtime)}</span>
                  </div>
                  <div className="shot-actions">
                    <button title="Copy" onClick={async () => showToast({ msg: (await copyImage(await window.breakpoint.copyShot(s.file))) ? 'Copied' : 'Could not copy' })}><Copy size={13} /></button>
                    <button title="Show in Finder" onClick={() => window.breakpoint.revealFile(s.file)}><Folder size={13} /></button>
                    <button title="Move to Trash" onClick={async () => { await window.breakpoint.trashShot(s.file); setShelf((l) => l && l.filter((x) => x.file !== s.file)) }}><Trash2 size={13} /></button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {dragging && <div className="drop">Drop a folder or HTML file to preview it with live reload</div>}

      {phone?.open && (
        <div className="modal-back" onClick={() => setPhone({ ...phone, open: false })}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3>Open on your phone</h3>
              <button onClick={() => setPhone({ ...phone, open: false })}><X size={16} /></button>
            </div>
            <img className="qr" src={phone.qr} alt="QR code" />
            <p className="modal-url">{phone.url}</p>
            <p className="modal-note">
              Scan with your phone camera. Your phone and this Mac need to be on the same Wi-Fi.
              While the toolbar lock is on, scrolling, taps, typing and page changes sync both ways.
            </p>
            <button className="danger" onClick={stopPhone}>Stop phone preview</button>
          </div>
        </div>
      )}

      {toastEl}
    </div>
  )
}
