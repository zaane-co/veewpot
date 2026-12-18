// Runs inside every device preview.
const { ipcRenderer } = require('electron')

function cssPath(el) {
  const parts = []
  while (el && el.nodeType === 1 && el !== document.body) {
    if (el.id) { parts.unshift('#' + CSS.escape(el.id)); break }
    let i = 1, sib = el
    while ((sib = sib.previousElementSibling)) if (sib.tagName === el.tagName) i++
    parts.unshift(`${el.tagName.toLowerCase()}:nth-of-type(${i})`)
    el = el.parentElement
  }
  return parts.length ? (parts[0].startsWith('#') ? '' : 'body > ') + parts.join(' > ') : 'body'
}

// ---- scroll sync ----
let applying = false, raf = 0
window.addEventListener('scroll', () => {
  if (applying) return
  cancelAnimationFrame(raf)
  raf = requestAnimationFrame(() => {
    const el = document.scrollingElement || document.documentElement
    ipcRenderer.sendToHost('bp-scroll', {
      x: window.scrollX / Math.max(1, el.scrollWidth - window.innerWidth),
      y: window.scrollY / Math.max(1, el.scrollHeight - window.innerHeight),
    })
  })
}, { passive: true })
ipcRenderer.on('bp-scroll-to', (_e, { x, y }) => {
  applying = true
  const el = document.scrollingElement || document.documentElement
  window.scrollTo(x * Math.max(0, el.scrollWidth - window.innerWidth), y * Math.max(0, el.scrollHeight - window.innerHeight))
  setTimeout(() => { applying = false }, 80)
})

