// Build-time data for the static FinPaperRadar pages, read from the site data that
// scripts/arxiv_radar/build_site_data.py writes to docs/public/arxiv-data/:
//
//   paperRoutes(code)   one page per shown paper
//   paperPaths(code)    the same, study equations packed, as docs/<lang>/arxiv/paper/[id]/index.paths.mjs takes them
//   paperIndex()        slug, id and date of every paper (config.ts: sitemap, hreflang)
//   archiveRoutes(code) one page per month with all its papers (docs/<lang>/arxiv/archive/[month]/)
//   radarSnapshot()     counts, dates and the newest papers, written into the HTML of the
//                       home page and the radar pages (theme/radarSnapshot.data.js)
//
// Text comes from what the site data already publishes: metadata and our own Chinese and
// English summaries. One exception, decided by the site owner on 2026-11-30: an English page
// of an arXiv paper whose English summary is not written yet shows the authors' arXiv
// abstract instead, labelled as such, read from the full history (data/papers.json, restored
// before every build). Those pages stay noindex (config.ts) until the summary exists. The
// site data itself (docs/public/arxiv-data/) still carries no abstracts.
// Without site data (a fresh checkout before `npm run arxiv:site-data`) every function
// returns an empty result, and the site builds without paper pages.
import { existsSync, readFileSync } from 'node:fs'
import { loadStudy, studyKey, studyView } from './arxiv_study.mjs'
import { packAll } from '../../docs/.vitepress/theme/components/library/mathTags.mjs'
import { tex } from './journal_pages.mjs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { codeLinks, paperSlug } from '../../docs/.vitepress/theme/components/radar/paperLinks.mjs'
import { translate } from '../../docs/.vitepress/theme/i18n/core.mjs'

export const DATA_DIR = fileURLToPath(new URL('../../docs/public/arxiv-data/', import.meta.url))
export const HISTORY_FILE = fileURLToPath(new URL('../../data/papers.json', import.meta.url))
export const SCHOLARS_FILE = fileURLToPath(new URL('../../data/research/scholars.json', import.meta.url))
const SIMILAR = 5
const SNAPSHOT_PAPERS = 30
// enrich_en.py writes this where the abstract says nothing; such points are not shown.
const NOT_STATED = /^not stated in the abstract\.?$/i

const cache = new Map()
const readJson = (dir, file) => JSON.parse(readFileSync(join(dir, file), 'utf8'))

/** Everything the pages need, read once per data directory. */
export function loadRadar(dir = DATA_DIR) {
  if (cache.has(dir)) return cache.get(dir)
  let radar = null
  if (existsSync(join(dir, 'manifest.json'))) {
    const manifest = readJson(dir, 'manifest.json')
    const taxonomy = manifest.taxonomy && existsSync(join(dir, manifest.taxonomy.file)) ? readJson(dir, manifest.taxonomy.file) : {}
    const stats = existsSync(join(dir, 'stats.json')) ? readJson(dir, 'stats.json') : {}
    const groups = [manifest.recent, ...(manifest.archive || [])].filter(Boolean)
    const papers = []
    // The featured paper follows the radar's feed order, before the page sort.
    const recent = []
    const vectors = new Map()
    const dim = manifest.embedding?.dimension || 0
    for (const group of groups) {
      const details = (group.details || []).map((part) => readJson(dir, part.file))
      for (const part of group.papers || []) {
        for (const record of readJson(dir, part.file).papers || []) {
          const entry = { record, detail: details[record.dc]?.[record.id] || null }
          papers.push(entry)
          if (group === manifest.recent) recent.push(entry)
        }
      }
      for (const part of group.vectors || []) {
        if (!dim || !existsSync(join(dir, part.bin.file))) continue
        const index = readJson(dir, part.index.file)
        // 小文件的 Buffer 可能来自 Node 的共享内存池，要按 byteOffset 截出自己那一段，不能直接用整个 .buffer
        const raw = readFileSync(join(dir, part.bin.file))
        const data = new Int8Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength))
        index.ids.forEach((id, row) => {
          const vector = new Float32Array(dim)
          for (let k = 0; k < dim; k += 1) vector[k] = data[row * dim + k] * index.scales[row]
          vectors.set(id, vector)
        })
      }
    }
    papers.sort((a, b) => (b.record.d || '').localeCompare(a.record.d || '') || b.record.id.localeCompare(a.record.id))
    // Two ids that would share an address: the newer paper keeps it, the other gets no page.
    const seen = new Set()
    const shown = papers.filter(({ record }) => {
      const slug = paperSlug(record.id)
      if (!slug || seen.has(slug)) { console.warn(`[paper pages] no page for ${record.id}: address ${slug || '(empty)'} is taken`); return false }
      seen.add(slug)
      return true
    })
    radar = { manifest, taxonomy, stats, papers: shown, vectors, recent }
  }
  cache.set(dir, radar)
  return radar
}

