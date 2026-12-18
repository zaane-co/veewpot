// Real-phone preview: a Wi-Fi proxy to whatever the app is showing.
// - Rewrites links to the site's own domains so the phone stays inside the proxy
//   (other subdomains and local ports go through /__bp_h/<s|p>/<host>/...)
// - Borrows the desktop session (cookies + localStorage), so logging in once on the Mac is enough
// - Injects a small script that syncs scroll / taps / typing / navigation both ways
const http = require('http')
const https = require('https')
const net = require('net')
const tls = require('tls')
const os = require('os')
const fs = require('fs')
const path = require('path')
const zlib = require('zlib')
const QRCode = require('qrcode')
const crypto = require('crypto')

const CLIENT = fs.readFileSync(path.join(__dirname, 'phone-client.js'), 'utf8')
const TAG = '<script src="/__bp_phone/client.js"></script>'
let server = null, port = 0, target = null, onMsg = () => {}
let hooks = { getCookies: async () => [], setCookie: async () => {}, getStorage: async () => '{}' }
const clients = new Set()
let token = '' // one-time secret from the QR code; nothing works without it

function lanIp() {
  const ifs = os.networkInterfaces()
  for (const name of ['en0', 'en1', ...Object.keys(ifs)]) {
    for (const a of ifs[name] || []) if (a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254')) return a.address
  }
  return null
}

// "app.example.co.uk" -> "example.co.uk"
function siteOf(hostname) {
  if (/^[\d.]+$/.test(hostname) || !hostname.includes('.')) return hostname
  const p = hostname.split('.')
  const n = p.length > 2 && p[p.length - 1].length === 2 && /^(co|com|org|net|gov|edu|ac)$/.test(p[p.length - 2]) ? 3 : 2
  return p.slice(-n).join('.')
}
const sameSite = (hostname) => target && siteOf(hostname) === siteOf(new URL(target).hostname)

// Map a real absolute URL (origin part) to its proxied form
function proxied(scheme, host, proxy) {
  const t = new URL(target)
  return host === t.host && scheme + ':' === t.protocol ? proxy : `${proxy}/__bp_h/${scheme === 'https' ? 's' : 'p'}/${host}`
}
function rewriter(proxy) {
  const t = new URL(target)
  const site = siteOf(t.hostname).replace(/\./g, '\\.')
  const re = new RegExp(`(https?:)?(//|\\\\/\\\\/)((?:[a-z0-9-]+\\.)*${site})(:\\d+)?(?!\\.?[a-z0-9-])`, 'gi')
  return (text) => text.replace(re, (_m, proto, slashes, host, portPart) => {
    const scheme = (proto || t.protocol).replace(':', '')
    const out = proxied(scheme, (host + (portPart || '')).toLowerCase(), proxy)
    return slashes.length > 2 ? out.replace(/\//g, '\\/') : out
  })
}

// /__bp_h/s/api.example.com/v1 -> https://api.example.com/v1
function upstreamFor(reqUrl) {
  const m = reqUrl.match(/^\/__bp_h\/([sp])\/([^/?#]+)(.*)$/)
  if (m) {
    const origin = (m[1] === 's' ? 'https://' : 'http://') + m[2]
    if (!sameSite(new URL(origin).hostname)) return null
    return { origin, path: m[3] || '/', prefix: `/__bp_h/${m[1]}/${m[2]}` }
  }
  return { origin: target, path: reqUrl, prefix: '' }
}
const realUrl = (p) => { const u = upstreamFor(p); return u ? new URL(u.path, u.origin).toString() : null }

// Cookies: browsers refuse __Host-/__Secure- cookies over plain http, so rename them for the phone
const toPhoneName = (n) => n.replace(/^__(Host|Secure)-/, '__bp$1-')
const fromPhoneName = (n) => n.replace(/^__bp(Host|Secure)-/, '__$1-')
function phoneCookie(c) {
  const [pair, ...attrs] = c.split(';')
  const keep = attrs.map((a) => a.trim()).filter((a) => a && !/^(domain|secure|partitioned)\b/i.test(a))
    .map((a) => (/^samesite\s*=\s*none$/i.test(a) ? 'SameSite=Lax' : a))
  return [toPhoneName(pair.trim()), ...keep].join('; ')
}
function parseCookieHeader(h) {
  const out = new Map()
  for (const part of (h || '').split(';')) {
    const i = part.indexOf('=')
    const name = part.slice(0, i).trim()
    if (i > 0 && name !== '__bp_auth') out.set(fromPhoneName(name), part.slice(i + 1).trim())
  }
  return out
}

const TEXT = /text\/(html|css|javascript|plain|xml)|application\/(javascript|x-javascript|json|xml|manifest\+json|ld\+json)|image\/svg/i
function decode(buf, enc) {
  enc = (enc || '').toLowerCase()
  if (!enc || enc === 'identity') return buf
  if (enc === 'gzip' || enc === 'x-gzip') return zlib.gunzipSync(buf)
  if (enc === 'br') return zlib.brotliDecompressSync(buf)
  if (enc === 'deflate') return zlib.inflateSync(buf)
  if (enc === 'zstd' && zlib.zstdDecompressSync) return zlib.zstdDecompressSync(buf)
  return null
}

function serveInternal(req, res, proxy) {
  if (req.url === '/__bp_phone/client.js') {
    const t = new URL(target)
    const cfg = { site: siteOf(t.hostname), host: t.host, proto: t.protocol }
    res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-store' })
    return res.end(`window.__bpCfg=${JSON.stringify(cfg)};\n${CLIENT}`)
  }
  if (req.url === '/__bp_phone/storage') {
    hooks.getStorage(target).then((json) => {
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      res.end(rewriter(proxy)(json || '{}'))
    }).catch(() => { res.writeHead(200); res.end('{}') })
    return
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
        if (m.channel === 'bp-nav') { const u = realUrl(m.data.path); if (!u) return; m.data = { url: u } }
        onMsg({ from: 'phone', channel: m.channel, data: m.data })
      } catch {}
    })
    return
  }
  res.writeHead(404); res.end()
}

function authorized(req, res) {
  const u = new URL(req.url, 'http://x')
  const given = u.searchParams.get('bp_token')
  if (given && token && given.length === token.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(token))) {
    u.searchParams.delete('bp_token')
    res.writeHead(302, { location: u.pathname + u.search, 'set-cookie': `__bp_auth=${token}; Path=/; HttpOnly; SameSite=Lax` })
    res.end()
    return false
  }
  const m = /(?:^|;\s*)__bp_auth=([^;]+)/.exec(req.headers.cookie || '')
  if (m && token && m[1] === token) return true
  res.writeHead(403, { 'content-type': 'text/html; charset=utf-8' })
  res.end('<meta name=viewport content="width=device-width"><p style="font:16px -apple-system,sans-serif;padding:24px">Scan the QR code in Breakpoint to open this preview.</p>')
  return false
}

async function handle(req, res) {
  const proxy = `http://${req.headers.host}`
  if (!authorized(req, res)) return
  if (req.url.startsWith('/__bp_phone/')) return serveInternal(req, res, proxy)
  if (!target) { res.writeHead(503); return res.end('Nothing to preview yet') }
  const up = upstreamFor(req.url)
  if (!up) { res.writeHead(403); return res.end('Blocked: not part of this site') }
  const u = new URL(up.path, up.origin)
  const t = new URL(target)

  // Desktop session cookies first, then any the phone has that the desktop doesn't
  const jar = new Map()
  try { for (const [k, v] of await hooks.getCookies(u.toString())) jar.set(k, v) } catch {}
  for (const [k, v] of parseCookieHeader(req.headers.cookie)) if (!jar.has(k)) jar.set(k, v)

  const headers = { ...req.headers, host: u.host, 'accept-encoding': 'gzip, deflate, br' }
  delete headers['if-none-match']; delete headers['if-modified-since']
  if (jar.size) headers.cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ')
  else delete headers.cookie
  if (headers.origin) headers.origin = t.origin
  if (headers.referer) {
    const r = realUrl(headers.referer.replace(/^https?:\/\/[^/]+/, ''))
    if (r) headers.referer = r
  }

  const upstream = (u.protocol === 'https:' ? https : http).request(
    { protocol: u.protocol, hostname: u.hostname, port: u.port, method: req.method, path: u.pathname + u.search, headers, rejectUnauthorized: false },
    (r) => {
      const h = { ...r.headers }
      for (const k of ['content-security-policy', 'content-security-policy-report-only', 'strict-transport-security', 'alt-svc', 'etag', 'last-modified']) delete h[k]
      const rw = rewriter(proxy)
      if (h.location) {
        h.location = /^\/(?!\/)/.test(h.location) ? up.prefix + h.location : rw(h.location)
      }
      if (h.link) h.link = rw([].concat(h.link).join(', '))
      if (h['access-control-allow-origin'] && h['access-control-allow-origin'] !== '*') h['access-control-allow-origin'] = proxy
      if (h['set-cookie']) {
        const list = [].concat(h['set-cookie'])
        for (const c of list) hooks.setCookie(u.toString(), c).catch(() => {})
        h['set-cookie'] = list.map(phoneCookie)
      }
      const type = h['content-type'] || ''
      if (!TEXT.test(type) || req.method === 'HEAD') { res.writeHead(r.statusCode, h); return r.pipe(res) }

      const chunks = []
      r.on('data', (c) => chunks.push(c))
      r.on('end', () => {
        const raw = Buffer.concat(chunks)
        let body
        try { body = decode(raw, h['content-encoding']) } catch { body = null }
        if (!body) { res.writeHead(r.statusCode, h); return res.end(raw) } // unknown encoding: pass through
        let text = rw(body.toString('utf8'))
        if (/html/i.test(type)) {
          text = text
            .replace(/\s(integrity|nonce)=("[^"]*"|'[^']*')/gi, '')
            .replace(/<meta[^>]+http-equiv=["']?content-security-policy["']?[^>]*>/gi, '')
          text = /<head[^>]*>/i.test(text) ? text.replace(/<head[^>]*>/i, (m) => m + TAG) : TAG + text
        }
        delete h['content-length']; delete h['transfer-encoding']; delete h['content-encoding']
        res.writeHead(r.statusCode, h)
        res.end(text)
      })
    }
  )
  upstream.on('error', (e) => {
    if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain' })
    res.end(`Breakpoint could not reach ${u.origin}\n${e.message}`)
  })
  req.pipe(upstream)
}

// Pass websockets (hot reload, live data) straight through
function upgrade(req, socket, head) {
  const m = /(?:^|;\s*)__bp_auth=([^;]+)/.exec(req.headers.cookie || '')
  if (!m || !token || m[1] !== token) return socket.destroy()
  const up = target && upstreamFor(req.url)
  if (!up) return socket.destroy()
  const u = new URL(up.path, up.origin)
  const secure = u.protocol === 'https:'
  const conn = (secure ? tls : net).connect({ host: u.hostname, port: +u.port || (secure ? 443 : 80), servername: u.hostname }, () => {
    let raw = `${req.method} ${u.pathname}${u.search} HTTP/1.1\r\n`
    for (const [k, v] of Object.entries(req.headers)) raw += `${k}: ${k === 'host' ? u.host : k === 'origin' ? new URL(target).origin : v}\r\n`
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
    server = http.createServer((req, res) => { handle(req, res).catch(() => { try { res.writeHead(500); res.end() } catch {} }) })
    server.on('upgrade', upgrade)
    await new Promise((r, j) => { server.once('error', j); server.listen(0, '0.0.0.0', r) })
    port = server.address().port
    const ping = setInterval(() => { if (!server) return clearInterval(ping); for (const c of clients) c.write(':ping\n\n') }, 20000)
  }
  setTarget(url)
  if (!token) token = crypto.randomBytes(18).toString('base64url')
  const u = new URL(url)
  u.searchParams.set('bp_token', token)
  const phoneUrl = `http://${ip}:${port}${u.pathname}${u.search}${u.hash}`
  return { url: phoneUrl, qr: await QRCode.toDataURL(phoneUrl, { margin: 1, width: 320 }) }
}

function stop() {
  for (const c of clients) c.end()
  clients.clear()
  if (server) { server.close(); server = null; port = 0 }
  target = null
  token = ''
}

function forward(msg) {
  if (!clients.size || !target) return
  let out = { channel: msg.channel, data: msg.data }
  if (msg.channel === 'bp-nav') {
    let u
    try { u = new URL(msg.data.url) } catch { return }
    if (!/^https?:$/.test(u.protocol)) return
    if (!sameSite(u.hostname)) target = u.origin
    const base = proxied(u.protocol.replace(':', ''), u.host, '')
    out = { channel: 'bp-nav', data: { path: base + u.pathname + u.search + u.hash } }
  }
  const line = `data: ${JSON.stringify(out)}\n\n`
  for (const c of clients) c.write(line)
}

module.exports = {
  start, stop, forward,
  port: () => port,
  onMessage: (fn) => { onMsg = fn },
  configure: (h) => { hooks = { ...hooks, ...h } },
}
