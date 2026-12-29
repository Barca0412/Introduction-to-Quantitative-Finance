<script setup>
// 监管原文与时间线（/regulation/、/en/regulation/）。资讯栏目的第三页：顶部是资讯栏目切换，
// 然后是占整页宽度的标题、说明和地区 / 议题 / 约束力筛选；下面左栏是「接下来一年」的意见截止日、生效日和分阶段日期，
// 再是按议题分节、节内按地区排列的时间线；右侧栏写收录标准和约束力的三档（手机上移到页尾）。数据在 data/regulation/regulation.json，构建时读入，
// 页面不靠 JavaScript 也完整；浏览器里把「今天」换成当天日期。
import { computed, onMounted, ref, watch } from 'vue'
import { requireLogin, auth, signedIn } from '../../auth.js'
import { useI18n } from '../../i18n/index.js'
import { data } from '../../regulation.data.js'
import { regions, topics, bindings, types, statuses, moments, langs, documents, chainsOf, byTopic, ahead, stateOf, daysBetween } from './regulation.mjs'
import { beijingDate } from '../events/events.mjs'
import '../events/events.css'
import './regulation.css'
import LoginCut from '../auth/LoginCut.vue'
import { beforeElement } from '../auth/cut.mjs'

const { t, link, code } = useI18n()
const L = computed(() => (code.value === 'zh' ? 0 : 1))
const name = (pair) => pair[L.value]

const rows = data.rows.length ? documents(data) : []
const root = ref(null)
const locked = computed(() => auth.ready && !signedIn.value)
const today = ref(beijingDate(data.builtAt))
onMounted(() => { today.value = beijingDate(Date.now()) })

// ---- 筛选：地区、议题、约束力 -----------------------------------------------------------------------
const emptyFilters = () => ({ region: '', topic: '', binding: '' })
const f = ref(emptyFilters())
// Leaving a selected filter on logout would require signing in just to clear it.
watch(signedIn, (active) => { if (!active) f.value = emptyFilters() })
const fits = (r, skip) => (skip === 'region' || !f.value.region || r.region === f.value.region) &&
  (skip === 'topic' || !f.value.topic || r.topic === f.value.topic) &&
  (skip === 'binding' || !f.value.binding || r.binding === f.value.binding)
const present = (key, table) => Object.fromEntries(Object.entries(table).filter(([value]) => rows.some((r) => r[key] === value)))
const groups = [['region', present('region', regions)], ['topic', present('topic', topics)], ['binding', bindings]]
const count = (key, value) => rows.filter((r) => fits(r, key) && r[key] === value).length
const applyFilters = (next) => requireLogin('regulation', () => { f.value = next })
const toggle = (key, value) => applyFilters({ ...f.value, [key]: f.value[key] === value ? '' : value })
const filtered = computed(() => Boolean(f.value.region || f.value.topic || f.value.binding))
const clear = () => applyFilters(emptyFilters())
const shown = computed(() => rows.filter((r) => fits(r)))

// ---- 头部的数字 ------------------------------------------------------------------------------------
const allChains = chainsOf(rows)
const regionCount = new Set(rows.map((r) => r.region)).size

// ---- 日期的写法 ----------------------------------------------------------------------------------
const fullDate = (d) => (L.value
  ? new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(d + 'T00:00:00Z'))
  : `${d.slice(0, 4)} 年 ${Number(d.slice(5, 7))} 月 ${Number(d.slice(8))} 日`)

// ---- 接下来一年 ----------------------------------------------------------------------------------
// Use the same Beijing date as the list, clamping e.g. August 31 to February 28.
const halfway = computed(() => {
  const [y, m, d] = today.value.split('-').map(Number)
  const end = new Date(Date.UTC(y, m + 6, 0)).getUTCDate()
  return new Date(Date.UTC(y, m + 5, Math.min(d, end))).toISOString().slice(0, 10)
})
function yearCut() {
  const row = root.value?.querySelector('.rg-ahead [data-locked], [aria-labelledby="rg-chains"]')
  return beforeElement(root.value, row)
}
const aheadRows = computed(() => ahead(shown.value, today.value, 365).map((x) => ({ ...x, left: daysBetween(today.value, x.date) })))

// ---- 议题时间线：按议题分节、节内按地区排。整条线都显示，筛选只决定显示哪些线；不符合约束力筛选的那几份调淡 ----------
const allTopics = byTopic(rows)
const topicGroups = computed(() => {
  const keep = new Set(shown.value.map((r) => r.chain))
  return allTopics
    .map((g) => ({ ...g, chains: g.chains.filter((c) => keep.has(c.id)) }))
    .filter((g) => g.chains.length)
    .map((g) => ({ ...g, docs: g.chains.reduce((n, c) => n + c.docs.length, 0) }))
})
const dim = (r) => Boolean(f.value.binding && r.binding !== f.value.binding)

