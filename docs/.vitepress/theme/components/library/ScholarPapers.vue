<script setup>
// 学者名录 → 按论文: the papers of the directory's scholars, newest first, one line each after the
// 论文雷达 list. The file of each half (/library-data/scholar-papers-{finance,ai}.json, written by
// gen_library.mjs) is fetched when the reader first switches to this view.
//
// The directory's filters apply through the scholars: a paper is shown when one of its scholars is
// among those the programme, institution and topic filters leave. The search looks in titles and
// authors. A scholar's name opens that scholar's panel (ScholarDirectory). The time range and the kind
// of paper are picked in the directory's left column, which shows the counts this list reports.
//
// Dates are as precise as the source: NBER gives a working paper's month, arXiv its day.
import SearchMark from '../SearchMark.vue'
import { pageSearch } from '../../pageSearch.mjs'
import { computed, ref, watch } from 'vue'
import { withBase } from 'vitepress'
import { useI18n } from '../../i18n/index.js'
import { auth, requireLogin, signedIn } from '../../auth.js'

const props = defineProps({
  previewCount: { type: Number, default: Infinity },
  kind: { type: String, default: 'finance' },
  people: { type: Array, required: true },
  // Ids of the scholars the filters leave, or null when nothing is filtered.
  allowed: { type: Object, default: null },
  query: { type: String, default: '' },
  range: { type: String, default: 'all' },
  // fin (finance papers), ai (AI × finance papers) or all; empty for the half's own.
  scope: { type: String, default: '' },
})
const emit = defineEmits(['open-person', 'counts', 'clear'])
const { t, isZh } = useI18n()
const locked = computed(() => auth.ready && !signedIn.value)

const cs = computed(() => props.kind === 'cs')
const half = computed(() => (cs.value ? 'ai' : 'finance'))
const files = ref({})
const failed = ref({})
async function load(h) {
  if (files.value[h]) return
  failed.value = { ...failed.value, [h]: false }
  try {
    const r = await fetch(withBase(`/library-data/scholar-papers-${h}.json`))
    if (!r.ok) throw new Error(String(r.status))
    files.value = { ...files.value, [h]: await r.json() }
  } catch {
    failed.value = { ...failed.value, [h]: true }
  }
}
watch(half, load, { immediate: true })
const papers = computed(() => files.value[half.value] || null)

const byId = computed(() => new Map(props.people.map((p) => [p.id, p])))
// 近一年 and 近三年 count back from the newest paper of the file, not from today.
const latest = computed(() => papers.value?.find((w) => w.d)?.d || '')
function sinceOf(range) {
  const years = { '1y': 1, '3y': 3 }[range]
  if (!years || !latest.value) return ''
  return `${Number(latest.value.slice(0, 4)) - years}${latest.value.slice(4, 10)}`
}
const since = computed(() => sinceOf(props.range))
// Every word, in either language (pageSearch.mjs): title and authors; papers whose title has them first.
const search = pageSearch((w) => [w.t, w.a], (w) => w.t)
// Each half lists its own papers first: finance scholars their finance papers, AI × finance scholars
// their AI × finance papers; the other kind and all papers are a click away.
const own = computed(() => (cs.value ? 'ai' : 'fin'))
const current = computed(() => props.scope || own.value)
const inScope = (w, x) => (x === 'all' ? true : x === 'ai' ? w.x : w.f)
const allowedPapers = computed(() => (papers.value || []).filter((w) => !props.allowed || w.p.some((id) => props.allowed.has(id))))
const scoped = computed(() => allowedPapers.value.filter((w) => !since.value || (w.d && w.d >= since.value)))
const shown = computed(() => {
  const has = search.matcher(props.query)
  return search.titleFirst(scoped.value.filter((w) => inScope(w, current.value) && has(w)), props.query)
})
// For the left column: each time range within the kind of paper picked, each kind within the range.
watch(() => {
  if (!papers.value) return null
  const range = {}
  for (const r of ['1y', '3y', 'all']) {
    const from = sinceOf(r)
    range[r] = allowedPapers.value.filter((w) => inScope(w, current.value) && (!from || (w.d && w.d >= from))).length
  }
  const scope = {}
  for (const x of ['fin', 'ai', 'all']) scope[x] = scoped.value.filter((w) => inScope(w, x)).length
  return { range, scope }
}, (c) => emit('counts', c), { immediate: true })

const STEP = 60
const limit = ref(STEP)
watch([() => props.allowed, () => props.query, () => props.range, current, half], () => { limit.value = STEP })
const visible = computed(() => shown.value.slice(0, limit.value))

// An author line: the directory's scholars as buttons, the others as text, six at most.
function authors(w) {
  const mine = new Map(w.p.map((id) => [byId.value.get(id)?.name, byId.value.get(id)]))
  return w.a.map((name) => ({ name, person: mine.get(name) || null }))
}
// Scholars of the paper whose name is spelled otherwise in the author list.
const unnamed = (w) => w.p.map((id) => byId.value.get(id)).filter((p) => p && !w.a.includes(p.name))
const meetingName = (m) => m.replace(/-(\d{4})$/, ' $1').toUpperCase()
</script>

