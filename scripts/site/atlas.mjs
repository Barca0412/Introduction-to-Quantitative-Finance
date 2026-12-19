// The atlas: hand-picked milestones of AI × finance, drawn three ways on /atlas/.
//
//   data/atlas/milestones.yaml   the milestones; every entry names the page it was checked against
//   data/atlas/metrics.json      GitHub stars and last push, and citation counts,
//                                written by scripts/site/atlas_metrics.mjs
//
// loadAtlas() checks the file and returns what the page draws; `node scripts/site/atlas.mjs`
// prints the problems, if any, and writes the public copy (docs/public/atlas-data/atlas.json).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { ROOT, readYaml } from './lib.mjs'

export const ATLAS_DIR = join(ROOT, 'data', 'atlas')
export const PUBLIC_FILE = join(ROOT, 'docs', 'public', 'atlas-data', 'atlas.json')

// The five routes of the main figure, left to right. Agents sit between the two older routes
// they grew out of; credit risk, fraud and anti-money laundering, a separate line of work in
// banking and payments, comes last.
export const LANES = ['pricing', 'quant', 'agent', 'text', 'credit']
export const KINDS = ['model', 'data', 'paper']
export const SECTORS = ['academia', 'industry', 'mixed']
export const EVIDENCE = ['explicit', 'lineage']
// Why an entry is a landmark when the editors judge it, rather than the public numbers
// (scripts/site/atlas_flow.mjs checks those): the criteria on the page under 收录标准.
export const BASES = ['first', 'adopted', 'survey', 'industry', 'niche']
// The same ids as the radar's taxonomy (scripts/arxiv_radar/vocab/taxonomy.yaml).
export const DOMAINS = ['asset-pricing', 'trading', 'portfolio-risk', 'derivatives', 'credit-banking', 'corporate-finance', 'fin-nlp',
  'crypto-defi', 'macro-policy', 'insurance-household', 'market-structure', 'general']
// Where a work sits in the financial business (figure 2): the stage of the investment and
// trading process it serves, the business segment, and the asset classes it was tested on.
// The stages follow the FSB and IOSCO classifications of AI use cases in finance and the CFA
// Institute's portfolio management process; `base` is general models and platforms.
export const STAGES = ['research', 'signal', 'portfolio', 'trading', 'risk', 'compliance', 'base']
export const SEGMENTS = ['securities', 'banking', 'insurance', 'regulation', 'cross']
export const ASSETS = ['equity', 'bond', 'fx', 'commodity', 'derivative', 'crypto']
export const TASKS = ['forecasting', 'pricing', 'decision', 'signal-mining', 'understanding', 'risk-assessment', 'generation', 'simulation', 'multi-task']

const list = (value) => (Array.isArray(value) ? value : value ? [value] : [])
const text = (value) => String(value ?? '').trim()
const isUrl = (value) => /^https:\/\/[^\s]+$/.test(value)

