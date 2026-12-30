// The research logic behind the tools, free of npm packages: the site build
// uses it for the topic pages, the MCP/API tools (queries.mjs) for their answers.
import { recordDate, compile, searchText, contains, during, fold, glossary } from '../docs/.vitepress/theme/components/agent/research.mjs'
import { SITE } from '../scripts/site/public_data.mjs'

export const anyOf = (values, wanted) => !wanted || [].concat(wanted).some(w => values.includes(w))

/** The names in a venue filter: one, or several separated by commas. */
export const venueNames = wanted => [].concat(wanted || []).flatMap(v => String(v).split(/[,;，、；]+/)).map(v => fold(v).trim()).filter(Boolean)
const wholeWord = new Map()
/** Any of the names, as whole words: "ACL" is in "Findings of ACL 2026", not in "NAACL 2026". */
export function venueMatches(name, wanted) {
  const names = venueNames(wanted)
  if (!names.length) return true
  const have = fold(name || '')
  return names.some(n => {
    let re = wholeWord.get(n)
    if (!re) wholeWord.set(n, re = new RegExp('(^|[^a-z0-9])' + n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '($|[^a-z0-9])'))
    return re.test(have)
  })
}
/** The venue's year (KDD 2025: 2025). A paper without one fails a year filter. */
export const inYears = (year, args) => (args.year_from === undefined || year >= args.year_from) && (args.year_to === undefined || year <= args.year_to)

/** Every filter of a paper except the free-text query. Tag filters take one ID or a list (any of). */
export function paperPasses(p, args) {
  return during(p.date, args)
    && (!args.source || p.sources.includes(args.source)) && (!args.status || p.status === args.status)
    && (args.core === undefined || p.core === args.core)
    && anyOf(p.domains, args.domain) && anyOf(p.methods, args.method)
    && anyOf(p.tasks || [], args.task) && anyOf(p.markets || [], args.market)
    && (!args.paper_type || p.paper_type === args.paper_type)
    && (args.has_code === undefined || hasCode(p) === args.has_code)
    && contains(p.authors.join(' '), args.author) && venueMatches(p.venue?.name, args.venue)
    && ((args.year_from === undefined && args.year_to === undefined) || (Number.isInteger(p.venue?.year) && inYears(p.venue.year, args)))
    && contains((p.affiliations || []).join(' '), args.affiliation)
    && universeMatches(p.universes, args.universe)
}

// Stock pools are written many ways: CSI 1000, CSI1000, 中证 1000, 中证1000指数成分股.
const POOLS = [[/中证\s*(\d{3,4})/g, 'csi$1'], [/沪深\s*300/g, 'csi300'], [/上证\s*50/g, 'sse50'], [/(标普|s\s*&\s*p)\s*500/g, 'sp500'],
  [/纳斯达克\s*100|nasdaq\s*-?\s*100/g, 'nasdaq100'], [/道琼斯|dow\s*jones|djia/g, 'dji'], [/罗素\s*(\d{4})|russell\s*(\d{4})/g, 'russell$1$2']]
export const poolKey = text => POOLS.reduce((t, [from, to]) => t.replace(from, to), fold(String(text || ''))).replace(/[\s_-]+/g, '')
/** Any of the wanted pools (comma-separated) occurs in the paper's universes read from its full text. */
export function universeMatches(universes, wanted) {
  if (!wanted) return true
  if (!universes?.length) return false
  const have = poolKey(universes.map(u => [u.assets?.zh, u.assets?.en, u.market?.zh, u.market?.en]).flat().join(' '))
  // A pool's number ends where the name does: CSI 100 is not CSI 1000.
  return String(wanted).split(/[,，、]/).map(poolKey).filter(Boolean)
    .some(w => new RegExp(w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + (/\d$/.test(w) ? '(?!\\d)' : '')).test(have))
}

/**
 * Whether a paper has the authors' code: a link in the abstract or arXiv comment, or one the site
 * found in the full text (study_code on radar papers, code.links on listed conference papers).
 * Every list says has_code by this, so one paper never shows two answers.
 */
export const hasCode = p => Boolean(p.code_urls?.length || p.study_code || p.code?.links?.length)

/** A paper as a search result: everything but the long notes. */
export function brief({ points, terms, affiliations, code_stated, study_code, ...paper }) {
  return { ...paper, has_code: hasCode({ ...paper, study_code }) }
}

