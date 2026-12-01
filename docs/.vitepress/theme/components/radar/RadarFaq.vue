<script setup>
// /en/arxiv/faq: questions people ask about FinPaperRadar. The same text (radarFacts.mjs
// faqEn) goes into this page's FAQPage data (config.ts), with numbers from this build's data.
import { withBase } from 'vitepress'
import { data as snapshot } from '../../radarSnapshot.data.js'
import { faqEn } from './radarFacts.mjs'

const facts = snapshot ? { total: snapshot.total, core: snapshot.core, english: snapshot.english, latest: snapshot.latest, origin: '', hf: __HF_DATASET_REPO__ } : null
const items = facts ? faqEn(facts) : []
const href = (url) => (url.startsWith('/') ? withBase(url) : url)
</script>

<template>
  <article class="page faq">
    <nav class="faq-crumbs" aria-label="Breadcrumb"><a :href="withBase('/en/arxiv/')">FinPaperRadar</a><span aria-hidden="true"> / </span><a :href="withBase('/en/arxiv/about')">About</a></nav>
    <h1>FinPaperRadar: frequently asked questions</h1>
    <section v-for="(item, i) in items" :key="i" class="faq-item" :aria-labelledby="`faq-${i}`">
      <h2 :id="`faq-${i}`">{{ item.q }}</h2>
      <p>{{ item.a }}</p>
      <p v-if="item.links.length" class="faq-links"><a v-for="[name, url] in item.links" :key="url" :href="href(url)">{{ name }}</a></p>
    </section>
  </article>
</template>

<style scoped>
.faq { max-inline-size: 760px; padding-block: 40px 64px; color: var(--ink); }
.faq :where(p, h1, h2) { margin: 0; }
.faq a { color: inherit; text-decoration: underline; text-decoration-color: var(--control, var(--rule)); text-underline-offset: 4px; }
.faq-crumbs { font-size: 13.5px; color: var(--muted); }
.faq-crumbs a { color: var(--muted); }
.faq h1 { margin-block-start: 16px; font-size: clamp(26px, 4vw, 34px); line-height: 1.2; font-weight: 600; }
.faq-item { margin-block-start: 28px; padding-block-start: 20px; border-block-start: 1px solid var(--rule); }
.faq h2 { font-size: 18px; line-height: 26px; font-weight: 600; }
.faq-item p { margin-block-start: 8px; font-size: 15.5px; line-height: 26px; }
.faq-links { display: flex; flex-wrap: wrap; gap: 16px; font-size: 14px !important; }
</style>
