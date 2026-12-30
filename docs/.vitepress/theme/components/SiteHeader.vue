<script setup>
// 页头（2026-12-22 改）：左边站名；中间六个一级栏目，鼠标停留或键盘聚焦时弹出二级栏目，点栏目名直接进它最主要的一页；
// 右边 GitHub、语言、深浅色、订阅。宽于 760px 时栏目始终全部显示，不收进菜单按钮；760px 及以下栏目交给底部标签栏（TabBar.vue）。
// 站内检索暂时不放按钮（用户 12-22 定），深浅色从原来的「···」菜单挪到地球右边的图标。栏目清单在 ../sections.mjs。
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useData, useRoute } from 'vitepress'
import GitHubStar from './GitHubStar.vue'
import LangSwitch from './LangSwitch.vue'
import HeaderAccount from './auth/HeaderAccount.vue'
import { accountEnabled, auth } from '../auth.js'
import { openSubscribe } from '../subscribe.js'
import { useI18n } from '../i18n/index.js'
import { pending } from '../navigationViews.js'
import { useSectionItem } from '../useSectionItem.js'
import { sectionsFor, sectionOf } from '../sections.mjs'
const { isDark } = useData()
const route = useRoute()
const { t, link, path, code } = useI18n()
const sections = computed(() => sectionsFor(code.value))
const here = computed(() => sectionOf(path.value))
const isPage = useSectionItem(path)

// 下拉：鼠标停留一小会儿再打开、移开稍等再关，免得划过时闪；键盘聚焦到栏目上也打开；Esc 关闭。
// 点了下拉里的链接后先收起，直到鼠标离开这一项，免得新页面加载时又弹出来。
const openId = ref(null)
let timer = 0, hush = null
function enter(id) { if (hush === id) return; clearTimeout(timer); timer = setTimeout(() => { openId.value = id }, 80) }
function leave(id) { if (hush === id) hush = null; clearTimeout(timer); timer = setTimeout(() => { if (openId.value === id) openId.value = null }, 160) }
function focusIn(id) { clearTimeout(timer); openId.value = id }
function focusOut(event, id) { if (!event.currentTarget.contains(event.relatedTarget) && openId.value === id) openId.value = null }
function picked(id) { hush = id; openId.value = null }
function onKey(event) { if (event.key === 'Escape' && openId.value) { const id = openId.value; openId.value = null; document.querySelector(`#site-header [data-sec="${id}"] > a`)?.focus() } }
watch(() => route.path, () => { openId.value = null })
onMounted(() => document.addEventListener('keydown', onKey))
onBeforeUnmount(() => { document.removeEventListener('keydown', onKey); clearTimeout(timer) })

function toggleDark() { isDark.value = !isDark.value }
</script>
<template>
<header id="site-header" :class="{ 'on-home': path === '/' }">
  <div class="site-nav">
    <a class="site-name" :href="link('/')"><i aria-hidden="true"></i><span class="name-full">{{ t('site.siteName') }}</span><span class="name-short" aria-hidden="true">{{ t('site.siteShort') }}</span><span v-if="code === 'en'" class="name-mobile" aria-hidden="true">AI + Finance</span></a>
    <nav class="site-links" id="site-links" :aria-label="t('site.navLabel')">
      <template v-for="s in sections" :key="s.id">
        <span v-if="s.split" class="site-sep" aria-hidden="true"></span>
        <div class="nav-item" :data-sec="s.id" :class="{ open: openId === s.id, 'has-dd': s.groups }" @mouseenter="s.groups && enter(s.id)" @mouseleave="s.groups && leave(s.id)" @focusin="s.groups && focusIn(s.id)" @focusout="s.groups && focusOut($event, s.id)">
          <a :href="link(s.href)" :aria-current="here === s.id ? 'page' : undefined">{{ t(`site.${s.key}`) }}<svg v-if="s.groups" class="chev" viewBox="0 0 12 12" aria-hidden="true"><path d="m3 4.5 3 3 3-3" /></svg></a>
          <div v-if="s.groups" class="nav-dd">
            <template v-for="(g, gi) in s.groups" :key="gi">
              <p v-if="g.key" class="dd-g">{{ t(`site.${g.key}`) }}</p>
              <template v-for="[key, url] in g.items" :key="key">
                <a v-if="url" :href="link(url)" :aria-current="isPage(url) ? 'page' : undefined" @click="picked(s.id)">{{ t(`site.${key}`) }}</a>
                <span v-else class="dd-soon" aria-disabled="true">{{ t(`site.${key}`) }}<small>{{ t('site.inDev') }}</small></span>
              </template>
            </template>
          </div>
        </div>
      </template>
    </nav>
    <div class="site-acts">
      <GitHubStar />
      <LangSwitch />
      <button type="button" class="theme-switch" :aria-label="isDark ? t('site.darkOff') : t('site.darkOn')" :title="isDark ? t('site.darkOff') : t('site.darkOn')" @click="toggleDark">
        <svg v-if="isDark" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4.5" /><path d="M12 1v2.5M12 20.5V23M4.2 4.2l1.8 1.8M18 18l1.8 1.8M1 12h2.5M20.5 12H23M4.2 19.8 6 18M18 6l1.8-1.8" /></svg>
        <svg v-else viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 14.2A9 9 0 0 1 9.8 3 9 9 0 1 0 21 14.2z" /></svg>
      </button>
      <HeaderAccount />
      <!-- 登录关着时照旧是「一键订阅」 -->
      <button v-if="!accountEnabled || auth.unavailable" type="button" class="sub-btn" :aria-label="t('site.subscribeButton')" @click="openSubscribe('header')"><i aria-hidden="true"></i><span class="sub-long">{{ t('site.subscribeButton') }}</span><span class="sub-short" aria-hidden="true">{{ t('site.subscribeShort') }}</span></button>
    </div>
  </div>
  <div v-if="pending" class="nav-progress" role="progressbar" :aria-label="t('site.loadingPage')"></div>
</header>
</template>
