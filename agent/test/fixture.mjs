// A small snapshot with every kind of reference file, for the tool tests.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync } from 'node:fs'
import { paperDataset, meetingDataset, reportDataset, writeSnapshot } from '../../scripts/site/public_data.mjs'
import { createStore } from '../store.mjs'

export const stamp = '2026-12-15T10:00:00Z'
const base = { ar: 1, a: ['Jane Doe'], v: { k: 'preprint' }, dc: 0, fd: [], m: [], tt: [], dm: [] }
export const P = {
  mining: { ...base, id: '2612.00001', t: 'LLM-driven formulaic alpha mining with tree search', d: '2026-12-10', tl: '用大模型搜索公式化因子', te: 'An LLM proposes formulaic alphas.',
    kn: [['k1', '因子挖掘', 'task', 'alpha mining'], ['k2', '大语言模型', 'method', 'LLM']], k: ['k1', 'k2'], tt: ['signal-mining'], m: ['llm'], fd: ['asset-pricing'], dm: ['a-share'], pt: 'method',
    cu: ['https://github.com/example/alpha'], cd: 1, f: ['Hunan University'], u: 'https://arxiv.org/abs/2612.00001' },
  genetic: { ...base, id: '2611.00002', t: 'Genetic programming baselines for alpha factor discovery', d: '2026-11-01', tl: '遗传规划基线', te: 'Symbolic regression baselines, tested out-of-sample.',
    kn: [['k1', '因子挖掘', 'task', 'alpha mining']], k: ['k1'], tt: ['signal-mining'], m: ['classic-ml'], fd: ['asset-pricing'], dm: ['us'], pt: 'empirical', u: 'https://arxiv.org/abs/2611.00002' },
  execution: { ...base, id: '2611.00003', t: 'Reinforcement learning for optimal trade execution under transaction costs', d: '2026-11-20', tl: '考虑交易成本的最优执行', te: 'Execution with market impact.',
    tt: ['decision'], m: ['rl'], fd: ['trading'], dm: ['us'], pt: 'method', u: 'https://arxiv.org/abs/2611.00003' },
  banking: { ...base, id: '2610.00004', t: 'Term premium and the adoption of mobile banking', d: '2026-10-05', tl: '手机银行的普及', te: 'Survey evidence from rural households.',
    tt: ['understanding'], m: ['econometrics'], fd: ['credit-banking'], pt: 'empirical', u: 'https://arxiv.org/abs/2610.00004' },
  options: { ...base, id: '2612.00005', t: 'Benchmarking LLM agents on option pricing', d: '2026-12-12', tl: '期权定价评测', te: 'A benchmark of agents.',
    tt: ['pricing'], m: ['llm-agent'], fd: ['derivatives'], dm: ['options'], pt: 'benchmark', cu: ['https://huggingface.co/datasets/example/opt'], u: 'https://arxiv.org/abs/2612.00005' },
  // No vector: compared by tags.
  novector: { ...base, id: '2612.00006', t: 'Agents that mine alphas from analyst reports', d: '2026-12-14', tl: '从研报里挖因子', te: 'Agents read sell-side reports.',
    kn: [['k1', '因子挖掘', 'task', 'alpha mining']], k: ['k1'], tt: ['signal-mining'], m: ['llm-agent'], fd: ['asset-pricing'], dm: ['a-share'], pt: 'system', u: 'https://arxiv.org/abs/2612.00006' },
}
const VECTORS = { [P.mining.id]: [1, 0, 0], [P.genetic.id]: [0.9, 0.3, 0], [P.execution.id]: [0, 1, 0], [P.banking.id]: [0, 0, 1], [P.options.id]: [0.2, 0.1, 0.9] }

export function vectorsExtra(table = VECTORS) {
  const ids = Object.keys(table)
  const bytes = new Int8Array(ids.length * 3)
  const scales = ids.map((id, row) => {
    const max = Math.max(...table[id].map(Math.abs))
    table[id].forEach((x, k) => { bytes[row * 3 + k] = Math.round(x / max * 127) })
    return max / 127
  })
  return { model: 'test', dimension: 3, ids, scales, data: Buffer.from(bytes.buffer).toString('base64') }
}

const name = (id, zh, en) => ({ id, zh, en })
export const EXTRAS = {
  taxonomy: {
    paper_types: [name('method', '方法', 'Method'), name('benchmark', '评测基准', 'Benchmark')],
    tasks: [name('signal-mining', '信号与因子挖掘', 'Signal mining'), name('decision', '决策', 'Decision'), name('pricing', '定价', 'Pricing')],
    domains: [name('asset-pricing', '资产定价与因子', 'Asset pricing & factors'), name('trading', '交易与执行', 'Trading')],
    methods: [name('llm', '大语言模型', 'LLMs'), name('rl', '强化学习', 'Reinforcement learning')],
    markets: [name('a-share', 'A 股', 'China A-shares'), name('us', '美股', 'US equities')],
    // Not in the built-in glossary: only found once the taxonomy is taught to the search.
    terms: [{ id: 'k9', zh: '期限溢价', en: 'term premium', kind: 'topic' }],
  },
  topics: {
    generated_at: stamp,
    topics: [{ id: 'llm', kind: 'method', zh: '大语言模型', en: 'LLMs', papers: 1, weeks: ['2026-12-07'], counts: [1],
      keywords: [{ id: 'k1', name: '因子挖掘', name_en: 'alpha mining', n: 1 }], institutions: [], authors: [], representative: [P.mining.id] }],
    rising: { lists: { keyword: [] } }, leaders: null,
  },
  vectors: vectorsExtra(),
  experiments: {
    fields: { universe: 'Stock pool' },
    papers: { [P.mining.id]: { source: 'https://arxiv.org/abs/2612.00001v1', code_status: 'stated_by_authors', batch: 't', extracted_by: 'test', review: 'not reviewed by a person',
      fields: { universe: { value: 'CSI 300', where: { page: 6 } }, transaction_costs: null } } },
  },
}

export function datasets() {
  return {
    papers: paperDataset({ generated_at: stamp }, Object.values(P).map(record => ({ record, detail: { pz: { problem: '问题' }, pe: { problem: 'Problem' } } }))),
    meetings: meetingDataset({ generated: stamp, sources: [{ id: 'afa', name: 'AFA' }],
      items: [{ t: 'Do LLMs price options?', a: 'Jane Doe', d: '2027-01-05', u: 'https://example.org/talk', s: 'afa', se: 'AI' }] }),
    reports: reportDataset({ groups: [{ name: 'Factor reports' }],
      items: [{ p: 'reports/llm-factor.pdf', t: '基于大语言模型的因子挖掘', d: '2026-12-01', b: '某某证券', g: 0, u: 'https://example.org/report.pdf', c: [] },
        { p: 'reports/momentum.pdf', t: '动量择时复现', d: '2025-06-01', b: '某某证券', g: 0, u: 'https://example.org/momentum.pdf', c: ['https://example.org/code/momentum'] }] }, stamp),
  }
}

/** A snapshot directory and a store that must not touch the network. */
export function fixture({ extras = EXTRAS, storeOptions = {}, studies = null } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'radar-tools-'))
  const catalog = writeSnapshot(dir, datasets(), extras, studies)
  return { dir, catalog, get: createStore({ dir, fetchFile: () => assert.fail('network access'), ...storeOptions }) }
}
