// The list pages' search boxes (docs/.vitepress/theme/pageSearch.mjs).
import test from 'node:test'
import assert from 'node:assert/strict'
import { markParts, markWords, pageQuery, pageSearch } from '../../../docs/.vitepress/theme/pageSearch.mjs'
import { keywordMatch } from '../../../docs/.vitepress/theme/components/radar/paperFilters.mjs'

const papers = [
  { t: 'Cognitive Alpha Mining via LLM-Driven Code-Based Evolution', a: ['Fengyuan Liu'], venue: 'ACL 2026' },
  { t: 'FLAG-TRADER: Fusion LLM-Agent with Gradient-based Reinforcement Learning for Financial Trading', a: ['Guojun Xiong'], venue: 'ACL 2025' },
  { t: 'Reinforcement Learning of Active Weights for Portfolio Optimization', a: ['A. Author'], venue: 'KDD 2025' },
  { t: 'Graph Neural Networks for Stock Movement Prediction', a: ['B. Author'], venue: 'CIKM 2024' },
  { t: 'Deep Order Book Models', a: ['C. Author'], venue: 'ICAIF 2024', z: 'limit order book' },
]
const search = pageSearch((r) => [r.t, r.a, r.venue, r.z], (r) => r.t)
const find = (q) => papers.filter(search.matcher(q)).map((r) => r.t)

test('every word must be there, in any order and apart', () => {
  // The old boxes removed the spaces and wanted the words side by side: all of these were 0.
  assert.equal(find('LLM agent trading').length, 1)
  assert.equal(find('portfolio reinforcement').length, 1)
  assert.equal(find('Graph neural network stock').length, 1)
  assert.equal(find('LLM portfolio').length, 0)
  assert.equal(find('KDD 2025').length, 1)
})

test('Chinese finds English titles, and Chinese runs are cut into known words', () => {
  assert.deepEqual(find('因子挖掘'), [papers[0].t])
  assert.deepEqual(find('强化学习 组合优化'), [papers[2].t])
  assert.deepEqual(find('订单簿'), [papers[4].t])
  assert.deepEqual(pageQuery('大模型因子挖掘').terms.sort(), ['因子挖掘', '大模型'])
  assert.deepEqual(find('大模型 交易'), [papers[1].t])
})

test('case and full-width letters do not matter; an empty query keeps everything', () => {
  assert.equal(find('ＬＬＭ　ａｇｅｎｔ').length, 1)
  assert.equal(find('').length, papers.length)
  assert.equal(find('   ').length, papers.length)
})

test('records whose title has every word come first, the rest keep their order', () => {
  const rows = [{ t: 'Stock returns', z: 'machine learning' }, { t: 'Machine learning for stock returns' }, { t: 'Other', z: 'machine learning stock' }]
  const s = pageSearch((r) => [r.t, r.z], (r) => r.t)
  assert.deepEqual(s.titleFirst(rows.filter(s.matcher('machine learning stock')), 'machine learning stock').map((r) => r.t),
    ['Machine learning for stock returns', 'Stock returns', 'Other'])
})

test('the radar now needs every word (it used to show a paper with any one of them)', () => {
  const paper = { title: 'LLM agents for portfolio management', tldr_zh: '', summary_zh: '', tldr_en: '', authors: [{ name: 'X' }], affiliations: [], keywords: [], keywords_std: [] }
  assert.equal(keywordMatch(paper, 'LLM agent'), true)
  assert.equal(keywordMatch(paper, 'LLM trading'), false)
  assert.equal(keywordMatch(paper, '大模型 智能体'), true)
})

test('marking: the words and their other spellings, English only at word starts', () => {
  const parts = markParts('Cognitive Alpha Mining in a world of RL', markWords('因子挖掘 强化学习'))
  assert.deepEqual(parts.filter((p) => p.hit).map((p) => p.text), ['Alpha Mining', 'RL'])
  assert.deepEqual(markParts('华泰人工智能系列之21：基于遗传规划的选股因子挖掘', markWords('因子挖掘')).filter((p) => p.hit).map((p) => p.text), ['因子挖掘'])
  assert.equal(markParts('Adoption of options', markWords('期权')).filter((p) => p.hit).map((p) => p.text).join(), 'option')
  assert.deepEqual(markParts('text', []), [{ text: 'text', hit: false }])
  assert.equal(markParts('ＡＩ　金融', markWords('ai')).map((p) => p.text).join(''), 'ＡＩ　金融')
})
