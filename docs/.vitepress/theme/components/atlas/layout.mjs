// Where things go in the atlas's figures. Plain functions of the milestone list, so the
// page, the build and the tests draw the same picture.

export const LANES = ['pricing', 'quant', 'agent', 'text', 'credit']

const PILL_W = 128, PILL_H = 24, GAP_X = 8, ROW = 31
const AXIS_W = 54, LANE_GAP = 30, HEAD = 64, FOOT = 40 // the foot carries the figure's name, version and licence
const EMPTY_YEAR = 16, YEAR_PAD = 12
const SQ = 8, SQ_GAP = 3, SQ_PAD = 12 // the representative papers' squares, below a year's bars

const yearOf = (entry) => Number(entry.date.slice(0, 4))

/**
 * The main figure: one column group per route, time running upwards, one band per year.
 * A band is as tall as its busiest route needs; a year without milestones is a thin band,
 * so the long quiet stretch before 2018 does not push the recent years off the screen.
 */
export function flowLayout(entries, lanes = LANES, { head = HEAD, papers = [] } = {}) {
  if (!entries.length) return { width: 0, height: 0, years: [], lanes: [], nodes: [], edges: [] }
  const allYears = [...entries.map(yearOf), ...papers.map((p) => p.yr)]
  const first = Math.min(...allYears), last = Math.max(...allYears)
  const cell = new Map() // 'lane|year' -> entries, oldest first
  for (const entry of [...entries].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))) {
    const key = `${entry.lane}|${yearOf(entry)}`
    cell.set(key, [...(cell.get(key) || []), entry])
  }
  const busiest = (lane) => Math.max(0, ...[...cell].filter(([key]) => key.startsWith(`${lane}|`)).map(([, list]) => list.length))
  // Two columns of bars per route; three only where one year holds more than 18 of them, so the
  // figure stays narrow enough to read at the width of the page and grows downwards instead.
  const cols = Object.fromEntries(lanes.map((lane) => [lane, busiest(lane) > 18 ? 3 : 2]))
  const rowsIn = (lane, year) => Math.ceil((cell.get(`${lane}|${year}`)?.length || 0) / cols[lane])
  // Squares: one per representative paper, most cited first, wrapped to the width of the route.
  const squares = new Map() // 'lane|year' -> papers
  for (const paper of [...papers].sort((a, b) => (b.c || 0) - (a.c || 0) || a.t.localeCompare(b.t))) {
    if (!lanes.includes(paper.lane)) continue
    const key = `${paper.lane}|${paper.yr}`
    squares.set(key, [...(squares.get(key) || []), paper])
  }
  const perRow = (lane) => Math.floor((cols[lane] * PILL_W + (cols[lane] - 1) * GAP_X + SQ_GAP) / (SQ + SQ_GAP))
  const squareRows = (lane, year) => Math.ceil((squares.get(`${lane}|${year}`)?.length || 0) / perRow(lane))
  const squareH = (lane, year) => (squareRows(lane, year) ? squareRows(lane, year) * (SQ + SQ_GAP) + SQ_PAD : 0)

  let x = AXIS_W
  const laneBoxes = lanes.map((id) => {
    const w = cols[id] * PILL_W + (cols[id] - 1) * GAP_X
    const box = { id, x, w, cols: cols[id], count: entries.filter((entry) => entry.lane === id).length }
    x += w + LANE_GAP
    return box
  })
  const width = x - LANE_GAP + 8

  const years = []
  for (let year = first; year <= last; year++) {
    const rows = Math.max(...lanes.map((lane) => rowsIn(lane, year)))
    const tall = Math.max(...lanes.map((lane) => rowsIn(lane, year) * ROW + squareH(lane, year)))
    years.push({ year, rows, h: tall ? tall + YEAR_PAD : EMPTY_YEAR })
  }
  const height = head + years.reduce((sum, band) => sum + band.h, 0) + FOOT
  let bottom = height - FOOT
  for (const band of years) { band.y1 = bottom; band.y0 = bottom - band.h; bottom = band.y0 }

  const nodes = []
  const dots = []
  for (const band of years) {
    for (const lane of laneBoxes) {
      // Squares fill the bottom of the band, oldest row at the bottom; the bars share the rest.
      const sq = squares.get(`${lane.id}|${band.year}`) || []
      const below = squareH(lane.id, band.year)
      const n = perRow(lane.id)
      sq.forEach((paper, i) => {
        const r = Math.floor(i / n), col = i % n
        dots.push({ paper, lane: lane.id, x: lane.x + col * (SQ + SQ_GAP), y: band.y1 - SQ_PAD / 2 - (r + 1) * (SQ + SQ_GAP) + SQ_GAP, s: SQ })
      })
      const list = cell.get(`${lane.id}|${band.year}`) || []
      const rows = Math.ceil(list.length / lane.cols)
      list.forEach((entry, i) => {
        const row = Math.floor(i / lane.cols), col = i % lane.cols
        const inRow = Math.min(lane.cols, list.length - row * lane.cols)
        const indent = (lane.cols - inRow) * (PILL_W + GAP_X) / 2
        const cy = band.y1 - below - (row + 0.5) * ((band.h - below) / rows)
        nodes.push({ id: entry.id, entry, lane: lane.id, x: lane.x + indent + col * (PILL_W + GAP_X), y: cy - PILL_H / 2, w: PILL_W, h: PILL_H })
      })
    }
  }

  const at = new Map(nodes.map((node) => [node.id, node]))
  const edges = []
  for (const node of nodes) {
    for (const link of node.entry.from || []) {
      const parent = at.get(link.id)
      if (!parent) continue
      edges.push({ from: parent.id, to: node.id, evidence: link.evidence, cross: parent.lane !== node.lane, d: curve(parent, node) })
    }
  }
  for (const box of laneBoxes) box.papers = papers.filter((p) => p.lane === box.id).length
  return { width, height, years, lanes: laneBoxes, nodes, dots, edges, pill: { w: PILL_W, h: PILL_H } }
}