/**
 * A paper as a row of a list (site owner, 2026-12-29): what the venue or the authors made public,
 * the site's one-paragraph summary, and flags. What the site worked out itself (the stock pools read
 * from the full text, the code addresses) comes one paper at a time, from get_paper or get_paper_code.
 */
export function listBrief(paper) {
  const { code_urls, universes, code, ...row } = brief(paper)
  return row
}

// Daily collection is younger than the oldest paper, so a plain date range would read as
// full coverage of the whole period. Say how many are recent instead.
export const scope = (data, screened = null, args = {}) => {
  const days = date => Date.parse(date) / 86_400_000
  const newest = data.records[0]?.date
  const recent = data.records.filter(p => days(newest) - days(p.date) <= 90).length
  const radar = 'Only AI x finance papers the site selected: ' + data.records.length + ' papers, ' + recent + ' of them from the 90 days up to ' + newest + '. '
  if (!screened) return radar + 'Earlier papers (back to ' + data.records.at(-1)?.date + ') are covered only in part. A paper missing here may still exist, above all an earlier one: say so and search elsewhere as well.'
  const asked = venueNames(args.venue)
  const others = asked.filter(n => !screened.names.some(name => fold(name) === n))
  return radar + screened.text
    + ' Other venues, and arXiv papers before the last 90 days (back to ' + data.records.at(-1)?.date + '), are covered only in part: a paper of theirs missing here may still exist, say so and search elsewhere for those.'
    + (others.length ? ' Not screened in full: ' + others.map(n => n.toUpperCase()).join(', ') + '. The site did not go through these proceedings: the papers of theirs here are only the few the radar happened to collect, not a list of what they published. Say so, and search elsewhere for those.' : '')
    + outsideYears(screened, asked, args)
}

// A screened conference asked for years the screening does not reach: nothing found there is no answer.
function outsideYears(screened, asked, { year_from, year_to }) {
  if (year_from == null && year_to == null) return ''
  const out = []
  for (const [name, [low, high]] of screened.years || []) {
    if (!asked.includes(fold(name))) continue
    if ((year_to != null && year_to < low) || (year_from != null && year_from > high)) out.push(name + ' (screened ' + low + '-' + high + ')')
  }
  return out.length ? ' The years asked are outside what the site screened for ' + out.join(', ') + ': the site has no list for those years, which says nothing about what was published.' : ''
}

/** Said with every empty answer: the site not having something is not evidence that it does not exist. */
export const NOT_COLLECTED = 'Nothing here means the site has not collected it, not that it does not exist. Tell the user the site has no record of it and what the site covers; do not guess its content or details.'

/**
 * What the site says of the conferences it screened paper by paper (data/research/cs-conferences.json),
 * from the cs_conference_papers records: their names, the years each covers and how many are not read yet.
 */
export function screenedConferences(cs) {
  const years = new Map()
  let pending = 0
  for (const r of cs.records) {
    if (!r.venue?.name || !Number.isInteger(r.year)) continue
    const [low, high] = years.get(r.venue.name) || [r.year, r.year]
    years.set(r.venue.name, [Math.min(low, r.year), Math.max(high, r.year)])
    if (r.ai_finance === 'pending') pending += 1
  }
  if (!years.size) return null
  const spans = new Map()
  for (const [name, [low, high]] of [...years].sort((a, b) => a[0].localeCompare(b[0]))) {
    const span = low === high ? String(low) : low + '-' + high
    spans.set(span, [...(spans.get(span) || []), name])
  }
  const list = [...spans].map(([span, names]) => names.join(', ') + ' (' + span + ')').join('; ')
  return {
    names: [...years.keys()], years,
    text: 'Conferences screened in full: ' + list + '. The site went through every paper of their official proceedings (list as of ' + String(cs.generated_at).slice(0, 10)
      + ') and discover_papers lists the AI x finance papers it found there, also those not on the radar (dataset cs_conference_papers). '
      + 'For these conferences treat the list as the site\'s complete one and do not search each conference again'
      + (pending ? '; ' + pending + ' of their candidates are not read yet (ai_finance: pending)' : '') + '.',
  }
}

// Derived data lives as long as the object it was derived from (one snapshot).
export const derived = new WeakMap()
export function once(owner, key, make) {
  let slot = derived.get(owner)
  if (!slot) derived.set(owner, slot = new Map())
  if (!slot.has(key)) slot.set(key, make())
  return slot.get(key)
}

