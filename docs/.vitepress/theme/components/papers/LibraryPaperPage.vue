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
    <nav class="pp-crumbs" :aria-label="t('libPaper.crumbsLabel')"><a :href="link('/atlas/')">{{ t('libPaper.crumbAtlas') }}</a><span aria-hidden="true"> / </span><span>{{ meeting ? t('libPaper.crumbMeeting') : t('libPaper.crumbVenue') }}</span></nav>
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

<style scoped>
.paper-page { max-inline-size: 760px; padding-block: 40px 64px; color: var(--ink); }
.paper-page :where(p, h1, h2, dl, dd, ul) { margin: 0; }
.paper-page ul { list-style: none; padding: 0; }
.paper-page a { color: inherit; text-decoration: underline; text-decoration-color: var(--control, var(--rule)); text-underline-offset: 4px; }
.paper-page a:hover { text-decoration-color: currentColor; }
.pp-vh { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.pp-crumbs { font-size: 13.5px; color: var(--muted); }
.pp-crumbs a { color: var(--muted); }
.pp-meta { margin-block-start: 20px !important; color: var(--muted); font-size: 14px; line-height: 22px; }
.pp-meta a { color: var(--muted); }
.pp-title { margin-block-start: 8px !important; font-family: var(--font-serif, 'Source Serif 4', Georgia, serif); font-size: clamp(26px, 4vw, 34px); line-height: 1.25; font-weight: 600; letter-spacing: -.01em; }
.pp-title-zh { margin-block-start: 8px !important; font-size: 18px; line-height: 28px; font-weight: 600; }
.pp-authors { margin-block-start: 14px !important; font-size: 15px; line-height: 24px; }
.paper-page h2 { font-size: 13.5px; line-height: 20px; font-weight: 600; margin-block-end: 8px; }
.pp-summary { margin-block-start: 28px; padding: 20px 22px; border-radius: 8px; background: var(--surface); }
.pp-tldr { font-size: 17px; line-height: 28px; }
.pp-tldr.is-missing { color: var(--muted); font-size: 15px; line-height: 24px; }
.pp-gen { margin-block-start: 10px !important; color: var(--muted); font-size: 13px; line-height: 20px; }
.pp-section { margin-block-start: 28px; }
.pp-kvs { display: grid; gap: 6px; }
.pp-kvs > div { display: grid; grid-template-columns: 7.5em minmax(0, 1fr); column-gap: 16px; font-size: 14.5px; line-height: 23px; }
.pp-kvs dt { color: var(--muted); }
.pp-code { overflow-wrap: anywhere; }
.pp-actions { display: flex; flex-wrap: wrap; gap: 10px; margin-block-start: 28px !important; }
.pp-actions a { display: inline-flex; align-items: center; block-size: 38px; padding-inline: 18px; border-radius: 999px; background: var(--surface); font-size: 14px; text-decoration: none; }
.pp-actions a:hover { background: color-mix(in srgb, var(--surface) 88%, var(--ink)); }
.pp-actions .pp-primary { background: var(--ink); color: var(--bg); }
.pp-similar li + li { border-block-start: 1px solid var(--rule); }
.pp-similar a, .pp-similar-plain { display: grid; padding-block: 10px; text-decoration: none; }
.pp-similar-title { font-family: var(--font-serif, 'Source Serif 4', Georgia, serif); font-size: 16px; line-height: 23px; font-weight: 600; }
.pp-similar a:hover .pp-similar-title { text-decoration: underline; text-underline-offset: 4px; }
.pp-similar small { color: var(--muted); font-size: 13.5px; line-height: 21px; }
.pp-note { margin-block-start: 36px !important; color: var(--muted); font-size: 13.5px; line-height: 22px; }
@media (max-width: 640px) {
  .paper-page { padding-block: 24px 48px; }
  .pp-kvs > div { grid-template-columns: minmax(0, 1fr); }
  .pp-summary { padding: 16px; }
}
</style>
