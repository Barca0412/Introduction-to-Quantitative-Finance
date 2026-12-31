<script setup>
import SearchMark from '../SearchMark.vue'
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import { withBase } from 'vitepress'
import { loadManifest, loadTaxonomy, loadGroupPapers, loadPapersByIds, loadPaperDetail, loadStudyBrief,
  loadGroupVectors, scoreAgainst, vectorFor, hydratePaper, taxonomyFrom } from '../../radarData.js'
import { data as snapshot } from '../../radarSnapshot.data.js'
import { paperReaderPath, paperSitePath } from './paperLinks.mjs'
import { FACETS, facetTitle, facetLabel, facetVocabulary, publication, entityPath, values, initialState, stateQuery,
  dateSpan, utc, iso, matches, orderPapers, matrixCounts } from './paperFilters.mjs'
import { useI18n } from '../../i18n/index.js'
import { orgLabel } from '../../orgNames.mjs'
import { createSemanticClient, SEARCH_MODEL, SEARCH_DIMENSION } from './semanticClient.js'
import { auth, loadAuth, signedIn } from '../../auth.js'
import { track, trackLoadError } from '../../analytics.js'
import LoginCover from '../auth/LoginCover.vue'
import './papers.css'

const { t, link, fmt, code, isZh } = useI18n()

// 登录墙样稿（用户 12-27 定）：没登录打开论文列表，列表照常显示在后面，从雷达标签页下面盖一层半透明毛玻璃，
// 正中是登录表单（LoginCover）；标题和雷达标签页露在外面还能点。单篇论文页不锁。
const listTitle = ref(null)
const toolbar = ref(null) // 没登录时工具栏也露出来（看得到怎么搜、怎么筛），遮罩从它下沿盖起
const locked = computed(() => auth.ready && !signedIn.value)

const manifest = shallowRef(null)
const taxonomy = shallowRef(null)
const papers = shallowRef([])
const state = reactive(initialState('', snapshot?.latest || ''))
const ready = ref(false)
const mounted = ref(false)
const loading = ref(true)
const loadError = ref('')
watch(loadError, (error) => { if (error) trackLoadError('radar-papers') })
const shown = ref(60)
const filtersOpen = ref(false)
const filterPanel = ref(null)
const filterTrigger = ref(null)
const drawer = ref(null)
const closeButton = ref(null)
const selected = shallowRef(null)
const detailLoading = ref(false)
const detailError = ref('')
// What was read from the full text (scripts/site/arxiv_study_brief.mjs): only what the abstract's points do not say.
const studyBrief = shallowRef(null)
const similarPapers = shallowRef([])
const similarLoading = ref(false)
const similarError = ref('')
const semanticStatus = ref('idle')
const semanticError = ref('')
const semanticScores = shallowRef(null)
const semanticQuery = ref('')
const client = createSemanticClient()
const groups = new Map()
let rangeRequest = 0, searchRequest = 0, detailRequest = 0, locationRequest = 0, searchTimer
let applyingLocation = false
let previousFocus, filterFocus, savedOverflow = '', disposed = false

const coverLead = computed(() => {
  const total = manifest.value?.total_papers ?? snapshot?.total ?? 0
  const stats = snapshot?.officialConferences
  const current = !manifest.value || snapshot?.version === manifest.value.generated_at
  return t('auth.coverPapersLead', {
    n: fmt.number(total),
    verified: current && stats?.count ? t('auth.officialConferences', { n: fmt.number(stats.count), venues: stats.venues }) : '',
  })
})
const latest = computed(() => manifest.value?.latest_published_date || snapshot?.latest || '')
// Until the data loads (and in the HTML itself): the newest papers as of the build.
const snapshotPapers = (snapshot?.papers || []).map((record) => hydratePaper(record, 'recent'))
const snapshotTaxonomy = computed(() => (snapshot ? taxonomyFrom(snapshot.taxonomy, code.value) : null))
const span = computed(() => dateSpan(state.range, state.anchor, latest.value))
const scores = computed(() => state.mode === 'sem' && state.query.trim() === semanticQuery.value ? semanticScores.value : null)
const filtered = computed(() => orderPapers(papers.value.filter((paper) => matches(paper, state, span.value, { scores: scores.value, code: code.value })), state.sort, scores.value))
const visible = computed(() => filtered.value.slice(0, shown.value))
// A keyword search in a narrower range: how many papers of all dates match, once the history has loaded.
const ALL_DATES = ['0000-01-01', '9999-12-31']
const historyLoaded = ref(false)
const searchingNarrow = computed(() => state.mode === 'kw' && Boolean(state.query.trim()) && state.range !== 'all')
const allDatesCount = computed(() => (searchingNarrow.value && historyLoaded.value
  ? papers.value.filter((paper) => matches(paper, state, ALL_DATES, { code: code.value })).length : 0))
