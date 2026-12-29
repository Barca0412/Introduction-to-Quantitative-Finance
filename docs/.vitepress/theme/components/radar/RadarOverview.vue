<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from '../../i18n/index.js'
import { withBase } from 'vitepress'
import { loadManifest, loadStats, loadTaxonomy, loadAggregate, loadGroupPapers, loadPaperDetail, loadGroupVectors, scoreAgainst, vectorFor, hydratePaper, taxonomyFrom } from '../../radarData.js'
import { data as snapshot } from '../../radarSnapshot.data.js'
import { data as initial } from '../../radarOverview.data.js'
import { paperSitePath } from './paperLinks.mjs'
import RadarLoadState from './RadarLoadState.vue'
import RadarEntityLink from './RadarEntityLink.vue'
import { label as labelIn, shortLabel as shortLabelIn, listUrl as listUrlIn, monthDay, dateRange as dateRangeIn, weekStart, weekday as weekdayIn } from './sectionData.js'

const { t, link, fmt, code, isZh } = useI18n()
// The intro wraps only at full-width commas and full stops (12-27), so a line never ends inside a word.
const phrases = (key) => t(key).split(/(?<=[，。])/)
// The sectionData helpers in this page's language.
const label = (tax, group, id) => labelIn(tax, group, id, code.value)
const shortLabel = (tax, group, id) => shortLabelIn(tax, group, id, code.value)
const listUrl = (params, paperId) => listUrlIn(params, paperId, code.value)
const dateRange = (from, until) => dateRangeIn(from, until, code.value)
const weekday = (date) => weekdayIn(date, code.value)
const dayDate = (date) => (isZh.value ? monthDay(date) : fmt.monthDay(date))
// A summary in this page's language, or nothing: never the Chinese one on other pages.
const tldr = (paper) => (isZh.value ? paper.tldr_zh : paper.tldr_en) || ''
const instName = (row) => (isZh.value ? row.name : row.name_en || row.name)
// Other languages: one line instead of four when the paper has no key points in that language yet.
const hasPoints = computed(() => isZh.value || Boolean(featured.value?.detail?.points_en))
const point = (detail, key) => (isZh.value ? detail?.points?.[key] : detail?.points_en?.[key]) || t('overview.pointMissing')

// The build and SPA navigation use the same compact, bilingual overview.
const hydrate = record => hydratePaper(record, 'recent')
const manifest = ref(snapshot ? { latest_published_date: snapshot.latest } : null)
const stats = ref(initial?.stats || null)
const overview = ref(initial?.overview || null)
const taxonomy = ref(snapshot ? taxonomyFrom(snapshot.taxonomy, code.value) : null)
const papers = ref((initial?.papers || snapshot?.papers || []).map(hydrate))
const paperHref = (paper) => withBase(paperSitePath(paper.id, code.value))
const featured = ref(initial ? { ...hydrate(initial.featured), detail: initial.points } : null)
const similar = ref((initial?.similar || []).map(hydrate))
const loading = ref(!initial), error = ref(''), selectedDay = ref(''), extraError = ref('')
const carousel = ref(null), mode = ref('sem'), query = ref('')
const latest = computed(() => manifest.value?.latest_published_date || '')
// This week's core papers; early in a week that has none yet, the most recent week that has some.
const coreWeek = computed(() => {
  const thisWeek = weekStart(latest.value)
  const newest = papers.value.filter((p) => p.relevance === 3).map((p) => p.published_date).sort().at(-1) || ''
  return newest && newest < thisWeek ? weekStart(newest) : thisWeek
})
const isThisWeek = computed(() => coreWeek.value === weekStart(latest.value))
const cores = computed(() => papers.value.filter((p) => p.relevance === 3 && p.published_date >= coreWeek.value && weekStart(p.published_date) === coreWeek.value))
const days = computed(() => [...new Set(cores.value.map((p) => p.published_date))].sort().reverse())
const dayPapers = computed(() => cores.value.filter((p) => p.published_date === selectedDay.value))
const grid = computed(() => stats.value?.facets?.grid || { rows: [], cols: [], cells: [] })
const gridMax = computed(() => Math.max(1, ...grid.value.cells.flat()))
const instDomains = computed(() => (overview.value?.domains || []).filter((_,index) => overview.value.institutions.some((row) => (row.cells || row.domain_counts || [])[index] > 0)))
const instCount = (row, domain) => (row.cells || [])[overview.value?.domains?.indexOf(domain)] || row.domain_counts?.[domain] || 0
const instMax = computed(() => Math.max(1, ...(overview.value?.institutions || []).flatMap((row) => instDomains.value.map((domain) => instCount(row,domain)))))
const uniqueInstMaximum = computed(() => (overview.value?.institutions || []).flatMap((row) => instDomains.value.map((domain) => instCount(row,domain))).filter((n) => n === instMax.value).length === 1)
if (!selectedDay.value) selectedDay.value = days.value[0] || ''
const pointLabels = computed(() => [['problem',t('overview.pointProblem')],['method',t('overview.pointMethod')],['result',t('overview.pointResult')],['limitation',t('overview.pointLimitation')]])
const ideas = computed(() => [t('overview.idea1'),t('overview.idea2'),t('overview.idea3'),t('overview.idea4')])

