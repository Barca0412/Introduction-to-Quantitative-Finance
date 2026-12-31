<script setup>
// 资料库 → 学者名录 (/library/scholars): finance scholars (members of four NBER programmes) and
// AI × finance scholars, economists or computer scientists, with at least one AI × finance paper
// (?kind=ai), from scripts/research/release.py. The directory is fetched from
// /library-data/scholars.json; a scholar's papers from /library-data/scholars/<id>.json when the reader
// opens that scholar. Filters live in the address (?kind=ai&topic=&prog=&org=&view=org&q=&person=); the
// topic is picked in ScholarScope above the list, so it comes and goes through v-model:topic.
//
// Scholars are cards; an opened card shows the scholar's papers (ScholarWorks) in a panel from the right.
// 按论文 (?view=paper) lists the papers of the scholars the filters leave, newest first (ScholarPapers),
// with ?range=1y|3y and ?scope=fin|ai|all when not the half's own kind of paper.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { withBase } from 'vitepress'
import ScholarLinks from './ScholarLinks.vue'
import LoginCut from '../auth/LoginCut.vue'
import { beforeElement } from '../auth/cut.mjs'
import { auth, signedIn, requireLogin, gateFocus } from '../../auth.js'
import { useI18n } from '../../i18n/index.js'
import { trackLoadError } from '../../analytics.js'
import { orgLabel } from '../../orgNames.mjs'
import ScholarWorks from './ScholarWorks.vue'
import ScholarPapers from './ScholarPapers.vue'
import SearchMark from '../SearchMark.vue'
import { pageSearch } from '../../pageSearch.mjs'

const props = defineProps({ kind: { type: String, default: 'finance' }, topic: { type: String, default: '' } })
const emit = defineEmits(['update:topic'])
const { t, isZh } = useI18n()

// Measure actual grid rows, including the one-column layout and paper view.
const main = ref(null)
const visibleCount = ref(Infinity)
function directoryCut() {
  const items = main.value?.querySelectorAll('.sd-grid > li, .sp-rows > li')
  let row = 0, last = null
  for (const [i, item] of (items || []).entries()) {
    const top = item.getBoundingClientRect().top
    if (last === null || Math.abs(top - last) > 1) { row++; last = top }
    if (row === 4) {
      visibleCount.value = i
      return beforeElement(main.value, item)
    }
  }
  visibleCount.value = Infinity
  return null
}
const previewCount = computed(() => auth.ready && !signedIn.value ? visibleCount.value : Infinity)
const data = ref(null)
const failed = ref(false)
const prog = ref('')
const org = ref('')
const view = ref('person')
const query = ref('')
const ready = ref(false)
const allOrgs = ref(false)
const range = ref('all')
const paperScope = ref('')
// 按论文: the time range and the kind of paper sit at the top of the left column; the list reports
// the counts. Each half's own kind of paper comes first and is the default (an empty paperScope).
const paperCounts = ref(null)
const paperOwn = computed(() => (isCs.value ? 'ai' : 'fin'))
const paperScopes = computed(() => (isCs.value ? ['ai', 'fin', 'all'] : ['fin', 'ai', 'all']))
const scopeName = (x) => t(x === 'ai' ? 'resources.slTagCross' : x === 'fin' ? 'resources.slTagFinance' : 'resources.slAllWorks')
const ranges = computed(() => [['1y', t('resources.slRange1y')], ['3y', t('resources.slRange3y')], ['all', t('resources.slRangeAll')]])
const ORGS_SHOWN = 12

