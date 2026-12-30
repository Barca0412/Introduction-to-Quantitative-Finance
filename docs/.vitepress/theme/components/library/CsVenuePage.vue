<script setup>
// 一个计算机会议的专页 (/library/cs/<venue>/, scripts/site/cs_venue_pages.mjs)：12-30 用户选的样稿 A。
// 上面是这个会议的概况，全部来自构建时写进路由参数的数字：收录篇数、每年多少篇（最新一届黄色）、
// 最新一届做的是哪些题目、获奖与口头报告、发得多的机构。下面是论文，按届次和题目切换，
// 列表在打开页面时从 /library-data/cs-conferences.json 取。切届次、题目要登录（和总览页一样）。
import { computed, onMounted, ref } from 'vue'
import { useData, withBase } from 'vitepress'
import { useI18n } from '../../i18n/index.js'
import { orgZh } from '../../orgNames.mjs'
import { trackLoadError } from '../../analytics.js'
import { requireLogin } from '../../auth.js'
import BackLink from '../BackLink.vue'
import LoginCut from '../auth/LoginCut.vue'
import { afterElement } from '../auth/cut.mjs'
import './catalog.css'
import CsPaperRow from './CsPaperRow.vue'
import { awardFirst, awardLabel, tagCounts } from './csPaper.mjs'
import { libraryPaperPath, paperSitePath } from '../radar/paperLinks.mjs'

const { params } = useData()
const { t, isZh, link, code } = useI18n()
const v = computed(() => params.value?.csVenue || null)
const labels = computed(() => v.value?.labels || { tt: {}, m: {} })
const tagLabel = (id) => (labels.value.tt[id] || [id, id])[isZh.value ? 0 : 1]
const maxYear = computed(() => Math.max(1, ...(v.value?.perYear || []).map((p) => p.n)))
const maxTopic = computed(() => Math.max(1, ...(v.value?.topics || []).map((x) => x[1])))
const maxInst = computed(() => Math.max(1, ...(v.value?.inst || []).map((x) => x[1])))
const backHref = computed(() => link('/library/conferences?kind=cs'))
const instZh = ref({})
// 和总览页一样：概况整块露在墙外，论文露三篇，墙切在第三篇下面
const root = ref(null)
const cut = () => {
  const list = root.value?.querySelectorAll('.cv-papers .cc-row')
  const el = list?.length ? list[Math.min(2, list.length - 1)] : root.value?.querySelector('.cv-papers')
  return el ? afterElement(root.value, el, 8) : null
}

const rows = ref([])
const failed = ref(false)
const loaded = ref(false)
const year = ref(0)
const topic = ref('')
const more = ref(false)
const LIMIT = 40
const gate = (action) => requireLogin('csConf', action)
const own = computed(() => rows.value.filter((r) => r.venue === v.value?.id))
const years = computed(() => [...new Set(own.value.map((r) => r.year))].sort((a, b) => b - a))
const shownYear = computed(() => year.value || years.value[0] || 0)
const yearRows = computed(() => own.value.filter((r) => r.year === shownYear.value))
const topics = computed(() => tagCounts(yearRows.value, 'tt').slice(0, 8))
const shown = computed(() => yearRows.value.filter((r) => !topic.value || (r.tt || []).includes(topic.value)).sort(awardFirst))
const visible = computed(() => (more.value ? shown.value : shown.value.slice(0, LIMIT)))
const pickYear = (y) => gate(() => { year.value = y; topic.value = ''; more.value = false })
// 获奖论文链到本站页面（雷达页或论文页），没有就链原文
const awards = computed(() => (v.value?.awards || []).map((a) => {
  const local = a.radar ? paperSitePath(a.radar, code.value) : a.p ? libraryPaperPath(a.p, code.value) : ''
  return { ...a, local: Boolean(local), href: local ? withBase(local) : a.u }
}))
// 中文页：英文名后加（中文名）；中文名整段不折行
const instCn = (name) => (isZh.value ? instZh.value[name] || orgZh(name) : '')

onMounted(async () => {
  try {
    const r = await fetch(withBase('/library-data/cs-conferences.json'))
    if (!r.ok) throw new Error(String(r.status))
    const data = await r.json()
    rows.value = data.rows || []
    instZh.value = data.instZh || {}
  } catch {
    failed.value = true
    trackLoadError('cs-venue')
  }
  loaded.value = true
})
</script>

