import { useEffect, useRef, useState } from 'react'
import { Camera, Code2, Copy, Link2, Lock, LockOpen, MoreHorizontal, PictureInPicture2, RefreshCw, RotateCw, X } from 'lucide-react'
import type { Device } from './devices'

export interface Overflow { px: number; selector: string }

interface Props {
  device: Device
  url: string
  zoom: number
  rotated: boolean
  locked: boolean
  overflow?: Overflow | null
  ownOrigin?: string
  onSetUrl: (input: string) => void
  onDuplicate?: () => void
  onLock: () => void
  onRotate: () => void
  onHide?: () => void
  onPopout?: () => void
  register: (id: string, el: WebviewTag | null) => void
  onMessage: (id: string, channel: string, data: any) => void
  onNavigate: (id: string, url: string) => void
  onShot: (name: string, file: string, thumb: string) => void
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
    const dataUrl = (await ref.current!.capturePage()).toDataURL()
    const file = await window.breakpoint.saveScreenshot(dataUrl, p.device.name)
    p.onShot(p.device.name, file, dataUrl)
  }
  const devtools = () => {
    const el = ref.current!
    el.isDevToolsOpened() ? el.closeDevTools() : el.openDevTools()
  }

  return (
    <div className={p.locked ? 'device locked' : 'device'} style={{ width: w * p.zoom }}>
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
      <div className="device-screen" style={{ width: w * p.zoom, height: h * p.zoom }}>
        <webview
          ref={ref as any}
          src={initialUrl}
          partition="persist:breakpoint"
          useragent={p.device.userAgent}
          preload={window.breakpoint.webviewPreload}
          style={{ width: w, height: h, transform: `scale(${p.zoom})` }}
        />
      </div>
    </div>
  )
}
