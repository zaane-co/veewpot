import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, Lock, LockOpen, MonitorSmartphone, Plus, RefreshCw, ZoomIn, ZoomOut } from 'lucide-react'
import DeviceFrame from './DeviceFrame'
import { DEFAULT_ENABLED, PRESETS, type Device } from './devices'

function load<T>(key: string, fallback: T): T {
  try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback } catch { return fallback }
}
function useStored<T>(key: string, fallback: T) {
  const [v, setV] = useState<T>(() => load(key, fallback))
  useEffect(() => { localStorage.setItem(key, JSON.stringify(v)) }, [key, v])
  return [v, setV] as const
}
function normalize(input: string) {
  const s = input.trim()
  if (!s) return ''
  if (/^[a-z]+:\/\//i.test(s)) return s
  if (/^(localhost|127\.|\d+\.\d+\.\d+\.\d+)/.test(s)) return 'http://' + s
  return 'https://' + s
}

export default function App() {
  const [url, setUrl] = useStored('bp.url', 'https://example.com')
  const [address, setAddress] = useState(url)
  const [zoom, setZoom] = useStored('bp.zoom', 0.5)
  const [enabled, setEnabled] = useStored<string[]>('bp.enabled', DEFAULT_ENABLED)
  const [custom, setCustom] = useStored<Device[]>('bp.custom', [])
  const [rotated, setRotated] = useStored<Record<string, boolean>>('bp.rotated', {})
  const [linked, setLinked] = useStored('bp.linked', true)
  const [locked, setLocked] = useStored<Record<string, boolean>>('bp.locked', {})
  const [picker, setPicker] = useState(false)
  const [toast, setToast] = useState<{ msg: string; file?: string } | null>(null)
  const views = useRef(new Map<string, WebviewTag>())
  const current = useRef(url)

  const all = [...PRESETS, ...custom]
  const shown = all.filter((d) => enabled.includes(d.id))

  const register = useCallback((id: string, el: WebviewTag | null) => {
    el ? views.current.set(id, el) : views.current.delete(id)
  }, [])

  const navigateAll = (target: string, except?: string, skipLocked = false) => {
    current.current = target
    setUrl(target)
    setAddress(target)
    views.current.forEach((v, id) => {
      if (id === except || (skipLocked && locked[id])) return
      if (v.getURL() !== target) v.loadURL(target).catch(() => {})
    })
  }

  const onMessage = (from: string, channel: string, data: any) => {
    const relay = (ch: string) => views.current.forEach((v, id) => id !== from && !locked[id] && v.send(ch, data))
    if (!linked || locked[from]) return
    if (channel === 'bp-scroll') relay('bp-scroll-to')
    if (channel === 'bp-click') relay('bp-click-at')
    if (channel === 'bp-input') relay('bp-input-set')
  }

  const onNavigate = (from: string, to: string) => {
    if (!linked || locked[from]) return
    if (to === current.current) return
    navigateAll(to, from, true)
  }

  const showToast = (msg: string, file?: string) => {
    setToast({ msg, file })
    setTimeout(() => setToast(null), 4000)
  }

  const each = (fn: (v: WebviewTag) => void) => views.current.forEach(fn)
  const toggle = (id: string) =>
    setEnabled((e) => (e.includes(id) ? e.filter((x) => x !== id) : [...e, id]))

  const addCustom = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const width = Number(f.get('w')), height = Number(f.get('h'))
    const name = String(f.get('name') || `${width} x ${height}`)
    if (!width || !height) return
    const d: Device = { id: 'custom-' + Date.now(), name, width, height, kind: width < 600 ? 'phone' : 'desktop', custom: true }
    setCustom((c) => [...c, d])
    setEnabled((en) => [...en, d.id])
    e.currentTarget.reset()
  }

  return (
    <div className="app">
      <header className="toolbar">
        <div className="drag-space" />
        <button title="Back" onClick={() => each((v) => v.canGoBack() && v.goBack())}><ArrowLeft size={16} /></button>
        <button title="Forward" onClick={() => each((v) => v.canGoForward() && v.goForward())}><ArrowRight size={16} /></button>
        <button title="Reload all" onClick={() => each((v) => v.reload())}><RefreshCw size={16} /></button>
        <form className="address" onSubmit={(e) => { e.preventDefault(); const t = normalize(address); if (t) navigateAll(t) }}>
          <input value={address} onChange={(e) => setAddress(e.target.value)} spellCheck={false} placeholder="Enter a URL or localhost:3000" />
        </form>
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

      <main className="canvas" onClick={() => picker && setPicker(false)}>
        {shown.length === 0 && <div className="empty">No devices selected. Pick some from the devices menu.</div>}
        {shown.map((d) => (
          <DeviceFrame
            key={d.id}
            device={d}
            url={url}
            zoom={zoom}
            rotated={!!rotated[d.id]}
            locked={!!locked[d.id]}
            onLock={() => setLocked((l) => ({ ...l, [d.id]: !l[d.id] }))}
            onRotate={() => setRotated((r) => ({ ...r, [d.id]: !r[d.id] }))}
            onHide={() => toggle(d.id)}
            register={register}
            onMessage={onMessage}
            onNavigate={onNavigate}
            onToast={showToast}
          />
        ))}
      </main>

      {toast && (
        <div className="toast">
          {toast.msg}
          {toast.file && <button className="link" onClick={() => window.breakpoint.revealFile(toast.file!)}>Show in Finder</button>}
        </div>
      )}
    </div>
  )
}
