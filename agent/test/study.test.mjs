// get_paper returns what the site read from a paper's full text (scripts/site/arxiv_study.mjs),
// read from the snapshot one part at a time. Run with `npm --prefix agent test`.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeSnapshot, STUDY_PART_BYTES } from '../../scripts/site/public_data.mjs'
import { publicStudies } from '../../scripts/site/agent_data.mjs'
import { query, tools } from '../queries.mjs'
import { P, fixture, datasets } from './fixture.mjs'

const study = (question) => ({
  type: 'method', question_zh: question + '（中文）', question_en: question,
  task: { input_zh: '日度价格', input_en: 'Daily prices', output_zh: '下一日收益', output_en: 'Next-day return' },
  results: [{ table: 'Table 2', dataset: 'CSI 300', metric: 'IC', ours: '0.061', baseline: 'GP', baseline_value: '0.042', better: 'higher' }],
  limitations: [{ text_zh: '只用 A 股', text_en: 'A-shares only', where: '§6' }],
})

test('get_paper adds the breakdown when the site has one, in one language when asked', async () => {
  const { get } = fixture({ studies: { [P.mining.id]: study('Can LLMs mine alphas?') } })
  const both = await query(get, 'get_paper', { id: P.mining.id })
  assert.equal(both.has_study, true)
  assert.equal(both.study.question_en, 'Can LLMs mine alphas?')
  assert.equal(both.study.results[0].baseline_value, '0.042')
  const zh = await query(get, 'get_paper', { id: P.mining.id, lang: 'zh' })
  assert.equal(zh.study.question, 'Can LLMs mine alphas?（中文）')
  assert.deepEqual(zh.study.task, { input: '日度价格', output: '下一日收益' })
  assert.deepEqual(zh.study.limitations, [{ text: '只用 A 股', where: '§6' }])
  assert.equal(zh.paper.id, P.mining.id)
  // A paper without a breakdown comes back as before.
  const plain = await query(get, 'get_paper', { id: P.genetic.id })
  assert.equal(plain.has_study, false)
  assert.ok(!('study' in plain))
  assert.match(tools.get_paper.description, /`study` adds/)
})

test('a snapshot without breakdowns, or a store without them, still answers get_paper', async () => {
  const { get, catalog } = fixture()
  assert.ok(!('studies' in catalog))
  assert.equal((await query(get, 'get_paper', { id: P.mining.id })).has_study, false)
  const bare = async name => (await fixture().get(name))
  assert.equal((await query(bare, 'get_paper', { id: P.mining.id })).has_study, false)
})

test('breakdowns are split into parts with an index, and a changed part is refused', async () => {
  const filler = 'x'.repeat(Math.ceil(STUDY_PART_BYTES / 3))
  const many = Object.fromEntries(Object.values(P).map(p => [p.id, { ...study(p.id), note: filler }]))
  const { dir, catalog, get } = fixture({ studies: many })
  assert.ok(catalog.studies.parts.length > 1)
  assert.equal(catalog.studies.count, Object.keys(many).length)
  assert.ok(catalog.studies.parts.every(part => part.bytes <= STUDY_PART_BYTES + 64))
  assert.deepEqual(Object.keys(catalog.studies.index).sort(), Object.keys(many).sort())
  assert.equal((await get.study(P.options.id)).question_en, P.options.id)
  assert.equal(Object.keys(await get.studies()).length, Object.keys(many).length)
  // Same input, same files.
  assert.deepEqual(writeSnapshot(dir, datasets(), {}, many).studies, catalog.studies)
  const victim = catalog.studies.parts[catalog.studies.index[P.banking.id]].file
  writeFileSync(join(dir, victim), readFileSync(join(dir, victim), 'utf8').replace('x', 'y'))
  const fresh = fixture({ studies: many })
  for (const file of readdirSync(fresh.dir)) if (file === victim) writeFileSync(join(fresh.dir, file), readFileSync(join(dir, victim)))
  await assert.rejects(fresh.get.study(P.banking.id), /integrity/)
})

test('publicStudies keys breakdowns by the published papers\' IDs, DOI papers included', () => {
  const papers = { records: [{ id: '2612.00001' }, { id: 'doi:10.1145/1.2' }, { id: 'nber:w1' }] }
  const studies = new Map([
    ['2612.00001', { v: 2, by: 'model', from: 'answer.json', equations_from: 'tex', ...study('a') }],
    ['doi_10.1145_1.2', study('b')],
    ['2612.99999', study('not published')],
  ])
  const found = publicStudies(papers, studies)
  assert.deepEqual(Object.keys(found).sort(), ['2612.00001', 'doi:10.1145/1.2'])
  assert.ok(!('by' in found['2612.00001']) && !('from' in found['2612.00001']) && !('v' in found['2612.00001']))
  assert.equal(publicStudies(papers, new Map()), null)
  assert.equal(publicStudies(null, studies), null)
})

test('get_paper_code also gives the links the site found in the full text, kept apart from the abstract', async () => {
  const read = { ...study('Factors with anchors'), code: { links: ['https://github.com/example/lexicon'], data_links: ['https://example.org/data'], third_party: ['https://github.com/other/tool'] } }
  const { get } = fixture({ studies: { [P.genetic.id]: read } })
  const { papers } = await query(get, 'get_paper_code', { ids: [P.genetic.id, P.options.id] })
  const [withStudy, plain] = papers
  assert.deepEqual(withStudy.full_text.links, ['https://github.com/example/lexicon'])
  assert.deepEqual(withStudy.full_text.data_links, ['https://example.org/data'])
  assert.deepEqual(withStudy.full_text.third_party, ['https://github.com/other/tool'])
  assert.equal(withStudy.says_code_is_released, true)
  // A link in the full text is enough: no "closest papers with code" for it.
  assert.ok(!('closest_papers_with_code' in withStudy))
  // A paper the site has not read in full comes back as before.
  assert.ok(!('full_text' in plain))
})

test('local study calls share a read, retain only recent papers and retry after a bad part', async () => {
  const studies = Object.fromEntries(Array.from({ length: 66 }, (_, i) => ['paper-' + i, study('q' + i)]))
  const { dir, catalog, get } = fixture({ studies })
  assert.equal(catalog.studies.parts.length, 1)
  const [a, b] = await Promise.all([get.study('paper-0'), get.study('paper-0')])
  assert.equal(a, b)
  await Promise.all(Object.keys(studies).slice(1).map(id => get.study(id)))
  const file = join(dir, catalog.studies.parts[0].file)
  const original = readFileSync(file)
  writeFileSync(file, 'bad part')
  assert.equal((await get.study('paper-65')).question_en, 'q65')
  await assert.rejects(get.study('paper-0'), /integrity/)
  writeFileSync(file, original)
  assert.deepEqual(await get.study('paper-0'), a)
  assert.deepEqual(await get.studies(), studies)
})
