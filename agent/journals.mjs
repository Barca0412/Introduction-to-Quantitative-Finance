// The journal papers' own search (search_journal_papers, get_journal_paper): free of npm packages,
// like core.mjs. A record is one of the journal_papers dataset (scripts/site/public_sections.mjs):
// every paper has our summary; some also have tags (field, method, data, region), a line on their
// data and a theory; the papers whose full text the site has read also have the sample, the
// variables, the data sources, the theories and every step of the analysis.
//
// Each structured parameter is looked up only where the site has written that part, and the answer
// says how many papers that is: a paper the site has not read in full cannot match a variable.
import { compile, fold, during } from '../docs/.vitepress/theme/components/agent/research.mjs'
import { once } from './core.mjs'

const names = list => (list || []).flatMap(t => [t.zh, t.en, t.id])
const texts = (...values) => values.flat(Infinity).filter(Boolean)
const both = p => (p ? [p.zh, p.en] : [])

/** What each structured parameter is matched against: [label, text] pairs, and which papers have that part. */
const FACETS = {
  data_source: {
    has: r => Boolean(r.data_note || r.named_datasets.length || r.full_text),
    parts: r => [
      ...r.named_datasets.map(name => ['named dataset', name]),
      ...(r.data_note ? [['data note', texts(both(r.data_note)).join(' ')]] : []),
      ...(r.full_text?.sources || []).map(s => ['source: ' + s.name, texts(s.name, s.provides_zh, s.provides_en).join(' ')]),
      ...(r.full_text ? [['sample', texts(both(r.full_text.sample)).join(' ')]] : []),
      ...(r.tags?.data || []).map(t => ['data tag: ' + t.id, texts(t.zh, t.en, t.id).join(' ')]),
    ],
  },
  variable: {
    has: r => Boolean(r.full_text?.variables.length),
    parts: r => [...r.full_text.variables, ...r.full_text.controls].map(v => [
      (v.role || 'control') + ': ' + (v.name_zh || v.name_en) + (v.symbol ? ' (' + v.symbol + ')' : ''),
      texts(v.name_zh, v.name_en, v.symbol, v.measure_zh, v.measure_en).join(' ')]),
  },
  identification: {
    has: r => Boolean(r.tags || r.full_text?.methods),
    parts: r => [
      ...(r.tags?.method || []).map(t => ['method tag: ' + t.id, texts(t.zh, t.en, t.id).join(' ')]),
      ...(r.full_text?.methods || []).map(m => [m.step + ': ' + (m.name_zh || m.name_en), texts(m.name_zh, m.name_en, m.how_zh, m.how_en).join(' ')]),
    ],
  },
  theory: {
    has: r => Boolean(r.theory || r.full_text?.theories?.length),
    parts: r => [
      ...(r.theory ? [['theory', texts(both(r.theory)).join(' ')]] : []),
      ...(r.full_text?.theories || []).map(t => ['theory: ' + (t.name_zh || t.name_en), texts(t.name_zh, t.name_en, t.use_zh, t.use_en).join(' ')]),
      ...(r.full_text?.model ? [['model', texts(both(r.full_text.model)).join(' ')]] : []),
    ],
  },
}
export const STRUCTURED = Object.keys(FACETS)

/** The words a free-text query is compared with: everything short, not the long explanations. */
function general(r) {
  const f = r.full_text
  return texts(r.id, r.title, r.title_zh, r.title_en, both(r.summary), r.authors, r.journal.name, r.journal.name_en, r.journal.id,
    Object.values(r.tags || {}).map(names), both(r.data_note), both(r.theory), r.named_datasets,
    f && [both(f.question), both(f.object), f.contributions.zh, f.contributions.en, f.sources.map(s => s.name),
      [...f.variables, ...f.controls].map(v => [v.name_zh, v.name_en]), (f.methods || []).map(m => [m.name_zh, m.name_en]),
      (f.theories || []).map(t => [t.name_zh, t.name_en])]).join(' ')
}

/**
 * The folded general text per record, once per snapshot. The structured parts are not kept with it:
 * for 2,600 papers they were 62,000 folded pieces, some 55 MB of heap that stayed for as long as the
 * snapshot did (12-31: with the other collections it took the hosted service to its heap limit). A
 * search folds the parts it asks about, for the papers it searches, and lets them go.
 */
function indexOf(records) {
  return once(records, 'journal-general', () => new Map(records.map(r => [r.id, fold(general(r))])))
}
const hasPart = (r, key) => Boolean(FACETS[key].has(r))
const partsOf = (r, key) => FACETS[key].parts(r).map(([label, text]) => [label, fold(text)])

