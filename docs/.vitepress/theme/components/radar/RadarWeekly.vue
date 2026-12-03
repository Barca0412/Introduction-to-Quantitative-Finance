<script setup>
// The weekly digests (English only): one week from its route params, or with `list`, all weeks.
// Built from the site data at build time; the page is complete without JavaScript.
import { computed } from 'vue'
import { useData, withBase } from 'vitepress'
import { data as allWeeks } from '../../radarWeeks.data.js'
import { paperSitePath } from './paperLinks.mjs'
import { weekTitle, weekRange } from './weekText.mjs'

const props = defineProps({ list: Boolean })
const { params } = useData()
const week = computed(() => params.value?.digest || null)
const paperHref = (p) => withBase(paperSitePath(p.slug, 'en'))
const weekHref = (id) => withBase(`/en/arxiv/weekly/${id}/`)
const listHref = (w) => withBase(`/en/arxiv/papers?range=week&date=${w.from}`)
</script>

<template>
  <article class="page weekly">
    <nav class="wk-crumbs" aria-label="Breadcrumb"><a :href="withBase('/en/arxiv/')">FinPaperRadar</a><span aria-hidden="true"> / </span><a v-if="!props.list" :href="withBase('/en/arxiv/weekly/')">Weekly digests</a><span v-else>Weekly digests</span></nav>
    <template v-if="props.list">
      <h1>Weekly AI in finance paper digests</h1>
      <p class="wk-lead">Each week's core papers: research that uses AI methods to study finance problems, picked from arXiv, NBER working papers and the accepted-paper lists of top conferences. Every paper links to its own page with a summary; English summaries are still being added for some papers.</p>
      <ul class="wk-weeks">
        <li v-for="w in allWeeks" :key="w.id"><a :href="weekHref(w.id)"><span class="wk-week-title">{{ weekTitle(w) }}</span><small>{{ w.coreCount }} core {{ w.coreCount === 1 ? 'paper' : 'papers' }} of {{ w.papers }}<template v-if="w.current"> · in progress</template></small></a></li>
      </ul>
    </template>
    <template v-else-if="week">
      <h1>{{ weekTitle(week) }}</h1>
      <p class="wk-lead">Issue {{ week.issue }} of the FinPaperRadar weekly digest. Of the {{ week.papers }} AI-in-finance {{ week.papers === 1 ? 'paper' : 'papers' }} from {{ weekRange(week) }}, picked from arXiv, NBER working papers and conference acceptance lists, {{ week.core.length }} {{ week.core.length === 1 ? 'is' : 'are' }} core: the research question is a finance question and AI is the method. They are listed below. <template v-if="week.current">This week is still in progress; the page updates every day.</template></p>
      <p class="wk-actions"><a :href="listHref(week)">All {{ week.papers }} papers of this week in the paper list</a></p>
      <ol v-if="week.core.length" class="wk-papers">
        <li v-for="p in week.core" :key="p.slug">
          <a class="wk-title" :href="paperHref(p)" lang="en">{{ p.title }}</a>
          <p v-if="p.summary" class="wk-summary">{{ p.summary }}</p>
          <p v-else class="wk-summary is-missing">English summary not written yet; it is added by the daily update.</p>
          <p class="wk-meta">{{ [p.domains.join(' · '), p.tasks.join(' · '), p.methods.join(' · '), p.venue].filter(Boolean).join(' — ') }}</p>
        </li>
      </ol>
      <p v-else class="wk-summary is-missing">No core papers this week yet.</p>
      <nav class="wk-pager" aria-label="Other weeks"><a v-if="week.older" :href="weekHref(week.older)">← Earlier week</a><a :href="withBase('/en/arxiv/weekly/')">All weeks</a><a v-if="week.newer" :href="weekHref(week.newer)">Later week →</a></nav>
      <p class="wk-note">Summaries are written by a language model from each paper's title and abstract and may contain mistakes. Please read and cite the original papers.</p>
    </template>
  </article>
</template>

<style scoped>
.weekly { max-inline-size: 780px; padding-block: 40px 64px; color: var(--ink); }
.weekly :where(p, h1, ol, ul) { margin: 0; }
.weekly :where(ol, ul) { list-style: none; padding: 0; }
.weekly a { color: inherit; text-decoration: underline; text-decoration-color: var(--control, var(--rule)); text-underline-offset: 4px; }
.weekly a:hover { text-decoration-color: currentColor; }
.wk-crumbs { font-size: 13.5px; color: var(--muted); }
.wk-crumbs a { color: var(--muted); }
.weekly h1 { margin-block-start: 16px; font-size: clamp(26px, 4vw, 34px); line-height: 1.2; font-weight: 600; letter-spacing: -.01em; }
.wk-lead { margin-block-start: 14px !important; font-size: 16px; line-height: 26px; color: var(--muted); }
.wk-actions { margin-block-start: 14px !important; font-size: 14.5px; }
.wk-papers { margin-block-start: 24px; counter-reset: wk; }
.wk-papers li { padding-block: 16px; border-block-start: 1px solid var(--rule); }
.wk-title { font-family: var(--font-serif, 'Source Serif 4', Georgia, serif); font-size: 18px; line-height: 26px; font-weight: 600; text-decoration: none !important; }
.wk-title:hover { text-decoration: underline !important; }
.wk-summary { margin-block-start: 6px !important; font-size: 15px; line-height: 24px; }
.wk-summary.is-missing { color: var(--muted); }
.wk-meta { margin-block-start: 6px !important; color: var(--muted); font-size: 13px; line-height: 20px; }
.wk-weeks { margin-block-start: 24px; }
.wk-weeks li + li { border-block-start: 1px solid var(--rule); }
.wk-weeks a { display: grid; padding-block: 12px; text-decoration: none; }
.wk-week-title { font-size: 17px; line-height: 25px; font-weight: 600; }
.wk-weeks a:hover .wk-week-title { text-decoration: underline; text-underline-offset: 4px; }
.wk-weeks small { color: var(--muted); font-size: 13.5px; }
.wk-pager { display: flex; flex-wrap: wrap; gap: 20px; margin-block-start: 28px; font-size: 14.5px; }
.wk-note { margin-block-start: 28px !important; color: var(--muted); font-size: 13.5px; line-height: 22px; }
</style>
