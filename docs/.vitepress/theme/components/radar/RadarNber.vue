<script setup>
import RadarNav from '../RadarNav.vue'
import { computed, ref } from 'vue'
import { withBase } from 'vitepress'
import { useI18n } from '../../i18n/index.js'
import { data as papers } from '../../radarNber.data.js'
import { paperSitePath } from './paperLinks.mjs'

const { t, code } = useI18n()
const query = ref('')
const summary = (paper) => paper[code.value] || ''
const results = computed(() => {
  const q = query.value.trim().toLowerCase()
  if (!q) return papers
  return papers.filter(p => [p.number, p.title, ...p.authors, summary(p)].join(' ').toLowerCase().includes(q))
})
</script>

<template>
  <article class="page nber">
    <h1>{{ t('radar.nberTitle') }}</h1>
    <p class="intro">{{ t('radar.nberIntro') }}</p>
    <RadarNav />
    <div v-if="papers.length" class="tools">
      <input v-model="query" type="search" :aria-label="t('radar.nberSearch')" :placeholder="t('radar.nberSearch')">
      <span role="status">{{ t('radar.nberCount', { n: results.length }) }}</span>
    </div>
    <ol v-if="results.length">
      <li v-for="p in results" :key="p.id">
        <div class="meta">
          <time :datetime="p.date">{{ p.date }}</time>
          <a :href="`https://www.nber.org/papers/${p.number}`">NBER {{ p.number }} <span aria-hidden="true">↗</span></a>
        </div>
        <div>
          <h2 lang="en"><a :href="withBase(paperSitePath(p.id, code))">{{ p.title }}</a></h2>
          <p class="authors">{{ p.authors.join(' · ') }}</p>
          <p v-if="summary(p)">{{ summary(p) }}</p>
        </div>
      </li>
    </ol>
    <p v-else>{{ papers.length ? t('radar.nberEmpty') : t('radar.nberUnavailable') }}</p>
  </article>
</template>

<style scoped>
.nber { max-inline-size: 980px; padding-block: 36px 64px; overflow-wrap: anywhere; }
.nber :where(h1,h2,ol,p) { margin: 0; }
.nber h1 { font-size: clamp(28px, 4vw, 38px); line-height: 1.25; }
.nber p { margin-block-start: 8px; line-height: 1.7; }
.intro { max-inline-size: 72ch; }
.tools, .authors, .meta, .intro { color: var(--muted); }
.tools { display: flex; align-items: center; gap: 16px; margin-block: 24px 16px; white-space: nowrap; }
.tools input { flex: 1; min-inline-size: 0; background: var(--bg); color: var(--ink); border: 1px solid var(--control); border-radius: var(--radius); padding: 10px 16px; font: inherit; }
.nber ol { list-style: none; padding: 0; }
.nber li { display: grid; grid-template-columns: 140px minmax(0, 1fr); gap: 20px; padding-block: 22px; border-block-start: 1px solid var(--rule); }
.meta { display: flex; flex-direction: column; gap: 6px; font-variant-numeric: tabular-nums; }
.nber h2 { font: 600 clamp(20px, 2vw, 24px)/1.25 var(--font-serif); }
.nber a { color: var(--ink); text-underline-offset: 4px; }
.meta a, .nber a:hover { text-decoration: underline; }
.authors, .meta { font-size: .92rem; }
@media (max-width: 640px) {
  .nber li { grid-template-columns: 1fr; gap: 8px; }
  .meta { flex-direction: row; gap: 16px; }
}
</style>