/**
 * arXiv abstracts of the given paper ids from the full history (Map id -> abstract); empty
 * when the history file is missing (local checkouts without `npm run arxiv:restore`).
 */
const abstractCache = new Map()
export function arxivAbstracts(ids, file = HISTORY_FILE) {
  const wanted = new Set(ids)
  const out = new Map()
  if (!wanted.size) return out
  if (!abstractCache.has(file)) {
    let papers = []
    try { papers = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).papers || [] : [] }
    catch (error) { console.warn(`[paper pages] cannot read ${file}: ${error.message}`) }
    if (!papers.length) console.warn('[paper pages] no full history (data/papers.json); English pages without a summary show no abstract')
    abstractCache.set(file, papers)
  }
  for (const paper of abstractCache.get(file)) {
    if (wanted.has(paper.id) && paper.abstract) out.set(paper.id, String(paper.abstract).replace(/\s+/g, ' ').trim())
  }
  return out
}

/** The five most similar shown papers (same int8 vectors as the list's "similar" box). */
function similarIds(radar, id) {
  const own = radar.vectors.get(id)
  if (!own) return []
  const scored = []
  for (const { record } of radar.papers) {
    if (record.id === id) continue
    const other = radar.vectors.get(record.id)
    if (!other) continue
    let total = 0
    for (let k = 0; k < own.length; k += 1) total += own[k] * other[k]
    scored.push([record.id, total])
  }
  return scored.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, SIMILAR).map(([other]) => other)
}

// ---- Where a reader goes next: the authors' other papers and the paper's research areas ----
const AUTHOR_GROUPS = 2
const AUTHOR_PAPERS = 3
/** Map author id -> shown papers of that author, newest first (radar.papers order); built once. */
function papersByAuthor(radar) {
  if (!radar.byAuthor) {
    radar.byAuthor = new Map()
    for (const entry of radar.papers) {
      for (const author of entry.detail?.au || []) {
        if (!author.id || !author.page) continue
        if (!radar.byAuthor.has(author.id)) radar.byAuthor.set(author.id, [])
        radar.byAuthor.get(author.id).push(entry.record)
      }
    }
  }
  return radar.byAuthor
}

/**
 * Up to two authors of the paper with other papers on the radar, most papers first, each with
 * up to three of those papers (newest first, no paper twice): [{ name, page, count, papers }].
 * `count` includes this paper, as the author's page does.
 */
export function authorPapers(radar, entry, code) {
  const index = papersByAuthor(radar)
  const seen = new Set([entry.record.id])
  const authors = (entry.detail?.au || []).filter((a) => a.page && (index.get(a.id)?.length || 0) > 1)
    .map((a, order) => ({ a, order, count: index.get(a.id).length }))
    .sort((x, y) => y.count - x.count || x.order - y.order)
  const out = []
  for (const { a, count } of authors) {
    const papers = index.get(a.id).filter((r) => !seen.has(r.id)).slice(0, AUTHOR_PAPERS)
    if (!papers.length) continue
    papers.forEach((r) => seen.add(r.id))
    out.push({ name: a.n, page: a.page, count, papers: papers.map((r) => ({ slug: paperSlug(r.id), title: r.t || r.id, date: r.d || '' })) })
    if (out.length === AUTHOR_GROUPS) break
  }
  return out
}

