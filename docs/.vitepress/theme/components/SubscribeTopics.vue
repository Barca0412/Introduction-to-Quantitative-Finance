<script setup>
// 修改关心的方向（/subscribe/topics）。读者从周报邮件里自己的链接进来，链接里带着他的令牌（见 subscribe.js 的 readerToken）。
// 读写都走订阅服务：GET /api/subscribe/domains?t=… 读现在选的，POST /api/subscribe/domains 保存。
import { onMounted, ref } from 'vue'
import TopicGrid from './TopicGrid.vue'
import { readerToken, subscribeEndpoint } from '../subscribe.js'
import { track } from '../analytics.js'
import { useI18n } from '../i18n/index.js'
const { t, link } = useI18n()

const picks = ref([])
const state = ref('loading') // loading | ready | saving | saved | invalid | error
let token = ''

onMounted(async () => {
  token = readerToken()
  if (!token) { state.value = 'invalid'; return }
  try {
    const res = await fetch(`${subscribeEndpoint()}domains?t=${encodeURIComponent(token)}`)
    const body = await res.json().catch(() => ({}))
    if (res.status === 404) { state.value = 'invalid'; return }
    if (!res.ok || !body.ok) throw new Error('failed')
    picks.value = body.domains || []
    state.value = 'ready'
  } catch { state.value = 'error' }
})

async function save() {
  if (state.value === 'saving') return
  state.value = 'saving'
  try {
    const res = await fetch(`${subscribeEndpoint()}domains`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ t: token, domains: picks.value }),
    })
    const body = await res.json().catch(() => ({}))
    if (!res.ok || !body.ok) throw new Error('failed')
    state.value = 'saved'
    track('subscribe-topics-saved', { picks: picks.value.length })
  } catch { state.value = 'error' }
}
</script>

<template>
  <div class="topics">
    <p v-if="state === 'loading'" class="topics-note">{{ t('subscribe.topicsLoading') }}</p>
    <template v-else-if="state === 'invalid'">
      <p class="topics-note">{{ t('subscribe.topicsInvalid') }}</p>
      <p class="topics-note">{{ t('subscribe.topicsInvalidHelp') }}<a :href="link('/contact')">{{ t('subscribe.topicsContact') }}</a>{{ t('subscribe.footAfter') }}</p>
    </template>
    <template v-else>
      <p class="topics-lead">{{ t('subscribe.topicsLead') }}</p>
      <TopicGrid v-model="picks" class="topics-grid" @update:model-value="state = state === 'saved' || state === 'error' ? 'ready' : state" />
      <div class="topics-actions">
        <button type="button" class="btn btn-accent" :disabled="state === 'saving'" @click="save">{{ state === 'saving' ? t('subscribe.topicsSaving') : t('subscribe.topicsSave') }}</button>
        <p v-if="state === 'saved'" class="topics-status" role="status">{{ picks.length ? t('subscribe.topicsSaved') : t('subscribe.topicsSavedNone') }}</p>
        <p v-else-if="state === 'error'" class="topics-status topics-error" role="alert">{{ t('subscribe.network') }}</p>
      </div>
    </template>
  </div>
</template>

<style scoped>
.topics { max-inline-size: 640px; }
.topics-lead, .topics-note { color: var(--muted); line-height: 1.7; }
.topics-note + .topics-note { margin-block-start: 8px; }
.topics-note a { color: var(--ink); text-decoration: underline; text-decoration-color: var(--control); text-underline-offset: 4px; }
.topics-grid { margin-block-start: 20px; padding: 18px 18px 16px; border: 1px solid var(--rule); border-radius: var(--box); background: var(--bg); }
.topics-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 14px; margin-block-start: 18px; }
.topics-actions .btn { min-block-size: 44px; padding-inline: 26px; }
.topics-actions .btn:disabled { opacity: 0.6; }
.topics-status { color: var(--muted); font-size: var(--step-small); }
.topics-error { color: #9a2b13; }
@media (max-width: 640px) { .topics-grid { padding: 14px 8px 12px; } }
</style>
