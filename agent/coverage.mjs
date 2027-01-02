// The site's paper index (scripts/research/coverage.py): every paper the site has gone through and
// what it did with each — read in full (studied), listed (listed), or judged not AI x finance (screened).
// It answers "does the site have this paper?" for a title, a DOI or an arXiv id, and says what the site
// went through, so a paper missing from the index can be told apart from one outside the site's scope.
// The file stays on the server (not in the public data directory): the index is looked up, not handed out.
//
// The file is some 40 MB of JSON for 200,000 papers. Parsed into objects, with maps keyed by title, it
// took 120 to 155 MB of heap, more than the hosted service has to spare beside its datasets (12-31: the
// service ran out of heap loading it). So the file is read as a stream and never held whole:
//   - the papers' records are kept as they are in the file, in blocks of some 64 KB, compressed; a block
//     is opened when one of its records is looked at;
//   - a hash table of the keys (DOI, arXiv id, title, short name): hash -> paper. A hit is checked against
//     the paper's record, so two keys with one hash cannot give a wrong answer;
//   - for close titles, each paper's words as numbers, and for each rare word the papers that have it.
// It is built in short turns, so a load or a reload does not hold up the calls being answered, and a
// reload has the old index and the new one side by side, not the file twice over.
import { stat } from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import { createGunzip, deflateRaw, deflateRawSync, inflateRawSync } from 'node:zlib'
import { promisify } from 'node:util'

const pack = promisify(deflateRaw)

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

const EMPTY = 0xffffffff
const INVALID = 'Coverage index is not valid'
const BLOCK = 64 * 1024
const bad = why => new Error(INVALID + ' (' + why + ')')

function hashOf(text) {
  let a = 0xdeadbeef, b = 0x41c6ce57
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    a = Math.imul(a ^ c, 2654435761)
    b = Math.imul(b ^ c, 1597334677)
  }
  return (Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909)) >>> 0
}

/** A list of unsigned 32-bit numbers that grows as it is filled, in pieces, so growing never copies it. */
function numbers(bits = 16) {
  const pieces = [], mask = (1 << bits) - 1
  let n = 0
  return {
    push(v) { if ((n & mask) === 0) pieces.push(new Uint32Array(1 << bits)); pieces[n >>> bits][n++ & mask] = v },
    at: i => pieces[i >>> bits][i & mask],
    get length() { return n },
  }
}

/** The part of a title before its colon, when it has one: the paper's short name. */
const headOf = title => { const t = String(title || ''), head = t.split(':')[0]; return head.length < t.length ? head : null }

/** Whether a paper's record has this key (the check behind every hash hit). */
function has(p, key) {
  if (key.startsWith('doi:')) return Boolean(p.d) && 'doi:' + p.d === key
  if (key.startsWith('arxiv:')) return Boolean(p.a) && 'arxiv:' + p.a === key
  if (key.startsWith('t:')) return 't:' + norm(p.t) === key
  const head = headOf(p.t)
  return head !== null && 'n:' + norm(head) === key
}

/** Where a string that opens at `i` closes, or -1 when the bytes end first. */
function stringEnd(w, i) {
  for (let k = i + 1; ;) {
    k = w.indexOf(0x22, k)
    if (k < 0) return -1
    let b = k - 1
    while (b > i && w[b] === 0x5c) b--
    if ((k - 1 - b) % 2 === 0) return k
    k++
  }
}

/** Where the object that opens at `i` closes (the byte after it), or -1 when the bytes end first. */
function objectEnd(w, i) {
  let depth = 0
  for (let j = i; j < w.length;) {
    const c = w[j]
    if (c === 0x22) { const k = stringEnd(w, j); if (k < 0) return -1; j = k + 1; continue }
    if (c === 0x7b || c === 0x5b) depth++
    else if ((c === 0x7d || c === 0x5d) && --depth === 0) return j + 1
    j++
  }
  return -1
}