/** Map topic id -> number of shown papers in it (research areas and methods); built once. */
function topicCounts(radar) {
  if (!radar.topicCounts) {
    radar.topicCounts = new Map()
    for (const { record } of radar.papers) {
      for (const id of new Set([...(record.fd || []), ...(record.m || [])])) radar.topicCounts.set(id, (radar.topicCounts.get(id) || 0) + 1)
    }
  }
  return radar.topicCounts
}

/** The paper's research areas, then its methods, each with its topic page (/arxiv/topic/<id>/): [{ id, kind, name, count }]. */
export function paperTopics(radar, record, code) {
  const tax = radar.taxonomy
  const counts = topicCounts(radar)
  const known = (group, id) => (tax[group] || []).some((t) => t.id === id)
  return [
    ...(record.fd || []).filter((id) => known('finance_domains', id)).map((id) => ({ id, kind: 'domain', name: nameIn(tax, 'finance_domains', id, code) })),
    ...(record.m || []).filter((id) => known('methods', id)).map((id) => ({ id, kind: 'method', name: nameIn(tax, 'methods', id, code) })),
  ].filter((t, i, all) => t.id !== 'none' && all.findIndex((o) => o.id === t.id) === i).map((t) => ({ ...t, count: counts.get(t.id) || 0 }))
}

const nameIn = (taxonomy, group, id, code) => {
  const item = (taxonomy[group] || []).find((entry) => entry.id === id)
  return item ? (code !== 'zh' && item[code]) || item.zh || id : id
}
const names = (taxonomy, group, ids, code) => (ids || []).filter((id) => id && id !== 'none').map((id) => nameIn(taxonomy, group, id, code))
const summaryIn = (record, code) => (code === 'zh' ? record.tl || record.z || '' : record[`t${code[0]}`] || '')

function publicationOf(record) {
  if (record.v?.k === 'working-paper' || String(record.id).startsWith('nber:')) return 'working-paper'
  return ['published', 'accepted', 'working-paper'].includes(record.v?.s) ? record.v.s : 'preprint'
}

/** Cut `text` to at most `max` characters at a word (or, for Chinese, any) boundary. */
export function clip(text, max) {
  const value = String(text || '').replace(/\s+/g, ' ').trim()
  if (value.length <= max) return value
  const cut = value.slice(0, max - 1)
  const space = cut.lastIndexOf(' ')
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,;:，；：、]+$/, '')}…`
}

// NBER 论文有一部分抓不到作者单位（12-28 用户问 Brunnermeier 为什么没单位）。这些作者多半在学者名录里，
// 按「名 + 姓」（去掉中间名、重音和大小写）到名录里找，找到就用名录里的单位。名录写的是现任单位，不一定是写论文时的。
const nameKey = (name) => {
  const parts = String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z\s-]/g, ' ').split(/\s+/).filter(Boolean)
  return parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1]}` : parts[0] || ''
}
const rosters = new Map()
function rosterOrgs(file = SCHOLARS_FILE) {
  if (rosters.has(file)) return rosters.get(file)
  const orgs = new Map()
  if (existsSync(file)) {
    for (const person of JSON.parse(readFileSync(file, 'utf8')).people || []) {
      const key = nameKey(person.name)
      if (!key || !person.org) continue
      // 同名不同人时拿不准是谁，两个都不用
      orgs.set(key, orgs.has(key) && orgs.get(key) !== person.org ? null : person.org)
    }
  }
  rosters.set(file, orgs)
  return orgs
}
/** NBER 论文缺单位时，作者在名录里的单位（去重，按作者顺序）；不是 NBER 或已有单位就是空的。 */
export function nberRosterOrgs(record, detail, file = SCHOLARS_FILE) {
  if (!/^nber:w\d+$/.test(record.id) || detail?.ins?.length || record.f?.length) return []
  const orgs = rosterOrgs(file)
  const names = detail?.au?.length ? detail.au.map((a) => a.n) : record.a || []
  return [...new Set(names.map((name) => orgs.get(nameKey(name))).filter(Boolean))]
}

/** Only NBER records that have a public paper page. loadRadar includes archived months,
 *  removes duplicate routes and sorts newest first. Keep abstracts out of this index. */
