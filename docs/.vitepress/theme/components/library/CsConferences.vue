<script setup>
// 资料库 → 会议论文 → 计算机会议 · 金融相关 (/library/conferences?kind=cs): the finance papers of
// 14 computer-science conferences, each marked for whether it uses AI (scripts/research/release.py,
// copied to /library-data/cs-conferences.json by gen_library.mjs and fetched here). Filters by
// conference, year, track and the AI mark live in the address (?kind=cs&venue=&year=&track=&ai=&q=).
// A title opens the paper's page on this site when it has one (`radar`, or `p` written by
// gen_library.mjs), else the source.
import SearchMark from '../SearchMark.vue'
import { pageSearch } from '../../pageSearch.mjs'
import { computed, onMounted, ref, watch } from 'vue'
import { withBase } from 'vitepress'
import { useI18n } from '../../i18n/index.js'
import { trackLoadError } from '../../analytics.js'
import { requireLogin, gateFocus } from '../../auth.js'
import { libraryPaperPath, paperSitePath } from '../radar/paperLinks.mjs'

const { t, isZh, code } = useI18n()
const data = ref(null)
const failed = ref(false)
const venue = ref('')
const year = ref(0)
const track = ref('')
const ai = ref('')
const query = ref('')
const ready = ref(false)

const TRACKS = ['main', 'findings', 'workshop', 'other']
const AI = ['yes', 'no', 'pending']
const rows = computed(() => data.value?.rows || [])
const count = (pick) => {
  const n = new Map()
  for (const r of rows.value) n.set(pick(r), (n.get(pick(r)) || 0) + 1)
  return n
}
const venues = computed(() => [...count((r) => r.venue).entries()].sort((a, b) => b[1] - a[1]))
const years = computed(() => [...count((r) => r.year).entries()].sort((a, b) => b[0] - a[0]))
const tracks = computed(() => { const n = count((r) => r.track); return TRACKS.filter((k) => n.get(k)).map((k) => [k, n.get(k)]) })
const marks = computed(() => { const n = count((r) => r.ai); return AI.map((k) => [k, n.get(k) || 0]) })
const venueName = (id) => data.value?.venues[id] || id
// 「收录的会议」（用户 12-28 定）：每个会议一格，写「缩写（全称）」、收录年份和篇数，没登录也能看到，点一下筛到这个会议。
// 篇数按全部论文算，不随筛选变。
const venueCells = computed(() => {
  const span = new Map()
  for (const r of rows.value) {
    const s = span.get(r.venue) || { from: r.year, to: r.year }
    span.set(r.venue, { from: Math.min(s.from, r.year), to: Math.max(s.to, r.year) })
  }
  return venues.value.map(([id, n]) => ({ id, n, full: t('resources.ccVenueFull', { id }), ...span.get(id) }))
})
// 12-28 用户定：筛选和搜索要登录（收录了哪些会议照样能看）
const gate = (action) => requireLogin('csConf', action)
const pickVenue = (id) => gate(() => { venue.value = venue.value === id ? '' : id })
// 「ACL（计算语言学协会年会）」；英文页用半角括号
const fullName = (id) => { const f = t('resources.ccVenueFull', { id }); return f ? (isZh.value ? `（${f}）` : ` (${f})`) : '' }

// Every word, in either language (pageSearch.mjs): title, authors, the conference and the year (KDD 2025).
const search = pageSearch((r) => [r.t, r.a, venueName(r.venue), t('resources.ccVenueFull', { id: r.venue }), String(r.year)], (r) => r.t)
const passesFilters = (r) => (!venue.value || r.venue === venue.value) && (!year.value || r.year === year.value) &&
  (!track.value || r.track === track.value) && (!ai.value || r.ai === ai.value)
