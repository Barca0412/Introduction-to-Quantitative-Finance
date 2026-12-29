// 监管原文与时间线（/regulation/）：数据校验、议题线排序、「接下来一年」、页面状态、资讯链接和数据文件。
// Run with `npm run test:site`.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { documents, chainsOf, byTopic, ahead, stateOf, types, bindings } from '../../../docs/.vitepress/theme/components/regulation/regulation.mjs'
import { loadRegulation, REGULATION_FILE, regulationRoutes, loadDetails } from '../regulation.mjs'
import { orgLabel, orgZh } from '../../../docs/.vitepress/theme/orgNames.mjs'
import { MESSAGES } from '../../../docs/.vitepress/theme/i18n/messages/index.mjs'

const today = '2026-12-21'
const doc = (over = {}) => ({
  id: 'a', chain: 'c1', region: 'SG', issuer: 'MAS', type: 'consultation', status: 'consultation', date: '2026-11-01',
  lang: 'en', title: ['征求意见稿', 'Consultation'], summary: ['说明', 'Summary'], source: 'https://example.org/a', checked: today, ...over,
})
const fixture = (rows = [doc()]) => ({
  checked: today,
  issuers: { MAS: ['新加坡金管局', 'MAS'], HKMA: ['香港金管局', 'HKMA'] },
  chains: { c1: { title: ['线一', 'Chain one'], topic: 'governance' }, c2: { title: ['线二', 'Chain two'], topic: 'sandbox' } },
  rows,
})

test('bad data fails the build', () => {
  const bad = (over, pattern) => assert.throws(() => documents(fixture([doc(over)])), pattern)
  bad({ id: 'A b' }, /Invalid id/)
  bad({ chain: 'nope' }, /unknown chain/)
  bad({ region: 'XX' }, /unknown region/)
  bad({ issuer: 'X' }, /unknown issuer/)
  bad({ type: 'memo' }, /unknown type/)
  bad({ status: 'draft' }, /unknown status/)
  bad({ date: '2026-02-30' }, /invalid date/)
  bad({ effective: '2026-10-01' }, /before the publication date/)
  bad({ status: 'in_force', effective: '2027-01-01' }, /in force/)
  bad({ title: ['只有中文'] }, /both languages/)
  bad({ source: 'http://example.org' }, /https/)
  bad({ checked: '2026-12-22' }, /check date/)
  bad({ news: { key: 'k', week: '2026-51', day: today } }, /news needs/)
  bad({ milestones: [{ date: '2026-01-01', note: ['a', 'b'] }] }, /milestone date/)
  bad({ milestones: [{ date: '2027-02-01', note: ['a', 'b'] }, { date: '2027-01-01', note: ['a', 'b'] }] }, /out of order/)
  assert.throws(() => documents(fixture([doc(), doc()])), /Duplicate id/)
  assert.throws(() => documents(fixture([doc(), doc({ id: 'b', region: 'HK', issuer: 'HKMA' })])), /spans two regions/)
})

test('chains run oldest to newest inside, newest chain first', () => {
  const rows = documents(fixture([
    doc({ id: 'final', type: 'guidance', status: 'published', date: '2026-12-01', effective: '2027-12-01' }),
    doc({ id: 'cp', comment_until: '2026-11-30' }),
    doc({ id: 'other', chain: 'c2', type: 'pilot', status: 'published', date: '2025-05-01' }),
  ]))
  assert.equal(rows[0].binding, 'reference')
  const chains = chainsOf(rows)
  assert.deepEqual(chains.map((c) => c.id), ['c1', 'c2'])
  assert.deepEqual(chains[0].docs.map((r) => r.id), ['cp', 'final'])
  assert.equal(chains[0].topic, 'governance')
})

