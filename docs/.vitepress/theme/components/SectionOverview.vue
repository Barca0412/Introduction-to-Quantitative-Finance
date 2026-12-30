<script setup>
// 栏目总览（12-22 定的结构，第 3 步）。三处共用：
//   section="research"  研究总览 /research/：学术、业界两组上下排开
//   section="open"      开源与数据总览 /open/：五块，复现代码、数据源、因子目录三块标“开发中”
//   section="home"      首页封面下面的「站内有什么」：每个一级栏目一块
// 每块一句话说明里面是什么，下面一行数字和两三个常用入口；整块可点，进到线上现有的那一页。
// 块的样子照 Codex 样稿的 SectionOverview.vue（灰底、16px 圆角、右上角箭头）。数字在 build 时数。
import RequestEntry from './auth/RequestEntry.vue'
import { computed, onMounted, ref } from 'vue'
import {
  ArrowRight, Radar, BookOpen, Presentation, Users, Files, Globe, Code, FileCode, Database, Sigma,
  GraduationCap, Telescope, Landmark, Newspaper, Map, Plug,
} from 'lucide-vue-next'
import { useI18n } from '../i18n/index.js'
import { SECTIONS } from '../sections.mjs'
import { data as dash } from '../homeDash.data.js'
import { data as siteMeta } from '../siteMeta.data.js'
import { data as snapshot } from '../radarSnapshot.data.js'
import { data as lectures } from '../tutorials.data.js'
import { connectors } from './agent/access.mjs'
import { WISHES, WISH_KEY, keptWishes } from './openWishes.mjs'
import { track } from '../analytics.js'
import { hasAccount, openRequests, sendWish } from '../auth.js'

const props = defineProps({ section: { type: String, required: true } })
const { t, link, code, fmt } = useI18n()
const isZh = computed(() => code.value === 'zh')
const num = (n) => (n == null ? '' : isZh.value ? String(n) : fmt.number(n))
const s = (key, vars) => t(`sections.${key}`, vars)
const lib = dash.library
const ready = (id) => SECTIONS.find((x) => x.id === id)?.ready !== false

// 一块：id、图标、标题（site.<key>）、去哪、说明、数字、入口 [[文字, 网址]]；soon=开发中（不可点，只留入口）
const card = (id, icon, key, href, desc, metric, links = [], soon = false) => ({ id, icon, title: t(`site.${key}`), href, desc, metric, links, soon })
// 论文雷达在中文站标题后面带上英文名 FinPaperRadar（英文站标题本身就是这个名字）
const tagOf = (id) => (id === 'radar' ? s('radarTag') : '')