const isCs = computed(() => props.kind === 'cs')
const people = computed(() => {
  const list = (data.value?.people || []).filter((p) => (isCs.value ? p.ai : p.fin))
  return isCs.value ? [...list].sort((a, b) => b.nx - a.nx || a.name.localeCompare(b.name)) : list
})
const programmes = computed(() => (isCs.value ? [] : (data.value?.programmes || []).filter((x) => x.in && x.count)))
const progName = (id) => { const x = data.value?.programmes.find((p) => p.id === id); return x ? (isZh.value ? x.zh : x.en) : id }
const topicName = (id) => { const x = data.value?.topics?.find((p) => p.id === id); return x ? (isZh.value ? x.zh : x.en) : id }
// A scholar's programmes, those of the directory first.
const inDirectory = computed(() => new Set((data.value?.programmes || []).filter((x) => x.in).map((x) => x.id)))
const progsOf = (p) => [...p.programs].sort((a, b) => inDirectory.value.has(b) - inDirectory.value.has(a))
// On a card: two programmes (or, among AI × finance scholars, two topics, finance topics before
// method topics such as evaluation or language) and how many more.
const financeTopics = computed(() => new Set(data.value?.rules?.topics || []))
const topicsOf = (p) => [...(p.xt || [])].sort((a, b) => financeTopics.value.has(b) - financeTopics.value.has(a))
const tagsOf = (p) => {
  const all = isCs.value ? topicsOf(p).map(topicName) : progsOf(p).map(progName)
  return { shown: all.slice(0, 2), more: Math.max(0, all.length - 2) }
}
const share = (p) => (p.n ? Math.round((100 * (isCs.value ? p.nx : p.nf)) / p.n) : 0)

// Every word (pageSearch.mjs): the name in both languages, the institution in English and in Chinese (清华 finds Tsinghua).
const search = pageSearch((p) => [p.name, p.zh, p.org, orgLabel(p.org, true)], (p) => [p.name, p.zh])
const orgSearch = pageSearch((o) => [o.name, orgLabel(o.name, true), o.people.map((p) => [p.name, p.zh])], (o) => [o.name, orgLabel(o.name, true)])
const passesFilters = (p) => (!prog.value || p.programs.includes(prog.value)) && (!org.value || p.org === org.value) &&
  (!props.topic || (p.xt || []).includes(props.topic))
const shown = computed(() => {
  const has = search.matcher(query.value)
  return search.titleFirst(people.value.filter((p) => passesFilters(p) && has(p)), query.value)
})
// Nothing found only because of the filters: how many the words alone find.
const narrowed = computed(() => prog.value || org.value || props.topic)
const looser = computed(() => (!shown.value.length && narrowed.value && query.value.trim() ? people.value.filter(search.matcher(query.value)).length : 0))
function dropFilters() { prog.value = ''; org.value = ''; emit('update:topic', '') }
const filtered = computed(() => prog.value || org.value || props.topic || query.value.trim())
// 按论文: the scholars the programme, institution and topic filters leave (the search is the list's own).
const allowed = computed(() => (prog.value || org.value || props.topic
  ? new Set(people.value.filter((p) => (!prog.value || p.programs.includes(prog.value)) && (!org.value || p.org === org.value) &&
    (!props.topic || (p.xt || []).includes(props.topic))).map((p) => p.id))
  : null))
// Cards come 36 at a time.
const STEP = 36
const limit = ref(STEP)
const visible = computed(() => shown.value.slice(0, limit.value))
// Institutions by number of scholars (of the current programme filter, before the institution filter).
const orgs = computed(() => {
  const n = new Map()
  for (const p of people.value) if (p.org && (!prog.value || p.programs.includes(prog.value))) {
    if (!n.has(p.org)) n.set(p.org, [])
    n.get(p.org).push(p)
  }
  return [...n.entries()].map(([name, list]) => ({ name, people: list })).sort((a, b) => b.people.length - a.people.length || a.name.localeCompare(b.name))
})
// A short list needs no filters beside it.
const showRail = computed(() => view.value === 'paper' || programmes.value.length > 0 || orgs.value.length > 5)
const orgRows = computed(() => orgSearch.titleFirst(orgs.value.filter(orgSearch.matcher(query.value)), query.value))