test('timelines are grouped by topic and listed by region; issuer names only where a timeline mixes issuers', () => {
  const data = fixture([
    doc({ id: 'sg-old', date: '2025-01-01' }),
    doc({ id: 'sg-new', type: 'guidance', status: 'published', date: '2026-10-01', issuer: 'HKMA' }),
    doc({ id: 'hk', chain: 'c2', region: 'HK', issuer: 'HKMA', type: 'pilot', status: 'published', date: '2026-12-01' }),
    doc({ id: 'cn', chain: 'c3', region: 'CN', issuer: 'MAS', type: 'rule', status: 'published', date: '2020-01-01' }),
    doc({ id: 'us', chain: 'c4', region: 'US', issuer: 'MAS', type: 'report', status: 'published', date: '2026-12-10' }),
  ])
  Object.assign(data.chains, { c3: { title: ['三', 'Three'], topic: 'governance' }, c4: { title: ['四', 'Four'], topic: 'governance' } })
  const groups = byTopic(documents(data))
  assert.deepEqual(groups.map((g) => [g.topic, g.chains.map((c) => c.id), g.docs]), [['governance', ['c3', 'c4', 'c1'], 4], ['sandbox', ['c2'], 1]])
  const sg = groups[0].chains.find((c) => c.id === 'c1')
  assert.equal(sg.mixedIssuers, true)
  assert.equal(groups[0].chains[0].mixedIssuers, false)
})

test('the year ahead lists deadlines, effective dates and phases, skips withdrawn documents', () => {
  const rows = documents(fixture([
    doc({ id: 'open', comment_until: '2027-02-16' }),
    doc({ id: 'law', type: 'law', status: 'in_force', date: '2024-07-12', effective: '2024-08-01',
      milestones: [{ date: '2026-08-02', note: ['旧', 'old'] }, { date: '2027-12-02', note: ['高风险', 'high-risk'] }, { date: '2028-08-02', note: ['晚', 'late'] }] }),
    doc({ id: 'gone', type: 'proposal', status: 'withdrawn', date: '2026-12-01', comment_until: '2027-01-15' }),
  ]))
  const list = ahead(rows, today, 365)
  assert.deepEqual(list.map((x) => [x.r.id, x.kind, x.date]), [['open', 'comment', '2027-02-16'], ['law', 'milestone', '2027-12-02']])
  assert.deepEqual(list[1].note, ['高风险', 'high-risk'])
})

test('page state: pending until the effective date, closed after the comment deadline', () => {
  assert.equal(stateOf(doc({ type: 'guidance', status: 'published', effective: '2027-10-07' }), today), 'pending')
  assert.equal(stateOf(doc({ type: 'guidance', status: 'published', effective: '2026-12-21' }), today), 'published')
  assert.equal(stateOf(doc({ comment_until: '2026-12-01' }), today), 'closed')
  assert.equal(stateOf(doc({ comment_until: '2027-01-01' }), today), 'consultation')
  assert.equal(stateOf(doc({ status: 'superseded', effective: '2027-10-07' }), today), 'superseded')
})

test('news links only for stories that exist, in the right week and language', () => {
  const dir = mkdtempSync(join(tmpdir(), 'regulation-'))
  const file = join(dir, 'regulation.json')
  const newsFile = join(dir, 'site.json')
  const story = { key: 'speech', week: '2026-w51', day: '2026-12-17', kind: 'regulation', zh: { title: '讲话' }, links: [{ url: 'https://example.org/s' }] }
  writeFileSync(newsFile, JSON.stringify({ weeks: [{ id: '2026-w51' }], events: [story] }))
  writeFileSync(file, JSON.stringify(fixture([
    doc({ id: 'ok', news: { key: 'speech', week: '2026-w51', day: '2026-12-17' } }),
    doc({ id: 'missing', news: { key: 'nope', week: '2026-w51', day: '2026-12-17' } }),
  ])))
  const warn = console.warn
  console.warn = () => {}
  try {
    const out = loadRegulation(file, newsFile)
    assert.deepEqual(out.newsLinks.zh, { ok: { week: '2026-w51', day: '2026-12-17', key: 'speech', id: '2026-12-17-speech' } })
    assert.deepEqual(out.newsLinks.en, {})
  } finally { console.warn = warn }
  // The same event key came back a week later as a new story: the link goes to the week the file names.
  const again = join(dir, 'again.json')
  writeFileSync(again, JSON.stringify({ weeks: [{ id: '2026-w52' }, { id: '2026-w51' }], events: [{ ...story, week: '2026-w52', day: '2026-12-22', id: '2026-12-22-speech' }, story] }))
  writeFileSync(file, JSON.stringify(fixture([doc({ id: 'ok', news: { key: 'speech', week: '2026-w51', day: '2026-12-17' } })])))
  assert.equal(loadRegulation(file, again).newsLinks.zh.ok.id, '2026-12-17-speech')
  const moved = join(dir, 'moved.json')
  writeFileSync(moved, JSON.stringify(fixture([doc({ id: 'ok', news: { key: 'speech', week: '2026-w50', day: '2026-12-10' } })])))
  assert.throws(() => loadRegulation(moved, newsFile), /is in 2026-w51/)
  assert.deepEqual(loadRegulation(file, join(dir, 'none.json')).newsLinks.zh, {})
})

