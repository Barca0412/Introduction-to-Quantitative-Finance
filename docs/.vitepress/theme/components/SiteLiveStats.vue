<script setup>
// 首页和订阅框从同一份公开统计读取数字（liveStats.js）。
import { computed } from 'vue'
import { useI18n } from '../i18n/index.js'

const props = defineProps({ stats: { type: Object, required: true }, subscriberCount: String })
const { t, fmt } = useI18n()
const online = computed(() => props.stats.online || {})
const total = computed(() => props.stats.total || {})
</script>

<template>
  <div class="live-stats" aria-live="off">
    <p class="live-now">
      <i class="live-dot" aria-hidden="true"></i>
      <template v-if="online.humans != null">{{ t('home.liveNow') }}<span class="num">{{ fmt.number(online.humans) }}</span>{{ t('home.liveNowAfter', { n: online.humans }) }}</template>
      <span class="num">{{ fmt.number(online.agents || 0) }}</span>{{ t('home.liveAgents', { n: online.agents || 0 }) }}
    </p>
    <p class="live-total">
      <span v-if="subscriberCount" class="num subscribers">{{ subscriberCount }}</span>
      <span>{{ t('home.liveTotal') }}&nbsp;<template v-if="total.visitors != null"><span class="num">{{ fmt.number(total.visitors) }}</span>{{ t('home.liveVisitors', { n: total.visitors }) }}</template></span>
      <span><span class="num">{{ fmt.number(total.agent_requests || 0) }}</span>{{ t('home.liveAgentRequests', { n: total.agent_requests || 0 }) }}</span><span class="since">{{ t('home.liveSince') }}</span>
    </p>
  </div>
</template>

<style scoped>
.live-total { display: flex; flex-wrap: wrap; gap: 0 4px; }
.live-total > span { white-space: nowrap; }
.subscribers { color: var(--cover-ink); font-weight: 600; }
.subscribers:not(:last-child)::after { content: ' ·'; color: var(--cover-soft); }
.live-stats { margin-block-start: 20px; color: var(--muted); font-size: var(--step-small); line-height: 1.7; max-inline-size: 26em; }
.live-now { display: flex; align-items: center; flex-wrap: wrap; gap: 0 4px; color: var(--ink); }
.live-dot { inline-size: 8px; block-size: 8px; border-radius: 50%; background: var(--accent); border: 1.5px solid var(--ink); margin-inline-end: 4px; flex: none; }
.num { font-variant-numeric: tabular-nums; }
</style>
