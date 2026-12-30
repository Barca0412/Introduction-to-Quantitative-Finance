// What a radar paper's page shows of what was read from its full text (scripts/arxiv_radar/study.py).
//
//   loadStudy(file)               { arxivId: entry } from data/arxiv_study/study.json, or an empty Map
//   studyView(entry, code, tex)   the entry in the page's language, equations typeset with tex()
//
// data/arxiv_study/study.json is not in Git (like the radar's own data); without it the pages are
// built as before.
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { richBlocks } from '../../docs/.vitepress/theme/components/library/journalPaper.mjs'

export const STUDY_FILE = fileURLToPath(new URL('../../data/arxiv_study/study.json', import.meta.url))
// Papers the radar has from proceedings and journals (DOI ids) are read the same way, filed under a
// key without ':' and '/' ("doi:10.1609/x" -> "doi_10.1609_x").
const STUDY_DOI_FILE = STUDY_FILE.replace(/study\.json$/, 'study_doi.json')
// Papers the site lists from the conferences it screened in full but has not put on the radar,
// keyed by studyKey of their cs_conference_papers ID (cs:doi:10.1145/x -> cs_doi_10.1145_x).
const STUDY_CS_FILE = STUDY_FILE.replace(/study\.json$/, 'study_cs.json')
export const studyKey = (id) => String(id).replace(/[/:]/g, '_')

export function loadStudy(files = [STUDY_FILE, STUDY_DOI_FILE, STUDY_CS_FILE]) {
  const studies = new Map()
  for (const file of [files].flat()) {
    if (!existsSync(file)) continue
    try { for (const [id, entry] of Object.entries(JSON.parse(readFileSync(file, 'utf8')))) studies.set(id, entry) } catch { /* a broken file is no study */ }
  }
  return studies
}

// What the Agent gets of one breakdown: everything the page shows, without the reading run's own
// bookkeeping (schema version, model, answer file, where the equations were taken from).
export function agentStudy(entry) {
  const { v, by, from, equations_from, ...study } = entry
  return study
}

/** Code as the breakdown read it in the full text: a link the paper gives, or the paper saying nothing. null without one. */
// `code.links` holds only the authors' own code; their data and other people's work the paper uses are apart.
export function studyCode(entry) {
  if (!entry) return null
  const { links = [], data_links: data = [], third_party: others = [] } = entry.code || {}
  return {
    status: links.length ? "authors' code linked in the paper" : entry.code?.on_request ? 'paper says the code is available on request' : entry.code?.public === false ? 'paper says not released' : "no link to the authors' code in the paper",
    ...(links.length && { links: links.slice(0, 3) }),
    ...(data.length && { data_links: data.slice(0, 3) }),
    ...(others.length && { third_party: others.slice(0, 3), third_party_note: "Code or data by others that the paper uses, not the authors' implementation." }),
  }
}

// Market data first: that is where a paper's stock pool is. Made-up data and question sets have none.
const POOL_FIRST = ['price', 'orderbook', 'fundamentals']
const NO_POOL = new Set(['synthetic', 'qa'])
const cut = (text, max = 200) => (text.length > max ? text.slice(0, max - 1) + '…' : text)

/**
 * The markets and asset pools a breakdown's data sets name, short enough for a list row:
 * [{ market: { zh, en }, assets: { zh, en }, where }], one per market, at most `max`.
 * get_paper's `study.data` has every data set in full.
 */
export function studyUniverses(entry, max = 3) {
  const markets = new Map()
  for (const d of entry?.data || []) {
    if (NO_POOL.has(d.kind) || !(d.assets_zh || d.assets_en)) continue
    const key = d.market_en || d.market_zh || ''
    let m = markets.get(key)
    if (!m) markets.set(key, m = { rank: POOL_FIRST.includes(d.kind) ? 0 : 1, market: { zh: d.market_zh || null, en: d.market_en || null }, zh: [], en: [], where: d.where || null })
    if (POOL_FIRST.includes(d.kind)) m.rank = 0
    if (d.assets_zh && !m.zh.includes(d.assets_zh)) m.zh.push(d.assets_zh)
    if (d.assets_en && !m.en.includes(d.assets_en)) m.en.push(d.assets_en)
  }
  return [...markets.values()].sort((a, b) => a.rank - b.rank).slice(0, max).map(m => ({
    market: m.market, assets: { zh: m.zh.length ? cut(m.zh.join('；')) : null, en: m.en.length ? cut(m.en.join('; ')) : null }, where: m.where,
  }))
}

