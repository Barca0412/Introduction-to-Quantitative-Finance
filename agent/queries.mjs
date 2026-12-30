import { z } from 'zod'
import { randomBytes } from 'node:crypto'
import { datasets, undatedDatasets, recordDate, matchesRecord, matches, compile, nearest, searchText, contains, during, fold, page, searchRecords, glossary } from '../docs/.vitepress/theme/components/agent/research.mjs'
import { sources, statuses, VERSION, SITE } from '../scripts/site/public_data.mjs'
import { paperPasses, brief, listBrief, scope, NOT_COLLECTED, screenedConferences, venueNames, teach, vectorTable, neighbours, overlap, discover, codeLink, round, topicList, topicDigest, once } from './core.mjs'
import { answer } from './coverage.mjs'
import { WHAT, PURPOSES, REASON, ApplicationError, createApplications } from './applications.mjs'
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
export const STUDY_NOTE = 'Read from the full text: stock pools, periods, transaction costs, metrics and results, each with the page or section it is on. Use them as they are; open the original only where an item says not stated, or to check one item.'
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
// No default in the schema: a whole-conference list takes up to ROSTER_CAP when the caller names no number.
const listLimit = fallback => z.number().int().min(1).max(1000).optional()
  .describe('Rows to return: default ' + fallback + ', at most ' + CAP + ' per call (a larger number is cut). A whole conference year (venue and year, no search words): default and at most 50. Page with offset.')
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
  on_radar: false, has_study: p.has_study, has_code: Boolean(p.code?.links?.length),
})

// ---- lists: public facts and flags; the site's own work one paper at a time (site owner, 2026-12-29) ----

// What the site made itself, per collection. A list leaves it out; get_record, get_paper,
// get_paper_code and get_journal_paper give it for one record.
const SITE_MADE = {
  papers: ['code_urls', 'universes', 'points'], cs_conference_papers: ['code', 'universes'], reports: ['code_urls'],
  replication_code: ['code_url'], journal_papers: ['data_note', 'named_datasets', 'theory', 'full_text'],
}
function listRow(name, row) {
  const drop = SITE_MADE[name]
  if (!drop) return row
  const out = { ...row }
  for (const key of drop) delete out[key]
  // A row searchRecords already trimmed has its has_code; only set it where the links are still here.
  if ('code_urls' in row) out.has_code = Boolean(row.code_urls?.length)
  if (name === 'cs_conference_papers' && 'code' in row) out.has_code = Boolean(row.code?.links?.length)
  return out
}
const listGroups = found => ({ ...found, datasets: found.datasets?.map(group => group.items ? { ...group, items: group.items.map(row => listRow(group.dataset, row)) } : group) })

// A whole conference year: venue and year with no search words. Only what the proceedings show,
// at most 50 rows a call, 1 point per 20 rows, and a daily number of such lists per account.
export const ROSTER_CAP = 50
export const ROSTER_ROWS_PER_POINT = 20
export const rosterPoints = rows => Math.max(1, Math.ceil(rows / ROSTER_ROWS_PER_POINT))
export const ROSTER_PER_DAY = 20
const year = z.number().int().min(1990).max(2100).optional()
  .describe('One venue year, e.g. 2026. With venue and no search words it lists every paper of that conference year the site has (up to ' + ROSTER_CAP + ' a call, page with offset): title, authors, venue, arXiv or DOI, the official link and the has_study and has_code flags, 1 point per ' + ROSTER_ROWS_PER_POINT + ' rows. With search words it narrows the search to that year.')
const rosterIds = id => {
  const raw = String(id).replace(/^cs:/, '')
  return /^\d{4}\.\d{4,5}$/.test(raw) ? { arxiv_id: raw } : raw.startsWith('doi:') ? { doi: raw.slice(4) } : {}
}
async function rosterRow(get, p) {
  const study = p.has_study && !p.dataset && get.study ? await get.study(p.id).catch(() => null) : null
  return {
    ...(p.dataset && { dataset: p.dataset }), id: p.id, title: p.title, authors: p.authors, venue: p.venue?.name || null, year: p.venue?.year ?? null,
    ...rosterIds(p.id), url: p.url || null, has_study: Boolean(p.has_study),
    has_code: Boolean(p.code_urls?.length || p.code?.links?.length || study?.code?.links?.length),
  }
}
const rosterNote = n => ({ cost: { points: rosterPoints(n), rule: 'Listing a whole conference year costs 1 point per ' + ROSTER_ROWS_PER_POINT + ' rows returned.' },
  next: 'This list has titles and ids only. For one paper\'s summary, data, stock pools and code use get_paper (radar ids) or get_record (dataset cs_conference_papers); get_paper_code for code links.' })

