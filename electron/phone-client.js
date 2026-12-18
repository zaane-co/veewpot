(function () {
  if (window.__bp) return
  window.__bp = true
  var cfg = window.__bpCfg || {}

  // Borrow the desktop's saved sign-ins (localStorage) once per phone session, before the app boots
  try {
    if (!sessionStorage.getItem('bp-storage')) {
      var x = new XMLHttpRequest()
      x.open('GET', '/__bp_phone/storage', false)
      x.send()
      var data = JSON.parse(x.responseText || '{}')
      for (var k in data) localStorage.setItem(k, data[k])
      sessionStorage.setItem('bp-storage', '1')
    }
  } catch (e) {}

  // Keep runtime-built URLs to this site's domains inside the proxy
  function sameSite(host) {
    var h = host.split(':')[0]
    return h === cfg.site || h.slice(-(cfg.site.length + 1)) === '.' + cfg.site
  }
  function rw(u) {
    var m = /^(https?:)?\/\/([^\/?#]+)(.*)$/i.exec(u)
    if (!m || !cfg.site || !sameSite(m[2])) return u
    var proto = (m[1] || cfg.proto).toLowerCase(), host = m[2].toLowerCase()
    if (host === cfg.host && proto === cfg.proto) return location.origin + (m[3] || '/')
    return location.origin + '/__bp_h/' + (proto === 'https:' ? 's' : 'p') + '/' + host + (m[3] || '/')
  }
  var _fetch = window.fetch
  window.fetch = function (input, init) {
    if (typeof input === 'string') input = rw(input)
    else if (input instanceof URL) input = rw(input.href)
    else if (input && input.url && rw(input.url) !== input.url) input = new Request(rw(input.url), input)
    return _fetch.call(this, input, init)
  }
  var _open = XMLHttpRequest.prototype.open
  XMLHttpRequest.prototype.open = function () { arguments[1] = rw(String(arguments[1])); return _open.apply(this, arguments) }
  var _wopen = window.open
  window.open = function () { if (arguments[0]) arguments[0] = rw(String(arguments[0])); return _wopen.apply(window, arguments) }
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest && e.target.closest('a[href]')
    if (a) { var r = rw(a.href); if (r !== a.href) a.href = r }
  }, true)
  var post = function (channel, data) {
    fetch('/__bp_phone/send', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ channel: channel, data: data }), keepalive: true }).catch(function () {})
  }
  function cssPath(el) {
    var parts = []
    while (el && el.nodeType === 1 && el !== document.body) {
      if (el.id) { parts.unshift('#' + CSS.escape(el.id)); break }
      var i = 1, sib = el
      while ((sib = sib.previousElementSibling)) if (sib.tagName === el.tagName) i++
      parts.unshift(el.tagName.toLowerCase() + ':nth-of-type(' + i + ')')
      el = el.parentElement
    }
    return parts.length ? (parts[0].charAt(0) === '#' ? '' : 'body > ') + parts.join(' > ') : 'body'
  }
  var applying = false, replaying = false, raf = 0
  addEventListener('scroll', function () {
    if (applying) return
    cancelAnimationFrame(raf)
    raf = requestAnimationFrame(function () {
      var el = document.scrollingElement || document.documentElement
      post('bp-scroll', { x: scrollX / Math.max(1, el.scrollWidth - innerWidth), y: scrollY / Math.max(1, el.scrollHeight - innerHeight) })
    })
  }, { passive: true })
  document.addEventListener('click', function (e) {
    if (replaying || !e.isTrusted || !(e.target instanceof Element)) return
    post('bp-click', { selector: cssPath(e.target) })
  }, true)
  document.addEventListener('input', function (e) {
    var t = e.target
    if (replaying || !e.isTrusted || !t || !('value' in t)) return
    post('bp-input', { selector: cssPath(t), value: t.type === 'checkbox' || t.type === 'radio' ? t.checked : t.value })
  }, true)

  var KEY = 'bp-remote-nav', lastPath = ''
  function here() { return location.pathname + location.search + location.hash }
  function reportNav() {
    var p = here()
    if (p === lastPath) return
    lastPath = p
    if (sessionStorage.getItem(KEY) === p) { sessionStorage.removeItem(KEY); return }
    post('bp-nav', { path: p })
  }
  ;['pushState', 'replaceState'].forEach(function (k) {
    var orig = history[k]
    history[k] = function () { var r = orig.apply(this, arguments); setTimeout(reportNav, 0); return r }
  })
  addEventListener('popstate', reportNav)
  reportNav()

  new EventSource('/__bp_phone/events').onmessage = function (ev) {
    var m = JSON.parse(ev.data), d = m.data, el
    if (m.channel === 'bp-scroll') {
      applying = true
      var s = document.scrollingElement || document.documentElement
      scrollTo(d.x * Math.max(0, s.scrollWidth - innerWidth), d.y * Math.max(0, s.scrollHeight - innerHeight))
      setTimeout(function () { applying = false }, 80)
    } else if (m.channel === 'bp-click') {
      el = document.querySelector(d.selector)
      if (el) { replaying = true; try { el.click() } finally { replaying = false } }
    } else if (m.channel === 'bp-input') {
      el = document.querySelector(d.selector)
      if (!el) return
      replaying = true
      try {
        if (typeof d.value === 'boolean') el.checked = d.value
        else { var set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value'); set && set.set ? set.set.call(el, d.value) : (el.value = d.value) }
        el.dispatchEvent(new Event('input', { bubbles: true }))
        el.dispatchEvent(new Event('change', { bubbles: true }))
      } finally { replaying = false }
    } else if (m.channel === 'bp-nav' && d.path !== here()) {
      sessionStorage.setItem(KEY, d.path)
      location.href = d.path
    }
  }
})()
