// Runs inside every device preview. Reports scroll + clicks to the host,
// and applies scroll / clicks coming from other devices.
const { ipcRenderer } = require('electron')

let applying = false
let raf = 0

window.addEventListener('scroll', () => {
  if (applying) return
  cancelAnimationFrame(raf)
  raf = requestAnimationFrame(() => {
    const el = document.scrollingElement || document.documentElement
    const maxY = Math.max(1, el.scrollHeight - window.innerHeight)
    const maxX = Math.max(1, el.scrollWidth - window.innerWidth)
    ipcRenderer.sendToHost('bp-scroll', { x: window.scrollX / maxX, y: window.scrollY / maxY })
  })
}, { passive: true })

ipcRenderer.on('bp-scroll-to', (_e, { x, y }) => {
  applying = true
  const el = document.scrollingElement || document.documentElement
  window.scrollTo(
    x * Math.max(0, el.scrollWidth - window.innerWidth),
    y * Math.max(0, el.scrollHeight - window.innerHeight)
  )
  setTimeout(() => { applying = false }, 80)
})

// Build a reasonably stable CSS path for an element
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

let replaying = false
document.addEventListener('click', (e) => {
  if (replaying || !e.isTrusted) return
  const target = e.target
  if (!(target instanceof Element)) return
  ipcRenderer.sendToHost('bp-click', { selector: cssPath(target) })
}, true)

ipcRenderer.on('bp-click-at', (_e, { selector }) => {
  try {
    const el = document.querySelector(selector)
    if (!el) return
    replaying = true
    el.click()
  } finally {
    replaying = false
  }
})

// Typing sync: mirror field values across devices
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
      const proto = Object.getPrototypeOf(el)
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
      setter ? setter.call(el, value) : (el.value = value) // works with React-controlled inputs
    }
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
  } finally { typing = false }
})