<template>
  <article v-if="v" ref="root" class="content-view cv">
    <LoginCut v-if="loaded && !failed" :target="root" :cut="cut" :title="t('auth.cutConfTitle')" :lead="t('auth.cutCsLead')" />
    <BackLink :to="backHref" />
    <h1 class="cv-h1"><span lang="en">{{ v.name }}</span><small>{{ v.full }}</small></h1>
    <p class="cv-lead">{{ t('resources.cvLead', { name: v.name, n: v.total, from: v.from, to: v.to }) }}</p>
    <dl class="cv-facts">
      <div><dt>{{ t('resources.cvStatPapers') }}</dt><dd class="num">{{ v.total }}</dd></div>
      <div><dt>{{ t('resources.cvStatLatest', { year: v.latest }) }}</dt><dd class="num">{{ v.perYear.at(-1)?.n }}</dd></div>
      <div><dt>{{ t('resources.cvStatAi') }}</dt><dd class="num">{{ v.ai }}</dd></div>
      <div><dt>{{ t('resources.cvStatAwards') }}</dt><dd class="num">{{ v.awards.length }}</dd></div>
    </dl>

    <div class="cv-two">
      <section aria-labelledby="cv-years">
        <h2 id="cv-years" class="cv-h2">{{ t('resources.cvPerYear') }}</h2>
        <div class="cv-bars" :style="{ '--n': v.perYear.length }">
          <div v-for="p in v.perYear" :key="p.y" class="cv-bar">
            <span class="num">{{ p.n }}</span>
            <i :class="{ last: p.y === v.latest }" :style="{ blockSize: `${Math.max(3, (p.n / maxYear) * 120)}px` }"></i>
            <span class="num cv-y">{{ p.y }}</span>
          </div>
        </div>
      </section>
      <section v-if="v.topics.length" aria-labelledby="cv-topics">
        <h2 id="cv-topics" class="cv-h2">{{ t('resources.cvTopics', { year: v.latest }) }}</h2>
        <ul class="cv-h-bars">
          <li v-for="[k, n] in v.topics" :key="k"><span>{{ tagLabel(k) }}</span><i :style="{ inlineSize: `${(n / maxTopic) * 100}%` }"></i><span class="num">{{ n }}</span></li>
        </ul>
        <p class="cv-note">{{ t('resources.cvTopicsNote', { n: v.latestTagged }) }}</p>
      </section>
    </div>

    <div class="cv-two">
      <section aria-labelledby="cv-awards">
        <h2 id="cv-awards" class="cv-h2">{{ t('resources.cvAwards') }}</h2>
        <ol v-if="v.awards.length" class="cv-awards">
          <li v-for="a in awards" :key="a.id">
            <span class="cv-aw-tags"><a v-for="(x, i) in a.aw" :key="i" :class="x.k === 'award' ? 'cc-award' : 'cc-talk'" :href="x.u || undefined" target="_blank" rel="noopener" :title="x.n">{{ awardLabel(x, a.year, isZh) }}</a></span>
            <a class="cv-aw-t" :href="a.href" :target="a.local ? undefined : '_blank'" :rel="a.local ? undefined : 'noopener'">{{ isZh && a.tz ? a.tz : a.t }}</a>
          </li>
        </ol>
        <p v-else class="cv-note">{{ t('resources.cvAwardsNone') }}</p>
      </section>
      <section v-if="v.inst.length" aria-labelledby="cv-inst">
        <h2 id="cv-inst" class="cv-h2">{{ t('resources.cvInst') }}</h2>
        <ul class="cv-h-bars cv-inst">
          <li v-for="[name, n] in v.inst" :key="name"><span class="cv-inst-n">{{ name }}<span v-if="instCn(name)" class="cv-nw">（{{ instCn(name) }}）</span></span><i :style="{ inlineSize: `${(n / maxInst) * 100}%` }"></i><span class="num">{{ n }}</span></li>
        </ul>
        <p class="cv-note">{{ t('resources.cvInstNote', { n: v.withInst }) }}</p>
      </section>
    </div>

    <section class="cv-papers" aria-labelledby="cv-papers">
      <header class="cc-open-head"><h2 id="cv-papers">{{ t('resources.cvPapers') }}</h2><span class="num">{{ t('resources.ccVenueCount', { n: shown.length }) }}</span></header>
      <p v-if="!loaded" class="rc-empty">{{ t('resources.ccLoading') }}</p>
      <p v-else-if="failed" class="rc-empty">{{ t('resources.ccMissing') }}</p>
      <template v-else>
        <div class="cc-seg" role="group" :aria-label="t('resources.ccYear')">
          <button v-for="y in years" :key="y" type="button" :aria-pressed="y === shownYear" @click="pickYear(y)">{{ y }}</button>
        </div>
        <div v-if="topics.length" class="cc-seg" role="group" :aria-label="t('resources.ccTopic')">
          <button type="button" :aria-pressed="!topic" @click="gate(() => { topic = '' })">{{ t('resources.ccAllTopics') }}</button>
          <button v-for="[k, n] in topics" :key="k" type="button" :aria-pressed="topic === k" @click="gate(() => { topic = topic === k ? '' : k })">{{ tagLabel(k) }}<span class="num">{{ n }}</span></button>
        </div>
        <ol class="rc-list">
          <CsPaperRow v-for="r in visible" :key="r.id" :row="r" :labels="labels" />
        </ol>
        <button v-if="!more && shown.length > LIMIT" type="button" class="rc-more cc-more" @click="more = true">{{ t('resources.slMoreWorks', { n: shown.length - LIMIT }) }}</button>
      </template>
      <p class="rc-credit">{{ t('resources.cvSourceNote') }}</p>
    </section>
  </article>
</template>

