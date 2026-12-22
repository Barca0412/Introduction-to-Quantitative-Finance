// 学者名录 and 会议论文 → 计算机会议 (scripts/research/release.py → library.data.js). Run with `npm run test:site`.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { researchSummary } from '../../../docs/.vitepress/theme/library.data.js'
import { AUTHORS_KEPT, scholarPapers } from '../scholar_papers.mjs'
import messages from '../../../docs/.vitepress/theme/i18n/messages/resources.mjs'
import home from '../../../docs/.vitepress/theme/i18n/messages/home.mjs'
import people from '../../../docs/.vitepress/theme/i18n/messages/people.mjs'

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'research-'))
  const person = (id, field, org, ai = field === 'cs') => ({ id, name: id, zh: '', org, field, programs: field === 'cs' ? [] : ['asset-pricing'],
    fin: field !== 'cs', ai, xt: ai ? ['trading'] : [], n: 2, nf: 1, nx: Number(ai) })
  const topics = Array.from({ length: 10 }, (_, i) => ({ id: `t${i}`, zh: `t${i}`, en: `t${i}`, count: 10 - i }))
  writeFileSync(join(dir, 'scholars.json'), JSON.stringify({ date: '2026-12-20', roster: 1901, topics,
    programmes: [{ id: 'asset-pricing', zh: '资产定价', en: 'Asset Pricing', in: true, count: 3 }, { id: 'labor-studies', zh: '劳动经济学', en: 'Labor Studies', in: false, count: 0 }],
    groups: [{ id: 'Behavioral Finance', zh: '行为金融', en: 'Behavioral Finance' }], sources: { roster: 'https://www.nber.org/affiliated-scholars' },
    people: [person('a', 'econ', 'Harvard'), person('b', 'econ', 'Harvard'), person('c', 'econ', 'MIT', true), person('x', 'cs', 'NTU')] }))
  writeFileSync(join(dir, 'scholar-works.json'), JSON.stringify({ works: [
    { id: 'w1', p: ['a', 'b'], f: 1, x: 0 }, { id: 'w2', p: ['c'], f: 0, x: 0 }, { id: 'w3', p: ['x'], f: 1, x: 1 }] }))
  writeFileSync(join(dir, 'cs-conferences.json'), JSON.stringify({ date: '2026-12-20', venues: {}, rows: [
    { venue: 'kdd', year: 2021, ai: 'yes' }, { venue: 'acl', year: 2025, ai: 'pending' }, { venue: 'kdd', year: 2026, ai: 'no' }] }))
  return dir
}

test('the summary counts each group apart, and a paper by two scholars once', () => {
  const r = researchSummary(fixture())
  assert.deepEqual(r.scholars.finance, { count: 3, orgs: 2, finance: 1, cross: 0 })
  // An economist with an AI × finance paper is in both halves.
  assert.deepEqual(r.scholars.ai, { count: 2, orgs: 2, finance: 1, cross: 1 })
  assert.equal(r.scholars.count, 4)
  assert.deepEqual(r.cs, { date: '2026-12-20', count: 3, venues: 2, from: 2021, to: 2026, ai: { yes: 1, no: 1, pending: 1 } })
})

test('the summary carries the NBER coverage and the eight largest topics', () => {
  const r = researchSummary(fixture())
  assert.equal(r.scholars.scope.roster, 1901)
  assert.deepEqual(r.scholars.scope.programmes.map((x) => x.in), [true, false])
  assert.equal(r.scholars.scope.groups.length, 1)
  assert.deepEqual(r.scholars.topics.map((x) => x.id), ['t0', 't1', 't2', 't3', 't4', 't5', 't6', 't7'])
})

test('the coverage and topic texts exist in both languages', () => {
  const keys = (lang) => Object.keys(messages[lang]).filter((k) => /^(sc|tp|sl)[A-Z]/.test(k)).sort()
  assert.ok(keys('zh').length >= 14)
  assert.deepEqual(keys('zh'), keys('en'))
})

test('without restored data both parts are empty, not an error', () => {
  const r = researchSummary(mkdtempSync(join(tmpdir(), 'research-none-')))
  assert.equal(r.scholars, null)
  assert.equal(r.cs, null)
})

// The three fields keep one meaning across the site: 金融学, 计算机, AI × 金融.
test('labels say both what the material is and which field it belongs to', () => {
  const zh = messages.zh
  assert.equal(zh.typePapers, '金融经济期刊与工作论文')
  assert.equal(zh.typeConferences, '会议论文')
  assert.equal(zh.typeScholars, '学者名录')
  assert.deepEqual([zh.cfKindFinance, zh.cfKindCs], ['金融学会议', '计算机会议 · 金融相关'])
  assert.deepEqual([zh.slKindFinance, zh.slKindCs], ['金融学者', 'AI × 金融学者'])
  assert.equal(home.zh.ribbonAccepted, '篇 AI × 金融论文获顶会录用')
  assert.equal(people.zh.title, '论文作者与机构')
  assert.equal(messages.en.typeScholars, 'Scholar directory')
  // The CS page says why its count differs from the radar's.
  assert.match(zh.ccLead({ n: 14, from: 2019, to: 2026 }), /论文雷达只收录 AI × 金融论文/)
})

test('按论文 lists each half\'s papers newest first, undated last, with at most six authors', () => {
  const people = [{ id: 'f', fin: true, ai: false }, { id: 'x', fin: false, ai: true }, { id: 'both', fin: true, ai: true }]
  const work = (id, d, p, extra = {}) => ({ id, t: id, d, u: `https://e/${id}`, k: 'nber', a: ['A'], p, f: 1, x: 0, abstract: 'never', ...extra })
  const out = scholarPapers([
    work('old', '2019-01-01', ['f']),
    work('undated', '', ['f']),
    work('new', '2026-05-01', ['f', 'x'], { a: Array.from({ length: 9 }, (_, i) => `A${i}`), x: 1, m: [{ m: 'afa-2027', u: 'https://m', s: 'x' }] }),
    work('ai-only', '2025-01-01', ['x']),
    work('shared', '2024-01-01', ['both']),
  ], people)
  assert.deepEqual(out.finance.map((w) => w.id), ['new', 'shared', 'old', 'undated'])
  assert.deepEqual(out.ai.map((w) => w.id), ['new', 'ai-only', 'shared'])
  const n = out.finance[0]
  assert.equal(n.a.length, AUTHORS_KEPT)
  assert.equal(n.an, 9)
  // Only the half's own scholars, the meeting's id and link, and no abstract.
  assert.deepEqual(n.p, ['f'])
  assert.deepEqual(out.ai[0].p, ['x'])
  assert.deepEqual(n.m, [{ m: 'afa-2027', u: 'https://m' }])
  assert.equal('abstract' in n, false)
})
