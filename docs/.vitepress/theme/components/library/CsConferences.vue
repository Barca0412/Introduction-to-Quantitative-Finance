<script setup>
// 资料库 → 会议论文 → 计算机会议 · 金融相关 (/library/conferences?kind=cs): the finance papers of
// 14 computer-science conferences (scripts/research/release.py), each with its Chinese title,
// summary, tags, institutions and awards (scripts/cs_papers/, merged by gen_library.mjs into
// /library-data/cs-conferences.json and fetched here).
// 12-30 改版（用户选了样稿 C）：上面一张「会议 × 年份」方格，格子里写篇数、有获奖的加黄点；点一格在下面
// 展开那一届，按题目筛，获奖和口头报告排最前；会议名点进去是会议专页（CsVenuePage.vue）。
// 默认展开篇数最多的会议的最新一届，不用登录就能看；点别的格子、题目和搜索要登录（12-28 定）。
// The address keeps the view: ?kind=cs&venue=&year=&topic=&q=
import { computed, onMounted, ref, watch } from 'vue'
import { withBase } from 'vitepress'
import { useI18n } from '../../i18n/index.js'
import { trackLoadError } from '../../analytics.js'
import { requireLogin, gateFocus } from '../../auth.js'
import CsPaperRow from './CsPaperRow.vue'
import { awardFirst, cellCounts, hasAward, tagCounts, venueOrder, venuePath } from './csPaper.mjs'

const { t, isZh, code } = useI18n()
const data = ref(null)
const failed = ref(false)
const venue = ref('')
const year = ref(0)
const topic = ref('')
const query = ref('')
const ready = ref(false)
const more = ref(false)
const LIMIT = 40

const rows = computed(() => data.value?.rows || [])
const labels = computed(() => data.value?.labels || { tt: {}, m: {} })
const venues = computed(() => venueOrder(rows.value))
const years = computed(() => [...new Set(rows.value.map((r) => r.year))].sort((a, b) => a - b))
const counts = computed(() => cellCounts(rows.value))
const awardCells = computed(() => new Set(rows.value.filter(hasAward).map((r) => `${r.venue}:${r.year}`)))
const top = computed(() => Math.max(1, ...counts.value.values()))
const venueName = (id) => data.value?.venues[id] || id
const fullName = (id) => { const f = t('resources.ccVenueFull', { id }); return f ? (isZh.value ? `（${f}）` : ` (${f})`) : '' }
const venueHref = (id) => withBase(venuePath(id, code.value))
// 颜色深浅按篇数开方，少的几篇也看得出来；深的格子用浅色字
const shade = (n) => (n ? Math.sqrt(n / top.value) : 0)
const cellStyle = (n) => { const a = shade(n); return n ? { background: `color-mix(in srgb, var(--ink) ${Math.round(a * 86)}%, var(--bg))`, color: a > 0.45 ? 'var(--bg)' : 'var(--ink)' } : {} }

// 默认：篇数最多的会议，它的最新一届
const defaultCell = computed(() => {
  const v = venues.value[0]?.id || ''
  return { venue: v, year: Math.max(0, ...rows.value.filter((r) => r.venue === v).map((r) => r.year)) }
})
const cellVenue = computed(() => venue.value || defaultCell.value.venue)
const cellYear = computed(() => year.value || defaultCell.value.year)
const gate = (action) => requireLogin('csConf', action)
const pick = (v, y) => gate(() => { venue.value = v; year.value = y; topic.value = ''; more.value = false })

const norm = (s) => String(s).toLowerCase().replace(/\s+/g, '')
const searching = computed(() => Boolean(query.value.trim()))
const cellRows = computed(() => rows.value.filter((r) => r.venue === cellVenue.value && r.year === cellYear.value))
const topics = computed(() => tagCounts(cellRows.value, 'tt').slice(0, 8))
const shown = computed(() => {
  if (searching.value) {
    const q = norm(query.value)
    return rows.value.filter((r) => norm(`${r.t} ${r.tz || ''} ${r.tl || ''} ${r.a.join(' ')}`).includes(q))
      .sort((a, b) => b.year - a.year || awardFirst(a, b))
  }
  return cellRows.value.filter((r) => !topic.value || (r.tt || []).includes(topic.value)).sort(awardFirst)
})
const visible = computed(() => (more.value ? shown.value : shown.value.slice(0, LIMIT)))
const tagLabel = (id) => (labels.value.tt[id] || [id, id])[isZh.value ? 0 : 1]

