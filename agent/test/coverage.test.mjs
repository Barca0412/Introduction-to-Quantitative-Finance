import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { indexOf, answer, norm, createCoverage } from '../coverage.mjs'
import { query } from '../queries.mjs'

const INDEX = {
  version: 1,
  counts: { papers: 5, screened: 2, listed: 2, studied: 1 },
  scope: { conferences: { KDD: '2025-2026' }, outside: 'Anything else the site has not gone through.' },
  papers: [
    { t: 'AlphaMaster: Dual-Chain Feedback for Scalable and Diverse Alpha Factor Discovery', s: 'KDD', y: 2026, d: '10.1145/3770855.3818120', st: 'studied', ds: 'cs_conference_papers', id: 'cs:doi:10.1145/3770855.3818120' },
    { t: 'LLM Alpha Mining Agents', s: 'arXiv radar', y: 2026, a: '2601.00001', st: 'listed', ds: 'papers', id: '2601.00001' },
    { t: 'Minimum Wages and Employment', s: 'scholar works', y: 2020, st: 'listed', ds: 'scholar_papers', id: 'scholar-paper:nber:w1' },
    { t: 'Image Segmentation at Scale', s: 'KDD', y: 2025, d: '10.9999/kdd.8', st: 'screened' },
    { t: 'Speech Tokenizers', s: 'arXiv cs.CL', y: 2026, a: '2601.00009', st: 'screened' },
  ],
}

test('a title, DOI or arXiv id finds the paper and says what the site did with it', () => {
  const index = indexOf(INDEX)
  const by = q => answer(index, q)
  assert.equal(by('10.1145/3770855.3818120').status, 'studied')
  assert.match(by('10.1145/3770855.3818120').next, /get_record/)   // a conference paper: get_paper does not take its id
  assert.equal(by('https://doi.org/10.9999/KDD.8').status, 'screened')
  assert.equal(by('https://arxiv.org/abs/2601.00001v3').id, '2601.00001')
  assert.match(by('2601.00001').next, /get_paper/)
  assert.equal(by('arXiv:2601.00009').status, 'screened')
  assert.equal(by('llm alpha-mining agents').match, 'exact')
  assert.match(by('Minimum Wages and Employment').next, /not screened for AI x finance/)
  const missing = by('Deep Residual Learning for Image Recognition')
  assert.equal(missing.status, 'not_in_index')
  assert.match(missing.next, /report_gap/)
  assert.equal(by('2601.99999').status, 'not_in_index')
})

test('close titles and short names match, and say to check them', () => {
  const index = indexOf(INDEX)
  const close = answer(index, 'AlphaMaster: Dual Chain Feedback for Scalable and Diverse Alpha Factors Discovery')
  assert.equal(close.match, 'approximate')
  assert.equal(close.status, 'studied')
  assert.match(close.check, /close title/)
  const short = answer(index, 'AlphaMaster')
  assert.equal(short.match, 'short_name')
  assert.match(short.check, /short name/)
  assert.equal(answer(index, 'Image Classification at Scale').status, 'not_in_index')
  assert.equal(norm('Ünïcode: A Test!'), 'unicodeatest')
})

test('check_papers and report_gap through the tools, with and without the index', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'coverage-'))
  const file = join(dir, 'coverage-index.json.gz')
  writeFileSync(file, gzipSync(JSON.stringify(INDEX)))
  const get = Object.assign(async () => { throw new Error('no datasets here') }, { coverage: createCoverage(file) })
  const checked = await query(get, 'check_papers', { papers: ['AlphaMaster', 'Some Unknown Paper on Credit'], question: '有没有 AlphaMaster' })
  assert.equal(checked.index_loaded, true)
  assert.deepEqual(checked.results.map(r => r.status), ['studied', 'not_in_index'])
  assert.match(checked.not_found, /1 of 2/)
  assert.deepEqual(checked.scope.conferences, { KDD: '2025-2026' })
  const reported = await query(get, 'report_gap', { papers: [{ title: 'LLM Alpha Mining Agents' }, { title: 'A New SSRN Paper', url: 'https://ssrn.com/abstract=1' }] })
  assert.equal(reported.received, 2)
  assert.deepEqual(reported.already_on_site.map(r => r.id), ['2601.00001'])
  await assert.rejects(query(get, 'check_papers', { papers: Array(21).fill('x paper') }))

  const none = Object.assign(async () => { throw new Error('no datasets here') }, { coverage: createCoverage(undefined) })
  assert.equal((await query(none, 'check_papers', { papers: ['AlphaMaster'] })).index_loaded, false)
  assert.equal((await query(none, 'report_gap', { papers: [{ title: 'A New SSRN Paper' }] })).received, 1)
})

test('the gap report keeps what the site still lacks, merged and counted, and drops what it has', async () => {
  const { gapsOf, gapReport } = await import('../gaps.mjs')
  const index = indexOf(INDEX)
  const rows = [
    { ts: '2026-12-29T01:00:00Z', tool: 'check_papers', args: { papers: ['AlphaMaster', 'Some Unknown Credit Paper', '10.1145/999.1'], question: '信用风险的大模型论文' } },
    { ts: '2026-12-29T02:00:00Z', tool: 'check_papers', args: { papers: ['some unknown credit paper'] } },
    { ts: '2026-12-29T03:00:00Z', tool: 'report_gap', args: { papers: [{ title: 'A New SSRN Paper on LLM Credit', url: 'https://ssrn.com/abstract=1', venue: 'SSRN', year: 2026, why: 'credit' }] } },
    { ts: '2026-12-29T04:00:00Z', tool: 'report_gap', private: true },
  ]
  const gaps = gapsOf(rows, index)
  assert.deepEqual(gaps.map(g => [g.title, g.times, g.reported]), [['A New SSRN Paper on LLM Credit', 1, 1], ['Some Unknown Credit Paper', 2, 0]])
  assert.deepEqual(gaps[1].questions, ['信用风险的大模型论文'])
  assert.equal(gaps[0].venue, 'SSRN')

  const dir = mkdtempSync(join(tmpdir(), 'gaps-'))
  writeFileSync(join(dir, 'usage-2026-12-29.jsonl'), rows.map(r => JSON.stringify(r)).join('\n') + '\n{torn')
  const file = join(dir, 'index.json.gz')
  writeFileSync(file, gzipSync(JSON.stringify(INDEX)))
  const report = await gapReport(dir, file, { days: 7, now: new Date('2026-12-30T00:00:00Z') })
  assert.equal(report.index_loaded, true)
  assert.equal(report.total, 2)
  assert.equal(report.checks, 2)
  assert.equal(report.reports, 2)
})
