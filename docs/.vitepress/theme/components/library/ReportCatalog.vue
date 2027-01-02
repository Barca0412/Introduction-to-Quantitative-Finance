<script setup>
// The library pages (原来的资料库): one component in parts. Since step 2 of the 12-22 restructure the row
// of tabs under the title is gone; the section bar (SectionBar.vue) switches between them, and the
// title is the part's own name from sections.mjs (研究: 卖方投研报告…; 开源与数据: 开源项目).
//   kind="reports"     (/library/)             sell-side reports, date and broker read from the file
//                                               name (reportMeta.mjs); filters by series and broker
//   kind="papers"      (/library/papers)       academic papers, by topic folder
//   kind="overseas"    (/library/overseas)     overseas research sources: links only (overseas.yaml)
//   kind="conferences" (/library/conferences)  finance conference papers (ConferenceView)
//   kind="scholars"    (/library/scholars)     the scholar directory (ScholarDirectory): finance
//                                               scholars and AI × finance scholars (?kind=ai)
//   kind="opensource"  (/library/opensource)   open-source projects: links only (opensource.yaml),
//                                               with two guides under the list; was /resources/
// Left: filters. Right: search, the list. The full list is rendered at build time (grouped,
// with the old #anchors), so search engines and readers without scripts see it all.
import SearchMark from '../SearchMark.vue'
import { pageSearch } from '../../pageSearch.mjs'
import { computed, defineAsyncComponent, onMounted, ref, watch } from 'vue'
import { useData } from 'vitepress'
import { data as lib } from '../../library.data.js'
import { data as tutorials } from '../../tutorials.data.js'
import TutorialList from '../TutorialList.vue'
import OverseasLatest from './OverseasLatest.vue'
// The conferences view carries its own data: loaded only on the conferences page.
const ConferenceView = defineAsyncComponent(gateLoader(() => import('./ConferenceView.vue')))
const CsConferences = defineAsyncComponent(gateLoader(() => import('./CsConferences.vue')))
const ScholarDirectory = defineAsyncComponent(gateLoader(() => import('./ScholarDirectory.vue')))
import ScholarScope from './ScholarScope.vue'
import { useI18n } from '../../i18n/index.js'
import { requireLogin, gateFocus } from '../../auth.js'
import { gateLoader } from '../../hydrationGate.js'
import { groupName } from '../../libraryNames.mjs'
import { codeQuery, readerQuery } from '../../../../../scripts/site/library_files.mjs'
import './catalog.css'
import LoginCut from '../auth/LoginCut.vue'
import { afterElement, screensFromTop } from '../auth/cut.mjs'

const props = defineProps({ kind: { type: String, required: true }, section: Object })
const { t, link, isZh, code } = useI18n()
// 登录墙样稿（用户 12-27 定）：会议论文往下 1.5 屏要登录，切在看板的一块或论文列表的一行前面
const root = ref(null)
// 计算机会议那页顶上的「收录的会议」整块露在墙外（用户 12-28 定）：切点至少在它下面
const confCut = () => {
  const at = screensFromTop(root.value, 1.5, '.cd-block, h2, h3, li, tr')
  const venues = root.value?.querySelector('.cc-venues')
  return venues && at !== null ? Math.max(at, afterElement(root.value, venues, 24)) : at
}
const { frontmatter } = useData()