// The opened scholar and the papers fetched so far. Finance (or AI × finance) papers first, then newest.
const active = ref('')
const activePerson = computed(() => people.value.find((p) => p.id === active.value) || null)
const works = ref({})
const failedWorks = ref({})
async function loadWorks(p) {
  if (works.value[p.id]) return
  failedWorks.value = { ...failedWorks.value, [p.id]: false }
  try {
    const r = await fetch(withBase(`/library-data/scholars/${p.id}.json`))
    if (!r.ok) throw new Error(String(r.status))
    const list = await r.json()
    const key = (w) => (isCs.value ? w.x : w.f)
    works.value = { ...works.value, [p.id]: list.sort((a, b) => key(b) - key(a) || (b.d || '').localeCompare(a.d || '')) }
  } catch {
    failedWorks.value = { ...failedWorks.value, [p.id]: true }
  }
}
function retry(p) { const w = { ...works.value }; delete w[p.id]; works.value = w; loadWorks(p) }

const panel = ref(null)
let opener = null
async function openPerson(p, from) {
  if (active.value === p.id) return close()
  opener = from || null
  active.value = p.id
  const i = shown.value.findIndex((x) => x.id === p.id)
  if (i >= limit.value) limit.value = Math.ceil((i + 1) / STEP) * STEP
  loadWorks(p)
  await nextTick()
  panel.value?.focus({ preventScroll: true })
}
function close() {
  active.value = ''
  opener?.focus?.({ preventScroll: true })
  opener = null
}
const onKey = (e) => { if (!e.defaultPrevented && !auth.dialog && e.key === 'Escape' && active.value) close() }
// While the panel is open the page behind it does not scroll.
watch(() => Boolean(active.value), (on) => {
  if (typeof document !== 'undefined') document.documentElement.style.overflow = on ? 'hidden' : ''
})

function clear() { prog.value = ''; org.value = ''; query.value = ''; range.value = 'all'; emit('update:topic', '') }
function showOrg(name) { org.value = name; view.value = 'person'; query.value = '' }
function openFromOrg(o, p) { showOrg(o.name); openPerson(p) }

onMounted(async () => {
  const p = new URLSearchParams(location.search)
  prog.value = p.get('prog') || ''
  org.value = p.get('org') || ''
  view.value = ['org', 'paper'].includes(p.get('view')) ? p.get('view') : 'person'
  range.value = ['1y', '3y'].includes(p.get('range')) ? p.get('range') : 'all'
  paperScope.value = ['fin', 'ai', 'all'].includes(p.get('scope')) ? p.get('scope') : ''
  query.value = p.get('q') || ''
  if (isCs.value && p.get('topic')) emit('update:topic', p.get('topic'))
  window.addEventListener('keydown', onKey)
  try {
    const r = await fetch(withBase('/library-data/scholars.json'))
    if (!r.ok) throw new Error(String(r.status))
    data.value = await r.json()
  } catch {
    failed.value = true
    trackLoadError('scholars')
  }
  ready.value = true
  const person = p.get('person') && people.value.find((x) => x.id === p.get('person'))
  if (person) { if (view.value === 'org') view.value = 'person'; openPerson(person) }
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  document.documentElement.style.overflow = ''
})
// Switching between the two halves starts from a clean list.
watch(() => props.kind, () => { clear(); paperScope.value = ''; if (view.value === 'org') view.value = 'person'; active.value = '' })
watch([prog, org, query, () => props.kind, () => props.topic], () => { limit.value = STEP })
watch([prog, org, view, query, active, range, paperScope, () => props.kind, () => props.topic], () => {
  if (!ready.value) return
  const p = new URLSearchParams()
  if (isCs.value) p.set('kind', 'ai')
  if (isCs.value && props.topic) p.set('topic', props.topic)
  if (prog.value) p.set('prog', prog.value)
  if (org.value) p.set('org', org.value)
  if (view.value !== 'person') p.set('view', view.value)
  if (view.value === 'paper' && range.value !== 'all') p.set('range', range.value)
  if (view.value === 'paper' && paperScope.value) p.set('scope', paperScope.value)
  if (query.value.trim()) p.set('q', query.value.trim())
  if (active.value) p.set('person', active.value)
  const qs = p.toString()
  history.replaceState(history.state, '', `${location.pathname}${qs ? `?${qs}` : ''}${location.hash}`)
})
</script>