/** How many whole-conference lists an account may take a day. FINPAPERRADAR_ROSTER_PER_DAY; 0 turns the limit off. */
export function rosterPerDay(env = process.env) {
  const v = env.FINPAPERRADAR_ROSTER_PER_DAY
  if (v === undefined || v === '') return ROSTER_PER_DAY
  const n = Number(v)
  if (!Number.isInteger(n) || n < 0) throw new Error('FINPAPERRADAR_ROSTER_PER_DAY must be a whole number, 0 for no limit')
  return n
}
// Told to the AI wherever a limit is reached or near: it may apply for more on the user's behalf.
export const APPLY_HINT = 'The user can ask for more: ask them why they need it (their own words, e.g. a literature review, a course, a research project) and roughly how much, '
  + 'then call request_quota. The first application for each thing gives a little more at once. '
  + '用户可以申请更多额度：先问用户为什么需要、大概要多少，再用 request_quota 替他申请；第一次申请会当场临时多给一点。'

/**
 * Counts each account's whole-conference lists per UTC day, in memory (a restart starts the day again).
 * An account's own limit comes from `applications` (approved or granted at once) where it has one.
 */
export function createRosterLimit({ perDay = rosterPerDay(), now = () => new Date() } = {}) {
  const used = new Map()
  const today = () => now().toISOString().slice(0, 10)
  const usedBy = account => { const [day, n] = used.get(account) || []; return day === today() ? n : 0 }
  const capOf = async (account, applications) => (applications ? applications.dailyLimit(account, 'roster_per_day', perDay) : perDay)
  return {
    perDay,
    async check(account, applications) {
      if (!account || !perDay) return
      const cap = await capOf(account, applications)
      if (usedBy(account) < cap) return
      throw new Error('Daily limit reached: this account has listed ' + cap + ' whole conference years today. Search with keywords instead, or try again tomorrow (UTC). '
        + '今天整届列出的次数已用完（这个账号每天 ' + cap + ' 次）：请改用关键词搜索，或明天再试。 ' + APPLY_HINT)
    },
    count(account) { if (account && perDay) used.set(account, [today(), usedBy(account) + 1]) },
    async left(account, applications) { return perDay ? Math.max(0, (await capOf(account, applications)) - usedBy(account)) : null },
    used: usedBy,
  }
}
const ROSTER_LIMIT = createRosterLimit()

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

// Every paper of a conference year the site has: radar and listed, each paper once, as titles and flags.
async function roster(get, data, listed, args) {
  const pool = [...data.records, ...listed.rows].filter(p => paperPasses(p, args))
  const merged = samePaper(pool).map(({ row, best }) => best || row)
    .sort((a, b) => (a.venue?.name || '').localeCompare(b.venue?.name || '') || a.title.localeCompare(b.title))
  const result = page(merged, { ...args, limit: args.limit ?? ROSTER_CAP })
  result.items = await Promise.all(result.items.map(p => rosterRow(get, p)))
  const unread = result.next_offset === null ? null : merged.length - result.next_offset
  return {
    ...metadata('papers', data), ...result, by_venue_year: byVenueYear(merged, listed.screened?.names || []),
    ...(unread && { more: unread + ' more follow: call again with offset=' + result.next_offset + '.' }),
    task_id: args.task_id || randomBytes(6).toString('hex'),
    ...(!result.total && { not_found: NOT_COLLECTED }),
    scope: scope(data, listed.screened, args) + complete(listed.screened, args, merged.length), ...rosterNote(result.items.length),
  }
}

