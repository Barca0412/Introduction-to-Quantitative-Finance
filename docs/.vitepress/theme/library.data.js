// Build-time counts and file indexes. Never copies the design preview's snapshots.
//   catalog, paperCatalog, overseas, opensource: parts of the library page (资料库, ReportCatalog):
//   sell-side reports (/library/), academic papers (/library/papers), overseas sources
//   (/library/overseas), open-source projects (/library/opensource)
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, basename, extname } from 'node:path'
import { ROOT, walk, repoPath, githubUrl, collator, anchor } from '../../../scripts/site/lib.mjs'
import { cleanFileTitle } from './libraryNames.mjs'
import { parseReport } from './reportMeta.mjs'
import { reproByReport, reproList } from '../../../scripts/site/library_repro.mjs'
import { parse } from 'yaml'
import { hostingFiles, isHosted, readerQuery } from '../../../scripts/site/library_files.mjs'
import { isExternal, libraryFiles, libraryPdfs, loadExternal } from '../../../scripts/site/library_index.mjs'
import { CODE_ROOT } from '../../../scripts/site/library_files.mjs'
import { attachAuthorPages } from './components/library/journalAuthor.mjs'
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

/**
 * One catalog: every PDF under a library folder with what its file name says:
 * { groups: [{ name, id, url, count }], items: [{ t, d, b, g, s, u, p, h, c }] } where t is the clean
 * title, d the date ('' if none), b the broker ('' if none), g the group's index, s the issue
 * number in its series (0 if none), u its GitHub page (or the main site's reader), p its
 * repository path, h whether this build serves it (open it in the reader page) and c the
 * reproduction code folders. parse(title, folder) -> { title, date, broker, seq }.
 */
function catalogOf(root, depth, codeOf, parse) {
 const files = pdfFiles(root)
 const groupNames = [...new Set(files.map(f => groupOf(repoPath(f), depth)))].sort((a, b) => collator.compare(a, b))
 const groups = groupNames.map(name => ({ name, id: anchor(name), url: '', count: 0 }))
 const items = files.map(f => {
  const parts = repoPath(f)
  const name = groupOf(parts, depth)
  const g = groupNames.indexOf(name)
  if (!groups[g].url) groups[g].url = treeUrl(groupDir(parts, depth))
  groups[g].count++
  const meta = parse(cleanFileTitle(basename(f, extname(f))), parts.at(-2))
  return { t: meta.title, d: meta.date, b: meta.broker, g, s: meta.seq, u: fileUrl(parts), p: parts.join('/'), h: hosted(parts), c: codeOf(parts.join('/')) }
 })
 // Series order: issue number, then date, then title. The page re-sorts for its time view.
 items.sort((a, b) => a.g - b.g || (a.s && b.s ? a.s - b.s : 0) || (a.d && b.d ? a.d.localeCompare(b.d) : 0) || collator.compare(a.t, b.t))
 return { groups, items }
}

/**
 * Sell-side reports (资料/卖方金工研报), with date, broker and series from the file names. For the
 * broker collection, data/library/report_series.json (scripts/site/report_series.py, read from each
 * PDF's first pages) adds the report's own series (sr) and a date when the file name has none.
 */
export function reportCatalog(repro = reproByReport(), seriesFile = join(ROOT, 'data', 'library', 'report_series.json')) {
 const known = existsSync(seriesFile) ? JSON.parse(readFileSync(seriesFile, 'utf8')) : {}
 const out = catalogOf(['资料', '卖方金工研报'], 2, (p) => (repro.get(p) || []).map(r => r.code), (title, folder) => parseReport(title, folder))
 for (const it of out.items) {
  const k = known[it.p]
  if (!k) continue
  if (k.series) it.sr = k.series
  if (!it.d && k.date) it.d = k.date
 }
 return out
}

/** Academic papers (论文/<topic>/…): file names carry no date or broker; underscores read as spaces. */
export function paperCatalog(list = reproList()) {
 const codes = new Map()
 for (const it of list) for (const p of it.papers) if (it.code) codes.set(p, [...(codes.get(p) || []), it.code])
 return catalogOf(['论文'], 1, (p) => codes.get(p) || [], (title) => ({ title: title.replace(/_+/g, ' ').trim(), date: '', broker: '', seq: 0 }))
}

/**
 * Overseas research: the institution links (data/library/overseas.yaml) and, when the weekly
 * collection has run, the latest articles (data/overseas/site.json from the overseas-data release,
 * scripts/overseas/): research = { sources: [{ id, name, name_en, home, count }], items: [{ d, s, t,
 * tz, u, k, z, e }] } with d the date, s the institution, t the title and tz its Chinese translation,
 * u the link, k the type, z the description in Chinese and e one line in English.
 */
