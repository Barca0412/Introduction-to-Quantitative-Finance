// Browser and MCP share the same search, date rules and pagination.
// Keep this module free of framework and Node imports.
import { createGlossary, fold } from './glossary.mjs'

export { fold }
export const datasets = ['papers', 'meetings', 'reports', 'news']
// Chinese <-> English names of the same concept. The MCP/API add the taxonomy
// of the export at start-up (see queries.mjs); the page uses the built-in list.
export const glossary = createGlossary()
export const recordDate = (name, row) => (name === 'meetings' ? row.meeting_date : row.date) || ''
export const contains = (value, term) => !term || fold(value).includes(fold(term))
export const during = (date, args) => (!args.from && !args.to)
  || Boolean(date && (!args.from || date >= args.from) && (!args.to || date <= args.to))

// A translated spelling must start a word: "option" is not in "adoption".
const wordStart = new Map()
function hasWord(haystack, word) {
  if (/[^\x00-\x7f]/.test(word)) return haystack.includes(word)
  let re = wordStart.get(word)
  if (!re) wordStart.set(word, re = new RegExp('(^|[^a-z0-9])' + word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
  return re.test(haystack)
}

/**
 * A query, ready to be tried on many texts. `missing(text)` lists the terms an
 * already folded text lacks; a term counts in either language.
 */
export function compile(q) {
  const terms = [...new Set(glossary.terms(q))]
  const others = terms.map(term => glossary.alternatives(term).filter(other => other !== term))
  // A phrase also counts when its words are all there, in any order.
  const words = terms.map(term => (term.includes(' ') ? term.split(' ') : null))
  const has = (text, i) => text.includes(terms[i]) || Boolean(words[i]?.every(word => text.includes(word)))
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

/** The text a free-text query is compared with. */
export function searchText(name, row) {
  const common = [row.id, row.title, row.summary?.zh, row.summary?.en]
  switch (name) {
    case 'papers': return [...common, row.authors, row.keywords, row.terms?.map(t => [t.zh, t.en]), row.venue?.name,
      row.methods, row.domains, row.tasks, row.markets, row.sources]
    case 'meetings': return [...common, row.title_zh, row.authors_display, row.session, row.name, row.conference]
    case 'reports': return [...common, row.broker, row.collection, row.series]
    case 'news': return [...common, row.kind, row.links.flatMap(l => [l.name, l.name_en, l.title])]
  }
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
    const { points, links, code_urls, terms, ...brief } = row
    if (links) {
      const link = newsLink(row, args)
      return { ...brief, title: link.title || row.title, url: link.url, provider: link.name, official: link.official, paywall: link.paywall, link_count: links.length }
    }
    return code_urls ? { ...brief, has_code: Boolean(code_urls.length) } : brief
  })
  return result
}
