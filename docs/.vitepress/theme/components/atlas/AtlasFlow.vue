<script setup>
// 图一：演进图。四条路线各占一组列，时间从下往上，每年一条横带（layout.mjs 的 flowLayout）。
// 实心是开源，空心是未开源；圆、方、菱形分别是模型或系统、数据集或基准、论文或著作；
// 实线是原文写明的继承，虚线是思路继承。图例和各路线的开源比例画在「智能体」一栏 2023 年以前的空白处。
import { computed, ref } from 'vue'
import { flowLayout, laneHeads, textWidth } from './layout.mjs'
import { useI18n } from '../../i18n/index.js'
import { openLogin, signedIn, useLoginLocked } from '../../auth.js'

const props = defineProps({ entries: { type: Array, required: true }, papers: { type: Array, default: () => [] }, version: { type: String, default: '' }, active: { type: String, default: '' } })
const emit = defineEmits(['hover', 'pick'])
const { t, code, link } = useI18n()
// 服务端渲染照样带链接；浏览器里挂载后、没登录才去掉（auth.js 的 useLoginLocked）
const locked = useLoginLocked()

// Route heads are wrapped to the width of their route; the figure starts below the tallest.
const heads = computed(() => laneHeads(flowLayout(props.entries, undefined, { papers: props.papers }).lanes, {
  name: (lane) => t(`atlas.lane.${lane.id}`),
  note: (lane) => t(`atlas.laneNote.${lane.id}`),
  count: (lane) => (props.papers.length ? t('atlas.countBoth', { n: lane.count, m: lane.papers }) : t('atlas.count', { n: lane.count })),
}))
const layout = computed(() => flowLayout(props.entries, undefined, { head: heads.value.head, papers: props.papers }))

// The representative papers' squares: hover for the title, click for the paper's page.
const dots = computed(() => layout.value.dots.map((d) => ({ ...d, href: d.paper.h?.startsWith('/') ? link(d.paper.h) : d.paper.h || undefined })))
const dotOn = ref(null)
const tip = computed(() => {
  const d = dotOn.value
  if (!d) return null
  const fx = (d.x + d.s / 2) / layout.value.width, fy = (d.y + d.s / 2) / layout.value.height
  // 登录墙样稿：没登录时只显示标题，点开要登录
  return { title: d.paper.t, where: signedIn.value ? [d.paper.v, d.paper.yr].filter(Boolean).join(' · ') : '', left: `${fx * 100}%`, top: `${fy * 100}%`, right: fx > 0.62 }
})
const related = computed(() => {
  if (!props.active) return null
  const ids = new Set([props.active])
  for (const edge of layout.value.edges) {
    if (edge.from === props.active) ids.add(edge.to)
    if (edge.to === props.active) ids.add(edge.from)
  }
  return ids
})
const dim = (id) => related.value && !related.value.has(id)
const edgeOn = (edge) => props.active && (edge.from === props.active || edge.to === props.active)

const TEXT_X = 21
const fit = (node) => (textWidth(node.entry.name) > node.w - TEXT_X - 8 ? node.w - TEXT_X - 8 : null)

// 「智能体」一栏最早的里程碑下面是空的，图例和开源比例放在那里。
const aside = computed(() => {
  const lane = layout.value.lanes.find((box) => box.id === 'agent')
  if (!lane) return null
  const top = Math.max(0, ...[...layout.value.nodes, ...layout.value.dots].filter((item) => item.lane === 'agent').map((item) => item.y + (item.h || item.s)))
  const room = layout.value.height - 40 - top
  return room >= 330 ? { x: lane.x + 6, y: layout.value.height - 40 - 318, w: lane.w - 12 } : null
})
const shares = computed(() => layout.value.lanes.map((lane) => {
  const list = props.entries.filter((entry) => entry.lane === lane.id)
  return { id: lane.id, n: list.length, open: list.filter((entry) => entry.open).length }
}))
const site = computed(() => (code.value === 'zh' ? 'quant.hfthnu.com/atlas' : 'quant.hfthnu.com/en/atlas'))
</script>

