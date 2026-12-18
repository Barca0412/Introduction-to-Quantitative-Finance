<script setup>
// 图三：研究关系图。2020 年以来的 AI × 金融论文（小圆点）和代表性工作（大圆点）放在同一张图上：
// 内容相近、引用文献相近的条目彼此靠近，并与最相近的两项连线（做法同 Connected Papers）。
// 论文一律用中性色，可按发表时期突出显示；代表性工作按路线上色、面积按被引次数或星标数；
// 区域名称由编者阅读区内论文后拟定。悬停一点高亮近邻；点论文打开论文页，点代表性工作看详情。
import { computed, ref } from 'vue'
import { LANES, mapMilestones, mapRegions, milestoneDots } from './layout.mjs'
import { useI18n } from '../../i18n/index.js'

const props = defineProps({ map: { type: Object, required: true }, byId: { type: Object, required: true }, active: { type: String, default: '' } })
const emit = defineEmits(['hover', 'pick'])
const { t, code, link } = useI18n()

const PERIODS = [['all', 0, 9999], ['p20', 2020, 2022], ['p23', 2023, 2024], ['p25', 2025, 2027]]
const period = ref('all')
const inPeriod = (p) => { const [, a, b] = PERIODS.find(([id]) => id === period.value); return p.yr >= a && p.yr <= b }

const papers = computed(() => props.map.points.slice(0, props.map.papers).map((p, i) => ({ ...p, i, href: p.h?.startsWith('/') ? link(p.h) : p.h })))
const counts = computed(() => Object.fromEntries(PERIODS.map(([id, a, b]) => [id, papers.value.filter((p) => p.yr >= a && p.yr <= b).length])))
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
  return { title: p.t, where, inside: p.h?.startsWith('/'), left: `${(p.x / props.map.w) * 100}%`, top: `${(p.y / props.map.h) * 100}%`, right: p.x > props.map.w * 0.62 }
})
const paperIn = (p) => { paperOn.value = p.i; emit('hover', '') }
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
      <svg class="map" :viewBox="`0 0 ${map.w} ${map.h}`" role="group" :aria-label="t('atlas.mapAria', { papers: map.papers, n: milestones.length })"
        :class="{ focused: focus >= 0 }" @mouseleave="paperOn = -1; emit('hover', '')">
        <path class="am-edges" :d="edgePath" />
        <path class="am-lit" :d="litPath" />
        <g class="am-regions" aria-hidden="true">
          <text v-for="region in regions" :key="region.label" :x="region.x" :y="region.y">{{ region.label }}</text>
        </g>
        <g class="am-papers">
          <a v-for="p in papers" :key="p.i" :href="p.href || undefined" :target="p.href && !p.href.startsWith('/') && !p.href.startsWith(link('/')) ? '_blank' : undefined" rel="noopener"
            :class="{ on: lit.has(p.i), out: !inPeriod(p) }" :aria-label="`${p.t}，${p.v} ${p.yr}`" @mouseenter="paperIn(p)" @focus="paperIn(p)" @mouseleave="paperOn = -1">
            <circle class="hit" :cx="p.x" :cy="p.y" r="5" />
            <circle class="dot" :cx="p.x" :cy="p.y" r="2.6" />
          </a>
        </g>
        <g class="am-milestones">
          <g v-for="p in milestones" :key="p.m" class="am-m" :data-lane="p.entry.lane" :class="{ open: p.entry.open, on: lit.has(p.i) || p.m === active }"
            tabindex="0" role="button" :aria-label="`${p.entry.name}，${p.entry.date}`"
            @mouseenter="paperOn = -1; emit('hover', p.m)" @focus="paperOn = -1; emit('hover', p.m)" @click="emit('pick', p.m)" @keydown.enter.prevent="emit('pick', p.m)">
            <circle class="hit" :cx="p.x" :cy="p.y" :r="p.r + 5" />
            <circle class="disc" :cx="p.x" :cy="p.y" :r="p.r" />
            <text v-if="p.label" :x="p.label.x" :y="p.label.y" :text-anchor="p.label.anchor">{{ p.entry.name }}</text>
          </g>
        </g>
      </svg>
      <div v-if="tip" class="am-tip" :class="{ right: tip.right }" :style="{ left: tip.left, top: tip.top }" role="status">
        <b>{{ tip.title }}</b><span>{{ tip.where }}</span><span v-if="tip.inside">{{ t('atlas.mapOpen') }}</span>
      </div>
    </div>
  </div>
  <p class="atlas-fig-foot"><span>{{ t('atlas.mapCaption', { papers: map.papers, venue: map.sources.venue, meeting: map.sources.meeting, radar: map.sources.radar, date: map.built }) }}</span></p>
</div>
</template>
