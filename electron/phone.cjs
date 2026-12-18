// Real-phone preview: a Wi-Fi proxy to whatever the app is showing, with a
// small injected script that syncs scroll / taps / typing both ways.
const http = require('http')
const https = require('https')
const net = require('net')
const tls = require('tls')
const os = require('os')
const fs = require('fs')
const path = require('path')
const QRCode = require('qrcode')

const CLIENT = fs.readFileSync(path.join(__dirname, 'phone-client.js'), 'utf8')
const TAG = '<script src="/__bp_phone/client.js"></script>'
let server = null, port = 0, target = null, onMsg = () => {}
const clients = new Set()

function lanIp() {
  const ifs = os.networkInterfaces()
  for (const name of ['en0', 'en1', ...Object.keys(ifs)]) {
    for (const a of ifs[name] || []) if (a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254')) return a.address
  }
  return null
}

function handle(req, res) {
  if (req.url.startsWith('/__bp_phone/')) {
    if (req.url === '/__bp_phone/client.js') {
      res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-store' })
      return res.end(CLIENT)
    }
    if (req.url === '/__bp_phone/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' })
      res.write(':ok\n\n')
      clients.add(res)
      req.on('close', () => clients.delete(res))
      return
    }
    if (req.url === '/__bp_phone/send' && req.method === 'POST') {
      let body = ''
      req.on('data', (c) => { body += c; if (body.length > 1e5) req.destroy() })
      req.on('end', () => {
        res.writeHead(204); res.end()
        try {
          const m = JSON.parse(body)
          if (m.channel === 'bp-nav') m.data = { url: new URL(m.data.path, target).toString() }
          onMsg({ from: 'phone', channel: m.channel, data: m.data })
        } catch {}
      })
      return
    }
    res.writeHead(404); return res.end()
  }
  if (!target) { res.writeHead(503); return res.end('Nothing to preview yet') }

  const t = new URL(target)
  const headers = { ...req.headers, host: t.host, 'accept-encoding': 'identity' }
  if (headers.origin) headers.origin = t.origin
  if (headers.referer) headers.referer = headers.referer.replace(/^https?:\/\/[^/]+/, t.origin)
  const up = (t.protocol === 'https:' ? https : http).request(
    { protocol: t.protocol, hostname: t.hostname, port: t.port, method: req.method, path: req.url, headers, rejectUnauthorized: false },
    (r) => {
      const h = { ...r.headers }
      delete h['content-security-policy']; delete h['content-security-policy-report-only']; delete h['strict-transport-security']
      if (h.location && h.location.startsWith(t.origin)) h.location = h.location.slice(t.origin.length) || '/'
      if (h['set-cookie']) {
        h['set-cookie'] = [].concat(h['set-cookie']).map((c) =>
          c.replace(/;\s*domain=[^;]+/i, '').replace(/;\s*secure/i, '').replace(/;\s*samesite=none/i, '; SameSite=Lax'))
      }
      if (!/text\/html/i.test(h['content-type'] || '')) { res.writeHead(r.statusCode, h); return r.pipe(res) }
      const chunks = []
      r.on('data', (c) => chunks.push(c))
      r.on('end', () => {
        let html = Buffer.concat(chunks).toString('utf8')
        html = /<\/head>/i.test(html) ? html.replace(/<\/head>/i, TAG + '</head>') : TAG + html
        delete h['content-length']; delete h['transfer-encoding']
        res.writeHead(r.statusCode, h)
        res.end(html)
      })
    }
  )
  up.on('error', (e) => {
    if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain' })
    res.end(`Breakpoint could not reach ${target}\n${e.message}`)
  })
  req.pipe(up)
}

// Pass websockets (hot reload) straight through
function upgrade(req, socket, head) {
  if (!target) return socket.destroy()
  const t = new URL(target)
  const secure = t.protocol === 'https:'
  const conn = (secure ? tls : net).connect({ host: t.hostname, port: +t.port || (secure ? 443 : 80), servername: t.hostname }, () => {
    let raw = `${req.method} ${req.url} HTTP/1.1\r\n`
    for (const [k, v] of Object.entries(req.headers)) raw += `${k}: ${k === 'host' ? t.host : k === 'origin' ? t.origin : v}\r\n`
    conn.write(raw + '\r\n')
    conn.write(head)
    socket.pipe(conn).pipe(socket)
  })
  conn.on('error', () => socket.destroy())
  socket.on('error', () => conn.destroy())
}

function setTarget(url) { try { const u = new URL(url); if (/^https?:$/.test(u.protocol)) target = u.origin } catch {} }

async function start(url) {
  const ip = lanIp()
  if (!ip) throw new Error('Connect this Mac to Wi-Fi first')
  if (!/^https?:/.test(url)) throw new Error('Open a website or local server first')
  if (!server) {
    server = http.createServer(handle)
    server.on('upgrade', upgrade)
    await new Promise((r, j) => { server.once('error', j); server.listen(0, '0.0.0.0', r) })
    port = server.address().port
    const ping = setInterval(() => { if (!server) return clearInterval(ping); for (const c of clients) c.write(':ping\n\n') }, 20000)
  }
  setTarget(url)
  const u = new URL(url)
  const phoneUrl = `http://${ip}:${port}${u.pathname}${u.search}${u.hash}`
  return { url: phoneUrl, qr: await QRCode.toDataURL(phoneUrl, { margin: 1, width: 320 }) }
}

function stop() {
  for (const c of clients) c.end()
  clients.clear()
  if (server) { server.close(); server = null; port = 0 }
  target = null
}

function forward(msg) {
  if (!clients.size || !target) return
  let out = { channel: msg.channel, data: msg.data }
  if (msg.channel === 'bp-nav') {
    let u
    try { u = new URL(msg.data.url) } catch { return }
    if (!/^https?:$/.test(u.protocol)) return
    target = u.origin
    out = { channel: 'bp-nav', data: { path: u.pathname + u.search + u.hash } }
  }
  const line = `data: ${JSON.stringify(out)}\n\n`
  for (const c of clients) c.write(line)
}

module.exports = { start, stop, forward, port: () => port, onMessage: (fn) => { onMsg = fn } }
