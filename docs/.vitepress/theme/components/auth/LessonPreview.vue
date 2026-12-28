<script setup>
import { useData } from 'vitepress'
import { useI18n } from '../../i18n/index.js'
import ReadAccess from './ReadAccess.vue'

const { frontmatter, page } = useData()
const { t, link } = useI18n()
</script>

<template>
  <div class="lecture-intro page">
    <nav class="lecture-crumbs" :aria-label="t('site.crumbsLabel')">
      <a :href="link('/tutorials/')">{{ t('site.secTutorials') }}</a>
    </nav>
    <header class="lecture-heading">
      <h1>{{ frontmatter.title }}</h1>
      <p class="read-lead">{{ frontmatter.lead || frontmatter.description }}</p>
    </header>
  </div>
  <main id="VPContent" class="VPContent page lesson-sample">
    <ol v-if="page.headers?.length" :aria-label="t('tutorials.onThisPage')">
      <li v-for="(heading, i) in page.headers.slice(0, 3)" :key="heading.slug">
        <span class="num">0{{ i + 1 }}</span>{{ heading.title }}
      </li>
    </ol>
    <ReadAccess kind="tutorial" />
  </main>
</template>

<style scoped>
.lecture-intro .lecture-heading { margin-bottom: 24px; }
.lesson-sample ol { display: flex; flex-wrap: wrap; gap: 12px 32px; margin: 0; padding: 0; list-style: none; }
.lesson-sample li { font-size: 15px; line-height: 1.6; }
.lesson-sample li span { margin-right: 10px; color: var(--muted); }
@media(max-width: 640px) { .lesson-sample ol { display: grid; gap: 8px; } }
</style>
