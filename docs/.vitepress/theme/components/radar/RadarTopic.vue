<script setup>
// One research direction or one research question from its route params, or with
// `list`, all of them. Built from the site data at build time (scripts/site/
// topic_pages.mjs) as plain HTML, so readers, search engines and AI tools get
// the whole page without JavaScript. The same content is next to the page as
// index.md and data.json.
import { computed } from 'vue'
import { useData, withBase } from 'vitepress'
import { data as summaries } from '../../radarTopics.data.js'
import { useI18n } from '../../i18n/index.js'
import { paperSitePath } from './paperLinks.mjs'

const props = defineProps({ list: Boolean })
const { params } = useData()
const { t, link, code, fmt } = useI18n()
const topic = computed(() => params.value?.topic || null)
const isQuestion = computed(() => topic.value?.kind === 'question')
const all = computed(() => summaries[code.value] || [])
const groups = computed(() => [
  ['questions', all.value.filter((x) => x.kind === 'question')],
  ['domains', all.value.filter((x) => x.kind === 'direction' && x.group === 'domain')],
  ['methods', all.value.filter((x) => x.kind === 'direction' && x.group !== 'domain')],
].filter(([, rows]) => rows.length))
const pageOf = (x) => link(`/arxiv/${x.kind === 'question' ? 'question' : 'topic'}/${x.id}/`)
const self = computed(() => (topic.value ? pageOf(topic.value) : ''))
const paperHref = (p) => withBase(paperSitePath(p.slug, code.value))
const peak = computed(() => Math.max(1, ...(topic.value?.weeks || []).map((w) => w.n)))
// The paper list filtered to this direction (its filters live in the page address).
const listHref = computed(() => `${link('/arxiv/papers')}?range=all&${topic.value.group === 'domain' ? 'domain' : 'method'}=${encodeURIComponent(topic.value.id)}`)
const where = (f) => Object.entries(f.where).map(([k, v]) => `${k} ${v}`).join(', ')
</script>

