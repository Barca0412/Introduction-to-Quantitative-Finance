<script setup>
// 全景图页面（/atlas/）：一份里程碑数据（data/atlas/milestones.yaml）和一批 2020 年以来的论文
// （data/atlas/map.json），画成四张图。
//   图一 演进图     AtlasFlow     五条路线、时间从下往上
//   图二 业务地图   AtlasChain    业务板块 × 业务环节，格内是论文数和里程碑
//   图三 关系图     AtlasMap      论文和里程碑按内容与引用远近排布、互相连线
//   图四 影响力     AtlasScatter  GitHub 星标数 × 年均被引次数
// 悬停或点一项里程碑，右下角出详情卡片（AtlasCard）；点击后固定，切换图表时关闭。
import { computed, nextTick, onMounted, onBeforeUnmount, ref } from 'vue'
import { withBase } from 'vitepress'
import { data } from '../../atlas.data.js'
import { useI18n } from '../../i18n/index.js'
import { REPOSITORY } from '../radar/sectionData.js'
import AtlasFlow from './AtlasFlow.vue'
import AtlasChain from './AtlasChain.vue'
import AtlasMap from './AtlasMap.vue'
import AtlasScatter from './AtlasScatter.vue'
import AtlasCard from './AtlasCard.vue'
import './atlas.css'
import LoginCut from '../auth/LoginCut.vue'
import { beforeElement } from '../auth/cut.mjs'
import { signedIn, useLoginLocked } from '../../auth.js'

const { t, fmt, code } = useI18n()
const root = ref(null)
const bar = ref(null)
// 挂载后才按登录状态锁（auth.js 的 useLoginLocked）：本组件异步加载，接管时登录状态可能已经回来
const locked = useLoginLocked()
// 没登录时：研究脉络露出最新的几年，从纵轴「2025」那一行起往下要登录（12-29 定）；其余三张从图的上沿起就要登录。
const FLOW_CUT_YEAR = '2025'
const chartCut = () => {
  const fig = root.value?.querySelector('.atlas-fig')
  const top = beforeElement(root.value, fig)
  if (top === null || current.value !== 'flow') return top
  const box = fig.getBoundingClientRect()
  const label = [...fig.querySelectorAll('.years text')].find((el) => el.textContent.trim() === FLOW_CUT_YEAR)
  // 图里没有这一年的刻度（数据换了）时退回到半张图
  return top + (label ? Math.max(0, label.getBoundingClientRect().top - box.top - 6) : box.height / 2)
}
const tabs = data.map ? ['flow', 'chain', 'map', 'scatter'] : ['flow', 'scatter']
const current = ref('flow')

// Keep the original chart URLs, including ?focus=…#map from a paper.
function showChart() {
  const id = location.hash.slice(1)
  current.value = tabs.includes(id) ? id : 'flow'
  hovered.value = pinned.value = ''
  nextTick(() => {
    const el = bar.value
    const selected = el?.querySelector('[aria-current]')
    if (!selected) return
    const left = selected.offsetLeft - el.scrollLeft
    const right = left + selected.offsetWidth
    const start = el.querySelector('.sb-up').offsetWidth
    if (left < start) el.scrollLeft += left - start - 16
    else if (right > el.clientWidth) el.scrollLeft += right - el.clientWidth + 16
  })
}
function choose(event, tab) {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
  event.preventDefault()
  if (location.hash !== '#' + tab) history.pushState(history.state, '', '#' + tab)
  showChart()
}
onMounted(() => {
  showChart()
  window.addEventListener('hashchange', showChart)
})
onBeforeUnmount(() => window.removeEventListener('hashchange', showChart))
const atlas = data.atlas
// Names in the page's language: a few Chinese systems have an English name for the English page.
const entries = computed(() => (atlas?.entries || []).map((entry) => (code.value === 'en' && entry.name_en ? { ...entry, name: entry.name_en } : entry)))
const byId = computed(() => new Map(entries.value.map((entry) => [entry.id, entry])))

const hovered = ref('')
const pinned = ref('')
const active = computed(() => pinned.value || hovered.value)
const shown = computed(() => (signedIn.value ? byId.value.get(active.value) || null : null))
const pick = (id) => {
  if (!signedIn.value) return
  pinned.value = pinned.value === id ? '' : id
}
const map = computed(() => (data.map && code.value !== 'zh' ? { ...data.map, points: data.map.points.map((p) => (p.te ? { ...p, t: p.te } : p)) } : data.map))
const papers = computed(() => (map.value ? map.value.points.slice(0, map.value.papers) : []))
const image = computed(() => (data.image ? withBase(data.image) : ''))
</script>

