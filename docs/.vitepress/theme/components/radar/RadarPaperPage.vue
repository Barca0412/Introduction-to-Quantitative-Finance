<script setup>
// One paper on its own page (/arxiv/paper/<id>/, /en/arxiv/paper/<id>/). Everything comes
// from the route params written at build time (scripts/site/paper_pages.mjs), so the page
// is complete without JavaScript.
import { computed, onMounted, ref, shallowRef, watch } from 'vue'
import { useData, withBase } from 'vitepress'
import { useI18n } from '../../i18n/index.js'
import { orgLabel } from '../../orgNames.mjs'
import BackLink from '../BackLink.vue'
import { auth, loadAuth, previewEnabled, signedIn } from '../../auth.js'
import RadarStudy from './RadarStudy.vue'
import SaveReading from '../auth/SaveReading.vue'
import LoginCut from '../auth/LoginCut.vue'
import { beforeElement } from '../auth/cut.mjs'
import { paperReaderPath, paperSitePath } from './paperLinks.mjs'
import { entityUrl, zhDate } from './sectionData.js'

const { params, page } = useData()
const { t, link, code, isZh } = useI18n()
const paper = computed(() => params.value?.paper || null)
// 登录墙（用户 12-28 定）：没登录时露出标题、作者、机构和一句话总结，再露出「要点」标题，
// 从第一条要点起渐渐盖毛玻璃（LoginCut，页面照常能滚，矮屏和手机也放得下登录框）。
// 有原文拆解的论文没有要点，就露出「任务与数据」标题，从「研究问题」起盖；两样都没有就从按钮那行起盖。
// 只在浏览器里盖，HTML 里全文照旧，搜索引擎能收录。
const pageEl = ref(null)
const locked = computed(() => auth.ready && !signedIn.value)
const cutAt = () => {
  const el = pageEl.value
  const at = el?.querySelector('.pp-points, .pp-study .rs-kvs, .pp-actions')
  return beforeElement(el, at)
}
onMounted(loadAuth)
// Only the local review loads Claude's in-progress full-text view. Keep published
// points as the fallback and cancel the previous request on navigation or logout.
const study = shallowRef(null)
watch([() => paper.value?.id, code, signedIn], async ([id, language, active], _, cleanup) => {
  study.value = null
  if (!previewEnabled || !active || !id || new URL(location.href).searchParams.get('paper-layout') === 'published') return
  const controller = new AbortController()
  cleanup(() => controller.abort())
  try {
    const url = withBase('/__preview/study') + '?' + new URLSearchParams({ id, language })
    const response = await fetch(url, { signal: controller.signal })
    if (!response.ok) return
    const view = await response.json()
    if (!controller.signal.aborted) study.value = view
  } catch (error) {
    if (!controller.signal.aborted) console.warn('Local study unavailable', error)
  }
}, { immediate: true })
// 已发布的原文拆解（#171）跟着页面数据走，人人能在 HTML 里读到；没登录时和下面各节一样被登录框盖住。
// 本机预览拿到的在做版本优先。
const shownStudy = computed(() => study.value || paper.value?.study || null)
const date = computed(() => (paper.value?.date ? zhDate(paper.value.date, true, code.value) : ''))
const listHref = computed(() => paper.value ? `${link('/arxiv/papers')}?range=all#paper=${encodeURIComponent(paper.value.id)}` : link('/arxiv/papers'))
const sourceName = computed(() => (paper.value?.isArxiv ? t('paperPage.sourceArxiv') : t('paperPage.sourcePage')))
const noSummary = computed(() => t('paperPage.noSummary', { source: '\u0000' }).split('\u0000'))
const abstractNote = computed(() => t('paperPage.abstractNote', { source: '\u0000' }).split('\u0000'))
const classification = computed(() => {
  const p = paper.value
  if (!p) return []
  return [
    [t('papers.facet.type'), p.type],
    [t('papers.facet.domain'), p.domains.join(' · ')],
    [t('papers.facet.task'), p.tasks.join(' · ')],
    [t('papers.facet.method'), p.methods.join(' · ')],
    [t('papers.facet.market'), p.markets.join(' · ')],
    [t('papers.facet.pub'), [p.publication, p.venue?.name, p.venue?.official ? t('papers.officialList') : '', p.venue?.note].filter(Boolean).join(' ')],
    [t('papers.reproducible'), p.hasCode && !p.code?.length ? t('papers.hasCode') : ''],
    [t('papers.keywords'), p.keywords.join(' · ')],
  ].filter(([, value]) => value)
})
// The first repository (else the first model or dataset) as a button next to the PDF.
const mainCode = computed(() => paper.value?.code?.find((c) => c.source) || paper.value?.code?.[0] || null)
const similarHref = (item) => withBase(paperSitePath(item.slug, code.value))
// An arXiv paper opens in the site's own reader (the PDF still comes from arXiv); others link to their PDF.
const readerHref = computed(() => (paper.value?.isArxiv && paperReaderPath(paper.value.id, code.value) ? withBase(paperReaderPath(paper.value.id, code.value)) : ''))
// Names with a page on the radar link to it: the author's or institution's papers.
const named = (names, pages, kind) => names.map((name, i) => ({ name, href: entityUrl(kind, pages?.[i] || '', code.value) }))
const authorLinks = computed(() => named(paper.value?.authors || [], paper.value?.authorPages, 'author'))
const institutionLinks = computed(() => named((paper.value?.institutions || []).map((n) => orgLabel(n, isZh.value)), paper.value?.institutionPages, 'institution'))
const authorHref = (group) => entityUrl('author', group.page, code.value)
const topicHref = (topic) => link(`/arxiv/topic/${topic.id}/`)
const hasNext = computed(() => Boolean(paper.value?.byAuthors?.length || paper.value?.topics?.length))
</script>