<style scoped>
.cv { max-inline-size: 1160px; margin-inline: auto; padding: 24px 24px 64px; box-sizing: content-box; }
.cv-h1 { display: grid; gap: 4px; margin: 14px 0 0; font-size: clamp(1.75rem, 1.4rem + 1.4vw, 2.5rem); font-weight: 700; line-height: 1.15; }
.cv-h1 small { font-size: 1rem; font-weight: 400; color: var(--muted); }
.cv-lead { margin: 12px 0 0; color: var(--muted); line-height: 1.6; }
.cv-facts { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); margin: 24px 0 0; border-block: 1px solid var(--rule); }
.cv-facts div { padding: 14px 16px 14px 0; }
.cv-facts div + div { padding-inline-start: 16px; border-inline-start: 1px solid var(--rule); }
.cv-facts dt { font-size: 0.8125rem; color: var(--muted); }
.cv-facts dd { margin: 4px 0 0; font-size: 1.75rem; font-weight: 600; }
.cv-two { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 40px; margin-block-start: 36px; }
.cv-h2 { margin: 0 0 12px; padding-block-end: 8px; border-block-end: 1px solid var(--ink); font-size: 1.0625rem; font-weight: 600; }
.cv-bars { display: grid; grid-template-columns: repeat(var(--n), minmax(0, 1fr)); align-items: end; gap: 8px; block-size: 170px; }
.cv-bar { display: grid; justify-items: center; gap: 4px; font-size: 0.8125rem; }
.cv-bar i { inline-size: 100%; max-inline-size: 44px; border-radius: 4px 4px 0 0; background: color-mix(in srgb, var(--ink) 30%, var(--bg)); }
.cv-bar i.last { background: var(--accent); box-shadow: inset 0 0 0 1px var(--ink); }
.cv-y { color: var(--muted); }
.cv-h-bars { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.cv-h-bars li { display: grid; grid-template-columns: 150px minmax(0, 1fr) 40px; align-items: center; gap: 10px; min-block-size: 22px; font-size: 0.875rem; }
/* 机构名长，单独占一行，不在词中间折断；条和篇数在下一行 */
.cv-inst { gap: 10px; }
.cv-inst li { grid-template-columns: minmax(0, 1fr) 40px; row-gap: 4px; }
.cv-inst .cv-inst-n { grid-column: 1 / -1; }
.cv-nw { white-space: nowrap; }
.cv-h-bars li > span:first-child { line-height: 1.35; overflow-wrap: anywhere; }
.cv-h-bars i { block-size: 10px; border-radius: 3px; background: color-mix(in srgb, var(--ink) 30%, var(--bg)); }
.cv-h-bars .num { text-align: end; color: var(--muted); }
.cv-note { margin: 10px 0 0; font-size: 0.8125rem; color: var(--muted); }
.cv-awards { display: grid; gap: 0; margin: 0; padding: 0; list-style: none; }
.cv-awards li { display: grid; gap: 4px; padding-block: 10px; border-block-end: 1px solid var(--rule); }
.cv-aw-tags { display: flex; flex-wrap: wrap; gap: 6px; }
.cv-aw-t { font-size: 0.9375rem; line-height: 1.5; color: var(--ink); text-decoration: none; }
.cv-aw-t:hover { text-decoration: underline; text-underline-offset: 3px; }
.cv-aw-tags a { display: inline-flex; align-items: center; gap: 6px; block-size: 22px; padding-inline: 8px; border: 1px solid var(--ink); border-radius: 999px; color: var(--ink); font-size: 0.75rem; text-decoration: none; }
.cv-aw-tags .cc-award { font-weight: 600; }
.cv-aw-tags .cc-award::before { content: ''; inline-size: 7px; block-size: 7px; border-radius: 50%; background: var(--accent); border: 1.5px solid var(--ink); }
.cv-papers { margin-block-start: 44px; }
.cc-open-head { display: flex; align-items: baseline; justify-content: space-between; gap: 16px; padding-block-end: 10px; border-block-end: 1px solid var(--ink); }
.cc-open-head h2 { margin: 0; font-size: 1.25rem; font-weight: 600; }
.cc-seg { display: flex; flex-wrap: wrap; gap: 6px; margin-block: 14px 0; }
.cc-seg button { display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px; border-radius: 999px; background: var(--surface); font-size: 0.875rem; }
.cc-seg button .num { color: var(--muted); font-size: 0.75rem; }
.cc-seg button[aria-pressed="true"] { background: var(--ink); color: var(--bg); }
.cc-seg button[aria-pressed="true"] .num { color: inherit; opacity: 0.75; }
.cc-more { margin-block-start: 10px; }
@media (max-width: 760px) {
  .cv { padding-inline: 20px; }
  .cv-bars { gap: 4px; }
  .cc-seg { flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; margin-inline: -20px; padding-inline: 20px; }
  .cc-seg button { flex: none; }
  .cv-two { grid-template-columns: minmax(0, 1fr); gap: 28px; }
  .cv-facts { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .cv-facts div:nth-child(3) { padding-inline-start: 0; border-inline-start: 0; }
  .cv-h-bars li { grid-template-columns: 110px minmax(0, 1fr) 36px; }
}
</style>
