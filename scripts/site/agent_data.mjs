// Generate the Agent page's initial search and the v1 export from the same
// public records. The data loaders filter hidden news and unpublished papers.
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { reportCatalog } from '../../docs/.vitepress/theme/library.data.js'
import { NEWS_LIVE } from '../../docs/.vitepress/theme/components/news/newsText.mjs'
import { loadRadar, DATA_DIR } from './paper_pages.mjs'
import { loadExperiments } from './experiments.mjs'
import { loadNews } from './news_pages.mjs'
import { paperDataset, meetingDataset, reportDataset, newsDataset, SITE } from './public_data.mjs'

export function publicDatasets(builtAt, origin = SITE) {
  const radar = loadRadar()
  const news = NEWS_LIVE && loadNews()
  const file = fileURLToPath(new URL('../../docs/public/library-data/conferences.json', import.meta.url))
  const meetings = existsSync(file) && JSON.parse(readFileSync(file, 'utf8'))
  return {
    ...(radar && { papers: paperDataset(radar.manifest, radar.papers, origin) }),
    ...(meetings?.generated && { meetings: meetingDataset(meetings, origin) }),
    reports: reportDataset(reportCatalog(), builtAt, origin),
    ...(news && { news: newsDataset(news, origin) }),
  }
}

const readJson = file => JSON.parse(readFileSync(file, 'utf8'))

// Reference files that travel with the records: what the taxonomy IDs are called,
// the site's own digest of each research direction, and the paper vectors the
// site already computes. All of it is public on the site in another shape.
export function publicExtras(dir = DATA_DIR) {
  const radar = loadRadar(dir)
  if (!radar) return {}
  const names = key => (radar.taxonomy[key] || []).map(({ id, zh, en }) => ({ id, zh, en }))
  const terms = new Map()
  for (const { record } of radar.papers) {
    for (const [id, a, kind, b] of record.kn || []) if (b && !terms.has(id)) terms.set(id, { id, zh: a, en: b, kind })
  }
  const taxonomy = {
    paper_types: names('paper_types'), tasks: names('task_types'), domains: names('finance_domains'),
    methods: names('methods'), markets: names('data_markets'), terms: [...terms.values()],
  }
  const kinds = new Map([...taxonomy.domains.map(t => [t.id, 'domain']), ...taxonomy.methods.map(t => [t.id, 'method'])])
  const named = new Map([...taxonomy.domains, ...taxonomy.methods].map(t => [t.id, t]))
  const topicDir = join(dir, 'agg', 'topic')
  const list = existsSync(topicDir) ? readdirSync(topicDir).filter(f => f.endsWith('.json')).sort().map(f => readJson(join(topicDir, f))) : []
  const top = rows => (rows || []).slice(0, 10)
  const agg = file => (existsSync(join(dir, 'agg', file)) ? readJson(join(dir, 'agg', file)) : null)
  const leaders = agg('leaders.json')
  const topics = {
    generated_at: radar.manifest.generated_at,
    topics: list.filter(t => kinds.has(t.id)).map(t => ({
      id: t.id, kind: kinds.get(t.id), zh: named.get(t.id).zh, en: named.get(t.id).en, papers: t.papers,
      weeks: t.weeks, counts: t.counts, keywords: top(t.keywords), institutions: top(t.institutions),
      authors: top(t.authors), representative: t.representative || [],
    })),
    rising: agg('rising.json'),
    leaders: leaders && Object.fromEntries(['30d', '90d'].filter(k => leaders.periods?.[k]).map(k => [k, {
      since: leaders.periods[k].since, papers: leaders.periods[k].papers,
      institutions: top(leaders.periods[k].institutions).map(({ name, name_en, country, n }) => ({ name, name_en, country, n })),
      authors: top(leaders.periods[k].authors).map(({ name, institution, institution_en, n }) => ({ name, institution, institution_en, n })),
    }])),
  }
  // One int8 row per paper, as the site ships them: vector ~ int8 * scale.
  const dim = radar.manifest.embedding?.dimension || 0
  const ids = [...radar.vectors.keys()]
  const bytes = new Int8Array(ids.length * dim)
  const scales = ids.map((id, row) => {
    const v = radar.vectors.get(id)
    let max = 0
    for (let k = 0; k < dim; k += 1) max = Math.max(max, Math.abs(v[k]))
    const scale = max / 127 || 1
    for (let k = 0; k < dim; k += 1) bytes[row * dim + k] = Math.round(v[k] / scale)
    return Number(scale.toPrecision(6))
  })
  const vectors = ids.length ? {
    model: radar.manifest.embedding.model, dimension: dim, ids, scales,
    data: Buffer.from(bytes.buffer).toString('base64'),
  } : null
  return { taxonomy, topics, vectors, experiments: loadExperiments() }
}

