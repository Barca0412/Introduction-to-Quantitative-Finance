<script setup>
// Bottom of every /wiki/ page: the lectures whose frontmatter lists this page
// under `tutorial.wiki`. Renders nothing until such a lecture exists.
import { computed } from 'vue'
import { withBase } from 'vitepress'
import { data as tutorials } from '../tutorials.data.js'
import { lectureView, normalizePath } from '../paths.js'
import { useI18n } from '../i18n/index.js'

// `path` is the page path inside its language ('/resources/method-data' on /en/resources/method-data);
// lectures list their concepts as Chinese-site paths, so compare inside the language.
const { t, code, path } = useI18n()
const view = (lec) => lectureView(lec, code.value)
const current = computed(() => normalizePath(path.value))

const linked = computed(() =>
  current.value.startsWith('/resources/method-') ? tutorials.filter((lec) => lec.wiki.includes(current.value)) : [],
)
</script>

<template>
  <div v-if="linked.length" class="wiki-backlinks">
    <h2>{{ t('tutorials.backlinksHeading') }}</h2>
    <ul>
      <li v-for="lec in linked" :key="lec.slug">
        <a :href="withBase(view(lec).href)" :lang="view(lec).titleLang">{{ view(lec).title }}</a>
        <span v-if="view(lec).inChinese" class="wiki-backlinks-lang">{{ ' ' + t('tutorials.inChinese') }}</span>
        <span v-if="lec.description"> — <span :lang="view(lec).descriptionLang">{{ view(lec).description }}</span></span>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.wiki-backlinks {
  margin-top: 48px;
  padding-top: 16px;
  border-top: 1px solid var(--vp-c-divider);
}
.wiki-backlinks h2 {
  margin: 0 0 8px;
  border-top: none;
  padding-top: 0;
  font-size: 18px;
}
.wiki-backlinks-lang {
  color: var(--vp-c-text-2);
}
</style>
