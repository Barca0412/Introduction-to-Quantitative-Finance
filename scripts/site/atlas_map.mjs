// The atlas's research map (/atlas/, figure 3): the AI × finance papers the site tracks from
// 2020 on, and the milestones, as points placed so that related work sits close together,
// with a line to each point's nearest neighbours (the way Connected Papers draws a field).
//
//   papers       scripts/atlas/corpus.py gathers the venue library's and the finance annual
//                meetings' AI × finance papers and the radar's papers, with abstracts and
//                reference lists from OpenAlex (data/atlas/.cache/, not in git); each paper's
//                title and abstract were labelled by a language model and spot-checked (data/atlas/.cache/labels.json): papers that are not AI ×
//                finance research are left out, the rest carry a business stage and segment
//   relatedness  cosine similarity of English sentence embeddings (all-MiniLM-L6-v2) of title
//                and abstract, plus bibliographic coupling (shared references) and direct
//                citation, from the OpenAlex reference lists
//   placement    a force-directed layout of the nearest-neighbour graph, started from the
//                two main PCA directions, so the same data always gives the same map
//   areas        papers grouped by position (k-means); each group is named by hand in
//                data/atlas/map_regions.yaml after reading its papers
//
// Every week, after scripts/atlas/corpus.py has gathered the new papers and they are labelled:
//     node scripts/site/atlas_map.mjs --add
// adds them where they belong and leaves every old point, line and area in place.
// With each new atlas version (or when many papers have come in), rebuild the whole map and
// rename the areas (data/atlas/.cache/regions.md):  node scripts/site/atlas_map.mjs
// Both write data/atlas/map.json, which the page reads; abstracts are never written there.
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ATLAS_DIR, loadAtlas } from './atlas.mjs'
import { ROOT, readYaml } from './lib.mjs'
import { paperSlug } from '../../docs/.vitepress/theme/components/radar/paperLinks.mjs'

export const MAP_W = 1400, MAP_H = 860
const PAD = 40

/** Indices and similarities of each row's k nearest rows (cosine; rows are unit length). */
export function nearest(vectors, k, extra = null) {
  const n = vectors.length, dim = n ? vectors[0].length : 0
  const best = Array.from({ length: n }, () => [])
  const offer = (list, j, s) => {
    if (list.length < k) { list.push([j, s]); if (list.length === k) list.sort((a, b) => b[1] - a[1]); return }
    if (s <= list[k - 1][1]) return
    list[k - 1] = [j, s]
    list.sort((a, b) => b[1] - a[1])
  }
  for (let i = 0; i < n; i++) {
    const a = vectors[i]
    for (let j = i + 1; j < n; j++) {
      const b = vectors[j]
      let s = 0
      for (let d = 0; d < dim; d++) s += a[d] * b[d]
      if (extra) s += extra(i, j)
      offer(best[i], j, s); offer(best[j], i, s)
    }
  }
  for (const list of best) list.sort((a, b) => b[1] - a[1])
  return best
}

// The two directions along which the points differ most (power iteration with deflation).
function mainDirections(vectors) {
  const n = vectors.length, dim = vectors[0].length
  const mean = new Float64Array(dim)
  for (const v of vectors) for (let d = 0; d < dim; d++) mean[d] += v[d] / n
  const found = []
  for (let c = 0; c < 2; c++) {
    let w = Float64Array.from({ length: dim }, (_, d) => Math.sin((d + 1) * (c + 1)))
    for (let step = 0; step < 40; step++) {
      const next = new Float64Array(dim)
      for (const v of vectors) {
        let p = 0
        for (let d = 0; d < dim; d++) p += (v[d] - mean[d]) * w[d]
        for (let d = 0; d < dim; d++) next[d] += p * (v[d] - mean[d])
      }
      for (const u of found) { let p = 0; for (let d = 0; d < dim; d++) p += next[d] * u[d]; for (let d = 0; d < dim; d++) next[d] -= p * u[d] }
      const len = Math.hypot(...next) || 1
      w = next.map((x) => x / len)
    }
    found.push(w)
  }
  return vectors.map((v) => found.map((w) => { let p = 0; for (let d = 0; d < dim; d++) p += (v[d] - mean[d]) * w[d]; return p }))
}

