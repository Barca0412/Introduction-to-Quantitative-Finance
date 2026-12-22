<script setup>
// One journal paper on its own page (/library/paper/<slug>/, /en/library/paper/<slug>/): a paper
// of 研报库 → 学术论文 → 顶刊新论文. Everything comes from the route params written at build time
// (scripts/site/journal_pages.mjs), so the page is complete without JavaScript. It shows the
// title, the authors, our own summary and the tags, and for a paper whose data was read from its
// full text the sample, the variables and the sources; never the abstract or the full text.
// Layout and styles are those of the research map's paper page (papers/paperPage.css).
import { computed } from 'vue'
import { useData, withBase } from 'vitepress'
import { useI18n } from '../../i18n/index.js'
import { journalSitePath } from './journalPaper.mjs'

const { params } = useData()
const { t, link, code, fmt, isZh } = useI18n()
const paper = computed(() => params.value?.journalPaper || null)
const date = computed(() => {
  const d = paper.value?.date || ''
  if (!d) return ''
  return isZh.value ? `${d.slice(0, 4)} 年 ${Number(d.slice(5, 7))} 月 ${Number(d.slice(8, 10))} 日` : fmt.date(d)
})
const list = computed(() => link('/library/papers'))
const zhText = (text) => /[㐀-鿿]/.test(text)
const sep = computed(() => (isZh.value ? '、' : ', '))
const colon = computed(() => (isZh.value ? '：' : ': '))
const full = computed(() => paper.value?.data || null)
const coined = computed(() => Boolean(full.value && [...full.value.groups.flatMap((g) => g.items), ...full.value.controls].some((v) => v.coined)))
// The two groups every reader looks for first are open; the long ones open on a click.
const OPEN = ['dependent', 'explanatory']
</script>