/** Problems in the milestone file, one line each; empty when it is sound. */
export function checkAtlas(raw) {
  const problems = []
  const entries = list(raw?.entries)
  if (!/^v\d{4}\.\d{2}$/.test(text(raw?.version))) problems.push('version must look like v2026.12')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text(raw?.updated))) problems.push('updated must be a date (YYYY-MM-DD)')
  const ids = new Set()
  for (const entry of entries) {
    const at = `${entry?.id || '(no id)'}:`
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(text(entry?.id))) problems.push(`${at} id must be lower-case words joined by hyphens`)
    if (ids.has(entry.id)) problems.push(`${at} id is used twice`)
    ids.add(entry.id)
    for (const key of ['name', 'zh', 'en']) if (!text(entry[key])) problems.push(`${at} ${key} is empty`)
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(text(entry.date))) problems.push(`${at} date must be YYYY-MM`)
    if (!LANES.includes(entry.lane)) problems.push(`${at} lane must be one of ${LANES.join(', ')}`)
    if (!KINDS.includes(entry.kind)) problems.push(`${at} kind must be one of ${KINDS.join(', ')}`)
    if (!SECTORS.includes(entry.sector)) problems.push(`${at} sector must be one of ${SECTORS.join(', ')}`)
    if (typeof entry.open !== 'boolean') problems.push(`${at} open must be true or false`)
    if (!list(entry.org).length) problems.push(`${at} org is empty`)
    if (!isUrl(text(entry.source))) problems.push(`${at} source must be the https page the entry was checked against`)
    if (text(entry.paper) && !isUrl(text(entry.paper))) problems.push(`${at} paper must be an https link`)
    if (text(entry.openalex) && !/^W\d+$/.test(text(entry.openalex))) problems.push(`${at} openalex must be a work id such as W2768348081`)
    if (text(entry.github) && !/^[\w.-]+\/[\w.-]+$/.test(text(entry.github))) problems.push(`${at} github must be owner/repo`)
    for (const id of list(entry.fd)) if (!DOMAINS.includes(id)) problems.push(`${at} unknown finance domain ${id}`)
    for (const id of list(entry.tt)) if (!TASKS.includes(id)) problems.push(`${at} unknown task ${id}`)
    if (!STAGES.includes(entry.stage)) problems.push(`${at} stage must be one of ${STAGES.join(', ')}`)
    if (!SEGMENTS.includes(entry.segment)) problems.push(`${at} segment must be one of ${SEGMENTS.join(', ')}`)
    for (const id of list(entry.assets)) if (!ASSETS.includes(id)) problems.push(`${at} unknown asset class ${id}`)
    for (const id of list(entry.basis)) if (!BASES.includes(id)) problems.push(`${at} unknown basis ${id}`)
    if (list(entry.basis).length && !text(entry.basis_note)) problems.push(`${at} basis needs basis_note saying why`)
    if (!list(entry.fd).length || !list(entry.tt).length) problems.push(`${at} needs at least one finance domain and one task`)
    for (const link of list(entry.based_on)) {
      if (!text(link?.to)) problems.push(`${at} a based_on entry has no target`)
      if (!EVIDENCE.includes(link?.evidence)) problems.push(`${at} based_on ${link?.to}: evidence must be explicit or lineage`)
      if (link?.evidence === 'lineage' && !text(link?.note)) problems.push(`${at} based_on ${link?.to}: a lineage link needs a note saying why`)
    }
  }
  // A link may point outside the atlas (a general model such as BERT); when it points at a
  // milestone, that milestone must not be the later one.
  const byId = new Map(entries.map((entry) => [entry.id, entry]))
  for (const entry of entries) {
    for (const link of list(entry.based_on)) {
      const target = byId.get(link?.to)
      if (target && text(target.date) > text(entry.date)) problems.push(`${entry.id}: based_on ${link.to}, which came later`)
      if (link?.to === entry.id) problems.push(`${entry.id}: based_on itself`)
    }
  }
  return problems
}

const readJson = (file) => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null)

/** What the page draws: milestones oldest first, links between them, and the figures' date. */
export function loadAtlas(dir = ATLAS_DIR) {
  const file = join(dir, 'milestones.yaml')
  if (!existsSync(file)) return null
  const raw = readYaml(file)
  const problems = checkAtlas(raw)
  if (problems.length) throw new Error(`data/atlas/milestones.yaml:\n  ${problems.join('\n  ')}`)
  const metrics = readJson(join(dir, 'metrics.json')) || { fetched: '', items: {} }
  const ids = new Set(raw.entries.map((entry) => entry.id))
  const entries = raw.entries.map((entry) => {
    const m = metrics.items?.[entry.id] || {}
    const number = (value) => (Number.isFinite(value) ? value : null)
    return {
      id: entry.id, name: text(entry.name), name_en: text(entry.name_en), title: text(entry.title), date: text(entry.date), venue: text(entry.venue), lane: entry.lane, kind: entry.kind,
      org: list(entry.org).map(text), org_en: list(entry.org_en).map(text), sector: entry.sector, open: entry.open,
      paper: text(entry.paper), github: text(entry.github), hf: text(entry.hf), hf_kind: text(m.hf_kind) || 'models',
      fd: list(entry.fd), tt: list(entry.tt), zh: text(entry.zh), en: text(entry.en), source: text(entry.source),
      stars: number(m.stars), cites: number(m.cites), pushed: text(m.pushed), archived: m.archived === true,
      stage: entry.stage, segment: entry.segment, assets: list(entry.assets), basis: list(entry.basis),
      // Links to milestones are drawn; a general model the entry builds on is named in its card.
      from: list(entry.based_on).filter((link) => ids.has(link.to)).map((link) => ({ id: link.to, evidence: link.evidence, note: text(link.note) })),
      base: list(entry.based_on).filter((link) => !ids.has(link.to)).map((link) => text(link.to)),
    }
  }).sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
  return { version: raw.version, updated: raw.updated, fetched: text(metrics.fetched), entries }
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const atlas = loadAtlas()
  if (!atlas) { console.log('No data/atlas/milestones.yaml; the atlas page stays empty.'); process.exit(0) }
  mkdirSync(dirname(PUBLIC_FILE), { recursive: true })
  writeFileSync(PUBLIC_FILE, `${JSON.stringify({
    name: 'AI × Finance Atlas', version: atlas.version, updated: atlas.updated, metrics_fetched: atlas.fetched,
    license: 'CC BY 4.0', source: 'https://quant.hfthnu.com/atlas/', entries: atlas.entries,
  })}\n`)
  console.log(`Atlas ${atlas.version}: ${atlas.entries.length} milestones, ${atlas.entries.reduce((n, e) => n + e.from.length, 0)} links.`)
}
