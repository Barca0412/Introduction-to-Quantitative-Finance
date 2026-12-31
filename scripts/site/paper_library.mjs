// The site's own pages for the AI × finance papers that are not on the paper radar
// (/paper/<slug>/, /en/paper/<slug>/): the venue library's papers at 18 computer-science and
// finance venues, and the finance annual meetings' AI papers (AFA, EFA, CICF, CFAM, CFRC).
//
//   buildLibrary()       run by hand (and in the weekly update, before atlas_map.mjs --add):
//                        reads the research map's cache (data/atlas/.cache/, not in git) and the
//                        summaries (data/papers/notes.json) and writes data/papers/papers.json,
//                        which the site builds from. Abstracts are never written there.
//   libraryRoutes(code)  one page per paper (docs/<lang>/paper/[id]/index.paths.mjs)
//   libraryIndex()       slug -> languages with a summary (config.ts: sitemap, noindex, hreflang)
//
// Summaries: venue papers get a Chinese title, a Chinese summary and an English one-sentence
// summary written by a language model from the abstract (scripts/atlas/labels.py
// export-summaries, rules in scripts/atlas/summary_rules.md); meeting papers keep the Chinese
// title and summary of the library's conference list and get an English sentence the same way.
// A paper with no summary in a language has a page, kept out of search (noindex).
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { translate } from '../../docs/.vitepress/theme/i18n/core.mjs'
import { localizePath } from '../../docs/.vitepress/locales.mjs'
import { libraryPaperPath, paperSlug } from '../../docs/.vitepress/theme/components/radar/paperLinks.mjs'
import { authorLine } from '../../docs/.vitepress/theme/components/library/journalPaper.mjs'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
export const PAPERS_FILE = join(ROOT, 'data', 'papers', 'papers.json')
const MEETINGS_FILE = join(ROOT, 'data', 'conferences', 'site.json')
const NOTES_FILE = join(ROOT, 'data', 'papers', 'notes.json')
const CACHE = join(ROOT, 'data', 'atlas', '.cache')
const SIMILAR = 5
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'))

export const librarySitePath = libraryPaperPath
/** The slug in a library paper page path inside a language, else ''. */
export const librarySlugOfPath = (inside) => String(inside || '').match(/^\/?paper\/([^/[\]]+)\/?(?:index(?:\.md|\.html)?)?$/)?.[1] || ''

/** A readable, stable address: venue, year and the title's first words (a hash for titles without Latin words). */
// Some sources give names in capitals ("XI DONG"): write them as names ("Xi Dong").
export const personName = (name) => (/\p{Ll}/u.test(name) ? name : name.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (m, sep, c) => sep + c.toUpperCase()))