<template>
  <article v-if="paper" ref="pageEl" class="page paper-page" :data-locale="code">
    <BackLink :to="link(/\/paper\/nber-/.test(page.relativePath) ? '/arxiv/nber' : '/arxiv/papers')" />
    <p class="pp-meta">{{ date }}<template v-if="paper.isArxiv"> · arXiv {{ paper.id }}</template><template v-else-if="paper.venue?.name"> · {{ paper.venue.name }}</template><template v-if="paper.relevance === 3"> · <span class="pp-core">{{ paper.relevanceName }}</span></template></p>
    <h1 class="pp-title" lang="en">{{ paper.title }}</h1>
    <SaveReading :title="paper.title" />
    <p v-if="paper.authors.length" class="pp-authors" lang="en"><span class="pp-vh">{{ t('paperPage.authorsTitle') }}: </span><template v-for="(author, index) in authorLinks" :key="index"><template v-if="index">, </template><a v-if="author.href" :href="author.href">{{ author.name }}</a><template v-else>{{ author.name }}</template></template><template v-if="paper.authorCount > paper.authors.length">{{ t('papers.authorsMore', { n: paper.authorCount }) }}</template></p>
    <p v-if="paper.institutions.length" class="pp-institutions"><span class="pp-vh">{{ t('paperPage.institutionsTitle') }}: </span><template v-for="(place, index) in institutionLinks" :key="index"><template v-if="index"> · </template><a v-if="place.href" :href="place.href">{{ place.name }}</a><template v-else>{{ place.name }}</template></template></p>

    <!-- 被登录墙盖住的部分都带 iqf-locked（摘要是公开的 arXiv 原文，带 iqf-locked-open）：结构化标记里按这两个类名
         告诉搜索引擎哪些要登录；scripts/site/ai_copies.mjs 给 AI 访问者的截断版删去 iqf-locked。
         一句话总结和「要点」标题露在墙外，所以不带。 -->
    <LoginCut :target="pageEl" :cut="cutAt" :title="t('auth.coverRadarPaperTitle')" :lead="t('auth.coverRadarPaperLead')" />
    <section class="pp-summary" aria-labelledby="pp-summary-h">
      <h2 id="pp-summary-h">{{ t('paperPage.summaryTitle') }}</h2>
      <p v-if="paper.summary" class="pp-tldr">{{ paper.summary }}</p>
      <template v-else-if="paper.abstract">
        <p class="pp-tldr is-missing">{{ abstractNote[0] }}<a :href="paper.abs" target="_blank" rel="noopener">{{ sourceName }}</a>{{ abstractNote[1] }}</p>
      </template>
      <p v-else class="pp-tldr is-missing">{{ noSummary[0] }}<a v-if="paper.abs" :href="paper.abs" target="_blank" rel="noopener">{{ sourceName }}</a><template v-else>{{ sourceName }}</template>{{ noSummary[1] }}</p>
    </section>
    <section v-if="paper.abstract" class="pp-section iqf-locked-open" aria-labelledby="pp-abstract-h">
      <h2 id="pp-abstract-h">{{ t('paperPage.abstractTitle') }}</h2>
      <blockquote class="pp-abstract" lang="en" :cite="paper.abs">{{ paper.abstract }}</blockquote>
    </section>
    <div v-if="shownStudy" class="pp-study iqf-locked" :inert="locked"><RadarStudy :key="paper.id + code" :study="shownStudy" /></div>
    <section v-if="paper.points.length" class="pp-section" aria-labelledby="pp-points-h">
      <h2 id="pp-points-h">{{ t('paperPage.pointsTitle') }}</h2>
      <dl class="pp-points iqf-locked" :inert="locked"><div v-for="[key, value] in paper.points" :key="key"><dt>{{ t(`papers.point.${key}`) }}</dt><dd>{{ value }}</dd></div></dl>
    </section>

    <p class="pp-actions iqf-locked" :inert="locked">
      <a v-if="readerHref" class="pp-primary" :href="readerHref" target="_blank" rel="noopener">{{ t('papers.openPdf') }}</a>
      <a v-else-if="paper.pdf" class="pp-primary" :href="paper.pdf" target="_blank" rel="noopener">{{ t('papers.openPdf') }}</a>
      <a v-if="paper.abs && (!paper.isArxiv || (!readerHref && !paper.pdf))" :class="{ 'pp-primary': !paper.pdf }" :href="paper.abs" target="_blank" rel="noopener">{{ paper.isArxiv ? t('papers.arxivPage') : t('papers.paperPage') }}</a>
      <a v-if="mainCode" :href="mainCode.url" target="_blank" rel="noopener">{{ t('papers.code') }}</a>
      <a :href="listHref">{{ t('paperPage.openInList') }}</a>
    </p>

    <section v-if="hasNext" :inert="locked" class="pp-section pp-next iqf-locked" aria-labelledby="pp-next-h">
      <h2 id="pp-next-h" class="pp-vh">{{ t('paperPage.nextTitle') }}</h2>
      <div v-if="paper.byAuthors?.length" class="pp-next-block">
        <h3>{{ t('paperPage.byAuthorsTitle') }}</h3>
        <div v-for="group in paper.byAuthors" :key="group.page" class="pp-author-group">
          <p class="pp-author-name" lang="en">{{ t('paperPage.byAuthor', { name: group.name }) }}</p>
          <ul class="pp-similar"><li v-for="item in group.papers" :key="item.slug"><a :href="similarHref(item)"><span class="pp-similar-title" lang="en">{{ item.title }}</span><small>{{ zhDate(item.date, true, code) }}</small></a></li></ul>
          <a class="pp-more" :href="authorHref(group)">{{ t('paperPage.allByAuthor', { name: group.name }) }} →</a>
        </div>
      </div>
      <div v-if="paper.topics?.length" class="pp-next-block">
        <h3>{{ t('paperPage.topicsTitle') }}</h3>
        <ul class="pp-topics"><li v-for="topic in paper.topics" :key="topic.id"><a :href="topicHref(topic)">{{ topic.name }}</a></li></ul>
      </div>
    </section>

    <section :inert="locked" class="pp-section iqf-locked" aria-labelledby="pp-class-h">
      <h2 id="pp-class-h">{{ t('papers.classification') }}</h2>
      <dl class="pp-kvs">
        <div><dt>{{ t('papers.relevance') }}</dt><dd><b>{{ paper.relevanceName }}</b><template v-if="paper.reason">　{{ paper.reason }}</template></dd></div>
        <div v-for="[name, value] in classification" :key="name"><dt>{{ name }}</dt><dd>{{ value }}</dd></div>
        <div v-if="paper.code?.length"><dt>{{ t('papers.code') }}</dt><dd class="pp-code"><template v-for="(link, index) in paper.code" :key="link.url"><span v-if="index"> · </span><a :href="link.url" target="_blank" rel="noopener" lang="en">{{ link.label }}</a></template></dd></div>
      </dl>
    </section>

    <section v-if="paper.similar.length" :inert="locked" class="pp-section iqf-locked" aria-labelledby="pp-similar-h">
      <h2 id="pp-similar-h">{{ t('paperPage.similarTitle') }}</h2>
      <ul class="pp-similar"><li v-for="item in paper.similar" :key="item.slug"><a :href="similarHref(item)"><span class="pp-similar-title" lang="en">{{ item.title }}</span><small v-if="item.summary">{{ item.summary }}</small></a></li></ul>
    </section>

    <p class="pp-note iqf-locked" :inert="locked">{{ t('paperPage.note') }} <a :href="link('/arxiv/about')">{{ t('paperPage.aboutLink') }}</a></p>
  </article>
