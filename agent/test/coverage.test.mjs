import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, utimesSync, rmSync, renameSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { indexOf, indexPieces, answer, norm, createCoverage } from '../coverage.mjs'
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

// --- The index is read as a stream and kept compact (12-31: parsed whole, it ran the service out of heap) ---

const text = JSON.stringify(INDEX)
const pieces = (bytes, size) => (function* () { for (let i = 0; i < bytes.length; i += size) yield bytes.subarray(i, i + size) })()
const ASKED = ['10.1145/3770855.3818120', '2601.00001', 'llm alpha-mining agents', 'AlphaMaster', 'Speech Tokenizers', 'Image Classification at Scale',
  'AlphaMaster: Dual Chain Feedback for Scalable and Diverse Alpha Factors Discovery', 'Nothing Like This Anywhere']

test('two keys with one hash do not give a wrong answer: every hit is checked against the paper', () => {
  const plain = indexOf(INDEX), clashing = indexOf(INDEX, { hash: () => 7 })
  for (const q of ASKED) assert.deepEqual(answer(clashing, q), answer(plain, q), q)
  assert.equal(answer(clashing, 'Nothing Like This Anywhere').status, 'not_in_index')
})

test('of two papers under one key the first in the file answers, and a short name two papers share is no match', () => {
  const twice = { ...INDEX, counts: { papers: 4 }, papers: [
    { t: 'Twin: First of Two', s: 'A', y: 2025, d: '10.1000/same', st: 'listed', ds: 'papers', id: 'first' },
    { t: 'Other Paper', s: 'A', y: 2025, a: '2501.00001', st: 'screened' },
    { t: 'Twin: Second of Two', s: 'B', y: 2026, d: '10.1000/same', st: 'studied', ds: 'papers', id: 'second' },
    { t: 'Other Paper', s: 'B', y: 2026, st: 'listed', ds: 'papers', id: 'later-title' },
  ] }
  for (const options of [undefined, { hash: () => 1 }]) {
    const index = indexOf(twice, options)
    assert.equal(answer(index, '10.1000/same').id, 'first')
    assert.equal(answer(index, 'other paper').status, 'screened')
    assert.equal(answer(index, 'Twin').status, 'not_in_index')
  }
})

test('records are found whatever is in their strings and however the file is cut into pieces', async () => {
  const odd = { version: 1, counts: { papers: 4 }, scope: { note: 'braces } ] and "quotes" in the scope' }, papers: [
    { t: '大语言模型与因子挖掘：一个 {框架}', s: '经济研究', y: 2026, st: 'studied', ds: 'journal_papers', id: 'cn-1' },
    { t: 'Quotes "inside" a \\ title, and ] } [ { brackets', s: 'X', y: 2025, d: '10.1000/q"uote', st: 'listed', ds: 'papers', id: 'q' },
    { t: 'Ends with a backslash \\', s: 'X', y: 2025, a: '2502.00002', st: 'screened' },
    { t: 'Émigré Capital: Naïve Flows', s: 'X', y: 2024, st: 'listed', ds: 'papers', id: 'accent', extra: { nested: [1, { deep: ']' }] } },
  ] }
  const whole = indexOf(odd)
  assert.equal(answer(whole, '大语言模型与因子挖掘 一个框架').id, 'cn-1')
  assert.equal(answer(whole, '10.1000/q"uote').id, 'q')
  assert.equal(answer(whole, '2502.00002').status, 'screened')
  assert.equal(answer(whole, 'Emigre Capital').match, 'short_name')
  assert.deepEqual(whole.scope, odd.scope)
  const bytes = Buffer.from(JSON.stringify(odd, null, 1))   // spaces and line breaks between everything
  for (const size of [1, 2, 3, 7, 64, 100000]) {
    const index = await indexPieces(pieces(bytes, size))
    assert.equal(index.size, 4)
    for (const q of ['大语言模型与因子挖掘 一个框架', '10.1000/q"uote', '2502.00002', 'Emigre Capital', 'ends with a backslash', 'nothing']) assert.deepEqual(answer(index, q), answer(whole, q), size + ' ' + q)
  }
})

test('a file that is not a sound index is refused', async () => {
  const from = s => indexPieces(pieces(Buffer.from(s), 50))
  const one = JSON.stringify(INDEX.papers[0]), two = JSON.stringify(INDEX.papers[1])
  const file = (list, counts = '{}') => '{"version":1,"counts":' + counts + ',"scope":{"a":1},"papers":[' + list + ']}'
  assert.equal((await from(file(one + ',' + two, '{"papers":2}'))).size, 2)
  assert.equal((await from(file(''))).size, 0)
  for (const [why, body] of [
    ['a comma after the last paper', file(one + ',' + two + ',')],
    ['no comma between two papers', file(one + two)],
    ['two commas', file(one + ',,' + two)],
    ['a comma first', file(',' + one)],
    ['a count that is not the number of papers', file(one + ',' + two, '{"papers":3}')],
    ['something that is not a paper in the list', file(one + ',5')],
    ['a list in the list', file('[' + one + ']')],
    ['a paper that is not JSON', file('{"t":"x",}')],
    ['cut short inside a paper', file(one + ',' + two).slice(0, -40)],
    ['cut short before the papers', '{"version":1,"scope":{"a":1}'],
    ['no papers', '{"version":1,"scope":{"a":1}}'],
    ['papers that is not a list', '{"scope":{"a":1},"papers":{"t":"x"}}'],
    ['no scope', '{"version":1,"papers":[' + one + ']}'],
    ['something after the end', file(one) + ']'],
    ['not JSON before the papers', '{"version":1,,"scope":{"a":1},"papers":[' + one + ']}'],
    ['not JSON at all', 'not json'],
    ['empty', ''],
  ]) await assert.rejects(from(body), /Coverage index is not valid/, why)
})

