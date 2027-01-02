// Every library PDF the site lists: the ones committed to this repository plus the ones kept
// outside Git ("external" files).
//
// External files: large collections (reports with reproduction code, the broker-report collection, …)
// would make the repository too big for GitHub, so their PDFs live in a Hugging Face dataset
// (repository variable HF_LIBRARY_REPO) and on the server under /files/. Git keeps only
// data/library/external.json: one entry per PDF with its repository path, size, SHA-256 and
// source. The folders in EXTERNAL_DIRS are git-ignored; a local copy of them is optional.
//
//   node scripts/site/library_index.mjs update   rebuild external.json from the local folders
//   node scripts/site/library_index.mjs check    fail when a local file differs from the list
//
// Node built-ins only: stage_files.mjs imports it in the deploy job, which installs no packages.
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

export const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '..', '..')
export const EXTERNAL_FILE = join(ROOT, 'data', 'library', 'external.json')
// Folders whose PDFs are listed in external.json instead of committed (keep in step with .gitignore).
export const EXTERNAL_DIRS = [
  ['资料/卖方金工研报/研报复现/', '研报复现'],
  ['论文/研报复现相关论文/', '研报复现'],
  ['资料/卖方金工研报/券商研报合集/', '券商研报合集'],
  ['论文/因子挖掘与AI量化论文/', '券商研报合集'],
  // The site's first reports, committed until 2027-01-02: the site shows them to signed-in readers only,
  // so they are no longer kept in the public repository.
  ['资料/卖方金工研报/华泰人工智能/', '站内整理'],
  ['资料/卖方金工研报/华泰多因子系列/', '站内整理'],
  ['资料/卖方金工研报/另类交易策略系列/', '站内整理'],
  ['资料/卖方金工研报/基金研究/', '站内整理'],
  ['资料/卖方金工研报/多因子/', '站内整理'],
  ['资料/卖方金工研报/期货量化/', '站内整理'],
  ['资料/卖方金工研报/海通报告/', '站内整理'],
  ['资料/卖方金工研报/量化前景/', '站内整理'],
  // Reproduction code and its small data files: every file, not only PDFs (CODE_ROOT in library_files.mjs).
  ['资料/研报复现代码/', '研报复现'],
]
const CODE_DIR = '资料/研报复现代码/'
// Which files of a folder are library files: PDFs, or every file (except system files) in the code folder.
const wanted = (path) => !/(^|\/)\.DS_Store$/.test(path) && (/\.pdf$/i.test(path) || path.startsWith(CODE_DIR))
export const isExternal = (path) => EXTERNAL_DIRS.some(([dir]) => String(path).startsWith(dir))

function walk(dir) {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name)
    return e.isDirectory() ? walk(p) : e.isFile() ? [p] : []
  })
}
const rel = (full, root) => relative(root, full).split(sep).join('/')

/** The external files list: [{ path, size, sha256, source }]. */
export function loadExternal(file = EXTERNAL_FILE) {
  if (!existsSync(file)) return []
  return JSON.parse(readFileSync(file, 'utf8')).files || []
}

/**
 * Repository paths of every PDF under `top` ('资料/卖方金工研报/' or '论文/'): files on disk
 * (committed, or a local copy of external ones) and external files listed but not present here.
 */
export function libraryPdfs(top, { root = ROOT, external = loadExternal(join(root, 'data', 'library', 'external.json')) } = {}) {
  return libraryFiles(top, { root, external }).filter((p) => /\.pdf$/i.test(p))
}

/** Like libraryPdfs, for every library file under `top` (the code folder holds more than PDFs). */
export function libraryFiles(top, { root = ROOT, external = loadExternal(join(root, 'data', 'library', 'external.json')) } = {}) {
  const onDisk = walk(join(root, ...top.split('/').filter(Boolean)))
    .map((f) => rel(f, root))
    .filter(wanted)
  const all = new Set(onDisk)
  for (const e of external) if (e.path.startsWith(top)) all.add(e.path)
  return [...all].sort()
}

const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')

/** external.json rebuilt from the local external folders (entries whose file is absent are kept). */
export function buildExternal(root = ROOT, previous = loadExternal(join(root, 'data', 'library', 'external.json'))) {
  const byPath = new Map(previous.map((e) => [e.path, e]))
  for (const [dir, source] of EXTERNAL_DIRS) {
    for (const full of walk(join(root, ...dir.split('/').filter(Boolean)))) {
      const path = rel(full, root)
      if (!wanted(path)) continue
      const size = statSync(full).size
      const old = byPath.get(path)
      byPath.set(path, old && old.size === size && old.sha256 ? { ...old, source } : { path, size, sha256: sha256(full), source })
    }
  }
  return [...byPath.values()].sort((a, b) => (a.path < b.path ? -1 : 1))
}

export function writeExternal(files, file = EXTERNAL_FILE) {
  const text = JSON.stringify({
    note: 'Library PDFs kept outside Git: Hugging Face dataset HF_LIBRARY_REPO and the server under /files/. See scripts/site/library_index.mjs.',
    files,
  }, null, 1)
  writeFileSync(file, `${text}\n`)
}

/** Local external files that differ from the list (size or SHA-256), or are not in it. */
export function checkExternal(root = ROOT) {
  const listed = new Map(loadExternal(join(root, 'data', 'library', 'external.json')).map((e) => [e.path, e]))
  const problems = []
  for (const [dir] of EXTERNAL_DIRS) {
    for (const full of walk(join(root, ...dir.split('/').filter(Boolean)))) {
      const path = rel(full, root)
      if (!wanted(path)) continue
      const e = listed.get(path)
      if (!e) problems.push(`not listed: ${path}`)
      else if (e.size !== statSync(full).size || e.sha256 !== sha256(full)) problems.push(`differs: ${path}`)
    }
  }
  return problems
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const cmd = process.argv[2]
  if (cmd === 'update') {
    const files = buildExternal()
    writeExternal(files)
    const mb = files.reduce((n, e) => n + e.size, 0) / 1048576
    console.log(`external: ${files.length} files, ${mb.toFixed(1)} MB -> data/library/external.json`)
  } else if (cmd === 'check') {
    const problems = checkExternal()
    for (const p of problems) console.error(p)
    if (problems.length) process.exit(1)
    console.log('external: local copies match data/library/external.json')
  } else {
    console.error('usage: node scripts/site/library_index.mjs update|check')
    process.exit(2)
  }
}