<template>
  <div class="sp">
    <p v-if="failed[half]" class="rc-empty">{{ t('resources.slPapersMissing') }} <button type="button" class="rc-more" @click="load(half)">↻</button></p>
    <p v-else-if="!papers" class="rc-empty">{{ t('resources.slPapersLoading') }}</p>
    <template v-else>
      <p class="rc-status" aria-live="polite">
        {{ t('resources.slPapersShowing', { n: shown.length }) }}
        <button v-if="allowed || query.trim() || range !== 'all'" type="button" @click="emit('clear')">{{ t('resources.rcClear') }}</button>
      </p>
      <p v-if="!shown.length" class="rc-empty">{{ t('resources.slPapersNone') }}</p>
      <ol v-else class="sp-rows">
        <li v-for="(w, i) in visible" :inert="i >= previewCount || undefined" :key="w.id" class="sp-row">
          <span class="sp-date">{{ w.d || t('resources.slNoDate') }}</span>
          <div class="sp-main">
            <button v-if="locked" type="button" class="sp-title" aria-haspopup="dialog" lang="en" :title="w.t" @click="requireLogin('scholar')">{{ w.t }}</button>
            <a v-else class="sp-title" :href="w.u" target="_blank" rel="noopener" lang="en" :title="w.t"><SearchMark :text="w.t" :q="query" /></a>
            <p class="sp-authors" lang="en">
              <template v-for="(x, i) in authors(w)" :key="i"><span v-if="i">, </span><button v-if="x.person" type="button" class="sp-scholar" @click="emit('open-person', x.person, $event.currentTarget)">{{ x.name }}</button><span v-else>{{ x.name }}</span></template><span v-if="w.an > w.a.length">{{ isZh ? ' 等' : ' et al.' }}</span>
              <template v-for="p in unnamed(w)" :key="p.id"><span> · </span><button type="button" class="sp-scholar" @click="emit('open-person', p, $event.currentTarget)">{{ p.name }}</button></template>
            </p>
          </div>
          <div class="sp-tags">
            <span class="sp-src">{{ t(`resources.slSrc_${w.k}`) }}</span>
            <span v-if="w.x" class="sp-ai">{{ t('resources.slTagCross') }}</span>
            <span v-else-if="w.f" class="sp-fin">{{ t('resources.slTagFinance') }}</span>
            <template v-for="m in w.m || []" :key="m.m">
              <button v-if="locked" type="button" class="sp-meet" aria-haspopup="dialog" :title="t('resources.slMeeting')" @click="requireLogin('scholar')">{{ meetingName(m.m) }}</button>
              <a v-else class="sp-meet" :href="m.u" target="_blank" rel="noopener" :title="t('resources.slMeeting')">{{ meetingName(m.m) }}</a>
            </template>
          </div>
        </li>
      </ol>
      <button v-if="shown.length > limit && previewCount === Infinity" type="button" class="rc-more sp-more" @click="limit += STEP">
        {{ t('resources.slMorePapers', { n: Math.min(STEP, shown.length - limit) }) }}
      </button>
    </template>
  </div>
</template>

<style scoped>

/* 一篇一行，照论文雷达：左日期，中标题和作者，右标签；行间细线，不加框 */
.sp-rows { margin-block-start: 4px; border-block-start: 1px solid var(--rule); }
.sp-row { display: grid; grid-template-columns: 80px minmax(0, 1fr) 176px; column-gap: 16px; align-items: start; padding: 10px 8px; border-block-end: 1px solid var(--rule); transition: background-color 100ms ease-out; }
.sp-row:hover { background: color-mix(in srgb, var(--surface) 70%, transparent); }
.sp-date { color: var(--muted); font-size: 0.8125rem; line-height: 22px; font-variant-numeric: tabular-nums; }
.sp-main { display: grid; gap: 2px; min-inline-size: 0; }
.sp-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--ink); font-family: var(--font-serif, 'Source Serif 4', Georgia, serif); font-size: 1rem; font-weight: 600; line-height: 22px; text-decoration: none; }
.sp-title { min-inline-size: 0; text-align: start; }
.sp-title:hover { text-decoration: underline; text-underline-offset: 3px; text-decoration-color: var(--control); }
.sp-authors { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); font-size: 0.8125rem; line-height: 20px; }
.sp-scholar { padding: 0; font: inherit; font-weight: 600; color: var(--ink); text-decoration: underline; text-decoration-color: var(--control); text-underline-offset: 3px; }
.sp-scholar:hover { text-decoration-color: currentColor; }
.sp-tags { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 4px; padding-block-start: 1px; }
.sp-tags > * { padding: 0 7px; border-radius: 6px; font-size: 0.75rem; line-height: 20px; white-space: nowrap; }
.sp-src { background: var(--surface); color: var(--ink); }
.sp-fin { border: 1px solid var(--rule); color: var(--muted); line-height: 18px; }
.sp-ai { border: 1px solid var(--ink); background: var(--accent); color: var(--accent-ink); font-weight: 700; line-height: 18px; }
.sp-meet { border: 1px solid var(--rule); color: var(--muted); line-height: 18px; text-decoration: none; }
.sp-meet:hover { border-color: var(--ink); color: var(--ink); }
.sp-more { margin-block-start: 16px; }

/* 手机：日期和标签放到标题上面一行，标题可以换行 */
@media (max-width: 640px) {
  .sp-row { grid-template-columns: auto minmax(0, 1fr); row-gap: 4px; padding-inline: 0; }
  .sp-date { grid-row: 1; grid-column: 1; line-height: 20px; }
  .sp-tags { grid-row: 1; grid-column: 2; justify-content: flex-start; padding: 0; }
  .sp-main { grid-row: 2; grid-column: 1 / -1; }
  .sp-title { white-space: normal; }
  .sp-authors { white-space: normal; }
}
</style>
