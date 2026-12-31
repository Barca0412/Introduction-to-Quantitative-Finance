// The search boxes of the list pages (radar, reports, journals, conferences, scholars, industry):
// one way of matching for all of them, the same as the Agent page and the MCP (agent/research.mjs).
//   - every word of the query must be there, in any order and not next to each other;
//   - Chinese runs are cut into the known words they are made of (大模型因子挖掘 → 大模型, 因子挖掘);
//   - a word also counts in its other language (因子挖掘 finds "alpha mining");
//   - English words match as words: "ai" is not in "chain"; plurals and hyphens are allowed (LLMs, order-book);
//   - case and full-width letters do not matter.
// No partial fallback: a record that lacks a word is not shown.
// Keep this module free of framework and Node imports.
import { compile, fold, glossary, wordRegExp } from './components/agent/research.mjs'

const join = (value) => (Array.isArray(value) ? value.flat(Infinity) : [value]).filter(Boolean).join(' ')

/** A query ready to test many records with, or null when it has no words. */
// Lists test thousands of records against the same query: compile each query once.
const compiled = new Map()
export function pageQuery(q) {
  const text = String(q || '').trim()
  if (!text) return null
  if (!compiled.has(text)) {
    if (compiled.size > 50) compiled.clear()
    const query = compile(text)
    compiled.set(text, query.terms.length ? query : null)
  }
  return compiled.get(text)
}

/**
 * One list's search. textOf(item): everything the box searches; titleOf(item): the title, for
 * putting records whose title has every word first. Each record's text is folded once.
 */
export function pageSearch(textOf, titleOf = null) {
  const texts = new WeakMap()
  const titles = new WeakMap()
  const folded = (map, fn, item) => {
    let value = map.get(item)
    if (value === undefined) map.set(item, (value = fold(join(fn(item)))))
    return value
  }
  const text = (item) => folded(texts, textOf, item)
  const title = (item) => folded(titles, titleOf, item)
  return {
    /** item => true when it has every word; true for every item when the query is empty. */
    matcher(q) {
      const query = q && typeof q === 'object' ? q : pageQuery(q)
      return query ? (item) => query.all(text(item)) : () => true
    },
    /** The rows whose title has every word first; otherwise the order is kept. */
    titleFirst(rows, q) {
      const query = q && typeof q === 'object' ? q : pageQuery(q)
      if (!query || !titleOf) return rows
      const first = [], rest = []
      for (const row of rows) (query.all(title(row)) ? first : rest).push(row)
      return first.length && rest.length ? [...first, ...rest] : rows
    },
  }
}

// ---------------------------------------------------------------- marking the words in a title

const ASCII = /^[\x00-\x7f]+$/

/**
 * The spellings to mark for a query: its words and their other spellings, whole. A phrase the reader
 * typed also counts with its words apart (compile does the same), so its words are marked one by one too.
 */
export function markWords(q) {
  const query = pageQuery(q)
  if (!query) return []
  const out = new Set()
  for (const term of query.terms) {
    for (const spelling of glossary.alternatives(term)) out.add(spelling)
    if (term.includes(' ')) for (const word of term.split(' ')) if (word.length > 1) out.add(word)
  }
  return [...out].filter((w) => w.length > 1 || !ASCII.test(w)).sort((a, b) => b.length - a.length)
}

/**
 * Cut a text into parts: [{ text, hit }]. English words are found as the search finds them
 * (wordRegExp): "rl" is not marked inside "world", "order book" is marked in "order-book".
 */
export function markParts(value, words) {
  const text = String(value ?? '')
  if (!text || !words.length) return [{ text, hit: false }]
  // Fold one character at a time, keeping where each folded character came from.
  let low = ''
  const from = []
  for (let i = 0; i < text.length;) {
    const ch = String.fromCodePoint(text.codePointAt(i))
    const f = fold(ch)
    for (let k = 0; k < f.length; k++) from.push(i)
    low += f
    i += ch.length
  }
  from.push(text.length)
  const marked = new Array(low.length).fill(false)
  for (const word of words) {
    if (!ASCII.test(word)) {
      for (let at = low.indexOf(word); at >= 0; at = low.indexOf(word, at + 1)) marked.fill(true, at, at + word.length)
      continue
    }
    for (const m of low.matchAll(wordRegExp(word, 'g'))) {
      const at = m.index + m[1].length
      marked.fill(true, at, at + m[2].length)
    }
  }
  const parts = []
  let k = 0
  while (k < low.length) {
    const hit = marked[k]
    let e = k
    while (e < low.length && marked[e] === hit) e++
    const start = from[k], stop = from[e]
    if (stop > start) parts.push({ text: text.slice(start, stop), hit })
    k = e
  }
  return parts.length ? parts : [{ text, hit: false }]
}