<template>
  <p v-if="!data" class="rc-empty">{{ failed ? t('resources.slMissing') : t('resources.slLoading') }}</p>
  <div v-else class="rc-layout" :class="{ 'sd-single': !showRail }">
    <aside v-if="showRail" class="rc-rail" :aria-label="t('resources.rcFilters')">
      <template v-if="view === 'paper'">
        <h2 class="rc-rail-h">{{ t('resources.slRangeLabel') }}</h2>
        <ul class="rc-opts">
          <li v-for="[id, name] in ranges" :key="id"><button type="button" :aria-pressed="range === id" @click="requireLogin('scholarFilter', () => { range = id })"><span>{{ name }}</span><span class="num">{{ paperCounts?.range[id] ?? '' }}</span></button></li>
        </ul>
        <h2 class="rc-rail-h">{{ t('resources.slPaperScope') }}</h2>
        <ul class="rc-opts">
          <li v-for="x in paperScopes" :key="x"><button type="button" :aria-pressed="(paperScope || paperOwn) === x" @click="requireLogin('scholarFilter', () => { paperScope = x === paperOwn ? '' : x })"><span>{{ scopeName(x) }}</span><span class="num">{{ paperCounts?.scope[x] ?? '' }}</span></button></li>
        </ul>
      </template>
      <template v-if="programmes.length">
        <h2 class="rc-rail-h">{{ t('resources.slProgramme') }}</h2>
        <ul class="rc-opts">
          <li><button type="button" :aria-pressed="!prog" @click="requireLogin('scholarFilter', () => { prog = '' })"><span>{{ t('resources.rcAll') }}</span><span class="num">{{ people.length }}</span></button></li>
          <li v-for="x in programmes" :key="x.id"><button type="button" :aria-pressed="prog === x.id" @click="requireLogin('scholarFilter', () => { prog = prog === x.id ? '' : x.id })"><span>{{ isZh ? x.zh : x.en }}</span><span class="num">{{ x.count }}</span></button></li>
        </ul>
      </template>
      <h2 class="rc-rail-h">{{ t('resources.slOrg') }}</h2>
      <ul class="rc-opts">
        <li v-for="(o, k) in orgs" v-show="allOrgs || k < ORGS_SHOWN || org === o.name" :key="o.name">
          <button type="button" :aria-pressed="org === o.name" @click="requireLogin('scholarFilter', () => { org = org === o.name ? '' : o.name })"><span>{{ orgLabel(o.name, isZh) }}</span><span class="num">{{ o.people.length }}</span></button>
        </li>
      </ul>
      <button v-if="orgs.length > ORGS_SHOWN" type="button" class="rc-more" @click="allOrgs = !allOrgs">
        {{ allOrgs ? t('resources.rcFewer') : t('resources.slOrgMore', { n: orgs.length - ORGS_SHOWN }) }}
      </button>
    </aside>

    <section ref="main" class="rc-main" :aria-label="t('resources.slListLabel')" :inert="!!activePerson || undefined">
      <LoginCut :target="main" :cut="directoryCut" :paused="!!activePerson" :title="t('auth.cutScholarsTitle')" :lead="t('auth.cutScholarsLead')" />
      <div class="rc-toolbar">
        <label class="rc-search">
          <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.5" /><path d="m13 13 4 4" /></svg>
          <input v-model="query" type="search" :data-results="shown.length" @focus="gateFocus('scholarFilter', $event)" :placeholder="t(view === 'paper' ? 'resources.slSearchPaper' : 'resources.slSearch')" :aria-label="t(view === 'paper' ? 'resources.slSearchPaper' : 'resources.slSearch')" />
        </label>
        <div class="rc-seg" role="group" :aria-label="t('resources.slView')">
          <button type="button" :aria-pressed="view === 'person'" @click="view = 'person'">{{ t('resources.slByPerson') }}</button>
          <button v-if="showRail" type="button" :aria-pressed="view === 'org'" @click="view = 'org'">{{ t('resources.slByOrg') }}</button>
          <button type="button" :aria-pressed="view === 'paper'" @click="view = 'paper'">{{ t('resources.slByPaper') }}</button>
        </div>
      </div>

      <ScholarPapers v-if="view === 'paper'" :preview-count="previewCount" :range="range" :scope="paperScope" :kind="kind" :people="people"
        :allowed="allowed" :query="query" @open-person="openPerson" @counts="paperCounts = $event" @clear="clear" />

      <template v-else-if="view === 'org'">
        <p class="rc-status" aria-live="polite">{{ t('resources.slOrgShowing', { n: orgRows.length }) }}</p>
        <ul class="sd-grid">
          <li v-for="(o, i) in orgRows" :inert="i >= previewCount || undefined" :key="o.name" class="sd-card sd-org">
            <button type="button" class="sd-org-name" @click="showOrg(o.name)"><SearchMark :text="orgLabel(o.name, isZh)" :q="query" /></button>
            <p class="sd-org-n">{{ t('resources.slOrgCount', { p: o.people.length }) }}</p>
            <p class="sd-chips">
              <button v-for="p in o.people.slice(0, 8)" :key="p.id" type="button" lang="en" @click="openFromOrg(o, p)">{{ p.name }}</button>
              <span v-if="o.people.length > 8" class="sd-more-n">{{ t('resources.slMorePrograms', { n: o.people.length - 8 }) }}</span>
            </p>
          </li>
        </ul>
      </template>

      <template v-else>
        <p class="rc-status" aria-live="polite">
          {{ t(isCs ? 'resources.slShowingCs' : 'resources.slShowing', { n: shown.length, total: people.length }) }}
          <button v-if="filtered" type="button" @click="clear">{{ t('resources.rcClear') }}</button>
        </p>
        <p v-if="!shown.length && looser" class="rc-empty">{{ t('resources.searchLooser', { n: looser }) }} <button type="button" class="rc-looser" @click="dropFilters">{{ t('resources.searchLooserShow') }}</button></p>
        <p v-else-if="!shown.length" class="rc-empty">{{ t('resources.slNone') }}</p>
        <ul class="sd-grid">
            <li v-for="(p, i) in visible" :inert="i >= previewCount || undefined" :key="p.id" class="sd-card" :class="{ 'is-active': active === p.id }">
              <button type="button" class="sd-open" :aria-expanded="active === p.id" aria-controls="sd-drawer" @click="openPerson(p, $event.currentTarget)">
                <span class="sd-name"><span lang="en"><SearchMark :text="p.name" :q="query" /></span><span v-if="p.zh" class="sd-zh"><SearchMark :text="p.zh" :q="query" /></span></span>
                <span class="sd-org-line"><SearchMark :text="orgLabel(p.org, isZh)" :q="query" /></span>
                <span class="sd-tags">
                  <span v-for="x in tagsOf(p).shown" :key="x">{{ x }}</span>
                  <span v-if="tagsOf(p).more" class="sd-more-n">{{ t('resources.slMorePrograms', { n: tagsOf(p).more }) }}</span>
                </span>
                <span class="sd-bar" aria-hidden="true"><i :style="{ inlineSize: `${share(p)}%` }"></i></span>
                <span class="sd-count">{{ t(isCs ? 'resources.slCountCs' : 'resources.slCount', { nf: isCs ? p.nx : p.nf, n: p.n }) }}</span>
              </button>
              <span class="sd-links">
                <ScholarLinks :person="p" />
              </span>
            </li>
        </ul>
        <button v-if="shown.length > limit && previewCount === Infinity" type="button" class="rc-more sd-more" @click="limit += STEP">
          {{ t('resources.slMoreScholars', { n: shown.length - limit }) }}
        </button>
      </template>
      <p class="rc-credit">{{ t(isCs ? 'resources.slFineCs' : 'resources.slFine') }}</p>
    </section>

    <div v-if="activePerson" class="sd-scrim" aria-hidden="true" @click="close"></div>
    <aside v-if="activePerson" id="sd-drawer" ref="panel" class="sd-drawer" role="dialog" aria-modal="true" :aria-label="activePerson.name" tabindex="-1">
      <ScholarWorks :person="activePerson" :works="works[activePerson.id] || null" :failed="!!failedWorks[activePerson.id]"
        :cs="isCs" :programs="progsOf(activePerson).map(progName)" @retry="retry(activePerson)" @close="close" />
    </aside>
  </div>
