<script setup>
// Language menu in the header: a globe that opens the list of languages. The globe has no
// frame around it and is as tall as the header's text (sized in em); the area that takes
// a click or a tap is larger than the drawing. A language
// the site has is a link to the same page in that language when it exists (list built at
// build time in config.ts), else to its home page. A language that is announced but not
// written yet (UPCOMING_LOCALES) is listed as "coming soon" and cannot be chosen.
// Only a visitor's first visit follows their country (../i18n/firstVisit.js); a choice
// made here is remembered, so the site never switches language for them again.
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, withBase } from 'vitepress'
import { LOCALES, UPCOMING_LOCALES, pageIn } from '../../locales.mjs'
import { useI18n } from '../i18n/index.js'
import { rememberLanguage } from '../i18n/firstVisit.js'

const { code, path, t } = useI18n()
const route = useRoute()
// Keep ?id=... on entity pages (/arxiv/author?id=...), read in the browser only.
const query = ref('')
const readQuery = () => { query.value = typeof location === 'undefined' ? '' : location.search }
const pages = typeof __LOCALE_PAGES__ === 'object' && __LOCALE_PAGES__ ? __LOCALE_PAGES__ : {}
function target(locale) {
  const { path: to, exists } = pageIn(path.value || '/', locale.code, pages)
  return withBase(to) + (exists ? query.value : '')
}

// <details> does not close by itself: close it on a click outside, on Escape and on navigation.
const menu = ref(null)
const close = () => { if (menu.value) menu.value.open = false }
const onClick = (event) => { if (menu.value?.open && !menu.value.contains(event.target)) close() }
function onKey(event) {
  if (event.key !== 'Escape' || !menu.value?.open) return
  close()
  menu.value.querySelector('summary')?.focus()
}
onMounted(() => {
  readQuery()
  document.addEventListener('click', onClick)
  document.addEventListener('keydown', onKey)
})
onBeforeUnmount(() => {
  document.removeEventListener('click', onClick)
  document.removeEventListener('keydown', onKey)
})
watch(() => route.path, () => { close(); setTimeout(readQuery) })
</script>

<template>
  <details ref="menu" class="lang-menu">
    <summary class="lang-switch" :aria-label="t('site.language')" :title="t('site.language')">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="11.2" /><ellipse cx="12" cy="12" rx="4.9" ry="11.2" /><path d="M0.8 12h22.4M2.6 6.4h18.8M2.6 17.6h18.8" /></svg>
    </summary>
    <ul>
      <li v-for="l in LOCALES" :key="l.code"><a :href="target(l)" :hreflang="l.lang" :lang="l.lang" :aria-current="l.code === code ? 'true' : undefined" @click="rememberLanguage(l.code)">{{ l.label }}</a></li>
      <li v-for="l in UPCOMING_LOCALES" :key="l.lang" class="soon" aria-disabled="true"><span :lang="l.lang" :dir="l.dir">{{ l.label }}</span><small>{{ t('site.comingSoon') }}</small></li>
    </ul>
  </details>
</template>

<style scoped>
.lang-menu { position: relative; }
/* 地球和顶栏文字一样高（用户 12-20 定）：1.125em，16px 的字对应 18px，圆形看起来才和方块字一般大 */
.lang-switch { position: relative; display: block; inline-size: 1.125em; block-size: 1.125em; border-radius: 50%; color: var(--ink); cursor: pointer; list-style: none; }
/* 点击范围比图大：四周各扩 10px */
.lang-switch::before { content: ''; position: absolute; inset: -10px; }
.lang-switch::-webkit-details-marker { display: none; }
/* 线宽不随地球大小变：各个尺寸下都是 1.5px，和旁边按钮的边框一样粗 */
.lang-switch svg { display: block; inline-size: 100%; block-size: 100%; overflow: visible; }
.lang-switch svg * { stroke-width: 1.5px; vector-effect: non-scaling-stroke; }
.lang-switch:hover, .lang-menu[open] > .lang-switch { color: var(--ink-hover); }
.lang-switch:active { transform: scale(0.94); }
.lang-menu > ul { position: absolute; inset-inline-end: 0; inset-block-start: calc(100% + 6px); z-index: 30; min-inline-size: 208px; margin: 0; padding: 6px; list-style: none; border: 1px solid var(--control); border-radius: 6px; background: var(--bg); color: var(--ink); font-size: 0.9375rem; }
.lang-menu li > a, .lang-menu li.soon { display: flex; align-items: center; justify-content: space-between; gap: 16px; min-block-size: 36px; padding: 6px 10px; border-radius: 4px; white-space: nowrap; }
.lang-menu li > a:hover { background: var(--surface); }
.lang-menu li > a[aria-current] { font-weight: 600; }
/* 当前语言：右边一个小圆点，和站名前面的圆点同一种记号 */
.lang-menu li > a[aria-current]::after { content: ''; inline-size: 8px; block-size: 8px; border-radius: 50%; background: var(--accent); border: 1.5px solid var(--ink); }
.lang-menu li.soon { color: var(--muted); cursor: default; }
.lang-menu li.soon small { padding: 1px 7px; border: 1px solid var(--control); border-radius: 4px; font-size: 0.75rem; line-height: 1.5; }
</style>