const anyOf = (values, wanted) => !wanted?.length || values.some(v => wanted.includes(v))
const tagIds = (r, key) => (r.tags?.[key] || []).map(t => t.id)
function journalMatches(r, wanted) {
  if (!wanted?.length) return true
  const keys = [r.journal.id, r.journal.name, r.journal.name_en].map(fold)
  return wanted.some(w => keys.includes(fold(w)))
}

/** Every filter but the texts. */
function passes(r, args) {
  return during(r.date, args) && journalMatches(r, args.journal)
    && anyOf(tagIds(r, 'field'), args.field) && anyOf(tagIds(r, 'method'), args.method)
    && anyOf(tagIds(r, 'data'), args.data) && anyOf(tagIds(r, 'region'), args.region)
    && (args.uses_ai === undefined || r.uses_ai === args.uses_ai)
    && (!args.read_in_full || Boolean(r.full_text))
}

/** The labels of the parts that have at least one of the query's terms (what matched, for the answer). */
function hits(parts, query) {
  const out = []
  for (const [label, text] of parts) {
    if (query.missing(text).length < query.terms.length && !out.includes(label)) out.push(label)
    if (out.length === 4) break
  }
  return out
}

const TEXTS = ['q', ...STRUCTURED]

/**
 * Every term of the query is in one part (one variable, one source, one analysis step): two words
 * of "limited attention" in two different theories are not a match. Different terms may be in different parts.
 */
function inOnePart(query, parts) {
  const left = new Set(query.terms)
  for (const [, text] of parts) {
    for (const term of query.terms) if (left.has(term) && !query.missing(text).includes(term)) left.delete(term)
    if (!left.size) return true
  }
  return false
}

/**
 * The papers for a search: { rows: [{ record, matched }], relaxed, scope }. Each structured
 * parameter limits the search to the papers that have that part; scope says how many that is.
 */
export function searchJournals(records, args) {
  const index = indexOf(records)
  const asked = STRUCTURED.filter(key => args[key])
  const queries = Object.fromEntries(TEXTS.filter(key => args[key]).map(key => [key, compile(args[key])]))
  const total = records.length
  const pool = records.filter(r => passes(r, args) && asked.every(key => hasPart(r, key)))
  const has = key => records.filter(r => hasPart(r, key)).length
  // The parts folded for this search, kept until it answers: a paper's are read to score it and again to say what matched.
  const folded = new Map()
  const parts = (r, key) => {
    const at = key + '\n' + r.id
    if (!folded.has(at)) folded.set(at, partsOf(r, key))
    return folded.get(at)
  }
  const score = r => {
    let met = 0
    for (const [key, query] of Object.entries(queries)) if (key === 'q' ? query.all(index.get(r.id)) : inOnePart(query, parts(r, key))) met += 1
    return met
  }
  const wanted = Object.keys(queries).length
  let scored = pool.map(record => ({ record, met: score(record) }))
  let rows = scored.filter(x => x.met === wanted)
  let relaxed = null
  if (!rows.length && wanted > 1) {
    const best = Math.max(0, ...scored.map(x => x.met))
    if (best) {
      rows = scored.filter(x => x.met === best)
      relaxed = { parameters_matched: best, of: wanted,
        note: 'No paper matches every text parameter. These match ' + best + ' of ' + wanted + '. Say so when you report them.' }
    }
  }
  rows = rows.map(({ record }) => {
    const matched = Object.fromEntries(asked.filter(key => queries[key]).map(key => [key, hits(parts(record, key), queries[key])]).filter(([, labels]) => labels.length))
    return { record, matched }
  })
  return { rows, relaxed, scope: scopeOf(asked, pool, total, has) }
}

