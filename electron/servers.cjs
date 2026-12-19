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

const WIN = process.platform === 'win32'
const WIN_IGNORE = /^(System|svchost|lsass|wininit|services|spoolsv|Idle|Code|Cursor|Spotify|Dropbox|OneDrive|Discord|Slack|Teams|ms-teams|Zoom|steam)$/i

// port -> { pid, cmd }
async function listening(selfPorts) {
  const found = new Map()
  if (WIN) {
    const out = await run('netstat', ['-ano'])
    for (const line of out.split(/\r?\n/)) {
      const c = line.trim().split(/\s+/)
      if (c[0] !== 'TCP' || c[3] !== 'LISTENING') continue
      const port = +c[1].split(':').pop()
      if (port < 1024 || port >= 49152 || selfPorts.includes(port) || found.has(port)) continue
      found.set(port, { pid: c[4], cmd: '' })
    }
    return found
  }
  const out = await run('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-Fpcn'])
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
  return found
}

// The project folder a server was started from
async function processInfo(pid, cmd) {
  if (WIN) {
    const ps = `$p = Get-CimInstance Win32_Process -Filter "ProcessId=${Number(pid)}"; if ($p) { $p.Name; $p.CommandLine }`
    const out = await run('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps])
    const [name = '', line = ''] = out.split(/\r?\n/)
    const m = line.match(/([A-Za-z]:\\[^"]*?)\\node_modules\\/i) || line.match(/--cwd[= ]"?([A-Za-z]:\\[^"]+)/i)
    return { cmd: name.replace(/\.exe$/i, ''), cwd: m ? m[1] : '' }
  }
  const cwdOut = await run('lsof', ['-a', '-p', pid, '-d', 'cwd', '-Fn'])
  return { cmd, cwd: (cwdOut.split('\n').find((l) => l.startsWith('n')) || '').slice(1) }
}

async function listServers(selfPorts = []) {
  const found = await listening(selfPorts)
  await Promise.all([...found].map(async ([port, { pid, cmd }]) => {
    const key = `${pid}:${port}`
    if (known.has(key)) return
    known.set(key, null)
    const info = await probe(port)
    if (!info) return
    const proc = await processInfo(pid, cmd)
    if (WIN && WIN_IGNORE.test(proc.cmd)) return
    known.set(key, {
      port, url: `http://localhost:${port}`, cwd: proc.cwd, cmd: proc.cmd, title: info.title,
      name: proc.cwd && proc.cwd !== '/' ? path.basename(proc.cwd) : (info.title || proc.cmd || `Port ${port}`),
    })
  }))
  cache = [...found].map(([port, { pid }]) => known.get(`${pid}:${port}`)).filter(Boolean).sort((a, b) => a.port - b.port)
  return cache
}

module.exports = { listServers, cachedServers: () => cache }
