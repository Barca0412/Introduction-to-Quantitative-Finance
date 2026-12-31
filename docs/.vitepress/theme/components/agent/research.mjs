// Browser and MCP share the same search, date rules and pagination.
// Keep this module free of framework and Node imports.
import { createGlossary, fold } from './glossary.mjs'

export { fold }
// Every collection the MCP/API serve, in the order they are searched and listed. The site build
// makes each one in scripts/site/agent_data.mjs (DATASET_BUILDERS, the same names in the same order).
export const datasets = ['papers', 'meetings', 'reports', 'news', 'journal_papers', 'library_papers', 'cs_conference_papers',
  'scholars', 'scholar_papers', 'overseas_research', 'capital_deals', 'regulation', 'events', 'industry', 'replication_code',
  'open_source', 'resources', 'atlas_milestones']
// The collections the Agent page's own trial search shows (AgentAccess.vue), and so loads.
export const pageDatasets = ['reports', 'news', 'papers', 'meetings']
// Lists and directories: their records have no date of their own, so nothing in them is "new since".
export const undatedDatasets = ['library_papers', 'cs_conference_papers', 'scholars', 'replication_code', 'open_source', 'resources']
// Collections where some records have no date: undated lists, reports whose file name gives none,
// scholars' papers without one, the institutions next to the overseas articles, the industry's companies.
export const mayBeUndated = new Set([...undatedDatasets, 'reports', 'scholar_papers', 'overseas_research', 'industry', 'events'])
// Chinese <-> English names of the same concept. The MCP/API add the taxonomy
// of the export at start-up (see queries.mjs); the page uses the built-in list.
export const glossary = createGlossary()
export const recordDate = (name, row) => (name === 'meetings' ? row.meeting_date : row.date) || ''
export const contains = (value, term) => !term || fold(value).includes(fold(term))
// A date may be a month (2026-12) or a year: it is in a range when any of its days is.
export const during = (date, args) => (!args.from && !args.to)
  || Boolean(date && (!args.from || (date + '-12-31'.slice(date.length - 4)) >= args.from)
    && (!args.to || (date + '-01-01'.slice(date.length - 4)) <= args.to))

/**
 * An English word or phrase as it may stand in a text: from the start of a word ("option" is not in
 * "adoption"), with spaces that may also be hyphens ("order-book"), "-y" also as "-ies" ("volatilities"),
 * and short words (three letters or fewer) whole, plural allowed: "ai" is not in "chain", "llm" is in "llms".
 * Group 2 is the matched word, for marking it.
 */
export function wordRegExp(word, flags = '') {
  let core = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ +/g, '[\\s_/-]+')
  if (/[a-z]{3}[^aeiou\s]y$/.test(word)) core = core.slice(0, -1) + '(?:y|ies)'
  const start = /^[a-z0-9]/.test(word) ? '(^|[^a-z0-9])' : '()'
  const end = word.length <= 3 && /[a-z0-9]$/.test(word) ? '(?:e?s)?(?![a-z0-9])' : ''
  return new RegExp(start + '(' + core + end + ')', flags)
}
const wordRes = new Map()
function hasWord(haystack, word) {
  if (/[^\x00-\x7f]/.test(word)) return haystack.includes(word)
  let re = wordRes.get(word)
  if (!re) wordRes.set(word, re = wordRegExp(word))
  return re.test(haystack)
}

/**
 * A query, ready to be tried on many texts. `missing(text)` lists the terms an
 * already folded text lacks; a term counts in either language. English words
 * are matched as words (see wordRegExp), Chinese anywhere.
 */
export function compile(q) {
  const terms = [...new Set(glossary.terms(q))]
  const others = terms.map(term => glossary.alternatives(term).filter(other => other !== term))
  // A phrase also counts when its words are all there, in any order.
  const words = terms.map(term => (term.includes(' ') ? term.split(' ') : null))
  const has = (text, i) => hasWord(text, terms[i]) || Boolean(words[i]?.every(word => hasWord(text, word)))
    || others[i].some(other => hasWord(text, other))
  return {
    terms,
    missing: text => terms.filter((_, i) => !has(text, i)),
    all: text => terms.every((_, i) => has(text, i)),
  }
}

/** Which of the query's terms the text has. */
export function matchTerms(q, fields) {
  const query = compile(q)
  const missing = query.missing(fold(fields.flat(Infinity).filter(Boolean).join(' ')))
  return { terms: query.terms, missing, hits: query.terms.length - missing.length }
}

export const matches = (q, fields) => !q || !matchTerms(q, fields).missing.length

