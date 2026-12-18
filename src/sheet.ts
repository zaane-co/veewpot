// Screenshot sheet: every device, framed and labelled, on one image
import { frameFor, type FrameSpec } from './DeviceFrame'
import type { Device } from './devices'

export interface SheetItem { device: Device; rotated: boolean; dataUrl: string }
export interface SheetOptions { bg: string; frames: boolean; labels: boolean; title: string }

const loadImg = (src: string) =>
  new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src })

const isLight = (hex: string) => {
  const n = parseInt(hex.slice(1), 16)
  return ((n >> 16) & 255) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114 > 150
}

function size(f: FrameSpec | null, w: number, h: number) {
  return f ? { W: w + 2 * f.pad, H: h + 2 * f.pad + f.top + f.bottom } : { W: w, H: h }
}

function rect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number | number[], fill: string) {
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, r)
  ctx.fillStyle = fill
  ctx.fill()
}

function statusBar(ctx: CanvasRenderingContext2D, f: FrameSpec, x: number, y: number, w: number, h: number) {
  const pad = f.kind === 'island' ? 30 : 16
  ctx.fillStyle = '#fff'
  ctx.font = '600 13px Inter, -apple-system, sans-serif'
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  ctx.fillText('9:41', x + pad, y + h / 2)
  if (f.kind === 'island') rect(ctx, x + w / 2 - 60, y + 8, 120, 34, 17, '#000')
  if (f.kind === 'punch') { ctx.beginPath(); ctx.arc(x + w / 2, y + h / 2, 6, 0, Math.PI * 2); ctx.fillStyle = '#000'; ctx.fill() }
  // battery + signal bars
  const bx = x + w - pad - 24, by = y + h / 2 - 6
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.2
  ctx.beginPath(); ctx.roundRect(bx, by, 22, 12, 3); ctx.stroke()
  rect(ctx, bx + 2, by + 2, 16, 8, 1.5, '#fff')
  rect(ctx, bx + 23, by + 4, 2, 4, 1, '#fff')
  for (let i = 0; i < 4; i++) rect(ctx, bx - 26 + i * 5, by + 9 - i * 3, 3, 3 + i * 3, 1, '#fff')
}

function drawDevice(ctx: CanvasRenderingContext2D, f: FrameSpec | null, img: HTMLImageElement, w: number, h: number, x: number, y: number) {
  const shot = (sx: number, sy: number, r: number | number[]) => {
    ctx.save(); ctx.beginPath(); ctx.roundRect(sx, sy, w, h, r); ctx.clip(); ctx.drawImage(img, sx, sy, w, h); ctx.restore()
  }
  if (!f) return shot(x, y, 10)
  const { W, H } = size(f, w, h)

  if (f.kind === 'window') {
    rect(ctx, x, y, W, H, f.radius, '#2a2d35')
    for (let i = 0; i < 3; i++) { ctx.beginPath(); ctx.arc(x + 16 + i * 16, y + f.top / 2, 5, 0, Math.PI * 2); ctx.fillStyle = '#5b606b'; ctx.fill() }
    return shot(x, y + f.top, [0, 0, f.radius, f.radius])
  }

  rect(ctx, x, y, W, H, f.radius, '#000')
  ctx.strokeStyle = '#3a3d45'; ctx.lineWidth = 2
  ctx.beginPath(); ctx.roundRect(x, y, W, H, f.radius); ctx.stroke()
  const ix = x + f.pad, iy = y + f.pad, inner = Math.max(0, f.radius - f.pad)

  if (f.kind === 'plain') return shot(ix, iy, inner)

  if (f.kind === 'classic') {
    rect(ctx, x + W / 2 - 25, iy + 30, 50, 6, 3, '#2a2d35')
    rect(ctx, ix, iy + f.top - 20, w, 20, 0, '#1c1c1e')
    statusBar(ctx, f, ix, iy + f.top - 20, w, 20)
    shot(ix, iy + f.top, 0)
    ctx.strokeStyle = '#3a3d45'; ctx.lineWidth = 2
    ctx.beginPath(); ctx.arc(x + W / 2, iy + f.top + h + f.bottom / 2, 26, 0, Math.PI * 2); ctx.stroke()
    return
  }

  rect(ctx, ix, iy, w, f.top, [inner, inner, 0, 0], '#1c1c1e')
  statusBar(ctx, f, ix, iy, w, f.top)
  shot(ix, iy + f.top, 0)
  rect(ctx, ix, iy + f.top + h, w, f.bottom, [0, 0, inner, inner], '#1c1c1e')
  rect(ctx, x + W / 2 - f.home / 2, iy + f.top + h + f.bottom - 13, f.home, 5, 3, '#fff')
}

export async function buildSheet(items: SheetItem[], o: SheetOptions): Promise<string> {
  const imgs = await Promise.all(items.map((i) => loadImg(i.dataUrl)))
  const GAP = 80, PAD = 100, LABEL = o.labels ? 70 : 0, TITLE = o.title.trim() ? 110 : 0
  const boxes = items.map((it, i) => {
    const w = it.rotated ? it.device.height : it.device.width
    const h = it.rotated ? it.device.width : it.device.height
    const f = o.frames ? frameFor(it.device, it.rotated) : null
    return { it, img: imgs[i], f, w, h, ...size(f, w, h) }
  })
  const contentW = boxes.reduce((s, b) => s + b.W, 0) + GAP * Math.max(0, boxes.length - 1)
  const maxH = Math.max(...boxes.map((b) => b.H))
  const cw = contentW + PAD * 2, ch = maxH + PAD * 2 + LABEL + TITLE
  const scale = Math.min(2, 12000 / cw, 12000 / ch)

  const canvas = document.createElement('canvas')
  canvas.width = Math.round(cw * scale)
  canvas.height = Math.round(ch * scale)
  const ctx = canvas.getContext('2d')!
  ctx.scale(scale, scale)
  ctx.fillStyle = o.bg
  ctx.fillRect(0, 0, cw, ch)
  const light = isLight(o.bg)

  if (TITLE) {
    ctx.fillStyle = light ? '#111318' : '#ffffff'
    ctx.font = '700 46px Inter, -apple-system, sans-serif'
    ctx.textBaseline = 'alphabetic'
    ctx.textAlign = 'left'
    ctx.fillText(o.title.trim(), PAD, PAD + 46)
  }

  const base = PAD + TITLE + maxH // devices sit on a shared baseline
  let x = PAD
  for (const b of boxes) {
    drawDevice(ctx, b.f, b.img, b.w, b.h, x, base - b.H)
    if (LABEL) {
      ctx.textAlign = 'center'
      ctx.textBaseline = 'alphabetic'
      ctx.fillStyle = light ? '#111318' : '#ffffff'
      ctx.font = '600 22px Inter, -apple-system, sans-serif'
      ctx.fillText(b.it.device.name, x + b.W / 2, base + 40)
      ctx.fillStyle = light ? '#5b606b' : '#8a909c'
      ctx.font = '400 16px Inter, -apple-system, sans-serif'
      ctx.fillText(`${b.w} x ${b.h}`, x + b.W / 2, base + 64)
    }
    x += b.W + GAP
  }
  return canvas.toDataURL('image/png')
}