const isReports = props.kind === 'reports'
const isPapers = props.kind === 'papers'
const isOverseas = props.kind === 'overseas'
const isOpen = props.kind === 'opensource'
// Overseas sources and open-source projects are both link lists: { categories, items: [{ n, ne, u, k, x, xe }] }.
const isLinks = isOverseas || isOpen
// The route loader passes only this tab's records. Counts are shared.
const links = isLinks ? props.section : null
// 金融学会议: a dashboard (AFA, scripts/conferences/) and the list of conference papers.
const isConf = props.kind === 'conferences'
const conf = lib.conferences
const board = conf.boards.length > 0
const confMode = ref(board ? 'board' : 'list')
// 会议论文 and 学者名录 have two halves each, by field: 金融学 (the default) and 计算机 (?kind=cs).
const isScholars = props.kind === 'scholars'
const research = lib.research
const sub = ref('finance')
const isCs = computed(() => sub.value === 'cs')
// The topic picked in the AI × finance half's chart (ScholarScope), which filters the list below it.
const topic = ref('')
const cat = isPapers ? props.section.files : props.section
// Overseas: "最新研究" (the weekly collection, scripts/overseas/) when there is data, else only the
// institution links. ?view=links opens the links.
// Academic papers: "顶刊新论文" (scripts/journals/) when there is data, else only the PDF library.
const latest = isPapers ? props.section.journals : isOverseas ? links.research : null
const hasLatest = Boolean(latest?.items.length)
// Text keys of the switch, the lead and the numbers: oc* for overseas research, jc* for journal papers.
const M = (key, vars) => t(`resources.${isPapers ? 'jc' : 'oc'}${key}`, vars)
const mode = ref(hasLatest ? 'latest' : 'links')
const showLatest = computed(() => hasLatest && mode.value === 'latest')
// An open-source category's section keeps the old page's anchor (c.a: /resources/#回测框架与系统).
const groups = isLinks ? links.categories.map((c) => ({ name: c.zh, id: c.id, a: c.a, url: '', count: links.items.filter((it) => it.k === c.id).length })) : cat?.groups || []
const items = isLinks ? links.items.map((it) => ({ ...it, g: links.categories.findIndex((c) => c.id === it.k) })) : cat?.items || []

// The title is the name the section bar and header use for this part (site.mjs sec*).
const titleKey = { reports: 'secReports', overseas: 'secOverseas', papers: 'secJournal', conferences: 'secConferences', scholars: 'secScholars', opensource: 'secOpensource' }[props.kind]