/**
 * Positions for the points: linked points pull together, all points push apart, and a
 * weak pull to the centre (stronger up and down, so the map comes out wider than tall).
 * `links` are [i, j, weight]. Returns [x, y] per point, fitted into w × h.
 */
export function placePoints(vectors, links, { steps = 420, w = MAP_W, h = MAP_H, gap = 7, repelBy = 1, gravityBy = 0.5, linlog = true } = {}) {
  const n = vectors.length
  if (!n) return []
  const start = mainDirections(vectors)
  const spread = Math.max(1e-9, ...start.map(([x, y]) => Math.max(Math.abs(x), Math.abs(y))))
  const x = Float64Array.from(start, ([px]) => px / spread), y = Float64Array.from(start, ([, py]) => py / spread * 0.62)
  const degree = new Float64Array(n)
  for (const [i, j] of links) { degree[i] += 1; degree[j] += 1 }
  const repel = 0.0009 * Math.min(1, 300 / n) * repelBy, gravity = 0.05 * gravityBy
  for (let step = 0; step < steps; step++) {
    const fx = new Float64Array(n), fy = new Float64Array(n)
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        let dx = x[i] - x[j], dy = y[i] - y[j]
        let d2 = dx * dx + dy * dy
        if (d2 < 1e-9) { dx = 1e-4 * ((i % 7) - 3); dy = 1e-4 * ((j % 5) - 2); d2 = dx * dx + dy * dy + 1e-9 }
        const f = repel * (degree[i] + 1) * (degree[j] + 1) / d2
        fx[i] += dx * f; fy[i] += dy * f; fx[j] -= dx * f; fy[j] -= dy * f
      }
      fx[i] -= gravity * (degree[i] + 1) * x[i]
      fy[i] -= gravity * (degree[i] + 1) * y[i] * 1.8
    }
    for (const [i, j, wt] of links) {
      const dx = x[i] - x[j], dy = y[i] - y[j]
      // LinLog attraction (log of distance) separates groups more clearly than a linear spring.
      const k = linlog ? wt * Math.log1p(Math.hypot(dx, dy) * 20) / (Math.hypot(dx, dy) * 20 + 1e-9) * 20 : wt
      fx[i] -= dx * k; fy[i] -= dy * k; fx[j] += dx * k; fy[j] += dy * k
    }
    const heat = 0.06 * (1 - step / steps) + 0.002
    for (let i = 0; i < n; i++) {
      const pull = Math.hypot(fx[i], fy[i]) / (degree[i] + 1)
      const move = pull > 1e-12 ? Math.min(heat, pull * 0.1) / pull / (degree[i] + 1) : 0
      x[i] += fx[i] * move; y[i] += fy[i] * move
    }
  }
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity
  for (let i = 0; i < n; i++) { x0 = Math.min(x0, x[i]); x1 = Math.max(x1, x[i]); y0 = Math.min(y0, y[i]); y1 = Math.max(y1, y[i]) }
  const scale = Math.min((w - 2 * PAD) / (x1 - x0 || 1), (h - 2 * PAD) / (y1 - y0 || 1))
  const ox = (w - (x1 - x0) * scale) / 2, oy = (h - (y1 - y0) * scale) / 2
  const out = Array.from({ length: n }, (_, i) => [ox + (x[i] - x0) * scale, oy + (y[i] - y0) * scale])
  // Points that landed on top of each other are nudged apart, so each can be pointed at.
  for (let pass = 0; pass < 12; pass++) {
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const dx = out[i][0] - out[j][0], dy = out[i][1] - out[j][1], d = Math.hypot(dx, dy)
      if (d >= gap) continue
      const push = (gap - d) / 2, ux = d > 1e-6 ? dx / d : 1, uy = d > 1e-6 ? dy / d : 0
      out[i][0] += ux * push; out[i][1] += uy * push; out[j][0] -= ux * push; out[j][1] -= uy * push
    }
  }
  return out.map(([px, py]) => [Math.round(Math.min(w - 8, Math.max(8, px))), Math.round(Math.min(h - 8, Math.max(8, py)))])
}

