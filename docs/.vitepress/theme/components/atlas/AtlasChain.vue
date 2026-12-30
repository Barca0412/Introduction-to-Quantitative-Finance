<script setup>
// 图二：金融业务地图。列是业务环节（投研与数据 → 信号与定价 → 组合与配置 → 交易与执行 → 风险管理 →
// 合规与运营），行是业务板块（证券、银行信贷与支付、保险、监管与基础设施、跨板块），最下面一行是
// 不针对单一环节的通用底座。格子底色深浅是该时期的论文数（研究关系图里同一批论文，按大语言模型逐篇归类、编者抽查的
// 环节与板块计数），格内是落在这一格的代表性工作。选时期看演变；点格子列出其中的论文。
import { computed, ref } from 'vue'
import { useI18n } from '../../i18n/index.js'
import { openLogin, signedIn } from '../../auth.js'

const props = defineProps({ entries: { type: Array, required: true }, papers: { type: Array, required: true }, active: { type: String, default: '' } })
const emit = defineEmits(['hover', 'pick'])
const { t, link } = useI18n()

const STAGES = ['research', 'signal', 'portfolio', 'trading', 'risk', 'compliance']
const SEGMENTS = ['securities', 'banking', 'insurance', 'regulation', 'cross']
const PERIODS = [['all', 0, 9999], ['p20', 2020, 2022], ['p23', 2023, 2024], ['p25', 2025, 2027]]
const period = ref('all')
const range = computed(() => PERIODS.find(([id]) => id === period.value))
const shown = computed(() => props.papers.filter((p) => p.yr >= range.value[1] && p.yr <= range.value[2]))
const counts = computed(() => Object.fromEntries(PERIODS.map(([id, a, b]) => [id, props.papers.filter((p) => p.yr >= a && p.yr <= b).length])))

const yearOf = (entry) => Number(entry.date.slice(0, 4))
const weight = (entry) => Math.max(entry.cites || 0, entry.stars || 0)
// Milestones up to the end of the period; those from before it are drawn quieter.
const milestonesIn = (stage, segment) => props.entries
  .filter((entry) => entry.stage === stage && (stage === 'base' || entry.segment === segment) && yearOf(entry) <= range.value[2])
  .sort((a, b) => weight(b) - weight(a))
const earlier = (entry) => period.value !== 'all' && yearOf(entry) < range.value[1]

const cells = computed(() => {
  const n = {}
  for (const p of shown.value) { const k = p.s === 'base' ? 'base' : `${p.g}|${p.s}`; n[k] = (n[k] || 0) + 1 }
  return n
})
const top = computed(() => Math.max(1, ...Object.entries(cells.value).filter(([k]) => k !== 'base').map(([, v]) => v)))
const shade = (n) => (n ? `color-mix(in srgb, var(--chain-ink) ${Math.round(6 + 58 * Math.sqrt(n / top.value))}%, var(--bg))` : 'var(--bg)')
const deep = (n) => n && Math.sqrt(n / top.value) > 0.62
const colTotal = (stage) => shown.value.filter((p) => p.s === stage).length
const rowTotal = (segment) => shown.value.filter((p) => p.g === segment && p.s !== 'base').length

const LIMIT = 6
const opened = ref(new Set())
const toggleMore = (key) => { const next = new Set(opened.value); next.has(key) ? next.delete(key) : next.add(key); opened.value = next }
const picked = ref('')
// 登录墙样稿：格子里的论文清单要登录
const pickCell = (key) => { if (!signedIn.value) { openLogin('atlasCell'); return } picked.value = picked.value === key ? '' : key }
const list = computed(() => {
  if (!picked.value) return []
  const [segment, stage] = picked.value === 'base' ? ['', 'base'] : picked.value.split('|')
  return shown.value.filter((p) => p.s === stage && (stage === 'base' || p.g === segment)).sort((a, b) => b.yr - a.yr)
})
const listName = computed(() => (picked.value === 'base' ? t('atlas.stage.base') : picked.value ? `${t(`atlas.segment.${picked.value.split('|')[0]}`)} × ${t(`atlas.stage.${picked.value.split('|')[1]}`)}` : ''))
const href = (p) => (p.h?.startsWith('/') ? link(p.h) : p.h)
</script>