const coreCount = computed(() => filtered.value.filter((paper) => paper.relevance === 3).length)
const activeCount = computed(() => Object.values(state.facets).reduce((total, ids) => total + ids.length, 0) + Number(state.core) + Number(state.code))
const chips = computed(() => Object.entries(state.facets).flatMap(([group, ids]) => ids.map((id) => ({ group, id, label: label(group, id, true) }))))
const rangePapers = computed(() => papers.value.filter((paper) => paper.published_date >= span.value[0] && paper.published_date <= span.value[1]))
const matrix = computed(() => matrixCounts(rangePapers.value))
const domains = computed(() => vocabulary('domain'))
const tasks = computed(() => vocabulary('task'))
const drawerAuthors = computed(() => selected.value?.detail?.authors || selected.value?.authors || [])
const drawerInstitutions = computed(() => selected.value?.detail?.institutions || [])
const pointFields = computed(() => ['problem', 'method', 'result', 'limitation'].map((key) => [key, t(`papers.point.${key}`)]))
const ranges = computed(() => [['day', t('papers.rangeDay')], ['week', t('papers.rangeWeek')], ['month', t('papers.rangeMonth')], ['all', t('papers.rangeAllShort')]])
const sideGroups = ['pub', 'discipline', 'method', 'type', 'market']
// Other languages show only their own text (English fields), never the Chinese.
const pointData = computed(() => (isZh.value ? selected.value?.detail?.points : selected.value?.detail?.points_en) || {})
const hasPoints = computed(() => Object.values(pointData.value).some(Boolean))
// The first repository (else the first model or dataset) as a button next to the PDF.
const studyRows = computed(() => {
  const b = studyBrief.value
  if (!b) return []
  const sep = isZh.value ? '、' : ', '
  const list = (part) => (part.n > part.names.length ? t('papers.studyNames', { names: part.names.join(sep), n: part.n }) : part.names.join(sep))
  const rows = []
  if (b.ex?.names.length) rows.push([t('papers.studyExisting'), list(b.ex)])
  if (b.own?.names.length) rows.push([t('papers.studyOwn'), list(b.own) + (b.sy ? (isZh.value ? '，' : ', ') + t('papers.studySyntheticMore', { n: b.sy }) : '')])
  else if (b.sy) rows.push([t('papers.studySynthetic'), t('papers.studySyntheticN', { n: b.sy })])
  if (b.f && (isZh.value ? b.f.zh : b.f.en)) rows.push([t('papers.studyFinding'), isZh.value ? b.f.zh : b.f.en])
  else if (b.s) rows.push([t('papers.studyBest'), t('papers.studyBestText', b.s)])
  else if (b.r) rows.push([t('papers.studyResult'), t('papers.studyResultText', b.r)])
  const compare = [b.nb && t('papers.studyBaselines', { n: b.nb }), b.nm && t('papers.studyMetrics', { n: b.nm })].filter(Boolean)
  if (compare.length) rows.push([t('papers.studyCompare'), compare.join(sep)])
  if (b.bt) rows.push([t('papers.studyBacktest'), t('papers.studyBacktestText', { a: b.bt[0], n: b.bt[1] })])
  // The radar's own code links already show under the actions and in the classification.
  if (!selected.value?.code_links?.length) rows.push([t('papers.studyCode'), b.code || t('papers.studyNoCode'), b.code || ''])
  return rows
})
const drawerCode = computed(() => selected.value?.code_links?.find((c) => c.source) || selected.value?.code_links?.[0] || null)
const drawerReason = computed(() => isZh.value ? selected.value?.detail?.reason : selected.value?.detail?.reason_en)
const relevanceName = computed(() => taxonomy.value?.relevance?.[selected.value?.relevance === 3 ? 3 : 2] || (selected.value?.relevance === 3 ? t('papers.core') : ''))
const currentIndex = computed(() => selected.value ? filtered.value.findIndex((paper) => paper.id === selected.value.id) : -1)
const rangeName = computed(() => {
  if (state.range === 'all') return t('papers.rangeAll')
  if (state.range === 'day') return dateZh(state.anchor)
  if (state.range === '30d' || state.range === '90d') return t('papers.rangeLastDays', { n: Number.parseInt(state.range) })
  if (state.range === 'year') return t('papers.rangeYear', { year: latest.value.slice(0, 4) })
  if (state.range === 'month') return t('papers.rangeSinceMonth', { month: isZh.value ? Number(state.anchor.slice(5, 7)) : fmt.month(state.anchor.slice(0, 7)) })
  return dateSpan('week', latest.value, latest.value)[0] === span.value[0] ? t('papers.rangeThisWeek') : t('papers.rangeWeekOf', { date: shortDate(span.value[0]) })
})
const title = computed(() => loading.value && !papers.value.length ? (snapshotPapers.length ? t('paperPage.staticListTitle') : t('papers.loadingTitle')) : t('papers.title', { range: rangeName.value, filtering: Boolean(activeCount.value || state.query.trim()), n: filtered.value.length, core: coreCount.value }))
const rangeLabel = computed(() => state.range === 'day' ? dateZh(state.anchor) : t('papers.rangeSpan', { from: shortDate(span.value[0]), to: shortDate(span.value[1]) }))
const canNext = computed(() => state.range === 'day' ? state.anchor < latest.value : span.value[1] < latest.value)
const codeCount = computed(() => papers.value.filter((paper) => matches(paper, state, span.value, { skip: 'code', scores: scores.value, code: code.value }) && paper.has_code).length)