export function nberPapers(dir = DATA_DIR) {
  const papers = loadRadar(dir)?.papers || []
  return papers.filter(({ record }) => /^nber:w\d+$/.test(record.id)).map(({ record, detail }) => ({
    id: record.id,
    number: record.id.slice(5),
    title: record.t || record.id,
    date: record.d,
    authors: detail?.au?.length ? detail.au.map((a) => a.n).filter(Boolean) : record.a || [],
    // 单位：中文页用中文名（有的话），英文页用英文名；数据里没有就按名录补（nberRosterOrgs）
    institutions: detail?.ins?.length
      ? { zh: detail.ins.map((i) => i.n).filter(Boolean), en: detail.ins.map((i) => i.ne || i.n).filter(Boolean) }
      : record.f?.length ? { zh: record.f, en: record.f }
      : { zh: nberRosterOrgs(record, detail), en: nberRosterOrgs(record, detail) },
    zh: summaryIn(record, 'zh'),
    en: summaryIn(record, 'en'),
  }))
}

/** The page data of one paper in language `code` (what [id]/index.md shows). `abstract`:
 *  the arXiv abstract, given only for an English page that has no English summary. */
export function paperView(radar, entry, code, abstract = '') {
  const { record, detail } = entry
  const tax = radar.taxonomy
  const summary = summaryIn(record, code)
  const rawPoints = code === 'zh' ? detail?.pz : detail?.pe
  const points = ['problem', 'method', 'result', 'limitation']
    .map((key) => [key, String(rawPoints?.[key] || '').trim()])
    .filter(([, value]) => value && !NOT_STATED.test(value))
  const authors = (detail?.au?.length ? detail.au.map((a) => a.n) : record.a || []).filter(Boolean)
  const institutions = detail?.ins?.length
    ? detail.ins.map((i) => (code === 'zh' ? i.n : i.ne || i.n)).filter(Boolean)
    : record.f?.length ? record.f : nberRosterOrgs(record, detail)
  // The same names with their pages on the radar (/arxiv/author?id=…, /arxiv/institution?id=…), where they have one.
  const authorPages = detail?.au?.length ? detail.au.filter((a) => a.n).map((a) => a.page || '') : []
  const institutionPages = detail?.ins?.length ? detail.ins.filter((i) => (code === 'zh' ? i.n : i.ne || i.n)).map((i) => i.page || '') : []
  const keywords = (record.kn || []).map(([, label, , labelEn]) => (code === 'zh' ? label : labelEn || label)).filter(Boolean)
  const relevance = record.r === 3 ? 3 : 2
  const relevanceNames = { ...(code === 'zh' ? tax.relevance : tax[`relevance_${code}`] || tax.relevance), 2: translate(code, 'papers.relevanceName2') }
  const similar = similarIds(radar, record.id).map((id) => {
    const other = radar.papers.find((item) => item.record.id === id)?.record
    return other ? { slug: paperSlug(other.id), title: other.t || '', summary: clip(summaryIn(other, code), 160) } : null
  }).filter(Boolean)
  return {
    id: record.id,
    slug: paperSlug(record.id),
    title: record.t || record.id,
    date: record.d || '',
    authors,
    authorPages,
    authorCount: Math.max(record.an || 0, authors.length),
    institutions,
    institutionPages,
    isArxiv: record.ar === 1,
    abs: record.u || '',
    pdf: record.p || '',
    venue: record.v ? { name: record.v.n || '', note: record.v.t || '', official: record.v.o === 1 } : null,
    publication: translate(code, `papers.pub.${publicationOf(record)}`),
    summary,
    abstract: summary ? '' : abstract,
    points,
    reason: (code === 'zh' ? detail?.rr : detail?.re) || '',
    relevance,
    relevanceName: relevanceNames?.[relevance] || '',
    type: names(tax, 'paper_types', [record.pt], code)[0] || '',
    domains: names(tax, 'finance_domains', record.fd, code),
    tasks: names(tax, 'task_types', record.tt, code),
    methods: names(tax, 'methods', record.m, code),
    markets: names(tax, 'data_markets', record.dm, code),
    keywords,
    hasCode: record.cd === 1,
    // [{ url, label, source }]: links the authors wrote (GitHub, GitLab, Hugging Face).
    code: codeLinks(record.cu),
    similar,
    byAuthors: authorPapers(radar, entry, code),
    topics: paperTopics(radar, record, code),
  }
}

