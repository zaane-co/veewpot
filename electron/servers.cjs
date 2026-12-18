// Finds local dev servers by asking macOS which processes listen on TCP ports,
// then probing each new one once to see if it serves HTML.
const { execFile } = require('child_process')
const http = require('http')
const path = require('path')

const IGNORE = /^(ControlCe|rapportd|Spotify|Dropbox|Code|Cursor|Google|Brave|Slack|Discord|figma|Figma|zoom|Microsoft|Adobe|Creative|Raycast|OneDrive|Steam|Postgres|postgres|mysqld|redis|mongod)/i
const known = new Map() // "pid:port" -> server info | null
let cache = []

const run = (cmd, args) =>
  new Promise((r) => execFile(cmd, args, { timeout: 4000, maxBuffer: 4 * 1024 * 1024 }, (_e, out) => r(out || '')))

function probe(port) {
  return new Promise((resolve) => {
    const req = http.get({ host: 'localhost', port, path: '/', timeout: 1500, headers: { accept: 'text/html' } }, (r) => {
      const type = r.headers['content-type'] || ''
      const redirect = r.statusCode >= 300 && r.statusCode < 400
      if (!/html/i.test(type) && !redirect) { r.resume(); return resolve(null) }
      let body = ''
      r.setEncoding('utf8')
      r.on('data', (c) => { body += c; if (body.length > 65536) r.destroy() })
      const done = () => { const m = body.match(/<title[^>]*>([^<]*)<\/title>/i); resolve({ title: m ? m[1].trim() : '' }) }
      r.on('end', done)
      r.on('close', done)
    })
    req.on('timeout', () => req.destroy())
    req.on('error', () => resolve(null))
  })
}

async function listServers(selfPorts = []) {
  const out = await run('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-Fpcn'])
  const found = new Map()
  let pid = '', cmd = ''
  for (const line of out.split('\n')) {
    const t = line[0], v = line.slice(1)
    if (t === 'p') pid = v
    else if (t === 'c') cmd = v
    else if (t === 'n') {
      const m = v.match(/:(\d+)$/)
      if (!m) continue
      const port = +m[1]
      if (port < 1024 || selfPorts.includes(port) || found.has(port) || IGNORE.test(cmd)) continue
      found.set(port, { pid, cmd })
    }
  }
  await Promise.all([...found].map(async ([port, { pid, cmd }]) => {
    const key = `${pid}:${port}`
    if (known.has(key)) return
    known.set(key, null)
    const info = await probe(port)
    if (!info) return
    const cwdOut = await run('lsof', ['-a', '-p', pid, '-d', 'cwd', '-Fn'])
    const cwd = (cwdOut.split('\n').find((l) => l.startsWith('n')) || '').slice(1)
    known.set(key, {
      port, url: `http://localhost:${port}`, cwd, cmd, title: info.title,
      name: cwd && cwd !== '/' ? path.basename(cwd) : cmd,
    })
  }))
  cache = [...found].map(([port, { pid }]) => known.get(`${pid}:${port}`)).filter(Boolean).sort((a, b) => a.port - b.port)
  return cache
}

module.exports = { listServers, cachedServers: () => cache }
