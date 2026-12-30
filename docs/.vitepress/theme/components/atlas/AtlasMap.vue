<script setup>
// 图三：研究关系图。2020 年以来的 AI × 金融论文（小圆点）和代表性工作（大圆点）放在同一张图上：
// 内容相近、引用文献相近的条目彼此靠近，并与最相近的两项连线（做法同 Connected Papers）。
// 论文一律用中性色，可按发表时期突出显示；代表性工作按路线上色、面积按被引次数或星标数；
// 区域名称由编者阅读区内论文后拟定。悬停一点高亮近邻；点论文打开论文页，点代表性工作看详情。
// 可缩放与拖动：Ctrl/⌘ 加滚轮或触控板双指捏合缩放，右上角按钮也可缩放；放大后文字保持原大小，
// 并显示更多代表性工作的名称，放得足够大时显示论文标题。
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { LANES, clampView, mapMilestones, mapRegions, milestoneDots, textWidth, zoomView } from './layout.mjs'
import { useI18n } from '../../i18n/index.js'
import { openLogin, signedIn, useLoginLocked } from '../../auth.js'

const props = defineProps({ map: { type: Object, required: true }, byId: { type: Object, required: true }, active: { type: String, default: '' } })
const emit = defineEmits(['hover', 'pick'])
const { t, code, link } = useI18n()

// The papers added at the last weekly update can be picked out as their own "period".
const PERIODS = [['all', 0, 9999], ['p20', 2020, 2022], ['p23', 2023, 2024], ['p25', 2025, 2027], ...(props.map.added ? [['nw']] : [])]
const period = ref('all')
const within = (id, p) => { if (id === 'nw') return !!p.nw; const [, a, b] = PERIODS.find(([k]) => k === id); return p.yr >= a && p.yr <= b }
const inPeriod = (p) => within(period.value, p)

const papers = computed(() => props.map.points.slice(0, props.map.papers).map((p, i) => ({ ...p, i, href: p.h?.startsWith('/') ? link(p.h) : p.h })))
const counts = computed(() => Object.fromEntries(PERIODS.map(([id]) => [id, papers.value.filter((p) => within(id, p)).length])))
const regions = computed(() => mapRegions(props.map.regions, (r) => (code.value === 'zh' ? r.zh : r.en), milestoneDots(props.map, props.byId).map((p) => ({ x0: p.x - p.r, x1: p.x + p.r, y0: p.y - p.r, y1: p.y + p.r }))))
const milestones = computed(() => mapMilestones(props.map, props.byId, regions.value.map((r) => r.box)).map((p) => ({ ...p, i: props.map.points.findIndex((q) => q.m === p.m) })))
const edgePath = computed(() => props.map.edges.map(([a, b]) => { const p = props.map.points[a], q = props.map.points[b]; return `M${p.x} ${p.y}L${q.x} ${q.y}` }).join(''))
const neighbours = computed(() => {
  const near = props.map.points.map(() => [])
  for (const [a, b] of props.map.edges) { near[a].push(b); near[b].push(a) }
  return near
})

// The point under the pointer: a paper (index) or a milestone (via `active`).
const paperOn = ref(-1)
const focus = computed(() => (paperOn.value >= 0 ? paperOn.value : props.active ? props.map.points.findIndex((p) => p.m === props.active) : -1))
const lit = computed(() => new Set(focus.value >= 0 ? [focus.value, ...neighbours.value[focus.value]] : []))
const litPath = computed(() => {
  const i = focus.value
  if (i < 0) return ''
  const p = props.map.points[i]
  return neighbours.value[i].map((j) => `M${p.x} ${p.y}L${props.map.points[j].x} ${props.map.points[j].y}`).join('')
})
const tip = computed(() => {
  const p = paperOn.value >= 0 ? props.map.points[paperOn.value] : null
  if (!p) return null
  const where = [p.v, p.yr, t(`atlas.stage.${p.s}`)].filter(Boolean).join(' · ')
  const fx = (p.x - view.value.x) / view.value.w, fy = (p.y - view.value.y) / view.value.h
  // 登录墙样稿：没登录时只显示标题，不显示出处，点开要登录
  return { title: p.t, where: signedIn.value ? where : '', inside: p.h?.startsWith('/'), left: `${fx * 100}%`, top: `${fy * 100}%`, right: fx > 0.62 }
})
// 服务端渲染时照样带链接（搜索引擎能顺着找到论文页）；浏览器里没登录就去掉链接，点了只弹登录。
// 不能靠 preventDefault：VitePress 的路由在 window 上先接住了站内链接的点击。
// 挂载前按服务器的状态算（auth.js 的 useLoginLocked），接管时属性才和 HTML 一致。
const locked = useLoginLocked()
const paperHref = (p) => (locked.value ? undefined : p.href || undefined)
function paperClick(event, p) {
  if (signedIn.value || !p.href) return
  event.preventDefault()
  openLogin('atlasPaper')
}
const paperIn = (p) => { if (!dragging) { paperOn.value = p.i; emit('hover', '') } }