</template>

<style scoped>
.sd-single { grid-template-columns: minmax(0, 1fr); }

/* 卡片：细边框、小圆角，不用阴影；选中的一张边框换成墨绿 */
.sd-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 12px; margin-block-start: 8px; }
.sd-card { position: relative; display: flex; flex-direction: column; border: 1px solid var(--rule); border-radius: 8px; background: var(--bg); transition: border-color 100ms ease-out; }
.sd-card:hover { border-color: var(--control); }
.sd-card.is-active { border-color: var(--ink); }
.sd-open { display: grid; gap: 6px; flex: 1; padding: 14px 16px 10px; text-align: start; color: var(--ink); border-radius: 8px 8px 0 0; }
.sd-name { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 8px; font-size: 1rem; font-weight: 600; line-height: 1.35; }
.sd-open:hover .sd-name > span:first-child { text-decoration: underline; text-underline-offset: 3px; text-decoration-color: var(--control); }
.sd-zh { font-size: 0.875rem; font-weight: 500; color: var(--muted); }
.sd-org-line { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); font-size: 0.8125rem; }
.sd-tags { display: flex; gap: 4px; min-block-size: 22px; margin-block-start: 2px; overflow: hidden; }
.sd-tags > span { min-inline-size: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding: 1px 7px; border-radius: 6px; background: var(--surface); font-size: 0.75rem; line-height: 20px; color: var(--ink); }
.sd-tags > .sd-more-n, .sd-chips .sd-more-n { background: transparent; color: var(--muted); }
.sd-tags > .sd-more-n { flex: none; padding-inline: 2px; }
.sd-bar { display: block; block-size: 4px; margin-block-start: 6px; border-radius: 2px; background: var(--surface); overflow: hidden; }
.sd-bar i { display: block; block-size: 100%; border-radius: 2px; background: var(--ink); }
.sd-count { color: var(--muted); font-size: 0.75rem; font-variant-numeric: tabular-nums; }
.sd-links { display: flex; gap: 14px; padding: 8px 16px 12px; border-block-start: 1px solid var(--rule); font-size: 0.75rem; min-block-size: 36px; }
.sd-more { margin-block-start: 16px; }

