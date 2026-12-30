// Generate the Agent page's initial search and the v1 export from the same
// public records. The data loaders filter hidden news and unpublished papers.
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { reportCatalog, overseasCatalog, opensourceCatalog } from '../../docs/.vitepress/theme/library.data.js'
import { NEWS_LIVE } from '../../docs/.vitepress/theme/components/news/newsText.mjs'
import { checkIndustry } from '../../docs/.vitepress/theme/components/industry/check.mjs'
import { loadRadar, DATA_DIR } from './paper_pages.mjs'
import { loadExperiments } from './experiments.mjs'
import { loadNews } from './news_pages.mjs'
import { ROOT } from './lib.mjs'
import { currentAuthors, libraryPageFinder } from './paper_library.mjs'
import { reproList } from './library_repro.mjs'
import { loadCapital } from './capital.mjs'
import { loadRegulation } from './regulation.mjs'
import { loadEvents } from './events.mjs'
import { loadAtlas } from './atlas.mjs'
import { loadRegistry, publishedPages, isPublished, effectiveStatus } from './registry.mjs'
import { loadStudy, studyKey, agentStudy, studyUniverses, studyCode } from './arxiv_study.mjs'
import { paperDataset, meetingDataset, reportDataset, newsDataset, SITE } from './public_data.mjs'
import {
  journalDataset, libraryPaperDataset, csPaperDataset, scholarDataset, scholarPaperDataset, overseasDataset, capitalDataset,
  regulationDataset, eventDataset, industryDataset, replicationDataset, openSourceDataset, resourceDataset, milestoneDataset,
} from './public_sections.mjs'

const dataFile = (...path) => join(ROOT, 'data', ...path)
// study.json is large and the build asks for it twice (the papers here, publicStudies below): read it once.
let studyMemo = null
const allStudies = () => (studyMemo ??= loadStudy())
const studyOf = (studies, id) => studies.get(id) || studies.get(studyKey(id))

/**
 * A conference paper the site lists without radar notes, read in full all the same (study_cs.json):
 * the markets and pools of its data and the code it gives, like a radar row. A paper on the radar
 * gets them from its radar record instead.
 */
export function withListedStudies(dataset, studies = allStudies()) {
  return {
    ...dataset,
    records: dataset.records.map(r => {
      if (r.radar_id) return r
      const entry = studyOf(studies, r.id)
      return entry ? { ...r, has_study: true, universes: studyUniverses(entry), code: studyCode(entry) } : { ...r, has_study: false }
    }),
  }
}

/**
 * A list row says whether the site has read the paper's full text and, when it has, the markets
 * and asset pools of its data, so an AI answering "which universe" need not open every paper.
 */
export function withStudies(dataset, studies = allStudies()) {
  if (!dataset) return dataset
  return { ...dataset, records: dataset.records.map(p => {
    const entry = studyOf(studies, p.id)
    // study_code: the full text links the authors' code where the abstract may not (12-29), so every list's has_code can say so.
    return { ...p, has_study: Boolean(entry), ...(entry && { universes: studyUniverses(entry) }), ...(entry?.code?.links?.length && { study_code: true }) }
  }) }
}
const json = (...path) => (existsSync(dataFile(...path)) ? JSON.parse(readFileSync(dataFile(...path), 'utf8')) : null)

/**
 * Every dataset the Agent serves, in the order list_datasets and search_research go through them:
 * name -> how this build makes it from the files its pages are built from, or null when the build
 * has none of them (a release that was not restored). Keep the names in step with `datasets` in
 * docs/.vitepress/theme/components/agent/research.mjs; agent-coverage.test.mjs checks both.
 */