/**
 * Places new points on a finished map without moving the old ones. `xy[i]` is [x, y] for an
 * old point and null for a new one; `near[i]` lists a new point's [j, similarity] neighbours.
 * A new point goes to the weighted centre of its neighbours, weighted by similarity to the 16th
 * power so that the closest few decide, and is then nudged off any point it would sit on.
 * Checked by taking 40 papers off the full map and adding them back (2026-12-19): of each one's
 * six most related papers, 33% are among its twelve nearest points (the full layout: 36%), and
 * half land within 21 of the 1400 units from where the full layout put them.
 */
export function placeNew(xy, near, { w = MAP_W, h = MAP_H, gap = 7, power = 16 } = {}) {
  const out = xy.map((p) => (p ? [...p] : null))
  const todo = out.map((p, i) => (p ? -1 : i)).filter((i) => i >= 0)
  // New points next to old ones first; a new point whose neighbours are all new waits a round.
  for (let round = 0; round < 6; round++) {
    const next = todo.map((i) => {
      let sx = 0, sy = 0, sw = 0
      for (const [j, sim] of near[i] || []) {
        const q = out[j]
        if (!q || j === i) continue
        const wt = Math.max(0.02, sim) ** power
        sx += q[0] * wt; sy += q[1] * wt; sw += wt
      }
      return sw ? [sx / sw, sy / sw] : out[i]
    })
    todo.forEach((i, k) => { if (next[k]) out[i] = next[k] })
  }
  for (const i of todo) if (!out[i]) out[i] = [w / 2, h / 2]
  // Nudge new points apart from every point, old points staying where they are.
  const fresh = new Set(todo)
  for (let pass = 0; pass < 40; pass++) {
    let moved = false
    for (const i of todo) {
      for (let j = 0; j < out.length; j++) {
        if (j === i) continue
        const dx = out[i][0] - out[j][0], dy = out[i][1] - out[j][1], d = Math.hypot(dx, dy)
        if (d >= gap) continue
        const ux = d > 1e-6 ? dx / d : Math.cos(i), uy = d > 1e-6 ? dy / d : Math.sin(i)
        const push = fresh.has(j) ? (gap - d) / 2 : gap - d
        out[i][0] += ux * push; out[i][1] += uy * push
        if (fresh.has(j)) { out[j][0] -= ux * push; out[j][1] -= uy * push }
        moved = true
      }
    }
    if (!moved) break
  }
  return out.map(([px, py], i) => (fresh.has(i) ? [Math.round(Math.min(w - 8, Math.max(8, px))), Math.round(Math.min(h - 8, Math.max(8, py)))] : [px, py]))
}

/** Groups of points by position: k-means from spread-out starting points, so always the same. */
export function groupsOf(points, k) {
  if (points.length < k * 4) return []
  const centres = [[points[0].x, points[0].y]]
  while (centres.length < k) {
    let best = null, far = -1
    for (const p of points) { const d = Math.min(...centres.map(([x, y]) => (p.x - x) ** 2 + (p.y - y) ** 2)); if (d > far) { far = d; best = p } }
    centres.push([best.x, best.y])
  }
  let group = []
  for (let step = 0; step < 40; step++) {
    group = points.map((p) => centres.reduce((best, [x, y], c) => ((p.x - x) ** 2 + (p.y - y) ** 2 < best[1] ? [c, (p.x - x) ** 2 + (p.y - y) ** 2] : best), [0, Infinity])[0])
    centres.forEach((c, i) => { const mine = points.filter((_, j) => group[j] === i); if (mine.length) centres[i] = [median(mine.map((p) => p.x)), median(mine.map((p) => p.y))] })
  }
  return centres.map(([x, y], i) => ({ x: Math.round(x), y: Math.round(y), members: points.map((_, j) => j).filter((j) => group[j] === i) }))
    .sort((a, b) => b.members.length - a.members.length || a.x - b.x)
}

const median = (values) => { const s = [...values].sort((a, b) => a - b); return s[Math.floor(s.length / 2)] }