/** Where the `[` of the top-level "papers" is, or -1 when the bytes end before it. */
function papersStart(w) {
  let depth = 0, text = null
  for (let i = 0; i < w.length;) {
    const c = w[i]
    if (c === 0x22) {
      const k = stringEnd(w, i)
      if (k < 0) return -1
      if (depth === 1) text = [i + 1, k]
      i = k + 1
    } else if (c === 0x7b || c === 0x5b) { depth++; i++ }
    else if (c === 0x7d || c === 0x5d) { if (--depth <= 0) throw bad('no papers'); i++ }
    else if (c === 0x3a && depth === 1 && text && w.toString('utf8', text[0], text[1]) === 'papers') {
      let j = i + 1
      while (j < w.length && w[j] <= 0x20) j++
      if (j === w.length) return -1
      if (w[j] !== 0x5b) throw bad('papers is not a list')
      return j
    } else i++
  }
  return -1
}

/**
 * Builds the index from the file's bytes as they come. A generator the caller drives: it yields
 * 'more' for the next piece of the file (null at the end), 'turn' every few milliseconds of work
 * (`slice`) so other work can go through, and { pack: bytes } for a block to be compressed; it
 * returns the index. Nothing of the file is kept but the papers' records, compressed.
 */
function* build({ hash = hashOf, slice = 5 } = {}) {
  let turn = performance.now()
  const due = () => performance.now() - turn >= slice && ((turn = performance.now()), true)

  // The start of the file, up to the list of papers.
  let w = Buffer.alloc(0), open = -1
  while (open < 0) {
    const piece = yield 'more'
    if (!piece) throw bad('ends before the papers')
    w = w.length ? Buffer.concat([w, piece]) : piece
    open = papersStart(w)
  }
  const head = w.toString('utf8', 0, open)
  w = w.subarray(open + 1)

  // The papers, in blocks; a paper is (block, where it starts in it).
  const blocks = [], blockSize = [], blockOf = numbers(), startIn = numbers()
  let current = Buffer.allocUnsafe(BLOCK * 2), filled = 0
  function* close() {
    if (!filled) return
    blocks.push(yield { pack: current.subarray(0, filled) })
    blockSize.push(filled)
    filled = 0
  }
  // The hash table: open addressing; `slot` holds the paper, `tag` its key's hash. It doubles as it fills.
  let capacity = 1024, mask = capacity - 1, used = 0, slot = new Uint32Array(capacity).fill(EMPTY), tag = new Uint32Array(capacity)
  const put = (h, i) => { let s = h & mask; while (slot[s] !== EMPTY) s = (s + 1) & mask; slot[s] = i; tag[s] = h }
  const add = (text, i) => {
    if (++used > capacity * 0.6) {
      const was = slot, tags = tag
      capacity *= 2; mask = capacity - 1; slot = new Uint32Array(capacity).fill(EMPTY); tag = new Uint32Array(capacity)
      for (let s = 0; s < was.length; s++) if (was[s] !== EMPTY) put(tags[s], was[s])
    }
    put(hash(text), i)
  }
  // Each title's words as numbers, one paper after another.
  const vocab = new Map(), papersWith = [], common = [], wordStart = numbers(), wordIds = numbers(18)

  let size = 0, at = 0, need = 'first', ended = false
  while (!ended) {
    while (at < w.length && (w[at] <= 0x20)) at++
    if (at === w.length) {
      const piece = yield 'more'
      if (!piece) throw bad('ends inside the papers')
      w = piece; at = 0
      continue
    }
    const c = w[at]
    if (c === 0x5d) { if (need === 'paper') throw bad('a comma with no paper after it'); ended = true; at++; break }
    if (c === 0x2c) { if (need !== 'comma') throw bad('a comma out of place'); need = 'paper'; at++; continue }
    if (c !== 0x7b || need === 'comma') throw bad(c === 0x7b ? 'two papers with no comma between' : 'something in the list that is not a paper')
    const end = objectEnd(w, at)
    if (end < 0) {
      const piece = yield 'more'
      if (!piece) throw bad('ends inside a paper')
      w = Buffer.concat([w.subarray(at), piece]); at = 0
      continue
    }
    let p
    try { p = JSON.parse(w.toString('utf8', at, end)) } catch { throw bad('paper ' + size + ' is not JSON') }
    const length = end - at, i = size++
    if (filled + length > current.length) {
      yield* close()
      if (length > current.length) current = Buffer.allocUnsafe(length)
    }
    blockOf.push(blocks.length); startIn.push(filled)
    w.copy(current, filled, at, end); filled += length
    if (filled >= BLOCK) yield* close()
    at = end; need = 'comma'

    if (p.d) add('doi:' + p.d, i)
    if (p.a) add('arxiv:' + p.a, i)
    add('t:' + norm(p.t), i)
    const short = headOf(p.t)
    if (short !== null) add('n:' + norm(short), i)
    wordStart.push(wordIds.length)
    for (const word of words(p.t)) {
      let id = vocab.get(word)
      if (id === undefined) { id = vocab.size; vocab.set(word, id); papersWith.push(0); common.push(COMMON.has(word)) }
      if (!common[id]) papersWith[id]++
      wordIds.push(id)
    }
    if ((i & 31) === 0 && due()) yield 'turn'
  }
  yield* close()
  current = null
  wordStart.push(wordIds.length)

  // The rest of the file, after the list: with the start, everything the file says besides the papers.
  const rest = [w.subarray(at)]
  for (let piece; (piece = yield 'more');) rest.push(piece)
  let header
  try { header = JSON.parse(head + '[]' + Buffer.concat(rest).toString('utf8')) } catch { throw bad('not JSON around the papers') }
  if (!header || typeof header !== 'object' || Array.isArray(header) || !header.scope) throw bad('no scope')
  const told = header.counts?.papers
  if (told !== undefined && told !== size) throw bad('counts.papers says ' + told + ', the list has ' + size)
  delete header.papers

  // For each rare word, the papers that have it, in the papers' order.
  const listStart = new Uint32Array(vocab.size + 1)
  for (let id = 0; id < vocab.size; id++) listStart[id + 1] = listStart[id] + papersWith[id]
  const lists = new Uint32Array(listStart[vocab.size]), placed = new Uint32Array(vocab.size)
  for (let i = 0; i < size; i++) {
    for (let k = wordStart.at(i), stop = wordStart.at(i + 1); k < stop; k++) {
      const id = wordIds.at(k)
      if (!common[id]) lists[listStart[id] + placed[id]++] = i
    }
    if ((i & 1023) === 0 && due()) yield 'turn'
  }

  // A few opened blocks are kept: the papers of one call are often near each other.
  const opened = new Map()
  const blockAt = b => {
    let raw = opened.get(b)
    if (raw) return raw
    raw = inflateRawSync(blocks[b])
    if (opened.size >= 4) opened.delete(opened.keys().next().value)
    opened.set(b, raw)
    return raw
  }
  const paper = i => {
    const b = blockOf.at(i), from = startIn.at(i)
    const to = i + 1 < size && blockOf.at(i + 1) === b ? startIn.at(i + 1) : blockSize[b]
    return JSON.parse(blockAt(b).toString('utf8', from, to))
  }
  /** The papers filed under a key, as (record, number); `each` returns true to stop. */
  const under = (key, each) => {
    const want = hash(key)
    for (let s = want & mask; slot[s] !== EMPTY; s = (s + 1) & mask) {
      if (tag[s] !== want) continue
      const p = paper(slot[s])
      if (has(p, key) && each(p, slot[s])) return
    }
  }

  return {
    ...header, size, paper,
    /** The first paper in the file with this key, or null. */
    find(key) { let found = null, first = Infinity; under(key, (p, i) => { if (i < first) { first = i; found = p } }); return found },
    /** The paper with this short name, when exactly one has it. */
    named(key) { let found = null; const who = new Set(); under(key, (p, i) => { found = p; return who.add(i).size > 1 }); return who.size === 1 ? found : null },
    /** The paper whose title is closest to these words, when close enough (Jaccard on word sets at least 0.85). */
    close(mine) {
      const known = [...mine].map(word => vocab.get(word)).filter(id => id !== undefined)
      const rare = known.filter(id => papersWith[id] > 0).sort((a, b) => papersWith[a] - papersWith[b]).slice(0, 3)
      const wanted = new Set(known), seen = new Set()
      let best = -1, top = 0
      for (const id of rare) {
        for (let k = listStart[id]; k < listStart[id + 1]; k++) {
          const i = lists[k]
          if (seen.has(i)) continue
          seen.add(i)
          const from = wordStart.at(i), stop = wordStart.at(i + 1)
          let shared = 0
          for (let n = from; n < stop; n++) if (wanted.has(wordIds.at(n))) shared++
          const score = shared / (mine.size + (stop - from) - shared)
          if (score >= 0.85 && (best < 0 || score > top)) { best = i; top = score }
        }
      }
      return best < 0 ? null : paper(best)
    },
  }
}