// Zoom and pan. `view` is the visible part of the map (the SVG viewBox); `z` how far it is
// zoomed. Text keeps its size on screen (divided by z); dots grow slowly (with z to the 1/4).
const svg = ref(null)
const view = ref({ x: 0, y: 0, w: props.map.w, h: props.map.h })
const z = computed(() => props.map.w / view.value.w)
const k = computed(() => z.value ** -0.75)
const viewBox = computed(() => { const v = view.value; return `${v.x.toFixed(1)} ${v.y.toFixed(1)} ${v.w.toFixed(1)} ${v.h.toFixed(1)}` })
const toMap = (clientX, clientY) => {
  const box = svg.value.getBoundingClientRect(), v = view.value
  return [v.x + (clientX - box.left) / box.width * v.w, v.y + (clientY - box.top) / box.height * v.h]
}
const zoomBy = (factor, at) => {
  const [cx, cy] = at || [view.value.x + view.value.w / 2, view.value.y + view.value.h / 2]
  view.value = zoomView(view.value, props.map, factor, cx, cy)
}
const reset = () => { view.value = { x: 0, y: 0, w: props.map.w, h: props.map.h } }
// A wheel zooms only with Ctrl or ⌘ held (a trackpad pinch arrives that way), so the page
// still scrolls past the map.
function onWheel(e) {
  if (!e.ctrlKey && !e.metaKey) return
  e.preventDefault()
  zoomBy(Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.002)), toMap(e.clientX, e.clientY))
}
// Dragging pans; two fingers pinch. A drag that moved does not count as a click.
const pointers = new Map()
let dragging = false, moved = 0, last = null, pinch = 0
function onDown(e) {
  pointers.set(e.pointerId, [e.clientX, e.clientY])
  if (pointers.size === 1) { moved = 0; last = [e.clientX, e.clientY] }
  if (pointers.size === 2) { const [a, b] = [...pointers.values()]; pinch = Math.hypot(a[0] - b[0], a[1] - b[1]) }
}
function onMove(e) {
  if (!pointers.has(e.pointerId)) return
  pointers.set(e.pointerId, [e.clientX, e.clientY])
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1])
    if (pinch) zoomBy(d / pinch, toMap((a[0] + b[0]) / 2, (a[1] + b[1]) / 2))
    pinch = d; moved += 10; dragging = true
    return
  }
  if (z.value <= 1.001 || !last) return
  const box = svg.value.getBoundingClientRect(), v = view.value
  const dx = e.clientX - last[0], dy = e.clientY - last[1]
  last = [e.clientX, e.clientY]
  moved += Math.abs(dx) + Math.abs(dy)
  if (moved < 4) return
  if (!dragging) { dragging = true; svg.value.setPointerCapture?.(e.pointerId); paperOn.value = -1 }
  view.value = clampView({ ...v, x: v.x - dx / box.width * v.w, y: v.y - dy / box.height * v.h }, props.map)
}
function onUp(e) {
  pointers.delete(e.pointerId)
  if (pointers.size < 2) pinch = 0
  if (!pointers.size) { last = null; setTimeout(() => { dragging = false }, 0) }
}
function onClickCapture(e) { if (moved >= 4) { e.preventDefault(); e.stopPropagation(); moved = 0 } }
onBeforeUnmount(() => pointers.clear())