const PART_NAMES = {
  data_source: ['a line on their data, named datasets or the data read from the full text', '有数据说明、写明了数据库或已读全文'],
  variable: ['the variables read from the full text', '已读全文、整理了变量'],
  identification: ['method tags or the analysis steps read from the full text', '有方法标签或已读全文'],
  theory: ['a theory written from the abstract or read from the full text', '整理了理论'],
}
// Chinese-language journals (金融研究, 中国工业经济 ...): their names are in Chinese.
const chinese = r => /[\u4e00-\u9fff]/.test(r.journal.name)
/** How many of the papers searched are in each journal, most first. */
function byJournal(pool) {
  const counts = new Map()
  for (const r of pool) counts.set(r.journal.id, (counts.get(r.journal.id) || 0) + 1)
  return Object.fromEntries([...counts].sort((a, b) => b[1] - a[1]))
}
function scopeOf(asked, pool, total, has) {
  const searched = pool.length
  if (!asked.length) {
    return { searched, of: total, note: 'All ' + total + ' journal papers the site lists were searched by title, our summary, tags and data notes.',
      note_zh: '本次在本站收录的全部 ' + total + ' 篇顶刊论文里查找（标题、本站概括、标签和数据说明）。' }
  }
  const parts = asked.map(key => ({ parameter: key, papers_with_it: has(key), means: PART_NAMES[key][0] }))
  // Most of the structured papers are in the Chinese journals: say so, or a search for CRSP reads as "no such paper".
  const zh = pool.filter(chinese).length
  const mostlyChinese = searched && zh / searched >= 0.6
  return {
    searched, of: total, parts, searched_by_journal: byJournal(pool),
    note: 'Only the structured part of the collection was searched: the ' + searched + ' of ' + total + ' journal papers (after the other filters) with '
      + asked.map(key => PART_NAMES[key][0]).join('; and with ') + '.'
      + (mostlyChinese ? ' ' + zh + ' of them are in Chinese journals; few papers in the international journals are structured yet.' : '')
      + ' A paper outside them may still match: the site has not structured it yet. Say so.',
    note_zh: '本次只查了已结构化的 ' + searched + ' 篇（共 ' + total + ' 篇顶刊论文，已按其他条件筛过）：' + asked.map(key => PART_NAMES[key][1]).join('，并且')
      + '的论文。' + (mostlyChinese ? '其中 ' + zh + ' 篇是国内期刊，海外期刊整理到这一层的还很少。' : '')
      + '其余论文本站还没整理到这一层，没查到不等于没有用到。',
  }
}

const first = (list, n) => (list.length > n ? [...list.slice(0, n), '… ' + (list.length - n) + ' more'] : list)
const pick = (p, lang) => (!p ? null : lang === 'both' ? p : p[lang] ?? p[lang === 'zh' ? 'en' : 'zh'])

/** One search result: enough to answer most questions without opening the paper. */
export function journalRow({ record: r, matched }, lang = 'both') {
  const f = r.full_text
  return {
    id: r.id, title: r.title, ...(lang !== 'en' && r.title_zh && { title_zh: r.title_zh }), ...(lang !== 'zh' && r.title_en && { title_en: r.title_en }),
    journal: r.journal.name, date: r.date, authors: first(r.authors, 4), url: r.url, site_url: r.site_url,
    summary: pick(r.summary, lang), uses_ai: r.uses_ai,
    tags: r.tags && Object.fromEntries(Object.entries(r.tags).map(([key, list]) => [key, list.map(t => t.id)])),
    data_note: pick(r.data_note, lang), named_datasets: r.named_datasets, theory: pick(r.theory, lang),
    read_in_full: Boolean(f),
    ...(f && {
      data_sources: first(f.sources.map(s => s.name), 8),
      period: pick(f.period, lang),
      analysis: (f.methods || []).filter(m => ['baseline', 'identification', 'estimation'].includes(m.step))
        .map(m => m.step + ': ' + (lang === 'en' ? m.name_en || m.name_zh : m.name_zh || m.name_en)),
      variables: f.variables.length, controls: f.controls.length,
    }),
    ...(Object.keys(matched || {}).length && { matched }),
  }
}

// The parts of a paper read in full that get_journal_paper can return.
export const PARTS = ['data', 'variables', 'theory', 'methods', 'contributions']
export const STEPS = ['estimation', 'baseline', 'identification', 'robustness', 'mechanism', 'heterogeneity', 'further', 'other']

/**
 * Keeps one language: a { zh, en } pair becomes its text, and of name_zh / name_en only one is kept,
 * as `name`. Where the record has the plain field too (title next to title_zh), the plain one is
 * the original and stays; the other language is dropped. A missing text falls back to the other language.
 */
function oneLanguage(value, lang) {
  if (lang === 'both' || value == null) return value
  const other = lang === 'zh' ? 'en' : 'zh'
  if (Array.isArray(value)) return value.map(v => oneLanguage(v, lang))
  if (typeof value !== 'object') return value
  const keys = Object.keys(value)
  if (keys.length && keys.every(k => k === 'zh' || k === 'en')) {
    const mine = value[lang]
    return mine == null || (Array.isArray(mine) && !mine.length) ? value[other] ?? null : mine
  }
  const out = {}
  for (const [key, v] of Object.entries(value)) {
    const base = key.endsWith('_' + lang) || key.endsWith('_' + other) ? key.slice(0, -3) : null
    if (base === null) { out[key] = oneLanguage(v, lang); continue }
    const plain = Object.hasOwn(value, base)
    if (key.endsWith('_' + other)) {
      if (!plain && value[base + '_' + lang] == null && v != null) out[base] = v
    } else if (v != null || !Object.hasOwn(out, plain ? key : base)) out[plain ? key : base] = v
  }
  return out
}

