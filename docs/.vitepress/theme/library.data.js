// Build-time counts and file indexes. Never copies the design preview's snapshots.
//   reports, papers: folder groups for the /library/ hub (LibraryIndex)
//   catalog: every sell-side report with date, broker and series, for /library/reports (ReportCatalog)
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, basename, extname } from 'node:path'
import { ROOT, walk, repoPath, githubUrl, collator, anchor } from '../../../scripts/site/lib.mjs'
import { cleanFileTitle } from './libraryNames.mjs'
import { parseReport } from './reportMeta.mjs'
import { reproByReport, reproList } from '../../../scripts/site/library_repro.mjs'
import { hostingFiles, isHosted, readerQuery } from '../../../scripts/site/library_files.mjs'
import { isExternal, libraryFiles, libraryPdfs, loadExternal } from '../../../scripts/site/library_index.mjs'
import { CODE_ROOT } from '../../../scripts/site/library_files.mjs'
// Every PDF under a library folder: committed ones and the external ones (library_index.mjs).
const pdfFiles = (root) => libraryPdfs(root.join('/') + '/').map((p) => join(ROOT, ...p.split('/')))
// A file's link when this build does not serve it: its GitHub page, or for files kept outside
// Git, the main site's reader (the GitHub Pages build links there).
const SITE_ORIGIN = (process.env.SITE_URL || 'https://quant.hfthnu.com').replace(/\/$/, '')
const fileUrl = (parts) => (isExternal(parts.join('/')) ? `${SITE_ORIGIN}/library/read${readerQuery(parts)}` : githubUrl('blob', parts))
// Folders grouped as one, however many subfolders they have (the broker collection: the page
// filters by broker instead).
const ONE_GROUP = new Set(['券商研报合集'])
const groupOf = (parts, depth) => { const i = parts.findIndex((x, k) => k >= depth && ONE_GROUP.has(x)); return (i >= 0 ? parts.slice(depth, i + 1) : parts.slice(depth, -1)).join(' / ') || '其他' }
const groupDir = (parts, depth) => { const i = parts.findIndex((x, k) => k >= depth && ONE_GROUP.has(x)); return i >= 0 ? parts.slice(0, i + 1) : parts.slice(0, -1) }
// GitHub folder link, except for folders kept outside Git.
const treeUrl = (parts) => (isExternal(parts.join('/') + '/') ? '' : githubUrl('tree', parts))
// Whether this build serves the PDF itself (server build; library_files.mjs). Pages then open it
// in the reader page (/library/read?f=…), else its GitHub page (u).
const hosted = (parts) => hostingFiles() && isHosted(parts)
const resourceFile = join(ROOT, 'docs/resources/index.md')
function library(root, depth, repro = new Map()) {
 const files = pdfFiles(root)
 const groups = new Map()
 for (const f of files) { const parts = repoPath(f); const name = groupOf(parts, depth); if (!groups.has(name)) groups.set(name, {name, url: treeUrl(groupDir(parts, depth)), items:[]}); groups.get(name).items.push({title:cleanFileTitle(basename(f,extname(f))),url:fileUrl(parts),p:parts.join('/'),h:hosted(parts),repro:(repro.get(parts.join('/'))||[]).map(r=>r.code)}) }
 return {count: files.length, groups:[...groups.values()].sort((a,b)=>collator.compare(a.name,b.name)).map(g=>({...g,items:g.items.sort((a,b)=>collator.compare(a.title,b.title))}))}
}

/**
 * Every report under 资料/卖方金工研报 with what its file name says:
 * { groups: [{ name, id, url, count }], items: [{ t, d, b, g, s, u, c }] } where t is the clean
 * title, d the date ('' if none), b the broker ('' if none), g the group's index, s the issue
 * number in its series (0 if none), u its GitHub page, p its repository path, h whether
 * this build serves it (open it in the reader page) and c the reproduction code links.
 */
export function reportCatalog(repro = reproByReport()) {
 const files = pdfFiles(['资料', '卖方金工研报'])
 const groupNames = [...new Set(files.map(f => groupOf(repoPath(f), 2)))].sort((a, b) => collator.compare(a, b))
 const groups = groupNames.map(name => ({ name, id: anchor(name), url: '', count: 0 }))
 const items = files.map(f => {
  const parts = repoPath(f)
  const name = groupOf(parts, 2)
  const g = groupNames.indexOf(name)
  if (!groups[g].url) groups[g].url = treeUrl(groupDir(parts, 2))
  groups[g].count++
  const meta = parseReport(cleanFileTitle(basename(f, extname(f))), parts.at(-2))
  const c = (repro.get(parts.join('/')) || []).map(r => r.code)
  return { t: meta.title, d: meta.date, b: meta.broker, g, s: meta.seq, u: fileUrl(parts), p: parts.join('/'), h: hosted(parts), c }
 })
 // Series order: issue number, then date, then title. The page re-sorts for its time view.
 items.sort((a, b) => a.g - b.g || (a.s && b.s ? a.s - b.s : 0) || (a.d && b.d ? a.d.localeCompare(b.d) : 0) || collator.compare(a.t, b.t))
 return { groups, items }
}

/**
 * The reproduction code, one entry per strategy folder, for the code page (CodeViewer):
 * { dir, strategy, section, source, reports, papers, files: [{ p, s }] } with p the path inside
 * the folder and s the size in bytes.
 */
export function codeIndex() {
 const sizes = new Map(loadExternal().map(e => [e.path, e.size]))
 const files = libraryFiles(CODE_ROOT)
 const size = (p) => sizes.get(p) ?? (() => { try { return statSync(join(ROOT, ...p.split('/'))).size } catch { return 0 } })()
 return reproList().filter(it => it.code).map(it => {
  const dir = it.code.replace(/\/$/, '') + '/'
  return { dir: it.code.replace(/\/$/, ''), strategy: it.strategy, section: it.section, source: it.sourceUrl, reports: it.reports, papers: it.papers,
   files: files.filter(p => p.startsWith(dir)).map(p => ({ p: p.slice(dir.length), s: size(p) })) }
 })
}

export default {
 watch: ['../../../资料/卖方金工研报/**/*.pdf', '../../../论文/**/*.pdf', '../../../data/library/repro.yaml', '../../../data/library/external.json'],
 load() {
  const repro = reproByReport()
  const items = reproList()
  return {
   reports: library(['资料','卖方金工研报'],2,repro), papers: library(['论文'],1), reproCount: items.length,
   catalog: reportCatalog(repro),
   hosting: hostingFiles(),
   ghBlob: githubUrl('blob', ['']),
   siteOrigin: SITE_ORIGIN,
   code: codeIndex(),
  }
 }
}
