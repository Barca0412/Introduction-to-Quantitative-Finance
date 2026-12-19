import test from 'node:test'
import assert from 'node:assert/strict'
import { MAP_H, MAP_W, nearest, placeNew, placePoints } from '../atlas_map.mjs'
import { checkAtlas, loadAtlas, DOMAINS, LANES, SEGMENTS, STAGES } from '../atlas.mjs'
import { citesPerYear, clampView, flowLayout, impactLayout, maintained, mapMilestones, shortNumber, zoomView } from '../../../docs/.vitepress/theme/components/atlas/layout.mjs'
import { MESSAGES } from '../../../docs/.vitepress/theme/i18n/messages/index.mjs'

const entry = (over = {}) => ({
  id: 'a', name: 'A', date: '2020-05', lane: 'pricing', kind: 'paper', org: ['某大学'], sector: 'academia', open: false,
  fd: ['asset-pricing'], tt: ['forecasting'], stage: 'signal', segment: 'securities', zh: '一句话', en: 'One line', source: 'https://example.org/a', based_on: [], ...over,
})
const file = (entries) => ({ version: 'v2026.12', updated: '2026-12-18', entries })

test('the milestone file in the repository is sound and every entry can be traced', () => {
  const atlas = loadAtlas()
  assert.ok(atlas.entries.length >= 40, 'the atlas has its milestones')
  for (const e of atlas.entries) {
    assert.match(e.source, /^https:\/\//, `${e.id} names the page it was checked against`)
    assert.ok(e.zh && e.en, `${e.id} has its note in both languages`)
    assert.ok(e.paper || e.github || e.source, `${e.id} links somewhere`)
    for (const link of e.from) assert.ok(atlas.entries.some((other) => other.id === link.id), `${e.id} links to a milestone that exists`)
  }
  for (const lane of LANES) assert.ok(atlas.entries.some((e) => e.lane === lane), `route ${lane} has milestones`)
  assert.deepEqual(atlas.entries.map((e) => e.date), atlas.entries.map((e) => e.date).sort(), 'oldest first')
})

test('a bad milestone file is refused with the reason', () => {
  assert.deepEqual(checkAtlas(file([entry()])), [])
  const problems = checkAtlas(file([
    entry({ id: 'Bad Id' }), entry({ id: 'b', date: '2020' }), entry({ id: 'c', lane: 'other' }), entry({ id: 'd', source: 'see paper' }),
    entry({ id: 'e', fd: ['stocks'] }), entry({ id: 'f', based_on: [{ to: 'g', evidence: 'lineage' }] }), entry({ id: 'g', date: '2024-01' }),
    entry({ id: 'h', en: '' }), entry({ id: 'h' }), entry({ id: 'i', stage: 'alpha', assets: ['gold'] }),
  ])).join('\n')
  for (const part of ['Bad Id: id must', 'b: date must', 'c: lane must', 'd: source must', 'e: unknown finance domain stocks',
    'f: based_on g: a lineage link needs a note', 'f: based_on g, which came later', 'h: en is empty', 'h: id is used twice', 'i: stage must', 'i: unknown asset class gold']) assert.ok(problems.includes(part), part)
})

test('the main figure keeps every milestone apart and inside its route, newer ones higher', () => {
  const { entries } = loadAtlas()
  const layout = flowLayout(entries)
  assert.equal(layout.nodes.length, entries.length)
  for (const node of layout.nodes) {
    const lane = layout.lanes.find((box) => box.id === node.lane)
    assert.ok(node.x >= lane.x - 0.5 && node.x + node.w <= lane.x + lane.w + 0.5, `${node.id} stays in its route`)
    assert.ok(node.y > 50 && node.y + node.h < layout.height, `${node.id} stays in the figure`)
  }
  for (const a of layout.nodes) for (const b of layout.nodes) {
    if (a.id >= b.id) continue
    assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, `${a.id} and ${b.id} do not overlap`)
    if (a.entry.date.slice(0, 4) < b.entry.date.slice(0, 4)) assert.ok(a.y > b.y, `${b.id} (later) is above ${a.id}`)
  }
  assert.equal(layout.edges.length, entries.reduce((n, e) => n + e.from.length, 0))
})

test('the impact chart puts each milestone in the plot or the strip it belongs to, and names do not cover each other', () => {
  const list = [
    { ...entry(), id: 'a', name: 'Alpha', date: '2020-01', stars: 50000, cites: 600, pushed: '2026-11-30' },
    { ...entry(), id: 'b', name: 'Beta', date: '2020-02', stars: 48000, cites: 30, pushed: '2023-01-02' },
    { ...entry(), id: 'c', name: 'Gamma', date: '2024-06', stars: 120 },
    { ...entry(), id: 'd', name: 'Delta', date: '2016-06', cites: 4000 },
    { ...entry(), id: 'e', name: 'Epsilon', date: '2022-06' },
  ]
  const fetched = '2026-12-18'
  const layout = impactLayout(list, fetched)
  const at = Object.fromEntries(layout.points.map((p) => [p.id, p]))
  assert.deepEqual(Object.keys(at).sort(), ['a', 'b', 'c', 'd'], 'a work with neither number is left out')
  assert.ok(at.a.x > at.c.x, 'more stars is further right')
  assert.ok(at.a.y < at.b.y, 'more citations a year is higher')
  assert.equal(at.c.y, layout.strip.y, 'a project with no citation record sits on the bottom strip')
  assert.equal(at.d.x, layout.strip.x, 'a paper with no repository sits in the left strip')
  assert.ok(at.a.live && !at.b.live, 'a repository not pushed for over a year is drawn hollow')
  assert.ok(maintained({ stars: 5, pushed: '2026-06-01' }, fetched) && !maintained({ stars: 5, pushed: '2026-06-01', archived: true }, fetched))
  assert.ok(Math.abs(citesPerYear({ date: '2016-06', cites: 4000 }, fetched) - 4000 / 10.5) < 1)
  const boxes = layout.points.filter((p) => p.label).map((p) => p.label.box)
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const [p, q] = [boxes[i], boxes[j]]
    assert.ok(!(p.x0 < q.x1 && p.x1 > q.x0 && p.y0 < q.y1 && p.y1 > q.y0), 'labels do not overlap')
  }
  assert.equal(shortNumber(126619, 'zh'), '12.7万')
  assert.equal(shortNumber(126619, 'en'), '126.6k')
  assert.equal(shortNumber(950, 'zh'), '950')
})