/** Search-result description: the summary in this language, else a factual line. */
export function paperDescription(view, code) {
  if (view.summary) return clip(view.summary, code === 'zh' ? 110 : 155)
  if (view.abstract) return clip(view.abstract, 155)
  const topic = [...view.domains, ...view.tasks].slice(0, 3)
  return clip(translate(code, 'paperPage.fallbackDescription', {
    date: view.date, topic: topic.join(code === 'zh' ? '、' : ', ') || translate(code, 'paperPage.fallbackTopic'),
    methods: view.methods.join(code === 'zh' ? '、' : ', '),
  }), code === 'zh' ? 110 : 155)
}

/** Routes for docs/<lang>/arxiv/paper/[id]/index.md: [{ params: { id, paper, description } }]. */
export function paperRoutes(code, dir = DATA_DIR, historyFile = HISTORY_FILE) {
  const radar = loadRadar(dir)
  if (!radar) { console.warn('[paper pages] no site data in docs/public/arxiv-data; building without paper pages'); return [] }
  // English (non-root) pages of arXiv papers without a summary in that language: the abstract.
  const needAbstract = code === 'zh' ? [] : radar.papers.filter(({ record }) => record.ar === 1 && !summaryIn(record, code)).map(({ record }) => record.id)
  const abstracts = arxivAbstracts(needAbstract, historyFile)
  const studies = loadStudy()
  return radar.papers.map((entry) => {
    const paper = paperView(radar, entry, code, abstracts.get(entry.record.id) || '')
    // Read from the full text (scripts/arxiv_radar/study.py): shown in place of the abstract's points.
    const study = studyView(studies.get(entry.record.id) || studies.get(studyKey(entry.record.id)), code, tex)
    if (study) Object.assign(paper, { study, points: [] })
    return { params: { id: paper.slug, paper, description: paperDescription(paper, code) } }
  })
}

/**
 * Map slug -> { id, date, languages } for every paper page (config.ts). `languages` lists
 * the languages whose page has its own summary: 'zh' always, 'en' once tldr_en is written.
 * A page without one is built but kept out of search (noindex, not in the sitemap, no hreflang).
 */
/** The same routes as the build takes them: the typeset equations of the study packed (mathTags.mjs), which RadarStudy.vue undoes. */
export const paperPaths = (code, ...args) => paperRoutes(code, ...args).map(({ params, ...rest }) => (
  params.paper?.study ? { ...rest, params: { ...params, paper: { ...params.paper, study: packAll(params.paper.study) } } } : { params, ...rest }))

export function paperIndex(dir = DATA_DIR) {
  const radar = loadRadar(dir)
  return new Map((radar?.papers || []).map(({ record }) => [paperSlug(record.id), {
    id: record.id, date: record.d || '', languages: ['zh', ...(record.te ? ['en'] : [])],
  }]))
}

// Include only conference entries verified against a published list. This is
// broader than main-track papers (e.g. Findings) and excludes author-only claims.
export function officialConferenceStats(papers) {
  const ids = new Set(), venues = new Set()
  for (const { record: { id, v } } of papers) {
    if (!id || v?.k !== 'conference' || v.o !== 1 || !['accepted', 'published'].includes(v.s)) continue
    ids.add(id)
    if (v.n) venues.add(v.n)
  }
  return { count: ids.size, venues: venues.size }
}

/**
 * Numbers and the newest papers at build time, so the pages show them before (and
 * without) JavaScript. Records keep the site-data field names (radarData.js hydratePaper).
 */
