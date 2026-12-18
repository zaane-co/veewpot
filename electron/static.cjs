// Serves a dropped folder or HTML file with live reload on save.
const http = require('http')
const fs = require('fs')
const path = require('path')

const MIME = {
  html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8', css: 'text/css', js: 'text/javascript',
  mjs: 'text/javascript', json: 'application/json', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg',
  jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', ico: 'image/x-icon',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf', mp4: 'video/mp4', webm: 'video/webm',
  mp3: 'audio/mpeg', txt: 'text/plain; charset=utf-8', xml: 'application/xml', pdf: 'application/pdf', wasm: 'application/wasm',
}
const LIVE = '<script>(function(){var e=new EventSource("/__bp_live");e.onmessage=function(){location.reload()}})()</script>'
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
let server = null, root = null, port = 0, watcher = null, timer = null
const clients = new Set()

const inject = (html) => (/<\/body>/i.test(html) ? html.replace(/<\/body>/i, LIVE + '</body>') : html + LIVE)

function handler(req, res) {
  const u = new URL(req.url, 'http://x')
  if (u.pathname === '/__bp_live') {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' })
    res.write(':ok\n\n')
    clients.add(res)
    req.on('close', () => clients.delete(res))
    return
  }
  let p
  try { p = path.normalize(path.join(root, decodeURIComponent(u.pathname))) } catch { res.writeHead(400); return res.end() }
  if (p !== root && !p.startsWith(root + path.sep)) { res.writeHead(403); return res.end() }

  const send = (file) => {
    const ext = path.extname(file).slice(1).toLowerCase()
    const type = MIME[ext] || 'application/octet-stream'
    res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' })
    if (ext === 'html' || ext === 'htm') return res.end(inject(fs.readFileSync(file, 'utf8')))
    fs.createReadStream(file).pipe(res)
  }
  const listing = (dir) => {
    const items = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => !d.name.startsWith('.'))
      .map((d) => {
        const name = d.name + (d.isDirectory() ? '/' : '')
        return `<li><a href="${esc(path.posix.join(u.pathname, encodeURIComponent(d.name)) + (d.isDirectory() ? '/' : ''))}">${esc(name)}</a></li>`
      }).join('')
    res.writeHead(200, { 'content-type': MIME.html })
    res.end(inject(`<!doctype html><meta name=viewport content="width=device-width"><style>body{font:15px -apple-system,sans-serif;padding:24px}li{margin:6px 0}</style><h3>${esc(path.basename(dir))}</h3><ul>${items}</ul>`))
  }

  fs.stat(p, (err, st) => {
    if (!err && st.isDirectory()) {
      const idx = path.join(p, 'index.html')
      return fs.existsSync(idx) ? send(idx) : listing(p)
    }
    if (err) {
      const idx = path.join(root, 'index.html')
      if (!path.extname(p) && fs.existsSync(idx)) return send(idx) // single-page app fallback
      res.writeHead(404, { 'content-type': 'text/plain' })
      return res.end('Not found')
    }
    send(p)
  })
}

async function serve(target) {
  const st = fs.statSync(target)
  root = path.resolve(st.isDirectory() ? target : path.dirname(target))
  const entry = st.isDirectory() ? '' : path.basename(target)
  if (!server) {
    server = http.createServer(handler)
    await new Promise((r) => server.listen(0, '127.0.0.1', r))
    port = server.address().port
  }
  if (watcher) watcher.close()
  try {
    watcher = fs.watch(root, { recursive: true }, (_ev, f) => {
      if (f && /(^|[\\/])(node_modules|\.git)([\\/]|$)/.test(f)) return
      clearTimeout(timer)
      timer = setTimeout(() => { for (const c of clients) c.write('data: reload\n\n') }, 120)
    })
  } catch {}
  return `http://127.0.0.1:${port}/${encodeURIComponent(entry)}`
}

module.exports = { serve, port: () => port, root: () => root }
