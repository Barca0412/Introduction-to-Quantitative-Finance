// Gathers the library PDFs the site serves (library_files.mjs) into one folder, keeping their
// repository paths, for deploy_server.sh to sync to <webroot>/files/.
//   node scripts/site/stage_files.mjs <outDir> [--external <dir>]
// Committed PDFs come from this checkout. PDFs kept outside Git (library_index.mjs) come from this
// checkout when a local copy is there, else from --external (the Hugging Face download, see
// fetch_library.py); each is checked against its SHA-256 in data/library/external.json.
// Files are hard-linked when possible (no extra disk space), copied otherwise.
// Node built-ins only: runs in the deploy job, which installs no packages.
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, linkSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CODE_ROOT, HOSTED_ROOTS, isHosted } from './library_files.mjs'
import { ROOT, libraryFiles, libraryPdfs, loadExternal } from './library_index.mjs'

/** Repository paths ('资料/卖方金工研报/…/x.pdf') of every file the site serves. */
export function hostedFiles(root = ROOT) {
  const external = loadExternal(join(root, 'data', 'library', 'external.json'))
  return [...HOSTED_ROOTS.flatMap((top) => libraryPdfs(top, { root, external })), ...libraryFiles(CODE_ROOT, { root, external })]
    .filter(isHosted)
    .sort()
}

const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')

export function stage(outDir, { root = ROOT, externalDir = '' } = {}) {
  const external = new Map(loadExternal(join(root, 'data', 'library', 'external.json')).map((e) => [e.path, e]))
  rmSync(outDir, { recursive: true, force: true })
  let bytes = 0
  const missing = []
  const files = hostedFiles(root)
  for (const rel of files) {
    const parts = rel.split('/')
    const entry = external.get(rel)
    const candidates = [join(root, ...parts), ...(externalDir ? [join(externalDir, ...parts)] : [])]
    const from = candidates.find((f) => existsSync(f) && (!entry || (statSync(f).size === entry.size && sha256(f) === entry.sha256)))
    if (!from) { missing.push(rel); continue }
    const to = join(outDir, ...parts)
    mkdirSync(dirname(to), { recursive: true })
    try { linkSync(from, to) } catch { copyFileSync(from, to) }
    bytes += statSync(from).size
  }
  return { count: files.length - missing.length, bytes, missing }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const out = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--external')
  const ext = args.includes('--external') ? args[args.indexOf('--external') + 1] : ''
  if (!out) { console.error('usage: node scripts/site/stage_files.mjs <outDir> [--external <dir>]'); process.exit(2) }
  const { count, bytes, missing } = stage(resolve(out), { externalDir: ext ? resolve(ext) : '' })
  for (const m of missing.slice(0, 20)) console.error(`missing or changed: ${m}`)
  if (missing.length) { console.error(`${missing.length} library files missing; nothing is published until all are present`); process.exit(1) }
  if (!count) { console.error('No library PDFs found; is this a full checkout?'); process.exit(1) }
  console.log(`files: ${count} library files, ${(bytes / 1048576).toFixed(1)} MB -> ${out}`)
}