// 融资与交易是否已经上线：sections.mjs 里它的路径从 null 改成 /capital/ 时自动切换
const dealsLive = SECTIONS.find((x) => x.id === 'capital')?.groups?.[0].items.some(([k, href]) => k === 'secDeals' && href)
const ind = dash.industry
const cards = computed(() => {
  const news = dash.news?.[code.value]
  const radar = num(snapshot?.total)
  const research = {
    radar: card('radar', Radar, 'secRadar', '/arxiv/', s('radarDesc'), radar && s('radarN', { n: radar }),
      [[s('allPapers'), '/arxiv/papers'], [s('trends'), '/arxiv/trends'], [s('accepted'), '/arxiv/papers?range=all&pub=accepted']]),
    journal: card('journal', BookOpen, 'secJournal', '/library/papers', s('journalDesc', { k: lib.journalCount }), lib.journals ? s('journalN', { n: num(lib.journals), k: lib.journalCount }) : '',
      [[s('jLatest'), '/library/papers'], [s('jSelected'), '/library/papers?view=links'], [s('nber'), '/arxiv/nber']]),
    conferences: card('conferences', Presentation, 'secConferences', '/library/conferences', s('conferencesDesc'), lib.conferences ? s('conferencesN', { n: num(lib.conferences) }) : '',
      [[s('cFinance'), '/library/conferences'], [s('cCs'), '/library/conferences?kind=cs'], [s('nextDeadline'), '/events/']]),
    scholars: card('scholars', Users, 'secScholars', '/library/scholars', s('scholarsDesc'), lib.scholars ? s('scholarsN', { n: num(lib.scholars) }) : '',
      [[s('sFinance'), '/library/scholars'], [s('sAi'), '/library/scholars?kind=ai'], [s('people'), '/arxiv/people']]),
    reports: card('reports', Files, 'secReports', '/library/', s('reportsDesc', { k: lib.brokers }), lib.reports ? s('reportsN', { n: num(lib.reports), k: lib.brokers }) : '',
      [[s('rByDate'), '/library/?view=date'], ...(lib.withCode ? [[s('withCode'), '/library/?code=1']] : [])]),
    overseas: card('overseas', Globe, 'secOverseas', '/library/overseas', s('overseasDesc', { k: lib.institutions }), lib.overseas ? s('overseasN', { n: num(lib.overseas), k: lib.institutions }) : '',
      [[s('oWhite'), '/library/overseas?type=whitepaper'], [s('oSources'), '/library/overseas?view=links']]),
  }
  if (props.section === 'research') return [
    { key: 'secAcademic', sub: s('academicSub'), cards: [research.radar, research.journal, research.conferences, research.scholars] },
    { key: 'secIndustry', sub: s('industrySub'), cards: [research.reports, research.overseas] },
  ]
  // 开源与数据：各块内容还不全，底部只留数字，暂不放链接（12-23 用户定）
  if (props.section === 'open') return [{ cards: [
    card('opensource', Code, 'secOpensource', '/library/opensource', s('opensourceDesc'), s('opensourceN', { n: siteMeta.resources, k: siteMeta.categories })),
    card('tutorials', GraduationCap, 'secTutorials', '/tutorials/', s('tutorialsDesc'), s('tutorialsN', { l: lectures.length, m: siteMeta.methods })),
    card('repro', FileCode, 'secRepro', null, s('reproShort'), '', [], true),
    card('data', Database, 'secData', null, s('dataDesc'), '', [], true),
    card('factors', Sigma, 'secFactors', null, s('factorsDesc'), '', [], true),
  ] }]
  // 首页：一级栏目各一块，顺序同页头。融资与交易（/capital/）上线前，资本与产业这块先讲产业专题
  const industryN = ind ? s('industryN', { c: ind.companies, a: ind.applications, l: ind.labs }) : ''
  return [{ cards: [
    card('research', Telescope, 'navResearch', '/research/', s('homeResearchDesc'), radar && lib.reports ? s('homeResearchN', { p: radar, r: num(lib.reports) }) : '',
      [[t('site.secRadar'), '/arxiv/'], [t('site.secReports'), '/library/']]),
    ready('capital') && (dealsLive
      ? card('capital', Landmark, 'navCapital', '/capital/', s('homeCapitalDesc'), industryN,
        [[t('site.secDeals'), '/capital/'], [t('site.secIndustryTopics'), '/industry/']])
      : card('capital', Landmark, 'navCapital', '/industry/', s('homeIndustryDesc'), industryN,
        [[s('industryCompanies'), '/industry/companies/'], [s('industryAgentic'), '/industry/agentic-commerce/']])),
    card('news', Newspaper, 'navNews', '/news/', s('homeNewsDesc'), news ? s('homeNewsN', { day: news.label, n: news.count }) : '',
      [[t('site.secRegulation'), '/regulation/'], [t('site.secEvents'), '/events/']]),
    card('atlas', Map, 'navAtlas', '/atlas/', s('homeAtlasDesc'), '', [[s('flow'), '/atlas/#flow'], [s('map'), '/atlas/#map']]),
    card('open', Code, 'navOpen', '/open/', s('homeOpenDesc'), s('homeOpenN', { n: siteMeta.resources, l: lectures.length }),
      [[t('site.secOpensource'), '/library/opensource'], [t('site.secTutorials'), '/tutorials/']]),
    card('agent', Plug, 'navAgent', '/agent/', s('homeAgentDesc'), s('homeAgentN', { n: connectors.length })),
  ].filter(Boolean) }]
})
const isPage = computed(() => props.section !== 'home')

// 三块「即将上线」里的小点：点一下记下（再点取消），存在这台浏览器里，每次点击发一条统计事件。
// 不登录也能点；票数不显示。最后一行「其他」打开读者写需求的表单。
const wished = ref([])
onMounted(() => {
  try { wished.value = keptWishes(JSON.parse(localStorage.getItem(WISH_KEY))) } catch { /* private mode */ }
})
const wishesOf = (id) => (WISHES[id] || []).map(([key, zh, zhNote, en, enNote]) => ({ key, name: isZh.value ? zh : en, note: isZh.value ? zhNote : enNote }))
function toggleWish(key) {
  const on = !wished.value.includes(key)
  wished.value = on ? [...wished.value, key] : wished.value.filter((x) => x !== key)
  track('open-wish', { item: key, on: on ? 'yes' : 'no', signed: hasAccount.value ? 'yes' : 'no' })
  sendWish({ area: 'open-wish', items: [key], on })
  try { localStorage.setItem(WISH_KEY, JSON.stringify(wished.value)) } catch { /* private mode */ }
}
// 开源与数据页没有分组标题，块标题用 h2；研究页（学术、业界下面）和首页（「站内有什么」下面）用 h3
// 一组几块：决定宽屏时怎么排（两块一行，或五块排成两加三，六块排成三加三）
const layout = (n) => (n === 5 ? 'five' : n === 6 || n === 3 ? 'three' : '')
</script>