</template>

<style scoped>
.pp-study { display: contents; }
.paper-page { max-inline-size: 1160px; padding-block: 40px 64px; color: var(--ink); }
.paper-page :where(p, h1, h2, h3, dl, dd, ul) { margin: 0; }
.paper-page ul { list-style: none; padding: 0; }
.paper-page a { color: inherit; text-decoration: underline; text-decoration-color: var(--control, var(--rule)); text-underline-offset: 4px; }
.paper-page a:hover { text-decoration-color: currentColor; }
.pp-vh { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.pp-crumbs { font-size: 13.5px; color: var(--muted); }
.pp-crumbs a { color: var(--muted); text-decoration: none; }
.pp-crumbs a:hover, .pp-crumbs a:focus-visible { color: var(--ink); text-decoration: underline; }
.pp-sep { margin-inline: 7px; color: var(--control, var(--muted)); }
.pp-meta { margin-block-start: 20px !important; color: var(--muted); font-size: 14px; line-height: 22px; }
.pp-core { display: inline-flex; align-items: center; gap: 6px; color: var(--ink); font-weight: 600; }
.pp-core::before { content: ''; inline-size: 10px; block-size: 10px; border-radius: 50%; background: var(--accent); border: 1.5px solid var(--ink); }
.pp-title { max-inline-size: 30em; margin-block-start: 8px !important; font-family: var(--font-serif, 'Source Serif 4', Georgia, serif); font-size: clamp(26px, 4vw, 34px); line-height: 1.25; font-weight: 600; letter-spacing: -.01em; }
.pp-authors { margin-block-start: 14px !important; font-size: 15px; line-height: 24px; }
.pp-institutions { margin-block-start: 4px !important; color: var(--muted); font-size: 14px; line-height: 22px; }
.paper-page h2 { font-size: 13.5px; line-height: 20px; font-weight: 600; margin-block-end: 8px; }
.pp-summary { margin-block-start: 28px; padding: 20px 22px; border-radius: 8px; background: var(--surface); }
.pp-tldr { font-size: 17px; line-height: 28px; }
.pp-tldr.is-missing { color: var(--muted); font-size: 15px; line-height: 24px; }
.pp-section { margin-block-start: 28px; }
.pp-abstract { margin: 0; padding-inline-start: 16px; border-inline-start: 3px solid var(--rule); font-size: 15.5px; line-height: 26px; }
.pp-points { display: grid; gap: 12px; }
/* Wide screens: the key points side by side, the classification in two columns, the other lists in a grid. */
.pp-next { display: grid; gap: 28px; }
.pp-next h3 { font-size: 13.5px; line-height: 20px; font-weight: 600; margin-block-end: 8px; }
.pp-author-group + .pp-author-group { margin-block-start: 16px; }
.pp-author-name { color: var(--muted); font-size: 13.5px; line-height: 20px; }
.pp-more { display: inline-block; margin-block-start: 4px; font-size: 14px; line-height: 22px; }
.pp-topics { display: flex; flex-wrap: wrap; gap: 8px; }
.pp-topics a { display: inline-flex; align-items: center; block-size: 34px; padding-inline: 14px; border-radius: 8px; background: var(--surface); font-size: 14px; text-decoration: none; }
.pp-topics a:hover { background: color-mix(in srgb, var(--surface) 88%, var(--ink)); }
.pp-points > div, .pp-kvs > div { display: grid; grid-template-columns: 7.5em minmax(0, 1fr); column-gap: 16px; }
.pp-points dt { font-size: 14px; line-height: 25px; font-weight: 600; }
.pp-points dd { font-size: 15.5px; line-height: 25px; }
.pp-kvs { display: grid; gap: 6px; }
.pp-kvs > div { font-size: 14.5px; line-height: 23px; }
.pp-kvs dt { color: var(--muted); }
.pp-code { overflow-wrap: anywhere; }
.pp-actions { display: flex; flex-wrap: wrap; gap: 10px; margin-block-start: 28px !important; }
.pp-actions a { display: inline-flex; align-items: center; block-size: 38px; padding-inline: 18px; border-radius: 999px; background: var(--surface); font-size: 14px; text-decoration: none; }
.pp-actions a:hover { background: color-mix(in srgb, var(--surface) 88%, var(--ink)); }
.pp-actions .pp-primary { background: var(--ink); color: var(--bg); }
.pp-similar li + li { border-block-start: 1px solid var(--rule); }
.pp-similar a { display: grid; padding-block: 10px; text-decoration: none; }
.pp-similar-title { font-family: var(--font-serif, 'Source Serif 4', Georgia, serif); font-size: 16px; line-height: 23px; font-weight: 600; }
.pp-similar a:hover .pp-similar-title { text-decoration: underline; text-underline-offset: 4px; }
.pp-similar small { color: var(--muted); font-size: 13.5px; line-height: 21px; }
.pp-note { margin-block-start: 36px !important; color: var(--muted); font-size: 13.5px; line-height: 22px; }
@media (min-width: 960px) {
  .pp-points { grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); column-gap: 32px; }
  .pp-points > div { grid-template-columns: minmax(0, 1fr); align-content: start; }
  .pp-kvs { grid-template-columns: 1fr 1fr; column-gap: 40px; }
  .pp-kvs > div:first-child { grid-column: 1 / -1; }
  .pp-next { grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); column-gap: 40px; }
  .pp-next > .pp-next-block:only-child { grid-column: 1 / -1; }
  .pp-section > .pp-similar { display: grid; grid-template-columns: 1fr 1fr; column-gap: 40px; }
  .pp-section > .pp-similar li + li { border-block-start: 0; }
  .pp-section > .pp-similar li { border-block-end: 1px solid var(--rule); }
}
@media (max-width: 640px) {
  .paper-page { padding-block: 24px 48px; }
  .pp-points > div, .pp-kvs > div { grid-template-columns: minmax(0, 1fr); }
  .pp-summary { padding: 16px; }
}
</style>
