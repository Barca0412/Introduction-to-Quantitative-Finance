<script setup>
// Language switch in the header. With two languages it is one link to the other language
// ("EN" / "中文"); with more it becomes a menu. The link goes to the same page in that
// language when it exists (list built at build time in config.ts), else to its home page.
// Only a visitor's first visit follows their country (../i18n/firstVisit.js); a click here
// is remembered, so the site never switches language for them again.
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, withBase } from 'vitepress'
import { LOCALES, pageIn } from '../../locales.mjs'
import { useI18n } from '../i18n/index.js'
import { rememberLanguage } from '../i18n/firstVisit.js'

const { code, path, t } = useI18n()
const route = useRoute()
// Keep ?id=... on entity pages (/arxiv/author?id=...), read in the browser only.
const query = ref('')
const readQuery = () => { query.value = typeof location === 'undefined' ? '' : location.search }
onMounted(readQuery)
watch(() => route.path, () => setTimeout(readQuery))
const pages = typeof __LOCALE_PAGES__ === 'object' && __LOCALE_PAGES__ ? __LOCALE_PAGES__ : {}
function target(locale) {
  const { path: to, exists } = pageIn(path.value || '/', locale.code, pages)
  return withBase(to) + (exists ? query.value : '')
}
const others = computed(() => LOCALES.filter((l) => l.code !== code.value))
</script>

<template>
  <a v-if="others.length === 1" class="lang-switch" :href="target(others[0])" :hreflang="others[0].lang" :lang="others[0].lang"
     :aria-label="t('site.switchTo', { language: others[0].label })" @click="rememberLanguage(others[0].code)">{{ others[0].short }}</a>
  <details v-else class="lang-menu">
    <summary class="lang-switch" :aria-label="t('site.language')">{{ LOCALES.find((l) => l.code === code)?.short }}</summary>
    <div><a v-for="l in LOCALES" :key="l.code" :href="target(l)" :hreflang="l.lang" :lang="l.lang" :aria-current="l.code === code ? 'true' : undefined" @click="rememberLanguage(l.code)">{{ l.label }}</a></div>
  </details>
</template>

<style scoped>
.lang-switch { display: inline-flex; align-items: center; justify-content: center; block-size: 36px; min-inline-size: 44px; padding-inline: 10px; border: 1.5px solid var(--ink); border-radius: var(--radius); color: var(--ink); font-weight: 600; font-size: 0.875rem; letter-spacing: 0.02em; white-space: nowrap; cursor: pointer; list-style: none; transition: background-color 120ms ease-out; }
.lang-switch:hover { background: var(--surface); }
.lang-switch:active { transform: scale(0.97); }
.lang-menu { position: relative; }
.lang-menu summary::-webkit-details-marker { display: none; }
.lang-menu > div { position: absolute; right: 0; top: 42px; z-index: 30; min-inline-size: 140px; padding: 6px; border: 1px solid var(--control); border-radius: 6px; background: var(--bg); }
.lang-menu > div a { display: block; padding: 8px 10px; border-radius: 4px; }
.lang-menu > div a:hover, .lang-menu > div a[aria-current] { background: var(--surface); }
@media (max-width: 860px) { .lang-switch { block-size: 44px; } }
</style>