// /atlas/?focus=<key>#map (the link on a paper's page): zoom to that paper and show its name.
onMounted(() => {
  const key = new URLSearchParams(window.location.search).get('focus')
  if (!key) return
  const i = props.map.points.findIndex((p) => p.k === key)
  if (i < 0 || i >= props.map.papers) return
  const p = props.map.points[i]
  view.value = zoomView({ x: 0, y: 0, w: props.map.w, h: props.map.h }, props.map, 4, p.x, p.y)
  view.value = clampView({ ...view.value, x: p.x - view.value.w / 2, y: p.y - view.value.h / 2 }, props.map)
  paperOn.value = i
  // The page scrolled to #map before this map existed: scroll again now that it does.
  requestAnimationFrame(() => document.getElementById(window.location.hash.slice(1) || 'map')?.scrollIntoView())
})

// Names that fit once zoomed in: every milestone from 2×, and from 4× the titles of the
// papers in view (when not too many).
const inView = (p, pad = 0) => p.x >= view.value.x - pad && p.x <= view.value.x + view.value.w + pad && p.y >= view.value.y - pad && p.y <= view.value.y + view.value.h + pad
const labelAt = (p) => {
  const gap = 4 / z.value, r = p.r * k.value
  const l = p.label || (z.value >= 2 ? { anchor: 'start', y: p.y } : null)
  if (!l) return null
  if (l.anchor === 'start') return { x: p.x + r + gap, y: p.y, anchor: 'start' }
  if (l.anchor === 'end') return { x: p.x - r - gap, y: p.y, anchor: 'end' }
  return { x: p.x, y: l.y < p.y ? p.y - r - 9 / z.value : p.y + r + 9 / z.value, anchor: 'middle' }
}
const titled = computed(() => {
  if (z.value < 4) return []
  // Titles that do not cover each other or a milestone, nearest the centre of the view first.
  const u = 1 / z.value, cx = view.value.x + view.value.w / 2, cy = view.value.y + view.value.h / 2
  const taken = milestones.value.filter((p) => inView(p, 40)).map((p) => { const r = p.r * k.value + 2 * u; return { x0: p.x - r, x1: p.x + r, y0: p.y - r, y1: p.y + r } })
  const out = []
  for (const p of papers.value.filter((q) => inPeriod(q) && inView(q)).sort((a, b) => Math.hypot(a.x - cx, a.y - cy) - Math.hypot(b.x - cx, b.y - cy))) {
    const box = { x0: p.x - 3 * u, x1: p.x + (textWidth(short(p.t), 10.5) + 8) * u, y0: p.y - 7 * u, y1: p.y + 7 * u }
    if (taken.some((t) => box.x0 < t.x1 && box.x1 > t.x0 && box.y0 < t.y1 && box.y1 > t.y0)) continue
    taken.push(box); out.push(p)
    if (out.length >= 60) break
  }
  return out
})
const short = (title) => (title.length > 48 ? `${title.slice(0, 46)}…` : title)
</script>