export const DATASET_BUILDERS = {
  papers: ({ origin }) => { const radar = loadRadar(); return radar && withStudies(paperDataset(radar.manifest, radar.papers, origin)) },
  meetings: ({ origin }) => {
    const file = fileURLToPath(new URL('../../docs/public/library-data/conferences.json', import.meta.url))
    const meetings = existsSync(file) && JSON.parse(readFileSync(file, 'utf8'))
    return meetings?.generated ? meetingDataset(meetings, origin) : null
  },
  reports: ({ builtAt, origin, reports }) => reportDataset(reports, builtAt, origin),
  news: ({ origin }) => { const news = NEWS_LIVE && loadNews(); return news ? newsDataset(news, origin) : null },
  journal_papers: ({ origin }) => {
    const site = json('journals', 'site.json')
    return site && journalDataset(site, json('journals', 'detail.json') || {}, origin)
  },
  library_papers: ({ origin }, done) => {
    const library = json('papers', 'papers.json')
    return library && libraryPaperDataset(library, new Set((done.papers?.records || []).map(p => p.id)), origin, currentAuthors())
  },
  cs_conference_papers: ({ origin }) => {
    const cs = json('research', 'cs-conferences.json')
    if (!cs) return null
    const dataset = csPaperDataset(cs, libraryPageFinder(json('papers', 'papers.json')?.papers || []), origin)
    return withListedStudies(dataset)
  },
  scholars: ({ origin }) => { const data = json('research', 'scholars.json'); return data && scholarDataset(data, origin) },
  scholar_papers: ({ origin }) => { const data = json('research', 'scholar-works.json'); return data && scholarPaperDataset(data, origin) },
  overseas_research: ({ origin }) => {
    const links = overseasCatalog()
    return overseasDataset(json('overseas', 'site.json') || { sources: [], items: [] }, links, origin)
  },
  capital_deals: ({ origin }) => { const cap = loadCapital(); return cap.checked ? capitalDataset(cap, origin) : null },
  regulation: ({ origin }) => { const reg = loadRegulation(); return reg.checked ? regulationDataset(reg, origin) : null },
  events: ({ origin }) => { const ev = loadEvents(); return ev.checked ? eventDataset(ev, origin) : null },
  industry: ({ origin }) => { const data = json('industry', 'industry.json'); return data && industryDataset(checkIndustry(data), origin) },
  replication_code: ({ origin, reports }) => replicationDataset(reproList(), reports, origin),
  open_source: ({ origin }) => openSourceDataset(opensourceCatalog(), origin),
  resources: ({ origin }) => {
    const registry = loadRegistry()
    return resourceDataset(registry, { published: publishedPages(registry), isPublished, effectiveStatus }, origin)
  },
  atlas_milestones: ({ origin }) => { const atlas = loadAtlas(); return atlas && milestoneDataset(atlas, origin) },
}

export function publicDatasets(builtAt, origin = SITE, { only = null } = {}) {
  const context = { builtAt, origin, reports: reportCatalog() }
  const done = {}
  try {
    for (const [name, build] of Object.entries(DATASET_BUILDERS)) {
      // `only`: a page that needs a few collections builds just those (topic pages: papers, reports, talks).
      if (only && !only.includes(name)) continue
      const data = build(context, done)
      if (!data) continue
      // A list with no date of its own (the replication list, the open-source list) is as new as this build.
      data.generated_at ||= builtAt
      done[name] = data
    }
  } finally {
    // The breakdowns are read once per call, not kept: several parts of the site build call this and
    // each holds its own copy of this module, so a kept copy each pushed the build past its memory (12-30, #199).
    studyMemo = null
  }
  return done
}

/**
 * Where each part of the site is for an AI connected to the MCP server. Every folder of data/ and
 * every section of the site (docs/<section>/ and the pages of the site's menu, sections.mjs) names
 * the datasets or reference files (`extras`, see EXTRAS in public_data.mjs) that carry it, or says
 * in `none` why it has none. agent-coverage.test.mjs fails for a folder or section missing here, and
 * for a dataset no folder or page leads to: add a new part of the site to the Agent, or say why not.
 */