/** A paper with only the parts and steps asked for, in one language or both. */
export function journalPaper(r, { parts = PARTS, steps = null, lang = 'both' } = {}) {
  const f = r.full_text
  const want = new Set(parts)
  const head = {
    id: r.id, title: r.title, title_zh: r.title_zh, title_en: r.title_en, date: r.date, journal: r.journal, authors: r.authors,
    affiliations: r.affiliations, url: r.url, doi: r.doi, ...(r.printed && { printed: r.printed }), site_url: r.site_url,
    summary: r.summary, uses_ai: r.uses_ai, tags: r.tags, data_note: r.data_note, named_datasets: r.named_datasets,
    new_data: r.new_data, theory: r.theory, read_in_full: Boolean(f),
  }
  if (!f) return oneLanguage(head, lang)
  const body = {
    ...(want.has('data') && { sample: f.sample, period: f.period, selection: f.selection, sources: f.sources }),
    ...(want.has('variables') && { variables: f.variables, controls: f.controls }),
    ...(want.has('theory') && f.question && { question: f.question, object: f.object, theories: f.theories, model: f.model, hypotheses: f.hypotheses }),
    ...(want.has('methods') && f.methods && { methods: steps?.length ? f.methods.filter(m => steps.includes(m.step)) : f.methods }),
    ...(want.has('contributions') && f.contributions && { contributions: f.contributions }),
  }
  return oneLanguage({ ...head, full_text: body }, lang)
}

/** Counts for list_datasets. */
/**
 * When a search finds nothing because of what it asked for: journals the site does not hold, or years
 * outside what it holds of a journal. Each held journal with the years of its papers. null when neither.
 */
export function journalGaps(records, args) {
  const years = new Map()
  for (const r of records) {
    const y = Number(String(r.date || '').slice(0, 4))
    const j = years.get(r.journal.id) || { id: r.journal.id, name: r.journal.name, name_en: r.journal.name_en, from: y, to: y }
    if (y) { j.from = Math.min(j.from || y, y); j.to = Math.max(j.to || y, y) }
    years.set(r.journal.id, j)
  }
  const held = [...years.values()]
  const keyOf = j => [j.id, j.name, j.name_en].map(fold)
  const unknown = (args.journal || []).filter(w => !held.some(j => keyOf(j).includes(fold(w))))
  const asked = (args.journal || []).length ? held.filter(j => (args.journal || []).some(w => keyOf(j).includes(fold(w)))) : []
  const fromY = args.from ? Number(String(args.from).slice(0, 4)) : null
  const toY = args.to ? Number(String(args.to).slice(0, 4)) : null
  const outside = asked.filter(j => (toY && toY < j.from) || (fromY && fromY > j.to))
  if (!unknown.length && !outside.length) return null
  return {
    ...(unknown.length && { journals_not_held: unknown }),
    ...(outside.length && { years_not_held: outside.map(j => ({ journal: j.name, held: j.from + '-' + j.to })) }),
    journals_held: held.map(j => ({ id: j.id, name: j.name, ...(j.name_en && j.name_en !== j.name && { name_en: j.name_en }), years: j.from + '-' + j.to })),
    note: (unknown.length ? 'The site does not hold ' + unknown.join(', ') + ': nothing was searched there. ' : '')
      + (outside.length ? 'The years asked are outside what the site holds of ' + outside.map(j => j.name + ' (' + j.from + '-' + j.to + ')').join(', ') + '. ' : '')
      + 'Not finding a paper here says nothing about what those journals published; journals_held lists what the site has.',
  }
}

export function journalCoverage(records) {
  const count = test => records.filter(test).length
  const journals = new Map()
  for (const r of records) journals.set(r.journal.id, { ...r.journal, papers: (journals.get(r.journal.id)?.papers || 0) + 1 })
  const vocab = key => {
    const seen = new Map()
    for (const r of records) for (const t of r.tags?.[key] || []) seen.set(t.id, { ...t, papers: (seen.get(t.id)?.papers || 0) + 1 })
    return [...seen.values()].sort((a, b) => b.papers - a.papers)
  }
  return {
    journals: [...journals.values()].sort((a, b) => b.papers - a.papers),
    structured: {
      tagged: count(r => r.tags), with_data_note: count(r => r.data_note), with_theory: count(r => r.theory),
      read_in_full: count(r => r.full_text), uses_ai: count(r => r.uses_ai),
      // Papers with any structured part (tags, data note, theory or full text), per journal.
      by_journal: byJournal(records.filter(r => r.tags || r.data_note || r.theory || r.full_text)),
    },
    tags: { field: vocab('field'), method: vocab('method'), data: vocab('data'), region: vocab('region') },
  }
}