<template>
  <component :is="isPage ? 'main' : 'section'" :id="isPage ? 'main' : undefined" class="section-overview" :class="isPage ? 'page' : 'home-sections page'"
    :data-section-id="section" :aria-labelledby="isPage ? undefined : 'h-sections'">
    <header v-if="isPage" class="so-head">
      <h1>{{ t(section === 'research' ? 'site.navResearch' : 'site.navOpen') }}</h1>
      <p>{{ s(section === 'research' ? 'researchLead' : 'openLead') }}</p>
      <p v-if="section === 'open'" class="so-wish"><strong>{{ s('wishLead') }}</strong>{{ s('wishHow') }}</p>
    </header>
    <header v-else class="so-group">
      <h2 id="h-sections">{{ s('homeTitle') }}</h2>
    </header>
    <template v-for="(g, gi) in cards" :key="gi">
      <header v-if="g.key" class="so-group">
        <h2>{{ t(`site.${g.key}`) }}</h2><span>{{ g.sub }}</span>
      </header>
      <div class="so-cards" :class="layout(g.cards.length)">
        <article v-for="c in g.cards" :key="c.id" :data-card="c.id" :class="{ soon: c.soon }">
          <component :is="section === 'open' ? 'h2' : 'h3'" class="so-title">
            <a v-if="c.href" :href="link(c.href)">
              <component :is="c.icon" :size="24" :stroke-width="1.7" aria-hidden="true" />
              <span>{{ c.title }}<small v-if="tagOf(c.id)" class="so-tag">{{ tagOf(c.id) }}</small></span>
              <ArrowRight class="so-arrow" :size="20" aria-hidden="true" />
            </a>
            <span v-else class="so-off">
              <component :is="c.icon" :size="24" :stroke-width="1.7" aria-hidden="true" />
              <span>{{ c.title }}<small v-if="tagOf(c.id)" class="so-tag">{{ tagOf(c.id) }}</small></span>
              <small>{{ t('site.inDev') }}</small>
            </span>
          </component>
          <p>{{ c.desc }}</p>
          <ul v-if="WISHES[c.id]" class="so-subs">
            <li v-for="w in wishesOf(c.id)" :key="w.key">
              <button type="button" :aria-pressed="wished.includes(w.key)" @click="toggleWish(w.key)">
                <span class="so-sn"><b>{{ w.name }}</b><small>{{ w.note }}</small></span>
                <span class="so-sw"><i v-if="wished.includes(w.key)" aria-hidden="true"></i>{{ s(wished.includes(w.key) ? 'wished' : 'wish') }}</span>
              </button>
            </li>
            <li>
              <button type="button" class="own" @click="openRequests('open')">
                <span class="so-sn"><b>{{ s('wishOther') }}</b><small>{{ s('wishOtherNote') }}</small></span>
                <span class="so-sw">{{ s('wishTell') }}</span>
              </button>
            </li>
          </ul>
          <div v-else-if="c.metric || c.links.length" class="so-foot">
            <span v-if="c.metric" class="num">{{ c.metric }}</span>
            <a v-for="[label, href] in c.links" :key="href" :href="link(href)">{{ label }}</a>
          </div>
        </article>
      </div>
    </template>
    <!-- 开源与数据页：三块还没上线，读者在这里说想先要哪一块、缺什么数据或工具 -->
    <RequestEntry v-if="isPage && section === 'open'" topic="open" />
  </component>
</template>

