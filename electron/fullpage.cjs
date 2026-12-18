// Full-page capture by scrolling and stitching, like a person would:
// 1) scroll through once so lazy images load and scroll animations play
// 2) capture one screen at a time and stitch them
// 3) after the first screen, hide fixed/sticky bars so they don't repeat
// Works for normal pages and for apps that scroll inside a panel.
const { nativeImage } = require('electron')

const MAX_CSS_HEIGHT = 25000

const PREP = `(() => {
  const se = document.scrollingElement || document.documentElement
  let el = se
  if (se.scrollHeight <= innerHeight + 2) {
    let best = null, area = 0
    for (const n of document.querySelectorAll('body *')) {
      const cs = getComputedStyle(n)
      if (!/(auto|scroll|overlay)/.test(cs.overflowY) || n.scrollHeight <= n.clientHeight + 2) continue
      const r = n.getBoundingClientRect()
      const a = r.width * r.height
      if (a > area) { area = a; best = n }
    }
    if (best) el = best
  }
  const doc = el === se
  window.__bpEl = el
  window.__bpDoc = doc
  window.__bpOrig = doc ? scrollY : el.scrollTop
  document.documentElement.style.setProperty('scroll-behavior', 'auto', 'important')
  if (!doc) el.style.setProperty('scroll-behavior', 'auto', 'important')
  const r = doc ? { top: 0, left: 0, width: innerWidth } : el.getBoundingClientRect()
  const top = Math.max(0, r.top), left = Math.max(0, r.left)
  const client = doc ? innerHeight : el.clientHeight
  return {
    doc, top, left,
    width: Math.min(doc ? innerWidth : el.clientWidth, innerWidth - left),
    height: Math.min(client, innerHeight - top),
    client, scrollHeight: el.scrollHeight, vw: innerWidth, vh: innerHeight,
  }
})()`

const scrollTo = (y, delay) => `(() => {
  const el = window.__bpEl
  if (window.__bpDoc) window.scrollTo(0, ${y}); else el.scrollTop = ${y}
  return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() =>
    setTimeout(() => r(window.__bpDoc ? scrollY : el.scrollTop), ${delay}))))
})()`

const WAIT_ASSETS = `(() => {
  const imgs = [...document.images].filter((i) => !i.complete)
  const loaded = Promise.all(imgs.map((i) => new Promise((r) => { i.addEventListener('load', r, { once: true }); i.addEventListener('error', r, { once: true }) })))
  return Promise.race([Promise.all([loaded, document.fonts ? document.fonts.ready : null]), new Promise((r) => setTimeout(r, 2500))]).then(() => true)
})()`

const HIDE_FIXED = `(() => {
  const el = window.__bpEl
  window.__bpHidden = []
  for (const n of document.querySelectorAll('body *')) {
    if (n === el || n.contains(el)) continue
    const p = getComputedStyle(n).position
    if (p !== 'fixed' && p !== 'sticky') continue
    window.__bpHidden.push([n, n.style.getPropertyValue('visibility'), n.style.getPropertyPriority('visibility')])
    n.style.setProperty('visibility', 'hidden', 'important')
  }
  return true
})()`

const RESTORE = `(() => {
  for (const [n, v, pr] of window.__bpHidden || []) { if (v) n.style.setProperty('visibility', v, pr); else n.style.removeProperty('visibility') }
  const el = window.__bpEl
  if (window.__bpDoc) window.scrollTo(0, window.__bpOrig); else if (el) el.scrollTop = window.__bpOrig
  document.documentElement.style.removeProperty('scroll-behavior')
  if (el && !window.__bpDoc) el.style.removeProperty('scroll-behavior')
  delete window.__bpEl; delete window.__bpHidden
  return true
})()`

// Copy a block of rows/columns from one BGRA bitmap into another
function blit(src, srcW, srcH, dst, dstW, dstH, sx, sy, w, h, dx, dy) {
  for (let row = 0; row < h; row++) {
    const s = sy + row, d = dy + row
    if (s < 0 || s >= srcH || d < 0 || d >= dstH) continue
    const start = (s * srcW + sx) * 4
    src.copy(dst, (d * dstW + dx) * 4, start, start + Math.min(w, srcW - sx, dstW - dx) * 4)
  }
}

async function fullPage(wc) {
  const js = (code) => wc.executeJavaScript(code, true)
  const m = await js(PREP)
  const total = Math.min(m.scrollHeight, MAX_CSS_HEIGHT)
  const maxScroll = Math.max(0, total - m.client)
  try {
    // Pass 1: wake up lazy content and scroll animations
    for (let y = 0; y <= maxScroll; y += m.height) await js(scrollTo(y, 70))
    await js(scrollTo(maxScroll, 120))
    await js(WAIT_ASSETS)

    // Pass 2: capture and stitch
    const extra = maxScroll
    let out = null, W = 0, H = 0, scale = 1
    for (let y = 0, first = true; ; y += m.height) {
      const real = await js(scrollTo(Math.min(y, maxScroll), first ? 250 : 160))
      const img = await wc.capturePage()
      const { width: iw, height: ih } = img.getSize()
      const bmp = img.toBitmap()
      if (first) {
        scale = iw / m.vw
        W = iw
        H = Math.round((m.vh + extra) * scale)
        out = Buffer.alloc(W * H * 4, 255)
        const top = Math.round(m.top * scale), bottom = Math.round((m.top + m.height) * scale)
        // Everything outside the scrolling area comes from the first screen
        blit(bmp, iw, ih, out, W, H, 0, 0, iw, ih, 0, 0)
        blit(bmp, iw, ih, out, W, H, 0, bottom, iw, ih - bottom, 0, bottom + Math.round(extra * scale))
        void top
      }
      const sx = Math.round(m.left * scale), sy = Math.round(m.top * scale)
      const rw = Math.round(m.width * scale), rh = Math.round(m.height * scale)
      blit(bmp, iw, ih, out, W, H, sx, sy, rw, rh, sx, Math.round((m.top + real) * scale))
      if (first) { await js(HIDE_FIXED); first = false }
      if (real >= maxScroll - 1) break
    }
    return nativeImage.createFromBitmap(out, { width: W, height: H, scaleFactor: scale }).toPNG()
  } finally {
    await js(RESTORE).catch(() => {})
  }
}

module.exports = { fullPage }
