<script setup>
// Lecture header card, shown above any page whose frontmatter has `tutorial:`.
// Keeps every lecture's "level / duration / prerequisites / data / code" block identical.
import { computed } from 'vue'
import { useData } from 'vitepress'
import { levelText, normalizePath } from '../paths.js'
import { METHODS } from '../../../../scripts/site/routes.mjs'
import { splitLocale } from '../../locales.mjs'
import { useI18n } from '../i18n/index.js'

const REPO = 'https://github.com/Barca0412/Introduction-to-Quantitative-Finance'
const { frontmatter, page } = useData()
const { t, link, fmt, code, isZh } = useI18n()

const asList = (value) => (Array.isArray(value) ? value : value ? [value] : [])
const meta = computed(() => frontmatter.value.tutorial || null)
// Method-note names in the page's language; links stay in the page's language.
const methodName = (path) => {
  const m = METHODS.find((item) => `/resources/method-${item.slug}` === path)
  return m ? m[code.value] || m.en : path
}
const concepts = computed(() => asList(meta.value?.wiki).map((p) => splitLocale(normalizePath(p)).rest).map((path) => ({ path, text: methodName(path) })))

// docs/tutorials/01-factor-ic-test/index.md -> .../tree/main/docs/tutorials/01-factor-ic-test/code
const codeUrl = computed(() => {
  if (!meta.value || meta.value.code === false) return ''
  // The code lives next to the Chinese lecture, also for its translations.
  const dir = splitLocale(page.value.relativePath).rest.replace(/\/index\.md$/, '')
  const sub = typeof meta.value.code === 'string' ? meta.value.code : 'code'
  return `${REPO}/tree/main/docs/${dir}/${sub}`
})

const rows = computed(() => {
  const m = meta.value
  if (!m) return []
  return [
    [t('tutorials.metaLevel'), levelText(m.level, t)],
    [t('tutorials.metaDuration'), m.duration],
    [t('tutorials.metaPrereq'), fmt.list(asList(m.prerequisites))],
    [t('tutorials.metaData'), fmt.list(asList(m.data))],
    [t('tutorials.metaAuthor'), m.author],
    [t('tutorials.metaLicense'), m.license],
  ].filter(([, value]) => value)
})
</script>

<template>
  <div v-if="meta" :class="['tutorial-meta', { 'tutorial-meta-wide': !isZh }]">
    <dl>
      <div v-for="[label, value] in rows" :key="label">
        <dt>{{ label }}</dt>
        <dd>{{ value }}</dd>
      </div>
      <div v-if="concepts.length"><dt>{{ t('tutorials.metaConcepts') }}</dt><dd><template v-for="(concept, index) in concepts" :key="concept.path"><span v-if="index">{{ isZh ? '、' : ', ' }}</span><a :href="link(concept.path)">{{ concept.text }}</a></template></dd></div>
    </dl>
    <p v-if="codeUrl" class="tutorial-meta-links">
      <a v-if="codeUrl" :href="codeUrl" target="_blank" rel="noopener">{{ t('tutorials.metaCode') }}</a>
    </p>
  </div>
</template>

<style scoped>
.tutorial-meta {
  margin: 0 0 24px;
  padding: 0 0 24px;
  min-width: 0;
  border: 0;
  border-radius: 0;
  background: none;
  font-size: 14px;
}
.tutorial-meta dl {
  display: block;
  margin: 0;
  border-top: 1px solid var(--rule);
}
.tutorial-meta dl > div {
  display: grid;
  grid-template-columns: 5.5em minmax(0, 1fr);
  min-width: 0;
  gap: 12px;
  padding: 10px 0;
  border-bottom: 1px solid var(--rule);
}
.tutorial-meta-wide dl > div {
  grid-template-columns: 8.5em minmax(0, 1fr);
}
.tutorial-meta dt {
  color: var(--vp-c-text-2);
  margin: 0;
  padding-top: 2px;
  line-height: 1.55;
}
.tutorial-meta dd {
  margin: 0;
  min-width: 0;
  font-size: 15px;
  line-height: 1.55;
  overflow-wrap: anywhere;
}
.tutorial-meta-links {
  display: flex;
  gap: 16px;
  align-items: baseline;
  margin: 8px 0 0;
}
.tutorial-meta-license {
  color: var(--vp-c-text-2);
  font-size: 13px;
}
</style>