<template>
  <article class="page topic">
    <nav class="tp-crumbs" :aria-label="t('paperPage.crumbsLabel')"><a :href="link('/arxiv/')">{{ t('paperPage.crumbRadar') }}</a><span aria-hidden="true"> / </span><a v-if="!props.list" :href="link('/arxiv/topic/')">{{ t('topicPage.crumb') }}</a><span v-else>{{ t('topicPage.crumb') }}</span></nav>

    <template v-if="props.list">
      <h1>{{ t('topicPage.listTitle') }}</h1>
      <p class="tp-lead">{{ t('topicPage.listLead') }}</p>
      <p v-if="!groups.length" class="tp-lead">{{ t('topicPage.empty') }}</p>
      <section v-for="[name, rows] in groups" :key="name">
        <h2>{{ t(`topicPage.${name}`) }}</h2>
        <ul class="tp-index">
          <li v-for="x in rows" :key="x.id"><a :href="pageOf(x)"><span>{{ x.name }}</span><small>{{ t('topicPage.count', { n: x.papers, code: x.withCode }) }}</small></a></li>
        </ul>
      </section>
    </template>

    <template v-else-if="topic">
      <h1>{{ isQuestion ? topic.name : t('topicPage.title', { name: topic.name }) }}</h1>
      <p v-if="topic.otherName" class="tp-other" :lang="code === 'zh' ? 'en' : 'zh-CN'">{{ topic.otherName }}</p>
      <p class="tp-lead">{{ t(isQuestion ? 'topicPage.questionLead' : 'topicPage.lead', topic) }}</p>
      <p class="tp-note">{{ t(isQuestion && !topic.reviewed ? 'topicPage.autoNote' : 'topicPage.note') }}</p>
      <p v-if="isQuestion" class="tp-terms"><span>{{ t('topicPage.searchedWith') }}</span><b v-for="k in [...topic.keywords, ...topic.filters]" :key="k">{{ k }}</b></p>

      <template v-if="!isQuestion">
        <section v-if="topic.weeks.length">
          <h2>{{ t('topicPage.weeks') }}</h2>
          <ol class="tp-weeks">
            <li v-for="w in topic.weeks" :key="w.week" :title="t('topicPage.weekOf', { week: w.week, n: w.n })">
              <span class="tp-n">{{ w.n }}</span><i :style="{ blockSize: Math.max(4, Math.round(w.n / peak * 72)) + 'px' }"></i><span class="tp-week">{{ fmt.monthDay(w.week) }}</span>
            </li>
          </ol>
        </section>
        <section v-for="[key, rows] in [['keywords', topic.keywords], ['markets', topic.markets], ['tasks', topic.tasks], ['institutions', topic.institutions], ['authors', topic.authors]].filter(([, r]) => r.length)" :key="key">
          <h2>{{ t(`topicPage.${key}`) }}</h2>
          <ul class="tp-tags"><li v-for="r in rows" :key="r.name">{{ r.name }}<small>{{ r.n }}</small></li></ul>
        </section>
      </template>

      <section v-if="isQuestion && topic.conclusions.length">
        <h2>{{ t('topicPage.conclusions') }}</h2>
        <ul class="tp-plain"><li v-for="c in topic.conclusions" :key="c">{{ c }}</li></ul>
      </section>

      <section v-for="[key, rows] in [['representative', topic.representative], ['latest', topic.latest || []]].filter(([, r]) => r.length)" :key="key">
        <h2>{{ t(`topicPage.${key}`) }}</h2>
        <ol class="tp-papers">
          <li v-for="p in rows" :key="p.id">
            <p class="tp-meta">{{ fmt.date(p.date) }}<template v-if="p.venue"> · {{ p.venue }}</template></p>
            <div>
              <a class="tp-title" :href="paperHref(p)" lang="en">{{ p.title }}</a>
              <p v-if="p.summary" class="tp-summary">{{ p.summary }}</p>
              <p v-if="p.code.length" class="tp-code">{{ t('topicPage.code') }}：<a v-for="u in p.code" :key="u" :href="u" rel="noopener nofollow">{{ u.replace(/^https?:\/\/(www\.)?/, '') }}</a></p>
            </div>
          </li>
        </ol>
      </section>

      <template v-if="isQuestion">
        <section v-if="topic.timeline.length">
          <h2>{{ t('topicPage.timeline') }}</h2>
          <ol class="tp-papers">
            <li v-for="p in topic.timeline" :key="p.id">
              <p class="tp-meta">{{ fmt.date(p.date) }}</p>
              <div><a class="tp-title" :href="paperHref(p)" lang="en">{{ p.title }}</a><p v-if="p.method" class="tp-summary">{{ p.method }}</p></div>
            </li>
          </ol>
        </section>
        <section v-if="topic.representative.some((p) => p.result)">
          <h2>{{ t('topicPage.results') }}</h2>
          <p class="tp-note">{{ t('topicPage.resultsNote') }}</p>
          <dl class="tp-pairs"><template v-for="p in topic.representative.filter((x) => x.result)" :key="p.id"><dt lang="en">{{ p.title }}</dt><dd>{{ p.result }}</dd></template></dl>
        </section>
        <section>
          <h2>{{ t('topicPage.conditions') }}</h2>
          <p class="tp-note">{{ topic.experimentsRead ? t('topicPage.conditionsSome', { n: topic.experimentsRead, total: topic.papers }) : t('topicPage.conditionsNone') }}</p>
          <template v-for="p in topic.representative.filter((x) => x.experiment)" :key="p.id">
            <h3 lang="en">{{ p.title }}</h3>
            <dl class="tp-pairs tp-fields"><template v-for="(f, name) in p.experiment.fields" :key="name"><dt>{{ name }}</dt><dd v-if="f">{{ [].concat(f.value).join('；') }}<small>{{ where(f) }}</small></dd><dd v-else class="tp-missing">{{ t('topicPage.notStated') }}</dd></template></dl>
          </template>
        </section>
        <section v-if="topic.representative.some((p) => p.limitation)">
          <h2>{{ t('topicPage.limitations') }}</h2>
          <dl class="tp-pairs"><template v-for="p in topic.representative.filter((x) => x.limitation)" :key="p.id"><dt lang="en">{{ p.title }}</dt><dd>{{ p.limitation }}</dd></template></dl>
        </section>
      </template>

      <section v-if="!isQuestion && topic.codePapers.length">
        <h2>{{ t('topicPage.codePapers') }}</h2>
        <ul class="tp-plain">
          <li v-for="p in topic.codePapers" :key="p.id"><a :href="paperHref(p)" lang="en">{{ p.title }}</a><span class="tp-code"><a v-for="u in p.code" :key="u" :href="u" rel="noopener nofollow">{{ u.replace(/^https?:\/\/(www\.)?/, '') }}</a></span></li>
        </ul>
      </section>

      <section v-if="topic.reports.length">
        <h2>{{ t('topicPage.reports') }}</h2>
        <p class="tp-note">{{ t('topicPage.matchedByName') }}</p>
        <ul class="tp-plain"><li v-for="r in topic.reports" :key="r.url"><a :href="r.url">{{ r.title }}</a><small v-if="r.broker || r.date">{{ [r.broker, r.date].filter(Boolean).join(' · ') }}</small></li></ul>
      </section>
      <section v-if="!isQuestion && topic.talks.length">
        <h2>{{ t('topicPage.talks') }}</h2>
        <p class="tp-note">{{ t('topicPage.matchedByName') }}</p>
        <ul class="tp-plain"><li v-for="r in topic.talks" :key="r.url + r.title"><a :href="r.url" lang="en" rel="noopener">{{ r.title }}</a><small>{{ [r.conference, r.date].filter(Boolean).join(' · ') }}</small></li></ul>
      </section>

      <section class="tp-agents">
        <h2>{{ t('topicPage.forAgentsTitle') }}</h2>
        <p>{{ t('topicPage.formats') }}：<a :href="self + 'index.md'">Markdown</a> · <a :href="self + 'data.json'">JSON</a></p>
        <p>{{ t('topicPage.forAgents', { tool: isQuestion ? 'discover_papers / compare_papers' : 'topic_overview' }) }}</p>
      </section>
      <nav class="tp-pager"><a v-if="!isQuestion" :href="listHref">{{ t('topicPage.allPapers') }}</a><a :href="link('/arxiv/topic/')">{{ t('topicPage.otherTopics') }}</a></nav>
    </template>
  </article>
