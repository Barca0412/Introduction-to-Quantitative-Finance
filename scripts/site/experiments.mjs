// Experiment conditions read from the full text of papers: what a reader needs
// before comparing two results. One JSON file per batch in data/experiments/
// (format: data/experiments/README.md). A field that the paper does not state
// is null and stays null: nothing here may be guessed.
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

export const EXPERIMENTS_DIR = fileURLToPath(new URL('../../data/experiments/', import.meta.url))

// name -> what the value is. Every field is { value, where } or null (not stated).
export const FIELDS = {
  task: 'What is predicted or decided, in the paper\'s words',
  markets: 'Markets the experiments use (list)',
  universe: 'Stock pool or asset universe, e.g. CSI 300 constituents',
  frequency: 'Data frequency, e.g. daily, 5-minute, tick',
  period_train: 'Training period',
  period_validation: 'Validation period',
  period_test: 'Test period',
  data_sources: 'Where the data comes from (list)',
  baselines: 'Methods compared against (list)',
  metrics: 'Evaluation metrics reported (list)',
  transaction_costs: 'Cost assumption used in backtests, or the statement that costs are ignored',
  out_of_sample: 'How out-of-sample performance is tested, or the statement that it is not',
}
export const CODE_STATUS = ['none', 'stated_by_authors', 'link_confirmed', 'run_verified']
const LISTS = ['markets', 'data_sources', 'baselines', 'metrics']

const fail = (file, text) => { throw new Error('data/experiments/' + file + ': ' + text) }

/** Throws on anything a reader of the batch could be misled by. */
export function validate(batch, file = 'batch') {
  if (!batch || typeof batch.batch !== 'string' || !batch.batch) fail(file, 'batch name missing')
  if (typeof batch.extracted_by !== 'string' || !batch.extracted_by) fail(file, 'extracted_by missing (model or person)')
  if (typeof batch.review !== 'string' || !batch.review) fail(file, 'review missing: say who checked how many, or "not reviewed by a person"')
  if (!Array.isArray(batch.papers)) fail(file, 'papers must be a list')
  const seen = new Set()
  for (const paper of batch.papers) {
    const at = 'paper ' + paper?.id
    if (typeof paper?.id !== 'string' || !paper.id) fail(file, 'a paper has no id')
    if (seen.has(paper.id)) fail(file, at + ' appears twice')
    seen.add(paper.id)
    if (typeof paper.source !== 'string' || !/^https:\/\//.test(paper.source)) fail(file, at + ': source must be the URL of the text that was read')
    if (!CODE_STATUS.includes(paper.code_status)) fail(file, at + ': code_status must be one of ' + CODE_STATUS.join(', '))
    if (!paper.fields || typeof paper.fields !== 'object') fail(file, at + ': fields missing')
    for (const name of Object.keys(paper.fields)) if (!Object.hasOwn(FIELDS, name)) fail(file, at + ': unknown field ' + name)
    for (const name of Object.keys(FIELDS)) {
      const field = paper.fields[name]
      if (field === undefined) fail(file, at + ': ' + name + ' missing (write null when the paper does not state it)')
      if (field === null) continue
      const empty = LISTS.includes(name) ? !Array.isArray(field.value) || !field.value.length || field.value.some(v => typeof v !== 'string' || !v)
        : typeof field.value !== 'string' || !field.value
      if (empty) fail(file, at + ': ' + name + ' has no value (write null when the paper does not state it)')
      const where = field.where
      if (!where || !(Number.isInteger(where.page) && where.page > 0) && !where.section && !where.table) {
        fail(file, at + ': ' + name + ' needs where it was found (page, section or table)')
      }
    }
  }
  return batch
}

/** id -> experiment conditions, from every batch file. null when there is none. */
export function loadExperiments(dir = EXPERIMENTS_DIR) {
  if (!existsSync(dir)) return null
  const papers = {}
  for (const file of readdirSync(dir).filter(f => f.endsWith('.json')).sort()) {
    const batch = validate(JSON.parse(readFileSync(join(dir, file), 'utf8')), file)
    for (const { id, ...rest } of batch.papers) papers[id] = { ...rest, batch: batch.batch, extracted_by: batch.extracted_by, review: batch.review }
  }
  return Object.keys(papers).length ? { fields: FIELDS, code_status: CODE_STATUS, papers } : null
}

// node scripts/site/experiments.mjs candidates --task signal-mining --method llm,llm-agent
// Lists the papers of a direction that have no experiment conditions yet.
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: { task: { type: 'string' }, method: { type: 'string' }, domain: { type: 'string' } } })
  if (positionals[0] === 'check') {
    const loaded = loadExperiments()
    console.log(loaded ? Object.keys(loaded.papers).length + ' papers with experiment conditions, all valid' : 'no batches yet')
  } else if (positionals[0] === 'candidates') {
    const { loadRadar } = await import('./paper_pages.mjs')
    const radar = loadRadar()
    if (!radar) throw new Error('No radar data: run the site data build first')
    const done = loadExperiments()?.papers || {}
    const any = (have, want) => !want || want.split(',').some(w => (have || []).includes(w))
    const rows = radar.papers.map(p => p.record).filter(r => !done[r.id] && any(r.tt, values.task) && any(r.m, values.method) && any(r.fd, values.domain))
    for (const r of rows) console.log([r.id, r.d, r.u, r.t].join('\t'))
    console.error(rows.length + ' papers without experiment conditions')
  } else {
    console.error('Usage: node scripts/site/experiments.mjs (check | candidates [--task ID] [--method ID,ID] [--domain ID])')
    process.exitCode = 1
  }
}