let disposed = false
onBeforeUnmount(() => { disposed = true })
const loadingExtras = ref(false)
async function load() {
  loading.value=true; error.value=''; extraError.value=''; similar.value=[]
  try {
    const [m,s,tax,l,p] = await Promise.all([loadManifest(),loadStats(),loadTaxonomy(code.value),loadAggregate('leaders'),loadGroupPapers('recent')])
    if (disposed) return
    manifest.value=m;stats.value=s;taxonomy.value=tax;overview.value=l?.overview || null;papers.value=p
    if (!days.value.includes(selectedDay.value)) selectedDay.value=days.value[0] || ''
    // Do not gate the dashboard, grid or search box on the two detail panels.
    loading.value = false
    featured.value=cores.value[0] || p.find((paper) => paper.relevance === 3) || p[0] || null
    if(featured.value) {
      loadingExtras.value = true
      try {
        await loadPaperDetail(featured.value)
        if (disposed) return
        featured.value={...featured.value}
        const vectors=await loadGroupVectors('recent'), vector=vectorFor(featured.value.id,[vectors])
        if(vector){const scores=scoreAgainst(vector,[vectors]);similar.value=p.filter((paper)=>paper.id!==featured.value.id && Number.isFinite(scores[paper.id])).sort((a,b)=>scores[b.id]-scores[a.id]).slice(0,5)}
      } catch { extraError.value=t('overview.detailFailed') }
      finally { loadingExtras.value = false }
    }
  } catch(e) { error.value=e.message || t('overview.retryLater') }
  finally { loading.value=false }
}
async function moveDay(event) {
  const direction=['ArrowRight','ArrowDown'].includes(event.key)?1:['ArrowLeft','ArrowUp'].includes(event.key)?-1:0
  if(!direction || !days.value.length)return
  const tablist=event.currentTarget
  event.preventDefault();const index=(days.value.indexOf(selectedDay.value)+direction+days.value.length)%days.value.length
  selectedDay.value=days.value[index];await nextTick();tablist.querySelector('[aria-selected="true"]')?.focus()
}
function slide(direction) {
  const row=carousel.value;if(!row)return
  const items=[...row.children], first=items[0]?.offsetLeft || 0, lefts=items.map((item)=>item.offsetLeft-first)
  const next=direction>0?lefts.find((left)=>left>row.scrollLeft+4):lefts.filter((left)=>left<row.scrollLeft-4).at(-1)
  row.scrollTo({left:next ?? (direction>0?row.scrollWidth:0),behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'})
}
onMounted(async () => {
  // RadarNav shares this request. Keep a usable snapshot if offline, and
  // refresh from the existing loaders if a deployment happened mid-session.
  if (initial) {
    const current = await loadManifest().catch(() => null)
    if (!current || current.generated_at === initial.generated) return
  }
  if (!disposed) await load()
})
</script>

<template>
  <div class="radar-overview" :class="{latin:!isZh}">
    <section class="page hero" aria-labelledby="radar-hero">
      <div class="hero-text"><h1 id="radar-hero"><span>{{ t('overview.heroTitle1') }}</span><span>{{ t('overview.heroTitle2') }}</span></h1><p class="hero-name">FinPaperRadar</p><p class="hero-lead m-long"><span v-for="(part, i) in phrases('overview.heroLead')" :key="i" class="lead-part">{{ part }}</span></p><p class="hero-lead m-short"><span v-for="(part, i) in phrases('overview.heroLeadShort')" :key="i" class="lead-part">{{ part }}</span></p><p v-if="snapshot" class="hero-stats">{{ t('paperPage.heroStats', { n: manifest?.total_papers ?? snapshot.total, core: stats?.summary?.core_papers ?? snapshot.core, date: dayDate(latest) }) }}</p><a class="btn btn-accent" :href="link('/arxiv/papers')">{{ t('overview.openList') }}</a><p v-if="t('overview.weeklyLink')" class="hero-weekly"><a class="text-link" :href="link('/arxiv/weekly/')">{{ t('overview.weeklyLink') }}</a></p></div>
      <section class="dash" aria-labelledby="inst-grid-title"><h2 id="inst-grid-title">{{ t('overview.instTitle') }}</h2><RadarLoadState :loading="loading && !overview" :error="error" @retry="load" />
        <template v-if="overview && !error"><div class="dash-grid"><table class="mx mx-inst"><thead><tr><th scope="col"><span class="sr-only">{{ t('overview.instHeader') }}</span></th><th v-for="domain in instDomains" :key="domain" class="mx-task" scope="col"><span>{{ shortLabel(taxonomy,'finance_domains',domain) }}</span></th><th class="mx-total" scope="col">{{ t('overview.papersHeader') }}</th></tr></thead><tbody><tr v-for="row in overview.institutions" :key="row.id"><th class="mx-domain" scope="row"><RadarEntityLink :item="{...row,name:instName(row)}" /></th><td v-for="domain in instDomains" :key="domain" class="mx-cell" :data-top="uniqueInstMaximum && instCount(row,domain) === instMax ? 'true' : null"><span v-if="instCount(row,domain)" class="mx-dot" :style="{'--r':instCount(row,domain)/instMax}" :title="t('overview.pairCount',{a:instName(row),b:label(taxonomy,'finance_domains',domain),n:instCount(row,domain)})">{{ instCount(row,domain) }}</span><span v-else class="mx-zero" :aria-label="t('overview.zeroPapers')" /></td><td class="mx-total num">{{ row.n }}</td></tr></tbody></table></div><p class="dash-note">{{ t('overview.instNote',{range:dateRange(overview.since, overview.until || latest),papers:overview.papers ?? overview.n}) }} <a class="text-link" :href="link('/arxiv/people')">{{ t('overview.allPeople') }}</a></p></template>
        <p v-else-if="!loading && !error" class="dash-note">{{ t('overview.instEmpty') }}</p>
      </section>
    </section>
    <section v-if="days.length || !loading" class="page agenda" aria-labelledby="agenda-title"><div class="sec-head"><h2 id="agenda-title">{{ isThisWeek ? t('overview.coreTitle') : t('overview.coreTitleWeekOf', { date: dayDate(coreWeek) }) }}</h2><a class="text-link" :href="isThisWeek ? listUrl({range:'week'}) : listUrl({range:'week',date:coreWeek})">{{ isThisWeek ? t('overview.weekAll') : t('overview.weekAllOf') }}</a></div><div class="agenda-body"><div class="day-tabs" role="tablist" :aria-label="t('overview.byDay')" @keydown="moveDay"><button v-for="day in days" :id="`day-${day}`" :key="day" type="button" role="tab" class="day-tab" :aria-selected="selectedDay===day" :tabindex="selectedDay===day?0:-1" aria-controls="core-paper-list" @click="selectedDay=day"><span class="day-tab-name">{{ weekday(day) }}</span><span class="day-tab-date num">{{ t('overview.dayCount',{date:dayDate(day),n:cores.filter((p)=>p.published_date===day).length}) }}</span></button></div><ul id="core-paper-list" class="bands" role="tabpanel" :aria-labelledby="selectedDay?`day-${selectedDay}`:undefined" aria-live="polite"><li v-for="paper in dayPapers" :key="paper.id" class="band"><a :href="paperHref(paper)"><span class="band-lead">{{ shortLabel(taxonomy,'finance_domains',paper.finance_domains[0]) }}</span><span class="band-main"><span class="band-title" lang="en">{{ paper.title }}</span><span v-if="tldr(paper)" class="band-note">{{ tldr(paper) }}</span></span><span class="band-end">{{ paper.task_types.map((id)=>shortLabel(taxonomy,'task_types',id)).join(' · ') }}<template v-if="paper.venue"> · {{ paper.venue.name }}</template><template v-if="paper.has_code"> · {{ t('overview.hasCode') }}</template></span></a></li><li v-if="!dayPapers.length" class="empty">{{ t('overview.noCore') }}</li></ul></div></section>
    <template v-if="!loading && !error">
      <section class="lit" aria-labelledby="grid-title"><div class="page sec-head"><h2 id="grid-title">{{ t('overview.gridTitle') }}</h2><span class="lit-nav"><button type="button" data-lit="-1" :aria-label="t('overview.prevPanel')" @click="slide(-1)"/><button type="button" data-lit="1" :aria-label="t('overview.nextPanel')" @click="slide(1)"/></span></div><div ref="carousel" class="lit-row" tabindex="0" :aria-label="t('overview.carouselLabel')">
        <figure class="lit-item lit-grid"><div class="lit-panel"><table class="mx"><thead><tr><th class="mx-corner" scope="col">{{ t('overview.gridCorner') }}</th><th v-for="task in grid.cols" :key="task" class="mx-task" scope="col"><span>{{ label(taxonomy,'task_types',task) }}</span></th><th class="mx-total" scope="col">{{ t('overview.total') }}</th></tr></thead><tbody><tr v-for="(domain,i) in grid.rows" :key="domain"><th class="mx-domain" scope="row">{{ label(taxonomy,'finance_domains',domain) }}</th><td v-for="(task,j) in grid.cols" :key="task" class="mx-cell" :data-top="grid.cells[i][j]===gridMax?'true':null"><a v-if="grid.cells[i][j]" :href="listUrl({range:'all',domain,task})" :style="{'--r':grid.cells[i][j]/gridMax}" :aria-label="t('overview.pairCount',{a:label(taxonomy,'finance_domains',domain),b:label(taxonomy,'task_types',task),n:grid.cells[i][j]})">{{ grid.cells[i][j] }}</a><span v-else class="mx-zero" :aria-label="t('overview.zeroPapers')"/></td><td class="mx-total num">{{ stats.facets.dims.finance_domains.total[domain] || 0 }}</td></tr><tr class="mx-foot"><th scope="row" class="mx-domain">{{ t('overview.total') }}</th><td v-for="task in grid.cols" :key="task" class="mx-total num">{{ stats.facets.dims.task_types.total[task] || 0 }}</td><td class="mx-total num">{{ stats.summary.total_papers }}</td></tr></tbody></table></div><figcaption><b>{{ t('overview.gridCaptionLead') }}</b>{{ t('overview.gridCaptionBefore') }}<span class="num">{{ stats.summary.total_papers }}</span>{{ t('overview.gridCaptionAfter') }}</figcaption></figure>
        <figure class="lit-item"><div class="lit-panel"><template v-if="featured"><a class="frag-title" :href="paperHref(featured)" lang="en">{{ featured.title }}</a><p v-if="loadingExtras && !featured.detail">{{ t('site.loadingPage') }}</p><dl v-else-if="hasPoints" class="points"><div v-for="[key,name] in pointLabels" :key="key" class="point"><dt>{{ name }}</dt><dd>{{ point(featured.detail,key) }}</dd></div></dl><p v-else class="no-points">{{ t('overview.pointsMissing') }}</p></template><p v-else>{{ t('overview.noPapers') }}</p><p v-if="extraError">{{ extraError }}</p></div><figcaption><b>{{ t('overview.pointsCaptionLead') }}</b>{{ t('overview.pointsCaption') }}</figcaption></figure>
        <figure class="lit-item"><div class="lit-panel"><ul class="similar"><li v-for="paper in similar" :key="paper.id"><a :href="paperHref(paper)"><span class="sim-title" lang="en">{{ paper.title }}</span><span v-if="tldr(paper)" class="sim-tldr">{{ tldr(paper) }}</span></a></li></ul><p v-if="loadingExtras">{{ t('site.loadingPage') }}</p><p v-else-if="!similar.length">{{ t('overview.similarEmpty') }}</p></div><figcaption><b>{{ t('overview.similarCaptionLead') }}</b>{{ t('overview.similarCaption') }}</figcaption></figure>
      </div></section>
      <section class="page find" aria-labelledby="find-title"><h2 id="find-title"><label for="radar-find">{{ t('overview.findTitle') }}</label></h2><form class="find-ui" :action="link('/arxiv/papers')" method="get"><input type="hidden" name="range" value="all"><input type="hidden" name="mode" :value="mode"><div class="find-row"><input id="radar-find" v-model="query" class="find-q" type="text" name="q" :placeholder="mode==='sem'?t('overview.placeholderSem'):t('overview.placeholderKw')" autocomplete="off"><button class="btn btn-ink" type="submit">{{ t('overview.findSubmit') }}</button></div><div class="find-opts"><span class="seg" role="group" :aria-label="t('overview.findMode')"><button type="button" :aria-pressed="mode==='sem'" @click="mode='sem'">{{ t('overview.modeSem') }}</button><button type="button" :aria-pressed="mode==='kw'" @click="mode='kw'">{{ t('overview.modeKw') }}</button></span><span class="find-try"><a v-for="idea in ideas" :key="idea" class="try" :href="listUrl({range:'all',mode,q:idea})">{{ idea }}</a></span></div></form></section>
    </template>
  </div>
</template>
<style scoped src="./visuals.css"></style>
<style scoped src="./overview.css"></style>
<style scoped>
.bands {list-style:none;padding:0;margin:0}.hero h1 {margin:0}.hero p{margin-bottom:0}.empty{padding:20px;color:var(--muted)}.sr-only{position:absolute;width:1px;height:1px;padding:0;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap}.radar-overview{--hover:color-mix(in srgb,var(--surface) 70%,var(--bg));--press:color-mix(in srgb,var(--surface) 88%,var(--ink))}.mx-inst .mx-cell[data-top="true"] .mx-dot{background:var(--accent);color:var(--accent-ink)}.mx-inst .mx-cell:not([data-top="true"]) .mx-dot{background:var(--ink);color:var(--bg)}.mx-inst :deep(a){text-decoration:underline;text-decoration-color:var(--control);text-underline-offset:4px}@media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important;scroll-behavior:auto!important}}
/* Latin-script pages: longer institution and domain names; keep the hero grid inside its 5 columns */
.latin .mx-inst{--cell:32px;--dot:30px}.latin .mx-inst .mx-domain{white-space:normal;min-inline-size:8em;line-height:1.3;padding-block:4px}.latin .mx-inst .mx-task span{letter-spacing:0}.no-points{margin-block-start:16px;color:var(--muted)}.hero-stats{margin-block-start:12px;color:var(--muted)}.hero-weekly{margin-block-start:14px}
.latin .band-lead{white-space:normal;line-height:20px;padding-block-start:2px}@media(min-width:861px){.latin .band a{grid-template-columns:9em minmax(0,1fr) minmax(0,15em)}}
</style>
