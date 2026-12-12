// The condensed weekly digest (scripts/site/weekly_digest.mjs, docs/weekly/). Run with `npm run test:site`.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DIGEST, paperOrgs, sameStory, weeklyDescription, weeklyIndex, weeklyRoutes } from '../weekly_digest.mjs'

const link = (name, url) => ({ name, name_en: name, url, title: `${name} headline`, lang: 'zh', official: false })
const event = (key, day, week, extra = {}) => ({
  key, day, week, kind: 'institution', importance: 2, relevance: 3, score: 30, zh: `${key} 的中文概括。`, en: `${key} in English.`,
  domains: ['credit-banking', 'macro-policy', 'trading'], sources: 1, links: [link('来源', `https://example.com/${key}`)], ...extra,
})

function newsFixture(hidden = '') {
  const dir = mkdtempSync(join(tmpdir(), 'weekly-news-'))
  const many = Array.from({ length: 10 }, (_, i) => event(`other-${i}`, '2026-12-08', '2026-w50', { score: 20 + i }))
  const site = {
    generated_at: '2026-12-11T03:00:00Z', today: '2026-12-11', since: '2026-11-30',
    weeks: [
      { id: '2026-w50', issue: 2, from: '2026-12-07', to: '2026-12-13', current: true, collected: 2451, sources: 46, sources_total: 53, relevant: 160, events: 14, picks: ['nscale', 'jpm', 'gone'] },
      { id: '2026-w49', issue: 1, from: '2026-11-30', to: '2026-12-06', current: false, collected: 1069, sources: 48, sources_total: 53, relevant: 119, events: 1, picks: ['ghana'] },
    ],
    events: [
      event('jpm', '2026-12-09', '2026-w50', { zh: '摩根大通建AI实验室训练基础模型。' }),
      event('nscale', '2026-12-10', '2026-w50', { zh: '据报Nscale因融资问题暂缓数据中心项目。', kind: 'capital' }),
      event('gone', '2026-12-10', '2026-w50'),
      event('selloff', '2026-12-11', '2026-w50', { zh: '美股重挫，AI数据中心商Nscale暂停项目加剧融资疑虑。', score: 99 }),
      event('openai-rumor', '2026-12-07', '2026-w50', { zh: '量子恐慌叠加OpenAI传闻，比特币暴跌。', score: 98 }),
      ...many,
      event('ghana', '2026-12-02', '2026-w49', { kind: 'regulation' }),
    ],
  }
  const file = join(dir, 'site.json')
  writeFileSync(file, JSON.stringify(site))
  const hiddenFile = join(dir, 'hidden.yaml')
  writeFileSync(hiddenFile, hidden)
  return { file, hiddenFile }
}

/** Radar site data: week 50 has core papers, week 49 only a relevance-2 one. */
function radarFixture() {
  const dir = mkdtempSync(join(tmpdir(), 'weekly-radar-'))
  const write = (file, value) => { mkdirSync(join(dir, file, '..'), { recursive: true }); writeFileSync(join(dir, file), JSON.stringify(value)) }
  const paper = (id, d, r, s, extra = {}) => ({ id, t: `Paper ${id}`, a: ['Ann Lee', 'Bo Wu', 'Cy Ng'], d, r, fo: { s }, tl: `${id} 的一句话总结。`, fd: ['asset-pricing', 'trading', 'derivatives'], dc: 0, ...extra })
  write('recent/papers-0.json', { papers: [
    ...Array.from({ length: 7 }, (_, i) => paper(`2612.0000${i}`, '2026-12-09', 3, 40 + i)),
    paper('2612.10001', '2026-12-10', 3, 99),
    paper('2612.10002', '2026-12-10', 2, 100),
    paper('2612.20001', '2026-12-02', 2, 50, { f: ['School of Economics'] }),
  ] })
  write('recent/details-0.json', {
    '2612.10001': { ins: [{ n: 'School of Artificial Intelligence' }, { n: '首都经济贸易大学', ne: 'Capital University of Economics and Business' }, { n: '北京大学', ne: 'Peking University' }, { n: '同济大学', ne: 'Tongji University' }] },
  })
  write('manifest.json', { latest_published_date: '2026-12-10', recent: { papers: [{ file: 'recent/papers-0.json' }], details: [{ file: 'recent/details-0.json' }] }, archive: [] })
  return dir
}

