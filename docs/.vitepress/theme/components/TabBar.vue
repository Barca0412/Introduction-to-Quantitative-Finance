<script setup>
// 手机宽度（≤ 760px）的底部标签栏。2026-12-22 起按页头的一级栏目排：研究、资本与产业、资讯、全景图、更多
// （资本与产业上线前，这一格先放开源与数据）。桌面上不显示。「更多」从底部拉出一张卡片，按栏目列出全部二级栏目，
// 再放投稿与联系、关于与引用和订阅。用户 12-12 在预览里选的 A 浅色底栏。栏目清单在 ../sections.mjs。
import { computed } from 'vue'
import { useResponsiveMenu } from '../useResponsiveMenu.js'
import { useI18n } from '../i18n/index.js'
import { openSubscribe } from '../subscribe.js'
import { sectionsFor, sectionOf } from '../sections.mjs'

const { t, link, path, code } = useI18n()
const { open, close, toggle } = useResponsiveMenu()

const ICON = {
  research: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>',
  capital: '<path d="M16 7h6v6"/><path d="m22 7-8.5 8.5-5-5L2 17"/>',
  news: '<path d="M4 22h16a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2H8a2 2 0 0 0-2 2v16a2 2 0 0 1-2 2Zm0 0a2 2 0 0 1-2-2v-9c0-1.1.9-2 2-2h2"/><path d="M18 14h-8"/><path d="M15 18h-5"/><path d="M10 6h8v4h-8V6Z"/>',
  atlas: '<path d="M14.1 5.55a2 2 0 0 0 1.8 0l3.65-1.83A1 1 0 0 1 21 4.62v12.76a1 1 0 0 1-.55.9l-4.55 2.27a2 2 0 0 1-1.8 0l-4.2-2.1a2 2 0 0 0-1.8 0l-3.65 1.83A1 1 0 0 1 3 19.38V6.62a1 1 0 0 1 .55-.9L8.1 3.45a2 2 0 0 1 1.8 0z"/><path d="M15 5.76v15"/><path d="M9 3.24v15"/>',
  open: '<path d="m16 18 6-6-6-6"/><path d="m8 6-6 6 6 6"/>',
  more: '<rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/>',
}

const sections = computed(() => sectionsFor(code.value))
const here = computed(() => sectionOf(path.value))
// 底栏放前四个看内容的栏目；资本与产业还没上线时，开源与数据补上第四格
const tabs = computed(() => sections.value.filter((s) => s.id !== 'agent').slice(0, 4))
const inMore = computed(() => !!here.value && !tabs.value.some((s) => s.id === here.value))
const other = [['navContact', '/contact'], ['footAboutCite', '/about']]
const isPage = (url) => path.value.replace(/\.html$/, '') === url.replace(/\/$/, '') || path.value === url

function subscribe() { close(); openSubscribe('tabbar') }
</script>

<template>
  <nav class="tab-bar" :aria-label="t('site.navLabel')">
    <a v-for="s in tabs" :key="s.id" :href="link(s.href)" :class="{ on: here === s.id }" :aria-current="here === s.id ? 'page' : undefined">
      <svg viewBox="0 0 24 24" aria-hidden="true" v-html="ICON[s.id]"></svg><span>{{ t(`site.${s.key}`) }}</span>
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
      <template v-for="s in sections" :key="s.id">
        <a class="sec" :href="link(s.href)" :aria-current="here === s.id ? 'page' : undefined">{{ t(`site.${s.key}`) }}<span aria-hidden="true">›</span></a>
        <div v-if="s.groups" class="sec-items">
          <template v-for="(g, gi) in s.groups" :key="gi">
            <template v-for="[key, url] in g.items" :key="key">
              <a v-if="url" :href="link(url)" :aria-current="isPage(url) ? 'page' : undefined">{{ t(`site.${key}`) }}</a>
              <span v-else class="soon">{{ t(`site.${key}`) }}<small>{{ t('site.inDev') }}</small></span>
            </template>
          </template>
        </div>
      </template>
      <a v-for="[key, url] in other" :key="url" :href="link(url)" :aria-current="isPage(url) ? 'page' : undefined">{{ t(`site.${key}`) }}<span aria-hidden="true">›</span></a>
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
  .tab-sheet a.sec { font-weight: 600; border-block-end: 0; }
  /* 每个栏目下面的二级栏目：一行排几个，可换行 */
  .tab-sheet .sec-items { display: flex; flex-wrap: wrap; gap: 8px; padding: 0 4px 14px; border-block-end: 1px solid var(--rule); }
  .tab-sheet .sec-items a, .tab-sheet .sec-items .soon { display: inline-flex; align-items: center; gap: 6px; min-block-size: 36px; padding: 0 12px; border: 1px solid var(--control); border-radius: 999px; font-size: 0.875rem; }
  .tab-sheet .sec-items .soon { color: var(--muted); }
  .tab-sheet .sec-items .soon small { font-size: 0.6875rem; }
  .tab-sheet .sub { min-block-size: 46px; margin-block-start: 16px; border: 0; border-radius: 999px; background: var(--accent); color: var(--accent-ink); font: inherit; font-size: 0.9375rem; font-weight: 600; cursor: pointer; }
}
@media print { .tab-bar, .tab-sheet, .tab-scrim { display: none !important; } }
</style>