export function radarSnapshot(dir = DATA_DIR) {
  const radar = loadRadar(dir)
  if (!radar) return null
  const { manifest, stats, taxonomy } = radar
  const keep = ['id', 't', 'an', 'd', 'r', 'tl', 'te', 'fd', 'tt', 'm', 'pt', 'v', 'cd', 'u', 'p', 'ar']
  const compact = ({ record }) => ({
    ...Object.fromEntries(keep.filter((key) => record[key] !== undefined).map((key) => [key, record[key]])),
    ...(record.f?.length ? { f: record.f.slice(0, 2) } : {}),
  })
  const papers = radar.papers.slice(0, SNAPSHOT_PAPERS).map(compact)
  // Preserve the feed's order for ties and include core papers even when
  // the first page of the full list has fewer than four.
  const home = radar.recent.filter(({ record }) => record.r === 3)
    .sort((a, b) => (b.record.d || '').localeCompare(a.record.d || '')).slice(0, 4).map(compact)
  const groups = ['paper_types', 'task_types', 'finance_domains', 'methods', 'data_markets']
  return {
    total: manifest.total_papers ?? radar.papers.length,
    officialConferences: officialConferenceStats(radar.papers),
    core: stats.summary?.core_papers ?? radar.papers.filter(({ record }) => record.r === 3).length,
    english: manifest.english?.papers ?? 0,
    latest: manifest.latest_published_date || '',
    generated: String(manifest.generated_at || '').slice(0, 10),
    version: manifest.generated_at,
    home,
    taxonomy: {
      ...Object.fromEntries(groups.map((group) => [group, (taxonomy[group] || []).map(({ id, zh, en }) => ({ id, zh, en }))])),
      relevance: taxonomy.relevance || {},
      relevance_en: taxonomy.relevance_en || {},
    },
    papers,
  }
}

// The overview needs one week, one featured paper and five neighbours, not
// the whole recent feed, detail shards and vector index on every first visit.
export function radarOverview(dir = DATA_DIR) {
  const radar = loadRadar(dir)
  if (!radar?.recent.length || !radar.manifest.generated_at) return null
  const { recent, vectors, manifest, stats } = radar
  const cores = recent.filter(({ record }) => record.r === 3 && record.d)
  const latest = cores.map(({ record }) => record.d).sort().at(-1)
  const week = latest && mondayOf(latest)
  const current = cores.filter(({ record }) => mondayOf(record.d) === week)
  const { record, detail } = current[0] || recent[0]
  const compact = ({ id, t, d, r, tl, te, fd, tt, v, cd }) => ({ id, t, d, r, tl, te, fd, tt, v, cd })
  const byId = new Map(recent.map(({ record }) => [record.id, record]))
  const leaders = 'agg/leaders.json'
  return {
    generated: manifest.generated_at,
    overview: manifest.agg && existsSync(join(dir, leaders)) ? readJson(dir, leaders).overview : null,
    stats: {
      summary: { total_papers: stats.summary?.total_papers ?? manifest.total_papers },
      facets: {
        grid: stats.facets?.grid,
        dims: Object.fromEntries(['finance_domains', 'task_types'].map(key => [
          key, { total: stats.facets?.dims?.[key]?.total || {} },
        ])),
      },
    },
    papers: current.map(({ record }) => compact(record)),
    featured: compact(record),
    points: { points: detail?.pz, points_en: detail?.pe },
    similar: similarIds({ papers: recent, vectors }, record.id).map(id => compact(byId.get(id))),
  }
}

// ---- Weekly digests (/en/arxiv/weekly/<yyyy-wNN>/) -------------------------------------
// One page per ISO week (Monday to Sunday) since daily arXiv collection began, listing that
// week's core papers with their English summaries and linking to each paper's page. A week
// with no English summary yet among its core papers is built but noindex (like the paper pages).
export const WEEKLY_SINCE = '2026-11-02' // the first Monday after daily collection began (2026-11-01)
const DAY_MS = 86_400_000
const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10)
const utcMs = (iso) => Date.parse(`${iso}T00:00:00Z`)
/** Monday of the week of `iso`. */
export const mondayOf = (iso) => { const ms = utcMs(iso); return isoDay(ms - ((new Date(ms).getUTCDay() + 6) % 7) * DAY_MS) }
/** ISO week id of the week starting on Monday `monday`: '2026-w49'. */
export function weekId(monday) {
  const thursday = utcMs(monday) + 3 * DAY_MS
  const year = new Date(thursday).getUTCFullYear()
  const week = Math.floor((thursday - Date.UTC(year, 0, 1)) / (7 * DAY_MS)) + 1
  return `${year}-w${String(week).padStart(2, '0')}`
}

