import { z } from 'zod'
import { randomBytes } from 'node:crypto'
import { datasets, undatedDatasets, recordDate, matchesRecord, matches, compile, nearest, searchText, contains, during, fold, page, searchRecords, glossary } from '../docs/.vitepress/theme/components/agent/research.mjs'
import { sources, statuses, VERSION, SITE } from '../scripts/site/public_data.mjs'
import { paperPasses, brief, scope, NOT_COLLECTED, screenedConferences, venueNames, teach, vectorTable, neighbours, overlap, discover, codeLink, round, topicList, topicDigest, once } from './core.mjs'
import { searchJournals, journalRow, journalPaper, journalCoverage, journalGaps, PARTS, STEPS } from './journals.mjs'

const text = z.string().trim().min(1).max(160)
const STUDY_PARTS = ['question', 'task', 'data', 'parts', 'contributions', 'limitations', 'baselines', 'metrics', 'results', 'ablations', 'setup', 'code', 'llm', 'backtest']
// Code as the site read it in the full text: a link the paper gives, or the paper saying nothing.
// The same reading as studyCode in scripts/site/arxiv_study.mjs, kept here so the service needs none of the site's page code.
const codeOf = study => {
  if (!study) return null
  const { links = [], data_links: data = [], third_party: others = [] } = study.code || {}
  return {
    status: links.length ? "authors' code linked in the paper" : study.code?.on_request ? 'paper says the code is available on request' : study.code?.public === false ? 'paper says not released' : "no link to the authors' code in the paper",
    ...(links.length && { links: links.slice(0, 3) }),
    ...(data.length && { data_links: data.slice(0, 3) }),
    ...(others.length && { third_party: others.slice(0, 3), third_party_note: "Code or data by others that the paper uses, not the authors' implementation." }),
  }
}
const recordId = z.string().trim().min(1).max(512)
export const MAX_QUESTION = 4000
// Lets the site relate the calls of one research task in its usage statistics.
// Nothing else depends on it; a client may leave it out.
const trace = {
  task_id: z.string().regex(/^[A-Za-z0-9_-]{6,64}$/).optional()
    .describe('Optional. The task_id an earlier discover_papers call of the same research task returned.'),
}
const common = {
  q: text.optional().describe('Whitespace-separated terms, Chinese or English. A term also matches its translation (因子挖掘 = alpha mining). Every term must match; if no record has them all, the nearest ones are returned and marked relaxed.'),
  from: z.iso.date().optional().describe('First date, inclusive (YYYY-MM-DD)'),
  to: z.iso.date().optional().describe('Last date, inclusive (YYYY-MM-DD)'),
}
// AI clients often ask for 25 or 50 rows at once. Refusing costs them a call, and some give
// the collection up, so a larger number is accepted and cut to the tool's cap, with a note saying so.
const CAP = 20
const limit = (fallback, what = 'Rows to return', cap = CAP) => z.number().int().min(1).max(1000).default(fallback)
  .describe(what + ', at most ' + cap + ' per call. A larger number is cut to ' + cap + '; page with offset where the tool has one.')
const paging = {
  limit: limit(5),
  offset: z.number().int().nonnegative().default(0),
}
const filters = {
  ...common,
  source: z.enum(sources).optional().describe('One of the paper’s sources. Workshops count as conference.'),
  status: z.enum(statuses).optional().describe('Radar status. Acceptance alone does not imply publication.'),
  author: text.optional(),
  venue: text.optional().describe('Venue name, e.g. KDD or NeurIPS; several separated by commas match any of them. Whole words: ACL does not match NAACL.'),
  year_from: z.number().int().min(1990).max(2100).optional().describe('Earliest venue year, e.g. 2025 for KDD 2025 and later. Papers without a venue (arXiv preprints) are left out.'),
  year_to: z.number().int().min(1990).max(2100).optional().describe('Latest venue year. Papers without a venue are left out.'),
  affiliation: text.optional().describe('Institution name substring, as the paper wrote it'),
  domain: text.optional().describe('Exact finance domain ID from list_datasets'),
  method: text.optional().describe('Exact method ID from list_datasets'),
  task: text.optional().describe('Exact task ID from list_datasets, e.g. signal-mining'),
  market: text.optional().describe('Exact data market ID from list_datasets, e.g. a-share, us, crypto'),
  paper_type: text.optional().describe('Exact paper type ID from list_datasets, e.g. benchmark, survey'),
  has_code: z.boolean().optional().describe('True keeps papers whose authors wrote a code or model link'),
  universe: text.optional().describe('Stock pool or asset universe the paper\'s data uses, any of (comma-separated), e.g. CSI 1000, 沪深300, S&P 500. Only papers whose full text the site has read (has_study) can match.'),
  core: z.boolean().optional().describe('True selects relevance level 3'),
}
const many = z.array(text).min(1).max(8).optional()
// Enough to put an accepted paper ahead of a preprint that matches as well, not ahead of a better match.
const ACCEPTED_BONUS = 0.1

function metadata(name, data) {
  return { version: VERSION, dataset: name, generated_at: data.generated_at, source_url: data.source, count: data.records.length }
}

function papers(data, args) {
  return data.records.filter(p => paperPasses(p, args) && matches(args.q, searchText('papers', p)))
}

// One paper the radar has twice (its arXiv record and its proceedings record) is one row.
const titleKey = title => fold(title || '').replace(/[^a-z0-9\u3400-\u9fff]+/g, '')
const accepted = p => p.status === 'accepted' || p.status === 'published'
// The record a merged row shows: the venue's own, then the one the site read in full, then one with code.
const keep = p => (accepted(p) && p.venue?.official ? 4 : 0) + (p.has_study ? 2 : 0) + (p.code_urls?.length ? 1 : 0)
const people = p => new Set((p.authors || []).map(a => fold(a).replace(/[^a-z\u3400-\u9fff]+/g, '')).filter(Boolean))
/**
 * Rows in order, each paper once: the same title with an author in common is one paper. The first
 * row of it stays in place, showing the best record of it; the other IDs go to `same`.
 */