// A date in the dataset's latest year drops the year ('11 月 26 日' / '26 Nov').
function dateZh(date) {
  if (!date) return ''
  const sameYear = date.slice(0, 4) === latest.value.slice(0, 4)
  if (!isZh.value) return sameYear ? fmt.monthDay(date) : fmt.date(date)
  return `${sameYear ? '' : date.slice(0, 4) + ' 年 '}${Number(date.slice(5, 7))} 月 ${Number(date.slice(8, 10))} 日`
}
// Row dates: '11-26' / '26 Nov' in the latest year, else the year.
function shortDate(date) { return date ? date.slice(0, 4) === latest.value.slice(0, 4) ? (isZh.value ? date.slice(5, 10) : fmt.monthDay(date)) : date.slice(0, 4) : '' }
function label(group, id, short = false) { return facetLabel(taxonomy.value || snapshotTaxonomy.value, group, id, code.value, short) }
// Each paper has its own page; a plain click still opens it here, in the drawer. Those links
// carry .vp-raw so VitePress' router (which handles clicks first) leaves them to us.
function paperHref(paper) { return withBase(paperSitePath(paper.id, code.value)) }
// An arXiv paper opens in the site's own reader (the PDF still comes from arXiv); others link to their PDF.
// The reader links to arXiv itself (PdfReader.vue), so an arXiv paper that opens there or as a PDF needs no arXiv button.
function showAbs(paper) { return !paper.is_arxiv || (!readerHref(paper) && !paper.pdf_link) }
function readerHref(paper) { const path = paper.is_arxiv ? paperReaderPath(paper.id, code.value) : ''; return path ? withBase(path) : '' }
function onPaperClick(event, paper) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  event.preventDefault()
  openPaper(paper)
}
function vocabulary(group) { return facetVocabulary(taxonomy.value, group, code.value) }
// Chinese pages show the Chinese summary; other languages show their own or nothing.
function summary(paper) { return isZh.value ? paper.tldr_zh || paper.summary_zh : paper.tldr_en || '' }
function institutionName(institution) { return isZh.value ? orgLabel(institution.name, true) : institution.name_en || institution.name }
function keywordNames(paper) { return paper.keywords_std?.length ? paper.keywords_std.map((k) => isZh.value ? k.label : k.label_en || k.label).join(' · ') : (paper.keywords || []).join(' · ') }
function facetItems(group) {
  const base = papers.value.filter((paper) => matches(paper, state, span.value, { skip: group, scores: scores.value, code: code.value }))
  return vocabulary(group).map((item) => ({ ...item, on: state.facets[group].includes(item.id), n: base.filter((paper) => values(paper, group).includes(item.id)).length }))
    .filter((item) => item.n || item.on)
}
function toggleFacet(group, id) {
  const ids = state.facets[group]
  state.facets[group] = ids.includes(id) ? ids.filter((value) => value !== id) : [...ids, id]
}
function clearFilters() { for (const key of Object.keys(FACETS)) state.facets[key] = []; state.core = false; state.code = false }
function chooseCell(domain, task) {
  const on = state.facets.domain.length === 1 && state.facets.domain[0] === domain && state.facets.task.length === 1 && state.facets.task[0] === task
  clearFilters()
  state.facets.domain = on ? [] : [domain]
  state.facets.task = on ? [] : [task]
  state.query = ''
}
function cellCount(domain, task) { return matrix.value.counts[`${domain}|${task}`] || 0 }
function cellLabel(domain, task) { return t('papers.cellLabel', { domain: domain.name, task: task.name, n: cellCount(domain.id, task.id) }) }
function rowLabels(paper, group) { return values(paper, group).map((id) => label(group, id, true)).join(' · ') }
function rowHow(paper) { return [rowLabels(paper, 'method'), `${label('pub', publication(paper))}${paper.venue?.name ? ' ' + paper.venue.name : ''}`, paper.has_code ? t('papers.hasCode') : ''].filter(Boolean).join(' · ') }
function entityLink(kind, entity) { const path = entityPath(kind, entity); return path ? link(path) : '' }
function setRange(range) { if (latest.value) { state.range = range; state.anchor = latest.value } }
function step(direction) {
  if (!latest.value || !state.anchor) return
  const min = manifest.value?.archive?.at(-1)?.month ? `${manifest.value.archive.at(-1).month}-01` : manifest.value?.recent?.since || latest.value
  state.anchor = iso(Math.min(utc(latest.value), Math.max(utc(min), utc(state.anchor) + direction * (state.range === 'week' ? 7 : 1) * 86400000)))
}
function syncUrl() {
  if (!ready.value || disposed || applyingLocation || locked.value) return
  const query = stateQuery(state, latest.value)
  const hash = selected.value ? `#paper=${encodeURIComponent(selected.value.id)}` : ''
  history.replaceState(history.state, '', location.pathname + (query ? `?${query}` : '') + hash)
}
async function ensureRange() {
  if (!manifest.value) return
  const ticket = ++rangeRequest
  loading.value = true
  loadError.value = ''
  const [from, until] = span.value
  const needed = ['recent', ...manifest.value.archive.filter(({ month }) => month >= from.slice(0, 7) && month <= until.slice(0, 7)).map(({ month }) => `archive/${month}`)]
  try {
    await Promise.all(needed.map(async (key) => { if (!groups.has(key)) groups.set(key, await loadGroupPapers(key)) }))
    if (disposed || ticket !== rangeRequest) return
    papers.value = [...new Map([...groups.values()].flat().map((paper) => [paper.id, paper])).values()]
  } catch { if (ticket === rangeRequest) loadError.value = t('papers.loadError') }
  finally { if (ticket === rangeRequest) loading.value = false }
}
async function vectorGroups(targetPapers = papers.value) {
  const keys = [...new Set(targetPapers.map((paper) => paper.group))]
  const result = await Promise.all(keys.map(loadGroupVectors))
  if (!result.some((group) => group.ids.length)) throw new Error('No vectors available')
  return result
}
async function runSemantic() {
  clearTimeout(searchTimer)
  const ticket = ++searchRequest
  const query = state.query.trim()
  semanticScores.value = null
  semanticQuery.value = ''
  if (state.mode !== 'sem' || !query) { semanticStatus.value = 'idle'; return }
  semanticStatus.value = 'loading'
  semanticError.value = ''
  let deadline
  try {
    const work = async () => {
      await ensureRange()
      if (disposed || ticket !== searchRequest) throw new Error('Search superseded')
      if (manifest.value?.embedding?.model !== SEARCH_MODEL || manifest.value?.embedding?.dimension !== SEARCH_DIMENSION) throw new Error('Incompatible search vectors')
      return Promise.all([client.embed(query), vectorGroups()])
    }
    const [vector, data] = await Promise.race([work(), new Promise((_, reject) => {
      deadline = setTimeout(() => {
        if (ticket === searchRequest) client.stop('Search timed out')
        reject(new Error('Search timed out'))
      }, 60_000)
    })])
    if (disposed || ticket !== searchRequest || state.mode !== 'sem' || state.query.trim() !== query) return
    semanticScores.value = scoreAgainst(vector, data)
    semanticQuery.value = query
    semanticStatus.value = 'ready'
  } catch {
    if (disposed || ticket !== searchRequest) return
    client.stop()
    semanticError.value = t('papers.semError')
    state.mode = 'kw'
    semanticStatus.value = 'error'
    trackLoadError('radar-semantic')
  } finally { clearTimeout(deadline) }
}
function retrySemantic() { semanticError.value = ''; state.mode = 'sem' }
// Load every month once, in the background, the first time a keyword search runs in a narrower range.
let historyRequest = null
function ensureHistory() {
  if (historyLoaded.value || historyRequest || !manifest.value) return
  const keys = ['recent', ...manifest.value.archive.map(({ month }) => `archive/${month}`)]
  historyRequest = Promise.all(keys.map(async (key) => { if (!groups.has(key)) groups.set(key, await loadGroupPapers(key)) }))
    .then(() => {
      if (disposed) return
      papers.value = [...new Map([...groups.values()].flat().map((paper) => [paper.id, paper])).values()]
      historyLoaded.value = true
    })
    .catch(() => {})
    .finally(() => { historyRequest = null })
}
function retryLoad() { if (manifest.value) ensureRange(); else window.location.reload() }
function scheduleSearch() {
  ++searchRequest
  clearTimeout(searchTimer)
  semanticScores.value = null
  semanticQuery.value = ''
  semanticStatus.value = state.mode === 'sem' && state.query.trim() ? 'loading' : 'idle'
  if (state.mode === 'sem' && state.query.trim()) searchTimer = setTimeout(runSemantic, 450)
  else client.stop()
}
async function openPaper(paper, focus = true) {
  if (locked.value) return
  if (!selected.value) previousFocus = document.activeElement
  const ticket = ++detailRequest
  if (selected.value?.id !== paper.id) track('paper-open', { source: 'radar', id: String(paper.id || '').slice(0, 120) })
  selected.value = paper
  detailLoading.value = true
  detailError.value = ''
  similarPapers.value = []
  similarError.value = ''
  studyBrief.value = null
  loadStudyBrief(paper.id).then((brief) => { if (ticket === detailRequest && !disposed) studyBrief.value = brief })
  syncUrl()
  await nextTick()
  if (focus) closeButton.value?.focus({ preventScroll: true })
  drawer.value?.scrollTo({ top: 0 })
  try {
    const result = await loadPaperDetail(paper)
    if (ticket === detailRequest && !disposed) selected.value = { ...result }
  } catch { if (ticket === detailRequest) detailError.value = t('papers.detailError') }
  finally { if (ticket === detailRequest) detailLoading.value = false }
  if (ticket === detailRequest && !disposed) loadSimilar(paper, ticket)
}
async function loadSimilar(paper, ticket = detailRequest) {
  similarLoading.value = true
  try {
    const keys = ['recent', ...manifest.value.archive.map(({ month }) => `archive/${month}`)]
    const data = await Promise.all(keys.map(loadGroupVectors))
    const vector = vectorFor(paper.id, data)
    if (!vector) throw new Error('Paper has no vector')
    const ranked = Object.entries(scoreAgainst(vector, data)).filter(([id, score]) => id !== paper.id && Number.isFinite(score))
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 5).map(([id]) => id)
    const result = await loadPapersByIds(ranked)
    if (ticket !== detailRequest || disposed) return
    const byId = new Map(result.map((item) => [item.id, item]))
    similarPapers.value = ranked.map((id) => byId.get(id)).filter(Boolean)
  } catch { if (ticket === detailRequest) similarError.value = t('papers.similarError') }
  finally { if (ticket === detailRequest) similarLoading.value = false }
}
function closePaper(restore = true) {
  ++detailRequest
  selected.value = null
  syncUrl()
  if (restore) nextTick(() => previousFocus?.isConnected && previousFocus.focus({ preventScroll: true }))
}
function navigatePaper(direction) {
  const index = currentIndex.value + direction
  if (currentIndex.value >= 0 && index >= 0 && index < filtered.value.length) openPaper(filtered.value[index])
}
async function fromLocation() {
  if (!manifest.value) return
  const ticket = ++locationRequest
  let id = new URLSearchParams(location.search).get('paper')
  try { if (location.hash.startsWith('#paper=')) id = decodeURIComponent(location.hash.slice(7)) } catch { id = '' }
  applyingLocation = true
  try {
    Object.assign(state, initialState(location.search, latest.value))
    await ensureRange()
    if (ticket !== locationRequest || disposed) return
    if (id && !locked.value) {
      const paper = papers.value.find((item) => item.id === id) || (await loadPapersByIds([id]))[0]
      if (ticket !== locationRequest || disposed) return
      if (paper) await openPaper(paper)
      else loadError.value = t('papers.paperMissing')
    } else if (selected.value) closePaper(false)
  } catch { if (ticket === locationRequest) loadError.value = t('papers.paperError') }
  finally { if (ticket === locationRequest) { applyingLocation = false; syncUrl() } }
}
async function toggleFilters(open) {
  if (open) filterFocus = document.activeElement
  filtersOpen.value = open
  await nextTick()
  if (open) filterPanel.value?.querySelector('button')?.focus()
  else filterFocus?.focus({ preventScroll: true })
}
function onKey(event) {
  const modal = selected.value ? drawer.value : filtersOpen.value ? filterPanel.value : null
  if (!modal) return
  if (event.key === 'Escape') { event.preventDefault(); selected.value ? closePaper() : toggleFilters(false); return }
  if (event.key === 'Tab') {
    const focusable = [...modal.querySelectorAll('a[href],button:not([disabled]),input,select,[tabindex="0"]')].filter((item) => item.getClientRects().length)
    const first = focusable[0], last = focusable.at(-1)
    if (event.shiftKey && (document.activeElement === first || !modal.contains(document.activeElement))) { event.preventDefault(); last?.focus() }
    else if (!event.shiftKey && (document.activeElement === last || !modal.contains(document.activeElement))) { event.preventDefault(); first?.focus() }
  }
  if (selected.value && !/INPUT|TEXTAREA|SELECT/.test(event.target.tagName)) {
    if (event.key === 'ArrowLeft') { event.preventDefault(); navigatePaper(-1) }
    if (event.key === 'ArrowRight') { event.preventDefault(); navigatePaper(1) }
  }
}
// Keep a shared ?paper= or #paper= URL intact until sign-in. The teleported
// drawer otherwise sits above the cover and traps the guest's keyboard focus.
watch(locked, (blocked) => {
  if (blocked) {
    filtersOpen.value = false
    if (selected.value) closePaper(false)
  } else if (ready.value) fromLocation()
})
watch(state, () => { shown.value = 60; syncUrl() }, { deep: true })
watch(() => [state.range, state.anchor], async () => { if (ready.value && !applyingLocation) { await ensureRange(); if (state.mode === 'sem' && state.query.trim()) runSemantic() } })
watch(() => [state.query, state.mode], () => { if (ready.value) scheduleSearch() })
watch(searchingNarrow, (narrow) => { if (narrow && ready.value) ensureHistory() })
watch(() => Boolean(selected.value) || filtersOpen.value, (open) => {
  if (typeof document === 'undefined') return
  if (open) { savedOverflow = document.body.style.overflow; document.body.style.overflow = 'hidden' }
  else document.body.style.overflow = savedOverflow
})
watch(selected, (paper) => { if (typeof document !== 'undefined') document.getElementById('app')?.toggleAttribute('inert', Boolean(paper)) })
onMounted(async () => {
  mounted.value = true
  loadAuth()
  document.addEventListener('keydown', onKey)
  window.addEventListener('popstate', fromLocation)
  window.addEventListener('hashchange', fromLocation)
  try {
    [manifest.value, taxonomy.value] = await Promise.all([loadManifest(), loadTaxonomy(code.value)])
    await fromLocation()
    ready.value = true
    if (state.mode === 'sem' && state.query.trim()) runSemantic()
    if (searchingNarrow.value) ensureHistory()
  } catch { loadError.value = t('papers.loadError'); loading.value = false }
})
// The language can change while this component stays mounted; reload the names.
watch(code, async (next) => { if (!mounted.value) return; const names = await loadTaxonomy(next).catch(() => null); if (names && next === code.value) taxonomy.value = names })
onBeforeUnmount(() => {
  disposed = true; ++searchRequest; ++detailRequest; ++rangeRequest
  clearTimeout(searchTimer); client.stop()
  document.removeEventListener('keydown', onKey)
  window.removeEventListener('popstate', fromLocation)
  window.removeEventListener('hashchange', fromLocation)
  document.body.style.overflow = savedOverflow
  document.getElementById('app')?.removeAttribute('inert')
})
</script>