// Short names of the venues, as the page shows them.
const VENUES = { aaai: 'AAAI', acl: 'ACL', 'acm-mm': 'ACM MM', cikm: 'CIKM', emnlp: 'EMNLP', icaif: 'ICAIF', iclr: 'ICLR', icml: 'ICML', ijcai: 'IJCAI',
  jf: 'Journal of Finance', jfe: 'Journal of Financial Economics', kdd: 'KDD', naacl: 'NAACL', neurips: 'NeurIPS', rfs: 'Review of Financial Studies',
  sigir: 'SIGIR', wsdm: 'WSDM', www: 'WWW', afa: 'AFA', efa: 'EFA', cicf: 'CICF', cfam: 'CFAM', cfrc: 'CFRC' }

// A radar paper's venue is free text from arXiv's comment field; only well-known venues are
// named, the rest are shown as arXiv (or NBER).
const RADAR_VENUES = [['ICAIF', 'ICAIF'], ['KDD', 'KDD'], ['ACL', 'ACL'], ['AAAI', 'AAAI'], ['EMNLP', 'EMNLP'], ['NBER', 'NBER'], ['CIKM', 'CIKM'],
  ['IJCAI', 'IJCAI'], ['WWW', 'WWW'], ['NeurIPS', 'NeurIPS'], ['Review of Financial Studies', 'Review of Financial Studies'], ['ACM MM', 'ACM MM'],
  ['SIGIR', 'SIGIR'], ['WSDM', 'WSDM'], ['Journal of Finance', 'Journal of Finance'], ['Journal of Financial Economics', 'Journal of Financial Economics'],
  ['ICML', 'ICML'], ['ICLR', 'ICLR']]
export function venueName(row) {
  if (VENUES[row.venue]) return VENUES[row.venue]
  if (row.src !== 'radar') return row.venue || ''
  const found = RADAR_VENUES.find(([needle]) => (row.venue || '').length < 40 && (row.venue || '').includes(needle))
  return found ? found[1] : 'arXiv'
}

const CACHE = join(ATLAS_DIR, '.cache')
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'))

export async function embedder() {
  const { env, pipeline } = await import('@xenova/transformers')
  const MODEL = 'Xenova/all-MiniLM-L6-v2'
  const models = join(ROOT, 'docs', 'public', 'models')
  const local = existsSync(models) ? readdirSync(models).map((name) => join(models, name)).find((dir) => existsSync(join(dir, MODEL, 'config.json'))) : null
  if (!local) throw new Error('The embedding model is not in docs/public/models/; run `npm run docs:gen` first.')
  env.localModelPath = `${local}/`
  env.allowRemoteModels = false
  const extract = await pipeline('feature-extraction', MODEL)
  const file = join(CACHE, 'embeddings.json')
  const kept = existsSync(file) ? readJson(file) : {}
  const used = {}
  return {
    async embed(text) {
      const h = createHash('sha1').update(text).digest('hex').slice(0, 16)
      if (!kept[h]) kept[h] = Array.from((await extract([text], { pooling: 'mean', normalize: true })).data, (x) => Math.round(x * 1e4) / 1e4)
      used[h] = kept[h]
      return Float32Array.from(kept[h])
    },
    // Keeps what this run used plus what other runs (the map, the paper pages) cached.
    save() { writeFileSync(file, JSON.stringify({ ...kept, ...used })) },
  }
}

/**
 * Relatedness beyond the text: bibliographic coupling (shared references, cosine of the two
 * reference sets) and direct citation, both from OpenAlex. `items` carry `refs` (a Set of
 * OpenAlex ids) and `oa` (their own id). Returns `bonus(i, j)` and the pair `key(i, j)`.
 */