function stateText(r) {
  const s = stateOf(r, today.value)
  if (s === 'pending') return t('regulation.pendingEffective', { date: fullDate(r.effective) })
  if (s === 'closed') return t('regulation.commentClosed')
  return name(statuses[s])
}
// 每份文件下的一行要素：机构名只在同一条线有不止一个发布机构时写（线名里已经有机构）
function meta(r, c) {
  const out = []
  if (c.mixedIssuers) out.push(name(r.issuerName))
  if (r.ref) out.push(t('regulation.ref', { ref: r.ref }))
  if (r.effective && stateOf(r, today.value) !== 'pending') out.push(t('regulation.effective', { date: fullDate(r.effective) }))
  if (r.comment_until && stateOf(r, today.value) === 'consultation') out.push(t('regulation.commentUntil', { date: fullDate(r.comment_until) }))
  return out.join(' · ')
}
// 原文链接的文字带上原文语言（中文页一律写「英文原文」等；英文页只在原文不是英文时注明）
const sourceText = (r) => t('regulation.sourceLink', { lang: code.value === 'zh' || r.lang !== 'en' ? name(langs[r.lang]) : '' })
// 标题进站内单篇页（12-28），机构原文链接仍在每份文件下面
const docHref = (id) => link(`/regulation/${id}/`)
const newsOf = (r) => data.newsLinks?.[code.value]?.[r.id] || null
// The story's own page; data built before story pages existed: its anchor on the issue page.
const newsHref = (n) => (n.id ? link(`/news/item/${n.id}/`) : link(`/news/${n.week}/`) + `#story-${n.key}`)
</script>