<style scoped>
.section-overview { color: var(--ink); font-family: var(--font); padding-block: 40px 72px; }
.home-sections { padding-block: 44px 0; }
.so-head { margin-block-end: 32px; }
.so-head h1 { font-size: var(--step-head); line-height: 1.18; font-weight: 700; letter-spacing: -0.03em; }
.so-head p { margin-block-start: 12px; font-size: var(--step-body); line-height: 1.65; }
.so-group { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 14px; margin-block: 8px 16px; }
.so-cards + .so-group { margin-block-start: 40px; }
.so-group h2 { font-size: 1.375rem; font-weight: 650; letter-spacing: -0.01em; }
.so-group span { color: var(--muted); font-size: var(--step-small); }
.so-cards { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 18px; }
.so-cards article { position: relative; display: flex; flex-direction: column; grid-column: span 3; padding: 24px 26px; border-radius: var(--box); background: var(--surface); }
.so-title { font-size: clamp(1.15rem, 1rem + 0.45vw, 1.375rem); line-height: 1.35; font-weight: 620; letter-spacing: -0.015em; }
.so-title a, .so-off { display: flex; gap: 12px; align-items: center; color: inherit; }
.so-title a::after { content: ''; position: absolute; inset: 0; border-radius: var(--box); }
.so-title a:focus-visible::after { outline: 2px solid var(--focus); }
.so-title svg { flex: none; }
.so-tag { margin-inline-start: 10px; color: var(--muted); font-size: 0.8125rem; font-weight: 500; letter-spacing: 0; }
.so-arrow { margin-inline-start: auto; box-sizing: content-box; border-radius: 50%; padding: 6px; border: 1px solid var(--control); transition: background-color 0.15s, border-color 0.15s; }
.so-cards article:hover .so-arrow, .so-cards article:focus-within .so-arrow { background: var(--accent); color: var(--accent-ink); border-color: transparent; }
.so-off small { margin-inline-start: auto; padding: 2px 8px; border: 1px solid var(--control); border-radius: 6px; color: var(--muted); font-size: 0.75rem; font-weight: 500; letter-spacing: 0; }
.so-cards article p { font-size: 1rem; margin-block: 12px 18px; line-height: 1.75; }
.so-head .so-wish { margin-block-start: 18px; font-size: 1rem; }
.so-wish strong { font-weight: 650; }
.so-subs { list-style: none; margin: auto 0 0; padding: 0; border-block-start: 1px solid var(--control); }
.so-subs li + li { border-block-start: 1px solid var(--control); }
.so-subs button { display: flex; align-items: center; gap: 12px; inline-size: 100%; padding-block: 10px; color: inherit; text-align: start; }
.so-sn { flex: 1; min-inline-size: 0; }
.so-sn b { display: block; font-size: 0.9688rem; font-weight: 600; line-height: 1.45; }
.so-sn small { display: block; color: var(--muted); font-size: 0.8438rem; line-height: 1.5; }
.so-sw { flex: none; display: inline-flex; align-items: center; gap: 6px; block-size: 30px; padding-inline: 12px; border: 1px solid var(--ink); border-radius: 999px; font-size: 0.8438rem; font-weight: 600; white-space: nowrap; transition: background-color 0.15s, border-color 0.15s; }
.so-subs button:hover .so-sw { background: var(--accent); border-color: transparent; color: var(--accent-ink); }
.so-subs button:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; border-radius: 8px; }
.so-subs button[aria-pressed="true"] .so-sw { background: var(--ink); border-color: var(--ink); color: var(--bg); }
.so-sw i { inline-size: 8px; block-size: 8px; border-radius: 50%; background: var(--accent); }
.so-subs .own .so-sw { border-color: var(--control); }
.so-foot { display: flex; flex-wrap: wrap; align-items: baseline; gap: 7px 16px; margin-block-start: auto; padding-block-start: 12px; border-block-start: 1px solid var(--control); font-size: 0.9375rem; line-height: 1.6; }
.so-foot .num { color: var(--muted); }
.so-foot a { position: relative; font-weight: 500; text-decoration: underline; text-underline-offset: 4px; text-decoration-color: var(--control); }
.so-foot a:hover { text-decoration-color: currentColor; }
@media (min-width: 1060px) {
  .so-cards.five article:nth-child(n+3), .so-cards.three article { grid-column: span 2; }
}
@media (min-width: 761px) and (max-width: 1059px) {
  .so-cards.five article:last-child, .so-cards.three article:last-child:nth-child(odd) { grid-column: 1 / -1; }
}
@media (max-width: 760px) {
  .section-overview { padding-block: 24px 48px; }
  .home-sections { padding-block: 28px 0; }
  .so-cards { grid-template-columns: 1fr; gap: 14px; }
  .so-cards article { grid-column: auto; padding: 18px; }
  .so-cards article p { margin-block: 9px 14px; }
  .so-title a, .so-off { gap: 9px; }
  .so-foot { gap: 10px 14px; }
}
</style>