const shown = computed(() => {
  const has = search.matcher(query.value)
  return rows.value.filter((r) => passesFilters(r) && has(r))
})
// Nothing found only because of the filters: how many the words alone find.
const narrowed = computed(() => venue.value || year.value || track.value || ai.value)
const looser = computed(() => (!shown.value.length && narrowed.value && query.value.trim() ? rows.value.filter(search.matcher(query.value)).length : 0))
function dropFilters() { venue.value = ''; year.value = 0; track.value = ''; ai.value = '' }
const filtered = computed(() => venue.value || year.value || track.value || ai.value || query.value.trim())
// 先按会议（篇数多的在前），再按年份（新的在前）分组（用户 12-28 定）。
const order = computed(() => new Map(venues.value.map(([id], i) => [id, i])))
const sections = computed(() => {
  const byVenue = new Map()
  for (const r of shown.value) {
    if (!byVenue.has(r.venue)) byVenue.set(r.venue, [])
    byVenue.get(r.venue).push(r)
  }
  return [...byVenue.entries()].sort((a, b) => order.value.get(a[0]) - order.value.get(b[0]))
    .map(([id, list]) => ({ venue: id, rows: list.sort((a, b) => b.year - a.year || a.t.localeCompare(b.t)) }))
})
const LIMIT = 60
// 一个会议里先显示前 LIMIT 篇，再按年份切成小组
const byYear = (list) => {
  const out = []
  for (const r of list) {
    if (out.at(-1)?.year !== r.year) out.push({ year: r.year, rows: [] })
    out.at(-1).rows.push(r)
  }
  // Within a year, papers whose title has the words first.
  return query.value.trim() ? out.map((y) => ({ ...y, rows: search.titleFirst(y.rows, query.value) })) : out
}
const more = ref({})
const authors = (a) => (a.length > 4 ? `${a.slice(0, 4).join(', ')}${isZh.value ? ' 等' : ' et al.'}` : a.join(', '))
const radarHref = (r) => withBase(paperSitePath(r.radar, code.value))
// The paper's page on this site: its radar page, or its page among the other AI × finance papers; '' without one.
const pageHref = (r) => (r.radar ? radarHref(r) : r.p ? withBase(libraryPaperPath(r.p, code.value)) : '')

function clear() { venue.value = ''; year.value = 0; track.value = ''; ai.value = ''; query.value = '' }