/* 按机构 */
.sd-org { padding: 14px 16px; gap: 4px; }
.sd-org-name { padding: 0; font-weight: 600; text-align: start; color: var(--ink); }
.sd-org-name:hover { text-decoration: underline; text-underline-offset: 3px; }
.sd-org-n { color: var(--muted); font-size: 0.8125rem; }
.sd-chips { display: flex; flex-wrap: wrap; gap: 4px; margin-block-start: 6px; }
.sd-chips button { padding: 1px 7px; border-radius: 6px; background: var(--surface); font-size: 0.75rem; line-height: 20px; color: var(--ink); }
.sd-chips button:hover { background: var(--control); }

/* 学者论文：右侧抽屉，手机上占满全屏 */
.sd-scrim { position: fixed; inset: 0; z-index: 90; background: color-mix(in srgb, var(--ink) 28%, transparent); animation: sd-fade 140ms ease-out; }
.sd-drawer { position: fixed; z-index: 91; inset-block: 0; inset-inline-end: 0; inline-size: min(560px, 100vw); overflow-y: auto; padding: 24px 28px 40px; background: var(--bg); border-inline-start: 1px solid var(--rule); outline: none; animation: sd-in 180ms ease-out; }
@keyframes sd-in { from { translate: 24px 0; opacity: 0; } to { translate: 0 0; opacity: 1; } }
@keyframes sd-fade { from { opacity: 0; } to { opacity: 1; } }
@media (prefers-reduced-motion: reduce) { .sd-drawer, .sd-scrim { animation: none; } }
@media (max-width: 640px) {
  .sd-drawer { inline-size: 100vw; padding: 18px 18px 96px; border: 0; }
}
</style>