const PART_ORDER = ['module', 'objective', 'architecture', 'deployment', 'evaluation', 'construction', 'scale', 'task',
  'procedure', 'model', 'assumption', 'result', 'taxonomy', 'coverage', 'finding']
export const BACKTEST_ORDER = ['period', 'time_split', 'costs', 'slippage', 'rebalance', 'survivorship', 'constraints', 'benchmark']

/**
 * { kind, findings: [{ name, body }] (empirical papers), scoreTables: [{ table, columns, rows }] (benchmarks),
 *   question, task: { input, output, horizon }, data: [...], groups: [{ kind, items: [{ name, body }] }],
 *   baselines, metrics: [{ name, how }], results, ablations, setup, contributions, limitations,
 *   code, dataLinks, thirdParty (web links), llm, backtest: [{ key, stated, text, where }] | null, fromPdf } — or null without an entry.
 * Labels (kinds, frequencies, uses) are left as ids for the page to name in its language. The texts the
 * reader's language has (question, task, data descriptions, setup, contributions...) are HTML.
 */
// A printed result as a number, to say which of the two is better: "5.9*10^{-2}", "1.2×10^-8", "90.72%", "1.40±0.22", "0/2,400".
export function resultNumber(text) {
  const raw = String(text || '').replace(/\$/g, '').replace(/\\pm/g, '±').replace(/−/g, '-').trim()
  const sci = raw.match(/^(-?\s*\d[\d,]*(?:\.\d+)?)\s*(?:\*|×|·|\\times|\\cdot)\s*10\^\{?\s*(-?\d+)\}?/)
  if (sci) return Number(sci[1].replace(/[\s,]/g, '')) * 10 ** Number(sci[2])
  const ratio = raw.match(/^(\d[\d,]*(?:\.\d+)?)\s*\/\s*(\d[\d,]*(?:\.\d+)?)$/)
  if (ratio) return Number(ratio[1].replace(/,/g, '')) / Number(ratio[2].replace(/,/g, ''))
  const plain = raw.match(/^(-?)\s*(\d[\d,]*(?:\.\d+)?)/)
  return plain ? Number(plain[1] + plain[2].replace(/,/g, '')) : null
}

// Scientific notation is typeset ("5.9*10^{-2}" as 5.9×10⁻²); other values stay as printed.
function valueHtml(text, inline) {
  const value = String(text || '').trim()
  if (/10\^/.test(value)) {
    const tex = value.replace(/\$/g, '').replace(/\*|×|·/g, '\\times ').replace(/10\^\{?(-?\d+)\}?/, '10^{$1}')
    return inline(`$${tex}$`)
  }
  return inline(value)
}

function resultView(r, inline) {
  const ours = resultNumber(r.ours)
  const base = resultNumber(r.baseline_value)
  let win = ''
  if (ours !== null && base !== null && ours !== base && (r.better === 'higher' || r.better === 'lower')) {
    win = (ours > base) === (r.better === 'higher') ? 'ours' : 'base'
  }
  return { table: r.table, dataset: inline(r.dataset), metric: inline(r.metric), better: r.better || '',
    ours: valueHtml(r.ours, inline), baseline: inline(r.baseline), value: valueHtml(r.baseline_value, inline), win }
}

// A benchmark's scores (study.py "scores"), one table per paper table: models as rows, its data set and metric
// pairs as columns, the best value of each column marked.
function scoreTables(scores, inline) {
  const tables = []
  for (const group of scores || []) {
    let table = tables.find((t) => t.table === group.table)
    if (!table) tables.push(table = { table: group.table, columns: [], rows: [] })
    const column = table.columns.length
    table.columns.push({ dataset: inline(group.dataset), metric: inline(group.metric), better: group.better || '' })
    const values = (group.rows || []).map((r) => resultNumber(r.value))
    const known = values.filter((v) => v !== null)
    const best = known.length > 1 && (group.better === 'higher' || group.better === 'lower')
      ? (group.better === 'higher' ? Math.max(...known) : Math.min(...known)) : null
    ;(group.rows || []).forEach((r, k) => {
      let row = table.rows.find((x) => x.key === r.model)
      if (!row) table.rows.push(row = { key: r.model, model: inline(r.model), cells: [] })
      row.cells[column] = { html: valueHtml(r.value, inline), best: best !== null && values[k] === best }
    })
  }
  for (const table of tables) {
    for (const row of table.rows) row.cells = table.columns.map((_, k) => row.cells[k] || { html: '', best: false })
  }
  return tables
}