export function relatedness(items) {
  const byRef = new Map()
  items.forEach((item, i) => { for (const ref of item.refs) byRef.set(ref, [...(byRef.get(ref) || []), i]) })
  const coupling = new Map()
  const key = (i, j) => (i < j ? i * 100000 + j : j * 100000 + i)
  for (const list of byRef.values()) {
    if (list.length > 200) continue // a reference everyone cites says little
    for (let a = 0; a < list.length; a++) for (let b = a + 1; b < list.length; b++) coupling.set(key(list[a], list[b]), (coupling.get(key(list[a], list[b])) || 0) + 1)
  }
  for (const [k, shared] of coupling) { const i = Math.floor(k / 100000), j = k % 100000; coupling.set(k, shared / Math.sqrt(items[i].refs.size * items[j].refs.size)) }
  const byOa = new Map(items.map((item, i) => [item.oa, i]).filter(([oa]) => oa))
  const cites = new Set()
  items.forEach((item, i) => { for (const ref of item.refs) if (byOa.has(ref)) cites.add(key(i, byOa.get(ref))) })
  return { key, bonus: (i, j) => 0.8 * (coupling.get(key(i, j)) || 0) + (cites.has(key(i, j)) ? 0.25 : 0) }
}

/** The text a paper is embedded by: its title and abstract (the same in every script, so the cache hits). */
export const paperText = (row, work, extra = '') => [row.t, work?.ab || extra || row.e || ''].join('\n')

const unit = (v) => { const len = Math.hypot(...v) || 1; return Float32Array.from(v, (x) => x / len) }

/**
 * The map's points from the cache: the labelled AI × finance papers from 2020 on, then the
 * milestones, with their embeddings and a relatedness bonus (coupling and citation) per pair.
 */
