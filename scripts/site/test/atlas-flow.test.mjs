// The lineage figure's two tiers (scripts/site/atlas_flow.mjs) and its layout (layout.mjs).
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { FLOW_FILE, RULES, citesPerYear, milestoneReasons, reasons } from '../atlas_flow.mjs'
import { LANES } from '../atlas.mjs'
import { flowLayout, laneHeads, textWidth, wrapText } from '../../../docs/.vitepress/theme/components/atlas/layout.mjs'
import { MESSAGES } from '../../../docs/.vitepress/theme/i18n/messages/index.mjs'

test('a representative paper meets one of the page\'s three rules', () => {
  const now = 2026
  assert.equal(citesPerYear(70, 2020, now), 10)
  assert.deepEqual(reasons({ year: 2020, cites: 70 }, now), ['cites'])
  assert.deepEqual(reasons({ year: 2020, cites: 69 }, now), [])
  assert.deepEqual(reasons({ year: 2026, cites: 40 }, now), [], 'not yet a full year: citations do not count')
  assert.deepEqual(reasons({ year: 2023, cites: 0, inCorpus: RULES.inCorpus }, now), ['used'])
  assert.deepEqual(reasons({ year: 2026, accepted: true, novel: 'benchmark' }, now), ['new'])
  assert.deepEqual(reasons({ year: 2025, accepted: true, novel: 'none' }, now), [])
  assert.deepEqual(reasons({ year: 2026, accepted: false, novel: 'dataset' }, now), [], 'a preprint is not enough')
  assert.deepEqual(reasons({ year: 2024, accepted: true, novel: 'task' }, now), [], 'older than two years')
})

test('a landmark work: 30 citations a year, 500 stars or 5 papers of the map citing it', () => {
  const now = 2026
  assert.deepEqual(milestoneReasons({ date: '2020-05', cites: 210 }, now), ['cites'])
  assert.deepEqual(milestoneReasons({ date: '2020-05', cites: 200, stars: 500 }, now), ['stars'])
  // The editors' basis counts as a reason of its own, ahead of the numbers.
  assert.deepEqual(milestoneReasons({ date: '2023-06', cites: 3, basis: ['industry'] }, now), ['industry'])
  assert.deepEqual(milestoneReasons({ date: '2020-05', cites: 10, inCorpus: 5 }, now), ['used'])
  assert.deepEqual(milestoneReasons({ date: '2020-05', cites: null }, now), [])
})

test('route heads wrap to their route, so no head runs into the next', () => {
  const lines = wrapText('Predictive models, RL, order books and execution, competitions and platforms', 260, 12)
  assert.ok(lines.length >= 2)
  for (const line of lines) assert.ok(textWidth(line, 12) <= 260, line)
  const zh = wrapText('预测模型、强化学习、订单簿与执行、预测竞赛与平台', 200, 12)
  assert.equal(zh.join(''), '预测模型、强化学习、订单簿与执行、预测竞赛与平台')
  for (const line of zh.slice(0, -1)) assert.ok(line.endsWith('、'), `breaks after a list mark: ${line}`)
  const entries = LANES.map((lane, i) => ({ id: `e${i}`, lane, date: '2023-01' }))
  const { lanes } = flowLayout(entries)
  for (const code of ['zh', 'en']) {
    const m = MESSAGES[code]
    const { heads, head } = laneHeads(lanes, { name: (l) => m[`atlas.lane.${l.id}`], note: (l) => m[`atlas.laneNote.${l.id}`], count: () => '1' })
    for (const h of heads) for (const line of h.lines) assert.ok(textWidth(line.text, line.kind === 'name' ? 15 : 12) <= h.w, `${code} ${h.id}: ${line.text}`)
    assert.ok(head > Math.max(...heads.flatMap((h) => h.lines.map((l) => l.y))), `${code}: the figure starts below every head`)
  }
})

test('squares sit in their route and year, below the bars, and make the band taller', () => {
  const entries = [{ id: 'a', lane: 'quant', date: '2024-03' }, { id: 'b', lane: 'agent', date: '2024-05' }]
  const papers = Array.from({ length: 30 }, (_, i) => ({ k: `p${i}`, t: `Paper ${i}`, yr: 2024, lane: 'quant', c: i }))
  const without = flowLayout(entries)
  const withPapers = flowLayout(entries, undefined, { papers })
  assert.equal(withPapers.dots.length, 30)
  assert.ok(withPapers.height > without.height)
  const band = withPapers.years.find((y) => y.year === 2024)
  const lane = withPapers.lanes.find((l) => l.id === 'quant')
  const bar = withPapers.nodes.find((n) => n.id === 'a')
  for (const d of withPapers.dots) {
    assert.ok(d.x >= lane.x && d.x + d.s <= lane.x + lane.w, 'inside the route')
    assert.ok(d.y >= band.y0 && d.y + d.s <= band.y1, 'inside the year')
    assert.ok(d.y >= bar.y + bar.h, 'below the bar')
  }
  assert.equal(lane.papers, 30)
})

test('the list on file: known routes, no landmark drawn twice, links on this site', { skip: !existsSync(FLOW_FILE) }, () => {
  const { papers } = JSON.parse(readFileSync(FLOW_FILE, 'utf8'))
  assert.equal(new Set(papers.map((p) => p.k)).size, papers.length)
  for (const p of papers) {
    assert.ok(LANES.includes(p.lane), `${p.k}: route`)
    assert.ok(p.why.length, `${p.k}: meets a rule`)
    assert.ok(p.yr >= RULES.since, `${p.k}: 2020 on`)
    assert.match(p.h, /^\/(paper|arxiv\/paper)\//, `${p.k}: a page on this site`)
  }
})
