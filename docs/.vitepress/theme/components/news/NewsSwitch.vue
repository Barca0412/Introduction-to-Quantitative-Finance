<script setup>
// 资讯栏目顶部的切换：每日资讯（/news/）| 会议、征稿与竞赛（/events/）| 监管原文与时间线（/regulation/）。三页都放在最上面。
import { useI18n } from '../../i18n/index.js'

defineProps({ current: { type: String, default: 'news' } })
const { t, link } = useI18n()
</script>

<template>
  <nav class="news-switch" :aria-label="t('events.switchLabel')">
    <a :href="link('/news/')" :aria-current="current === 'news' ? 'page' : undefined">{{ t('events.switchNews') }}</a>
    <a :href="link('/events/')" :aria-current="current === 'events' ? 'page' : undefined">{{ t('events.switchEvents') }}</a>
    <a :href="link('/regulation/')" :aria-current="current === 'regulation' ? 'page' : undefined">{{ t('regulation.switch') }}</a>
  </nav>
</template>

<style>
/* 和论文雷达的页面切换（tokens.css 的 .radar-tabs）同一套写法：细线、下划线标出当前页 */
.news-switch { display: flex; gap: 28px; margin-block: -32px 32px; border-block-end: 1px solid var(--rule); font-family: var(--font); overflow-x: auto; scrollbar-width: none; }
.news-switch a { display: inline-flex; align-items: center; min-block-size: 44px; color: var(--muted); font-size: 0.9375rem; white-space: nowrap; text-decoration: none; box-shadow: inset 0 -2px 0 transparent; transition: color 120ms ease-out, box-shadow 120ms ease-out; }
.news-switch a:hover { color: var(--ink); }
.news-switch a[aria-current] { color: var(--ink); font-weight: 600; box-shadow: inset 0 -2px 0 var(--ink); }
@media (max-width: 760px) { .news-switch { margin-block: -16px 24px; gap: 22px; } }
</style>