<template>
  <article v-if="paper" class="page paper-page" :data-locale="code">
    <nav class="pp-crumbs" :aria-label="t('resources.jpCrumbsLabel')"><a :href="link('/library/')">{{ t('resources.jpCrumbLibrary') }}</a><span aria-hidden="true"> / </span><a :href="list">{{ t('resources.jpCrumbPapers') }}</a><span aria-hidden="true"> / </span><a :href="`${list}?inst=${paper.journalId}`">{{ paper.journal }}</a></nav>
    <p class="pp-meta">{{ date }} · {{ paper.journal }}<template v-if="paper.ai"> · <span class="pp-core">{{ t('resources.jpAi') }}</span></template></p>
    <h1 class="pp-title" :lang="zhText(paper.title) ? 'zh' : 'en'">{{ paper.title }}</h1>
    <p v-if="paper.original" class="pp-title-zh" :lang="zhText(paper.original) ? 'zh' : 'en'"><span class="pp-vh">{{ t('resources.jpOriginalTitle') }}: </span>{{ paper.original }}</p>
    <p v-if="paper.authors.length" class="pp-authors"><span class="pp-vh">{{ t('resources.jpAuthors') }}: </span>{{ paper.authors.join(sep) }}</p>

    <section class="pp-summary" aria-labelledby="pp-summary-h">
      <h2 id="pp-summary-h">{{ t('resources.jpSummary') }}</h2>
      <template v-if="paper.summary">
        <p class="pp-tldr">{{ paper.summary }}</p>
        <p class="pp-gen">{{ t('resources.jpSummaryNote') }}</p>
      </template>
      <p v-else class="pp-tldr is-missing">{{ t('resources.jpNoSummary') }}</p>
    </section>

    <p class="pp-actions">
      <a v-if="paper.url" class="pp-primary" :href="paper.url" target="_blank" rel="noopener">{{ t('resources.jpOpenOriginal') }} ↗</a>
      <a :href="`${list}#paper=${encodeURIComponent(paper.slug)}`">{{ t('resources.jpOpenInList') }}</a>
    </p>

    <section class="pp-section" aria-labelledby="pp-class-h">
      <h2 id="pp-class-h">{{ paper.tagged ? t('resources.jpAngle') : t('resources.jpInfo') }}</h2>
      <dl class="pp-kvs">
        <div v-for="facet in paper.facets" :key="facet.key"><dt>{{ t(`resources.jlTag_${facet.key}`) }}</dt><dd><span v-if="facet.note" class="pp-data-note">{{ facet.note }}</span><template v-for="(value, index) in facet.values" :key="value.id"><span v-if="index"> · </span><a :href="`${list}?${facet.param}=${value.id}`" :title="t('resources.jpFilterBy', { name: value.name })">{{ value.name }}</a></template></dd></div>
        <div v-if="paper.theory"><dt>{{ t('resources.jlTheory') }}</dt><dd>{{ paper.theory }}</dd></div>
        <div v-if="paper.datasets.length"><dt>{{ t('resources.jlDatasets') }}</dt><dd>{{ paper.datasets.join(sep) }}</dd></div>
        <div v-if="paper.newData"><dt>{{ t('resources.jlNewData') }}</dt><dd>{{ t('resources.jpNewDataValue') }}</dd></div>
        <div><dt>{{ t('resources.jpJournal') }}</dt><dd>{{ paper.journal }}</dd></div>
        <div><dt>{{ t('resources.jpDate') }}</dt><dd>{{ date }}</dd></div>
        <div v-if="paper.doi"><dt>DOI</dt><dd class="pp-code"><a :href="paper.url" target="_blank" rel="noopener">{{ paper.doi }}</a></dd></div>
      </dl>
    </section>

    <section v-if="full" class="pp-section pp-data" aria-labelledby="pp-data-h">
      <h2 id="pp-data-h">{{ t('resources.jpData') }}</h2>
      <dl class="pp-kvs">
        <div><dt>{{ t('resources.jpSample') }}</dt><dd>{{ full.sample }}</dd></div>
        <div v-if="full.period"><dt>{{ t('resources.jpPeriod') }}</dt><dd>{{ full.period }}</dd></div>
        <div v-if="full.filters.length"><dt>{{ t('resources.jpFilters') }}</dt><dd><ol class="pp-steps"><li v-for="(step, index) in full.filters" :key="index">{{ step }}</li></ol></dd></div>
        <div v-if="full.sources.length"><dt>{{ t('resources.jpSources') }}</dt><dd><ul class="pp-sources"><li v-for="source in full.sources" :key="source.name"><strong>{{ source.name }}</strong><template v-if="source.provides">{{ colon }}{{ source.provides }}</template><small v-if="source.page" class="pp-page">{{ t('resources.jpPage', { n: source.page }) }}</small></li></ul></dd></div>
      </dl>
      <details v-for="group in full.groups" :key="group.role" class="pp-vars" :open="OPEN.includes(group.role)">
        <summary>{{ t(`resources.jpRole_${group.role}`) }}<span class="pp-count">{{ group.items.length }}</span></summary>
        <ul>
          <li v-for="(item, index) in group.items" :key="index">
            <p class="pp-var-name">{{ item.name }}<code v-if="item.symbol">{{ item.symbol }}</code><span v-if="item.coined" aria-hidden="true"> ※</span><small v-if="item.page" class="pp-page">{{ t('resources.jpPage', { n: item.page }) }}</small></p>
            <p class="pp-var-how" :class="{ 'is-missing': !item.measure }">{{ item.measure || t('resources.jpNoMeasure') }}</p>
          </li>
        </ul>
      </details>
      <details v-if="full.controls.length" class="pp-vars" open>
        <summary>{{ t('resources.jpControls') }}<span class="pp-count">{{ full.controls.length }}</span></summary>
        <p class="pp-controls"><template v-for="(item, index) in full.controls" :key="index"><span v-if="index">{{ sep }}</span><span class="pp-control">{{ item.name }}<code v-if="item.symbol">{{ item.symbol }}</code><span v-if="item.coined" aria-hidden="true"> ※</span></span></template></p>
      </details>
      <p class="pp-gen">{{ t('resources.jpDataNote') }}<template v-if="coined"> {{ t('resources.jpCoined') }}</template></p>
    </section>

    <section v-if="paper.related.length" class="pp-section" aria-labelledby="pp-similar-h">
      <h2 id="pp-similar-h">{{ t('resources.jpRelated') }}</h2>
      <ul class="pp-similar">
        <li v-for="item in paper.related" :key="item.slug">
          <a :href="withBase(journalSitePath(item.slug, code))"><span class="pp-similar-title" :lang="zhText(item.title) ? 'zh' : 'en'">{{ item.title }}</span><small>{{ item.journal }} · {{ item.date }}</small></a>
        </li>
      </ul>
    </section>

    <p v-if="paper.atlasPath" class="pp-note">{{ t('resources.jpAtlas') }}<a :href="withBase(paper.atlasPath)">{{ t('resources.jpAtlasLink') }}</a></p>
    <p class="pp-note">{{ t('resources.jpNote') }}</p>
  </article>