/** The index over a parsed file (tests, small files): the same build, in one go. */
export function indexOf(data, options) {
  const steps = build(options)
  let sent = false
  for (let step = steps.next(); ; ) {
    if (step.done) return step.value
    if (step.value === 'more') { step = steps.next(sent ? null : Buffer.from(JSON.stringify(data))); sent = true }
    else step = steps.next(step.value === 'turn' ? undefined : deflateRawSync(step.value.pack))
  }
}

/** The index over pieces of the file as they come (an async iterator of buffers), built in turns. */
export async function indexPieces(pieces, options) {
  const steps = build(options)
  for (let step = steps.next(); ; ) {
    if (step.done) return step.value
    if (step.value === 'more') { const next = await pieces.next(); step = steps.next(next.done ? null : next.value) }
    else if (step.value === 'turn') { await new Promise(setImmediate); step = steps.next() }
    else step = steps.next(await pack(step.value.pack))
  }
}

/** The index over the whole file's bytes, already in memory (tests and checks). */
export const indexBytes = (buf, options) => indexPieces([buf][Symbol.iterator](), options)

/** The index read from a file, .gz or not, a piece at a time. */
async function indexFile(file, options) {
  const source = createReadStream(file)
  const stream = file.endsWith('.gz') ? source.pipe(createGunzip()) : source
  source.on('error', error => stream.destroy(error))
  try { return await indexPieces(stream[Symbol.asyncIterator](), options) } finally { stream.destroy(); source.destroy() }
}