/** No record has every term: the ones with the most terms first, instead of nothing. */
export function nearest(rows, q, fieldsOf) {
  const query = compile(q)
  const scored = rows.map(row => ({ row, hits: query.terms.length - query.missing(fold(fieldsOf(row).flat(Infinity).filter(Boolean).join(' '))).length }))
    .filter(x => x.hits)
  if (!scored.length) return null
  scored.sort((a, b) => b.hits - a.hits)
  return {
    rows: scored.map(x => x.row),
    relaxed: { terms: query.terms, most_terms_in_one_record: scored[0].hits,
      note: 'No record contains every term. Records with the most matching terms come first. Say so when you report them.' },
  }
}

export function page(rows, { offset, limit }) {
  const items = rows.slice(offset, offset + limit)
  return { total: rows.length, offset, next_offset: offset + items.length < rows.length ? offset + items.length : null, items }
}

const newsLink = (row, args) => row.links.find(l => (!args.official_only || l.official)
  && contains([l.name, l.name_en].join(' '), args.provider))

/** Everything but the free-text query. */
function passes(name, row, args) {
  if (!during(recordDate(name, row), args)) return false
  if (name === 'reports') return contains(row.broker, args.broker)
    && (args.has_code === undefined || Boolean(row.code_urls.length) === args.has_code)
  if (name === 'news') return (!args.kind || row.kind === args.kind) && Boolean(newsLink(row, args))
  return true
}

// Fields that are links, dates, bookkeeping or long text: never compared with a free-text query.
const NOT_TEXT = new Set(['url', 'site_url', 'code_url', 'homepage', 'site', 'more', 'call_for_papers', 'registration', 'checked_against',
  'basis', 'checked', 'reviewed', 'date', 'when', 'end', 'zone', 'closed', 'effective', 'comment_until', 'currency', 'amount', 'amount_usd',
  'valuation', 'valuation_usd', 'citations', 'github_stars', 'page', 'similar', 'full_text', 'code', 'huggingface', 'news_id'])
function words(value, out = []) {
  if (typeof value === 'string') out.push(value)
  else if (Array.isArray(value)) for (const v of value) words(v, out)
  else if (value && typeof value === 'object') for (const [key, v] of Object.entries(value)) if (!NOT_TEXT.has(key)) words(v, out)
  return out
}

/** The text a free-text query is compared with. */
export function searchText(name, row) {
  const common = [row.id, row.title, row.summary?.zh, row.summary?.en]
  switch (name) {
    case 'papers': return [...common, row.authors, row.keywords, row.terms?.map(t => [t.zh, t.en]), row.venue?.name,
      row.methods, row.domains, row.tasks, row.markets, row.sources]
    case 'meetings': return [...common, row.title_zh, row.authors_display, row.session, row.name, row.conference]
    case 'reports': return [...common, row.broker, row.collection, row.series]
    case 'news': return [...common, row.kind, row.links.flatMap(l => [l.name, l.name_en, l.title])]
    // Titles, our summary, tags, data notes and theory; search_journal_papers also reads what the site took from the full text.
    case 'journal_papers': return [...common, row.title_zh, row.title_en, row.authors, row.journal.name, row.journal.name_en,
      Object.values(row.tags || {}).map(list => list.map(t => [t.id, t.zh, t.en])), row.data_note?.zh, row.data_note?.en,
      row.theory?.zh, row.theory?.en, row.named_datasets]
    // The other collections: every field that is text.
    default: return words(row)
  }
}

// A search result leaves out what only one record's page needs; get_record has it all.
function trim(name, row) {
  if (name === 'journal_papers') { const { full_text, affiliations, ...rest } = row; return { ...rest, read_in_full: Boolean(full_text) } }
  if (name === 'library_papers') { const { similar, ...rest } = row; return rest }
  return row
}

export const matchesRecord = (name, row, args) => passes(name, row, args) && matches(args.q, searchText(name, row))

// Each group has its own offset. A future conference must not displace reports
// or news from the first page. Full notes and citations are available by ID.
export function searchRecords(name, records, args) {
  const pool = records.filter(row => passes(name, row, args))
  let rows = pool.filter(row => matches(args.q, searchText(name, row)))
  const near = !rows.length && args.q ? nearest(pool, args.q, row => searchText(name, row)) : null
  if (near) rows = near.rows
  const result = page(rows, args)
  if (near) result.relaxed = near.relaxed
  result.items = result.items.map(row => {
    // study_code: the authors' code is linked in the full text the site read (papers only), so it counts as code too.
    const { points, links, code_urls, terms, study_code, ...brief } = trim(name, row)
    if (links) {
      const link = newsLink(row, args)
      return { ...brief, title: link.title || row.title, url: link.url, provider: link.name, official: link.official, paywall: link.paywall, link_count: links.length }
    }
    return code_urls ? { ...brief, has_code: Boolean(code_urls.length || study_code) } : brief
  })
  return result
}