test('routes, stages and segments are named in every language', () => {
  for (const code of ['zh', 'en']) {
    for (const id of DOMAINS) assert.ok(MESSAGES[code][id === 'general' ? 'atlas.domain.general' : `subscribe.domain.${id}`], `${code} names ${id}`)
    for (const lane of LANES) assert.ok(MESSAGES[code][`atlas.lane.${lane}`] && MESSAGES[code][`atlas.laneNote.${lane}`])
    for (const id of STAGES) assert.ok(MESSAGES[code][`atlas.stage.${id}`], `${code} names stage ${id}`)
    for (const id of SEGMENTS) assert.ok(MESSAGES[code][`atlas.segment.${id}`], `${code} names segment ${id}`)
  }
})

test('the research map is deterministic, stays inside its frame and keeps labels apart', () => {
  // Three tight groups of unit vectors; each group should end up together.
  const vec = (g, k) => { const v = Array(8).fill(0); v[g] = 1; v[(g + 3) % 8] = 0.15 * k; const n = Math.hypot(...v); return v.map((x) => x / n) }
  const vectors = [0, 1, 2].flatMap((g) => [0, 1, 2, 3].map((k) => vec(g, k)))
  const near = nearest(vectors, 3)
  near.forEach((list, i) => assert.ok(list.every(([j]) => Math.floor(j / 4) === Math.floor(i / 4)), `point ${i} sees its own group`))
  const links = near.flatMap((list, i) => list.map(([j, s]) => [i, j, s]))
  const a = placePoints(vectors, links), b = placePoints(vectors, links)
  assert.deepEqual(a, b)
  for (const [x, y] of a) assert.ok(x >= 0 && x <= MAP_W && y >= 0 && y <= MAP_H)
  const spread = (g) => Math.max(...a.slice(g * 4, g * 4 + 4).map(([x, y]) => Math.hypot(x - a[g * 4][0], y - a[g * 4][1])))
  const apart = Math.hypot(a[0][0] - a[4][0], a[0][1] - a[4][1])
  assert.ok(spread(0) < apart, 'groups are tighter than the distance between them')
  const byId = new Map([['x', entry({ id: 'x', name: 'Alpha', cites: 900 })], ['y', entry({ id: 'y', name: 'Beta', stars: 50 })]])
  const map = { w: MAP_W, h: MAP_H, points: [{ m: 'x', x: 300, y: 300 }, { m: 'y', x: 304, y: 300 }] }
  const placed = mapMilestones(map, byId)
  assert.ok(placed[0].r > placed[1].r, 'more cited means larger')
  const boxes = placed.filter((p) => p.label).map((p) => p.label.box)
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const [p, q] = [boxes[i], boxes[j]]
    assert.ok(!(p.x0 < q.x1 && p.x1 > q.x0 && p.y0 < q.y1 && p.y1 > q.y0), 'labels do not overlap')
  }
})

test('zooming the research map keeps the point under the pointer and stays inside the map', () => {
  const map = { w: 1400, h: 860 }
  const full = { x: 0, y: 0, w: 1400, h: 860 }
  const v = zoomView(full, map, 2, 700, 430)
  assert.deepEqual([v.w, v.h], [700, 430])
  assert.ok(Math.abs((700 - v.x) / v.w - 0.5) < 1e-9, 'the centre stays under the pointer')
  assert.deepEqual(zoomView(v, map, 0.1, 10, 10), full, 'never smaller than the whole map')
  assert.equal(zoomView(full, map, 100, 0, 0).w, 140, 'at most 10×')
  const corner = zoomView(full, map, 4, 1390, 850)
  assert.ok(corner.x + corner.w <= 1400 && corner.y + corner.h <= 860)
  assert.deepEqual(clampView({ x: -50, y: 900, w: 700, h: 430 }, map), { x: 0, y: 430, w: 700, h: 430 })
})

test('weekly additions to the research map leave the old points where they are', () => {
  const xy = [[100, 100], [300, 100], [100, 300], null, null]
  // New point 3 is most like point 1; new point 4 sits on top of where 3 would go.
  const near = [[], [], [], [[1, 0.9], [0, 0.3]], [[1, 0.9], [3, 0.8]]]
  const out = placeNew(xy, near, { w: 400, h: 400, gap: 7 })
  assert.deepEqual(out.slice(0, 3), xy.slice(0, 3), 'old points do not move')
  assert.ok(Math.hypot(out[3][0] - 300, out[3][1] - 100) < 20, 'a new point goes next to its closest paper')
  for (let i = 0; i < out.length; i++) for (let j = i + 1; j < out.length; j++) {
    assert.ok(Math.hypot(out[i][0] - out[j][0], out[i][1] - out[j][1]) >= 6.9, `points ${i} and ${j} do not overlap`)
  }
  assert.deepEqual(placeNew([[10, 10], null], [[], []], { w: 400, h: 400 })[1], [200, 200], 'a point with no neighbour goes to the centre')
})