<template>
<div class="atlas-map">
  <div class="as-bar">
    <div class="as-pick" role="group" :aria-label="t('atlas.mapPeriod')">
      <button v-for="[id] in PERIODS" :key="id" type="button" :aria-pressed="period === id" @click="period = id">{{ t(`atlas.period.${id}`) }} <span class="n">{{ counts[id] }}</span></button>
    </div>
    <ul class="am-legend">
      <li v-for="lane in LANES" :key="lane" :data-lane="lane"><i></i>{{ t(`atlas.lane.${lane}`) }}</li>
      <li class="am-key"><i class="dot"></i>{{ t('atlas.mapPapers') }}</li>
      <li class="am-key"><i class="big"></i>{{ t('atlas.mapMilestones') }}</li>
    </ul>
  </div>
  <div class="atlas-scroll">
    <div class="am-stage">
      <div class="am-zoom" role="group" :aria-label="t('atlas.zoom')">
        <button type="button" :aria-label="t('atlas.zoomIn')" :title="t('atlas.zoomIn')" @click="zoomBy(1.6)">+</button>
        <button type="button" :aria-label="t('atlas.zoomOut')" :title="t('atlas.zoomOut')" :disabled="z <= 1.001" @click="zoomBy(1 / 1.6)">−</button>
        <button type="button" class="reset" :disabled="z <= 1.001" @click="reset">{{ t('atlas.zoomReset') }}</button>
      </div>
      <svg ref="svg" class="map" :viewBox="viewBox" :style="{ '--z': z, '--k': k }" role="group" :aria-label="t('atlas.mapAria', { papers: map.papers, n: milestones.length })"
        :class="{ focused: focus >= 0, zoomed: z > 1.001, latest: period === 'nw' }" @mouseleave="paperOn = -1; emit('hover', '')"
        @wheel="onWheel" @pointerdown="onDown" @pointermove="onMove" @pointerup="onUp" @pointercancel="onUp" @click.capture="onClickCapture">
        <path class="am-edges" :d="edgePath" />
        <path class="am-lit" :d="litPath" />
        <g class="am-regions" aria-hidden="true">
          <text v-for="region in regions" :key="region.label" :x="region.x" :y="region.y">{{ region.label }}</text>
        </g>
        <g class="am-papers">
          <a v-for="p in papers" :key="p.i" :href="paperHref(p)" :target="p.href && !p.href.startsWith('/') && !p.href.startsWith(link('/')) ? '_blank' : undefined" rel="noopener"
            :class="{ on: lit.has(p.i), out: !inPeriod(p) }" :aria-label="`${p.t}，${p.v} ${p.yr}`" @mouseenter="paperIn(p)" @focus="paperIn(p)" @mouseleave="paperOn = -1" @click="paperClick($event, p)">
            <circle class="hit" :cx="p.x" :cy="p.y" :r="5 / z" />
            <circle class="dot" :cx="p.x" :cy="p.y" :r="2.6 * k" />
          </a>
        </g>
        <g class="am-titles" aria-hidden="true">
          <text v-for="p in titled" :key="p.i" :x="p.x + 4 / z" :y="p.y">{{ short(p.t) }}</text>
        </g>
        <g class="am-milestones">
          <g v-for="p in milestones" :key="p.m" class="am-m" :data-lane="p.entry.lane" :class="{ open: p.entry.open, on: lit.has(p.i) || p.m === active }"
            tabindex="0" role="button" :aria-label="`${p.entry.name}，${p.entry.date}`"
            @mouseenter="paperOn = -1; emit('hover', p.m)" @focus="paperOn = -1; emit('hover', p.m)" @click="emit('pick', p.m)" @keydown.enter.prevent="emit('pick', p.m)">
            <circle class="hit" :cx="p.x" :cy="p.y" :r="p.r * k + 5 / z" />
            <circle class="disc" :cx="p.x" :cy="p.y" :r="p.r * k" />
            <text v-if="labelAt(p)" :x="labelAt(p).x" :y="labelAt(p).y" :text-anchor="labelAt(p).anchor">{{ p.entry.name }}</text>
          </g>
        </g>
      </svg>
      <div v-if="tip" class="am-tip" :class="{ right: tip.right }" :style="{ left: tip.left, top: tip.top }" role="status">
        <b>{{ tip.title }}</b><span v-if="tip.where">{{ tip.where }}</span><span v-if="tip.inside">{{ signedIn ? t('atlas.mapOpen') : t('auth.atlasHint') }}</span>
      </div>
    </div>
  </div>
  <p class="am-hint">{{ t('atlas.zoomHint') }}</p>
  <p class="atlas-fig-foot"><span>{{ t('atlas.mapCaption', { papers: map.papers, venue: map.sources.venue, meeting: map.sources.meeting, radar: map.sources.radar, date: map.built }) }}</span>
    <span v-if="map.updated && map.added"> {{ t('atlas.mapUpdated', { date: map.updated, n: map.added }) }}</span></p>
</div>
</template>