test('calls that arrive together read the file once; a bad or missing file keeps the index already loaded', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'coverage-'))
  const file = join(dir, 'coverage-index.json.gz')
  const said = []
  let clock = 0
  // Swapped in whole, the way a deploy does it: a check still reading the file before keeps reading that one,
  // rather than a half-written mix of the two that fails for a reason of its own.
  const put = body => { const next = file + '.next'; writeFileSync(next, body); clock += 5; utimesSync(next, new Date(1.7e12 + clock * 1000), new Date(1.7e12 + clock * 1000)); renameSync(next, file) }
  put(gzipSync(text))
  const coverage = createCoverage(file, { ttl: 0, log: line => said.push(line) })
  const all = await Promise.all(Array.from({ length: 20 }, () => coverage()))
  assert.equal(coverage.loads(), 1)
  assert.ok(all.every(index => index === all[0]))
  assert.equal(answer(all[0], 'AlphaMaster').status, 'studied')

  const settle = async () => { for (let i = 0; i < 50; i++) { await coverage(); await new Promise(done => setTimeout(done, 2)) } return coverage() }
  const one = JSON.stringify(INDEX.papers[0])
  for (const broken of [gzipSync(text).subarray(0, 60), gzipSync('not json'), gzipSync(JSON.stringify({ ...INDEX, scope: undefined })),
    gzipSync(JSON.stringify({ ...INDEX, counts: { papers: 9 } })), gzipSync('{"scope":{"a":1},"papers":[' + one + ',]}'), gzipSync('{"scope":{"a":1},"papers":[' + one + one + ']}')]) {
    said.length = 0
    put(broken)
    assert.equal(await settle(), all[0], 'the index loaded before still answers')
    assert.equal(said.length, 1, 'said once, not at every check')
    assert.match(said[0], /keeping the one loaded before/)
  }
  rmSync(file)
  assert.equal(await settle(), all[0])
  put(gzipSync(JSON.stringify({ ...INDEX, counts: { papers: 1 }, papers: INDEX.papers.slice(0, 1) })))
  const next = await settle()
  assert.notEqual(next, all[0])
  assert.equal(next.size, 1)
})

test('a configured index that is missing or broken fails the call; no index configured says so and answers', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'coverage-'))
  const quiet = { ttl: 0, log: () => {} }
  const tools = file => Object.assign(async () => { throw new Error('no datasets here') }, { coverage: createCoverage(file, quiet) })
  const missing = tools(join(dir, 'not-there.json.gz'))
  await assert.rejects(missing.coverage(), /could not be loaded/)
  await assert.rejects(query(missing, 'check_papers', { papers: ['AlphaMaster'] }), /could not be loaded/)
  await assert.rejects(query(missing, 'report_gap', { papers: [{ title: 'A New SSRN Paper' }] }), /could not be loaded/)
  const broken = join(dir, 'broken.json.gz')
  writeFileSync(broken, gzipSync('{"scope":{"a":1},"papers":[{"t":"x"},]}'))
  await assert.rejects(query(tools(broken), 'check_papers', { papers: ['AlphaMaster'] }), /could not be loaded/)
  // The file turns up later: the next check reads it.
  writeFileSync(join(dir, 'not-there.json.gz'), gzipSync(text))
  assert.equal((await query(missing, 'check_papers', { papers: ['AlphaMaster'] })).index_loaded, true)
  assert.equal(await createCoverage(undefined)(), null)
})

test('an index of 210,000 papers loads and answers in a process with 64 MB of heap', () => {
  const dir = mkdtempSync(join(tmpdir(), 'coverage-'))
  const file = join(dir, 'big.json.gz')
  const total = 210000, word = n => 'w' + (n * 2654435761 % 60000).toString(36)
  const list = Array.from({ length: total }, (_, i) => JSON.stringify({
    t: 'Paper ' + i + ': ' + Array.from({ length: 9 }, (_, k) => word(i * 9 + k)).join(' '), s: 'Venue ' + i % 40, y: 2020 + i % 7,
    ...(i % 2 && { d: '10.1000/x.' + i }), ...(i % 3 === 0 && { a: '2' + String(i).padStart(3, '0').slice(-3) + '.' + String(i).padStart(5, '0') }),
    u: 'https://example.org/papers/' + i, st: i % 5 ? 'screened' : 'listed', ...(i % 5 === 0 && { ds: 'papers', id: 'p' + i }) }))
  writeFileSync(file, gzipSync('{"version":1,"counts":{"papers":' + total + '},"scope":{"a":1},"papers":[' + list.join(',') + ']}'))
  const script = `
    import { createCoverage, answer } from ${JSON.stringify(new URL('../coverage.mjs', import.meta.url).href)}
    const index = await createCoverage(${JSON.stringify(file)})()
    const say = q => answer(index, q)
    console.log(JSON.stringify([index.size, say('10.1000/x.199999').title.slice(0, 12), say('paper 5').id, say('Paper 123456').match,
      say('${'Paper 777: ' + Array.from({ length: 9 }, (_, k) => word(777 * 9 + k)).join(' ')} extra').match, say('nothing of the kind here').status]))`
  const run = spawnSync(process.execPath, ['--max-old-space-size=64', '--input-type=module', '-e', script], { encoding: 'utf8', cwd: fileURLToPath(new URL('..', import.meta.url)) })
  assert.equal(run.status, 0, run.stderr.slice(-400))
  assert.deepEqual(JSON.parse(run.stdout), [total, 'Paper 199999', 'p5', 'short_name', 'approximate', 'not_in_index'])
  rmSync(dir, { recursive: true })
})