<template>
  <div class="radar-papers" :data-locale="code" :data-range="state.range" :data-ready="ready ? '1' : '0'">
    <div ref="listTitle" class="rp-title-row">
      <h1>{{ title }}</h1>
      <div v-if="!locked" class="rp-seg rp-sort" role="group" :aria-label="t('papers.sort')">
        <button type="button" :aria-pressed="state.sort === 'new'" @click="state.sort = 'new'">{{ t('papers.sortNew') }}</button>
        <button type="button" :aria-pressed="state.sort === 'rel'" @click="state.sort = 'rel'">{{ t('papers.sortRelevance') }}</button>
      </div>
    </div>
    <LoginCover v-if="locked" :below="toolbar" :keep="listTitle" :title="t('auth.coverPapersTitle')" :lead="coverLead" />
    <div ref="toolbar" class="rp-toolbar" :inert="locked || undefined">
      <form class="rp-search" role="search" @submit.prevent="state.mode === 'sem' && runSemantic()">
        <label class="rp-vh" for="radar-paper-query">{{ t('papers.searchLabel') }}</label>
        <input id="radar-paper-query" v-model="state.query" type="search" :data-results="loading ? '' : filtered.length" :data-area="state.mode === 'sem' ? 'arxiv/semantic' : undefined" autocomplete="off" :placeholder="state.mode === 'sem' ? t('papers.searchPlaceholderSem') : t('papers.searchPlaceholderKw')">
        <div class="rp-seg" role="group" :aria-label="t('papers.searchMode')">
          <button type="button" :aria-pressed="state.mode === 'kw'" @click="state.mode = 'kw'; semanticError = ''">{{ t('papers.modeKeyword') }}</button>
          <button type="button" :aria-pressed="state.mode === 'sem'" @click="state.mode = 'sem'">{{ t('papers.modeMeaning') }}</button>
        </div>
      </form>
      <div class="rp-seg" role="group" :aria-label="t('papers.dateRange')"><button v-for="[id, name] in ranges" :key="id" type="button" :aria-pressed="state.range === id" @click="setRange(id)">{{ name }}</button></div>
      <div v-if="['day', 'week'].includes(state.range)" class="rp-stepper">
        <button type="button" :aria-label="t('papers.earlier')" @click="step(-1)">‹</button><span>{{ rangeLabel }}</span>
        <button type="button" :aria-label="t('papers.later')" :disabled="!canNext" @click="step(1)">›</button>
      </div>
      <button type="button" class="rp-toggle rp-core-toggle" :aria-pressed="state.core" @click="state.core = !state.core">{{ t('papers.coreOnly') }}</button>
      <button ref="filterTrigger" type="button" class="rp-filter-open" :aria-expanded="filtersOpen" aria-controls="radar-paper-filters" @click="toggleFilters(true)">{{ t('papers.filters') }}<span v-if="activeCount">{{ activeCount }}</span></button>
      <p v-if="!ready && snapshot" class="rp-count">{{ t('papers.count', { n: snapshot.total }) }}{{ t('papers.countCore', { n: snapshot.core }) }}</p>
      <p v-else class="rp-count" aria-live="polite">{{ t('papers.count', { n: filtered.length }) }}<span v-if="!state.core">{{ t('papers.countCore', { n: coreCount }) }}</span></p>
    </div>
    <p v-if="searchingNarrow && allDatesCount > filtered.length" class="rp-search-status" role="status">{{ t('papers.searchWider', { range: rangeName, n: filtered.length, all: allDatesCount }) }} <button type="button" @click="setRange('all')">{{ t('papers.searchWiderShow') }}</button></p>
    <p v-if="semanticStatus === 'loading'" class="rp-search-status" role="status">{{ t('papers.semLoading') }}</p>
    <p v-else-if="semanticStatus === 'ready' && scores" class="rp-search-status" role="status">{{ t('papers.semReady') }}</p>
    <p v-if="semanticError" class="rp-search-status" role="status" :inert="locked || undefined">{{ semanticError }} <button type="button" @click="retrySemantic">{{ t('papers.semRetry') }}</button></p>
    <p v-if="loadError" class="rp-search-status" role="alert" :inert="locked || undefined">{{ loadError }} <button type="button" @click="retryLoad">{{ t('papers.retry') }}</button></p>
    <div v-if="chips.length || state.code || state.core" class="rp-chips" :inert="locked || undefined">
      <button v-for="chip in chips" :key="chip.group + chip.id" type="button" class="rp-chip" :aria-label="t('papers.removeFilter', { label: chip.label })" @click="toggleFacet(chip.group, chip.id)">{{ chip.label }} <span aria-hidden="true">×</span></button>
      <button v-if="state.core" class="rp-chip" type="button" @click="state.core = false">{{ t('papers.chipCore') }}</button>
      <button v-if="state.code" class="rp-chip" type="button" @click="state.code = false">{{ t('papers.chipCode') }}</button>
      <button type="button" class="rp-chip rp-clear" @click="clearFilters">{{ t('papers.clear') }}</button>
    </div>
    <div class="rp-work" :inert="locked || undefined">
      <section class="rp-list rp-panel" :aria-label="t('papers.listLabel')" :aria-busy="loading">
        <ul class="rp-rows">
          <template v-if="loading && !papers.length">
            <li v-for="paper in snapshotPapers" :key="paper.id" class="rp-row" :class="{ 'is-core': paper.relevance === 3 }">
              <a class="rp-row-link" :href="paperHref(paper)">
                <span class="rp-row-date">{{ shortDate(paper.published_date) }}</span>
                <span class="rp-row-core"><span v-if="paper.relevance === 3" class="rp-core-mark">{{ t('papers.core') }}</span></span>
                <span class="rp-row-main"><span class="rp-row-title" lang="en" :title="paper.title"><SearchMark :text="paper.title" :q="state.mode === 'kw' ? state.query : ''" /></span><span class="rp-row-tldr">{{ summary(paper) }}</span></span>
                <span class="rp-row-meta"><span class="rp-row-what">{{ [rowLabels(paper, 'domain'), rowLabels(paper, 'task')].filter(Boolean).join(' · ') }}</span><span class="rp-row-how">{{ rowHow(paper) }}</span></span>
              </a>
            </li>
            <li class="rp-empty" role="status">{{ snapshotPapers.length ? t('paperPage.loadingFull') : t('papers.listLoading') }}</li>
          </template>
          <li v-else-if="!filtered.length" class="rp-empty">{{ t('papers.listEmpty') }}</li>
          <li v-for="paper in visible" :key="paper.id" class="rp-row" :class="{ 'is-core': paper.relevance === 3 }">
            <a class="rp-row-link vp-raw" :href="paperHref(paper)" :aria-current="selected?.id === paper.id ? 'true' : undefined" @click="onPaperClick($event, paper)">
              <span class="rp-row-date">{{ shortDate(paper.published_date) }}</span>
              <span class="rp-row-core"><span v-if="paper.relevance === 3" class="rp-core-mark">{{ t('papers.core') }}</span></span>
              <span class="rp-row-main"><span class="rp-row-title" lang="en" :title="paper.title"><SearchMark :text="paper.title" :q="state.mode === 'kw' ? state.query : ''" /></span><span class="rp-row-tldr">{{ summary(paper) }}</span></span>
              <span class="rp-row-meta"><span class="rp-row-what">{{ [rowLabels(paper, 'domain'), rowLabels(paper, 'task')].filter(Boolean).join(' · ') }}</span><span class="rp-row-how">{{ rowHow(paper) }}</span></span>
            </a>
          </li>
        </ul>
        <button v-if="shown < filtered.length" type="button" class="rp-more" @click="shown += 60">{{ t('papers.more', { n: Math.min(60, filtered.length - shown) }) }}</button>
        <p class="rp-archive"><a :href="link('/arxiv/archive/')">{{ t('paperArchive.fromList') }}</a></p>
      </section>
      <aside id="radar-paper-filters" data-area="arxiv/papers" ref="filterPanel" class="rp-filters" :class="{ 'is-open': filtersOpen }" :role="filtersOpen ? 'dialog' : undefined" :aria-modal="filtersOpen ? 'true' : undefined" :aria-label="t('papers.filters')">
        <div class="rp-filters-head"><p>{{ t('papers.filters') }}</p><button type="button" @click="toggleFilters(false)">{{ t('papers.done') }}</button></div>
        <div class="rp-mobile-controls rp-panel">
          <button type="button" class="rp-toggle" :aria-pressed="state.core" @click="state.core = !state.core">{{ t('papers.coreOnly') }}</button>
          <div class="rp-seg" role="group" :aria-label="t('papers.sort')"><button type="button" :aria-pressed="state.sort === 'new'" @click="state.sort = 'new'">{{ t('papers.sortNew') }}</button><button type="button" :aria-pressed="state.sort === 'rel'" @click="state.sort = 'rel'">{{ t('papers.sortRelevance') }}</button></div>
          <div v-if="['day', 'week'].includes(state.range)" class="rp-stepper"><button type="button" :aria-label="t('papers.earlier')" @click="step(-1)">‹</button><span>{{ rangeLabel }}</span><button type="button" :aria-label="t('papers.later')" :disabled="!canNext" @click="step(1)">›</button></div>
        </div>
        <section class="rp-panel rp-rail-grid" aria-labelledby="rp-grid-title">
          <h2 id="rp-grid-title" class="rp-facet-title">{{ t('papers.gridTitle') }}</h2>
          <table class="rp-matrix"><caption>{{ t('papers.gridCaption') }}</caption>
            <thead><tr><th scope="col"><span class="rp-vh">{{ facetTitle('domain', code) }}</span></th><th v-for="task in tasks" :key="task.id" scope="col" class="rp-matrix-task"><button type="button" :aria-pressed="state.facets.task.includes(task.id)" :title="task.name" @click="toggleFacet('task', task.id)"><span>{{ task.short }}</span></button></th></tr></thead>
            <tbody><tr v-for="domain in domains" :key="domain.id"><th scope="row" class="rp-matrix-domain"><button type="button" :title="domain.name" :aria-pressed="state.facets.domain.includes(domain.id)" @click="toggleFacet('domain', domain.id)">{{ domain.short }}</button></th>
              <td v-for="task in tasks" :key="task.id" class="rp-matrix-cell" :data-n="cellCount(domain.id, task.id)">
                <button v-if="cellCount(domain.id, task.id)" type="button" :class="{ peak: cellCount(domain.id, task.id) > matrix.max * .75, chosen: state.facets.domain.includes(domain.id) && state.facets.task.includes(task.id) }" :style="{ '--r': cellCount(domain.id, task.id) / matrix.max }" :aria-label="cellLabel(domain, task)" :title="cellLabel(domain, task)" @click="chooseCell(domain.id, task.id)"><span class="rp-vh">{{ cellCount(domain.id, task.id) }}</span></button>
                <span v-else class="rp-matrix-zero" :aria-label="cellLabel(domain, task)"></span>
              </td>
            </tr></tbody>
          </table>
        </section>
        <div class="rp-panel rp-rail-facets">
          <template v-for="(group, index) in sideGroups" :key="group">
            <section class="rp-facet"><h2 class="rp-facet-title">{{ facetTitle(group, code) }}</h2><ul class="rp-facet-list"><li v-for="item in facetItems(group)" :key="item.id"><button type="button" :aria-pressed="item.on" :title="item.name" @click="toggleFacet(group, item.id)"><span>{{ item.short }}</span><span class="rp-facet-count">{{ item.n }}</span></button></li></ul></section>
            <section v-if="index === 1" class="rp-facet"><h2 class="rp-facet-title">{{ t('papers.reproducible') }}</h2><ul class="rp-facet-list"><li><button type="button" :aria-pressed="state.code" @click="state.code = !state.code"><span>{{ t('papers.hasCode') }}</span><span class="rp-facet-count">{{ codeCount }}</span></button></li></ul></section>
          </template>
        </div>
      </aside>
    </div>
  </div>
  <Teleport v-if="mounted" to="body">
    <div v-if="selected" class="radar-paper-overlay" :data-locale="code">
      <div class="rp-scrim" aria-hidden="true" @click="closePaper()"></div>
      <aside ref="drawer" class="rp-drawer" role="dialog" aria-modal="true" aria-labelledby="radar-paper-title">
        <header class="rp-drawer-head"><p>{{ dateZh(selected.published_date) }}<template v-if="selected.is_arxiv"> · arXiv {{ selected.id }}</template><template v-else-if="selected.venue"> · {{ selected.venue.name }}</template></p><button ref="closeButton" type="button" @click="closePaper()">{{ t('papers.close') }}</button></header>
        <div class="rp-drawer-body">
          <h2 id="radar-paper-title" class="rp-drawer-title" lang="en">{{ selected.title }}</h2>
          <div class="rp-drawer-authors"><p><template v-for="(author, index) in drawerAuthors" :key="author.id || index"><span v-if="index">{{ t('papers.authorSep') }}</span><a v-if="author.page" :href="entityLink('author', author)">{{ author.name }}</a><span v-else>{{ author.name }}</span><sup v-if="selected.detail?.author_institutions?.[index]?.length">{{ selected.detail.author_institutions[index].map((i) => i + 1).join(',') }}</sup></template><span v-if="selected.author_count > drawerAuthors.length">{{ t('papers.authorsMore', { n: selected.author_count }) }}</span></p>
            <p class="rp-drawer-institutions"><template v-for="(institution, index) in drawerInstitutions" :key="institution.id || index"><span v-if="index"> · </span><sup>{{ index + 1 }}</sup><a v-if="institution.page" :href="entityLink('institution', institution)">{{ institutionName(institution) }}</a><span v-else>{{ institutionName(institution) }}</span></template><template v-if="!drawerInstitutions.length">{{ (selected.affiliations || []).map((a) => orgLabel(a, isZh)).join(' · ') }}</template></p>
          </div>
          <p class="rp-drawer-tldr" :class="{ 'is-missing': !isZh && !summary(selected) }"><span v-if="selected.relevance === 3" class="rp-core-mark">{{ t('papers.core') }}</span>{{ summary(selected) || t('papers.noSummary') }}</p>
          <p v-if="detailLoading" class="rp-status" role="status">{{ t('papers.detailLoading') }}</p>
          <p v-if="detailError" class="rp-status" role="status">{{ detailError }} <button type="button" @click="openPaper(selected)">{{ t('papers.retry') }}</button></p>
          <dl v-if="isZh || hasPoints || detailLoading" class="rp-points"><div v-for="[key, name] in pointFields" :key="key"><dt>{{ name }}</dt><dd>{{ pointData[key] || (detailLoading ? t('papers.pointLoading') : t('papers.pointMissing')) }}</dd></div></dl>
          <p v-else-if="!detailError" class="rp-status">{{ t('papers.noPoints') }}</p>
          <section v-if="studyRows.length" class="rp-drawer-section rp-study" aria-labelledby="rp-study-h"><h3 id="rp-study-h">{{ t('papers.studyTitle') }} <span>{{ t('papers.studyFrom') }}</span></h3><dl class="rp-kvs">
            <div v-for="[name, text, href] in studyRows" :key="name"><dt>{{ name }}</dt><dd><a v-if="href" :href="href" target="_blank" rel="noopener noreferrer" lang="en">{{ text }}</a><template v-else>{{ text }}</template></dd></div>
          </dl></section>
          <p class="rp-drawer-actions"><a v-if="readerHref(selected)" class="rp-action-primary" :href="readerHref(selected)" target="_blank" rel="noopener">{{ t('papers.openPdf') }}</a><a v-else-if="selected.pdf_link" class="rp-action-primary" :href="selected.pdf_link" target="_blank" rel="noopener noreferrer">{{ t('papers.openPdf') }}</a><a v-if="studyRows.length" class="rp-action-primary" :href="`${paperHref(selected)}#rs-task-h`">{{ t('papers.studyMore') }}</a><a v-if="selected.abs_link && showAbs(selected)" :class="{ 'rp-action-primary': !selected.pdf_link && !readerHref(selected) }" :href="selected.abs_link" target="_blank" rel="noopener noreferrer">{{ selected.is_arxiv ? t('papers.arxivPage') : t('papers.paperPage') }}</a><a v-if="drawerCode" :href="drawerCode.url" target="_blank" rel="noopener noreferrer">{{ t('papers.code') }}</a><a v-if="!studyRows.length" :href="paperHref(selected)">{{ t('paperPage.drawerLink') }}</a></p>
          <section class="rp-drawer-section"><h3>{{ t('papers.classification') }}</h3><dl class="rp-kvs">
            <div><dt>{{ t('papers.relevance') }}</dt><dd><b>{{ relevanceName }}</b>　{{ drawerReason }}</dd></div>
            <div v-for="group in ['type', 'domain', 'task', 'method', 'market']" v-show="values(selected, group).length" :key="group"><dt>{{ facetTitle(group, code) }}</dt><dd>{{ values(selected, group).map((id) => label(group, id)).join(' · ') }}</dd></div>
            <div><dt>{{ facetTitle('pub', code) }}</dt><dd>{{ label('pub', publication(selected)) }}<template v-if="selected.venue">　{{ selected.venue.name }}<span v-if="selected.venue.official">{{ t('papers.officialList') }}</span><template v-if="selected.venue.note"> · {{ selected.venue.note }}</template></template></dd></div>
            <div v-if="selected.discipline"><dt>{{ facetTitle('discipline', code) }}</dt><dd>{{ label('discipline', selected.discipline) }}</dd></div>
            <div v-if="selected.code_links?.length"><dt>{{ t('papers.code') }}</dt><dd class="rp-code"><template v-for="(link, index) in selected.code_links" :key="link.url"><span v-if="index"> · </span><a :href="link.url" target="_blank" rel="noopener noreferrer" lang="en">{{ link.label }}</a></template></dd></div>
            <div v-else-if="selected.has_code"><dt>{{ t('papers.reproducible') }}</dt><dd>{{ t('papers.hasCode') }}</dd></div>
            <div v-if="selected.keywords_std?.length || selected.keywords?.length"><dt>{{ t('papers.keywords') }}</dt><dd>{{ keywordNames(selected) }}</dd></div>
          </dl></section>
          <section class="rp-drawer-section"><h3>{{ t('papers.similar') }}</h3><p v-if="similarLoading" class="rp-status" role="status">{{ t('papers.similarLoading') }}</p><p v-else-if="similarError" class="rp-status">{{ similarError }}</p><ul v-else class="rp-similar"><li v-for="paper in similarPapers" :key="paper.id"><a class="vp-raw" :href="paperHref(paper)" @click="onPaperClick($event, paper)"><span lang="en">{{ paper.title }}</span><small v-if="isZh || summary(paper)">{{ summary(paper) }}</small></a></li></ul></section>
          <nav class="rp-drawer-pager" :aria-label="t('papers.pager')"><button type="button" :disabled="currentIndex <= 0" @click="navigatePaper(-1)">{{ t('papers.previous') }}</button><span>{{ t('papers.keysHint') }}</span><button type="button" :disabled="currentIndex < 0 || currentIndex >= filtered.length - 1" @click="navigatePaper(1)">{{ t('papers.next') }}</button></nav>
        </div>
      </aside>
    </div>
  </Teleport>
</template>