// The numbers the agent page leads with, all counted from the records the MCP server
// serves, so they are what an AI connected to it can reach:
//   words        Chinese characters plus Latin words in the records' text
//   researchers  distinct author names in papers and conference programs
//   institutions distinct paper affiliations, normalised (case, "the", brackets)
//   scanned      arXiv papers the radar screened to pick its own
//   collected    news reports gathered over the weeks the news data covers
//   aiPapers     radar papers on an AI conference's accepted list (as on the home page)
const SKIP = new Set(['id', 'url', 'radar_url', 'code_urls', 'week_url', 'date', 'meeting_date'])
const FINANCE_FIRST = ['afa', 'efa', 'wfa', 'cicf']
function countWords(value) {
  if (typeof value === 'string') return (value.match(/[一-鿿]/g)?.length || 0) + (value.match(/[A-Za-z][A-Za-z'-]*/g)?.length || 0)
  if (Array.isArray(value)) return value.reduce((n, v) => n + countWords(v), 0)
  if (value && typeof value === 'object') return Object.entries(value).reduce((n, [k, v]) => n + (SKIP.has(k) ? 0 : countWords(v)), 0)
  return 0
}
const institution = name => name.replace(/\\[a-z]+\d*/gi, '').replace(/\(.*?\)/g, '').toLowerCase()
  .trim().replace(/^the /, '').replace(/[,.;]+$/, '').replace(/\s+/g, ' ')
export function reach(data, { scanned = 0, weeks = [], accepted = { count: 0, venues: [] } } = {}) {
  const records = name => data[name]?.records || []
  const people = new Set(), places = new Set(), conferences = new Map()
  for (const p of records('papers')) {
    for (const a of p.authors || []) people.add(a.trim().toLowerCase())
    for (const f of p.affiliations || []) { const name = institution(f); if (name.length > 3) places.add(name) }
  }
  for (const m of records('meetings')) {
    conferences.set(m.conference, (conferences.get(m.conference) || 0) + 1)
    for (const a of (m.authors_display || '').replace(/\s*(等|et al\.?)$/, '').split(/,\s*/)) if (a.trim()) people.add(a.trim().toLowerCase())
  }
  people.delete('')
  const rank = id => (FINANCE_FIRST.includes(id) ? FINANCE_FIRST.indexOf(id) : FINANCE_FIRST.length)
  return {
    words: Object.values(data).reduce((n, d) => n + countWords(d.records), 0),
    researchers: people.size, institutions: places.size, scanned,
    papers: records('papers').length, reports: records('reports').length,
    brokers: new Set(records('reports').map(r => r.broker).filter(Boolean)).size,
    meetings: records('meetings').length,
    financeVenues: [...conferences].sort((a, b) => rank(a[0]) - rank(b[0]) || b[1] - a[1]).map(([id]) => id.toUpperCase()).slice(0, 3),
    aiPapers: accepted.count, aiVenues: accepted.venues.slice(0, 3).map(v => v.name.replace(/^ACM /, '')),
    collected: weeks.reduce((n, w) => n + (w.collected || 0), 0),
    sources: Math.max(0, ...weeks.map(w => w.sources_total || 0)),
  }
}
