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
