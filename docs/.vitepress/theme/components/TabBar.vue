<script setup>
// 手机宽度（≤ 760px）的底部标签栏：首页、论文、资讯、研报、更多。桌面上不显示（tokens.css 里
// 也把右上角的菜单按钮在手机上藏掉，栏目都从这里进）。「更多」从底部拉出一张卡片，放其余栏目、
// 订阅和搜索。用户 12-12 在预览里选的 A 浅色底栏。
import { computed } from 'vue'
import { useResponsiveMenu } from '../useResponsiveMenu.js'
import { useI18n } from '../i18n/index.js'
import { openSubscribe } from '../subscribe.js'
import { NEWS_LIVE } from './news/newsText.mjs'

const { t, link, path, code } = useI18n()
const { open, close, toggle } = useResponsiveMenu()

const ICON = {
  home: '<path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"/><path d="M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  papers: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>',
  news: '<path d="M4 22h16a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2H8a2 2 0 0 0-2 2v16a2 2 0 0 1-2 2Zm0 0a2 2 0 0 1-2-2v-9c0-1.1.9-2 2-2h2"/><path d="M18 14h-8"/><path d="M15 18h-5"/><path d="M10 6h8v4h-8V6Z"/>',
  library: '<path d="m16 6 4 14"/><path d="M12 6v14"/><path d="M8 8v12"/><path d="M4 4v16"/>',
  more: '<rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/>',
}

const tabs = [
  ['home', 'tabHome', '/'],
  ['papers', 'tabPapers', '/arxiv/'],
  ...(NEWS_LIVE ? [['news', 'tabNews', '/news/']] : []),
  ['library', 'tabLibrary', '/library/'],
]
// 「更多」里的栏目；周报只有中文版。
const more = computed(() => [
  ['navAtlas', '/atlas/'],
  ['navEvents', '/events/'],
  ['navAgent', '/agent/'],
  ['navTutorials', '/tutorials/'],
  ...(code.value === 'zh' ? [['tabWeekly', '/weekly/']] : []),
  ['navContact', '/contact'],
  ['footAboutCite', '/about'],
])
const inMore = computed(() => more.value.some(([, url]) => current(url)))
const current = p => p === '/' ? path.value === '/' : path.value.startsWith(p.replace(/\/$/, ''))

function subscribe() { close(); openSubscribe('tabbar') }
function search() { close(); window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true })) }
</script>

<template>
  <nav class="tab-bar" :aria-label="t('site.navLabel')">
    <a v-for="[icon, key, url] in tabs" :key="url" :href="link(url)" :class="{ on: current(url) }" :aria-current="current(url) ? 'page' : undefined">
      <svg viewBox="0 0 24 24" aria-hidden="true" v-html="ICON[icon]"></svg><span>{{ t(`site.${key}`) }}</span>
    </a>
    <button type="button" :class="{ on: open || inMore }" :aria-expanded="open" aria-controls="tab-sheet" @click="toggle" @keydown.esc="close">
      <svg viewBox="0 0 24 24" aria-hidden="true" v-html="ICON.more"></svg><span>{{ t('site.tabMore') }}</span>
    </button>
  </nav>
  <div v-if="open" class="tab-scrim" @click="close"></div>
  <div v-if="open" @keydown.esc="close" id="tab-sheet" class="tab-sheet" role="dialog" :aria-label="t('site.tabAll')">
    <div class="tab-sheet-head">
      <div class="grab" aria-hidden="true"></div>
      <button type="button" class="tab-dismiss" :aria-label="t('site.menuClose')" @click="close">×</button>
      <p class="tab-sheet-title">{{ t('site.tabAll') }}</p>
    </div>
    <div class="tab-sheet-list">
      <a v-for="[key, url] in more" :key="url" :href="link(url)" :aria-current="current(url) ? 'page' : undefined">{{ t(`site.${key}`) }}<span aria-hidden="true">›</span></a>
      <button type="button" class="row" @click="search">{{ t('site.search') }}<span aria-hidden="true">›</span></button>
      <button type="button" class="sub" @click="subscribe">{{ t('site.subscribeMenu') }}</button>
    </div>
  </div>
</template>

<style>
.tab-bar, .tab-sheet, .tab-scrim { display: none; }
@media (max-width: 760px) {
  body { padding-block-end: calc(60px + env(safe-area-inset-bottom)); }
  .tab-bar { position: fixed; inset-inline: 0; inset-block-end: 0; z-index: 40; display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; padding-block-end: env(safe-area-inset-bottom); background: var(--bg); border-block-start: 1px solid var(--rule); font-family: var(--font); }
  .tab-bar a, .tab-bar button { position: relative; display: grid; justify-items: center; align-content: center; gap: 3px; min-block-size: 56px; padding: 0; border: 0; background: none; color: var(--muted); font: inherit; font-size: 0.75rem; text-decoration: none; cursor: pointer; -webkit-tap-highlight-color: transparent; }
  .tab-bar svg { inline-size: 22px; block-size: 22px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
  .tab-bar .on { color: var(--ink); font-weight: 600; }
  .tab-bar .on svg { stroke-width: 2.2; }
  .tab-bar .on::before { content: ""; position: absolute; inset-block-start: 0; inline-size: 22px; block-size: 3px; border-radius: 0 0 3px 3px; background: var(--accent); }
  .tab-scrim { display: block; position: fixed; inset: 0; z-index: 41; background: rgba(13, 42, 28, 0.36); }
  .tab-sheet { position: fixed; inset-inline: 0; inset-block-end: 0; z-index: 42; display: flex; flex-direction: column; max-block-size: calc(100svh - 12px - env(safe-area-inset-top)); border-radius: 20px 20px 0 0; background: var(--bg); font-family: var(--font); box-shadow: 0 -8px 32px rgba(13, 42, 28, 0.12); }
  .tab-sheet-head { position: relative; flex: none; padding: 10px 16px 0; }
  .tab-sheet-list { display: grid; min-block-size: 0; overflow-y: auto; overscroll-behavior: contain; padding: 0 16px calc(20px + env(safe-area-inset-bottom)); }
  .tab-dismiss { position: absolute; inset-block-start: 6px; inset-inline-end: 8px; inline-size: 44px; block-size: 44px; font-size: 24px; color: var(--muted); }
  .tab-sheet .grab { inline-size: 40px; block-size: 4px; margin: 0 auto 14px; border-radius: 4px; background: var(--control); }
  .tab-sheet-title { margin: 0 44px 6px 4px; color: var(--muted); font-size: 0.8125rem; font-weight: 600; }
  .tab-sheet a, .tab-sheet .row { display: flex; align-items: center; justify-content: space-between; min-block-size: 52px; padding: 0 4px; border: 0; border-block-end: 1px solid var(--rule); background: none; color: var(--ink); font: inherit; font-size: 1rem; text-align: start; text-decoration: none; cursor: pointer; }
  .tab-sheet a span, .tab-sheet .row span { color: var(--muted); }
  .tab-sheet a[aria-current] { font-weight: 600; }
  .tab-sheet .sub { min-block-size: 46px; margin-block-start: 16px; border: 0; border-radius: 999px; background: var(--accent); color: var(--accent-ink); font: inherit; font-size: 0.9375rem; font-weight: 600; cursor: pointer; }
  /* 右上角的菜单按钮交给底栏；首页上的深绿顶栏不变。 */
  #site-header .site-menu { display: none; }
  #site-header .site-nav > .gh-star { margin-inline-end: 0; }
}
@media print { .tab-bar, .tab-sheet, .tab-scrim { display: none !important; } }
</style>