// ---- overlay box for Alt-hover and highlights ----
let box = null
function showBox(el, color) {
  if (!box) {
    box = document.createElement('div')
    box.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483647;border:2px solid;border-radius:3px;transition:all .05s'
    document.documentElement.appendChild(box)
  }
  const r = el.getBoundingClientRect()
  Object.assign(box.style, { display: 'block', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px', borderColor: color })
}
const hideBox = () => { if (box) box.style.display = 'none' }
document.addEventListener('mousemove', (e) => {
  if (e.altKey && e.target instanceof Element) showBox(e.target, '#4f7cff')
  else hideBox()
}, true)
window.addEventListener('keyup', (e) => { if (e.key === 'Alt') hideBox() })
ipcRenderer.on('bp-highlight', (_e, { selector }) => {
  const el = document.querySelector(selector)
  if (!el) return
  el.scrollIntoView({ block: 'center', inline: 'nearest' })
  setTimeout(() => showBox(el, '#e5484d'), 250)
  setTimeout(hideBox, 3000)
})

// ---- clicks: Alt+click opens source, plain clicks sync ----
function hintsFor(el) {
  const out = []
  for (let n = el, i = 0; n && n.nodeType === 1 && n !== document.body && i < 4; n = n.parentElement, i++) {
    let text = Array.from(n.childNodes).filter((c) => c.nodeType === 3).map((c) => c.textContent).join(' ').replace(/\s+/g, ' ').trim()
    if (text.length > 40) text = text.slice(0, 40).replace(/\s+\S*$/, '')
    const rel = n.getAttribute('data-inspector-relative-path')
    out.push({
      insp: n.getAttribute('data-insp-path') || (rel ? `${rel}:${n.getAttribute('data-inspector-line')}` : ''),
      id: n.id || '',
      text,
      cls: typeof n.className === 'string' ? n.className.trim().replace(/\s+/g, ' ') : '',
    })
  }
  return out
}
let replaying = false
document.addEventListener('click', (e) => {
  if (!(e.target instanceof Element)) return
  if (e.altKey && e.isTrusted) {
    e.preventDefault(); e.stopPropagation(); hideBox()
    ipcRenderer.sendToHost('bp-source', { pageUrl: location.href, hints: hintsFor(e.target) })
    return
  }
  if (replaying || !e.isTrusted) return
  ipcRenderer.sendToHost('bp-click', { selector: cssPath(e.target) })
}, true)
ipcRenderer.on('bp-click-at', (_e, { selector }) => {
  const el = document.querySelector(selector)
  if (!el) return
  replaying = true
  try { el.click() } finally { replaying = false }
})

// ---- typing sync ----
let typing = false
document.addEventListener('input', (e) => {
  if (typing || !e.isTrusted) return
  const t = e.target
  if (!(t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement)) return
  const value = t instanceof HTMLInputElement && (t.type === 'checkbox' || t.type === 'radio') ? t.checked : t.value
  ipcRenderer.sendToHost('bp-input', { selector: cssPath(t), value })
}, true)
ipcRenderer.on('bp-input-set', (_e, { selector, value }) => {
  const el = document.querySelector(selector)
  if (!el) return
  typing = true
  try {
    if (typeof value === 'boolean') el.checked = value
    else {
      const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')?.set
      setter ? setter.call(el, value) : (el.value = value) // works with React-controlled inputs
    }
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
  } finally { typing = false }
})

// ---- overflow detection: is the page wider than the screen? ----
const clips = (v) => v === 'hidden' || v === 'clip' || v === 'auto' || v === 'scroll'
function findCulprit(vw) {
  const all = document.body.getElementsByTagName('*')
  for (let i = 0; i < all.length && i < 5000; i++) {
    const el = all[i]
    const r = el.getBoundingClientRect()
    if (!r.width || r.right <= vw + 1 || r.left >= vw) continue
    if (getComputedStyle(el).position === 'fixed') continue
    let clipped = false
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      if (clips(getComputedStyle(p).overflowX)) { clipped = true; break }
    }
    if (!clipped) return el
  }
  return null
}
let lastReport = 'init', checkTimer = 0
function checkOverflow() {
  if (!document.body) return
  const root = document.documentElement
  const hidden = clips(getComputedStyle(root).overflowX) || clips(getComputedStyle(document.body).overflowX)
  const px = hidden ? 0 : root.scrollWidth - root.clientWidth
  let report = null
  if (px > 1) {
    const el = findCulprit(root.clientWidth)
    report = { px, selector: el ? cssPath(el) : 'body' }
  }
  const key = JSON.stringify(report)
  if (key === lastReport) return
  lastReport = key
  ipcRenderer.sendToHost('bp-overflow', report)
}
const scheduleCheck = () => { clearTimeout(checkTimer); checkTimer = setTimeout(checkOverflow, 800) }
window.addEventListener('load', scheduleCheck)
window.addEventListener('resize', scheduleCheck)
document.addEventListener('DOMContentLoaded', () => {
  scheduleCheck()
  new MutationObserver(scheduleCheck).observe(document.body, { childList: true, subtree: true, attributes: true })
})

// ---- layout check: rule-based scan for common responsive problems ----
function labelOf(el) {
  const t = (el.innerText || el.getAttribute('aria-label') || el.getAttribute('alt') || '').trim().replace(/\s+/g, ' ')
  return t ? `"${t.slice(0, 40)}${t.length > 40 ? '…' : ''}"` : `<${el.tagName.toLowerCase()}>`
}
function ownText(el) {
  for (const c of el.childNodes) if (c.nodeType === 3 && c.textContent.trim()) return c.textContent.trim()
  return ''
}
function pinned(el) {
  for (let n = el; n && n !== document.body; n = n.parentElement) {
    const pos = getComputedStyle(n).position
    if (pos === 'fixed' || pos === 'sticky') return true
  }
  return false
}
function audit() {
  const issues = []
  const count = {}
  const add = (type, el, detail, max = 8) => {
    count[type] = (count[type] || 0) + 1
    if (count[type] <= max) issues.push({ type, selector: cssPath(el), detail })
  }
  const root = document.documentElement
  const vw = root.clientWidth, vh = window.innerHeight, mobile = vw < 768

  const hidden = clips(getComputedStyle(root).overflowX) || clips(getComputedStyle(document.body).overflowX)
  const px = hidden ? 0 : root.scrollWidth - root.clientWidth
  if (px > 1) {
    const c = findCulprit(vw)
    add('overflow', c || document.body, `Page is ${px}px wider than the screen${c ? `, caused by ${labelOf(c)}` : ''}`)
  }

  const targets = []
  const all = document.body.getElementsByTagName('*')
  for (let i = 0; i < all.length && i < 6000; i++) {
    const el = all[i]
    const r = el.getBoundingClientRect()
    if (!r.width || !r.height) continue
    const cs = getComputedStyle(el)
    if (cs.visibility === 'hidden' || cs.opacity === '0') continue
    const text = ownText(el)

    if (text) {
      const cutX = (cs.overflowX === 'hidden' || cs.overflowX === 'clip') && el.scrollWidth > el.clientWidth + 1 && cs.textOverflow !== 'ellipsis'
      const cutY = (cs.overflowY === 'hidden' || cs.overflowY === 'clip') && el.scrollHeight > el.clientHeight + 2 && cs.getPropertyValue('-webkit-line-clamp') === 'none'
      if (cutX) add('clipped', el, `${labelOf(el)} is cut off on the right`)
      else if (cutY) add('clipped', el, `${labelOf(el)} is cut off at the bottom`)
      const size = parseFloat(cs.fontSize)
      if (mobile && size < 12) add('small-text', el, `${labelOf(el)} is ${size}px, hard to read on a phone`)
    }

    if (el.matches('a[href],button,input:not([type=hidden]),select,textarea,[role=button]')) {
      targets.push([el, r])
      const inlineLink = el.tagName === 'A' && cs.display === 'inline' && el.parentElement && /^(P|LI|SPAN|TD|LABEL|SMALL|EM|STRONG)$/.test(el.parentElement.tagName)
      if (mobile && !inlineLink && (r.width < 44 || r.height < 44)) {
        add('tap', el, `${labelOf(el)} is ${Math.round(r.width)}x${Math.round(r.height)}px, aim for at least 44x44`, 10)
      }
    } else if (/^(H1|H2|H3|IMG)$/.test(el.tagName)) targets.push([el, r])

    if (el.tagName === 'IMG' && el.naturalWidth > 600 && el.naturalWidth > r.width * devicePixelRatio * 2) {
      add('image', el, `Image is ${el.naturalWidth}px wide but shown at ${Math.round(r.width)}px, slowing the page`)
    }
    if ((cs.position === 'fixed' || cs.position === 'sticky') && r.width > vw * 0.5 && r.height > vh * 0.25 && r.height < vh * 0.95) {
      add('fixed', el, `${cs.position === 'fixed' ? 'Fixed' : 'Sticky'} ${labelOf(el)} covers ${Math.round((r.height / vh) * 100)}% of the screen`)
    }
  }

  const list = targets.slice(0, 300).filter(([el]) => !pinned(el))
  outer: for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const [a, ra] = list[i], [b, rb] = list[j]
      if (a.contains(b) || b.contains(a)) continue
      const w = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left)
      const h = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top)
      if (w <= 0 || h <= 0) continue
      if (w * h > Math.min(ra.width * ra.height, rb.width * rb.height) * 0.3) {
        add('overlap', a, `${labelOf(a)} overlaps ${labelOf(b)}`)
        if ((count.overlap || 0) >= 8) break outer
        break
      }
    }
  }
  return { issues, total: Object.values(count).reduce((s, n) => s + n, 0) }
}
ipcRenderer.on('bp-audit', () => {
  let out
  try { out = audit() } catch (e) { out = { issues: [], total: 0, error: String(e) } }
  ipcRenderer.sendToHost('bp-audit-result', out)
})
