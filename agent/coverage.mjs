// The site's paper index (scripts/research/coverage.py): every paper the site has gone through and
// what it did with each — read in full (studied), listed (listed), or judged not AI x finance (screened).
// It answers "does the site have this paper?" for a title, a DOI or an arXiv id, and says what the site
// went through, so a paper missing from the index can be told apart from one outside the site's scope.
// The file stays on the server (not in the public data directory): the index is looked up, not handed out.
import { readFile, stat } from 'node:fs/promises'
import { gunzipSync } from 'node:zlib'

const ARXIV = /^(?:arxiv:|https?:\/\/arxiv\.org\/(?:abs|pdf)\/)?(\d{4}\.\d{4,5})(?:v\d+)?(?:\.pdf)?$/i
const DOI = /10\.\d{4,9}\/\S+/i
// Words too common in titles to narrow a fuzzy match.
const COMMON = new Set(['with', 'from', 'learning', 'large', 'language', 'models', 'model', 'based', 'using', 'towards', 'via', 'deep',
  'neural', 'network', 'networks', 'data', 'multi', 'through', 'into', 'their', 'over', 'when', 'what', 'does', 'that', 'this', 'more', 'than'])

/** Title key, as coverage.py builds it: letters, digits and Chinese characters, lower case, accents folded. */
export function norm(title) {
  return String(title || '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^0-9a-z\u4e00-\u9fff]/g, '')
}

const words = title => new Set(String(title || '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
  .split(/[^0-9a-z\u4e00-\u9fff]+/).filter(w => w.length > 2).map(w => w.length > 4 ? w.replace(/s$/, '') : w))

export function indexOf(data) {
  const by = new Map()
  data.papers.forEach((p, i) => {
    for (const key of [p.d && 'doi:' + p.d, p.a && 'arxiv:' + p.a, 't:' + norm(p.t)]) if (key && !by.has(key)) by.set(key, i)
  })
  // A paper's short name, the part of its title before the colon ("AlphaMaster: ..."), when no other paper has it.
  const names = new Map()
  data.papers.forEach((p, i) => {
    const head = String(p.t || '').split(':')[0]
    if (head.length < String(p.t || '').length) names.set(norm(head), names.has(norm(head)) ? -1 : i)
  })
  let vocabulary = null
  // Built the first time an exact lookup fails: rare title words -> papers.
  const fuzzy = () => {
    if (vocabulary) return vocabulary
    vocabulary = new Map()
    data.papers.forEach((p, i) => {
      for (const w of words(p.t)) if (!COMMON.has(w)) (vocabulary.get(w) || vocabulary.set(w, []).get(w)).push(i)
    })
    return vocabulary
  }
  return { ...data, by, names, fuzzy }
}

/** One lookup: what the query is, and the paper it found (exact by id or title, or a close title). */
export function lookup(index, query) {
  const q = String(query).trim()
  const arxiv = q.match(ARXIV)?.[1]
  const doi = !arxiv && q.match(DOI)?.[0].replace(/[.)]+$/, '').toLowerCase()
  const kind = arxiv ? 'arxiv_id' : doi ? 'doi' : 'title'
  const key = arxiv ? 'arxiv:' + arxiv : doi ? 'doi:' + doi : 't:' + norm(q)
  if (index.by.has(key)) return { kind, match: 'exact', paper: index.papers[index.by.get(key)] }
  if (kind !== 'title') return { kind, match: null }
  const name = index.names.get(norm(q))
  if (name >= 0) return { kind, match: 'short_name', paper: index.papers[name] }
  // A close title: shares most rare words with the query (Jaccard on word sets at least 0.85).
  const mine = words(q)
  const vocabulary = index.fuzzy()
  const rare = [...mine].filter(w => vocabulary.has(w)).sort((a, b) => vocabulary.get(a).length - vocabulary.get(b).length).slice(0, 3)
  let best = null
  for (const i of new Set(rare.flatMap(w => vocabulary.get(w)))) {
    const theirs = words(index.papers[i].t)
    const shared = [...mine].filter(w => theirs.has(w)).length
    const score = shared / (mine.size + theirs.size - shared)
    if (score >= 0.85 && (!best || score > best.score)) best = { i, score }
  }
  return best ? { kind, match: 'approximate', paper: index.papers[best.i] } : { kind, match: null }
}

const NEXT = {
  studied: 'The site has read the full text. Use get_paper with this id for its notes and full breakdown.',
  studied_cs: 'The site has read the full text. Use get_record with this dataset and id: it gives the markets, asset pools and code read from it; discover_papers with the title adds the experiment.',
  listed: 'The site lists this paper. Use get_paper (dataset papers) or get_record (other datasets) with this dataset and id for what the site has.',
  meeting: 'A talk on a finance meeting program the site keeps: get_record with dataset meetings and this id gives its session, date, authors and the program link. A talk may not be published yet.',
  scholar: 'Listed among the works of a scholar the site follows. It was not screened for AI x finance and the site has no notes on it beyond the listing.',
  screened: 'The site went through this paper and judged it not AI x finance, so it has no page or notes on it. For its content, search elsewhere.',
  missing: 'Not in the index. If the paper belongs to a conference, journal or arXiv category in `scope` and its years, the site does not have it: say so. Otherwise it is outside what the site went through. Either way, search elsewhere; if it is an AI x finance paper, report it with report_gap so the site can add it.',
}

export function answer(index, query) {
  const { kind, match, paper } = lookup(index, query)
  if (!paper) return { query, kind, status: 'not_in_index', next: NEXT.missing }
  const status = paper.st
  return {
    query, kind, status, match,
    ...(match !== 'exact' && { check: 'Matched by ' + (match === 'short_name' ? 'short name' : 'a close title') + ' only: make sure this title is the paper meant.' }),
    title: paper.t, source: paper.s || null, year: paper.y || null,
    ...(paper.d && { doi: paper.d }), ...(paper.a && { arxiv_id: paper.a }), ...(paper.u && { url: paper.u }),
    ...(paper.ds && { dataset: paper.ds, id: paper.id }),
    next: status === 'listed' && paper.ds === 'meetings' ? NEXT.meeting : status === 'listed' && paper.ds === 'scholar_papers' ? NEXT.scholar
      : status === 'studied' && paper.ds !== 'papers' ? NEXT.studied_cs : NEXT[status],
  }
}

/** Reads the index file and reloads it when the file changes; null when there is no file. */
export function createCoverage(file, { ttl = 60 * 1000 } = {}) {
  let cached = null, mtime = 0, checked = 0
  return async function coverage() {
    if (!file) return null
    const now = Date.now()
    if (cached && now - checked < ttl) return cached
    checked = now
    let info
    try { info = await stat(file) } catch { return cached }
    if (!cached || info.mtimeMs !== mtime) {
      const body = await readFile(file)
      const data = JSON.parse((file.endsWith('.gz') ? gunzipSync(body) : body).toString('utf8'))
      if (!Array.isArray(data?.papers) || !data.scope) throw new Error('Coverage index is not valid')
      cached = indexOf(data)
      mtime = info.mtimeMs
    }
    return cached
  }
}