/**
 * 顶刊新论文 (scripts/journals/, data/journals/site.json): same shape, sources carry their group.
 * Papers tagged by scripts/journals/tag.py also carry f / m / dt / r (ids of field, method, data,
 * region), th / the (theory in Chinese / English), ds (named datasets), nd (new data) and dz / de (which
 * sample, period and source, in Chinese / English); `tags`
 * lists the names and counts of the ids in use, or is null while no paper is tagged.
 * Every paper has p, the slug of its own page (/library/paper/<p>/, scripts/site/journal_pages.mjs),
 * and al, all its authors, when `a` shows only the first four; ae has them in English when the paper's
 * names are Chinese, and `orgs` the English of the Chinese institution lines (names_en.py). A paper whose data was read from
 * its full text (scripts/journals/fulltext.py) carries df: the sample, the period, the sources'
 * names and how many variables and controls its page lists.
 */
export function journalPapers(file = join(ROOT, 'data', 'journals', 'site.json')) {
 const out = overseasResearch(file)
 const site = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}
 const tags = site.tags || null
 // Authors with a page of their own (data/journals/authors.json, beside site.json): their papers carry
 // ap, the ids of the authors' pages in the authors' order. Without the file names stay plain text.
 const authorsFile = join(file, '..', 'authors.json')
 const people = existsSync(authorsFile) ? JSON.parse(readFileSync(authorsFile, 'utf8')).people || [] : []
 // Grants and conferences read from what the papers print (scripts/journals/recognition.py): the filter's options; each paper's rk.
 return { ...out, items: attachAuthorPages(out.items, people), tags: tags && tags.tagged ? tags : null, recognition: site.recognition || [], orgs: site.orgs || {} }
}

/**
 * 金融学会议 (scripts/conferences/): only the numbers here. The paper list (thousands of papers) is
 * served as a file of its own (gen_library.mjs copies it to /library-data/conferences.json) and the
 * dashboards come from conferences.data.js, so other library pages do not carry them.
 */
export function conferenceSummary(file = join(ROOT, 'data', 'conferences', 'site.json'), boardFile = join(ROOT, 'data', 'conferences', 'dashboard.json')) {
 const list = overseasResearch(file)
 const boards = existsSync(boardFile) ? (JSON.parse(readFileSync(boardFile, 'utf8')).confs || []) : []
 return {
  count: list.items.length,
  sources: list.sources,
  boards: boards.map(b => ({ id: b.conf, name: b.name, name_en: b.name_en, from: b.years[0], to: b.years.at(-1),
   papers: Object.values(b.byYear).reduce((n, y) => n + y.papers, 0) })),
 }
}

/**
 * 学者名录 and 会议论文 → 计算机会议 (scripts/research/release.py): only the numbers here. The lists
 * are served as files of their own (gen_library.mjs copies them to /library-data/), so the other
 * library pages do not carry them. Both are null when the data was not restored.
 */
export function researchSummary(dir = join(ROOT, 'data', 'research')) {
 const read = (name) => (existsSync(join(dir, name)) ? JSON.parse(readFileSync(join(dir, name), 'utf8')) : null)
 const scholars = read('scholars.json'), cs = read('cs-conferences.json'), works = read('scholar-works.json')
 const years = cs ? cs.rows.map(r => r.year) : []
 // Per half (finance scholars, AI x finance scholars): scholars, institutions, and their finance
 // or AI x finance papers, each paper counted once however many of the half wrote it.
 const group = (pick) => {
  const people = scholars.people.filter(pick)
  const ids = new Set(people.map(p => p.id))
  const mine = (works?.works || []).filter(w => w.p.some(id => ids.has(id)))
  return { count: people.length, orgs: new Set(people.map(p => p.org).filter(Boolean)).size,
   finance: mine.filter(w => w.f).length, cross: mine.filter(w => w.x).length }
 }
 return {
  scholars: scholars && {
   date: scholars.date,
   count: scholars.people.length,
   finance: group(p => p.fin),
   ai: group(p => p.ai),
   // What the directory covers of NBER (the finance half's rings) and the topics of AI x finance
   // papers by number of scholars (the other half's bars).
   scope: { programmes: scholars.programmes || [], groups: scholars.groups || [], roster: scholars.roster || 0, sources: scholars.sources || {} },
   topics: (scholars.topics || []).slice(0, 8),
  },
  cs: cs && {
   date: cs.date,
   count: cs.rows.length,
   venues: new Set(cs.rows.map(r => r.venue)).size,
   from: Math.min(...years), to: Math.max(...years),
   ai: Object.fromEntries(['yes', 'no', 'pending'].map(k => [k, cs.rows.filter(r => r.ai === k).length])),
  },
 }
}