export function samePaper(rows, paperOf = r => r) {
  const groups = []
  const byTitle = new Map()
  for (const row of rows) {
    const p = paperOf(row)
    const key = titleKey(p.title)
    const names = people(p)
    const group = key && (byTitle.get(key) || []).find(g => [...people(paperOf(g[0]))].some(n => names.has(n)))
    if (group) { group.push(row); continue }
    const fresh = [row]
    groups.push(fresh)
    if (key) byTitle.set(key, [...(byTitle.get(key) || []), fresh])
  }
  return groups.map(group => {
    if (group.length === 1) return { row: group[0], same: [] }
    const best = group.reduce((a, b) => (keep(paperOf(b)) > keep(paperOf(a)) ? b : a))
    return { row: group[0], best, same: group.filter(r => r !== best).map(r => paperOf(r).id) }
  })
}

/**
 * The conference papers the site lists but has not put on the radar, as papers discover() can
 * search: title and venue from cs_conference_papers, the site's summary from library_papers.
 * The radar's own record wins where it has the paper. [] without those collections.
 */
async function listedPapers(get, radar) {
  let cs, library = null
  try { cs = await get('cs_conference_papers') } catch { return { rows: [], screened: null } }
  try { library = await get('library_papers') } catch { /* titles only */ }
  return once(cs, 'listed:' + radar.generated_at + ':' + (library?.generated_at || ''), () => {
    const onRadar = new Map()
    for (const p of radar.records) onRadar.set(titleKey(p.title), [...(onRadar.get(titleKey(p.title)) || []), people(p)])
    const radarHas = r => (onRadar.get(titleKey(r.title)) || []).some(names => [...people(r)].some(n => names.has(n)))
    const pages = new Map((library?.records || []).filter(r => r.site_url).map(r => [r.site_url, r]))
    const rows = cs.records.filter(r => r.ai_finance !== 'no' && !r.radar_id && !radarHas(r)).map(r => {
      const lib = r.site_url ? pages.get(r.site_url) : null
      return {
        dataset: 'cs_conference_papers', id: r.id, title: r.title, title_zh: lib?.title_zh || null, date: null, authors: r.authors || [],
        sources: ['conference'], status: 'accepted', venue: { name: r.venue?.name, kind: 'conference', year: r.year, official: true },
        track: r.track, url: r.url, site_url: r.site_url, library_id: lib?.id || null, ai_finance: r.ai_finance, checked: r.checked,
        summary: lib?.summary || null, core: false, paper_type: null, domains: [], methods: [], keywords: [], tasks: [], markets: [], terms: [],
        affiliations: [], code_urls: [],
        has_study: Boolean(r.has_study), ...(r.universes && { universes: r.universes }), ...(r.code && { code: r.code }),
      }
    })
    return { rows, screened: screenedConferences(cs) }
  })
}
const listedBrief = p => ({
  dataset: p.dataset, id: p.id, title: p.title, title_zh: p.title_zh, authors: p.authors, venue: { name: p.venue.name, year: p.venue.year },
  track: p.track, url: p.url, site_url: p.site_url, library_id: p.library_id, ai_finance: p.ai_finance, checked: p.checked, summary: p.summary,
  on_radar: false, has_study: p.has_study, ...(p.universes && { universes: p.universes }), ...(p.code && { code: p.code }),
})

// A venue's series without its year: "KDD 2025" -> KDD. The screened conferences go by their own names.
function seriesOf(name, known) {
  if (!name) return null
  const plain = known.find(k => venueNames(k).every(n => new RegExp('(^|[^a-z0-9])' + n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '($|[^a-z0-9])').test(fold(name))))
  return plain || name.replace(/\s*\b(19|20)\d{2}\b.*$/, '').trim() || name
}
/** How many of all the matches each venue and year has, so a roundup can be checked against the pages read. */
function byVenueYear(papers, known) {
  const counts = new Map()
  for (const p of papers) {
    const key = JSON.stringify([seriesOf(p.venue?.name, known), Number.isInteger(p.venue?.year) ? p.venue.year : null])
    counts.set(key, (counts.get(key) || 0) + 1)
  }
  return [...counts].map(([key, papers]) => { const [venue, year] = JSON.parse(key); return { venue, year, papers } })
    .sort((a, b) => (b.year ?? 0) - (a.year ?? 0) || String(a.venue ?? '~').localeCompare(String(b.venue ?? '~')))
}

function aggregate(rows, field) {
  const counts = new Map()
  for (const p of rows) {
    const values = { source: p.sources, status: [p.status], month: [p.date.slice(0, 7)], method: p.methods, domain: p.domains,
      task: p.tasks || [], market: p.markets || [], paper_type: p.paper_type ? [p.paper_type] : [] }[field]
    for (const value of new Set(values.length ? values : ['unknown'])) counts.set(value, (counts.get(value) || 0) + 1)
  }
  return {
    total: rows.length, group_by: field, overlapping_groups: ['source', 'method', 'domain', 'task', 'market'].includes(field),
    groups: [...counts].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count || a.value.localeCompare(b.value)),
  }
}

async function forEachDataset(get, names, format) {
  const groups = await Promise.all(names.map(async name => {
    let data
    try { data = await get(name) } catch (error) { return { dataset: name, unavailable: error.message } }
    return { ...metadata(name, data), ...format(name, data.records) }
  }))
  if (groups.every(g => g.unavailable)) throw new Error(groups.map(g => g.unavailable).join('. '))
  return { partial: groups.some(g => g.unavailable), datasets: groups }
}