async function gather() {
  const rows = readFileSync(join(CACHE, 'corpus.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line))
  const labels = readJson(join(CACHE, 'labels.json'))
  const works = readJson(join(CACHE, 'openalex.json'))
  const atlas = loadAtlas()
  const work = (id) => (id ? works[`openalex:${id}`] : null)
  const { embed, save } = await embedder()

  // The site's own pages of the papers not on the radar (scripts/site/paper_library.mjs).
  const pagesFile = join(ROOT, 'data', 'papers', 'papers.json')
  const slugs = new Map(existsSync(pagesFile) ? readJson(pagesFile).papers.map((p) => [p.k, p.s]) : [])
  const items = [] // papers, then milestones
  const unlabelled = []
  for (const row of rows) {
    // Workshop papers have a page on the site but are not on the map (scripts/atlas/corpus.py).
    if (row.year < 2020 || row.track === 'workshop') continue
    const label = labels[row.key]
    if (!label) { unlabelled.push(row); continue }
    if (label.fin !== 1) continue
    const w = work(row.work)
    const text = paperText(row, w)
    // Every paper links to its page on this site: the radar's, or its own (paper_library.mjs).
    const slug = row.radar ? '' : slugs.get(row.key)
    let href = row.url || (row.doi ? `https://doi.org/${row.doi}` : '')
    if (row.radar) href = `/arxiv/paper/${paperSlug(row.radar)}/`
    else if (slug) href = `/paper/${slug}/`
    else if (!href && w) href = `https://openalex.org/${w.oa}`
    items.push({
      paper: { k: row.radar || slug || undefined, t: row.t, yr: row.year, v: venueName(row), s: label.stage, g: label.segment, a: label.assets?.length ? label.assets : undefined, h: href, r: row.radar ? 1 : undefined },
      text, oa: w?.oa || null, refs: new Set(w?.refs || []),
    })
  }
  const papers = items.length
  // A milestone's text is its English description only: the model reads English.
  const milestoneWork = {}
  for (const w of Object.values(works)) if (w.doi) milestoneWork[w.doi] = w
  for (const entry of atlas.entries) {
    const doi = (entry.doi || (entry.arxiv ? `10.48550/arxiv.${entry.arxiv}` : '')).toLowerCase()
    const w = milestoneWork[doi] || null
    items.push({ m: entry.id, text: [entry.name, entry.title, entry.en].filter(Boolean).join('\n'), oa: w?.oa || null, refs: new Set(w?.refs || []), entry })
  }
  const vectors = []
  for (const item of items) vectors.push(unit(await embed(item.text)))
  save()

  const { bonus, key } = relatedness(items)
  return { items, papers, vectors, bonus, key, unlabelled }
}

const MEETINGS = /^(AFA|EFA|CICF|CFAM|CFRC)$/
const sourcesOf = (list) => ({ venue: list.filter((p) => !p.r && !MEETINGS.test(p.v)).length, meeting: list.filter((p) => MEETINGS.test(p.v)).length, radar: list.filter((p) => p.r).length })

/** Builds data/atlas/map.json afresh from the cache and the milestones: every point moves. */
export async function buildMap() {
  const { items, papers, vectors, bonus, key, unlabelled } = await gather()
  const atlas = loadAtlas()
  if (unlabelled.length) console.warn(`${unlabelled.length} papers have no label yet and are left out; see \`node scripts/site/atlas_map.mjs --add\`.`)

  // Papers find their neighbours among the papers; a milestone only among the papers, so it
  // sits inside the research it is close to.
  const near = nearest(vectors.slice(0, papers), 6, bonus)
  for (let i = papers; i < items.length; i++) {
    const found = []
    for (let j = 0; j < papers; j++) {
      let s = 0
      for (let d = 0; d < vectors[i].length; d++) s += vectors[i][d] * vectors[j][d]
      found.push([j, s + bonus(i, j)])
    }
    near.push(found.sort((a, b) => b[1] - a[1]).slice(0, 5))
  }
  const linked = new Map()
  const link = (i, j, w) => { if (i !== j) linked.set(key(i, j), Math.max(linked.get(key(i, j)) || 0, w)) }
  near.forEach((list, i) => list.forEach(([j, s]) => link(i, j, Math.max(0.05, Math.min(1, s)))))
  const at = new Map(items.map((item, i) => [item.m, i]).filter(([m]) => m))
  for (const entry of atlas.entries) for (const from of entry.from) if (at.has(entry.id) && at.has(from.id)) link(at.get(entry.id), at.get(from.id), 0.4)
  // Small groups with no link to the rest are tied to the main body by their most similar pair.
  const parent = items.map((_, i) => i)
  const root = (i) => (parent[i] === i ? i : (parent[i] = root(parent[i])))
  for (const k of linked.keys()) parent[root(Math.floor(k / 100000))] = root(k % 100000)
  const members = new Map()
  items.forEach((_, i) => members.set(root(i), [...(members.get(root(i)) || []), i]))
  const parts = [...members.values()].sort((a, b) => b.length - a.length)
  for (const part of parts.slice(1)) {
    let best = [part[0], parts[0][0], -Infinity]
    for (const i of part) for (const j of parts[0]) {
      let s = 0
      for (let d = 0; d < vectors[i].length; d++) s += vectors[i][d] * vectors[j][d]
      if (s > best[2]) best = [i, j, s]
    }
    link(best[0], best[1], Math.max(0.05, best[2]))
  }
  const tune = JSON.parse(process.env.ATLAS_MAP_TUNE || '{}')
  const sharpen = (w) => Math.max(0.02, w) ** (tune.power || 2)
  const links = [...linked].map(([k, w]) => [Math.floor(k / 100000), k % 100000, sharpen(w)])
  const xy = placePoints(vectors, links, tune)
  // How well the picture keeps neighbours: of each paper's six most related papers, the
  // share that are among its twelve nearest points on the map.
  let kept = 0
  for (let i = 0; i < papers; i++) {
    const close = new Set(Array.from({ length: papers }, (_, j) => j).filter((j) => j !== i)
      .sort((a, b) => Math.hypot(xy[a][0] - xy[i][0], xy[a][1] - xy[i][1]) - Math.hypot(xy[b][0] - xy[i][0], xy[b][1] - xy[i][1])).slice(0, 12))
    kept += near[i].filter(([j]) => close.has(j)).length / near[i].length
  }
  console.log(`neighbours kept: ${(kept / papers).toFixed(3)}`)

  // Areas: groups of papers by position, named by hand (data/atlas/map_regions.yaml).
  const paperPoints = xy.slice(0, papers).map(([x, y]) => ({ x, y }))
  const groups = groupsOf(paperPoints, 14)
  const namesFile = join(ATLAS_DIR, 'map_regions.yaml')
  const names = existsSync(namesFile) ? readYaml(namesFile).regions || [] : []
  const regions = groups.map((g, i) => ({ i, n: g.members.length, x: g.x, y: g.y, zh: names[i]?.zh || '', en: names[i]?.en || '' }))

  const drawn = new Set()
  near.forEach((list, i) => list.slice(0, 2).forEach(([j]) => drawn.add(key(i, j))))
  const map = {
    w: MAP_W, h: MAP_H, built: new Date().toISOString().slice(0, 10),
    sources: sourcesOf(items.slice(0, papers).map((it) => it.paper)),
    papers: items.slice(0, papers).map((item, i) => ({ ...item.paper, x: xy[i][0], y: xy[i][1] })),
    milestones: items.slice(papers).map((item, i) => ({ m: item.m, x: xy[papers + i][0], y: xy[papers + i][1] })),
    edges: [...drawn].map((k) => [Math.floor(k / 100000), k % 100000]).sort((a, b) => a[0] - b[0] || a[1] - b[1]),
    regions,
  }
  writeFileSync(join(ATLAS_DIR, 'map.json'), `${JSON.stringify(map)}\n`)
  // A sheet for naming the areas: each group's most typical titles and labels.
  const sheet = groups.map((g, i) => {
    const count = (f) => Object.entries(g.members.reduce((m, j) => { const v = f(items[j].paper); m[v] = (m[v] || 0) + 1; return m }, {})).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([v, n]) => `${v} ${n}`).join(', ')
    const centre = [...g.members].sort((a, b) => Math.hypot(xy[a][0] - g.x, xy[a][1] - g.y) - Math.hypot(xy[b][0] - g.x, xy[b][1] - g.y))
    const inside = items.slice(papers).filter((_, k) => g.members.length && Math.hypot(xy[papers + k][0] - g.x, xy[papers + k][1] - g.y) < 90).map((it) => it.m)
    return `## ${i}  n=${g.members.length}  at ${g.x},${g.y}  name: ${names[i]?.zh || '?'}\nstage: ${count((p) => p.s)} | segment: ${count((p) => p.g)}\nmilestones near: ${inside.join(', ')}\n${centre.slice(0, 14).map((j) => `- ${items[j].paper.t}`).join('\n')}`
  }).join('\n\n')
  writeFileSync(join(CACHE, 'regions.md'), `${sheet}\n`)
  return map
}

// A paper's identity across rebuilds: its title (letters and digits in any script), year,
// venue and link, so that two papers that share a short title stay apart.
// A paper's identity across rebuilds: its key `k` (radar id or page slug); papers placed before
// keys existed are matched by title (letters and digits in any script), year, venue and link,
// else by title, year and venue when that is unique.
const looseId = (p) => `${p.t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')}|${p.yr}|${p.v}`
const paperIds = (p) => [p.k ? `k:${p.k}` : '', `${looseId(p)}|${p.h || ''}`, looseId(p)].filter(Boolean)

/**
 * Adds the papers (and milestones) that are not yet on data/atlas/map.json, keeping every old
 * point, line and area where it is, so the map a reader saw last week stays recognisable.
 * The papers added this time carry `nw: 1`, which the page can pick out. Papers that left the
 * sources are taken off. A full rebuild (`buildMap`) is still due with each new atlas version,
 * when the areas are renamed.
 */
export async function addToMap() {
  const old = readJson(join(ATLAS_DIR, 'map.json'))
  const { items, papers, vectors, bonus, key, unlabelled } = await gather()
  if (unlabelled.length) {
    writeFileSync(join(CACHE, 'unlabelled.jsonl'), `${unlabelled.map((row) => JSON.stringify({ key: row.key, t: row.t, e: row.e || '' })).join('\n')}\n`)
    console.warn(`${unlabelled.length} papers have no label yet: data/atlas/.cache/unlabelled.jsonl. Label them (data/atlas/.cache/labels.json) and run again to add them.`)
  }
  const oldAt = new Map()
  const loose = new Map()
  old.papers.forEach((p) => loose.set(looseId(p), (loose.get(looseId(p)) || 0) + 1))
  old.papers.forEach((p, i) => { for (const id of paperIds(p)) if (id !== looseId(p) || loose.get(id) === 1) oldAt.set(id, [p.x, p.y, i]) })
  old.milestones.forEach((m, i) => oldAt.set(`m:${m.m}`, [m.x, m.y, old.papers.length + i]))
  // Each old point is used once, by the first new item that claims it.
  const claimed = new Set()
  const findOld = (item) => {
    for (const id of item.m ? [`m:${item.m}`] : paperIds(item.paper)) {
      const at = oldAt.get(id)
      if (at && !claimed.has(at[2])) { claimed.add(at[2]); return at }
    }
    return null
  }
  const found = items.map(findOld)
  const xy = found.map((at) => (at ? [at[0], at[1]] : null))
  const fresh = items.map((_, i) => i).filter((i) => !xy[i])
  const gone = old.papers.length + old.milestones.length - (items.length - fresh.length)

  // Each new point's neighbours among the papers, as in the full build.
  const near = []
  for (const i of fresh) {
    const found = []
    for (let j = 0; j < papers; j++) {
      if (j === i) continue
      let s = 0
      for (let d = 0; d < vectors[i].length; d++) s += vectors[i][d] * vectors[j][d]
      found.push([j, s + bonus(i, j)])
    }
    near[i] = found.sort((a, b) => b[1] - a[1]).slice(0, i < papers ? 6 : 5)
  }
  const placed = placeNew(xy, near, { w: old.w, h: old.h })
  // The same check as the full build: of each new paper's six most related papers, the share
  // among its twelve nearest points.
  let kept = 0, counted = 0
  for (const i of fresh) {
    if (i >= papers) continue
    const close = new Set(Array.from({ length: papers }, (_, j) => j).filter((j) => j !== i)
      .sort((a, b) => Math.hypot(placed[a][0] - placed[i][0], placed[a][1] - placed[i][1]) - Math.hypot(placed[b][0] - placed[i][0], placed[b][1] - placed[i][1])).slice(0, 12))
    kept += near[i].filter(([j]) => close.has(j)).length / near[i].length; counted++
  }
  if (counted) console.log(`neighbours kept (new papers): ${(kept / counted).toFixed(3)}`)

  // Old lines are kept (renumbered); each new point gets lines to its two closest papers.
  const index = new Map(found.map((at, i) => [at?.[2], i]).filter(([o]) => o !== undefined))
  const drawn = new Set()
  for (const [a, b] of old.edges) if (index.has(a) && index.has(b)) drawn.add(key(index.get(a), index.get(b)))
  for (const i of fresh) near[i].slice(0, 2).forEach(([j]) => drawn.add(key(i, j)))

  const isNew = new Set(fresh)
  const list = items.slice(0, papers).map((item, i) => ({ ...item.paper, x: placed[i][0], y: placed[i][1], ...(isNew.has(i) ? { nw: 1 } : {}) }))
  const added = fresh.filter((i) => i < papers).length
  const map = {
    ...old,
    updated: new Date().toISOString().slice(0, 10), added,
    sources: sourcesOf(list),
    papers: list,
    milestones: items.slice(papers).map((item, k) => ({ m: item.m, x: placed[papers + k][0], y: placed[papers + k][1] })),
    edges: [...drawn].map((k) => [Math.floor(k / 100000), k % 100000]).sort((a, b) => a[0] - b[0] || a[1] - b[1]),
  }
  if (!fresh.length && !gone) { console.log('Nothing new: map.json is unchanged.'); return { map: old, added: 0, gone: 0, unlabelled: unlabelled.length } }
  writeFileSync(join(ATLAS_DIR, 'map.json'), `${JSON.stringify(map)}\n`)
  return { map, added, milestones: fresh.length - added, gone, unlabelled: unlabelled.length }
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop()) && process.argv.includes('--add')) {
  const { map, added, milestones, gone, unlabelled } = await addToMap()
  console.log(`Map: added ${added} papers${milestones ? ` and ${milestones} milestones` : ''}, took off ${gone}; ${map.papers.length} papers now (${JSON.stringify(map.sources)}).${unlabelled ? ` ${unlabelled} await labels.` : ''}`)
} else if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const map = await buildMap()
  console.log(`Map: ${map.papers.length} papers (${JSON.stringify(map.sources)}), ${map.milestones.length} milestones, ${map.edges.length} lines, ${map.regions.length} areas.`)
}