onMounted(async () => {
  const p = new URLSearchParams(location.search)
  venue.value = p.get('venue') || ''
  year.value = Number(p.get('year')) || 0
  track.value = TRACKS.includes(p.get('track')) ? p.get('track') : ''
  ai.value = AI.includes(p.get('ai')) ? p.get('ai') : ''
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
watch([venue, year, track, ai, query], () => {
  if (!ready.value) return
  more.value = {}
  const p = new URLSearchParams({ kind: 'cs' })
  if (venue.value) p.set('venue', venue.value)
  if (year.value) p.set('year', String(year.value))
  if (track.value) p.set('track', track.value)
  if (ai.value) p.set('ai', ai.value)
  if (query.value.trim()) p.set('q', query.value.trim())
  history.replaceState(history.state, '', `${location.pathname}?${p}${location.hash}`)
})
</script>

<template>
  <p v-if="!data" class="rc-empty">{{ failed ? t('resources.ccMissing') : t('resources.ccLoading') }}</p>
  <section v-if="data" class="cc-venues" aria-labelledby="cc-venues-h">
    <div class="cc-venues-head"><h2 id="cc-venues-h">{{ t('resources.ccVenuesTitle') }}</h2><p>{{ t('resources.ccVenuesNote') }}</p></div>
    <ul>
      <li v-for="v in venueCells" :key="v.id">
        <button type="button" :aria-pressed="venue === v.id" @click="pickVenue(v.id)">
          <span class="cc-v-name"><b lang="en">{{ venueName(v.id) }}</b><span v-if="v.full">{{ fullName(v.id) }}</span></span>
          <span class="cc-v-facts"><span>{{ t('resources.ccVenueYears', { from: v.from, to: v.to }) }}</span><span class="num">{{ t('resources.ccVenueCount', { n: v.n }) }}</span></span>
        </button>
      </li>
    </ul>
  </section>
  <div v-if="data" class="rc-layout">
    <aside class="rc-rail" :aria-label="t('resources.rcFilters')">
      <h2 class="rc-rail-h">{{ t('resources.ccAi') }}</h2>
      <ul class="rc-opts">
        <li v-for="[k, n] in marks" :key="k"><button type="button" :aria-pressed="ai === k" @click="gate(() => { ai = ai === k ? '' : k })"><span><span class="cc-mark" :class="`cc-${k}`" aria-hidden="true"></span>{{ t(`resources.ccAi_${k}`) }}</span><span class="num">{{ n }}</span></button></li>
      </ul>
      <h2 class="rc-rail-h">{{ t('resources.ccVenue') }}</h2>
      <ul class="rc-opts">
        <li><button type="button" :aria-pressed="!venue" @click="gate(() => { venue = '' })"><span>{{ t('resources.rcAll') }}</span><span class="num">{{ rows.length }}</span></button></li>
        <li v-for="[k, n] in venues" :key="k"><button type="button" :aria-pressed="venue === k" @click="gate(() => { venue = venue === k ? '' : k })"><span lang="en">{{ venueName(k) }}</span><span class="num">{{ n }}</span></button></li>
      </ul>
      <h2 class="rc-rail-h">{{ t('resources.ccYear') }}</h2>
      <ul class="rc-opts">
        <li v-for="[k, n] in years" :key="k"><button type="button" :aria-pressed="year === k" @click="gate(() => { year = year === k ? 0 : k })"><span>{{ k }}</span><span class="num">{{ n }}</span></button></li>
      </ul>
      <h2 class="rc-rail-h">{{ t('resources.ccTrack') }}</h2>
      <ul class="rc-opts">
        <li v-for="[k, n] in tracks" :key="k"><button type="button" :aria-pressed="track === k" @click="gate(() => { track = track === k ? '' : k })"><span>{{ t(`resources.ccTrack_${k}`) }}</span><span class="num">{{ n }}</span></button></li>
      </ul>
    </aside>

    <section class="rc-main" :aria-label="t('resources.ccListLabel')">
      <div class="rc-toolbar">
        <label class="rc-search">
          <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.5" /><path d="m13 13 4 4" /></svg>
          <input v-model="query" type="search" :data-results="shown.length" @focus="gateFocus('csConf', $event)" :placeholder="t('resources.ccSearch')" :aria-label="t('resources.ccSearch')" />
        </label>
      </div>
      <p class="rc-status" aria-live="polite">
        {{ t('resources.ccShowing', { n: shown.length, total: rows.length }) }}
        <button v-if="filtered" type="button" @click="clear">{{ t('resources.rcClear') }}</button>
      </p>
      <p v-if="!shown.length && looser" class="rc-empty">{{ t('resources.searchLooser', { n: looser }) }} <button type="button" class="rc-looser" @click="dropFilters">{{ t('resources.searchLooserShow') }}</button></p>
      <p v-else-if="!shown.length" class="rc-empty">{{ t('resources.ccNone') }}</p>

      <section v-for="s in sections" :key="s.venue" class="rc-group">
        <header class="rc-group-head"><h2><span lang="en">{{ venueName(s.venue) }}</span><span class="cc-full">{{ fullName(s.venue) }}</span></h2><span class="rc-group-n num">{{ s.rows.length }}</span></header>
        <template v-for="y in byYear(more[s.venue] ? s.rows : s.rows.slice(0, LIMIT))" :key="y.year">
        <h3 class="cc-year">{{ y.year }}</h3>
        <ol class="rc-list">
          <li v-for="r in y.rows" :key="r.id" class="rc-row cc-row">
            <div class="rc-body">
              <div class="ol-tags">
                <span :class="{ 'ol-ai': r.ai === 'yes' }">{{ t(`resources.ccAi_${r.ai}`) }}</span>
                <span v-if="r.track !== 'main'">{{ t(`resources.ccTrack_${r.track}`) }}</span>
              </div>
              <a v-if="pageHref(r)" class="rc-title" :href="pageHref(r)" lang="en"><SearchMark :text="r.t" :q="query" /></a>
              <a v-else class="rc-title" :href="r.u" target="_blank" rel="noopener" lang="en"><SearchMark :text="r.t" :q="query" /></a>
              <p class="rc-meta"><span lang="en">{{ authors(r.a) }}</span><span v-if="r.checked">{{ t('resources.ccChecked', { d: r.checked }) }}</span></p>
            </div>
            <span class="rc-acts">
              <a v-if="r.radar" class="rc-pdf" :href="radarHref(r)">{{ t('resources.ccRadar') }}</a>
              <a v-else-if="r.p" class="rc-pdf" :href="pageHref(r)">{{ t('resources.ccPage') }}</a>
              <a class="rc-pdf" :href="r.u" target="_blank" rel="noopener">{{ t('resources.ccOriginal') }}</a>
            </span>
          </li>
        </ol>
        </template>
        <button v-if="!more[s.venue] && s.rows.length > LIMIT" type="button" class="rc-more cc-more" @click="more = { ...more, [s.venue]: true }">{{ t('resources.slMoreWorks', { n: s.rows.length - LIMIT }) }}</button>
      </section>
      <p class="rc-credit">{{ t('resources.ccFine') }}</p>
    </section>
  </div>
</template>

<style scoped>
.cc-mark { display: inline-block; inline-size: 8px; block-size: 8px; margin-inline-end: 8px; border-radius: 50%; border: 1.5px solid currentColor; vertical-align: 1px; }
.cc-yes { background: var(--accent); border-color: var(--ink); }
.cc-pending { border-style: dashed; }
.cc-more { margin-block-start: 10px; }
.cc-full { font-weight: 400; font-size: 0.8em; color: var(--muted); }
.cc-year { margin-block: 18px 0; font-size: var(--step-small); font-weight: 600; color: var(--muted); }
.cc-row { grid-template-columns: minmax(0, 1fr) auto; } /* 年份已在小标题里 */
/* 收录的会议：细线方格，像目录；选中的会议整格反白 */
.cc-venues { margin-block-start: 36px; }
.cc-venues-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 16px; }
.cc-venues-head h2 { margin: 0; font-size: clamp(1.125rem, 1rem + 0.4vw, 1.375rem); font-weight: 600; }
.cc-venues-head p { margin: 0; color: var(--muted); font-size: var(--step-small); }
.cc-venues ul { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 0; margin: 14px 0 0; padding: 0; list-style: none; border-block-start: 1px solid var(--rule); border-inline-start: 1px solid var(--rule); }
.cc-venues li { border-block-end: 1px solid var(--rule); border-inline-end: 1px solid var(--rule); }
.cc-venues button { display: grid; gap: 6px; inline-size: 100%; block-size: 100%; padding: 12px 14px; text-align: start; transition: background-color 100ms ease-out; }
.cc-venues button:hover { background: var(--surface); }
.cc-venues button[aria-pressed="true"] { background: var(--ink); color: var(--bg); }
.cc-venues button[aria-pressed="true"] .cc-v-facts { color: inherit; opacity: 0.8; }
.cc-v-name { font-size: 0.9375rem; line-height: 1.4; }
.cc-v-name b { font-weight: 600; }
.cc-v-facts { display: flex; justify-content: space-between; gap: 12px; color: var(--muted); font-size: 0.8125rem; }
@media (max-width: 640px) { .cc-row { grid-template-columns: minmax(0, 1fr); } }
</style>
