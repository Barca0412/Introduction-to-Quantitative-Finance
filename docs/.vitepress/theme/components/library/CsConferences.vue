<script setup>
// 资料库 → 会议论文 → 计算机会议 · 金融相关 (/library/conferences?kind=cs): the finance papers of
// 14 computer-science conferences, each marked for whether it uses AI (scripts/research/release.py,
// copied to /library-data/cs-conferences.json by gen_library.mjs and fetched here). Filters by
// conference, year, track and the AI mark live in the address (?kind=cs&venue=&year=&track=&ai=&q=).
// A title opens the paper's page on this site when it has one (`radar`, or `p` written by
// gen_library.mjs), else the source.
import { computed, onMounted, ref, watch } from 'vue'
import { withBase } from 'vitepress'
import { useI18n } from '../../i18n/index.js'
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

const norm = (s) => String(s).toLowerCase().replace(/\s+/g, '')
const shown = computed(() => {
  const q = norm(query.value)
  return rows.value.filter((r) =>
    (!venue.value || r.venue === venue.value) && (!year.value || r.year === year.value) &&
    (!track.value || r.track === track.value) && (!ai.value || r.ai === ai.value) &&
    (!q || norm(`${r.t} ${r.a.join(' ')}`).includes(q)))
})
const filtered = computed(() => venue.value || year.value || track.value || ai.value || query.value.trim())
// Newest year first; within a year, by conference.
const sections = computed(() => {
  const byYear = new Map()
  for (const r of shown.value) {
    if (!byYear.has(r.year)) byYear.set(r.year, [])
    byYear.get(r.year).push(r)
  }
  return [...byYear.entries()].sort((a, b) => b[0] - a[0])
    .map(([y, list]) => ({ year: y, rows: list.sort((a, b) => venueName(a.venue).localeCompare(venueName(b.venue)) || a.t.localeCompare(b.t)) }))
})
const LIMIT = 60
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
  <div v-else class="rc-layout">
    <aside class="rc-rail" :aria-label="t('resources.rcFilters')">
      <h2 class="rc-rail-h">{{ t('resources.ccAi') }}</h2>
      <ul class="rc-opts">
        <li v-for="[k, n] in marks" :key="k"><button type="button" :aria-pressed="ai === k" @click="ai = ai === k ? '' : k"><span><span class="cc-mark" :class="`cc-${k}`" aria-hidden="true"></span>{{ t(`resources.ccAi_${k}`) }}</span><span class="num">{{ n }}</span></button></li>
      </ul>
      <h2 class="rc-rail-h">{{ t('resources.ccVenue') }}</h2>
      <ul class="rc-opts">
        <li><button type="button" :aria-pressed="!venue" @click="venue = ''"><span>{{ t('resources.rcAll') }}</span><span class="num">{{ rows.length }}</span></button></li>
        <li v-for="[k, n] in venues" :key="k"><button type="button" :aria-pressed="venue === k" @click="venue = venue === k ? '' : k"><span lang="en">{{ venueName(k) }}</span><span class="num">{{ n }}</span></button></li>
      </ul>
      <h2 class="rc-rail-h">{{ t('resources.ccYear') }}</h2>
      <ul class="rc-opts">
        <li v-for="[k, n] in years" :key="k"><button type="button" :aria-pressed="year === k" @click="year = year === k ? 0 : k"><span>{{ k }}</span><span class="num">{{ n }}</span></button></li>
      </ul>
      <h2 class="rc-rail-h">{{ t('resources.ccTrack') }}</h2>
      <ul class="rc-opts">
        <li v-for="[k, n] in tracks" :key="k"><button type="button" :aria-pressed="track === k" @click="track = track === k ? '' : k"><span>{{ t(`resources.ccTrack_${k}`) }}</span><span class="num">{{ n }}</span></button></li>
      </ul>
    </aside>

    <section class="rc-main" :aria-label="t('resources.ccListLabel')">
      <div class="rc-toolbar">
        <label class="rc-search">
          <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.5" /><path d="m13 13 4 4" /></svg>
          <input v-model="query" type="search" :placeholder="t('resources.ccSearch')" :aria-label="t('resources.ccSearch')" />
        </label>
      </div>
      <p class="rc-status" aria-live="polite">
        {{ t('resources.ccShowing', { n: shown.length, total: rows.length }) }}
        <button v-if="filtered" type="button" @click="clear">{{ t('resources.rcClear') }}</button>
      </p>
      <p v-if="!shown.length" class="rc-empty">{{ t('resources.ccNone') }}</p>

      <section v-for="s in sections" :key="s.year" class="rc-group">
        <header class="rc-group-head"><h2>{{ s.year }}</h2><span class="rc-group-n num">{{ s.rows.length }}</span></header>
        <ol class="rc-list">
          <li v-for="r in (more[s.year] ? s.rows : s.rows.slice(0, LIMIT))" :key="r.id" class="rc-row cc-row">
            <span class="rc-date" lang="en">{{ venueName(r.venue) }}</span>
            <div class="rc-body">
              <div class="ol-tags">
                <span :class="{ 'ol-ai': r.ai === 'yes' }">{{ t(`resources.ccAi_${r.ai}`) }}</span>
                <span v-if="r.track !== 'main'">{{ t(`resources.ccTrack_${r.track}`) }}</span>
              </div>
              <a v-if="pageHref(r)" class="rc-title" :href="pageHref(r)" lang="en">{{ r.t }}</a>
              <a v-else class="rc-title" :href="r.u" target="_blank" rel="noopener" lang="en">{{ r.t }}</a>
              <p class="rc-meta"><span lang="en">{{ authors(r.a) }}</span><span v-if="r.checked">{{ t('resources.ccChecked', { d: r.checked }) }}</span></p>
            </div>
            <span class="rc-acts">
              <a v-if="r.radar" class="rc-pdf" :href="radarHref(r)">{{ t('resources.ccRadar') }}</a>
              <a v-else-if="r.p" class="rc-pdf" :href="pageHref(r)">{{ t('resources.ccPage') }}</a>
              <a class="rc-pdf" :href="r.u" target="_blank" rel="noopener">{{ t('resources.ccOriginal') }}</a>
            </span>
          </li>
        </ol>
        <button v-if="!more[s.year] && s.rows.length > LIMIT" type="button" class="rc-more cc-more" @click="more = { ...more, [s.year]: true }">{{ t('resources.slMoreWorks', { n: s.rows.length - LIMIT }) }}</button>
      </section>
      <p class="rc-credit">{{ t('resources.ccFine') }}</p>
    </section>
  </div>
</template>

<style scoped>
.cc-row { grid-template-columns: 6.5em minmax(0, 1fr) auto; }
.cc-mark { display: inline-block; inline-size: 8px; block-size: 8px; margin-inline-end: 8px; border-radius: 50%; border: 1.5px solid currentColor; vertical-align: 1px; }
.cc-yes { background: var(--accent); border-color: var(--ink); }
.cc-pending { border-style: dashed; }
.cc-more { margin-block-start: 10px; }
@media (max-width: 640px) { .cc-row { grid-template-columns: minmax(0, 1fr); } }
</style>