const digests = (news = newsFixture(), radar = radarFixture()) =>
  Object.fromEntries(weeklyRoutes(news.file, news.hiddenFile, radar).map(({ params }) => [params.week, params.weekly]))

test('top stories keep the issue order; a story taken down leaves the digest too', () => {
  const news = newsFixture('keys:\n  - gone\n')
  const w50 = digests(news)['2026-w50']
  assert.deepEqual(w50.top.map((s) => s.key), ['nscale', 'jpm'])
  assert.equal(w50.title, 'AI × 金融周报 第 50 周')
  assert.equal(w50.weekNo, 50)
  assert.ok(!w50.others.some((s) => s.key === 'gone'))
})

test('limits: a handful more stories, five papers, two field labels', () => {
  const w50 = digests()['2026-w50']
  assert.equal(w50.others.length, DIGEST.others)
  assert.equal(w50.papers.length, DIGEST.papers)
  for (const s of [...w50.top, ...w50.others]) assert.ok(s.domains.length <= DIGEST.domains)
  assert.deepEqual(w50.top[0].domains, ['信用银行', '宏观政策'])
  assert.deepEqual(w50.papers[0].domains, ['资产定价', '交易执行'])
})

test('a story that repeats a top story under another headline is left out; a common name is not enough', () => {
  assert.equal(sameStory('美股重挫，AI数据中心商Nscale暂停项目。', ['据报Nscale因融资问题暂缓数据中心项目。']), true)
  assert.equal(sameStory('量子恐慌叠加OpenAI传闻。', ['OpenAI 发布金融版模型。']), false)
  const w50 = digests()['2026-w50']
  const keys = w50.others.map((s) => s.key)
  assert.ok(!keys.includes('selloff'))
  assert.equal(keys[0], 'openai-rumor') // highest score left, by score
})

test('papers: core papers by focus score; a week without one lists its other papers', () => {
  const all = digests()
  const w50 = all['2026-w50']
  assert.equal(w50.onlyCore, true)
  assert.deepEqual([w50.paperTotal, w50.paperCore], [9, 8])
  assert.equal(w50.papers[0].id, '2612.10001') // focus 99; the relevance-2 paper with 100 is not core
  assert.ok(!w50.papers.some((p) => p.id === '2612.10002'))
  const w49 = all['2026-w49']
  assert.equal(w49.onlyCore, false)
  assert.deepEqual(w49.papers.map((p) => p.id), ['2612.20001'])
})

test('institutions name the university or company, never a bare school; no institution means authors', () => {
  const w50 = digests()['2026-w50']
  const top = w50.papers[0]
  assert.deepEqual(top.orgs, ['首都经济贸易大学', '北京大学'])
  assert.equal(top.moreOrgs, true)
  assert.deepEqual(top.authors, [])
  const w49 = digests()['2026-w49'].papers[0]
  assert.deepEqual(w49.orgs, [])
  assert.deepEqual([w49.authors, w49.moreAuthors], [['Ann Lee', 'Bo Wu'], true])
  assert.deepEqual(paperOrgs({ f: ['Department of Finance', 'Addy AI'] }, null), ['Addy AI'])
})

test('pages link newer and older issues; the list shows each headline', () => {
  const news = newsFixture()
  const radar = radarFixture()
  const routes = weeklyRoutes(news.file, news.hiddenFile, radar)
  assert.deepEqual(routes.map((r) => [r.params.week, r.params.weekly.newer, r.params.weekly.older]),
    [['2026-w50', '', '2026-w49'], ['2026-w49', '2026-w50', '']])
  const index = weeklyIndex(news.file, news.hiddenFile, radar)
  assert.equal(index[0].headline, '据报Nscale因融资问题暂缓数据中心项目。')
  assert.match(weeklyDescription(routes[0].params.weekly), /^2026 年 12 月 7 日至 12 月 13 日的全球 AI × 金融要闻/)
})

test('no news data: no digest pages', () => {
  const missing = join(mkdtempSync(join(tmpdir(), 'weekly-none-')), 'site.json')
  assert.deepEqual(weeklyRoutes(missing, missing, radarFixture()), [])
})
