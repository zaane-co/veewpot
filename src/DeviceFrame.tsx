import { useEffect, useRef, useState } from 'react'
import { BatteryFull, Camera, Code2, Copy, Link2, Lock, LockOpen, MoreHorizontal, PictureInPicture2, RefreshCw, RotateCw, Signal, Wifi, X } from 'lucide-react'
import type { Device } from './devices'
import { copyImage } from './clipboard'

export interface Overflow { px: number; selector: string }

// Device frames, drawn in CSS (sizes in CSS px at 100% zoom)
export type FrameKind = 'island' | 'classic' | 'punch' | 'tablet' | 'window' | 'plain'
export interface FrameSpec { kind: FrameKind; pad: number; radius: number; top: number; bottom: number; home: number }
const SPEC: Record<'island' | 'classic' | 'punch' | 'tablet', Omit<FrameSpec, 'kind'>> = {
  island: { pad: 12, radius: 56, top: 50, bottom: 30, home: 134 },
  classic: { pad: 14, radius: 48, top: 84, bottom: 84, home: 0 },
  punch: { pad: 10, radius: 44, top: 30, bottom: 26, home: 96 },
  tablet: { pad: 20, radius: 36, top: 26, bottom: 22, home: 160 },
}
export function frameFor(d: Device, rotated: boolean): FrameSpec | null {
  if (d.kind === 'laptop' || d.kind === 'desktop') return { kind: 'window', pad: 0, radius: 10, top: 30, bottom: 0, home: 0 }
  const kind = d.frame ?? (d.kind === 'tablet' ? 'tablet' : 'island')
  const s = SPEC[kind]
  return rotated ? { kind: 'plain', pad: s.pad, radius: s.radius * 0.7, top: 0, bottom: 0, home: 0 } : { kind, ...s }
}

// Home-screen mode: how much of the screen the system UI covers (CSS px)
type InsetKind = 'island' | 'classic' | 'punch' | 'tablet'
const INSETS: Record<InsetKind, { top: number; bottom: number }> = {
  island: { top: 59, bottom: 34 },
  classic: { top: 20, bottom: 0 },
  punch: { top: 30, bottom: 24 },
  tablet: { top: 24, bottom: 20 },
}

function StatusBar({ kind, h, z, overlay }: { kind: FrameKind; h: number; z: number; overlay?: boolean }) {
  const icon = Math.max(5, 13 * z)
  return (
    <div className={overlay ? 'status overlay' : 'status'} style={{ height: h * z, fontSize: Math.max(5, 13 * z), padding: `0 ${(kind === 'island' ? 30 : 16) * z}px` }}>
      <span>9:41</span>
      {kind === 'island' && <span className="island" style={{ width: 120 * z, height: 34 * z, top: (overlay ? 11 : 8) * z, borderRadius: 17 * z }} />}
      {kind === 'punch' && <span className="punch" style={{ width: 12 * z, height: 12 * z }} />}
      <span className="status-icons" style={{ gap: 4 * z }}><Signal size={icon} /><Wifi size={icon} /><BatteryFull size={icon} /></span>
    </div>
  )
}

function TopStrip({ f, z }: { f: FrameSpec; z: number }) {
  const icon = Math.max(5, 13 * z)
  const inner = (f.radius - f.pad) * z
  if (f.kind === 'window') {
    return (
      <div className="win-bar" style={{ height: f.top * z, gap: 6 * z, padding: `0 ${10 * z}px` }}>
        {[0, 1, 2].map((i) => <span key={i} style={{ width: 10 * z, height: 10 * z }} />)}
      </div>
    )
  }
  const status = (h: number) => <StatusBar kind={f.kind} h={h} z={z} />
  if (f.kind === 'classic') {
    return (
      <div className="chin" style={{ height: f.top * z }}>
        <span className="speaker" style={{ width: 50 * z, height: 6 * z, borderRadius: 3 * z, marginTop: 30 * z }} />
        <div style={{ flex: 1 }} />
        <div style={{ width: '100%' }}>{status(20)}</div>
      </div>
    )
  }
  return <div className="strip" style={{ borderRadius: `${inner}px ${inner}px 0 0` }}>{status(f.top)}</div>
}

function BottomStrip({ f, z }: { f: FrameSpec; z: number }) {
  const inner = (f.radius - f.pad) * z
  if (f.kind === 'classic') {
    return (
      <div className="chin center" style={{ height: f.bottom * z }}>
        <span className="home-btn" style={{ width: 52 * z, height: 52 * z, borderWidth: Math.max(1, 2 * z) }} />
      </div>
    )
  }
  return (
    <div className="strip bottom" style={{ height: f.bottom * z, borderRadius: `0 0 ${inner}px ${inner}px` }}>
      <span className="home" style={{ width: f.home * z, height: Math.max(2, 5 * z), borderRadius: 3 * z }} />
    </div>
  )
}