</template>

<style scoped src="../papers/paperPage.css"></style>
<style scoped>
/* The yellow dot of the radar's paper page (its "core" mark), here for papers that use or study AI. */
.pp-core { display: inline-flex; align-items: center; gap: 6px; color: var(--ink); font-weight: 600; }
.pp-core::before { content: ''; inline-size: 10px; block-size: 10px; border-radius: 50%; background: var(--accent); border: 1.5px solid var(--ink); }
.pp-note + .pp-note { margin-block-start: 10px !important; }
/* The data description on its own line; the kinds of data follow, smaller, as links to the list. */
.pp-data-note { display: block; }
.pp-data-note ~ a, .pp-data-note ~ span { color: var(--muted); font-size: 13.5px; }
/* Data & Variables: what was read from the full text. Groups are separated by thin rules; a group
   opens and closes on its heading line. */
.pp-steps, .pp-sources { margin: 0; padding: 0; list-style: none; display: grid; gap: 4px; }
.pp-steps { counter-reset: step; }
.pp-steps li { counter-increment: step; display: grid; grid-template-columns: 1.6em minmax(0, 1fr); }
.pp-steps li::before { content: counter(step) '.'; color: var(--muted); font-variant-numeric: tabular-nums; }
.pp-page { margin-inline-start: 8px; color: var(--muted); font-size: 12.5px; font-weight: 400; white-space: nowrap; }
.pp-vars { margin-block-start: 14px; border-block-start: 1px solid var(--rule); }
.pp-vars summary { display: flex; align-items: center; gap: 8px; padding-block: 10px; cursor: pointer; font-size: 14.5px; line-height: 22px; font-weight: 600; list-style: none; }
.pp-vars summary::-webkit-details-marker { display: none; }
.pp-vars summary::after { content: '+'; margin-inline-start: auto; color: var(--muted); font-weight: 400; font-size: 18px; line-height: 22px; }
.pp-vars[open] summary::after { content: '−'; }
.pp-vars summary:hover { text-decoration: underline; text-underline-offset: 4px; }
.pp-count { padding-inline: 7px; border-radius: 6px; background: var(--surface); color: var(--muted); font-size: 12.5px; line-height: 20px; font-weight: 400; font-variant-numeric: tabular-nums; }
.pp-vars > ul { display: grid; gap: 12px; padding-block-end: 6px !important; }
.pp-var-name { font-size: 14.5px; line-height: 23px; font-weight: 600; }
.pp-var-how { margin-block-start: 2px !important; font-size: 14.5px; line-height: 23px; }
.pp-var-how.is-missing { color: var(--muted); font-size: 13.5px; }
.pp-vars code { margin-inline-start: 6px; padding: 1px 6px; border-radius: 6px; background: var(--surface); font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace); font-size: 12.5px; font-weight: 400; overflow-wrap: anywhere; }
.pp-controls { padding-block-end: 6px; font-size: 14.5px; line-height: 28px; }
.pp-data > .pp-gen { margin-block-start: 14px !important; padding-block-start: 12px; border-block-start: 1px solid var(--rule); }
</style>