function describe(name, records) {
  const distinct = field => [...new Set(records.flatMap(r => r[field]).filter(Boolean))].sort()
  const dated = records.map(r => recordDate(name, r)).filter(Boolean).sort()
  const range = { first_date: dated[0] || null, last_date: dated.at(-1) || null, undated: records.length - dated.length }
  switch (name) {
    case 'papers': return {
      ...range, sources: distinct('sources'), statuses: distinct('status'), domains: distinct('domains'), methods: distinct('methods'),
      tasks: distinct('tasks'), markets: distinct('markets'), paper_types: distinct('paper_type'),
      with_code_link: records.filter(r => r.code_urls?.length).length,
      scope: 'The daily radar: AI x finance papers the site selected, not all of arXiv. discover_papers also lists the papers of the conferences the site screened in full (cs_conference_papers), so conference questions are answered from both.',
    }
    case 'meetings': return { ...range, conferences: distinct('conference') }
    case 'reports': return { ...range, brokers: distinct('broker'), with_code: records.filter(r => r.code_urls.length).length }
    case 'news': return { ...range, kinds: distinct('kind') }
    case 'journal_papers': return {
      ...range, ...journalCoverage(records), what: 'Papers in top finance and economics journals, international ones from the last year and Chinese ones since October 2023, with the site\'s own summary. Some are tagged and have a line on their data and theory; the papers read in full also have the sample, variables, data sources, theories, hypotheses, contributions and each step of the analysis. Abstracts are not included: follow url.',
      next: 'search_journal_papers to search by data source, variable, identification method or theory; get_journal_paper for one paper\'s structured notes.',
    }
    case 'library_papers': return { ...range, ...counted(records, 'venue.id', 'kind'), years: span(records.map(r => r.year)),
      on_research_map: records.filter(r => r.on_research_map).length, citations_from: records[0]?.citations_from || null,
      what: 'AI x finance papers at AI conferences and finance journals and meetings that have a page on the site (/paper/...), with the site\'s summary, citation count and where they sit on the research map. Not the radar\'s papers.' }
    case 'cs_conference_papers': return { ...range, ...counted(records, 'venue.id', 'ai_finance', 'track'), years: span(records.map(r => r.year)),
      what: 'Finance papers on the accepted lists of computer-science conferences. ai_finance: yes, no (read and found not to be about AI x finance) or pending (not read yet).' }
    case 'scholars': return { ...range, ...counted(records, 'field', 'programs', 'role'), finance: records.filter(r => r.finance).length,
      ai_finance: records.filter(r => r.ai_finance).length, institutions: new Set(records.map(r => r.institution).filter(Boolean)).size,
      what: 'NBER researchers in finance and scholars who work on AI x finance, with their institution and how many of their papers the site lists. Their papers are in scholar_papers.' }
    case 'scholar_papers': return { ...range, ...counted(records, 'kind'), finance: records.filter(r => r.finance).length, ai_finance: records.filter(r => r.ai_finance).length,
      what: 'The working papers and preprints the scholar directory lists under each scholar (scholars gives the IDs). Dates may be a month.' }
    case 'overseas_research': return { ...range, ...counted(records, 'institution.id', 'kind'),
      what: 'Articles, white papers and outlooks from overseas investment and research institutions, with a Chinese title and the site\'s summary; kind institution is the institution\'s own research page.' }
    case 'capital_deals': return { ...range, ...counted(records, 'type.id', 'company.region.id', 'company.business.id', 'stage.id', 'source_level.id'),
      with_amount: records.filter(r => r.amount != null).length,
      what: 'Funding rounds, acquisitions, IPOs and AI funds of AI x finance companies, each checked against its source (checked). Amounts are in the announced currency; amount_usd converts at the month\'s rate.' }
    case 'regulation': return { ...range, ...counted(records, 'region.id', 'issuer.id', 'type.id', 'status.id', 'topic.id'),
      what: 'Original texts of AI rules, guidance, standards and consultations for finance, each with the issuer\'s link and the date it was checked.' }
    case 'events': return { ...range, ...counted(records, 'field.id', 'type.id'),
      what: 'Conferences, calls for papers and competitions with their deadlines and dates, checked against the organisers\' pages. A date marked estimate is from last year\'s; date is when the event is held.' }
    case 'industry': return { ...range, ...counted(records, 'type'),
      what: 'The industry pages: AI companies and financial firms, labs and their people, applications with the kind of evidence behind them, agentic-commerce protocols and deals.' }
    case 'replication_code': return { ...range, ...counted(records, 'section'),
      what: 'Strategies from broker reports the site has replication code for: the report, the papers and the code page. The code itself is read on the site.' }
    case 'open_source': return { ...range, ...counted(records, 'category.id'), what: 'Open-source projects for quant research the site recommends, with a line on each.' }
    case 'resources': return { ...range, ...counted(records, 'page.key'), what: 'Entries of the site\'s reviewed resource pages (data sources, backtesting frameworks and so on).' }
    case 'atlas_milestones': return { ...range, ...counted(records, 'lane', 'kind', 'sector'),
      what: 'Milestones of AI x finance the research map draws (papers, models, datasets, systems), each checked against its source. Dates are months. CC BY 4.0.' }
  }
}

const valueAt = (row, path) => path.split('.').reduce((v, key) => v?.[key], row)
/** How many records have each value of a field ('venue.id', or a list such as 'programs'). */
function counted(records, ...paths) {
  return Object.fromEntries(paths.map(path => {
    const counts = new Map()
    for (const r of records) for (const value of [].concat(valueAt(r, path) ?? [])) counts.set(value, (counts.get(value) || 0) + 1)
    return ['by_' + path.replace(/\.id$/, '').replace(/\./g, '_'), Object.fromEntries([...counts].sort((a, b) => b[1] - a[1]))]
  }))
}
const span = values => { const known = values.filter(Number.isFinite); return known.length ? [Math.min(...known), Math.max(...known)] : null }


// A breakdown with only one language: `question_zh` and `question_en` become `question`.
function oneLanguage(value, lang) {
  if (Array.isArray(value)) return value.map(v => oneLanguage(v, lang))
  if (!value || typeof value !== 'object') return value
  const out = {}
  for (const [key, v] of Object.entries(value)) {
    const split = key.match(/^(.+)_(zh|en)$/)
    if (!split) out[key] = oneLanguage(v, lang)
    else if (split[2] === lang) out[split[1]] = oneLanguage(v, lang)
  }
  return out
}

const extra = async (get, name) => (get.extra ? get.extra(name).catch(() => null) : null)

/** The taxonomy names of this snapshot, also taught to the search as translations. */
async function taxonomy(get) {
  const tx = await extra(get, 'taxonomy')
  return tx ? teach(tx) : null
}

async function vectors(get) {
  const v = await extra(get, 'vectors')
  return v ? vectorTable(v) : null
}

