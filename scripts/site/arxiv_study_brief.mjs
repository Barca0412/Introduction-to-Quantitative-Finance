// A few lines of each radar paper's full-text reading for the paper drawer (RadarPapers.vue): what the
// abstract's points do not say — which data, one result with its numbers, how many baselines and metrics,
// the code and the backtest set-up. The full reading stays on the paper's page.
//
//   node scripts/site/arxiv_study_brief.mjs     writes docs/public/arxiv-data/study-brief.json
//
// { paper id: brief } for every paper with a reading (scripts/site/arxiv_study.mjs loadStudy), keyed like
// the radar's records (arXiv id, or the DOI key without ':' and '/'). Without data/arxiv_study/ it writes {}.
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { BACKTEST_ORDER, loadStudy, resultNumber, webLink } from './arxiv_study.mjs'

export const BRIEF_FILE = fileURLToPath(new URL('../../docs/public/arxiv-data/study-brief.json', import.meta.url))
const NAMES = 3

/** A printed value or name as plain text ("$\text{MSE}$" -> "MSE"); null when TeX is left that plain text cannot show. */
export function plain(text) {
  let s = String(text ?? '').trim()
  if (!s) return ''
  s = s.replace(/\\(?:text|mathrm|textbf|mathbf|operatorname)\{([^{}]*)\}/g, '$1')
    .replace(/\\%/g, '%').replace(/\\times/g, '×').replace(/\\pm/g, '±').replace(/\\cdot/g, '·')
    .replace(/\\(?:,|;|!| )/g, ' ').replace(/\\_/g, '_').replace(/\\&/g, '&')
    .replace(/\$/g, '').replace(/\s+/g, ' ').trim()
  return /[\\{}^]/.test(s) ? null : s
}

const names = (list) => {
  const shown = list.map((d) => plain(d.name)).filter(Boolean)
  return { names: [...new Set(shown)].slice(0, NAMES), n: list.length }
}

// One comparison: a row where the paper's value beats the baseline's, else the first that reads as plain text.
function pickResult(results) {
  const rows = []
  for (const r of results || []) {
    const row = { ds: plain(r.dataset), m: plain(r.metric), o: plain(r.ours), b: plain(r.baseline), bv: plain(r.baseline_value) }
    if (!row.m || !row.o || row.b === null || row.bv === null || row.ds === null) continue
    const ours = resultNumber(r.ours)
    const base = resultNumber(r.baseline_value)
    const wins = ours !== null && base !== null && ours !== base && (r.better === 'higher' || r.better === 'lower')
      && (ours > base) === (r.better === 'higher')
    rows.push({ row, wins })
  }
  return (rows.find((r) => r.wins) || rows[0])?.row || null
}

// A benchmark's first score column: the best model and its value.
function pickScore(scores) {
  for (const group of scores || []) {
    if (group.better !== 'higher' && group.better !== 'lower') continue
    let best = null
    for (const r of group.rows || []) {
      const v = resultNumber(r.value)
      if (v === null || plain(r.model) === null || plain(r.value) === null) continue
      if (!best || (group.better === 'higher' ? v > best.v : v < best.v)) best = { v, model: plain(r.model), value: plain(r.value) }
    }
    const ds = plain(group.dataset)
    const m = plain(group.metric)
    if (best && ds !== null && m) return { ds, m, model: best.model, v: best.value, n: (group.rows || []).length }
  }
  return null
}

/** The drawer's lines for one reading, or null when it has none of them. */
export function studyBrief(entry) {
  if (!entry) return null
  const data = entry.data || []
  const out = { k: entry.type || 'method' }
  const existing = names(data.filter((d) => d.origin === 'existing'))
  const own = names(data.filter((d) => d.origin === 'constructed' || d.origin === 'collected'))
  const synthetic = data.filter((d) => d.origin === 'synthetic').length
  if (existing.n) out.ex = existing
  if (own.n) out.own = own
  if (synthetic) out.sy = synthetic
  // Empirical papers lead with a finding, benchmarks with their best score, the rest with a comparison.
  const finding = (entry.parts || []).find((p) => p.kind === 'finding' && (p.name_zh || p.name_en))
  const score = entry.type === 'benchmark' ? pickScore(entry.scores) : null
  const result = pickResult(entry.results)
  if (entry.type === 'empirical' && finding) out.f = { zh: String(finding.name_zh || '').trim(), en: String(finding.name_en || '').trim() }
  else if (score) out.s = score
  else if (result) out.r = result
  else if (finding) out.f = { zh: String(finding.name_zh || '').trim(), en: String(finding.name_en || '').trim() }
  if ((entry.baselines || []).length) out.nb = entry.baselines.length
  if ((entry.metrics || []).length) out.nm = entry.metrics.length
  const code = (entry.code?.links || []).map(webLink).find(Boolean)
  if (code) out.code = code
  if (entry.backtest && entry.backtest_notes) {
    out.bt = [BACKTEST_ORDER.filter((key) => entry.backtest_notes[key]?.stated).length, BACKTEST_ORDER.length]
  }
  return Object.keys(out).length > 1 ? out : null
}

export function studyBriefs(studies = loadStudy()) {
  const out = {}
  for (const [id, entry] of studies) {
    const brief = studyBrief(entry)
    if (brief) out[id] = brief
  }
  return out
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const briefs = studyBriefs()
  mkdirSync(dirname(BRIEF_FILE), { recursive: true })
  const text = JSON.stringify(briefs)
  writeFileSync(BRIEF_FILE, text)
  console.log(`study-brief.json: ${Object.keys(briefs).length} papers, ${(text.length / 1024).toFixed(0)} KB`)
}