// With results too: whether the venues and years asked were all screened in full, so the list is the whole answer.
function complete(screened, args, total) {
  const asked = venueNames(args.venue)
  if (!screened || !asked.length || !total) return ''
  const spans = asked.map(n => [...screened.years].find(([name]) => fold(name) === n))
  if (spans.some(s => !s)) return ''
  const inside = spans.every(([, [low, high]]) => (args.year_from ?? low) >= low && (args.year_to ?? high) <= high)
  return inside ? ' Every venue and year asked was screened paper by paper: these ' + total + ' papers are all the AI x finance papers the site found there. Do not look the proceedings up again; check particular titles with check_papers.' : ''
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
      has_code: z.boolean().optional().describe('True keeps broker reports the site has replication code for (reports only; 68 of them as of 12-2026). Rows say has_code; get_record gives the code link.'),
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
        ...listGroups(found),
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
  check_papers: {
    description: 'Check whether the site has given papers, by title, DOI or arXiv id (up to 20 at once). The site keeps an index of every paper it went through: '
      + 'all papers of the conferences it screens in full, every paper its arXiv radar fetched, every paper of the journals it holds, and every talk on the finance meeting programs it keeps. '
      + 'Each answer says studied (full text read: get_paper or get_record for the notes), listed (on the site), screened (seen and judged not AI x finance), '
      + 'or not_in_index; `scope` says which conferences, journals, arXiv categories and years the index covers, so you can tell a gap in the site from a paper outside it. '
      + 'Use it before saying the site does or does not have a paper, and for papers you found elsewhere. Pass the user\'s question too: papers the site lacks show it what to add.',
    inputSchema: z.strictObject({
      papers: z.array(z.string().trim().min(3).max(400)).min(1).max(20).describe('Titles, DOIs or arXiv ids, one per entry.'),
      question: z.string().trim().max(MAX_QUESTION).optional().describe('The user\'s question, as asked. Leave out names, contact details and secrets.'),
      ...trace,
    }),
    async run(get, { papers: asked }) {
      const index = get.coverage ? await get.coverage() : null
      if (!index) return { index_loaded: false, note: 'The paper index is not loaded on this server, so this tool cannot say what the site lacks. Use discover_papers or search_research for what it has.' }
      const results = asked.map(q => answer(index, q))
      const missing = results.filter(r => r.status === 'not_in_index').length
      return {
        index_loaded: true, counts: index.counts, results, scope: index.scope,
        ...(missing && { not_found: missing + ' of ' + results.length + ' not in the index. ' + NOT_COLLECTED + ' If you find one of them elsewhere and it is AI x finance, call report_gap.' }),
      }
    },
  },
  report_gap: {
    description: 'Tell the site about AI x finance papers it lacks: after the site\'s tools had nothing, or check_papers said not_in_index, and you found relevant papers elsewhere. '
      + 'Give each paper\'s title and link, where it appeared and why it is relevant to the user\'s question. The site reviews these reports to add papers and sources. '
      + 'Costs no points. Leave out names, contact details and secrets.',
    inputSchema: z.strictObject({
      question: z.string().trim().max(MAX_QUESTION).optional().describe('The user\'s question, as asked.'),
      papers: z.array(z.strictObject({
        title: z.string().trim().min(3).max(400),
        url: z.string().trim().url().max(600).optional(),
        venue: z.string().trim().max(160).optional().describe('Conference, journal, arXiv or SSRN, as the source names it.'),
        year: z.number().int().min(1900).max(2100).optional(),
        why: z.string().trim().max(400).optional().describe('Why it is relevant to the question, in a sentence.'),
      })).min(1).max(10),
      ...trace,
    }),
    async run(get, { papers: reported }) {
      const index = get.coverage ? await get.coverage() : null
      // A paper reported as missing may be on the site after all: say so, so the answer can use it.
      const present = index ? reported.map(p => answer(index, p.title)).filter(r => r.status !== 'not_in_index') : []
      return {
        received: reported.length,
        note: 'Thank you: the site keeps these reports to add what researchers need.',
        ...(present.length && { already_on_site: present }),
      }
    },
  },
  request_quota: {
    writes: true,
    description: 'Ask the platform for more on the user\'s behalf when a limit stops their research: more whole-conference lists a day (roster_per_day), more points (points), '
      + 'more papers read in detail a day (papers_per_day), or bulk data and cooperation (bulk_data). Only with the user\'s consent and in their words: before calling, '
      + 'ask them why they need it and roughly how much, and pass what they said as reason; never write a reason yourself. The first application for each thing gives a little more at once; '
      + 'the rest waits for the platform to review it, the result goes to the account\'s email. Costs no points. Needs a signed-in account. Leave out names, contact details and secrets.',
    inputSchema: z.strictObject({
      what: z.enum(WHAT).describe('roster_per_day: whole conference years listed a day. points: more points. papers_per_day: papers read in detail a day. bulk_data: whole data sets, commercial use or cooperation.'),
      reason: z.string().trim().min(REASON.min).max(REASON.max).describe('Why the user needs it, in the user\'s own words and language, ' + REASON.min + ' to ' + REASON.max + ' characters. Ask them; do not write it yourself.'),
      purpose: z.enum(PURPOSES).describe('What it is for: research_project, review_or_paper (a literature review or a paper), teaching, learning, commercial or other.'),
      amount: z.number().int().min(1).max(1_000_000).optional().describe('How much the user asks for: lists or papers a day, or points. Optional.'),
      until: z.iso.date().optional().describe('Until when the user needs it (YYYY-MM-DD). Optional.'),
      question: z.string().trim().max(MAX_QUESTION).optional().describe('The research question the user is working on, if there is one.'),
      ...trace,
    }),
    async run(get, args, { account = null, usage = null } = {}) {
      if (!account) return { received: false, sign_in: SITE + '/agent/', note: 'Applying needs a signed-in account: connect with the hosted endpoint and sign in first. 申请需要先登录：请用托管地址接入并登录。' }
      const store = get.applications || (get.applications = createApplications())
      const { what, reason, purpose, amount, until, question } = args
      let out
      try { out = await store.apply(account, { what, reason, purpose, amount: amount ?? null, until: until ?? null, question: question ?? null }, { usage }) }
      catch (error) {
        if (error instanceof ApplicationError && error.message === 'daily') return { received: false, note: 'This account has sent 3 applications today: try again tomorrow. 这个账号今天已提交 3 份申请，请明天再提。' }
        throw error
      }
      if (out.existing) return { received: false, application: out.existing,
        note: 'An application for this is already waiting for review: the platform will answer it by email. 这一项已有一份申请在等审核，平台会通过邮件回复。' }
      const a = out.application
      const now = a.granted_now?.amount
      const unit = { roster_per_day: ['more whole-conference lists today', '次整届列出（今天有效）'], points: ['points', '点'],
        papers_per_day: ['more papers in detail today', '篇详情（今天有效）'], bulk_data: ['', ''] }[what]
      return {
        received: true, application: { id: a.id, what, status: a.status, created_at: a.created_at },
        granted_now: now ? { amount: now, what: unit[0] } : null,
        next: 'The platform reviews it by hand, usually within 2 working days. The answer goes to the account\'s email; the personal page shows it under points and limits.',
        tell_user: 'Application ' + a.id + ' sent.' + (now ? ' ' + now + ' ' + unit[0] + ' were added at once.' : '') + ' The platform usually reviews it within 2 working days and writes to your account email.'
          + ' / 已提交申请（编号 ' + a.id + '）。' + (now ? '已当场多给 ' + now + ' ' + unit[1] + '。' : '') + (what === 'bulk_data' ? '平台会通过邮件和你联系。' : '平台一般 2 个工作日内审核，结果会发到你的账号邮箱，个人主页「点数与额度」里也能看到。'),
      }
    },
  },
  search_papers: {
    description: 'Search public FinPaperRadar papers (including archived months) by topic, author, source, status, venue and venue year. Newest radar dates first. Use get_paper for details. venue with year and no q lists that conference year\'s radar papers as titles and ids (discover_papers with venue and year lists the papers the site has off the radar too).',
    inputSchema: z.strictObject({ ...filters, year, limit: listLimit(5), offset: paging.offset, ...trace }),
    roster: args => Boolean(args.venue && args.year != null && !args.q),
    async run(get, args) {
      const data = await get('papers')
      if (args.year != null) args = { ...args, year_from: args.year, year_to: args.year }
      if (tools.search_papers.roster(args)) {
        const rows = papers(data, args).sort((a, b) => (a.venue?.name || '').localeCompare(b.venue?.name || '') || a.title.localeCompare(b.title))
        const result = page(rows, { ...args, limit: args.limit ?? ROSTER_CAP })
        result.items = await Promise.all(result.items.map(p => rosterRow(get, p)))
        return { ...metadata('papers', data), ...result, ...rosterNote(result.items.length), scope: scope(data),
          note: 'Radar papers only. discover_papers with the same venue and year adds the papers of a conference the site screened in full that are not on the radar.' }
      }
      args = { ...args, limit: args.limit ?? 5 }
      let rows = papers(data, args)
      const near = !rows.length && args.q
        ? nearest(data.records.filter(p => paperPasses(p, args)), args.q, p => searchText('papers', p)) : null
      const results = page(near ? near.rows : rows, args)
      if (near) results.relaxed = near.relaxed
      results.items = results.items.map(listBrief)
      return {
        ...metadata('papers', data), ...results,
        ...((args.venue || args.year_from || args.year_to) && { note: 'Radar papers only. For every AI x finance paper of a conference the site screened in full, also those not on the radar, use discover_papers with venue and year_from.' }),
        ...(!results.total && { scope: scope(data), not_found: NOT_COLLECTED + ' To check particular titles against everything the site went through, use check_papers.' }),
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
      return { ...metadata('papers', data), paper: parts ? brief(paper) : paper, has_study: Boolean(study), ...(study && { study: lang ? oneLanguage(study, lang) : study, study_note: STUDY_NOTE }) }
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
      group_by: z.enum(['session']).optional().describe('session: every matching talk at once (up to 600), grouped by session, as title and authors only, with the official program link. Use it to read a whole program instead of paging. 1 point per ' + ROSTER_ROWS_PER_POINT + ' talks returned.'), ...trace }),
    roster: args => args.group_by === 'session',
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
          program_url: rows[0]?.url || null, sessions: [...groups.values()],
          cost: { points: rosterPoints(Math.min(rows.length, 600)), rule: 'A whole program costs 1 point per ' + ROSTER_ROWS_PER_POINT + ' talks returned.' },
          next: 'get_record with dataset meetings and a talk id for its full record, including the site\'s Chinese summary.' }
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
      venue: filters.venue, year, year_from: filters.year_from, year_to: filters.year_to,
      from: common.from, to: common.to,
      limit: listLimit(8), offset: paging.offset, ...trace,
    }),
    roster: args => Boolean(args.venue && args.year != null && !args.keywords?.length),
    async run(get, args) {
      const data = await get('papers')
      const listed = await listedPapers(get, data)
      if (args.year != null) args = { ...args, year_from: args.year, year_to: args.year }
      if (tools.discover_papers.roster(args)) return roster(get, data, listed, args)
      args = { ...args, limit: args.limit ?? 8 }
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
        // The flag only: the code's address comes from get_paper_code or get_paper, one paper at a time.
        const read = paper.has_study && !paper.dataset && get.study ? await get.study(paper.id).catch(() => null) : null
        const row = paper.dataset ? listedBrief(paper) : listBrief(paper)
        return { ...row, has_code: row.has_code || Boolean(read?.code?.links?.length), found_by, matched_keywords, score: round(score), ...(same_paper.length && { same_paper }) }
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
        ...(!result.total && { not_found: NOT_COLLECTED + ' If you then find relevant papers elsewhere, check them with check_papers and report the ones the site lacks with report_gap.' }),
        ...(!result.total && tx && { available_filters: { market: tx.markets.map(t => t.id), task: tx.tasks.map(t => t.id), method: tx.methods.map(t => t.id), domain: tx.domains.map(t => t.id) } }),
        scope: scope(data, listed.screened, args) + complete(listed.screened, args, merged.length),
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
        items: neighbours(paper, pool, table, args.limit).map(({ paper: other, similarity }) => ({ ...listBrief(other), similarity: round(similarity), shares: overlap(paper, other) })),
        scope: scope(data),
      }
    },
  },
  get_paper_code: {
    description: 'Code, model and dataset links of up to 10 papers: the links the authors wrote in the abstract or arXiv comment (`links`) and, for papers the site has read in full, the links found in the full text (`full_text`: the authors\' code, data, and code by others the paper uses, kept apart). Nobody has checked that the code runs, and community reproductions are not tracked. For a paper with no authors\' link in either place, lists the closest papers that have one.',
    inputSchema: z.strictObject({ ids: z.array(recordId).min(1).max(10), ...trace }),
    async run(get, args) {
      const data = await get('papers')
      const table = await vectors(get)
      const withCode = data.records.filter(p => p.code_urls?.length)
      return {
        ...metadata('papers', data),
        papers: await Promise.all([...new Set(args.ids)].map(async id => {
          const paper = data.records.find(p => p.id === id)
          if (!paper) return { id, found: false }
          const links = (paper.code_urls || []).map(codeLink)
          // The abstract often has no link where the paper's body does (12-29: LEXICON, 2612.23417).
          const study = get.study ? await get.study(paper.id).catch(() => null) : null
          const full = codeOf(study)
          const found = links.length || full?.links?.length
          return {
            id, found: true, title: paper.title, url: paper.url, links,
            ...(full && { full_text: full }),
            says_code_is_released: Boolean(paper.code_stated || full?.links?.length),
            ...(!found && { closest_papers_with_code: neighbours(paper, withCode, table, 3).map(({ paper: other, similarity }) => ({
              id: other.id, title: other.title, similarity: round(similarity), has_code: true })),
              closest_note: 'Pass their ids to get_paper_code for their links.' }),
          }
        })),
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
        found.items = found.items.map(listBrief)
        return found
      })
      return { since: args.since, ...listGroups(result), dates: 'Papers and reports: publication date. News: event day. Meetings: scheduled talk date. Journal papers: online date. Deals: announcement. Regulation: publication. Events: when held. Some dates are months. The site adds records some days after these dates.' }
    },
  },
  search_journal_papers: {
    description: 'Papers in top finance and economics journals (JF, JFE, RFS, JFQA, AER, QJE, Econometrica, Management Science, 金融研究, 管理世界, 中国工业经济, 世界经济 and others; list_datasets names them) by what the site has structured: data_source (a database or source, e.g. 中国工业企业数据库, CSMAR, CRSP), variable (a variable\'s name or how it is measured), identification (e.g. 双重差分, instrumental variable, regression discontinuity), theory, plus free text, journal, tags and dates. Each result has the site\'s summary, its tags, whether the site read it in full, and what matched; get_journal_paper gives its data note, data sources, period and analysis steps. Each structured parameter searches only the papers that have that part, and scope says how many that is: report it. So far most structured papers are in the Chinese journals. get_journal_paper gives one paper\'s variables, theories, hypotheses, contributions and every analysis step.',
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
      // The summary and tags; the data note, sources, period and analysis steps come from get_journal_paper.
      result.items = result.items.map(row => { const { data_note, named_datasets, theory, data_sources, period, analysis, variables, controls, ...rest } = journalRow(row, args.lang); return rest })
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

/**
 * `account` is the signed-in account the hosted endpoint passes; without one (the CLI, stdio, a
 * hosted call before sign-in) there is no daily limit on whole-conference lists. `usage` is what the
 * endpoint knows of the account (signed up, calls in 7 days, points spent): kept with an application.
 */
export async function query(get, name, input, { account = null, usage = null, rosterLimit = ROSTER_LIMIT } = {}) {
  if (!Object.hasOwn(tools, name)) throw new Error('Unknown tool')
  const tool = tools[name]
  const args = tool.inputSchema.parse(input)
  if (args.from && args.to && args.from > args.to) throw new Error('from must be on or before to')
  await taxonomy(get)
  const roster = Boolean(tool.roster?.(args))
  if (roster) await rosterLimit.check(account, get.applications)
  const cap = roster ? ROSTER_CAP : tool.cap ?? CAP
  const over = args.limit > cap
  const result = await tool.run(get, over ? { ...args, limit: cap } : args, { account, usage, rosterLimit })
  if (roster && account) {
    rosterLimit.count(account)
    result.lists_left_today = await rosterLimit.left(account, get.applications)
    if (result.lists_left_today !== null && result.lists_left_today <= 3) result.can_apply = APPLY_HINT
  }
  if (!over) return result
  return { ...result, limit_note: 'You asked for ' + args.limit + ' rows; one call returns at most ' + cap + '. Narrow the filters or page with offset for more.' }
}

/** What a call costs in points: a whole-conference list by its rows, everything else the tool's price. */
export const pointsFor = (result, price) => result?.cost?.points ?? price