// A file opens in the site's reader when this build serves it (it.h), else on GitHub (new tab).
// Reproduction code opens in the site's code page (the main site's, on builds without the files).
const codeHref = (dir) => (lib.hosting ? link('/library/code') : `${lib.siteOrigin}/library/code`) + codeQuery(dir)
const open = (it) => (it.h ? { href: link('/library/read') + readerQuery(it.p) } : { href: it.u, target: '_blank', rel: 'noopener' })
const zhLang = (text) => (!isZh.value && /[㐀-鿿]/.test(text) ? 'zh' : undefined)
// Group names in this page's language; link categories carry their own English name.
const gname = (g) => (isLinks ? (isZh.value ? g.name : links.categories.find((c) => c.id === g.id).en) : groupName(g.name, code.value).name)
const oname = (it) => (isZh.value ? it.n : it.ne)
const onote = (it) => (isZh.value ? it.x : it.xe)
// Open-source projects: the button names GitHub when the project lives there.
const visit = (it) => (isOpen ? (/^https:\/\/github\.com\//.test(it.u) ? 'GitHub' : t('resources.osVisit')) : t('resources.ocVisit'))
// Guide lines mark a label with **bold**: split into [plain, bold, plain, …].
const boldParts = (text) => String(text).split('**')
const pick = (x) => (isZh.value ? x.zh : x.en)
// Rail: a folder with subfolders ("研报复现 / 择时") shows its last part, under the folder's name.
const label = (g) => (g.name.includes(' / ') ? gname(g).split(' / ').at(-1) : gname(g))
const railGroups = computed(() => {
  const plain = []
  const nested = new Map()
  groups.forEach((g, i) => {
    if (!g.name.includes(' / ')) return plain.push({ ...g, i })
    const top = g.name.split(' / ')[0]
    if (!nested.has(top)) nested.set(top, [])
    nested.get(top).push({ ...g, i })
  })
  return { plain, nested: [...nested.entries()].map(([top, list]) => ({ head: groupName(top, code.value).name, list })) }
})

// Brokers by number of reports; reports whose file name names none are counted apart.
const brokers = (() => {
  if (!isReports) return []
  const n = new Map()
  for (const it of items) if (it.b) n.set(it.b, (n.get(it.b) || 0) + 1)
  return [...n.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'))
})()
const BROKERS_SHOWN = 8
const allBrokers = ref(false)
const years = isReports ? items.map((it) => it.d.slice(0, 4)).filter(Boolean).sort() : []
const withCode = isLinks ? 0 : items.filter((it) => it.c.length).length

// Text that differs by part: lead, numbers, search, counts.
const T = (key, vars) => t(`resources.${{ reports: 'rc', papers: 'pc', overseas: 'oc', opensource: 'os' }[props.kind]}${key}`, vars)
const stats = computed(() => {
  if (isReports) return [
    { k: t('resources.rcStatReports'), v: items.length },
    { k: t('resources.rcStatBrokers'), v: brokers.length },
    ...(years.length ? [{ k: t('resources.rcStatYears'), v: `${years[0]}–${years.at(-1)}` }] : []),
    { k: t('resources.rcStatCode'), v: withCode, dot: true },
  ]
  if (isConf && isCs.value) return research.cs ? [
    { k: t('resources.ccStatPapers'), v: research.cs.count },
    { k: t('resources.ccStatVenues'), v: research.cs.venues },
    { k: t('resources.ccStatAi'), v: research.cs.ai.yes, dot: true },
    { k: t('resources.ccStatPending'), v: research.cs.ai.pending },
  ] : []
  if (isScholars) {
    const g = research.scholars?.[isCs.value ? 'ai' : 'finance']
    return g ? [
      { k: t('resources.slStatScholars'), v: g.count },
      { k: t('resources.slStatOrgs'), v: g.orgs },
      isCs.value ? { k: t('resources.slStatCross'), v: g.cross, dot: true } : { k: t('resources.slStatFinance'), v: g.finance },
    ] : []
  }
  if (isConf) {
    const from = Math.min(...conf.boards.map((b) => b.from)), to = Math.max(...conf.boards.map((b) => b.to))
    return [
      { k: t('resources.cfStatPapers'), v: conf.count },
      ...(board ? [
        { k: t('resources.cfStatConfs'), v: conf.boards.length },
        { k: t('resources.cfStatYears'), v: `${from}–${to}` },
      ] : []),
    ]
  }
  if (isPapers && hasLatest) return [
    { k: t('resources.jcStatLatest'), v: latest.items.length },
    { k: t('resources.jcStatJournals'), v: latest.sources.length },
    { k: t('resources.jcStatLibrary'), v: items.length },
  ]
  if (isOpen) return [
    { k: t('resources.osStatProjects'), v: items.length },
    { k: t('resources.osStatKinds'), v: groups.length },
  ]
  if (isPapers) return [
    { k: t('resources.pcStatPapers'), v: items.length },
    { k: t('resources.pcStatTopics'), v: groups.length },
    { k: t('resources.rcStatCode'), v: withCode, dot: true },
  ]
  return [
    ...(hasLatest ? [{ k: t('resources.ocStatLatest'), v: latest.items.length }, { k: t('resources.ocStatInst'), v: latest.sources.length }] : []),
    { k: t('resources.ocStatSources'), v: items.length },
    ...(hasLatest ? [] : [{ k: t('resources.ocStatKinds'), v: groups.length }]),
  ]
})

// Filters, kept in the address (?series=&broker=&code=1&view=date&q=) so a view can be shared.
const series = ref(-1)
const broker = ref('')
const codeOnly = ref(false)
const view = ref('series')
const query = ref('')

// Every word, in either language (pageSearch.mjs); records whose title has them first.
const search = pageSearch((it) => (isLinks ? [it.n, it.ne, it.x, it.xe] : [it.t, it.b, it.sr, groups[it.g].name]),
  (it) => (isLinks ? [it.n, it.ne] : it.t))
const shown = computed(() => {
  const has = search.matcher(query.value)
  return search.titleFirst(items.filter((it) =>
    (series.value < 0 || it.g === series.value) &&
    (!broker.value || it.b === broker.value) &&
    (!codeOnly.value || it.c.length) &&
    has(it)), query.value)
})
const filtered = computed(() => series.value >= 0 || broker.value || codeOnly.value || query.value.trim())
// Nothing found only because of the filters: how many the words alone find.
const narrowed = computed(() => series.value >= 0 || broker.value || codeOnly.value)
const looser = computed(() => (!shown.value.length && narrowed.value && query.value.trim() ? items.filter(search.matcher(query.value)).length : 0))
function dropFilters() { series.value = -1; broker.value = ''; codeOnly.value = false }

// "By series": the folders in order. "By date" (reports only): newest first, grouped by year.
// The broker collection, read from each PDF (report_series.json): one block per broker and series,
// the biggest series first; reports without a known series last, under their broker.
function bySeries(rows) {
  const blocks = new Map()
  for (const it of rows) {
    const key = `${it.b || '—'}\u0000${it.sr || ''}`
    if (!blocks.has(key)) blocks.set(key, { b: it.b, sr: it.sr || '', rows: [] })
    blocks.get(key).rows.push(it)
  }
  return [...blocks.values()].sort((a, b) => (!a.sr - !b.sr) || b.rows.length - a.rows.length || (a.b || '').localeCompare(b.b || '', 'zh-CN'))
    .map((x) => ({ ...x, key: `${x.b}-${x.sr}`, rows: [...x.rows].sort((a, b) => (b.d || '').localeCompare(a.d || '')) }))
}

const sections = computed(() => {
  if (view.value === 'series') {
    return groups
      .map((g, i) => ({ key: g.id, id: g.a || g.id, g, url: g.url, total: g.count, rows: shown.value.filter((it) => it.g === i) }))
      .filter((s) => s.rows.length)
      .map((s) => ({ ...s, subs: s.rows.some((it) => it.sr) ? bySeries(s.rows) : null }))
  }
  const byYear = new Map()
  for (const it of [...shown.value].sort((a, b) => (b.d || '0').localeCompare(a.d || '0'))) {
    const y = it.d.slice(0, 4) || ''
    if (!byYear.has(y)) byYear.set(y, [])
    byYear.get(y).push(it)
  }
  return [...byYear.entries()].map(([y, rows]) => ({ key: `y${y || 'none'}`, year: y, rows }))
})

function clear() {
  series.value = -1; broker.value = ''; codeOnly.value = false; query.value = ''
}
// 12-28 用户定：研报的系列、机构筛选和搜索要登录；按系列/按日期的视图切换不用
function pickSeries(i) {
  requireLogin('reports', () => { series.value = series.value === i ? -1 : i })
}
function pickBroker(b) {
  requireLogin('reports', () => { broker.value = broker.value === b ? '' : b })
}

// 金融学 / 计算机 switch: the address carries ?kind=cs for the second half; the CS halves then
// add their own filters.
function pickSub(value) {
  if (sub.value === value) return
  sub.value = value
  topic.value = ''
  const kind = value !== 'cs' ? '' : isScholars ? '?kind=ai' : '?kind=cs'
  history.replaceState(history.state, '', `${location.pathname}${kind}${location.hash}`)
}

const reproduced = tutorials.reduce((n, lec) => n + lec.reports.length, 0)

const ready = ref(false)
onMounted(() => {
  const p = new URLSearchParams(location.search)
  const s = groups.findIndex((g) => g.id === p.get('series'))
  if (s >= 0) series.value = s
  if (brokers.some(([b]) => b === p.get('broker'))) broker.value = p.get('broker')
  codeOnly.value = p.get('code') === '1'
  if (isReports && p.get('view') === 'date') view.value = 'date'
  if (hasLatest && p.get('view') === 'links') mode.value = 'links'
  if (isConf && board && p.get('view') === 'list') confMode.value = 'list'
  // 学者名录's second half is ?kind=ai; ?kind=cs is its old address.
  if ((isConf || isScholars) && p.get('kind') === 'cs') sub.value = 'cs'
  if (isScholars && p.get('kind') === 'ai') sub.value = 'cs'
  query.value = p.get('q') || ''
  ready.value = true
})
watch([series, broker, codeOnly, view, query, mode, confMode, sub], () => {
  // The CS half of 会议论文 and the scholar directory keep their own filters in the address.
  if (!ready.value || isScholars || (isConf && isCs.value)) return
  const p = new URLSearchParams()
  if (series.value >= 0) p.set('series', groups[series.value].id)
  if (broker.value) p.set('broker', broker.value)
  if (codeOnly.value) p.set('code', '1')
  if (view.value === 'date') p.set('view', 'date')
  if (hasLatest && mode.value === 'links') p.set('view', 'links')
  if (isConf && confMode.value === 'list') p.set('view', 'list')
  if (query.value.trim()) p.set('q', query.value.trim())
  const qs = p.toString()
  history.replaceState(history.state, '', `${location.pathname}${qs ? `?${qs}` : ''}${location.hash}`)
})
</script>

<template>
  <div ref="root" class="content-view">
    <LoginCut v-if="isConf" :target="root" :cut="confCut" :title="t('auth.cutConfTitle')" :lead="t('auth.cutConfLead')" />
    <main class="page rc-page" id="main">
      <header class="rc-head">
        <h1>{{ t(`site.${titleKey}`) }}</h1>
        <div v-if="isConf || isScholars" class="rc-seg rc-field" role="group" :aria-label="t(isConf ? 'resources.cfKindLabel' : 'resources.slKindLabel')">
          <button type="button" :aria-pressed="!isCs" @click="pickSub('finance')">{{ t(isConf ? 'resources.cfKindFinance' : 'resources.slKindFinance') }}</button>
          <button type="button" :aria-pressed="isCs" @click="pickSub('cs')">{{ t(isConf ? 'resources.cfKindCs' : 'resources.slKindCs') }}</button>
        </div>
        <div v-if="isScholars" class="sl-head" :class="{ 'sl-solo': !research.scholars?.scope }">
          <div class="sl-main">
            <p class="rc-lead">
              <template v-if="isCs">{{ t('resources.slLeadCs', { date: research.scholars?.date || '' }) }}<a class="rc-inline" :href="link('/arxiv/people')">{{ t('resources.slRadarPeople') }}</a>{{ isZh ? '。' : '.' }}</template>
              <template v-else>{{ t('resources.slLeadFinance', { date: research.scholars?.date || '' }) }}</template>
            </p>
            <dl v-if="stats.length" class="rc-stats">
              <div v-for="s in stats" :key="s.k"><dt>{{ s.k }}</dt><dd class="num"><span v-if="s.dot" class="rc-dot" aria-hidden="true"></span>{{ s.v }}</dd></div>
            </dl>
          </div>
          <ScholarScope v-if="research.scholars?.scope" :kind="isCs ? 'ai' : 'finance'" :summary="research.scholars" v-model:topic="topic" />
        </div>
        <p v-else-if="isConf && isCs" class="rc-lead">{{ t('resources.ccLead', { n: research.cs?.venues || 14, from: research.cs?.from || '', to: research.cs?.to || '' }) }}</p>
        <p v-else class="rc-lead">{{ isConf ? t('resources.cfLead') : hasLatest ? M('LeadLatest') : T('Lead') }}</p>
        <!-- 数字在左，看法切换（看板 / 列表、新论文 / 主题精选）在同一行右侧，窄屏换到下一行（用户 12-28 定） -->
        <div v-if="(stats.length && !isScholars) || (isConf && board && !isCs) || hasLatest" class="rc-statbar">
          <dl v-if="stats.length && !isScholars" class="rc-stats">
            <div v-for="s in stats" :key="s.k"><dt>{{ s.k }}</dt><dd class="num"><span v-if="s.dot" class="rc-dot" aria-hidden="true"></span>{{ s.v }}</dd></div>
          </dl>
          <div v-if="isConf && board && !isCs" class="rc-seg rc-mode" role="group" :aria-label="t('resources.ocModeLabel')">
            <button type="button" :aria-pressed="confMode === 'board'" @click="confMode = 'board'">{{ t('resources.cfModeBoard') }}</button>
            <button type="button" :aria-pressed="confMode === 'list'" @click="confMode = 'list'">{{ t('resources.cfModeList') }}</button>
          </div>
          <div v-if="hasLatest" class="rc-seg rc-mode" role="group" :aria-label="t('resources.ocModeLabel')">
            <button type="button" :aria-pressed="mode === 'latest'" @click="mode = 'latest'">{{ M('ModeLatest') }}</button>
            <button type="button" :aria-pressed="mode === 'links'" @click="mode = 'links'">{{ M('ModeLinks') }}</button>
          </div>
        </div>
      </header>

      <template v-if="isConf">
        <CsConferences v-if="isCs" />
        <ConferenceView v-else-if="conf.count || board" :mode="board ? confMode : 'list'" />
      </template>
      <ScholarDirectory v-else-if="isScholars" v-model:topic="topic" :kind="sub" />
      <OverseasLatest v-else-if="showLatest" :research="latest" :kind="isPapers ? 'journals' : 'overseas'" />
      <div v-else class="rc-layout">
        <aside class="rc-rail" :aria-label="t('resources.rcFilters')">
          <h2 class="rc-rail-h">{{ T('Groups') }}</h2>
          <ul class="rc-opts">
            <li><button type="button" :aria-pressed="series < 0" @click="requireLogin('reports', () => { series = -1 })"><span>{{ t('resources.rcAll') }}</span><span class="num">{{ items.length }}</span></button></li>
            <li v-for="g in railGroups.plain" :key="g.id">
              <button type="button" :aria-pressed="series === g.i" @click="pickSeries(g.i)"><span :lang="zhLang(label(g))">{{ label(g) }}</span><span class="num">{{ g.count }}</span></button>
            </li>
          </ul>
          <template v-for="n in railGroups.nested" :key="n.head">
            <p class="rc-rail-sub" :lang="zhLang(n.head)">{{ n.head }}</p>
            <ul class="rc-opts">
              <li v-for="g in n.list" :key="g.id">
                <button type="button" :aria-pressed="series === g.i" @click="pickSeries(g.i)"><span :lang="zhLang(label(g))">{{ label(g) }}</span><span class="num">{{ g.count }}</span></button>
              </li>
            </ul>
          </template>

          <template v-if="brokers.length">
            <h2 class="rc-rail-h">{{ t('resources.rcBroker') }}</h2>
            <ul class="rc-opts">
              <li v-for="([b, n], k) in brokers" v-show="allBrokers || k < BROKERS_SHOWN || broker === b" :key="b">
                <button type="button" :aria-pressed="broker === b" @click="pickBroker(b)"><span lang="zh">{{ b }}</span><span class="num">{{ n }}</span></button>
              </li>
            </ul>
            <button v-if="brokers.length > BROKERS_SHOWN" type="button" class="rc-more" @click="allBrokers = !allBrokers">
              {{ allBrokers ? t('resources.rcFewer') : t('resources.rcMore', { n: brokers.length - BROKERS_SHOWN }) }}
            </button>
          </template>
        </aside>

        <section class="rc-main" :aria-label="T('ListLabel')">
          <div class="rc-toolbar">
            <label class="rc-search">
              <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.5" /><path d="m13 13 4 4" /></svg>
              <input v-model="query" type="search" :data-results="shown.length" :placeholder="T('Search')" :aria-label="T('Search')" @focus="gateFocus('reports', $event)" />
            </label>
            <div v-if="isReports" class="rc-seg" role="group" :aria-label="t('resources.rcView')">
              <button type="button" :aria-pressed="view === 'series'" @click="view = 'series'">{{ t('resources.rcBySeries') }}</button>
              <button type="button" :aria-pressed="view === 'date'" @click="view = 'date'">{{ t('resources.rcByDate') }}</button>
            </div>
            <button v-if="withCode" type="button" class="rc-toggle" :aria-pressed="codeOnly" @click="requireLogin('reports', () => { codeOnly = !codeOnly })">
              <span class="rc-dot" aria-hidden="true"></span>{{ t('resources.rcCodeOnly') }}
            </button>
          </div>
          <p class="rc-status" aria-live="polite">
            {{ T('Showing', { n: shown.length, total: items.length }) }}
            <button v-if="filtered" type="button" @click="clear">{{ t('resources.rcClear') }}</button>
          </p>

          <p v-if="!shown.length && looser" class="rc-empty">{{ t('resources.searchLooser', { n: looser }) }} <button type="button" class="rc-looser" @click="dropFilters">{{ t('resources.searchLooserShow') }}</button></p>
          <p v-else-if="!shown.length" class="rc-empty">{{ T('None') }}</p>

          <section v-for="s in sections" :key="s.key" :id="s.id" class="rc-group">
            <header class="rc-group-head">
              <h2 v-if="s.year !== undefined">{{ s.year || t('resources.rcNoDate') }}</h2>
              <h2 v-else :lang="zhLang(gname(s.g))">{{ gname(s.g) }}</h2>
              <span class="rc-group-n num">{{ s.rows.length }}<template v-if="s.total && s.total !== s.rows.length"> / {{ s.total }}</template></span>
            </header>
            <ol v-if="isLinks" class="rc-list">
              <li v-for="it in s.rows" :key="it.u" class="rc-row rc-row-link">
                <div class="rc-body">
                  <a class="rc-title" :href="it.u" target="_blank" rel="noopener" :lang="isOpen ? 'en' : undefined">{{ oname(it) }}</a>
                  <span class="rc-note">{{ onote(it) }}</span>
                </div>
                <span class="rc-acts"><a class="rc-pdf" :href="it.u" target="_blank" rel="noopener" :aria-label="`${visit(it)}: ${oname(it)}`">{{ visit(it) }}</a></span>
              </li>
            </ol>
            <template v-else-if="s.subs">
              <section v-for="x in s.subs" :key="x.key" class="rc-sub">
                <h3 class="rc-sub-head"><span lang="zh">{{ x.b }}</span><template v-if="x.sr"> · <span lang="zh">{{ x.sr }}</span></template><template v-else> · {{ t('resources.rcOtherSeries') }}</template><span class="rc-group-n num">{{ x.rows.length }}</span></h3>
                <ol class="rc-list">
                  <li v-for="it in x.rows" :key="it.p" class="rc-row">
                    <span class="rc-date num">{{ it.d || '—' }}</span>
                    <div class="rc-body"><a class="rc-title" v-bind="open(it)" :lang="zhLang(it.t)"><SearchMark :text="it.t" :q="query" /></a></div>
                    <span class="rc-acts">
                      <a v-for="c in it.c" :key="c" class="rc-code" :href="codeHref(c)"><span class="rc-dot" aria-hidden="true"></span>{{ t('resources.libReproCode') }}</a>
                      <a class="rc-pdf" v-bind="open(it)" :aria-label="`PDF: ${it.t}`">PDF</a>
                    </span>
                  </li>
                </ol>
              </section>
            </template>
            <ol v-else class="rc-list">
              <li v-for="it in s.rows" :key="it.p" class="rc-row" :class="{ 'rc-row-nodate': !isReports }">
                <span v-if="isReports" class="rc-date num">{{ it.d || '—' }}</span>
                <div class="rc-body">
                  <a class="rc-title" v-bind="open(it)" :lang="zhLang(it.t)"><SearchMark :text="it.t" :q="query" /></a>
                  <span class="rc-meta">
                    <span v-if="it.b" lang="zh">{{ it.b }}</span>
                    <span v-if="it.sr" lang="zh">{{ it.sr }}</span>
                    <span v-if="view === 'date'" :lang="zhLang(label(groups[it.g]))">{{ label(groups[it.g]) }}</span>
                  </span>
                </div>
                <span class="rc-acts">
                  <a v-for="c in it.c" :key="c" class="rc-code" :href="codeHref(c)"><span class="rc-dot" aria-hidden="true"></span>{{ t('resources.libReproCode') }}</a>
                  <a class="rc-pdf" v-bind="open(it)" :aria-label="`PDF: ${it.t}`">PDF</a>
                </span>
              </li>
            </ol>
          </section>
        </section>
      </div>

      <section v-if="isReports && reproduced" id="reproduced" class="rc-extra">
        <header class="rc-group-head"><h2>{{ t('resources.libReproduced') }}</h2><span class="rc-group-n num">{{ reproduced }}</span></header>
        <p class="rc-extra-lead">{{ t('resources.libReproducedLead') }}</p>
        <div class="prose wide"><TutorialList mode="reports" /></div>
      </section>

      <section v-for="g in isOpen ? links.guides : []" :key="g.zh" class="rc-extra rc-guide">
        <header class="rc-group-head"><h2>{{ pick(g) }}</h2></header>
        <div class="rc-guide-parts">
          <section v-for="p in g.parts" :key="p.zh" class="rc-guide-part">
            <h3>{{ pick(p) }}</h3>
            <ol>
              <li v-for="x in p.items" :key="x.zh"><template v-for="(seg, k) in boldParts(pick(x))" :key="k"><b v-if="k % 2">{{ seg }}</b><template v-else>{{ seg }}</template></template></li>
            </ol>
          </section>
        </div>
      </section>

      <p v-if="isOpen && pick(links.updated)" class="fine">{{ pick(links.updated) }}</p>
      <p v-if="isPapers" class="fine">{{ t('resources.libNotesBefore') }}<a href="https://github.com/Barca0412/Introduction-to-Quantitative-Finance/tree/main/%E8%AE%BA%E6%96%87/AI%E9%87%91%E8%9E%8D%E8%AE%BA%E6%96%87%E6%95%B4%E7%90%86" target="_blank" rel="noopener" :lang="zhLang('论文')">论文/AI金融论文整理</a>{{ t('resources.libNotesAfter') }}</p>
      <p v-if="isConf" class="fine">{{ t('resources.cfFine') }}</p>
      <p v-else-if="isOverseas" class="fine">{{ t('resources.ocFine') }}</p>
      <p v-else-if="isOpen" class="fine">{{ t('resources.osFineBefore') }}<a :href="link('/contact')">{{ t('site.navContact') }}</a>{{ t('resources.osFineAfter') }}</p>
      <p v-else class="fine">{{ t('resources.libFineBefore') }}<a :href="link('/contact')">{{ t('site.navContact') }}</a>{{ t('resources.libFineAfter') }}</p>
    </main>
  </div>
</template>
