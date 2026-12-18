// "Log in through your browser": open the site in the user's own Chromium browser,
// then copy that one site's cookies into Breakpoint's session.
// macOS asks the user to allow access to the browser's cookie key first.
const { execFile } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')
const crypto = require('crypto')

const BASE = path.join(os.homedir(), 'Library', 'Application Support')
const BROWSERS = [
  { id: 'chrome', name: 'Chrome', app: 'Google Chrome', dir: 'Google/Chrome', service: 'Chrome Safe Storage' },
  { id: 'brave', name: 'Brave', app: 'Brave Browser', dir: 'BraveSoftware/Brave-Browser', service: 'Brave Safe Storage' },
  { id: 'arc', name: 'Arc', app: 'Arc', dir: 'Arc/User Data', service: 'Arc Safe Storage' },
  { id: 'edge', name: 'Edge', app: 'Microsoft Edge', dir: 'Microsoft Edge', service: 'Microsoft Edge Safe Storage' },
]

const run = (cmd, args) => new Promise((res, rej) =>
  execFile(cmd, args, { maxBuffer: 64 * 1024 * 1024, timeout: 120000 }, (e, out, err) => (e ? rej(new Error((err || e.message).trim())) : res(out))))

function siteOf(hostname) {
  if (/^[\d.]+$/.test(hostname) || !hostname.includes('.')) return hostname
  const p = hostname.split('.')
  const n = p.length > 2 && p[p.length - 1].length === 2 && /^(co|com|org|net|gov|edu|ac)$/.test(p[p.length - 2]) ? 3 : 2
  return p.slice(-n).join('.')
}

function cookieFiles(b) {
  const root = path.join(BASE, b.dir)
  if (!fs.existsSync(root)) return []
  return fs.readdirSync(root)
    .filter((n) => n === 'Default' || /^Profile \d+$/.test(n))
    .flatMap((p) => [path.join(root, p, 'Cookies'), path.join(root, p, 'Network', 'Cookies')])
    .filter((f) => fs.existsSync(f))
}

const listBrowsers = () => BROWSERS.filter((b) => cookieFiles(b).length).map(({ id, name }) => ({ id, name }))
const find = (id) => { const b = BROWSERS.find((x) => x.id === id); if (!b) throw new Error('Unknown browser'); return b }
const openInBrowser = (id, url) => run('open', ['-a', find(id).app, url])

async function readCookies(file, site) {
  // Copy first: the browser keeps its database locked while running
  const tmp = path.join(os.tmpdir(), `bp-cookies-${process.pid}-${Date.now()}`)
  fs.copyFileSync(file, tmp)
  for (const ext of ['-wal', '-shm']) if (fs.existsSync(file + ext)) fs.copyFileSync(file + ext, tmp + ext)
  try {
    const ver = Number((await run('sqlite3', [tmp, "SELECT value FROM meta WHERE key='version'"])).trim()) || 0
    const s = site.replace(/'/g, "''")
    const out = await run('sqlite3', ['-separator', '\t', tmp,
      `SELECT host_key, name, hex(encrypted_value), value, path, expires_utc, is_secure, is_httponly, samesite, last_access_utc FROM cookies WHERE host_key='${s}' OR host_key='.${s}' OR host_key LIKE '%.${s}'`])
    return { ver, rows: out.split('\n').filter(Boolean).map((l) => l.split('\t')) }
  } finally {
    for (const ext of ['', '-wal', '-shm']) fs.rmSync(tmp + ext, { force: true })
  }
}

function decrypt(hex, key, ver) {
  const buf = Buffer.from(hex, 'hex')
  if (buf.length < 4 || buf.subarray(0, 3).toString() !== 'v10') return null
  const d = crypto.createDecipheriv('aes-128-cbc', key, Buffer.alloc(16, ' '))
  let out = Buffer.concat([d.update(buf.subarray(3)), d.final()])
  if (ver >= 24) out = out.subarray(32) // newer browsers prefix a hash of the domain
  return out.toString('utf8')
}

const SAME_SITE = { '-1': 'unspecified', 0: 'no_restriction', 1: 'lax', 2: 'strict' }

async function importCookies(id, url, setCookie) {
  const b = find(id)
  const site = siteOf(new URL(url).hostname)
  // Pick the browser profile that used this site most recently
  let best = null
  for (const f of cookieFiles(b)) {
    const r = await readCookies(f, site)
    if (!r.rows.length) continue
    const last = Math.max(...r.rows.map((x) => Number(x[9]) || 0))
    if (!best || last > best.last) best = { ...r, last }
  }
  if (!best) return 0
  const pass = (await run('security', ['find-generic-password', '-w', '-s', b.service])).trim()
  const key = crypto.pbkdf2Sync(pass, 'saltysalt', 1003, 16, 'sha1')
  let n = 0
  for (const [host, name, hex, plain, p, exp, sec, http, ss] of best.rows) {
    let value = plain
    if (hex) { try { const v = decrypt(hex, key, best.ver); if (v !== null) value = v } catch { continue } }
    const secure = Number(sec) === 1
    const c = {
      url: `${secure ? 'https' : 'http'}://${host.replace(/^\./, '')}${p || '/'}`,
      name, value, path: p || '/', secure, httpOnly: Number(http) === 1, sameSite: SAME_SITE[ss] || 'unspecified',
    }
    if (host.startsWith('.')) c.domain = host
    const e = Number(exp)
    if (e > 0) c.expirationDate = e / 1e6 - 11644473600
    try { await setCookie(c); n++ } catch {}
  }
  return n
}

module.exports = { listBrowsers, openInBrowser, importCookies }