test('the data file is valid and covers every binding level', () => {
  const data = loadRegulation(REGULATION_FILE, join(tmpdir(), 'no-news.json'))
  const rows = documents(data)
  assert.ok(rows.length >= 40, 'at least 40 documents')
  for (const b of Object.keys(bindings)) assert.ok(rows.some((r) => r.binding === b), 'missing binding level ' + b)
  for (const r of rows) assert.ok(types[r.type])
  for (const c of Object.keys(data.chains)) assert.ok(rows.some((r) => r.chain === c), 'chain without documents: ' + c)
})

test('page copy exists in both languages', () => {
  const keys = Object.keys(MESSAGES.zh).filter((k) => k.startsWith('regulation.'))
  assert.ok(keys.length > 30)
  for (const k of keys) assert.ok(k in MESSAGES.en, 'missing English text for ' + k)
  assert.equal(MESSAGES.zh['regulation.railBinding']().length, Object.keys(bindings).length)
  assert.equal(MESSAGES.en['regulation.railBinding']().length, Object.keys(bindings).length)
})

test('one page per document, with key points only where the original was read', () => {
  const dir = mkdtempSync(join(tmpdir(), 'regulation-'))
  const file = join(dir, 'regulation.json')
  const details = join(dir, 'details.json')
  writeFileSync(file, JSON.stringify(fixture([doc({ id: 'a' }), doc({ id: 'b', date: '2026-11-20' })])))
  writeFileSync(details, JSON.stringify({
    a: { read: true, scope: ['银行', 'Banks'], points: [['一', 'One'], ['二', 'Two'], ['三', 'Three']], finance: [['要求', 'Rule']], dates: [['2026-11-01', '发布', 'Published']] },
    b: { read: false },
  }))
  const zh = regulationRoutes('zh', file, details, join(dir, 'none.json'))
  assert.deepEqual(zh.map((r) => r.params.id), ['a', 'b'])
  const a = zh[0].params.regDoc
  assert.equal(a.title, '征求意见稿')
  assert.deepEqual(a.points, ['一', '二', '三'])
  assert.equal(a.chain.length, 2)
  assert.ok(a.chain[0].current && !a.chain[1].current)
  assert.equal(zh[1].params.regDoc.read, false)
  assert.deepEqual(zh[1].params.regDoc.points, [])
  assert.equal(regulationRoutes('en', file, details, join(dir, 'none.json'))[0].params.regDoc.scope, 'Banks')
  writeFileSync(details, JSON.stringify({ a: { read: true, scope: ['x', 'y'], points: [['only', 'one']], finance: [], dates: [] } }))
  assert.throws(() => loadDetails(details), /at least two/)
})

test('the real details file is valid and every page builds', () => {
  loadDetails()
  for (const code of ['zh', 'en']) for (const r of regulationRoutes(code, REGULATION_FILE, undefined, join(tmpdir(), 'no-news.json'))) assert.ok(r.params.regDoc.title)
})

test('English organisation names get their Chinese name on Chinese pages', () => {
  assert.equal(orgZh('University of Southern California'), '南加州大学')
  assert.equal(orgLabel('University of Southern California', true), 'University of Southern California（南加州大学）')
  assert.equal(orgLabel('University of Southern California', false), 'University of Southern California')
  assert.equal(orgLabel('清华大学', true), '清华大学')
  assert.equal(orgLabel('Some Unknown Lab', true), 'Some Unknown Lab')
})