export const AGENT_COVERAGE = {
  data: {
    arxiv_study: { tools: ['get_paper'], note: 'the full-text breakdowns (#171) shown on radar paper pages, arXiv (study.json) and proceedings (study_doi.json) alike: get_paper returns a paper\'s breakdown with it (publicStudies)' },
    atlas: { datasets: ['atlas_milestones', 'library_papers', 'papers'], note: 'milestones.yaml; the maps place the papers of library_papers and the radar' },
    capital: { datasets: ['capital_deals'], note: 'fx.json gives amount_usd; world.json is the map' },
    conferences: { datasets: ['meetings'], note: 'dashboard.json and sessions.json count and group the same presentations' },
    digest: { none: 'a working folder of the weekly digest pipeline; what it writes is in news' },
    'enrich-trial': { none: 'trial runs of the radar\'s enrichment, not shown on any page' },
    events: { datasets: ['events'] },
    experiments: { extras: ['experiments'] },
    export: { none: 'files exported for the data releases; the site reads the restored copies' },
    industry: { datasets: ['industry'] },
    journals: { datasets: ['journal_papers'] },
    library: { datasets: ['reports', 'replication_code', 'open_source', 'overseas_research'], note: 'arxiv_copies.json and arxiv_licenses.json are the reader\'s copies of radar papers: files, not records' },
    news: { datasets: ['news'] },
    overseas: { datasets: ['overseas_research'] },
    papers: { datasets: ['library_papers'] },
    registry: { datasets: ['resources'] },
    regulation: { datasets: ['regulation'] },
    research: { datasets: ['scholars', 'scholar_papers', 'cs_conference_papers'] },
    topics: { none: 'the research-question pages summarise radar papers (papers) by search terms; each page is also published as Markdown and JSON next to it' },
    venue_library: { none: 'accepted papers of AI conferences, used to mark radar papers as accepted (status and venue in papers); no page of its own' },
    'weekly-mail': { none: 'the weekly e-mail\'s lines about the site itself; the stories are in news' },
  },
  pages: {
    '/account/': { none: 'a signed-in reader\'s own page: their settings and answers, nothing public' },
    '/agent/': { none: 'this page explains the MCP server itself' },
    '/arxiv/': { datasets: ['papers'], extras: ['taxonomy', 'topics', 'vectors', 'experiments'] },
    '/atlas/': { datasets: ['atlas_milestones', 'library_papers', 'papers'] },
    '/capital/': { datasets: ['capital_deals'] },
    '/events/': { datasets: ['events'] },
    '/industry/': { datasets: ['industry'] },
    '/library/': { datasets: ['reports', 'replication_code'] },
    '/library/code': { datasets: ['replication_code'], note: 'the code itself is not served, only the strategy, its reports and this page\'s link' },
    '/library/conferences': { datasets: ['meetings', 'cs_conference_papers'] },
    '/library/opensource': { datasets: ['open_source'] },
    '/library/overseas': { datasets: ['overseas_research'] },
    '/library/papers': { datasets: ['journal_papers'] },
    '/library/read': { datasets: ['reports', 'papers'], note: 'the reader shows the documents themselves; the Agent has their titles and links, not their text' },
    '/library/reports': { none: 'an old address that forwards to /library/' },
    '/library/scholars': { datasets: ['scholars', 'scholar_papers'] },
    '/library/session': { datasets: ['meetings'], note: 'one conference session at a time' },
    '/news/': { datasets: ['news'] },
    '/open/': { none: 'an overview that links to the open-source list, the code, the tutorials and the method notes' },
    '/paper/': { datasets: ['library_papers'] },
    '/regulation/': { datasets: ['regulation'] },
    '/research/': { none: 'an overview that links to the research collections' },
    '/resources/': { datasets: ['resources'], note: 'the method notes there are articles, not records' },
    '/subscribe/': { none: 'the subscription form' },
    '/tutorials/': { none: 'lectures: prose, code and notebooks to read in full on the site' },
    '/weekly/': { datasets: ['news'], note: 'each weekly digest is made of the news stories of its week' },
    '/wiki/': { none: 'not built into the site (srcExclude)' },
  },
}

const readJson = file => JSON.parse(readFileSync(file, 'utf8'))

/**
 * { paper id: breakdown } for the published radar papers whose full text the site has read, the same
 * breakdowns their pages show (arxiv_study.mjs). null without the papers or the study files.
 */
export function publicStudies(papers, studies = allStudies()) {
  if (!papers?.records?.length || !studies.size) return null
  const found = {}
  for (const { id } of papers.records) {
    const entry = studyOf(studies, id)
    if (entry) found[id] = agentStudy(entry)
  }
  return Object.keys(found).length ? found : null
}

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
// Links, ids and dates are not text: the newer collections' page links and source links included.
const SKIP = new Set(['id', 'url', 'radar_url', 'code_urls', 'week_url', 'date', 'meeting_date', 'site_url', 'code_url', 'homepage', 'site',
  'doi', 'checked_against', 'call_for_papers', 'registration', 'more', 'huggingface', 'code', 'similar', 'news_id', 'builds_on'])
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
    journals: records('journal_papers').length, journalsRead: records('journal_papers').filter(r => r.full_text).length,
    brokers: new Set(records('reports').map(r => r.broker).filter(Boolean)).size,
    meetings: records('meetings').length,
    financeVenues: [...conferences].sort((a, b) => rank(a[0]) - rank(b[0]) || b[1] - a[1]).map(([id]) => id.toUpperCase()).slice(0, 3),
    aiPapers: accepted.count, aiVenues: accepted.venues.slice(0, 3).map(v => v.name.replace(/^ACM /, '')),
    collected: weeks.reduce((n, w) => n + (w.collected || 0), 0),
    sources: Math.max(0, ...weeks.map(w => w.sources_total || 0)),
  }
}