export function slugFor(row, taken) {
  const words = String(row.t || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').match(/[a-z0-9]+/g) || []
  let tail = ''
  for (const word of words) { if ((tail ? `${tail}-${word}` : word).length > 60) break; tail = tail ? `${tail}-${word}` : word }
  if (words.length < 2) tail = createHash('sha1').update(row.key).digest('hex').slice(0, 8)
  const base = `${row.venue}-${row.my || row.year}-${tail}`.replace(/-{2,}/g, '-')
  let slug = base
  for (let n = 2; taken.has(slug); n++) slug = `${base}-${n}`
  return slug
}

const sessionPath = (row) => (row.si ? `/library/session?m=${encodeURIComponent(`${row.venue}-${row.my || row.year}`)}&s=${encodeURIComponent(row.si)}` : '')

/** Builds data/papers/papers.json from the cache, keeping every slug given before. */
export async function buildLibrary() {
  const { embedder, nearest, paperText, relatedness, venueName } = await import('./atlas_map.mjs')
  const rows = readFileSync(join(CACHE, 'corpus.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line))
  const labels = readJson(join(CACHE, 'labels.json'))
  const works = readJson(join(CACHE, 'openalex.json'))
  const extra = existsSync(join(CACHE, 'extra_abs.json')) ? readJson(join(CACHE, 'extra_abs.json')) : {}
  const notes = existsSync(NOTES_FILE) ? readJson(NOTES_FILE) : {}
  const before = existsSync(PAPERS_FILE) ? readJson(PAPERS_FILE) : { papers: [] }
  const slugOf = new Map(before.papers.map((p) => [p.k, p.s]))
  const taken = new Set(slugOf.values())
  const work = (row) => (row.work ? works[`openalex:${row.work}`] : null)

  // Only AI × finance papers count: the radar's (pages of their own) and the venue and meeting
  // papers the labels judge AI × finance (fin = 1), which get a page here. The rules of the venue
  // library flag many papers that are neither, so they get no page and are not "similar".
  const { embed, save } = await embedder()
  const items = []
  for (const row of rows) {
    if (row.src !== 'radar' && labels[row.key]?.fin !== 1) continue
    const w = work(row)
    const page = row.src !== 'radar'
    let slug = ''
    if (page) {
      slug = slugOf.get(row.key) || slugFor(row, taken)
      taken.add(slug)
    }
    items.push({ row, w, slug, oa: w?.oa || null, refs: new Set(w?.refs || []), vector: null, text: paperText(row, w, extra[row.key]) })
  }
  for (const item of items) item.vector = await embed(item.text)
  save()
  const { bonus } = relatedness(items)
  const near = nearest(items.map((item) => item.vector), SIMILAR + 3, bonus)
  // Similar papers are stored by id: a page slug, or "r:" and the radar id (whose title,
  // venue and year go in `radar` once), so a title is not repeated on every page that lists it.
  const radar = {}
  const idOf = (item) => {
    if (item.row.src !== 'radar') return item.slug
    radar[item.row.radar] = [item.row.t, venueName(item.row), item.row.year]
    return `r:${item.row.radar}`
  }

  const papers = []
  for (const [i, item] of items.entries()) {
    const { row, w } = item
    if (row.src === 'radar') continue
    const note = notes[row.key] || {}
    const label = labels[row.key]
    const meeting = row.src === 'meeting'
    // A workshop paper of the computer-conference list: a page, but no place on the research map.
    const workshop = row.track === 'workshop'
    papers.push({
      k: row.key, s: item.slug, src: row.src, v: row.venue, vn: venueName(row) + (workshop ? ' Workshop' : ''), ...(workshop ? { tr: 'workshop' } : {}), y: row.year, ...(row.my && row.my !== String(row.year) ? { my: row.my } : {}),
      t: row.t, ...((meeting ? row.tz : note.tz) ? { tz: meeting ? row.tz : note.tz } : {}),
      a: (row.a || []).map(personName),
      ...(row.doi ? { doi: row.doi } : {}), ...(row.arxiv ? { ax: row.arxiv } : {}),
      ...(row.url ? { u: row.url } : {}),
      ...(meeting && row.se ? { se: row.se, sp: sessionPath(row) } : {}),
      // zh: the library's own summary for a meeting paper; else the generated one.
      ...((meeting ? row.z : note.zh) ? { zh: meeting ? row.z : note.zh } : {}),
      ...(note.en ? { en: note.en } : {}),
      ...(meeting ? {} : note.zh ? { gen: note.date } : {}),
      ...(note.en ? { gen_en: note.date } : {}),
      ...(label?.fin === 1 ? { st: label.stage, sg: label.segment, as: label.assets?.length ? label.assets : undefined } : {}),
      ...(Number.isFinite(w?.cites) ? { c: w.cites } : {}),
      // The research map has the papers from 2020 on (scripts/site/atlas_map.mjs).
      ...(row.year >= 2020 && !workshop ? { map: 1 } : {}),
      near: near[i].filter(([j]) => items[j].row.t.toLowerCase() !== row.t.toLowerCase()).slice(0, SIMILAR).map(([j]) => idOf(items[j])),
    })
  }
  papers.sort((a, b) => a.s.localeCompare(b.s))
  const out = { built: new Date().toISOString().slice(0, 10), cites_from: 'OpenAlex', papers, radar }
  mkdirSync(dirname(PAPERS_FILE), { recursive: true })
  writeFileSync(PAPERS_FILE, `${JSON.stringify(out)}\n`)
  return out
}

let library = null
function loadLibrary(file = PAPERS_FILE) {
  if (library && library.file === file) return library.data
  const data = existsSync(file) ? readJson(file) : { papers: [] }
  library = { file, data }
  return data
}

/**
 * The authors and session of the finance meetings' papers as the conference list has them today (data/conferences/site.json):
 * with the corrections made since papers.json was built, and in English for the English pages; of a Chinese
 * title and session name also the English (te, see: scripts/conferences/titles.py).
 * A talk given in two sessions of one meeting (a session and the poster session) has the name of the session it links to.
 * Returns paper -> { a, ae, te, se, see }, or null for a paper the list lacks (or without the file): then papers.json's own names show.
 */
export function meetingAuthors(items) {
  const key = (venue, year, title) => `${venue}|${year}|${String(title || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')}`
  const byPaper = new Map(items.map((it) => [key(it.s, it.y, it.t), { a: it.a, ae: it.ae, te: it.te }]))
  const sessions = new Map(items.map((it) => [`${key(it.s, it.y, it.t)}|${it.si}`, { se: it.se, see: it.see }]))
  return (paper) => {
    const id = key(paper.v, paper.my || paper.y, paper.t)
    const found = paper.src === 'meeting' && byPaper.get(id)
    return found ? { ...found, ...sessions.get(`${id}|${new URLSearchParams((paper.sp || '').split('?')[1]).get('s')}`) } : null
  }
}
let meetings = null
export const currentAuthors = () => (meetings ||= meetingAuthors(existsSync(MEETINGS_FILE) ? readJson(MEETINGS_FILE).items : []))

/** slug -> the English title of a paper whose own title is Chinese, for the English research map (atlas.data.js). */
export const englishTitles = (file = PAPERS_FILE) => new Map(loadLibrary(file).papers.map((p) => [p.s, currentAuthors()(p)?.te]).filter(([, te]) => te))

const summaryIn = (paper, code) => (code === 'zh' ? paper.zh : paper.en) || ''

/** Everything a page shows, in the page's language. Links to radar pages that this build lacks fall back to arXiv. */
export function libraryView(paper, code, radarSlugs = null, built = '', lookup = () => null, authorsNow = () => null) {
  const L = (path) => localizePath(path, code)
  const titleOf = (p) => (code === 'zh' ? '' : authorsNow(p)?.te) || p.t
  const similarOf = (id) => {
    const found = lookup(id)
    if (!found) return null
    if (!id.startsWith('r:')) return { title: titleOf(found), href: L(`/paper/${id}/`), venue: found.vn, year: found.my || found.y }
    const slug = paperSlug(id.slice(2))
    const href = !radarSlugs || radarSlugs.has(slug) ? L(`/arxiv/paper/${slug}/`) : /^\d{4}\.\d{4,5}$/.test(slug) ? `https://arxiv.org/abs/${slug}` : ''
    return { title: found[0], href, venue: found[1], year: found[2] }
  }
  const now = authorsNow(paper)
  const line = authorLine(now || { a: (paper.a || []).join(', ') }, code)
  const doi = paper.doi ? `https://doi.org/${paper.doi}` : ''
  return {
    slug: paper.s, key: paper.k, onMap: paper.map === 1, kind: paper.src, workshop: paper.tr === 'workshop', title: titleOf(paper), titleZh: paper.tz || '', titleOriginal: titleOf(paper) === paper.t ? '' : paper.t, authors: line.names.map(personName), moreAuthors: line.more,
    venue: paper.vn, venueId: paper.v, year: paper.y, meetingYear: paper.my || '',
    session: (code === 'zh' ? '' : now?.see) || now?.se || paper.se || '', sessionHref: paper.sp ? L(paper.sp) : '',
    summary: summaryIn(paper, code), generated: code === 'zh' ? Boolean(paper.gen) : Boolean(paper.gen_en),
    stage: paper.st || '', segment: paper.sg || '', assets: paper.as || [],
    cites: paper.c ?? null, citesDate: built,
    doi: paper.doi || '', doiHref: doi, arxiv: paper.ax || '', arxivHref: paper.ax ? `https://arxiv.org/abs/${paper.ax}` : '',
    original: paper.u || doi || (paper.ax ? `https://arxiv.org/abs/${paper.ax}` : ''),
    similar: (paper.near || []).map(similarOf).filter(Boolean),
  }
}

const clip = (text, max) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text)

export function libraryDescription(view, code) {
  if (view.summary) return clip(view.summary, code === 'zh' ? 110 : 155)
  return clip(translate(code, 'libPaper.fallbackDescription', { venue: view.venue, year: view.meetingYear || view.year, title: view.title }), code === 'zh' ? 110 : 155)
}

/** The radar's paper slugs in this build (its pages exist), or null without radar data. */
function radarSlugs() {
  const base = join(ROOT, 'docs', 'public', 'arxiv-data')
  if (!existsSync(join(base, 'manifest.json'))) return null
  const manifest = readJson(join(base, 'manifest.json'))
  const slugs = new Set()
  for (const group of [manifest.recent, ...(manifest.archive || [])]) {
    for (const part of group?.papers || []) if (existsSync(join(base, part.file))) for (const p of readJson(join(base, part.file)).papers) slugs.add(paperSlug(p.id))
  }
  return slugs
}

/** Routes for docs/<lang>/paper/[id]/index.md. */
export function libraryRoutes(code, file = PAPERS_FILE) {
  const data = loadLibrary(file)
  const slugs = radarSlugs()
  const bySlug = new Map(data.papers.map((p) => [p.s, p]))
  const lookup = (id) => (id.startsWith('r:') ? data.radar?.[id.slice(2)] || null : bySlug.get(id) || null)
  return data.papers.map((paper) => {
    const view = libraryView(paper, code, slugs, data.built, lookup, currentAuthors())
    return { params: { id: paper.s, libraryPaper: view, description: libraryDescription(view, code) } }
  })
}

/** slug -> { languages } for config.ts: a language is listed when the page has a summary in it. */
/**
 * For a list of conference papers kept elsewhere (会议论文 → 计算机会议, gen_library.mjs): which
 * of its rows have a page here. Returns row -> slug, '' without a page. A row ({ id, u, venue, t })
 * is the paper of a page when they share a DOI, or the same title at the same venue.
 */
export function libraryPageFinder(papers) {
  const doiOf = (text) => String(text || '').toLowerCase().match(/(?:^doi:|doi\.org\/)(10\.\S+)$/)?.[1] || ''
  const titleOf = (venue, title) => `${venue}|${String(title || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')}`
  const byDoi = new Map(), byTitle = new Map()
  for (const p of papers) {
    if (p.doi) byDoi.set(String(p.doi).toLowerCase(), p.s)
    if (p.v && p.t) byTitle.set(titleOf(p.v, p.t), p.s)
  }
  return (row) => byDoi.get(doiOf(row.id)) || byDoi.get(doiOf(row.u)) || byTitle.get(titleOf(row.venue, row.t)) || ''
}

export function libraryIndex(file = PAPERS_FILE) {
  return new Map(loadLibrary(file).papers.map((p) => [p.s, { languages: ['zh', 'en'].filter((code) => summaryIn(p, code)) }]))
}

/** key -> slug, for the research map's links. */
export function librarySlugs(file = PAPERS_FILE) {
  return new Map(loadLibrary(file).papers.map((p) => [p.k, p.s]))
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const out = await buildLibrary()
  const by = (f) => out.papers.filter(f).length
  console.log(`Paper pages: ${out.papers.length} (venue ${by((p) => p.src === 'venue')}, meeting ${by((p) => p.src === 'meeting')}); Chinese summary ${by((p) => p.zh)}, English ${by((p) => p.en)}.`)
}