interface Props {
  device: Device
  url: string
  zoom: number
  rotated: boolean
  locked: boolean
  overflow?: Overflow | null
  ownOrigin?: string
  frameMode?: 'off' | 'browser' | 'home'
  colorScheme?: 'light' | 'dark' | null
  touch?: boolean
  network?: string
  onSetUrl: (input: string) => void
  onDuplicate?: () => void
  onLock: () => void
  onRotate: () => void
  onHide?: () => void
  onPopout?: () => void
  register: (id: string, el: WebviewTag | null) => void
  onMessage: (id: string, channel: string, data: any) => void
  onNavigate: (id: string, url: string) => void
  onShot: (name: string, file: string, thumb: string, copied?: boolean, err?: unknown) => void
  onHover?: (over: boolean) => void
}

export default function DeviceFrame(p: Props) {
  const ref = useRef<WebviewTag | null>(null)
  const latest = useRef(p)
  latest.current = p
  // Only the first URL goes in the src attribute; later navigation is done with loadURL,
  // so re-renders never reload a device (or move a locked one).
  const [initialUrl] = useState(p.url)
  const [editing, setEditing] = useState(false)
  const [menu, setMenu] = useState(false)
  const act = (fn: () => void) => () => { setMenu(false); fn() }
  const [draft, setDraft] = useState('')
  const startEdit = () => { setDraft(ref.current?.getURL() || p.url); setEditing(true) }
  const frame = p.frameMode && p.frameMode !== 'off' ? frameFor(p.device, p.rotated) : null
  const home = p.frameMode === 'home' && !!frame && frame.kind in INSETS
  const insetKind = home && frame ? (frame.kind as InsetKind) : null

  // Preview the site in light or dark mode (prefers-color-scheme)
  const scheme = p.colorScheme ?? null
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const apply = () => { try { window.breakpoint.setColorScheme(el.getWebContentsId(), scheme) } catch {} }
    apply()
    el.addEventListener('dom-ready', apply)
    return () => el.removeEventListener('dom-ready', apply)
  }, [scheme])

  // Phones and tablets act like touch screens when touch mode is on
  const touch = !!p.touch && (p.device.kind === 'phone' || p.device.kind === 'tablet')
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const apply = () => { try { window.breakpoint.setTouch(el.getWebContentsId(), touch) } catch {} }
    apply()
    el.addEventListener('dom-ready', apply)
    return () => el.removeEventListener('dom-ready', apply)
  }, [touch])

  // Slow network or offline, as picked in the toolbar
  const network = p.network || 'none'
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const apply = () => { try { window.breakpoint.setNetwork(el.getWebContentsId(), network) } catch {} }
    apply()
    el.addEventListener('dom-ready', apply)
    return () => el.removeEventListener('dom-ready', apply)
  }, [network])

  // Tell the page about the notch / home bar, so env(safe-area-inset-*) works like on a real phone
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const apply = () => { try { window.breakpoint.setSafeArea(el.getWebContentsId(), insetKind ? INSETS[insetKind] : null) } catch {} }
    apply()
    el.addEventListener('dom-ready', apply)
    return () => el.removeEventListener('dom-ready', apply)
  }, [insetKind])
  const host = p.ownOrigin ? p.ownOrigin.replace(/^https?:\/\//, '') : ''
  const w = p.rotated ? p.device.height : p.device.width
  const h = p.rotated ? p.device.width : p.device.height

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const id = p.device.id
    latest.current.register(id, el)
    const onIpc = (e: any) => latest.current.onMessage(id, e.channel, e.args[0])
    const onNav = (e: any) => latest.current.onNavigate(id, e.url)
    const onInPage = (e: any) => e.isMainFrame && latest.current.onNavigate(id, e.url)
    el.addEventListener('ipc-message', onIpc)
    el.addEventListener('did-navigate', onNav)
    el.addEventListener('did-navigate-in-page', onInPage)
    return () => {
      el.removeEventListener('ipc-message', onIpc)
      el.removeEventListener('did-navigate', onNav)
      el.removeEventListener('did-navigate-in-page', onInPage)
      latest.current.register(id, null)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const shot = async () => {
    p.onShot(p.device.name, '', '')
    try {
      const dataUrl = (await ref.current!.capturePage()).toDataURL()
      const file = await window.breakpoint.saveScreenshot(dataUrl, p.device.name)
      const copied = await copyImage(dataUrl)
      p.onShot(p.device.name, file, dataUrl, copied)
    } catch (err) {
      p.onShot(p.device.name, '', '', false, err)
    }
  }
  const devtools = () => {
    const el = ref.current!
    el.isDevToolsOpened() ? el.closeDevTools() : el.openDevTools()
  }

  return (
    <div className={p.locked ? 'device locked' : 'device'} style={{ width: (w + 2 * (frame?.pad ?? 0)) * p.zoom }}>
      <div className="device-bar">
        <div className="device-title">
          <span className="device-name">{p.device.name}</span>
          <span className="device-size">{w} x {h}</span>
          {host && <button className="device-badge own" title="This device has its own address. Click to change." onClick={startEdit}>{host}</button>}
          {p.locked && <span className="device-badge">Locked</span>}
          {p.overflow && (
            <button
              className="device-badge warn"
              title={`Page is wider than the screen. Click to show the culprit: ${p.overflow.selector}`}
              onClick={() => ref.current?.send('bp-highlight', { selector: p.overflow!.selector })}
            >
              +{p.overflow.px}px
            </button>
          )}
        </div>
        <div className="device-actions">
          <button className={p.locked ? 'on' : ''} title={p.locked ? 'Unlock: follow the other devices again' : 'Lock: keep this device still'} onClick={p.onLock}>
            {p.locked ? <Lock size={14} /> : <LockOpen size={14} />}
          </button>
          <button className={editing ? 'on' : ''} title="Give this device its own address" onClick={() => (editing ? setEditing(false) : startEdit())}><Link2 size={14} /></button>
          <button title="Reload" onClick={() => ref.current?.reload()}><RefreshCw size={14} /></button>
          <div className="more-wrap">
            <button className={menu ? 'on' : ''} title="More" onClick={() => setMenu(!menu)}><MoreHorizontal size={14} /></button>
            {menu && (
              <div className="more-menu" onMouseLeave={() => setMenu(false)}>
                <button onClick={act(p.onRotate)}><RotateCw size={14} />Rotate</button>
                <button onClick={act(shot)}><Camera size={14} />Screenshot</button>
                <button onClick={act(devtools)}><Code2 size={14} />DevTools</button>
                {p.onDuplicate && <button onClick={act(p.onDuplicate)}><Copy size={14} />Duplicate</button>}
                {p.onPopout && <button onClick={act(p.onPopout)}><PictureInPicture2 size={14} />Pop out</button>}
                {p.onHide && <button onClick={act(p.onHide)}><X size={14} />Hide</button>}
              </div>
            )}
          </div>
        </div>
      </div>
      {editing && (
        <form
          className="device-url"
          onSubmit={(e) => { e.preventDefault(); p.onSetUrl(draft); setEditing(false) }}
        >
          <input
            autoFocus value={draft} spellCheck={false} placeholder="localhost:3000 or a live URL"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && setEditing(false)}
          />
          {p.ownOrigin && <button type="button" className="link" onClick={() => { p.onSetUrl(''); setEditing(false) }}>Follow main</button>}
        </form>
      )}
      {(() => {
        const screen = (
      <div className="device-screen" onMouseEnter={() => p.onHover?.(true)} onMouseLeave={() => p.onHover?.(false)} style={{ width: w * p.zoom, height: h * p.zoom, ...(frame?.kind === 'plain' ? { borderRadius: (frame.radius - frame.pad) * p.zoom } : {}) }}>
        <webview
          ref={ref as any}
          src={initialUrl}
          partition="persist:breakpoint"
          {...({ allowpopups: "true" } as object)}
          useragent={p.device.userAgent}
          preload={window.breakpoint.webviewPreload}
          style={{ width: w, height: h, transform: `scale(${p.zoom})` }}
        />
      </div>
        )
        if (!frame) return screen
        if (insetKind) {
          const z = p.zoom
          const inner = insetKind === 'classic' ? 0 : (frame.radius - frame.pad) * z
          return (
            <div className={`bezel bezel-${frame.kind}`} style={{ padding: frame.pad * z, borderRadius: frame.radius * z }}>
              {insetKind === 'classic' && (
                <div className="chin" style={{ height: 64 * z }}>
                  <span className="speaker" style={{ width: 50 * z, height: 6 * z, borderRadius: 3 * z, marginTop: 30 * z }} />
                </div>
              )}
              <div className="screen-wrap" style={{ borderRadius: inner }}>
                {screen}
                <div className="home-overlay">
                  <StatusBar kind={frame.kind} h={INSETS[insetKind].top} z={z} overlay />
                  {frame.home > 0 && (
                    <span className="overlay-home" style={{ bottom: 8 * z, width: frame.home * z, height: Math.max(2, 5 * z), borderRadius: 3 * z }} />
                  )}
                </div>
              </div>
              {insetKind === 'classic' && <BottomStrip f={frame} z={z} />}
            </div>
          )
        }
        return (
          <div className={`bezel bezel-${frame.kind}`} style={{ padding: frame.pad * p.zoom, borderRadius: frame.radius * p.zoom }}>
            {frame.top > 0 && <TopStrip f={frame} z={p.zoom} />}
            {screen}
            {frame.bottom > 0 && <BottomStrip f={frame} z={p.zoom} />}
          </div>
        )
      })()}
    </div>
  )
}