</template>

<style scoped>
.topic { max-inline-size: 860px; padding-block: 40px 64px; color: var(--ink); overflow-wrap: anywhere; }
.topic :where(p, h1, h2, h3, ol, ul, dl, dd) { margin: 0; }
.topic :where(ol, ul) { list-style: none; padding: 0; }
.topic a { color: inherit; text-decoration: underline; text-decoration-color: var(--control, var(--rule)); text-underline-offset: 4px; }
.topic a:hover { text-decoration-color: currentColor; }
.tp-crumbs, .tp-crumbs a { font-size: 13.5px; color: var(--muted); }
.topic h1 { margin-block-start: 16px; font-size: clamp(26px, 4vw, 34px); line-height: 1.25; font-weight: 600; letter-spacing: -.01em; }
.topic h2 { margin-block: 40px 12px; font-size: 19px; line-height: 28px; font-weight: 600; }
.topic h3 { margin-block: 20px 8px; font-size: 16px; line-height: 24px; font-weight: 600; font-family: var(--font-serif, 'Source Serif 4', Georgia, serif); }
.tp-other { margin-block-start: 6px !important; color: var(--muted); font-size: 15px; line-height: 24px; }
.tp-lead { margin-block-start: 14px !important; font-size: 16px; line-height: 27px; }
.tp-note { margin-block-start: 10px !important; color: var(--muted); font-size: 13.5px; line-height: 22px; }
.tp-terms { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 8px; margin-block-start: 14px !important; font-size: 13.5px; color: var(--muted); }
.tp-terms b, .tp-tags li { display: inline-flex; align-items: baseline; gap: 6px; padding: 2px 10px; border: 1px solid var(--rule); border-radius: 6px; font-weight: 400; font-size: 14px; line-height: 24px; color: var(--ink); }
.tp-tags { display: flex; flex-wrap: wrap; gap: 8px; }
.tp-tags small { color: var(--muted); font-size: 12.5px; font-variant-numeric: tabular-nums; }
.tp-weeks { display: flex; align-items: flex-end; gap: 6px; padding: 14px 14px 10px !important; border: 1px solid var(--rule); border-radius: 8px; overflow-x: auto; }
.tp-weeks li { flex: 1 0 34px; display: flex; flex-direction: column; align-items: center; justify-content: flex-end; gap: 4px; }
.tp-weeks i { display: block; inline-size: 100%; max-inline-size: 36px; background: var(--brand, #1f5c45); border-radius: 3px 3px 0 0; }
.tp-n { font-size: 12.5px; line-height: 16px; font-variant-numeric: tabular-nums; }
.tp-week { color: var(--muted); font-size: 11.5px; line-height: 16px; white-space: nowrap; }
.tp-index li + li { border-block-start: 1px solid var(--rule); }
.tp-index a { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 2px 20px; padding-block: 11px; text-decoration: none; }
.tp-index span { font-size: 16.5px; line-height: 25px; font-weight: 600; }
.tp-index a:hover span { text-decoration: underline; text-underline-offset: 4px; }
.tp-index small { color: var(--muted); font-size: 13.5px; line-height: 25px; }
.tp-papers li { display: grid; grid-template-columns: 112px minmax(0, 1fr); gap: 16px; padding-block: 14px; border-block-start: 1px solid var(--rule); }
.tp-meta { color: var(--muted); font-size: 13.5px; line-height: 25px; font-variant-numeric: tabular-nums; }
.tp-title { font-family: var(--font-serif, 'Source Serif 4', Georgia, serif); font-size: 17px; line-height: 25px; font-weight: 600; text-decoration: none !important; }
.tp-title:hover { text-decoration: underline !important; }
.tp-summary { margin-block-start: 4px !important; font-size: 14.5px; line-height: 23px; }
.tp-code { display: flex; flex-wrap: wrap; gap: 4px 12px; margin-block-start: 4px !important; color: var(--muted); font-size: 13.5px; line-height: 22px; }
.tp-plain li { display: flex; flex-direction: column; gap: 2px; padding-block: 10px; border-block-start: 1px solid var(--rule); font-size: 15px; line-height: 24px; }
.tp-plain small { color: var(--muted); font-size: 13px; }
.tp-pairs dt { padding-block-start: 12px; border-block-start: 1px solid var(--rule); font-family: var(--font-serif, 'Source Serif 4', Georgia, serif); font-size: 15.5px; line-height: 24px; font-weight: 600; }
.tp-pairs dd { padding-block: 4px 12px; font-size: 14.5px; line-height: 23px; }
.tp-fields dt { font-family: inherit; font-size: 13.5px; font-weight: 500; color: var(--muted); }
.tp-fields small { margin-inline-start: 8px; color: var(--muted); font-size: 12.5px; }
.tp-missing { color: var(--muted); }
.tp-agents p { font-size: 14.5px; line-height: 24px; }
.tp-pager { display: flex; flex-wrap: wrap; gap: 20px; margin-block-start: 32px; font-size: 14.5px; }
@media (max-width: 640px) {
  .tp-papers li { grid-template-columns: 1fr; gap: 2px; }
}
</style>