/**
 * A link as written in a paper, made one a page can open: some write "owner/repo" for GitHub, a bare DOI,
 * or a host without https://. Anything else that is not a web address is left out ('').
 */
export function webLink(text) {
  const s = String(text || '').trim().replace(/[.,;)]+$/, '').replace(/^doi:\s*/i, '')
  if (/^https?:\/\//i.test(s)) return s
  if (/^10\.\d{4,9}\/\S+$/.test(s)) return `https://doi.org/${s}`
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+\/\S*$/i.test(s)) return `https://${s}`
  if (/^[\w.-]+\/[\w.-]+$/.test(s)) return `https://github.com/${s}`
  return ''
}

const links = (list) => [...new Set((list || []).map(webLink).filter(Boolean))]

export function studyView(entry, code = 'zh', tex = null) {
  if (!entry) return null
  const zh = code === 'zh'
  // Short texts are HTML with their $...$ symbols typeset (escaped by richBlocks); the page sets them with v-html.
  const inline = (text) => richBlocks(text, tex).map((b) => b.html || b.math).join(' ')
  const pick = (obj, key) => inline(String((zh ? obj?.[`${key}_zh`] : obj?.[`${key}_en`]) || '').trim())
  const both = (obj) => inline(String((zh ? obj?.zh : obj?.en) || '').trim())
  const groups = []
  for (const part of entry.parts || []) {
    let group = groups.find((g) => g.kind === part.kind)
    if (!group) groups.push(group = { kind: part.kind, items: [] })
    group.items.push({ name: pick(part, 'name'), body: richBlocks(String((zh ? part.body_zh : part.body_en) || ''), tex) })
  }
  groups.sort((a, b) => PART_ORDER.indexOf(a.kind) - PART_ORDER.indexOf(b.kind))
  // An empirical paper's findings head its experiments (main findings), not its method.
  const findingAt = entry.type === 'empirical' ? groups.findIndex((g) => g.kind === 'finding') : -1
  const findings = findingAt >= 0 ? groups.splice(findingAt, 1)[0].items : []
  const notes = entry.backtest && entry.backtest_notes
    ? BACKTEST_ORDER.map((key) => {
      const note = entry.backtest_notes[key] || {}
      return { key, stated: Boolean(note.stated), text: note.stated ? both(note) : '', where: note.where || '' }
    })
    : null
  return {
    kind: entry.type || 'method',
    findings,
    scoreTables: scoreTables(entry.scores, inline),
    question: pick(entry, 'question'),
    task: { input: pick(entry.task, 'input'), output: pick(entry.task, 'output'), horizon: pick(entry.task, 'horizon') },
    data: (entry.data || []).map((d) => ({
      name: d.name, kind: d.kind, frequency: d.frequency || '', period: d.period || '', uses: d.use || [],
      origin: d.origin, public: d.public, provider: d.provider || '', link: webLink(d.link), where: d.where || '',
      provides: pick(d, 'provides'), market: pick(d, 'market'), assets: pick(d, 'assets'), size: pick(d, 'size'), split: pick(d, 'split'),
    })),
    groups,
    baselines: (entry.baselines || []).map((name) => inline(name)),
    metrics: (entry.metrics || []).map((m) => ({ name: m.name, how: richBlocks(String((zh ? m.how_zh : m.how_en) || ''), tex) })),
    results: (entry.results || []).map((r) => resultView(r, inline)),
    ablations: (entry.ablations || []).map((a) => ({ change: pick(a, 'change'), effect: pick(a, 'effect') })),
    setup: pick(entry, 'setup'),
    contributions: (entry.contributions || []).map(both).filter(Boolean),
    limitations: (entry.limitations || []).map(both).filter(Boolean),
    code: links(entry.code?.links),
    codeOnRequest: Boolean(entry.code?.on_request && !entry.code?.links?.length),
    dataLinks: links(entry.code?.data_links),
    thirdParty: links(entry.code?.third_party),
    llm: entry.llm || null,
    backtest: notes,
    fromPdf: entry.equations_from === 'pdf',
  }
}
