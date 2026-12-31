// The site's own pages of the AI × finance papers that are not on the radar (scripts/site/paper_library.mjs).
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { csPaperDataset, libraryPaperDataset } from '../public_sections.mjs'
import { PAPERS_FILE, libraryPageFinder, libraryRoutes, librarySlugOfPath, libraryView, meetingAuthors, slugFor } from '../paper_library.mjs'
import { MESSAGES } from '../../../docs/.vitepress/theme/i18n/messages/index.mjs'

test('a paper page address is readable, short and never given twice', () => {
  const taken = new Set()
  const row = { key: 'v:10.1/x', venue: 'aaai', year: 2020, t: 'Energy and Policy Considerations for Modern Deep Learning Research' }
  const a = slugFor(row, taken); taken.add(a)
  assert.equal(a, 'aaai-2020-energy-and-policy-considerations-for-modern-deep-learning')
  const b = slugFor({ ...row, key: 'v:10.1/y' }, taken)
  assert.equal(b, `${a}-2`)
  const zh = slugFor({ key: 'm:cicf:12:2024:x', venue: 'cicf', year: 2024, t: '数字金融与企业创新' }, taken)
  assert.match(zh, /^cicf-2024-[0-9a-f]{8}$/)
  assert.equal(librarySlugOfPath('/paper/aaai-2020-x/'), 'aaai-2020-x')
  assert.equal(librarySlugOfPath('paper/aaai-2020-x/index.md'), 'aaai-2020-x')
  assert.equal(librarySlugOfPath('/arxiv/paper/2612.1/'), '')
})

test('similar papers on the radar link to arXiv when this build has no page for them', () => {
  const paper = { s: 'icml-2024-x', k: 'v:x', src: 'venue', v: 'icml', vn: 'ICML', y: 2024, t: 'X', a: [], zh: '概括', near: ['r:2612.00001', 'r:2612.00002', 'kdd-2023-y', 'gone'] }
  const known = { 'r:2612.00001': ['On the radar', 'arXiv', 2026], 'r:2612.00002': ['Not built here', 'arXiv', 2026], 'kdd-2023-y': { t: 'Library', vn: 'KDD', y: 2023 } }
  const view = libraryView(paper, 'en', new Set(['2612.00001']), '', (id) => known[id] || null)
  assert.deepEqual(view.similar.map((s) => s.href), ['/en/arxiv/paper/2612.00001/', 'https://arxiv.org/abs/2612.00002', '/en/paper/kdd-2023-y/'])
  assert.equal(view.summary, '', 'no English summary: the English page has none')
  assert.equal(libraryView(paper, 'zh').summary, '概括')
})

test('a workshop paper has a page that says so and is not on the research map', () => {
  const view = libraryView({ s: 'emnlp-2026-x', k: 'v:x', src: 'venue', v: 'emnlp', vn: 'EMNLP Workshop', tr: 'workshop', y: 2026, t: 'X', a: [] }, 'zh')
  assert.equal(view.workshop, true)
  assert.equal(view.onMap, false)
  assert.equal(view.venue, 'EMNLP Workshop')
  assert.equal(libraryView({ s: 'emnlp-2026-y', k: 'v:y', src: 'venue', v: 'emnlp', vn: 'EMNLP', y: 2026, t: 'Y', a: [], map: 1 }, 'zh').workshop, false)
})

test('a conference list row finds its page by DOI, else by the same title at the same venue', () => {
  const pageOf = libraryPageFinder([
    { s: 'aaai-2020-x', v: 'aaai', doi: '10.1609/AAAI.v34i02.5587', t: 'Adaptive Quantitative Trading' },
    { s: 'icaif-2024-y', v: 'icaif', t: 'Market Making: A Survey' },
  ])
  assert.equal(pageOf({ id: 'doi:10.1609/aaai.v34i02.5587', u: '', venue: 'aaai', t: 'Another title' }), 'aaai-2020-x', 'the DOI in the id')
  assert.equal(pageOf({ id: 'x:1', u: 'https://doi.org/10.1609/aaai.v34i02.5587', venue: 'aaai', t: '' }), 'aaai-2020-x', 'the DOI in the link')
  assert.equal(pageOf({ id: 'x:2', u: 'https://example.org/p', venue: 'icaif', t: 'Market making - a survey' }), 'icaif-2024-y', 'case and punctuation apart')
  assert.equal(pageOf({ id: 'x:3', u: '', venue: 'kdd', t: 'Market Making: A Survey' }), '', 'the same title at another venue is another paper')
  assert.equal(pageOf({ id: 'doi:10.1/none', u: '', venue: 'aaai', t: 'Unknown' }), '')
})

test('a meeting paper takes its authors from the conference list, in English on the English page', () => {
  const paper = { s: 'cfam-2026-x', k: 'm:x', src: 'meeting', v: 'cfam', vn: 'CFAM', y: 2026, t: '数字金融——与创新', a: ['邓国营', '李欣媛', '徐畅', '王某 等'] }
  const now = meetingAuthors([{ s: 'cfam', y: 2026, t: '数字金融与创新', a: '邓国营, 李欣媛, 徐畅, 欧阳红兵 等', ae: ['Guoying Deng', 'Xinyuan Li', 'Chang Xu', 'Hongbing Ouyang'] }])
  const en = libraryView(paper, 'en', null, '', undefined, now)
  assert.deepEqual([en.authors, en.moreAuthors], [['Guoying Deng', 'Xinyuan Li', 'Chang Xu', 'Hongbing Ouyang'], ' et al.'])
  const zh = libraryView(paper, 'zh', null, '', undefined, now)
  assert.deepEqual([zh.authors, zh.moreAuthors], [['邓国营', '李欣媛', '徐畅', '欧阳红兵'], ' 等'])
  const other = libraryView({ ...paper, t: 'Not in the list', a: ['XI DONG', 'Ann Lee 等'] }, 'en', null, '', undefined, now)
  assert.deepEqual([other.authors, other.moreAuthors], [['Xi Dong', 'Ann Lee'], ' et al.'], 'a paper the list lacks keeps its own names')
  assert.equal(now({ ...paper, src: 'venue' }), null)
})