// From the top of the older milestone up to the bottom of the newer one; side to side
// when the two sit in the same row.
function curve(a, b) {
  const ax = a.x + a.w / 2, bx = b.x + b.w / 2
  if (Math.abs(a.y - b.y) < a.h) {
    const left = ax < bx
    const x1 = left ? a.x + a.w : a.x, x2 = left ? b.x : b.x + b.w, y = a.y + a.h / 2, mid = (x1 + x2) / 2
    return `M${x1},${y} C${mid},${y - 14} ${mid},${b.y + b.h / 2 - 14} ${x2},${b.y + b.h / 2}`
  }
  const up = b.y < a.y
  const y1 = up ? a.y : a.y + a.h, y2 = up ? b.y + b.h : b.y, mid = (y1 + y2) / 2
  return `M${r(ax)},${r(y1)} C${r(ax)},${r(mid)} ${r(bx)},${r(mid)} ${r(bx)},${r(y2)}`
}
const r = (n) => Math.round(n * 10) / 10

/**
 * Text broken into lines no wider than `width` at font size `size` (by textWidth): Latin at
 * spaces, Chinese after its enumeration commas, or anywhere when a phrase alone is too wide.
 */
export function wrapText(text, width, size = 12) {
  const cjk = /[⺀-鿿]/.test(text)
  const pieces = String(text).split(cjk ? /(?<=[、，；])/ : /(?<= )/)
  const lines = []
  let line = ''
  const push = (piece) => {
    if (!line || textWidth((line + piece).trimEnd(), size) <= width) { line += piece; return }
    lines.push(line.trimEnd())
    line = piece.trimStart()
  }
  for (const piece of pieces) {
    if (textWidth(piece.trimEnd(), size) <= width) push(piece)
    else for (const ch of piece) push(ch)
  }
  if (line.trim()) lines.push(line.trimEnd())
  return lines
}