<template>
<div class="atlas-scroll">
<div class="flow-wrap">
  <svg class="flow" :viewBox="`0 0 ${layout.width} ${layout.height}`" :style="{ minInlineSize: '900px' }" role="group" :aria-label="t('atlas.flowAria')">
    <!-- 年份横带 -->
    <g class="years">
      <template v-for="band in layout.years" :key="band.year">
        <line :x1="46" :x2="layout.width" :y1="band.y1" :y2="band.y1" />
        <text :x="40" :y="(band.y0 + band.y1) / 2" :class="{ quiet: !band.rows }">{{ band.year }}</text>
      </template>
    </g>
    <!-- 路线名 -->
    <g v-for="head in heads.heads" :key="head.id" class="lane-head" :data-lane="head.id">
      <rect :x="head.x" :y="heads.bar" :width="head.w" height="3" rx="1.5" />
      <text v-for="line in head.lines" :key="`${line.kind}${line.y}`" :class="`lane-${line.kind}`" :x="head.x" :y="line.y">{{ line.text }}</text>
    </g>
    <!-- 连线：先画，名字盖在上面 -->
    <g class="edges">
      <path v-for="edge in layout.edges" :key="`${edge.from}>${edge.to}`" :d="edge.d" :class="{ cross: edge.cross, dashed: edge.evidence === 'lineage', on: edgeOn(edge), dim: props.active && !edgeOn(edge) }" />
    </g>
    <!-- 代表性论文：小方块 -->
    <g class="dots" @mouseleave="dotOn = null">
      <!-- 登录墙样稿：没登录时浏览器里去掉链接，点了只弹登录（服务端渲染时照样带链接） -->
      <a v-for="d in dots" :key="d.paper.k" :href="locked ? undefined : d.href" tabindex="-1" :target="d.href && !d.href.startsWith('/') ? '_blank' : undefined" rel="noopener"
        :data-lane="d.lane" @mouseenter="dotOn = d; emit('hover', '')" @click="if (!signedIn && d.href) { $event.preventDefault(); openLogin('atlasPaper') }">
        <title>{{ d.paper.t }}（{{ d.paper.v }} {{ d.paper.yr }}）</title>
        <rect :x="d.x" :y="d.y" :width="d.s" :height="d.s" rx="1.5" :class="{ on: dotOn === d }" />
      </a>
    </g>
    <!-- 里程碑 -->
    <g v-for="node in layout.nodes" :key="node.id" class="node" :data-lane="node.lane" :class="{ open: node.entry.open, dim: dim(node.id), on: node.id === props.active }"
      tabindex="0" role="button" :aria-label="`${node.entry.name}，${node.entry.date}`"
      @mouseenter="emit('hover', node.id)" @mouseleave="emit('hover', '')"
      @focus="emit('hover', node.id)" @blur="emit('hover', '')"
      @click="emit('pick', node.id)" @keydown.enter.prevent="emit('pick', node.id)" @keydown.space.prevent="emit('pick', node.id)">
      <rect class="pill" :x="node.x" :y="node.y" :width="node.w" :height="node.h" rx="6" />
      <circle v-if="node.entry.kind === 'model'" class="mark" :cx="node.x + 11" :cy="node.y + node.h / 2" r="3.6" />
      <rect v-else-if="node.entry.kind === 'data'" class="mark" :x="node.x + 7.6" :y="node.y + node.h / 2 - 3.4" width="6.8" height="6.8" />
      <rect v-else class="mark" :x="node.x + 7.6" :y="node.y + node.h / 2 - 3.4" width="6.8" height="6.8" :transform="`rotate(45 ${node.x + 11} ${node.y + node.h / 2})`" />
      <text :x="node.x + TEXT_X" :y="node.y + node.h / 2" :textLength="fit(node)" lengthAdjust="spacingAndGlyphs">{{ node.entry.name }}</text>
    </g>
    <!-- 图例和开源比例 -->
    <g v-if="aside" class="aside" :transform="`translate(${aside.x} ${aside.y})`">
      <text class="aside-h" y="0">{{ t('atlas.legend') }}</text>
      <g transform="translate(0 16)">
        <rect class="lg-fill" x="0" y="0" width="34" height="16" rx="5" /><text x="42" y="8">{{ t('atlas.open') }}</text>
        <rect class="lg-line" x="118" y="0" width="34" height="16" rx="5" /><text x="160" y="8">{{ t('atlas.closed') }}</text>
      </g>
      <g transform="translate(0 46)">
        <circle class="lg-mark" cx="6" cy="8" r="4" /><text x="18" y="8">{{ t('atlas.kind.model') }}</text>
        <rect v-if="props.papers.length" class="lg-dot" x="120" y="4" width="8" height="8" rx="1.5" /><text v-if="props.papers.length" x="134" y="8">{{ t('atlas.dotPaper') }}</text>
        <rect class="lg-mark" x="2" y="28" width="8" height="8" /><text x="18" y="32">{{ t('atlas.kind.data') }}</text>
        <rect class="lg-mark" x="2" y="52" width="8" height="8" transform="rotate(45 6 56)" /><text x="18" y="56">{{ t('atlas.kind.paper') }}</text>
      </g>
      <g class="lg-edges" transform="translate(0 124)">
        <path d="M0,8 H30" /><text x="38" y="8">{{ t('atlas.explicit') }}</text>
        <path class="dashed" d="M0,32 H30" /><text x="38" y="32">{{ t('atlas.lineage') }}</text>
        <path class="cross" d="M0,56 H30" /><text x="38" y="56">{{ t('atlas.cross') }}</text>
      </g>
      <text class="aside-h" y="212">{{ t('atlas.openShare') }}</text>
      <g v-for="(share, i) in shares" :key="share.id" class="share" :data-lane="share.id" :transform="`translate(0 ${226 + i * 24})`">
        <rect class="share-all" x="0" y="0" :width="aside.w - 118" height="12" rx="4" />
        <rect v-if="share.open" class="share-open" x="0" y="0" :width="Math.max(8, (aside.w - 118) * share.open / share.n)" height="12" rx="4" />
        <text :x="aside.w - 110" y="6">{{ t('atlas.openOf', share) }}</text>
      </g>
    </g>
    <text class="stamp" :x="54" :y="layout.height - 10">{{ t('atlas.title') }} {{ props.version }} · {{ site }} · CC BY 4.0</text>
  </svg>
  <div v-if="tip" class="am-tip" :class="{ right: tip.right }" :style="{ left: tip.left, top: tip.top }" role="status">
    <b>{{ tip.title }}</b><span v-if="tip.where">{{ tip.where }}</span><span v-if="dotOn?.href?.startsWith('/')">{{ signedIn ? t('atlas.mapOpen') : t('auth.atlasHint') }}</span>
  </div>
</div>
</div>
</template>