<template>
<div class="atlas-chain">
  <div class="as-bar">
    <div class="as-pick" role="group" :aria-label="t('atlas.mapPeriod')">
      <button v-for="[id] in PERIODS" :key="id" type="button" :aria-pressed="period === id" @click="period = id">{{ t(`atlas.period.${id}`) }} <span class="n">{{ counts[id] }}</span></button>
    </div>
    <p class="ac-key"><i class="lo"></i><i class="mid"></i><i class="hi"></i>{{ t('atlas.chainShade') }}</p>
  </div>
  <div class="atlas-scroll">
    <div class="chain" role="table" :aria-label="t('atlas.chainAria')">
      <div class="ch-row ch-head" role="row">
        <div class="ch-corner" role="columnheader"><span>{{ t('atlas.chainStage') }} →</span><span>{{ t('atlas.chainSegment') }} ↓</span></div>
        <div v-for="(stage, i) in STAGES" :key="stage" class="ch-col" role="columnheader">
          <b>{{ t(`atlas.stage.${stage}`) }}</b><span>{{ t('atlas.chainPapers', { n: colTotal(stage) }) }}</span><i v-if="i < STAGES.length - 1" aria-hidden="true">→</i>
        </div>
      </div>
      <div v-for="segment in SEGMENTS" :key="segment" class="ch-row" role="row">
        <div class="ch-seg" role="rowheader"><b>{{ t(`atlas.segment.${segment}`) }}</b><span>{{ t('atlas.chainPapers', { n: rowTotal(segment) }) }}</span></div>
        <div v-for="stage in STAGES" :key="stage" class="ch-cell" role="cell" :style="{ background: shade(cells[`${segment}|${stage}`]) }" :class="{ deep: deep(cells[`${segment}|${stage}`]), picked: picked === `${segment}|${stage}` }">
          <button v-if="cells[`${segment}|${stage}`]" type="button" class="ch-n" :aria-pressed="picked === `${segment}|${stage}`" @click="pickCell(`${segment}|${stage}`)">{{ cells[`${segment}|${stage}`] }}</button>
          <ul class="ch-ms">
            <li v-for="entry in (opened.has(`${segment}|${stage}`) ? milestonesIn(stage, segment) : milestonesIn(stage, segment).slice(0, LIMIT))" :key="entry.id">
              <button type="button" class="ch-m" :data-lane="entry.lane" :class="{ on: entry.id === active, quiet: earlier(entry) }"
                @mouseenter="emit('hover', entry.id)" @focus="emit('hover', entry.id)" @mouseleave="emit('hover', '')" @click="emit('pick', entry.id)"><i></i>{{ entry.name }}</button>
            </li>
            <li v-if="milestonesIn(stage, segment).length > LIMIT"><button type="button" class="ch-more" @click="toggleMore(`${segment}|${stage}`)">{{ opened.has(`${segment}|${stage}`) ? t('atlas.chainLess') : t('atlas.chainMore', { n: milestonesIn(stage, segment).length - LIMIT }) }}</button></li>
          </ul>
        </div>
      </div>
      <div class="ch-row ch-base" role="row">
        <div class="ch-seg" role="rowheader"><b>{{ t('atlas.stage.base') }}</b><span>{{ t('atlas.chainBaseNote') }}</span></div>
        <div class="ch-cell ch-wide" role="cell" :class="{ picked: picked === 'base' }">
          <button v-if="cells.base" type="button" class="ch-n" :aria-pressed="picked === 'base'" @click="pickCell('base')">{{ cells.base }}</button>
          <ul class="ch-ms">
            <li v-for="entry in milestonesIn('base', '')" :key="entry.id">
              <button type="button" class="ch-m" :data-lane="entry.lane" :class="{ on: entry.id === active, quiet: earlier(entry) }"
                @mouseenter="emit('hover', entry.id)" @focus="emit('hover', entry.id)" @mouseleave="emit('hover', '')" @click="emit('pick', entry.id)"><i></i>{{ entry.name }}</button>
            </li>
          </ul>
        </div>
      </div>
    </div>
  </div>
  <div v-if="picked" class="ch-list">
    <p><b>{{ listName }}</b> · {{ t('atlas.chainListed', { n: list.length }) }} <button type="button" @click="picked = ''">{{ t('atlas.close') }}</button></p>
    <ol>
      <li v-for="(p, i) in list.slice(0, 40)" :key="i"><a v-if="p.h" :href="href(p)" :target="p.h.startsWith('/') ? undefined : '_blank'" rel="noopener">{{ p.t }}</a><span v-else>{{ p.t }}</span> <span class="quiet">{{ p.v }} · {{ p.yr }}</span></li>
    </ol>
    <p v-if="list.length > 40" class="quiet">{{ t('atlas.chainTrim', { n: list.length - 40 }) }}</p>
  </div>
  <p class="atlas-fig-foot"><span>{{ t('atlas.chainCaption') }}</span></p>
</div>
</template>
