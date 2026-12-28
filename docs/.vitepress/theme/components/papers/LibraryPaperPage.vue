<script setup>
// One AI × finance paper that is not on the paper radar, on its own page (/paper/<slug>/,
// /en/paper/<slug>/): a venue library paper or a finance meeting paper. Everything comes from
// the route params written at build time (scripts/site/paper_library.mjs), so the page is
// complete without JavaScript. Layout and styles follow the radar's paper page.
import { computed } from 'vue'
import { useData, withBase } from 'vitepress'
import { useI18n } from '../../i18n/index.js'

const { params } = useData()
const { t, link, code } = useI18n()
const paper = computed(() => params.value?.libraryPaper || null)
// Site paths in the route params carry the language but not the site base (GitHub Pages).
const site = (href) => (href && href.startsWith('/') ? withBase(href) : href)
const meeting = computed(() => paper.value?.kind === 'meeting')
const yearLabel = computed(() => paper.value?.meetingYear || paper.value?.year || '')
const mapHref = computed(() => `${link('/atlas/')}?focus=${encodeURIComponent(paper.value?.slug || '')}#map`)
const classification = computed(() => {
  const p = paper.value
  if (!p) return []
  return [
    [t('libPaper.venue'), [p.venue, yearLabel.value].filter(Boolean).join(' ')],
    [t('libPaper.stage'), p.stage ? t(`atlas.stage.${p.stage}`) : ''],
    [t('libPaper.segment'), p.segment ? t(`atlas.segment.${p.segment}`) : ''],
    [t('libPaper.assets'), p.assets.map((a) => t(`libPaper.asset.${a}`)).join(' · ')],
    [t('libPaper.cites'), p.cites !== null && p.cites !== undefined ? t('libPaper.citesValue', { n: p.cites, date: p.citesDate }) : ''],
  ].filter(([, value]) => value)
})
const summaryNote = computed(() => (meeting.value && code.value === 'zh' ? t('libPaper.meetingNote') : t('libPaper.generatedNote')))
</script>

<template>
  <article v-if="paper" class="page paper-page" :data-locale="code">
    <nav class="pp-crumbs" :aria-label="t('libPaper.crumbsLabel')"><a :href="link('/atlas/')">{{ t('libPaper.crumbAtlas') }}</a><span class="pp-sep" aria-hidden="true">›</span><span>{{ meeting ? t('libPaper.crumbMeeting') : paper.workshop ? t('libPaper.crumbWorkshop') : t('libPaper.crumbVenue') }}</span></nav>
    <p class="pp-meta">{{ paper.venue }} {{ yearLabel }}<template v-if="paper.session"> · <a v-if="paper.sessionHref" :href="site(paper.sessionHref)">{{ paper.session }}</a><template v-else>{{ paper.session }}</template></template></p>
    <h1 class="pp-title" :lang="/[一-鿿]/.test(paper.title) ? 'zh' : 'en'">{{ paper.title }}</h1>
    <p v-if="code === 'zh' && paper.titleZh && paper.titleZh !== paper.title" class="pp-title-zh"><span class="pp-vh">{{ t('libPaper.titleZh') }}: </span>{{ paper.titleZh }}</p>
    <p v-if="paper.authors.length" class="pp-authors"><span class="pp-vh">{{ t('libPaper.authorsTitle') }}: </span>{{ paper.authors.join(', ') }}</p>

    <section class="pp-summary" aria-labelledby="pp-summary-h">
      <h2 id="pp-summary-h">{{ t('libPaper.summaryTitle') }}</h2>
      <template v-if="paper.summary">
        <p class="pp-tldr">{{ paper.summary }}</p>
        <p class="pp-gen">{{ summaryNote }}</p>
      </template>
      <p v-else class="pp-tldr is-missing">{{ t('libPaper.noSummary') }}</p>
    </section>

    <p class="pp-actions">
      <a v-if="paper.original" class="pp-primary" :href="paper.original" target="_blank" rel="noopener">{{ t('libPaper.openOriginal') }}</a>
      <a v-if="paper.doiHref && paper.doiHref !== paper.original" :href="paper.doiHref" target="_blank" rel="noopener">{{ t('libPaper.doi') }}</a>
      <a v-if="paper.arxivHref && paper.arxivHref !== paper.original" :href="paper.arxivHref" target="_blank" rel="noopener">{{ t('libPaper.arxiv') }}</a>
      <a v-if="paper.sessionHref" :href="site(paper.sessionHref)">{{ t('libPaper.openSession') }}</a>
      <a v-if="paper.onMap" :href="mapHref">{{ t('libPaper.inMap') }}</a>
    </p>

    <section class="pp-section" aria-labelledby="pp-class-h">
      <h2 id="pp-class-h">{{ t('libPaper.classification') }}</h2>
      <dl class="pp-kvs">
        <div v-for="[name, value] in classification" :key="name"><dt>{{ name }}</dt><dd>{{ value }}</dd></div>
        <div v-if="paper.doi"><dt>DOI</dt><dd class="pp-code"><a :href="paper.doiHref" target="_blank" rel="noopener">{{ paper.doi }}</a></dd></div>
      </dl>
    </section>

    <section v-if="paper.similar.length" class="pp-section" aria-labelledby="pp-similar-h">
      <h2 id="pp-similar-h">{{ t('libPaper.similarTitle') }}</h2>
      <ul class="pp-similar">
        <li v-for="item in paper.similar" :key="item.title + item.href">
          <a v-if="item.href" :href="site(item.href)" :target="item.href.startsWith('http') ? '_blank' : undefined" :rel="item.href.startsWith('http') ? 'noopener' : undefined"><span class="pp-similar-title">{{ item.title }}</span><small>{{ item.venue }} {{ item.year }}</small></a>
          <span v-else class="pp-similar-plain"><span class="pp-similar-title">{{ item.title }}</span><small>{{ item.venue }} {{ item.year }}</small></span>
        </li>
      </ul>
    </section>

    <p class="pp-note">{{ t('libPaper.note') }} <a :href="link('/atlas/')">{{ t('libPaper.aboutAtlas') }}</a></p>
  </article>
</template>

<style scoped src="./paperPage.css"></style>