/** Issue number of the digest for the week starting on `monday`: the week of WEEKLY_SINCE is No. 1. */
export const weekIssue = (monday) => Math.round((utcMs(monday) - utcMs(WEEKLY_SINCE)) / (7 * DAY_MS)) + 1

/** The weeks with papers, newest first: [{ id, from, to, current, papers, core: [view], indexable }]. */
export function weeks(dir = DATA_DIR) {
  const radar = loadRadar(dir)
  if (!radar) return []
  const latest = radar.manifest.latest_published_date || ''
  const byWeek = new Map()
  for (const entry of radar.papers) {
    const d = entry.record.d || ''
    if (!d || d < WEEKLY_SINCE) continue
    const monday = mondayOf(d)
    if (!byWeek.has(monday)) byWeek.set(monday, [])
    byWeek.get(monday).push(entry)
  }
  return [...byWeek.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([monday, entries]) => {
    const core = entries.filter(({ record }) => record.r === 3)
      .map((entry) => { const v = paperView(radar, entry, 'en'); return { slug: v.slug, title: v.title, date: v.date, summary: v.summary, domains: v.domains, tasks: v.tasks, methods: v.methods, venue: v.venue?.name || '' } })
    const to = isoDay(utcMs(monday) + 6 * DAY_MS)
    return {
      id: weekId(monday), issue: weekIssue(monday), from: monday, to, current: latest >= monday && latest <= to,
      papers: entries.length, lastDate: entries.map(({ record }) => record.d).sort().at(-1),
      core, indexable: core.some((p) => p.summary),
    }
  })
}

/** Routes for docs/en/arxiv/weekly/[week]/index.md. */
export function weekRoutes(dir = DATA_DIR) {
  const list = weeks(dir)
  return list.map((week, i) => ({ params: { week: week.id, digest: { ...week, newer: list[i - 1]?.id || '', older: list[i + 1]?.id || '' } } }))
}

/** The weekly list without the papers (the /en/arxiv/weekly/ page and config.ts). */
export const weekSummaries = (dir = DATA_DIR) =>
  weeks(dir).map(({ core, ...week }) => ({ ...week, coreCount: core.length, englishCount: core.filter((p) => p.summary).length }))

// ---- Papers by month (/arxiv/archive/, /arxiv/archive/<yyyy-mm>/) ------------------------
// Every paper page, linked from plain HTML: the paper list shows only the newest papers until
// its scripts run. Papers from before ARCHIVE_SINCE are few and share one page.
export const ARCHIVE_SINCE = '2026-01'
export const ARCHIVE_EARLIER = 'earlier'
export const archiveMonth = (date) => ((date || '') >= ARCHIVE_SINCE ? date.slice(0, 7) : ARCHIVE_EARLIER)

/** The months with papers, newest first: [{ id, count, core, current, entries }]. */
function archiveMonths(dir) {
  const radar = loadRadar(dir)
  const latest = archiveMonth(radar?.manifest.latest_published_date)
  const months = new Map()
  for (const entry of radar?.papers || []) {
    const id = archiveMonth(entry.record.d)
    if (!months.has(id)) months.set(id, [])
    months.get(id).push(entry)
  }
  return [...months].map(([id, entries]) => ({
    id, count: entries.length, core: entries.filter(({ record }) => record.r === 3).length, current: id === latest, entries,
  }))
}

/** The months without their papers (the /arxiv/archive/ page and config.ts). */
export const archiveSummaries = (dir = DATA_DIR) => archiveMonths(dir).map(({ entries, ...month }) => month)

// Conference papers known only by their year are dated 1 January: show the year alone.
const archiveDate = ({ d, ar }) => (ar !== 1 && /-01-01$/.test(d || '') ? d.slice(0, 4) : d || '')

/** Routes for docs/<lang>/arxiv/archive/[month]/index.md. */
export function archiveRoutes(code, dir = DATA_DIR) {
  const list = archiveMonths(dir)
  return list.map(({ entries, ...month }, i) => ({
    params: {
      month: month.id,
      archive: {
        ...month, newer: list[i - 1]?.id || '', older: list[i + 1]?.id || '',
        papers: entries.map(({ record }) => ({
          slug: paperSlug(record.id), title: record.t || record.id, date: archiveDate(record), core: record.r === 3, summary: summaryIn(record, code),
        })),
      },
    },
  }))
}

