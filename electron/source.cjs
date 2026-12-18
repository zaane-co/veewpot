// Alt+click in a preview: find the element's source file and open it in VS Code.
const { app, dialog, shell } = require('electron')
const { execFile } = require('child_process')
const path = require('path')
const fs = require('fs')

const EXT = ['tsx', 'jsx', 'ts', 'js', 'mjs', 'vue', 'svelte', 'astro', 'html', 'mdx', 'php', 'erb', 'hbs', 'njk', 'liquid']
const SKIP = ['node_modules', '.next', 'dist', 'build', 'out', '.git', '.turbo', '.vercel', 'coverage', '.svelte-kit', '.nuxt', '.output', '.cache', 'public']
const rootsFile = () => path.join(app.getPath('userData'), 'project-roots.json')
const readRoots = () => { try { return JSON.parse(fs.readFileSync(rootsFile(), 'utf8')) } catch { return {} } }

function grep(root, needle) {
  return new Promise((res) => {
    const args = ['-rnIF', '-m', '1', ...EXT.map((e) => `--include=*.${e}`), ...SKIP.map((d) => `--exclude-dir=${d}`), '-e', needle, root]
    execFile('grep', args, { timeout: 8000, maxBuffer: 8 * 1024 * 1024 }, (_e, out) => {
      const lines = (out || '').split('\n').filter(Boolean).sort((a, b) => /\.min\.|\.html:/.test(a) - /\.min\.|\.html:/.test(b))
      const m = lines[0] && lines[0].match(/^(.*?):(\d+):/)
      res(m ? { file: m[1], line: +m[2], count: lines.length } : null)
    })
  })
}

async function resolveRoot({ pageUrl, staticRoot, staticPort, servers, win }) {
  let u
  try { u = new URL(pageUrl) } catch { return null }
  const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname)
  const port = +u.port || (u.protocol === 'https:' ? 443 : 80)
  if (local && staticRoot && port === staticPort) return staticRoot
  const s = local && servers.find((x) => x.port === port)
  if (s && s.cwd && s.cwd !== '/') return s.cwd
  const roots = readRoots()
  if (roots[u.origin] && fs.existsSync(roots[u.origin])) return roots[u.origin]
  const r = await dialog.showOpenDialog(win, {
    title: `Choose the project folder for ${u.host}`, buttonLabel: 'Use this folder', properties: ['openDirectory'],
  })
  if (r.canceled) return null
  roots[u.origin] = r.filePaths[0]
  fs.writeFileSync(rootsFile(), JSON.stringify(roots, null, 2))
  return r.filePaths[0]
}

function open(root, file, line) {
  shell.openExternal(`vscode://file${encodeURI(file)}:${line}`)
  return { ok: true, rel: path.relative(root, file), line }
}

async function openSource(opts) {
  const root = await resolveRoot(opts)
  if (!root) return { ok: false, reason: 'No project folder chosen' }
  // Inspector plugins (code-inspector, react-dev-inspector) give an exact location
  for (const h of opts.hints) {
    const m = h.insp && h.insp.match(/^(.*?):(\d+)(?::\d+)?$/)
    if (m) {
      const file = path.isAbsolute(m[1]) ? m[1] : path.join(root, m[1])
      if (fs.existsSync(file)) return open(root, file, +m[2])
    }
  }
  let fallback = null
  for (const h of opts.hints) {
    for (const needle of [h.id && `id="${h.id}"`, h.text, h.cls].filter((n) => n && n.length >= 3)) {
      const hit = await grep(root, needle)
      if (!hit) continue
      if (hit.count <= 2) return open(root, hit.file, hit.line)
      if (!fallback || hit.count < fallback.count) fallback = hit
    }
  }
  if (fallback) return open(root, fallback.file, fallback.line)
  return { ok: false, reason: `Couldn't find that element in ${path.basename(root)}` }
}

module.exports = { openSource }