<template>
<nav v-if="atlas" class="section-bar atlas-tabs vp-raw" :aria-label="t('atlas.jump')">
  <div ref="bar" class="sb-in">
    <a class="sb-up" href="#flow" @click="choose($event, 'flow')">{{ t('site.navAtlas') }}</a>
    <a v-for="tab in tabs" :key="tab" :href="'#' + tab" class="sb-i" :aria-current="current === tab ? 'page' : undefined"
      @click="choose($event, tab)">{{ t(`atlas.${tab}Tab`) }}</a>
  </div>
</nav>
<div ref="root" class="page atlas">
  <LoginCut light :target="root" :cut="chartCut" :title="t('auth.cutAtlasTitle', { name: t(`atlas.${current}Tab`) })"
    :lead="t(`auth.cutAtlas_${current}`)" />
  <header class="atlas-hero">
    <h1>{{ t('atlas.title') }}</h1>
    <p v-if="atlas" class="meta">{{ t('atlas.meta', { version: atlas.version, n: entries.length, date: fmt.date(atlas.updated) }) }}</p>
    <p v-else class="meta">{{ t('atlas.empty') }}</p>
    <p v-if="atlas" class="intro">{{ t('atlas.intro') }}</p>
  </header>

  <template v-if="atlas">
    <!-- 一次只显示一张图，另外几张图的定位点（#chain、#map、#scatter）也要留在页面里：
         论文页的「在地图上看」等链接指向它们，发布前的链接检查按静态页面里有没有这个 id 判断。 -->
    <template v-for="tab in tabs" :key="tab"><span v-if="tab !== current" :id="tab" aria-hidden="true"></span></template>
    <section :id="current" :aria-labelledby="current + '-title'" class="atlas-chart">
      <h2 :id="current + '-title'">{{ t(`atlas.${current}Title`) }}</h2>
      <p v-if="!locked || current === 'flow'" class="lead">{{ t(`atlas.${current}Lead`) }}</p>
      <figure class="atlas-fig" :class="{ wide: current !== 'scatter' }" :inert="locked || undefined">
        <AtlasFlow v-if="current === 'flow'" :entries="entries" :papers="data.flow || []" :version="atlas.version" :active="active" @hover="hovered = $event" @pick="pick" />
        <AtlasChain v-else-if="current === 'chain'" :entries="entries" :papers="papers" :active="active" @hover="hovered = $event" @pick="pick" />
        <AtlasMap v-else-if="current === 'map'" :map="map" :by-id="byId" :active="active" @hover="hovered = $event" @pick="pick" />
        <AtlasScatter v-else :entries="entries" :fetched="atlas.fetched" :active="active" @hover="hovered = $event" @pick="pick" />
      </figure>
      <p v-if="image && current === 'flow' && !locked" class="atlas-fig-foot"><a :href="image" download>{{ t('atlas.download') }}</a></p>
    </section>

    <section class="atlas-notes" :inert="locked || undefined">
      <div>
        <h2>{{ t('atlas.criteriaTitle') }}</h2>
        <p>{{ t('atlas.criteriaDef') }}</p>
        <p>{{ t('atlas.criteriaLead') }}</p>
        <ol><li>{{ t('atlas.criteria1') }}</li><li>{{ t('atlas.criteria2') }}</li><li>{{ t('atlas.criteria3') }}</li><li>{{ t('atlas.criteria4') }}</li><li>{{ t('atlas.criteria5') }}</li><li>{{ t('atlas.criteria6') }}</li></ol>
        <p class="quiet">{{ t('atlas.criteriaBasis') }}</p>
        <p>{{ t('atlas.paperLead') }}</p>
        <ol><li>{{ t('atlas.paper1') }}</li><li>{{ t('atlas.paper2') }}</li><li>{{ t('atlas.paper3') }}</li></ol>
        <p class="quiet">{{ t('atlas.paperNote') }}</p>
        <p class="quiet">{{ t('atlas.criteriaNote') }}</p>
        <p class="quiet">{{ t('atlas.criteriaLimit') }}</p>
        <p class="atlas-links">
          <a :href="`${REPOSITORY}/blob/main/data/atlas/milestones.yaml`" target="_blank" rel="noopener">{{ t('atlas.edit') }}</a>
          <a :href="withBase('/atlas-data/atlas.json')" download>{{ t('atlas.data') }}</a>
        </p>
      </div>
      <div>
        <h2>{{ t('atlas.useTitle') }}</h2>
        <p>{{ t('atlas.useLead') }}</p>
        <p class="atlas-cite">{{ t('atlas.citeText', { version: atlas.version }) }}</p>
        <p class="quiet">{{ t('atlas.versions') }}</p>
      </div>
    </section>

    <AtlasCard v-if="shown" :entry="shown" :by-id="byId" :pinned="Boolean(pinned)" @close="pinned = ''" @pick="pinned = $event" />
  </template>
</div>
</template>