/** Paper vectors as the site ships them -> id -> row of a unit-length Float32Array table. */
export function vectorTable(v) {
  return once(v, 'table', () => {
    // A small Buffer is a window on a shared pool: copy exactly its own bytes.
    const raw = Buffer.from(v.data, 'base64')
    const bytes = new Int8Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength))
    const dim = v.dimension
    const rows = new Map()
    v.ids.forEach((id, row) => {
      const out = new Float32Array(dim)
      let norm = 0
      for (let k = 0; k < dim; k += 1) { out[k] = bytes[row * dim + k] * v.scales[row]; norm += out[k] * out[k] }
      norm = Math.sqrt(norm) || 1
      for (let k = 0; k < dim; k += 1) out[k] /= norm
      rows.set(id, out)
    })
    return { rows, dim, model: v.model }
  })
}

/** Teaches the search the snapshot's own names as translations (once per snapshot). */
export function teach(tx) {
  once(tx, 'glossary', () => glossary.addPairs(
    [tx.terms, tx.tasks, tx.domains, tx.methods, tx.markets, tx.paper_types].flat().filter(t => t.zh && t.en).map(t => [t.zh, t.en])))
  return tx
}

export function cosine(a, b) {
  let dot = 0
  for (let k = 0; k < a.length; k += 1) dot += a[k] * b[k]
  return dot
}

export const round = (x, digits = 2) => Number(x.toFixed(digits))
export const shared = (a, b) => (a || []).filter(x => (b || []).includes(x))

/** What two papers have in common, as the reason a result is shown. */
export function overlap(a, b) {
  const names = t => t.zh || t.en
  const termsB = new Set((b.terms || []).map(t => t.id))
  return {
    keywords: (a.terms || []).filter(t => termsB.has(t.id)).map(names).slice(0, 6),
    methods: shared(a.methods, b.methods), domains: shared(a.domains, b.domains),
    tasks: shared(a.tasks, b.tasks), markets: shared(a.markets, b.markets),
  }
}

/** Papers nearest to `paper`: by the site's vectors, else by shared tags. */
export function neighbours(paper, pool, table, limit) {
  const target = table?.rows.get(paper.id)
  const scored = pool.filter(p => p.id !== paper.id).map(p => {
    const row = target && table.rows.get(p.id)
    if (row) return { paper: p, similarity: cosine(target, row), basis: 'vector' }
    const o = overlap(paper, p)
    const common = o.keywords.length * 2 + o.methods.length + o.domains.length + o.tasks.length + o.markets.length
    const size = (paper.terms?.length || 0) * 2 + paper.methods.length + paper.domains.length + (paper.tasks?.length || 0) + (paper.markets?.length || 0)
    return { paper: p, similarity: size ? common / size : 0, basis: 'tags' }
  })
  // A paper without a vector is compared by tags on a different scale: vectors first.
  return scored.filter(x => x.similarity > 0)
    .sort((a, b) => (a.basis === b.basis ? b.similarity - a.similarity : a.basis === 'vector' ? -1 : 1)).slice(0, limit)
}

export const STOP = new Set(('the a an and or of in on for to with by from at as is are was were be been do does did have has had this that these those which what who whom how why when where '
  + 'can could should would will may might into than then there their its it we our you your they them not no any all some more most less such using use used via about between '
  + 'paper papers study studies research recent latest new work works find show me list give please compare comparison main different known really actually also both other apply applied applying based approach approaches method methods model models account').split(' '))

/** Search terms a free-text question carries: English content words and the Chinese words the glossary knows. */
export function questionTerms(question) {
  const q = fold(question)
  const english = (q.match(/[a-z][a-z0-9&+.-]{2,}/g) || []).map(w => w.replace(/[.-]+$/, '')).filter(w => w.length > 2 && !STOP.has(w))
  const chinese = (q.match(/[㐀-鿿0-9a-z]{2,}/g) || []).filter(run => /[㐀-鿿]/.test(run))
    .flatMap(run => glossary.split(run)).filter(w => glossary.known(w))
  return [...new Set([...chinese, ...english])].slice(0, 24)
}