/** One lookup: what the query is, and the paper it found (exact by id or title, or a close title). */
export function lookup(index, query) {
  const q = String(query).trim()
  const arxiv = q.match(ARXIV)?.[1]
  const doi = !arxiv && q.match(DOI)?.[0].replace(/[.)]+$/, '').toLowerCase()
  const kind = arxiv ? 'arxiv_id' : doi ? 'doi' : 'title'
  const exact = index.find(arxiv ? 'arxiv:' + arxiv : doi ? 'doi:' + doi : 't:' + norm(q))
  if (exact) return { kind, match: 'exact', paper: exact }
  if (kind !== 'title') return { kind, match: null }
  const named = index.named('n:' + norm(q))
  if (named) return { kind, match: 'short_name', paper: named }
  const close = index.close(words(q))
  return close ? { kind, match: 'approximate', paper: close } : { kind, match: null }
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

/**
 * Reads the index file and reloads it when the file changes; null when there is no file.
 * One load at a time: calls that arrive while it is being read wait for that one load (or are answered
 * from the index already there). A file that is missing, cannot be read or is not a sound index keeps
 * the index already there; with none there yet, the call fails, so it is not charged for an answer the
 * service could not give. No file configured is not a failure: the tools say the index is not loaded.
 */
export function createCoverage(file, { ttl = 60 * 1000, log = console.error, slice } = {}) {
  let cached = null, mtime = -1, checked = 0, loading = null, failed = null, loads = 0
  const settled = () => { if (!cached && failed) throw failed; return cached }
  let said = ''
  async function refresh() {
    try {
      const info = await stat(file)
      if (cached && info.mtimeMs === mtime) return
      loads++
      const index = await indexFile(file, { slice })
      cached = index; mtime = info.mtimeMs; failed = null; said = ''
    } catch (error) {
      // The service's fault, not the caller's: the endpoint answers 503, and the call is not charged.
      failed = Object.assign(new Error('The paper index could not be loaded: ' + error.message), { unavailable: true })
      // Said once for each thing that goes wrong, not at every check.
      if (said !== error.message) log('coverage index: ' + file + ' could not be loaded (' + error.message + ')' + (cached ? '; keeping the one loaded before' : ''))
      said = error.message
    }
  }
  const coverage = async function coverage() {
    if (!file) return null
    if (!loading && Date.now() - checked >= ttl) {
      checked = Date.now()
      loading = refresh().finally(() => { loading = null })
    }
    if (!cached && loading) await loading
    return settled()
  }
  /** How many times the file was read (tests). */
  coverage.loads = () => loads
  return coverage
}
