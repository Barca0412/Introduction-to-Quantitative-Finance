// What scripts/cs_papers/site.py adds to the conference lists (data/cs_papers/site.json, restored from
// the cs-papers-data release before a build): for each computer-science conference paper its
// Chinese title, one-line summary, radar tags, author institutions and awards, and the awards of
// finance conference papers. Without the file the lists stay as they are.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ROOT } from './lib.mjs'

export const CS_PAPERS_FILE = join(ROOT, 'data', 'cs_papers', 'site.json')
const TAXONOMY_FILE = join(ROOT, 'docs', 'public', 'arxiv-data', 'taxonomy.json')

/** Labels of the radar's task and method tags: { tt: { id: [zh, en] }, m: { id: [zh, en] } }. */
export function tagLabels(file = TAXONOMY_FILE) {
  if (!existsSync(file)) return { tt: {}, m: {} }
  const tax = JSON.parse(readFileSync(file, 'utf8'))
  const pick = (list) => Object.fromEntries((list || []).map((o) => [o.id, [o.zh, o.en]]))
  return { tt: pick(tax.task_types), m: pick(tax.methods) }
}

/** Same key as scripts/cs_papers/awards.py: letters, digits and Chinese characters, lower case. */
export const normTitle = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]/g, '')
export const confKey = (it) => `${it.s}:${it.y}:${normTitle(it.t).slice(0, 60)}`

export function loadCsPapers(file = CS_PAPERS_FILE) {
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { papers: {}, conf_awards: {}, journal_awards: {} }
}

/**
 * Adds tz, tl, tt, m, inst and aw to the rows, and drops a row whose title repeats an earlier row of
 * the same conference and year (one paper listed under its DOI and its proceedings id).
 */
export function enrichCsRows(cs, extra = loadCsPapers()) {
  const seen = new Set()
  const rows = []
  for (const row of cs.rows || []) {
    const key = `${row.venue}:${row.year}:${normTitle(row.t)}`
    if (seen.has(key)) continue
    seen.add(key)
    rows.push({ ...row, ...(extra.papers?.[row.id] || {}) })
  }
  return { ...cs, rows, labels: tagLabels(), instZh: extra.inst_zh || {} }
}

/** Adds aw to the finance conference papers that won an award. */
export function enrichConferenceItems(conf, extra = loadCsPapers()) {
  const awards = extra.conf_awards || {}
  if (!Object.keys(awards).length) return conf
  return { ...conf, items: (conf.items || []).map((it) => (awards[confKey(it)] ? { ...it, aw: awards[confKey(it)] } : it)) }
}