/**
 * The heads of the routes: name, count and note, each broken to the width of its route, and the
 * height of the tallest head, so that no head runs into the next route.
 */
export function laneHeads(lanes, label) {
  const NAME = 15, NAME_LH = 19, NOTE = 12, NOTE_LH = 16
  const heads = lanes.map((lane) => {
    const width = lane.w - 4
    const name = wrapText(label.name(lane), width, NAME)
    const note = wrapText(label.note(lane), width, NOTE)
    let y = 16
    const lines = []
    for (const text of name) { lines.push({ text, y, kind: 'name' }); y += NAME_LH }
    y -= 3
    lines.push({ text: label.count(lane), y, kind: 'count' }); y += NOTE_LH + 2
    for (const text of note) { lines.push({ text, y, kind: 'note' }); y += NOTE_LH }
    return { id: lane.id, x: lane.x, w: lane.w, lines, bottom: y - NOTE_LH + 6 }
  })
  const bar = Math.max(...heads.map((h) => h.bottom)) + 6
  return { heads, bar, head: bar + 14 }
}

/** A name that fits a pill: the rough width of mixed Latin and CJK text at the pill's size. */
export function textWidth(text, size = 12.5) {
  let w = 0
  for (const ch of String(text)) w += /[⺀-鿿＀-￯]/.test(ch) ? size : /[A-Z0-9&]/.test(ch) ? size * 0.64 : /[ilj.,:'|()\- ]/.test(ch) ? size * 0.3 : size * 0.54
  return w
}

const time = (date) => Number(date.slice(0, 4)) + (Number(date.slice(5, 7)) - 0.5) / 12

/** Citations per year since first public release, from the date the numbers were read. */
export function citesPerYear(entry, fetched) {
  if (!(entry.cites > 0)) return null
  const now = fetched ? time(fetched.slice(0, 7)) : time(entry.date) + 1
  return entry.cites / Math.max(0.5, now - time(entry.date))
}

/** A repository counts as maintained when it was pushed to within the year before `fetched`. */
export function maintained(entry, fetched) {
  if (!entry.stars || entry.archived) return false
  if (!entry.pushed || !fetched) return true
  return (Date.parse(fetched) - Date.parse(entry.pushed)) / 864e5 <= 365
}

/**
 * The impact figure: GitHub stars across, citations per year up the side, both on log scales.
 * Work with citations but no repository goes in a strip on the left, at its height; work with
 * a repository but no citation record goes in a strip along the bottom, at its place across.
 * The largest are named, as many as fit without covering each other.
 */
export function impactLayout(entries, fetched, { width = 1240, height = 640, labels = 30, stripLabels = 12 } = {}) {
  const pad = { l: 290, r: 28, t: 22, b: 104 }
  const strip = { x: 222, y: height - 44 }
  const list = entries.map((entry) => ({ entry, s: entry.stars > 0 ? entry.stars : null, c: citesPerYear(entry, fetched) })).filter((p) => p.s || p.c)
  if (!list.length) return { width, height, pad, strip, points: [], xTicks: [], yTicks: [] }
  const span = (values) => [Math.floor(Math.log10(Math.min(...values))), Math.ceil(Math.log10(Math.max(...values)) + 0.001)]
  const [x0, x1] = span(list.filter((p) => p.s).map((p) => p.s))
  const [y0, y1] = span(list.filter((p) => p.c).map((p) => p.c))
  const sx = (v) => pad.l + (Math.log10(v) - x0) / Math.max(1, x1 - x0) * (width - pad.l - pad.r)
  const sy = (v) => height - pad.b - (Math.log10(v) - y0) / Math.max(1, y1 - y0) * (height - pad.t - pad.b)
  const points = list.map(({ entry, s, c }) => ({
    id: entry.id, entry, stars: s, perYear: c, where: s && c ? 'plot' : s ? 'bottom' : 'left', live: maintained(entry, fetched),
    x: r(s ? sx(s) : strip.x), y: r(c ? sy(c) : strip.y),
  }))
  // Points that share a place in a strip are spread a little along it.
  for (const where of ['left', 'bottom']) {
    const inStrip = points.filter((p) => p.where === where).sort((a, b) => (where === 'left' ? a.y - b.y : a.x - b.x))
    for (let i = 1; i < inStrip.length; i++) {
      const prev = inStrip[i - 1], p = inStrip[i]
      if (where === 'left' && p.y - prev.y < 11 && Math.abs(p.x - prev.x) < 11) p.x = r(prev.x + (prev.x >= strip.x ? -12 : 12) * (i % 2 ? 1 : -1) + (prev.x - strip.x))
      if (where === 'bottom' && p.x - prev.x < 11 && Math.abs(p.y - prev.y) < 11) p.y = r(prev.y === strip.y ? strip.y - 12 : strip.y)
    }
  }
  // Names for the largest first (stars and citations a year weighed alike, on the log scale).
  const weight = (p) => Math.log10(p.stars || 1) + Math.log10((p.perYear || 0.1) * 30)
  const boxes = points.map((p) => ({ x0: p.x - 7, x1: p.x + 7, y0: p.y - 7, y1: p.y + 7 }))
  const hits = (box) => boxes.some((b) => box.x0 < b.x1 && box.x1 > b.x0 && box.y0 < b.y1 && box.y1 > b.y0)
  // The left strip (papers without a repository) is named on its left, up to its own budget.
  let named = 0, namedLeft = 0
  for (const p of [...points].sort((a, b) => weight(b) - weight(a))) {
    const left = p.where === 'left'
    if (left ? namedLeft >= stripLabels : named >= labels) continue
    const w = textWidth(p.entry.name, 12) + 4
    for (const side of left ? ['left'] : ['right', 'left']) {
      const x = side === 'right' ? p.x + 9 : p.x - 9 - w
      const box = { x0: x, x1: x + w, y0: p.y - 8, y1: p.y + 8 }
      if (box.x0 < 4 || box.x1 > width - 4 || hits(box)) continue
      boxes.push(box); p.label = { x: side === 'right' ? p.x + 9 : p.x - 9, anchor: side === 'right' ? 'start' : 'end', box }
      if (left) namedLeft += 1; else named += 1
      break
    }
  }
  const xTicks = [], yTicks = []
  for (let e = x0; e <= x1; e++) xTicks.push({ value: 10 ** e, x: r(sx(10 ** e)) })
  for (let e = y0; e <= y1; e++) yTicks.push({ value: 10 ** e, y: r(sy(10 ** e)) })
  return { width, height, pad, strip, points, xTicks, yTicks }
}

/** 12 300 -> '1.2万' / '12.3k': short numbers for labels and axes. */
export function shortNumber(value, code = 'zh') {
  if (!Number.isFinite(value)) return '—'
  const trim = (n) => String(Math.round(n * 10) / 10).replace(/\.0$/, '')
  if (code === 'zh') return value >= 1e8 ? `${trim(value / 1e8)}亿` : value >= 1e4 ? `${trim(value / 1e4)}万` : String(value)
  return value >= 1e6 ? `${trim(value / 1e6)}M` : value >= 1e3 ? `${trim(value / 1e3)}k` : String(value)
}

/** The research map's milestone dots: radius from the larger of citations and stars (log). */
export function milestoneDots(map, byId) {
  return map.points.filter((p) => p.m && byId.has(p.m)).map((p) => {
    const entry = byId.get(p.m)
    const weight = Math.max(entry.cites || 0, entry.stars || 0, 1)
    return { ...p, entry, weight, r: 5 + Math.min(8, Math.log10(weight) * 1.8) }
  })
}

/**
 * The research map's milestones: dot size from the larger of citations and stars (log),
 * and name labels placed greedily, largest first, beside the dot where nothing else is.
 * `map` is the loader's researchMap(); `byId` maps milestone ids to entries; `regionBoxes`
 * are the boxes of the area names, which labels must not cover.
 */
export function mapMilestones(map, byId, regionBoxes = []) {
  const list = milestoneDots(map, byId)
  const taken = list.map((p) => ({ x0: p.x - p.r, x1: p.x + p.r, y0: p.y - p.r, y1: p.y + p.r }))
  // Area names are drawn first; milestone names keep out of them.
  for (const box of regionBoxes) taken.push(box)
  const clear = (box) => box.x0 > 4 && box.x1 < map.w - 4 && box.y0 > 4 && box.y1 < map.h - 4 && !taken.some((t) => box.x0 < t.x1 && box.x1 > t.x0 && box.y0 < t.y1 && box.y1 > t.y0)
  for (const p of [...list].sort((a, b) => b.weight - a.weight)) {
    const w = textWidth(p.entry.name, 12) + 4, h = 15
    const spots = [
      { x: p.x + p.r + 4, y: p.y, anchor: 'start', box: { x0: p.x + p.r + 2, x1: p.x + p.r + 4 + w, y0: p.y - h / 2, y1: p.y + h / 2 } },
      { x: p.x - p.r - 4, y: p.y, anchor: 'end', box: { x0: p.x - p.r - 4 - w, x1: p.x - p.r - 2, y0: p.y - h / 2, y1: p.y + h / 2 } },
      { x: p.x, y: p.y - p.r - 9, anchor: 'middle', box: { x0: p.x - w / 2, x1: p.x + w / 2, y0: p.y - p.r - 2 - h, y1: p.y - p.r - 2 } },
      { x: p.x, y: p.y + p.r + 9, anchor: 'middle', box: { x0: p.x - w / 2, x1: p.x + w / 2, y0: p.y + p.r + 2, y1: p.y + p.r + 2 + h } },
    ]
    const spot = spots.find((s) => clear(s.box))
    if (spot) { p.label = spot; taken.push(spot.box) }
  }
  return list
}

/**
 * Area names on the research map, one per named group, moved up or down a little when one
 * would cover another name or a milestone dot (`avoid` boxes). `name(region)` gives the text.
 */
export function mapRegions(regions, name, avoid = [], size = 15) {
  const placed = []
  const hits = (box, list) => list.some((b) => box.x0 < b.x1 && box.x1 > b.x0 && box.y0 < b.y1 && box.y1 > b.y0)
  for (const region of [...regions].sort((a, b) => b.n - a.n)) {
    const label = name(region)
    if (!label || placed.some((p) => p.label === label)) continue
    const w = textWidth(label, size) + 10, h = size + 8
    for (const dy of [0, -22, 22, -44, 44]) {
      const y = region.y + dy
      const box = { x0: region.x - w / 2, x1: region.x + w / 2, y0: y - h / 2, y1: y + h / 2 }
      if (hits(box, placed.map((p) => p.box)) || hits(box, avoid)) continue
      placed.push({ ...region, y, label, box })
      break
    }
  }
  return placed
}

/**
 * The research map's visible window (a viewBox) after zooming by `factor` about the point
 * (cx, cy) in map units, kept inside the map and between 1× and `max`×.
 */
export function zoomView(view, map, factor, cx, cy, max = 10) {
  const w = Math.min(map.w, Math.max(map.w / max, view.w / factor))
  const h = w * map.h / map.w
  const fx = (cx - view.x) / view.w, fy = (cy - view.y) / view.h
  return clampView({ x: cx - fx * w, y: cy - fy * h, w, h }, map)
}

/** The window moved so that it stays inside the map. */
export function clampView(view, map) {
  return { ...view, x: Math.min(map.w - view.w, Math.max(0, view.x)), y: Math.min(map.h - view.h, Math.max(0, view.y)) }
}