/** The program years the site holds of each conference series, for an empty meeting search. */
function meetingCoverage(records, args) {
  const series = new Map()
  for (const m of records) {
    const y = Number(String(m.meeting_date || '').slice(0, 4))
    if (!series.has(m.conference)) series.set(m.conference, new Set())
    if (y) series.get(m.conference).add(y)
  }
  const spans = years => {
    const out = []
    for (const y of [...years].sort((a, b) => a - b)) { const last = out.at(-1); if (last && y === last[1] + 1) last[1] = y; else out.push([y, y]) }
    return out.map(([a, b]) => a === b ? String(a) : a + '-' + b).join(', ')
  }
  const held = Object.fromEntries([...series].sort().map(([id, years]) => [id, spans(years)]))
  const wanted = args.conference && fold(args.conference)
  return { programs_held: held,
    note: (wanted && !series.has(wanted) ? 'The site holds no programs of the series ' + args.conference + '. ' : '')
      + 'programs_held lists every series and the years of its programs on the site; programs outside them were not collected. Future conferences without a published program may be in search_events.' }
}

export const tools = {
  list_datasets: {
    description: 'Inspect every collection the site has: coverage, filters, update times and provenance. AI x finance papers (radar), finance meeting programs, broker reports, news, top finance and economics journal papers with their data, variables and methods, papers at AI conferences and finance meetings, scholars and their papers, overseas institutions\' research, AI x finance funding deals, AI regulation in finance, conference and competition deadlines, the industry pages, replication code, open-source projects and the research map\'s milestones. Collections can overlap.',
    inputSchema: z.strictObject({ ...trace }),
    async run(get) {
      return {
        ...await forEachDataset(get, datasets, describe),
        citation: 'Credit the site and original sources. Summaries are machine-generated. Meeting dates are not publication dates. Reports contain metadata only. Journal papers carry the site\'s summary and notes, not the journal\'s abstract.',
      }
    },
  },
  search_research: {
    cap: 10, // per collection, and it searches all of them at once
    description: 'Search any or all collections at once by keywords and dates (list_datasets says what each holds). Each group is dated and paginated independently; pass datasets to search only some and save tokens. Use get_record with dataset and id for a full record. For journal papers by data source, variable, identification method or theory use search_journal_papers. Check partial and unavailable before reporting no results.',
    inputSchema: z.strictObject({
      ...common, ...paging,
      limit: z.number().int().min(1).max(1000).optional()
        .describe('Results per dataset: default 2 when searching every collection, 3 when you pass datasets or a report/news filter. At most 10; page with offset.'),
      datasets: z.array(z.enum(datasets)).min(1).max(datasets.length).optional(),
      broker: text.optional().describe('Broker name substring, reports only'),
      has_code: z.boolean().optional().describe('Has a replication code link, reports only'),
      kind: z.enum(['regulation', 'institution', 'product', 'capital', 'research']).optional().describe('News category'),
      provider: text.optional().describe('News provider name substring in Chinese or English'),
      official_only: z.boolean().optional().describe('Return news with an official source and prefer its link'), ...trace,
    }),
    async run(get, args) {
      const reports = args.broker || args.has_code !== undefined
      const news = args.kind || args.provider || args.official_only !== undefined
      if (reports && news) throw new Error('Use report and news filters in separate calls.')
      const only = reports ? 'reports' : news ? 'news' : null
      const names = [...new Set(args.datasets || (only ? [only] : datasets))]
      if (only && names.some(name => name !== only)) throw new Error('These filters only apply to ' + only)
      // Every collection at once is 18 groups: two rows each keeps the answer short.
      const rows = args.limit ?? (args.datasets || only ? 3 : 2)
      const absent = new Set(args.q ? compile(args.q).terms : [])
      const found = await forEachDataset(get, names, (name, records) => {
        // A term no record of any searched collection has: results then match only the other words.
        for (const term of absent) if (records.some(row => matches(term, searchText(name, row)))) absent.delete(term)
        return searchRecords(name, records, { ...args, limit: rows })
      })
      const none = found.datasets?.length && found.datasets.every(d => d.unavailable || !d.total)
      const terms = absent.size && compile(args.q).terms.length > absent.size ? [...absent] : []
      return {
        ...found,
        ...(terms.length && { terms_not_found: terms,
          warning: 'No record of the collections searched has ' + terms.map(t => '"' + t + '"').join(', ') + ': the results match only the other words, so they are not about that. Say the site has nothing on it rather than presenting these.' }),
        ...(!terms.length && !none && found.datasets.every(d => d.unavailable || !d.total || d.relaxed) && {
          warning: 'No record has all of your words together: every result matches only some of them (see relaxed in each group), so it may not be what was asked. Say the site has nothing that covers all of it before presenting partial matches.' }),
        ...(none && { not_found: NOT_COLLECTED + ' Check partial and unavailable first: a collection that did not load was not searched.' }),
      }
    },
  },
  get_record: {
    description: 'Read a single search result by exact dataset and id: every field the site has, such as public notes, replication links, all retained news sources, a deal\'s investors or an event\'s deadlines. Does not fetch document contents. A journal paper read in full is long: get_journal_paper returns only the parts and the language you need.',
    inputSchema: z.strictObject({ dataset: z.enum(datasets), id: recordId, ...trace }),
    async run(get, { dataset, id }) {
      const data = await get(dataset)
      const record = data.records.find(r => r.id === id)
      if (!record) throw new Error('Record not found in this dataset. Use search_research with the title or names. ' + NOT_COLLECTED)
      return { ...metadata(dataset, data), record }
    },
  },
  search_papers: {
    description: 'Search public FinPaperRadar papers (including archived months) by topic, author, source, status, venue and venue year. Newest radar dates first. Use get_paper for details.',
    inputSchema: z.strictObject({ ...filters, ...paging, ...trace }),
    async run(get, args) {
      const data = await get('papers')
      let rows = papers(data, args)
      const near = !rows.length && args.q
        ? nearest(data.records.filter(p => paperPasses(p, args)), args.q, p => searchText('papers', p)) : null
      const results = page(near ? near.rows : rows, args)
      if (near) results.relaxed = near.relaxed
      results.items = results.items.map(brief)
      return {
        ...metadata('papers', data), ...results,
        ...((args.venue || args.year_from || args.year_to) && { note: 'Radar papers only. For every AI x finance paper of a conference the site screened in full, also those not on the radar, use discover_papers with venue and year_from.' }),
        ...(!results.total && { scope: scope(data), not_found: NOT_COLLECTED }),
      }
    },
  },
  get_paper: {
    description: 'Look up a radar ID verbatim, e.g. nber:w34861. Returns bilingual generated points, limitations, venue evidence and original URL. '
      + 'When the site has read the paper\'s full text (most arXiv papers on the radar and some proceedings papers), `study` adds what was read from it: '
      + 'the research question, the task\'s inputs, outputs and horizon, the data sets, the parts of the method, the baselines, the metrics and how they are computed, '
      + 'the main results against the best baseline, ablations, backtest settings, contributions and limitations, each with where in the paper it is. '
      + 'Pass lang to get the breakdown in one language. `has_study` says whether there is one. Verify claims against the original.',
    inputSchema: z.strictObject({
      id: recordId,
      lang: z.enum(['zh', 'en']).optional().describe('Language of `study`: zh or en. Both when omitted, which doubles the size.'),
      parts: z.array(z.enum(STUDY_PARTS)).min(1).max(STUDY_PARTS.length).optional()
        .describe('Only these parts of `study`, e.g. ["data", "code"] for universe, split and code, ["results", "baselines"] for the numbers. All when omitted (often 30-50 KB).'),
      ...trace,
    }),
    async run(get, { id, lang, parts }) {
      const data = await get('papers')
      const paper = data.records.find(p => p.id === id)
      if (!paper) throw new Error('Paper ID not found: the site has no radar paper with this id. Use discover_papers or search_papers with the title or authors; the paper may be a conference paper the site lists without radar notes (cs_conference_papers). ' + NOT_COLLECTED)
      let study = get.study ? await get.study(id) : null
      if (study && parts) study = Object.fromEntries(Object.entries(study).filter(([key]) => parts.some(part => key === part || key.startsWith(part + '_'))))
      return { ...metadata('papers', data), paper: parts ? brief(paper) : paper, has_study: Boolean(study), ...(study && { study: lang ? oneLanguage(study, lang) : study }) }
    },
  },
  aggregate_papers: {
    description: 'Count ALL filtered radar papers, independent of pagination. Each ID counts once per group. Sources, methods and domains may overlap.',
    inputSchema: z.strictObject({ ...filters, group_by: z.enum(['source', 'status', 'month', 'domain', 'method', 'task', 'market', 'paper_type']), ...trace }),
    async run(get, args) {
      const data = await get('papers')
      return { ...metadata('papers', data), ...aggregate(papers(data, args), args.group_by) }
    },
  },
  search_meetings: {
    description: 'Search financial conference programs, including future sessions. Dates are scheduled presentations, not publication dates. Author displays may be truncated. Cite the program URL.',
    inputSchema: z.strictObject({ ...common, ...paging, conference: text.optional().describe('Exact series ID, e.g. afa or cicf'),
      session: text.optional().describe('Words in the session title, e.g. machine learning. `sessions` in the answer lists every session of the matches, so one call shows a program\'s structure.'),
      group_by: z.enum(['session']).optional().describe('session: every matching talk at once (up to 600), grouped by session, as title and authors only. Use it to read a whole program instead of paging.'), ...trace }),
    async run(get, args) {
      const data = await get('meetings')
      const rows = data.records.filter(m => matchesRecord('meetings', m, args)
        && (!args.conference || m.conference === fold(args.conference)) && contains(m.session, args.session))
      if (!rows.length) return { ...metadata('meetings', data), total: 0, items: [], coverage: meetingCoverage(data.records, args), not_found: NOT_COLLECTED }
      if (args.group_by === 'session') {
        const groups = new Map()
        for (const m of rows.slice(0, 600)) {
          const key = (m.session || '(no session)') + '\u0000' + m.meeting_date
          if (!groups.has(key)) groups.set(key, { session: m.session || null, date: m.meeting_date, talks: [] })
          groups.get(key).talks.push({ id: m.id, title: m.title, authors: m.authors_display })
        }
        return { ...metadata('meetings', data), total: rows.length, ...(rows.length > 600 && { cut: 'First 600 talks only: narrow with q, session or dates.' }),
          program_url: rows[0]?.url || null, sessions: [...groups.values()], next: 'get_record with dataset meetings and a talk id for its full record.' }
      }
      const counts = new Map()
      for (const m of rows) if (m.session) counts.set(m.session, (counts.get(m.session) || 0) + 1)
      const sessions = [...counts].map(([session, talks]) => ({ session, talks })).sort((a, b) => b.talks - a.talks || a.session.localeCompare(b.session)).slice(0, 80)
      return { ...metadata('meetings', data), ...page(rows, args), sessions, ...(counts.size > 80 && { sessions_note: counts.size + ' sessions; narrow with q or session to see the rest.' }),
        next: 'Pass session to list the talks of one session; page with offset for more talks.' }
    },
  },
  discover_papers: {
    description: 'Start here for a research question. Pass the question as the user asked it, in their language, and the search terms you derive from it. Finds the site\'s AI x finance papers by keywords in Chinese and English and by similarity to the best matches, with optional market, task, method, domain, code, venue and year filters. Returns why each paper matched. For a roundup such as "which papers at KDD, NeurIPS or ACL since 2025" pass venue and year_from: the conference papers the site lists without radar notes come too (dataset cs_conference_papers), `scope` says which conferences the site screened in full, and `by_venue_year` counts every match. When the site has read a paper\'s full text (`has_study`), `universes` gives the markets and asset pools of its data with the page. The site keeps the question and keywords to learn what researchers need (see the site\'s privacy note); leave out names, contact details and secrets.',
    inputSchema: z.strictObject({
      question: z.string().trim().min(3).max(MAX_QUESTION).describe('The research question in the user\'s own words and original language. At most ' + MAX_QUESTION + ' characters.'),
      keywords: z.array(z.string().trim().min(1).max(80)).max(12).default([]).describe('Search terms you derive from the question, most important first. English terms of art work best; add Chinese terms when the user wrote them. Always pass them when you can: without them only the words of the question are searched.'),
      universe: filters.universe,
      market: many.describe('Data market IDs, any of: a-share, hk, us, europe, crypto, fx, bond, futures-commodity, options, multi-market ... (list_datasets)'),
      task: many.describe('Task IDs, any of: forecasting, pricing, decision, signal-mining, understanding, risk-assessment, generation, simulation'),
      method: many.describe('Method IDs, any of: llm-agent, llm, rl, deep-ts, graph, generative, classic-ml, econometrics'),
      domain: many.describe('Finance domain IDs, any of: asset-pricing, trading, portfolio-risk, derivatives, credit-banking, fin-nlp, crypto-defi ...'),
      paper_type: filters.paper_type, has_code: filters.has_code, source: filters.source, status: filters.status,
      venue: filters.venue, year_from: filters.year_from, year_to: filters.year_to,
      from: common.from, to: common.to,
      limit: limit(8), offset: paging.offset, ...trace,
    }),
    async run(get, args) {
      const data = await get('papers')
      const listed = await listedPapers(get, data)
      const found = discover(data, await vectors(get), args, listed.rows)
      // Accepted papers ahead of preprints that match as well; each paper once.
      const scored = found.results.map(r => ({ ...r, score: r.score + (accepted(r.paper) ? ACCEPTED_BONUS : 0) }))
        .sort((a, b) => b.score - a.score || (b.paper.date || '').localeCompare(a.paper.date || ''))
      const merged = samePaper(scored, r => r.paper).map(({ row, best, same }) => ({
        ...row, paper: best ? best.paper : row.paper,
        matched_keywords: [...new Set([row, best].filter(Boolean).flatMap(r => r.matched_keywords))], same_paper: same,
      }))
      const result = page(merged, args)
      result.items = await Promise.all(result.items.map(async ({ paper, score, found_by, matched_keywords, same_paper }) => {
        const code = paper.has_study && get.study ? codeOf(await get.study(paper.id).catch(() => null)) : null
        return { ...(paper.dataset ? listedBrief(paper) : brief(paper)), found_by, matched_keywords, score: round(score), ...(same_paper.length && { same_paper }), ...(code && { code }) }
      }))
      const tx = await taxonomy(get)
      const unread = result.next_offset === null ? null : merged.length - result.next_offset
      return {
        ...metadata('papers', data), ...result,
        by_venue_year: byVenueYear(merged.map(r => r.paper), listed.screened?.names || []),
        ...(unread && { more: 'This page has ' + result.items.length + ' of ' + merged.length + ' matches; ' + unread + ' more follow. For a "which papers" answer read them all: call again with the same arguments and offset=' + result.next_offset + '. by_venue_year counts all ' + merged.length + '.' }),
        task_id: args.task_id || randomBytes(6).toString('hex'),
        keywords_without_any_match: found.unmatched,
        terms_read_from_question: found.understood,
        ...(args.keywords.length && found.unmatched.length === new Set(args.keywords).size && {
          warning: 'None of your keywords occurs in this collection. Any results come from single words of the question and are probably off topic: the site may not cover this. Say so instead of presenting them as an answer.', not_found: NOT_COLLECTED }),
        ...(!result.total && { not_found: NOT_COLLECTED }),
        ...(!result.total && tx && { available_filters: { market: tx.markets.map(t => t.id), task: tx.tasks.map(t => t.id), method: tx.methods.map(t => t.id), domain: tx.domains.map(t => t.id) } }),
        scope: scope(data, listed.screened, args),
        next: 'get_paper for one paper\'s notes, compare_papers to set papers side by side, related_papers to widen, get_paper_code for code links, topic_overview for the whole direction. '
          + 'A row with dataset cs_conference_papers is a conference paper the site lists without radar notes: get_record with that dataset and id, or with library_papers and its library_id for the site\'s summary.',
      }
    },
  },
  related_papers: {
    description: 'Papers on the site closest to a given paper, with what they share. Uses the site\'s title-and-abstract vectors, or shared tags when a paper has no vector.',
    inputSchema: z.strictObject({ id: recordId, limit: limit(6), has_code: filters.has_code, from: common.from, ...trace }),
    async run(get, args) {
      const data = await get('papers')
      const paper = data.records.find(p => p.id === args.id)
      if (!paper) throw new Error('Paper ID not found: the site has no radar paper with this id. Use discover_papers or search_papers with the title or authors. ' + NOT_COLLECTED)
      const table = await vectors(get)
      const pool = data.records.filter(p => paperPasses(p, { has_code: args.has_code, from: args.from }))
      return {
        ...metadata('papers', data), paper: { id: paper.id, title: paper.title },
        basis: table?.rows.has(paper.id) ? 'cosine similarity of title-and-abstract vectors (' + table.model + ')' : 'shared tags and keywords',
        items: neighbours(paper, pool, table, args.limit).map(({ paper: other, similarity }) => ({ ...brief(other), similarity: round(similarity), shares: overlap(paper, other) })),
        scope: scope(data),
      }
    },
  },
  get_paper_code: {
    description: 'Code, model and dataset links of up to 10 papers. Only links the authors themselves wrote in the abstract or arXiv comment; nobody has checked that the code runs, and community reproductions are not tracked. For a paper without a link, lists the closest papers that have one.',
    inputSchema: z.strictObject({ ids: z.array(recordId).min(1).max(10), ...trace }),
    async run(get, args) {
      const data = await get('papers')
      const table = await vectors(get)
      const withCode = data.records.filter(p => p.code_urls?.length)
      return {
        ...metadata('papers', data),
        papers: [...new Set(args.ids)].map(id => {
          const paper = data.records.find(p => p.id === id)
          if (!paper) return { id, found: false }
          const links = (paper.code_urls || []).map(codeLink)
          return {
            id, found: true, title: paper.title, url: paper.url, links,
            says_code_is_released: paper.code_stated,
            ...(!links.length && { closest_papers_with_code: neighbours(paper, withCode, table, 3).map(({ paper: other, similarity }) => ({
              id: other.id, title: other.title, similarity: round(similarity), code_urls: other.code_urls })) }),
          }
        }),
        community_reproductions: 'not tracked',
      }
    },
  },
  topic_overview: {
    description: 'The site\'s digest of one research direction (a finance domain or a method): how many papers and the weekly trend, frequent keywords, institutions and authors, representative and latest papers, papers with code, split by market, task and status, plus broker reports and upcoming conference talks that mention it. Without a topic, lists the directions.',
    inputSchema: z.strictObject({ topic: text.optional().describe('Domain or method ID, e.g. asset-pricing, llm-agent, rl. Omit to list all.'), ...trace }),
    async run(get, args) {
      const data = await get('papers')
      const digest = await extra(get, 'topics')
      const tx = await taxonomy(get)
      if (!args.topic) {
        return { ...metadata('papers', data), topics: topicList(data, digest, tx),
          ...(digest?.rising && { rising_this_week: digest.rising.lists }), ...(digest?.leaders && { most_active: digest.leaders }) }
      }
      const other = name => get(name).catch(() => null)
      const found = topicDigest(data, { digest, tx, reports: await other('reports'), meetings: await other('meetings') }, args.topic)
      if (!found) throw new Error('Unknown topic. Topics are finance domain or method IDs: ' + (tx ? [...tx.domains, ...tx.methods].map(t => t.id).join(', ') : 'call topic_overview without a topic to list them') + '.')
      return { ...metadata('papers', data), ...found }
    },
  },
  compare_papers: {
    description: 'Set 2 to 8 papers side by side: type, task, market, method, venue status, code links, the site\'s notes on problem, method, result and limitation, and, where the site has read the full paper, the experiment conditions (universe, data frequency, train and test periods, baselines, metrics, transaction costs, out-of-sample tests) with where in the paper each was found. A null field means the paper or the site does not say: report it as not stated, never fill it in.',
    inputSchema: z.strictObject({ ids: z.array(recordId).min(2).max(8), ...trace }),
    async run(get, args) {
      const data = await get('papers')
      const experiments = (await extra(get, 'experiments'))?.papers || {}
      const ids = [...new Set(args.ids)]
      const found = ids.map(id => data.records.find(p => p.id === id)).filter(Boolean)
      const studies = new Map(await Promise.all(found.map(async p => [p.id, get.study ? await get.study(p.id).catch(() => null) : null])))
      if (found.length < 2) throw new Error('Fewer than two of these IDs are in the public snapshot. Use discover_papers or search_papers first.')
      const all = key => found.map(p => [].concat(p[key] ?? []))
      const inAll = key => all(key).reduce((a, b) => a.filter(x => b.includes(x)))
      return {
        ...metadata('papers', data),
        not_found: ids.filter(id => !found.some(p => p.id === id)),
        shared_by_all: { tasks: inAll('tasks'), markets: inAll('markets'), methods: inAll('methods'), domains: inAll('domains') },
        papers: found.map(p => {
          const read = experiments[p.id]
          const study = studies.get(p.id)
          return {
            id: p.id, title: p.title, date: p.date, url: p.url, status: p.status, venue: p.venue,
            paper_type: p.paper_type, tasks: p.tasks, markets: p.markets, methods: p.methods, domains: p.domains,
            code_urls: p.code_urls, notes: p.points,
            // Read from the full paper, each value with the page, section or table it was found in.
            experiment: read ? {
              conditions: read.fields, not_stated_in_paper: Object.keys(read.fields).filter(name => read.fields[name] === null),
              code_status: read.code_status, text_read: read.source, extracted_by: read.extracted_by, human_review: read.review,
            } : null,
            ...(!read && study && { experiment: {
              data: (study.data || []).map(d => ({ name: d.name, market: d.market_en, assets: d.assets_en, split: d.split_en, frequency: d.frequency, period: d.period, where: d.where })),
              setup: study.setup_en || null, backtest: study.backtest ?? null, baselines: study.baselines ?? null, code: codeOf(study),
              source: 'the site\'s reading of the full text; get_paper with parts ["results","metrics"] gives the numbers with their sections' } }),
            ...(!read && !study && { experiment_note: 'The site has not read this paper\'s full text yet. Universe, periods, baselines, costs and out-of-sample tests are unknown here: read the paper, do not infer them from the notes.' }),
          }
        }),
        experiment_fields: (await extra(get, 'experiments'))?.fields || null,
        rules: 'Notes come from abstracts and are machine-written. A null condition is NOT STATED IN THE PAPER: say so, do not infer a universe, period, cost assumption or result. Numbers from different papers are rarely comparable (different data, periods and costs); say what differs before ranking them. Verify against the papers.',
      }
    },
  },
  whats_new: {
    description: 'What the site has dated on or after a day, per collection: papers (publication date), broker reports, news, journal papers, overseas research, deals, regulation, events and more, and conference talks (scheduled date, so future talks count). Lists without dates (scholars, code, open source) are left out unless named in datasets. Optional paper filters. Use it to catch up since a last visit.',
    inputSchema: z.strictObject({
      since: z.iso.date().describe('First date, inclusive (YYYY-MM-DD)'),
      datasets: z.array(z.enum(datasets)).min(1).max(datasets.length).optional(),
      domain: filters.domain, method: filters.method, task: filters.task, market: filters.market, has_code: filters.has_code,
      limit: z.number().int().min(1).max(1000).optional()
        .describe('Newest items per collection: default 3 for every dated collection, 5 when you pass datasets or a paper filter. At most ' + CAP + '.'), ...trace,
    }),
    async run(get, args) {
      const paperOnly = args.domain || args.method || args.task || args.market || args.has_code !== undefined
      args = { ...args, limit: args.limit ?? (args.datasets || paperOnly ? 5 : 3) }
      const names = [...new Set(args.datasets || (paperOnly ? ['papers'] : datasets.filter(name => !undatedDatasets.includes(name))))]
      if (paperOnly && names.some(name => name !== 'papers')) throw new Error('These filters only apply to papers')
      const result = await forEachDataset(get, names, (name, rows) => {
        if (name !== 'papers') return searchRecords(name, rows, { from: args.since, offset: 0, limit: args.limit })
        const found = page(rows.filter(p => paperPasses(p, { ...args, from: args.since })), { offset: 0, limit: args.limit })
        found.items = found.items.map(brief)
        return found
      })
      return { since: args.since, ...result, dates: 'Papers and reports: publication date. News: event day. Meetings: scheduled talk date. Journal papers: online date. Deals: announcement. Regulation: publication. Events: when held. Some dates are months. The site adds records some days after these dates.' }
    },
  },
  search_journal_papers: {
    description: 'Papers in top finance and economics journals (JF, JFE, RFS, JFQA, AER, QJE, Econometrica, Management Science, 金融研究, 管理世界, 中国工业经济, 世界经济 and others; list_datasets names them) by what the site has structured: data_source (a database or source, e.g. 中国工业企业数据库, CSMAR, CRSP), variable (a variable\'s name or how it is measured), identification (e.g. 双重差分, instrumental variable, regression discontinuity), theory, plus free text, journal, tags and dates. Each result has the site\'s summary, its tags, its data note and, for papers read in full, the data sources, the period and the baseline and identification steps, and says what matched. Each structured parameter searches only the papers that have that part, and scope says how many that is: report it. So far most structured papers are in the Chinese journals. get_journal_paper gives one paper\'s variables, theories, hypotheses, contributions and every analysis step.',
    inputSchema: z.strictObject({
      q: text.optional().describe('Words in the title, our summary, tags, data note, theory, variable and source names, Chinese or English. Every term must match.'),
      data_source: text.optional().describe('A data source or database, e.g. 中国工业企业数据库, CSMAR, Wind, CRSP, 中国家庭金融调查. Matched in the data note, named datasets, the sources and the sample read from the full text.'),
      variable: text.optional().describe('A variable: its name, symbol or how it is measured, e.g. 全要素生产率, leverage, 融资约束. Only papers read in full have variables.'),
      identification: text.optional().describe('How the paper identifies or estimates its effect, e.g. 双重差分, difference-in-differences, 工具变量, regression discontinuity, PSM. Matched in the method tags and the analysis steps read from the full text.'),
      theory: text.optional().describe('A theory or model the paper uses, e.g. 信息不对称, limited attention, 世代交叠模型.'),
      journal: many.describe('Journal IDs or names, any of: jf, jfe, rfs, jfqa, ms, jryj (金融研究), mwm (管理世界), cie (中国工业经济), sj (世界经济) ... (list_datasets)'),
      field: many.describe('Field tag IDs, any of: asset-pricing, corporate-finance, credit-banking, fintech, macro-policy, public, firms-innovation, environment-energy ... (list_datasets)'),
      method: many.describe('Method tag IDs, any of: panel-regression, did, event-study, iv, rdd, structural, theory, ml, text, experiment ...'),
      data: many.describe('Data tag IDs, any of: stock-market, firm-financials, firm-micro, bond-credit, bank-loan, household, regional, trade, patent, text, alternative ...'),
      region: many.describe('Region tag IDs, any of: cn, us, europe, asia-pacific, global, other-regions'),
      uses_ai: z.boolean().optional().describe('True keeps papers that use AI or machine learning'),
      read_in_full: z.boolean().optional().describe('True keeps only papers whose full text the site has read'),
      lang: z.enum(['zh', 'en', 'both']).default('both').describe('Language of the summaries and notes. One language halves the size.'),
      from: common.from, to: common.to, ...paging, ...trace,
    }),
    async run(get, args) {
      const data = await get('journal_papers')
      const found = searchJournals(data.records, args)
      const result = page(found.rows, args)
      result.items = result.items.map(row => journalRow(row, args.lang))
      return {
        ...metadata('journal_papers', data), ...result, ...(found.relaxed && { relaxed: found.relaxed }), scope: found.scope,
        ...(() => { const gaps = !result.total || (args.journal || []).length ? journalGaps(data.records, args) : null; return gaps ? { coverage: gaps } : {} })(),
        ...(!result.total && { not_found: NOT_COLLECTED }),
        abstracts: 'Not included (copyright). The summary and notes are the site\'s own; follow url for the paper.',
        next: 'get_journal_paper with an id for its variables, theories, hypotheses, contributions and analysis steps.',
      }
    },
  },
  get_journal_paper: {
    description: 'One journal paper by id (journal:..., from search_journal_papers or search_research): the site\'s summary, tags and data note and, for a paper read in full, the sample, period and selection steps, every variable and control with how it is measured and the page, the data sources, the question, theories, model, hypotheses, contributions and each step of the analysis (estimation, baseline, identification, robustness, mechanism, heterogeneity). Ask only for the parts and steps you need, in one language, to keep it short. A missing part means the site has not read it: say so, never fill it in.',
    inputSchema: z.strictObject({
      id: recordId,
      parts: z.array(z.enum(PARTS)).min(1).max(PARTS.length).optional().describe('Which parts of a paper read in full: data (sample, period, selection, sources), variables (and controls), theory (question, theories, model, hypotheses), methods (the analysis steps), contributions. Default all.'),
      steps: z.array(z.enum(STEPS)).min(1).max(STEPS.length).optional().describe('Only these analysis steps, e.g. ["identification", "robustness"]'),
      lang: z.enum(['zh', 'en', 'both']).default('both').describe('zh or en keeps one language and halves the size'),
      ...trace,
    }),
    async run(get, args) {
      const data = await get('journal_papers')
      const record = data.records.find(r => r.id === args.id)
      if (!record) throw new Error('Journal paper not found. Use search_journal_papers first.')
      return {
        ...metadata('journal_papers', data), paper: journalPaper(record, args),
        ...(!record.full_text && { note: 'The site has not read this paper\'s full text: it has the summary and, if tagged, the tags, data note and theory only. Read the paper for its variables and identification.' }),
        rules: 'Notes are the site\'s, written by a model from the paper and checked in part; page numbers point into the paper. Verify against the paper before relying on a detail.',
      }
    },
  },
}

export async function query(get, name, input) {
  if (!Object.hasOwn(tools, name)) throw new Error('Unknown tool')
  const tool = tools[name]
  const args = tool.inputSchema.parse(input)
  if (args.from && args.to && args.from > args.to) throw new Error('from must be on or before to')
  await taxonomy(get)
  const cap = tool.cap ?? CAP
  if (!(args.limit > cap)) return tool.run(get, args)
  const asked = args.limit
  return { ...await tool.run(get, { ...args, limit: cap }), limit_note: 'You asked for ' + asked + ' rows; one call returns at most ' + cap + '. Narrow the filters or page with offset for more.' }
}
