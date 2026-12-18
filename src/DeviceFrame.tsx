import { useEffect, useRef } from 'react'
import { Camera, Code2, Lock, LockOpen, RefreshCw, RotateCw, X } from 'lucide-react'
import type { Device } from './devices'

interface Props {
  device: Device
  url: string
  zoom: number
  rotated: boolean
  locked: boolean
  onLock: () => void
  onRotate: () => void
  onHide: () => void
  register: (id: string, el: WebviewTag | null) => void
  onMessage: (id: string, channel: string, data: any) => void
  onNavigate: (id: string, url: string) => void
  onToast: (msg: string, file?: string) => void
}

export default function DeviceFrame(p: Props) {
  const ref = useRef<WebviewTag | null>(null)
  const latest = useRef(p)
  latest.current = p
  const w = p.rotated ? p.device.height : p.device.width
  const h = p.rotated ? p.device.width : p.device.height

  useEffect(() => {
    const el = ref.current
    if (!el) return
    p.register(p.device.id, el)
    const onIpc = (e: any) => latest.current.onMessage(p.device.id, e.channel, e.args[0])
    const onNav = (e: any) => latest.current.onNavigate(p.device.id, e.url)
    const onInPage = (e: any) => e.isMainFrame && latest.current.onNavigate(p.device.id, e.url)
    el.addEventListener('ipc-message', onIpc)
    el.addEventListener('did-navigate', onNav)
    el.addEventListener('did-navigate-in-page', onInPage)
    return () => {
      el.removeEventListener('ipc-message', onIpc)
      el.removeEventListener('did-navigate', onNav)
      el.removeEventListener('did-navigate-in-page', onInPage)
      p.register(p.device.id, null)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const shot = async () => {
    const img = await ref.current!.capturePage()
    const file = await window.breakpoint.saveScreenshot(img.toDataURL(), p.device.name)
    p.onToast(`Saved ${p.device.name} screenshot`, file)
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
          {p.locked && <span className="device-badge">Locked</span>}
        </div>
        <div className="device-actions">
          <button className={p.locked ? 'on' : ''} title={p.locked ? 'Unlock: follow the other devices again' : 'Lock: keep this device still'} onClick={p.onLock}>
            {p.locked ? <Lock size={14} /> : <LockOpen size={14} />}
          </button>
          <button title="Rotate" onClick={p.onRotate}><RotateCw size={14} /></button>
          <button title="Reload" onClick={() => ref.current?.reload()}><RefreshCw size={14} /></button>
          <button title="Screenshot" onClick={shot}><Camera size={14} /></button>
          <button title="DevTools" onClick={devtools}><Code2 size={14} /></button>
          <button title="Hide" onClick={p.onHide}><X size={14} /></button>
        </div>
      </div>
      <div className="device-screen" style={{ width: w * p.zoom, height: h * p.zoom }}>
        <webview
          ref={ref as any}
          src={p.url}
          partition="persist:breakpoint"
          useragent={p.device.userAgent}
          preload={window.breakpoint.webviewPreload}
          style={{ width: w, height: h, transform: `scale(${p.zoom})` }}
        />
      </div>
    </div>
  )
}
