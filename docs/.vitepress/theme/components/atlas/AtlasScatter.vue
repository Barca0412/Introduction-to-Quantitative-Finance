<script setup>
// 图四：关注度与学术影响。横轴 GitHub 星标数，纵轴年均被引次数（被引总数除以首次公开以来的年数），
// 均为对数刻度；颜色是路线；实心表示代码仓库一年内仍有更新，空心表示一年以上未更新或已归档。
// 有被引而没有代码仓库的工作排在左侧一列，有仓库而尚无被引记录的排在底部一行。
import { computed } from 'vue'
import { LANES, impactLayout, shortNumber } from './layout.mjs'
import { useI18n } from '../../i18n/index.js'

const props = defineProps({ entries: { type: Array, required: true }, fetched: { type: String, default: '' }, active: { type: String, default: '' } })
const emit = defineEmits(['hover', 'pick'])
const { t, code, fmt } = useI18n()

const layout = computed(() => impactLayout(props.entries, props.fetched))
const per = (v) => (v >= 100 ? Math.round(v) : v >= 10 ? Math.round(v) : Math.round(v * 10) / 10)
const say = (p) => [p.entry.name, p.entry.date, p.stars ? `${t('atlas.stat.stars')} ${p.stars}` : '', p.perYear ? `${t('atlas.perYear')} ${per(p.perYear)}` : ''].filter(Boolean).join('，')
const plotTop = computed(() => layout.value.pad.t)
const plotBottom = computed(() => layout.value.height - layout.value.pad.b)
</script>

<template>
<div class="atlas-scatter">
  <div class="as-bar">
    <ul class="as-legend">
      <li v-for="lane in LANES" :key="lane" :data-lane="lane"><i></i>{{ t(`atlas.lane.${lane}`) }}</li>
      <li class="as-open"><i class="fill"></i>{{ t('atlas.live') }}<i class="line"></i>{{ t('atlas.stale') }}</li>
    </ul>
  </div>
  <div class="atlas-scroll">
    <svg class="scatter" :viewBox="`0 0 ${layout.width} ${layout.height}`" :style="{ minInlineSize: '900px' }" role="group" :aria-label="t('atlas.scatterAria')" @mouseleave="emit('hover', '')">
      <g class="grid-y">
        <template v-for="tick in layout.yTicks" :key="tick.value">
          <line :x1="layout.pad.l" :x2="layout.width - layout.pad.r" :y1="tick.y" :y2="tick.y" />
          <text :x="layout.pad.l - 10" :y="tick.y">{{ shortNumber(tick.value, code) }}</text>
        </template>
      </g>
      <g class="grid-x">
        <template v-for="tick in layout.xTicks" :key="tick.value">
          <line :x1="tick.x" :x2="tick.x" :y1="plotTop" :y2="plotBottom" />
          <text :x="tick.x" :y="plotBottom + 18">{{ shortNumber(tick.value, code) }}</text>
        </template>
      </g>
      <text class="axis-name" :x="layout.width - layout.pad.r" :y="plotBottom + 38" text-anchor="end">{{ t('atlas.axisStars') }} →</text>
      <text class="axis-name" :x="layout.pad.l - 10" :y="plotTop - 8" text-anchor="end">↑ {{ t('atlas.axisPerYear') }}</text>
      <!-- 两条边栏：没有仓库的、没有被引记录的 -->
      <g class="strips">
        <rect :x="layout.strip.x - 22" :y="plotTop" width="44" :height="plotBottom - plotTop" rx="6" />
        <text :x="layout.strip.x" :y="plotBottom + 18" text-anchor="middle">{{ t('atlas.noRepo') }}</text>
        <rect :x="layout.pad.l" :y="layout.strip.y - 18" :width="layout.width - layout.pad.l - layout.pad.r" height="32" rx="6" />
        <text :x="layout.pad.l + 8" :y="layout.strip.y + 26">{{ t('atlas.noCites') }}</text>
      </g>
      <g v-for="point in layout.points" :key="point.id" class="pt" :data-lane="point.entry.lane" :class="{ open: point.live || point.where === 'left', dim: active && active !== point.id, on: active === point.id }"
        tabindex="0" role="button" :aria-label="say(point)"
        @mouseenter="emit('hover', point.id)" @focus="emit('hover', point.id)" @click="emit('pick', point.id)" @keydown.enter.prevent="emit('pick', point.id)">
        <circle class="hit" :cx="point.x" :cy="point.y" r="11" />
        <circle class="dot" :cx="point.x" :cy="point.y" r="5" />
        <text v-if="point.label" :x="point.label.x" :y="point.y" :text-anchor="point.label.anchor">{{ point.entry.name }}</text>
      </g>
    </svg>
  </div>
  <p v-if="fetched" class="as-note">{{ t('atlas.fetched', { date: fmt.date(fetched) }) }}</p>
</div>
</template>