<template>
  <div ref="root" class="page regulation">
    <LoginCut :target="root" :cut="yearCut" :title="t('auth.cutRegulationTitle')" :lead="t('auth.cutRegulationLead')" />

    <header class="ev-head">
      <h1>{{ t('regulation.title') }}</h1>
      <p class="ev-lead m-long">{{ t('regulation.lead') }}</p>
      <p class="ev-lead m-short">{{ t('regulation.leadShort') }}</p>
      <dl class="ev-stats">
        <div><dt>{{ t('regulation.statDocs') }}</dt><dd><b>{{ rows.length }}</b> {{ t('regulation.statDocsUnit') }}</dd></div>
        <div><dt>{{ t('regulation.statRegions') }}</dt><dd><b>{{ regionCount }}</b> {{ t('regulation.statRegionsUnit') }}</dd></div>
        <div><dt>{{ t('regulation.statChains') }}</dt><dd><b>{{ allChains.length }}</b> {{ t('regulation.statChainsUnit') }}</dd></div>
        <div v-if="data.checked"><dt>{{ t('regulation.statChecked') }}</dt><dd><b>{{ data.checked }}</b></dd></div>
      </dl>
    </header>

    <div class="ev-filters" role="group" :aria-label="t('regulation.filterLabel')">
      <div v-for="[key, table] in groups" :key="key" class="ev-filter">
        <span class="ev-filter-name">{{ t(`regulation.filter${key[0].toUpperCase() + key.slice(1)}`) }}</span>
        <button type="button" :aria-pressed="!f[key]" @click="toggle(key, '')">{{ t('regulation.all') }}</button>
        <button v-for="(label, value) in table" :key="value" type="button" :aria-pressed="f[key] === value" @click="toggle(key, value)">
          <i v-if="key === 'binding'" class="rg-mark" :class="value" aria-hidden="true"></i>{{ name(label) }}<small>{{ count(key, value) }}</small>
        </button>
      </div>
      <button v-if="filtered" type="button" class="ev-clear" @click="clear">{{ t('regulation.clear') }}</button>
    </div>

    <div class="ev-layout">
      <div class="ev-main">
        <!-- 接下来一年 -->
        <section class="ev-block" aria-labelledby="rg-ahead">
          <div class="ev-block-head"><h2 id="rg-ahead">{{ t('regulation.aheadTitle') }}</h2><p>{{ t('regulation.aheadLead') }}</p></div>
          <p v-if="!aheadRows.length" class="ev-empty">{{ t('regulation.aheadEmpty') }}</p>
          <ol v-else class="rg-ahead">
            <li v-for="x in aheadRows" :key="x.r.id + x.kind + x.date" :data-locked="x.date >= halfway || undefined" :inert="locked && x.date >= halfway || undefined">
              <div class="rg-ahead-date"><b>{{ fullDate(x.date) }}</b><span>{{ x.left === 0 ? t('regulation.today') : t('regulation.daysLeft', { n: x.left }) }}</span></div>
              <div>
                <p class="rg-ahead-kind"><span class="rg-moment" :class="x.kind">{{ name(moments[x.kind]) }}</span>{{ name(regions[x.r.region]) }} · {{ name(x.r.issuerName) }}</p>
                <h3><a :href="docHref(x.r.id)">{{ name(x.r.title) }}</a></h3>
                <p v-if="x.note" class="rg-ahead-note">{{ name(x.note) }}</p>
              </div>
            </li>
          </ol>
        </section>

        <!-- 议题时间线：按议题分节，节内按地区 -->
        <section class="ev-block" aria-labelledby="rg-chains" :inert="locked || undefined">
          <div class="ev-block-head"><h2 id="rg-chains">{{ t('regulation.chainsTitle') }}</h2><p>{{ t('regulation.chainsLead') }}</p></div>
          <p v-if="!topicGroups.length" class="ev-empty">{{ t('regulation.chainsEmpty') }}</p>
          <section v-for="g in topicGroups" :id="`rg-topic-${g.topic}`" :key="g.topic" class="rg-topic">
            <h3 class="rg-topic-head">{{ name(topics[g.topic]) }}<small>{{ t('regulation.topicCount', { chains: g.chains.length, docs: g.docs }) }}</small></h3>
            <section v-for="c in g.chains" :id="`rg-${c.id}`" :key="c.id" class="rg-chain">
              <h4 class="rg-chain-title"><span class="rg-region">{{ name(regions[c.region]) }}</span>{{ name(c.title) }}</h4>
              <ol class="rg-steps" :class="{ single: c.docs.length === 1 }">
                <li v-for="(r, i) in c.docs" :key="r.id" :class="{ dim: dim(r), last: i === c.docs.length - 1 }">
                  <p class="rg-doc-head"><time :datetime="r.date">{{ fullDate(r.date) }}</time><span class="rg-type" :class="r.binding">{{ name(types[r.type]) }}</span><span class="rg-state">{{ stateText(r) }}</span></p>
                  <h5><a :href="docHref(r.id)">{{ name(r.title) }}</a></h5>
                  <p class="rg-doc-sum">{{ name(r.summary) }}</p>
                  <p v-if="r.note" class="rg-doc-meta">{{ name(r.note) }}</p>
                  <ul v-if="r.milestones" class="rg-miles" :aria-label="name(moments.milestone)">
                    <li v-for="m in r.milestones" :key="m.date" :class="{ past: m.date < today }"><time :datetime="m.date">{{ fullDate(m.date) }}</time>{{ name(m.note) }}</li>
                  </ul>
                  <p v-if="meta(r, c)" class="rg-doc-meta">{{ meta(r, c) }}</p>
                  <p class="rg-doc-src">
                    <a :href="r.source" target="_blank" rel="noopener">{{ sourceText(r) }}</a>
                    <template v-if="newsOf(r)"> · <a :href="newsHref(newsOf(r))">{{ t('regulation.newsLink', { date: fullDate(newsOf(r).day) }) }}</a></template>
                    <template v-if="r.checked !== data.checked"> · {{ t('regulation.checked', { date: r.checked }) }}</template>
                  </p>
                </li>
              </ol>
            </section>
          </section>
        </section>
      </div>

      <aside class="ev-rail" :aria-label="t('regulation.railRuleTitle')">
        <section class="ev-box">
          <h2>{{ t('regulation.railRuleTitle') }}</h2>
          <p>{{ t('regulation.railRule') }}</p>
        </section>
        <section class="ev-box">
          <h2>{{ t('regulation.railBindingTitle') }}</h2>
          <ul class="rg-binding-list"><li v-for="(w, i) in t('regulation.railBinding')" :key="w"><i class="rg-mark" :class="Object.keys(bindings)[i]" aria-hidden="true"></i>{{ w }}</li></ul>
        </section>
        <section class="ev-box">
          <h2>{{ t('regulation.railWhatTitle') }}</h2>
          <ul><li v-for="w in t('regulation.railWhat')" :key="w">{{ w }}</li></ul>
        </section>
        <section class="ev-box">
          <h2>{{ t('regulation.railFixTitle') }}</h2>
          <p>{{ t('regulation.railFix') }} <a :href="link('/contact')">{{ t('regulation.railFixLink') }}</a></p>
        </section>
      </aside>
    </div>
  </div>
</template>