test('a Chinese title and session name are English on the English page, with the title as printed below', () => {
  const paper = { s: 'cfam-2026-x', k: 'm:x', src: 'meeting', v: 'cfam', vn: 'CFAM', y: 2026, t: '数字金融与创新', se: '公司金融2', sp: '/library/session?m=cfam-2026&s=7', a: ['邓国营'], near: ['cfam-2026-y', 'cfam-2026-z'] }
  const other = { ...paper, s: 'cfam-2026-y', t: '绿色信贷', near: [] }
  const latin = { ...paper, s: 'cfam-2026-z', t: 'Banks', near: [] }
  const list = [{ s: 'cfam', y: 2026, t: paper.t, te: 'Digital Finance and Innovation', se: '公司金融2', see: 'Corporate Finance 2', si: '7', a: '邓国营', ae: ['Guoying Deng'] }, { s: 'cfam', y: 2026, t: other.t, te: 'Green Credit', si: '8', a: '邓国营' }]
  const lookup = (id) => ({ [other.s]: other, [latin.s]: latin })[id] || null
  const en = libraryView(paper, 'en', null, '', lookup, meetingAuthors(list))
  assert.deepEqual([en.title, en.titleOriginal, en.session], ['Digital Finance and Innovation', paper.t, 'Corporate Finance 2'])
  assert.deepEqual(en.similar.map((s) => s.title), ['Green Credit', 'Banks'])
  const zh = libraryView(paper, 'zh', null, '', lookup, meetingAuthors(list))
  assert.deepEqual([zh.title, zh.titleOriginal, zh.session, zh.similar[0].title], [paper.t, '', '公司金融2', '绿色信贷'])
  const bare = libraryView(paper, 'en')
  assert.deepEqual([bare.title, bare.titleOriginal, bare.session], [paper.t, '', '公司金融2'], 'without the list the printed title shows')
})

test('a meeting paper takes its session from the conference list, on its page and in the Agent data', () => {
  const paper = { s: 'afa-2019-x', k: 'm:x', src: 'meeting', v: 'afa', vn: 'AFA', y: 2019, t: 'Emerging Risks', a: ['Kathleen Hanley', 'Gerard Hoberg', 'Tyler Muir 等'], se: '点评人：某某 某大学', sp: '/library/session?m=afa-2019&s=2' }
  const missing = { ...paper, s: 'afa-2019-y', t: 'Not in the list', se: 'Banking' }
  const now = meetingAuthors([{ s: 'afa', y: 2019, t: 'Emerging Risks', a: 'Kathleen Hanley, Gerard Hoberg', si: '2', se: 'Financial Stability' },
    { s: 'afa', y: 2019, t: 'Emerging Risks', a: 'Kathleen Hanley, Gerard Hoberg', si: '9', se: 'Poster Session' }])
  assert.equal(libraryView(paper, 'zh', null, '', undefined, now).session, 'Financial Stability')
  assert.equal(libraryView(missing, 'zh', null, '', undefined, now).session, 'Banking')
  // The authors only: papers.json kept the discussants of 27 AFA papers among them.
  const { records } = libraryPaperDataset({ built: '2026-12-23', papers: [paper, missing] }, new Set(), undefined, now)
  assert.deepEqual(records.map((r) => [r.authors, r.session]), [[['Kathleen Hanley', 'Gerard Hoberg'], 'Financial Stability'], [paper.a, 'Banking']])
})

test('every message of the paper pages exists in both languages', () => {
  const keys = (code) => Object.keys(MESSAGES[code]).filter((k) => k.startsWith('libPaper.')).sort()
  assert.ok(keys('zh').length > 20)
  assert.deepEqual(keys('zh'), keys('en'))
})

test('the paper pages data: unique slugs, required fields, links that resolve', { skip: !existsSync(PAPERS_FILE) }, () => {
  const { papers, radar } = JSON.parse(readFileSync(PAPERS_FILE, 'utf8'))
  const slugs = new Set(papers.map((p) => p.s))
  assert.equal(slugs.size, papers.length, 'slugs are unique')
  assert.equal(new Set(papers.map((p) => p.k)).size, papers.length, 'keys are unique (a meeting session no longer shares one)')
  for (const p of papers) {
    assert.ok(p.t && p.vn && p.y, `${p.s}: title, venue and year`)
    assert.match(p.s, /^[a-z0-9-]+$/, `${p.s}: a plain address`)
    for (const id of p.near || []) assert.ok(id.startsWith('r:') ? radar[id.slice(2)] : slugs.has(id), `${p.s}: similar paper ${id} is known`)
    assert.ok(!('ab' in p) && !('abstract' in p), `${p.s}: no abstract is published`)
  }
  const routes = libraryRoutes('zh')
  assert.equal(routes.length, papers.length)
})

test('authors the proceedings of a computer-science conference run together are parted', () => {
  const rows = [{ id: '1', venue: 'neurips', year: 2026, t: 'T', a: ['Zhaowei Liu', 'HaitaoYang'], ai: 'yes' }, { id: '2', venue: 'acl', year: 2026, t: 'U', ai: 'no' }]
  assert.deepEqual(csPaperDataset({ date: '2026-12-31', rows }).records.map((r) => r.authors), [['Zhaowei Liu', 'Haitao Yang'], []])
})