onMounted(async () => {
  const p = new URLSearchParams(location.search)
  venue.value = p.get('venue') || ''
  year.value = Number(p.get('year')) || 0
  topic.value = p.get('topic') || ''
  query.value = p.get('q') || ''
  try {
    const r = await fetch(withBase('/library-data/cs-conferences.json'))
    if (!r.ok) throw new Error(String(r.status))
    data.value = await r.json()
  } catch {
    failed.value = true
    trackLoadError('cs-conferences')
  }
  ready.value = true
})
watch([venue, year, topic, query], () => {
  if (!ready.value) return
  more.value = false
  const p = new URLSearchParams({ kind: 'cs' })
  if (venue.value) p.set('venue', venue.value)
  if (year.value) p.set('year', String(year.value))
  if (topic.value) p.set('topic', topic.value)
  if (query.value.trim()) p.set('q', query.value.trim())
  history.replaceState(history.state, '', `${location.pathname}?${p}${location.hash}`)
})
</script>

<template>
  <p v-if="!data" class="rc-empty">{{ failed ? t('resources.ccMissing') : t('resources.ccLoading') }}</p>
  <section v-if="data" class="cc-matrix" aria-labelledby="cc-matrix-h">
    <div class="cc-venues-head"><h2 id="cc-matrix-h">{{ t('resources.ccMatrixTitle') }}</h2><p>{{ t('resources.ccMatrixNote') }}</p></div>
    <div class="cc-scroll">
      <div class="cc-grid" :style="{ '--years': years.length }" role="grid" :aria-label="t('resources.ccMatrixTitle')">
        <div class="cc-h" role="columnheader"></div>
        <div v-for="y in years" :key="y" class="cc-h num" role="columnheader">{{ y }}</div>
        <div class="cc-h" role="columnheader">{{ t('resources.ccMatrixTotal') }}</div>
        <template v-for="v in venues" :key="v.id">
          <a class="cc-v" :href="venueHref(v.id)" role="rowheader"><b lang="en">{{ venueName(v.id) }}</b><span>{{ t('resources.ccVenueFull', { id: v.id }) }}</span></a>
          <button v-for="y in years" :key="y" type="button" class="cc-c num" :class="{ on: v.id === cellVenue && y === cellYear && !searching }"
            :style="cellStyle(counts.get(`${v.id}:${y}`) || 0)" :disabled="!counts.get(`${v.id}:${y}`)"
            :aria-pressed="v.id === cellVenue && y === cellYear" :aria-label="t('resources.ccCellLabel', { venue: venueName(v.id), year: y, n: counts.get(`${v.id}:${y}`) || 0 })"
            @click="pick(v.id, y)">
            {{ counts.get(`${v.id}:${y}`) || '–' }}<i v-if="awardCells.has(`${v.id}:${y}`)" class="cc-dot" aria-hidden="true"></i>
          </button>
          <span class="cc-t num">{{ v.total }}</span>
        </template>
      </div>
    </div>
  </section>

  <section v-if="data" class="cc-open" :aria-label="t('resources.ccListLabel')">
    <div class="rc-toolbar">
      <label class="rc-search">
        <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.5" /><path d="m13 13 4 4" /></svg>
        <input v-model="query" type="search" :data-results="shown.length" @focus="gateFocus('csConf', $event)" :placeholder="t('resources.ccSearch')" :aria-label="t('resources.ccSearch')" />
      </label>
    </div>
    <header v-if="!searching" class="cc-open-head">
      <h2><span lang="en">{{ venueName(cellVenue) }} {{ cellYear }}</span><span class="cc-full">{{ fullName(cellVenue) }}</span></h2>
      <span class="cc-open-acts"><span class="num">{{ t('resources.ccVenueCount', { n: cellRows.length }) }}</span><a class="rc-pdf" :href="venueHref(cellVenue)">{{ t('resources.ccOpenVenue', { name: venueName(cellVenue) }) }}</a></span>
    </header>
    <p v-else class="rc-status" aria-live="polite">
      {{ t('resources.ccShowing', { n: shown.length, total: rows.length }) }}
      <button type="button" @click="query = ''">{{ t('resources.rcClear') }}</button>
    </p>
    <div v-if="!searching && topics.length" class="cc-seg" role="group" :aria-label="t('resources.ccTopic')">
      <button type="button" :aria-pressed="!topic" @click="gate(() => { topic = '' })">{{ t('resources.ccAllTopics') }}</button>
      <button v-for="[k, n] in topics" :key="k" type="button" :aria-pressed="topic === k" @click="gate(() => { topic = topic === k ? '' : k })">{{ tagLabel(k) }}<span class="num">{{ n }}</span></button>
    </div>
    <p v-if="!shown.length" class="rc-empty">{{ t('resources.ccNone') }}</p>
    <ol class="rc-list">
      <CsPaperRow v-for="r in visible" :key="r.id" :row="r" :labels="labels" :show-venue="searching" :venue-name="venueName(r.venue)" />
    </ol>
    <button v-if="!more && shown.length > LIMIT" type="button" class="rc-more cc-more" @click="more = true">{{ t('resources.slMoreWorks', { n: shown.length - LIMIT }) }}</button>
    <p class="rc-credit">{{ t('resources.ccFine') }}</p>
  </section>