export function overseasResearch(file = join(ROOT, 'data', 'overseas', 'site.json')) {
 if (!existsSync(file)) return { sources: [], items: [] }
 const data = JSON.parse(readFileSync(file, 'utf8'))
 return { sources: (data.sources || []).filter(s => s.count), items: data.items || [] }
}

/** Overseas research sources (data/library/overseas.yaml): links only, no files. */
export function overseasCatalog(file = join(ROOT, 'data', 'library', 'overseas.yaml')) {
 const data = parse(readFileSync(file, 'utf8')) || {}
 const categories = (data.categories || []).map(c => ({ id: String(c.id), zh: String(c.zh), en: String(c.en || c.zh) }))
 const items = (data.items || []).map(it => ({ n: String(it.name), ne: String(it.name_en || it.name), u: String(it.url), k: String(it.category), x: String(it.note || ''), xe: String(it.note_en || it.note || '') }))
 return { categories, items, research: overseasResearch() }
}

/**
 * Open-source projects (data/library/opensource.yaml; until 2026-12-18 the /resources/ page): links
 * like the overseas sources, plus the two guides shown under the list and the line on when the list
 * was put together. Categories carry `a`, the old page's heading anchor (/resources/#回测框架与系统),
 * so links to the old page land on the same category.
 */
export function opensourceCatalog(file = join(ROOT, 'data', 'library', 'opensource.yaml')) {
 const data = parse(readFileSync(file, 'utf8')) || {}
 const categories = (data.categories || []).map(c => ({ id: String(c.id), zh: String(c.zh), en: String(c.en || c.zh), a: anchor(String(c.zh)) }))
 const items = (data.items || []).map(it => ({ n: String(it.name), ne: String(it.name_en || it.name), u: String(it.url), k: String(it.category), x: String(it.note || ''), xe: String(it.note_en || it.note || '') }))
 const both = (x) => ({ zh: String(x?.zh || ''), en: String(x?.en || x?.zh || '') })
 const guides = (data.guides || []).map(g => ({ ...both(g), parts: (g.parts || []).map(p => ({ ...both(p), items: (p.items || []).map(both) })) }))
 return { categories, items, guides, updated: both(data.updated) }
}

/**
 * The reproduction code, one entry per strategy folder, for the code page (CodeViewer):
 * { dir, strategy, section, source, reports, papers, files: [{ p, s }], reportTitles } with p the path inside
 * the folder and s the size in bytes. reportTitles: { 报告路径: 标题 }，代码页不用再下整份研报目录（12-28 提速）。
 */
export function codeIndex() {
 const sizes = new Map(loadExternal().map(e => [e.path, e.size]))
 const titles = new Map(reportCatalog().items.map(it => [it.p, it.t]))
 const files = libraryFiles(CODE_ROOT)
 const size = (p) => sizes.get(p) ?? (() => { try { return statSync(join(ROOT, ...p.split('/'))).size } catch { return 0 } })()
 return reproList().filter(it => it.code).map(it => {
  const dir = it.code.replace(/\/$/, '') + '/'
  return { dir: it.code.replace(/\/$/, ''), strategy: it.strategy, section: it.section, source: it.sourceUrl, reports: it.reports, papers: it.papers,
   reportTitles: Object.fromEntries((it.reports || []).filter(p => titles.has(p)).map(p => [p, titles.get(p)])),
   files: files.filter(p => p.startsWith(dir)).map(p => ({ p: p.slice(dir.length), s: size(p) })) }
 })
}

// Only tab counts and shared settings belong in every library view. Keep URLs
// for unhosted files only: the reader link for a hosted PDF is derived from p.
export function browserCatalog(catalog) {
 return { ...catalog, items: catalog.items.map(it => it.h ? { ...it, u: undefined } : it) }
}

export default {
 watch: ['../../../data/library/*.json', '../../../data/library/*.yaml', '../../../资料/卖方金工研报/**/*.pdf', '../../../论文/**/*.pdf', '../../../data/overseas/site.json', '../../../data/journals/site.json', '../../../data/conferences/site.json', '../../../data/conferences/dashboard.json', '../../../data/research/*.json'],
 load() {
  const overseas = overseasCatalog()
  return {
   counts: {
    reports: libraryPdfs('资料/卖方金工研报/').length,
    papers: journalPapers().items.length || libraryPdfs('论文/').length,
    overseas: overseas.research.items.length || overseas.items.length,
    opensource: opensourceCatalog().items.length,
   },
   conferences: conferenceSummary(),
   research: researchSummary(),
   hosting: hostingFiles(),
   siteOrigin: SITE_ORIGIN,
  }
 }
}
