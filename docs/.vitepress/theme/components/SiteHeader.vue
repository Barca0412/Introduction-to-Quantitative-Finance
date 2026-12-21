<script setup>
import { computed, ref } from 'vue'
import { useResponsiveMenu } from '../useResponsiveMenu.js'
import { useData } from 'vitepress'
import GitHubStar from './GitHubStar.vue'
import LangSwitch from './LangSwitch.vue'
import RadarNav from './RadarNav.vue'
import { openSubscribe } from '../subscribe.js'
import { useI18n } from '../i18n/index.js'
import { pending } from '../navigationViews.js'
import { NEWS_LIVE } from './news/newsText.mjs'
const { isDark } = useData()
const { t, link, path } = useI18n()
const tools = ref(null)
const { open, close, toggle } = useResponsiveMenu(tools)
const radar = computed(() => path.value.startsWith('/arxiv'))
// The news page joins the header once its trial run is over (NEWS_LIVE in news/newsText.mjs).
const nav = [['navHome', '/'], ['navTutorials', '/tutorials/'], ['navLibrary', '/library/'], ['navRadar', '/arxiv/'], ['navAtlas', '/atlas/'], ...(NEWS_LIVE ? [['navNews', '/news/']] : []), ['navAgent', '/agent/'], ['navContact', '/contact']]
// 会议、征稿与竞赛（/events/）和监管原文与时间线（/regulation/）都属于资讯栏目，顶栏里也标出「资讯」
const current = p => p === '/' ? path.value === '/' : path.value.startsWith(p.replace(/\/$/, '')) || (p === '/news/' && /^\/(?:events|regulation)(?:\/|$)/.test(path.value))
function search() { close(); window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true })) }
</script>
<template>
<header id="site-header" :class="{ 'has-radar-nav': radar, 'on-home': path === '/' }">
  <div class="site-nav" :class="{open}" @keydown.esc="close">
    <a class="site-name" :href="link('/')"><i aria-hidden="true"></i><span class="name-full">{{ t('site.siteName') }}</span><span class="name-short" aria-hidden="true">{{ t('site.siteShort') }}</span></a>
    <div class="site-menu-panel">
      <nav class="site-links" id="site-links" :aria-label="t('site.navLabel')"><button type="button" class="sub-menu-item" @click="close(); openSubscribe('menu')"><i aria-hidden="true"></i>{{ t('site.subscribeMenu') }}</button><a v-for="[key,url] in nav" :key="url" :href="link(url)" :aria-current="current(url)?'page':undefined">{{ t(`site.${key}`) }}<span v-if="url === '/arxiv/'" class="sub">FinPaperRadar</span></a></nav>
      <details ref="tools" class="site-tools"><summary :aria-label="t('site.toolsLabel')">···</summary><div><button type="button" @click="search">{{ t('site.search') }} <kbd>⌘ K</kbd></button><button type="button" @click="isDark = !isDark">{{ t('site.toggleDark') }}</button></div></details>
    </div>
    <button type="button" class="sub-btn" @click="openSubscribe('header')"><i aria-hidden="true"></i>{{ t('site.subscribeButton') }}</button>
    <LangSwitch />
    <GitHubStar />
    <button type="button" class="site-menu" :aria-expanded="open" aria-controls="site-links" @click="toggle"><span class="menu-icon" aria-hidden="true"><i></i><i></i><i></i></span><span class="menu-text">{{ open ? t('site.menuClose') : t('site.menuOpen') }}</span></button>
  </div>
  <RadarNav v-if="radar" />
  <div v-if="pending" class="nav-progress" role="progressbar" :aria-label="t('site.loadingPage')"></div>
</header>
</template>