// Where a term is found decides what it is worth.
export const FIELDS = [
  ['title', 3, p => [p.title]],
  ['keywords', 2.5, p => [p.keywords, (p.terms || []).map(t => [t.zh, t.en]), p.tasks, p.domains, p.methods, p.markets, p.paper_type]],
  ['summary', 1.5, p => [p.summary?.zh, p.summary?.en]],
  ['notes', 1, p => [Object.values(p.points?.zh || {}), Object.values(p.points?.en || {}), p.authors, p.affiliations, p.venue?.name]],
]

/**
 * Papers for a research question. Keywords are matched in both languages and
 * weighted by where they hit and how rare they are; the best hits then pull in
 * papers the site's vectors place next to them, so a paper that words the idea
 * differently is still found. No model runs here.
 */
export function discover(data, table, args, extra = []) {
  const pool = [...data.records, ...extra].filter(p => paperPasses(p, args))
  const fields = rows => new Map(rows.map(p => [p.id, FIELDS.map(([, , read]) => fold(read(p).flat(Infinity).filter(Boolean).join(' ')))]))
  const radarTexts = once(data, 'fields', () => fields(data.records))
  const extraTexts = extra.length ? once(extra, 'fields', () => fields(extra)) : new Map()
  const texts = { get: id => radarTexts.get(id) || extraTexts.get(id) }
  const keywords = [...new Set((args.keywords || []).map(k => k.trim()).filter(Boolean))]
  const understood = questionTerms(args.question).filter(t => !keywords.some(k => fold(k) === t))
  // Without keywords the words of the question are all there is to go by.
  const groups = [...keywords.map(k => ({ text: k, weight: 1, own: true })), ...understood.map(t => ({ text: t, weight: keywords.length ? 0.35 : 1, own: false }))]
  // For each group: the best field it hits in each paper.
  for (const g of groups) {
    g.hits = new Map()
    const wanted = compile(g.text)
    for (const p of pool) {
      const fields = texts.get(p.id)
      const at = fields.findIndex(field => wanted.all(field))
      if (at >= 0) g.hits.set(p.id, FIELDS[at][1])
    }
    g.idf = Math.log(1 + pool.length / (1 + g.hits.size))
  }
  const lexical = new Map()
  const matched = new Map()
  for (const g of groups) {
    for (const [id, worth] of g.hits) {
      lexical.set(id, (lexical.get(id) || 0) + g.weight * g.idf * worth)
      if (g.own) matched.set(id, [...(matched.get(id) || []), g.text])
    }
  }
  const top = Math.max(0, ...lexical.values())
  const ranked = [...lexical].sort((a, b) => b[1] - a[1])
  // The centre of the best lexical hits, in the site's vector space.
  let centre = null
  if (table && top > 0) {
    const seeds = ranked.slice(0, 5).map(([id]) => table.rows.get(id)).filter(Boolean)
    if (seeds.length) {
      centre = new Float32Array(table.dim)
      for (const v of seeds) for (let k = 0; k < table.dim; k += 1) centre[k] += v[k]
      const norm = Math.sqrt(centre.reduce((sum, x) => sum + x * x, 0)) || 1
      for (let k = 0; k < table.dim; k += 1) centre[k] /= norm
    }
  }
  const results = []
  for (const p of pool) {
    const lex = top ? (lexical.get(p.id) || 0) / top : 0
    const row = centre && table.rows.get(p.id)
    const near = row ? Math.min(1, Math.max(0, (cosine(centre, row) - 0.3) / 0.6)) : 0
    // A paper that only shares a common word ("LLM") with the question is noise.
    if (lex < 0.2 && near < 0.6) continue
    const own = matched.get(p.id) || []
    results.push({ paper: p, score: lex + 0.5 * near + (p.core ? 0.03 : 0), matched_keywords: own,
      found_by: lex < 0.2 ? 'similar to the best matches' : own.length ? 'keywords' : 'single words of the question only' })
  }
  results.sort((a, b) => b.score - a.score || (b.paper.date || '').localeCompare(a.paper.date || ''))
  return {
    results, understood,
    unmatched: groups.filter(g => g.own && !g.hits.size).map(g => g.text),
  }
}

