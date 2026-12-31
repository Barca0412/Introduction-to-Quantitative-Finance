<script setup>
import { computed, ref } from 'vue'
import { withBase } from 'vitepress'
import LoginCut from '../auth/LoginCut.vue'
import { beforeElement } from '../auth/cut.mjs'
import { auth, signedIn } from '../../auth.js'
import { useI18n } from '../../i18n/index.js'
import { orgLabel } from '../../orgNames.mjs'
import { data as papers } from '../../radarNber.data.js'
import { paperSitePath } from './paperLinks.mjs'
import { pageSearch } from '../../pageSearch.mjs'
import SearchMark from '../SearchMark.vue'

const root = ref(null)
const locked = computed(() => auth.ready && !signedIn.value)
const cut = () => beforeElement(root.value, root.value?.querySelector('.nber-list > li:nth-child(4)'))
const { t, code } = useI18n()
const query = ref('')
const summary = (paper) => paper[code.value] || ''
// Every word, in either language (pageSearch.mjs); papers whose title has them first.
const search = pageSearch((p) => [p.number, p.title, p.authors, p.zh, p.en, p.institutions?.en], (p) => p.title)
const results = computed(() => (query.value.trim() ? search.titleFirst(papers.filter(search.matcher(query.value)), query.value) : papers))
</script>

<template>
  <article ref="root" class="page nber">
    <LoginCut :target="root" :cut="cut" :title="t('auth.cutNberTitle')" :lead="t('auth.cutNberLead', { n: results.length })" />
    <h1>{{ t('radar.nberTitle') }}</h1>
    <p class="intro">{{ t('radar.nberIntro') }}</p>
    <div v-if="papers.length" class="tools">
      <input v-model="query" type="search" :data-results="results.length" :aria-label="t('radar.nberSearch')" :placeholder="t('radar.nberSearch')">
      <span role="status">{{ t('radar.nberCount', { n: results.length }) }}</span>
    </div>
    <ol v-if="results.length" class="nber-list">
      <li v-for="(p, i) in results" :key="p.id" :inert="locked && i >= 3 || undefined">
        <div class="meta">
          <time :datetime="p.date">{{ p.date }}</time>
          <a :href="`https://www.nber.org/papers/${p.number}`">NBER {{ p.number }}</a>
        </div>
        <div>
          <h2 lang="en"><a :href="withBase(paperSitePath(p.id, code))"><SearchMark :text="p.title" :q="query" /></a></h2>
          <p class="authors">{{ p.authors.join(' · ') }}</p>
          <p v-if="p.institutions?.[code]?.length || p.institutions?.en?.length" class="authors">{{ (p.institutions[code] || p.institutions.en).map((n) => orgLabel(n, code === 'zh')).join(' · ') }}</p>
          <p v-if="summary(p)">{{ summary(p) }}</p>
        </div>
      </li>
    </ol>
    <p v-else>{{ papers.length ? t('radar.nberEmpty') : t('radar.nberUnavailable') }}</p>
  </article>
</template>

<style scoped>
.nber { padding-block: 36px 64px; overflow-wrap: anywhere; }
.nber :where(h1,h2,ol,p) { margin: 0; }
.nber h1 { font-size: clamp(28px, 4vw, 38px); line-height: 1.25; }
.nber p { max-inline-size: 62em; margin-block-start: 8px; line-height: 1.7; }
.nber .intro { max-inline-size: none; } /* 导语铺满正文栏 */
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