</template>

<style scoped>
.cc-matrix { margin-block-start: 36px; }
.cc-venues-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 16px; }
.cc-venues-head h2 { margin: 0; font-size: clamp(1.125rem, 1rem + 0.4vw, 1.375rem); font-weight: 600; }
.cc-venues-head p { margin: 0; color: var(--muted); font-size: var(--step-small); }
/* 会议 × 年份：格子里是篇数，越多越深；手机上整张表横向滑动 */
.cc-scroll { margin-block-start: 16px; overflow-x: auto; }
.cc-grid { display: grid; grid-template-columns: minmax(200px, 1.6fr) repeat(var(--years), minmax(64px, 1fr)) 64px; gap: 4px; min-inline-size: 760px; }
.cc-h { padding-block-end: 4px; font-size: 0.8125rem; color: var(--muted); text-align: center; }
.cc-v { display: grid; align-content: center; padding-block: 4px; color: var(--ink); text-decoration: none; }
.cc-v b { font-weight: 600; font-size: 0.9375rem; }
.cc-v span { font-size: 0.75rem; color: var(--muted); }
.cc-v:hover b { text-decoration: underline; text-underline-offset: 3px; }
.cc-c { position: relative; display: grid; place-items: center; block-size: 42px; border-radius: 6px; background: var(--surface); font-size: 0.9375rem; font-weight: 600; transition: outline-color 100ms ease-out; outline: 2px solid transparent; outline-offset: 2px; }
.cc-c:disabled { color: var(--muted); font-weight: 400; cursor: default; }
.cc-c:not(:disabled):hover { outline-color: var(--control); }
.cc-c.on { outline-color: var(--accent); }
.cc-dot { position: absolute; inset-block-start: 5px; inset-inline-end: 6px; inline-size: 8px; block-size: 8px; border-radius: 50%; background: var(--accent); border: 1.5px solid var(--ink); }
.cc-t { display: grid; place-items: center end; font-size: 0.875rem; color: var(--muted); }
/* 展开的一届 */
.cc-open { margin-block-start: 32px; }
.cc-open-head { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 8px 16px; margin-block-start: 18px; padding-block-end: 10px; border-block-end: 1px solid var(--ink); }
.cc-open-head h2 { margin: 0; font-size: 1.25rem; font-weight: 600; }
.cc-full { font-weight: 400; font-size: 0.8em; color: var(--muted); }
.cc-open-acts { display: inline-flex; align-items: center; gap: 12px; }
.cc-seg { display: flex; flex-wrap: wrap; gap: 6px; margin-block: 14px 4px; }
.cc-seg button { display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px; border-radius: 999px; background: var(--surface); font-size: 0.875rem; }
.cc-seg button .num { color: var(--muted); font-size: 0.75rem; }
.cc-seg button[aria-pressed="true"] { background: var(--ink); color: var(--bg); }
.cc-seg button[aria-pressed="true"] .num { color: inherit; opacity: 0.75; }
.cc-more { margin-block-start: 10px; }
/* 手机：会议名一栏收窄并固定在左边，只写简称，年份格子横向滑动 */
@media (max-width: 640px) {
  .cc-grid { grid-template-columns: 76px repeat(var(--years), 52px) 44px; min-inline-size: 0; inline-size: max-content; }
  .cc-v { position: sticky; inset-inline-start: 0; z-index: 1; background: var(--bg); }
  .cc-v span { display: none; }
  .cc-h:first-child { position: sticky; inset-inline-start: 0; z-index: 1; background: var(--bg); }
  .cc-c { block-size: 38px; font-size: 0.875rem; }
  .cc-full { display: block; white-space: nowrap; }
  .cc-seg { flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; }
  .cc-seg button { flex: none; }
}
</style>