/** Reports, meeting talks and news that mention any of the given names, most mentions first. */
export function mentions(name, data, names, { from, limit = 5 } = {}) {
  const wanted = [...new Set(names.map(fold).filter(n => n && n.length > 1))]
  const texts = once(data, 'text', () => data.records.map(row => fold(searchText(name, row).flat(Infinity).filter(Boolean).join(' '))))
  return data.records.map((row, i) => {
    if (from && !(recordDate(name, row) >= from)) return null
    const hits = wanted.filter(n => texts[i].includes(n)).length
    return hits ? { row, hits } : null
  }).filter(Boolean).sort((a, b) => b.hits - a.hits).slice(0, limit).map(({ row }) => {
    const { links, code_urls, summary, study_code, ...rest } = row
    return { ...rest, ...(code_urls && { has_code: hasCode(row) }) }
  })
}

export const count = (rows, read) => {
  const counts = new Map()
  for (const row of rows) for (const value of [].concat(read(row) ?? [])) counts.set(value, (counts.get(value) || 0) + 1)
  return [...counts].map(([value, n]) => ({ value, count: n })).sort((a, b) => b.count - a.count || String(a.value).localeCompare(String(b.value)))
}

export const codeLink = url => {
  const host = new URL(url).hostname.replace(/^www\./, '')
  return { url, host, kind: host === 'huggingface.co' ? 'model or dataset' : 'code repository',
    source: 'written by the authors in the abstract or arXiv comment', checked: false }
}


// ---- research directions (the site's 12 finance domains and 9 methods) --------

const inTopic = (data, id) => data.records.filter(p => p.domains.includes(id) || p.methods.includes(id))
const topicPage = id => SITE + '/arxiv/topic/' + id + '/'
const listed = (digest, tx) => digest?.topics
  || [...(tx?.domains || []).map(t => ({ ...t, kind: 'domain' })), ...(tx?.methods || []).map(t => ({ ...t, kind: 'method' }))]

/** Every direction with its size. `digest` and `tx` are the snapshot's reference files, or null. */
export function topicList(data, digest, tx) {
  return listed(digest, tx).map(t => ({ id: t.id, kind: t.kind, zh: t.zh, en: t.en, papers: inTopic(data, t.id).length, page: topicPage(t.id) }))
}

/** A paper as a line of a digest. */
export const paperLine = p => ({ id: p.id, title: p.title, date: p.date, summary: p.summary, status: p.status, venue: p.venue?.name || null,
  has_code: hasCode(p), radar_url: p.radar_url })

/**
 * One direction: size and weekly trend, frequent keywords, institutions and
 * authors, representative and latest papers, papers with code, and the reports
 * and upcoming talks that mention it by name. null for an unknown direction.
 */
export function topicDigest(data, { digest, tx, reports, meetings, today = new Date().toISOString().slice(0, 10) }, topicId) {
  const id = fold(topicId)
  const topic = listed(digest, tx).find(t => t.id === id)
  const rows = inTopic(data, id)
  if (!topic && !rows.length) return null
  const byId = once(data, 'byId', () => new Map(data.records.map(p => [p.id, p])))
  const names = [topic?.zh, topic?.en, ...(topic?.keywords || []).slice(0, 6).flatMap(k => [k.name, k.name_en])].filter(Boolean)
    .flatMap(n => n.split(/[（(、,，&与和]/)).map(n => n.replace(/[）)]/g, '').trim()).filter(n => n.length > 1)
  const withCode = rows.filter(hasCode)
  return {
    topic: { id, kind: topic?.kind, zh: topic?.zh, en: topic?.en, page: topicPage(id) },
    papers: rows.length,
    weekly_counts: topic?.weeks ? topic.weeks.map((week, i) => ({ week_of: week, papers: topic.counts[i] })) : null,
    frequent_keywords: topic?.keywords || null, institutions: topic?.institutions || null, authors: topic?.authors || null,
    by_status: count(rows, p => p.status), by_market: count(rows, p => p.markets), by_task: count(rows, p => p.tasks), by_paper_type: count(rows, p => p.paper_type),
    representative: (topic?.representative || []).map(pid => byId.get(pid)).filter(Boolean).map(paperLine),
    latest: rows.slice(0, 8).map(paperLine),
    with_code: withCode.slice(0, 8).map(paperLine),
    with_code_total: withCode.length,
    broker_reports_mentioning_it: reports ? mentions('reports', reports, names) : null,
    upcoming_conference_talks: meetings ? mentions('meetings', meetings, names, { from: today }) : null,
    note: 'Counts cover the papers the site selected. Reports and talks are matched by name only: read them before calling them related.',
  }
}