// ---- What each generated page shows (scripts/site/page_dates.mjs) ------------------------
/**
 * Map site path -> the content of every generated page, for its "last changed" date: the
 * paper pages and the papers by month in each language, the weekly digests and their list. A paper page's similar
 * papers, its authors' other papers and its topic counts are left out: they shift a little whenever new papers
 * arrive, which is not a change to the page's own content.
 */
export function pageContents(codes, dir = DATA_DIR, historyFile = HISTORY_FILE) {
  const out = new Map()
  for (const code of codes) {
    const prefix = code === 'zh' ? '' : `/${code}`
    for (const { params } of paperRoutes(code, dir, historyFile)) {
      const { similar, byAuthors, topics, ...paper } = params.paper
      out.set(`${prefix}/arxiv/paper/${params.id}/`, { paper, description: params.description })
    }
    for (const { params } of archiveRoutes(code, dir)) {
      const { newer, older, ...archive } = params.archive
      out.set(`${prefix}/arxiv/archive/${params.month}/`, archive)
    }
    const months = archiveSummaries(dir)
    if (months.length) out.set(`${prefix}/arxiv/archive/`, months)
  }
  for (const { params } of weekRoutes(dir)) out.set(`/en/arxiv/weekly/${params.week}/`, params.digest)
  const summaries = weekSummaries(dir)
  if (summaries.length) out.set('/en/arxiv/weekly/', summaries)
  return out
}

// ---- RSS feeds (/arxiv/feed.xml, /en/arxiv/feed.xml) -----------------------------------
const xml = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const rfc822 = (iso) => new Date(`${iso}T00:00:00Z`).toUTCString()

/** RSS 2.0 of the newest `count` papers in language `code`, linking to the paper pages. */
export function feedXml(code, origin, { dir = DATA_DIR, count = 50, prefix = code === 'zh' ? '' : `/${code}` } = {}) {
  const radar = loadRadar(dir)
  if (!radar) return ''
  const zh = code === 'zh'
  const self = `${origin}${prefix}/arxiv/feed.xml`
  const items = radar.papers.slice(0, count).map((entry) => {
    const v = paperView(radar, entry, code)
    const url = `${origin}${prefix}/arxiv/paper/${v.slug}/`
    const text = v.summary || (zh ? '中文总结还没有写好。' : 'English summary not written yet; it is added by the daily update.')
    const tags = [...v.domains, ...v.tasks, ...v.methods]
    return [
      '    <item>',
      `      <title>${xml(v.title)}</title>`,
      `      <link>${xml(url)}</link>`,
      `      <guid isPermaLink="true">${xml(url)}</guid>`,
      ...(v.date ? [`      <pubDate>${rfc822(v.date)}</pubDate>`] : []),
      `      <description>${xml(text)}${v.abs ? xml(` ${v.isArxiv ? 'arXiv' : zh ? '原文' : 'Paper'}: ${v.abs}`) : ''}</description>`,
      ...tags.map((t) => `      <category>${xml(t)}</category>`),
      '    </item>',
    ].join('\n')
  })
  const latest = radar.manifest.latest_published_date || ''
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    '  <channel>',
    `    <title>${zh ? 'FinPaperRadar · AI × 金融论文雷达' : 'FinPaperRadar: AI in Finance Papers'}</title>`,
    `    <link>${origin}${prefix}/arxiv/</link>`,
    `    <atom:link href="${self}" rel="self" type="application/rss+xml"/>`,
    `    <description>${xml(zh ? '每天从 arXiv、NBER 工作论文和顶会录用名单里挑出的 AI × 金融论文，附大模型写的中文总结。' : 'New AI-in-finance papers from arXiv, NBER working papers and conference acceptance lists, with model-written English summaries.')}</description>`,
    `    <language>${zh ? 'zh-CN' : 'en'}</language>`,
    ...(latest ? [`    <lastBuildDate>${rfc822(latest)}</lastBuildDate>`] : []),
    ...items,
    '  </channel>',
    '</rss>',
    '',
  ].join('\n')
}
