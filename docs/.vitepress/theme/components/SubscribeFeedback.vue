<script setup>
// 反馈与建议（/subscribe/feedback）。读者从周报邮件末尾的按钮进来，链接里带着他的令牌（见 subscribe.js 的 readerToken），
// 所以不用再填邮箱。写的内容发给订阅服务：POST /api/subscribe/feedback，存进订阅数据库，同时发到维护者的飞书群。
// 只有已确认订阅的读者能提交，每人一天最多 5 条（服务端限制）。
import { computed, onMounted, ref } from 'vue'
import { readerToken, subscribeEndpoint } from '../subscribe.js'
import { track } from '../analytics.js'
import { useI18n } from '../i18n/index.js'
const { t, link } = useI18n()

const MAX = 1000
const text = ref('')
const state = ref('loading') // loading | ready | sending | sent | invalid | limit | error
const left = computed(() => MAX - text.value.length)
let token = ''

onMounted(async () => {
  token = readerToken()
  if (!token) { state.value = 'invalid'; return }
  try { // 先确认这个链接是一位已订阅读者的，免得写完才发现交不了
    const res = await fetch(`${subscribeEndpoint()}domains?t=${encodeURIComponent(token)}`)
    state.value = res.status === 404 ? 'invalid' : 'ready'
  } catch { state.value = 'ready' } // 一时连不上：先让读者写，提交时再说
})

async function send() {
  if (state.value === 'sending' || !text.value.trim()) return
  state.value = 'sending'
  try {
    const res = await fetch(`${subscribeEndpoint()}feedback`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ t: token, text: text.value }),
    })
    const body = await res.json().catch(() => ({}))
    if (res.status === 404) { state.value = 'invalid'; return }
    if (res.status === 429) { state.value = 'limit'; return }
    if (!res.ok || !body.ok) throw new Error('failed')
    text.value = ''
    state.value = 'sent'
    track('subscribe-feedback-sent')
  } catch { state.value = 'error' }
}
</script>

<template>
  <div class="fb">
    <p v-if="state === 'loading'" class="fb-note">{{ t('subscribe.feedbackLoading') }}</p>
    <template v-else-if="state === 'invalid'">
      <p class="fb-note">{{ t('subscribe.topicsInvalid') }}</p>
      <p class="fb-note">{{ t('subscribe.feedbackInvalidHelp') }}<a :href="link('/contact')">{{ t('subscribe.topicsContact') }}</a>{{ t('subscribe.footAfter') }}</p>
    </template>
    <template v-else-if="state === 'sent'">
      <p class="fb-done" role="status">{{ t('subscribe.feedbackSent') }}</p>
      <button type="button" class="fb-again" @click="state = 'ready'">{{ t('subscribe.feedbackAgain') }}</button>
    </template>
    <form v-else class="fb-form" @submit.prevent="send">
      <p class="fb-lead">{{ t('subscribe.feedbackLead') }}</p>
      <label class="fb-label" for="fb-text">{{ t('subscribe.feedbackLabel') }}</label>
      <textarea id="fb-text" v-model="text" class="fb-text" rows="7" :maxlength="MAX" :placeholder="t('subscribe.feedbackPlaceholder')" required @input="state = state === 'error' || state === 'limit' ? 'ready' : state"></textarea>
      <div class="fb-actions">
        <button type="submit" class="btn btn-accent" :disabled="state === 'sending' || !text.trim()">{{ state === 'sending' ? t('subscribe.feedbackSending') : t('subscribe.feedbackSend') }}</button>
        <p v-if="state === 'error'" class="fb-status fb-error" role="alert">{{ t('subscribe.network') }}</p>
        <p v-else-if="state === 'limit'" class="fb-status fb-error" role="alert">{{ t('subscribe.feedbackLimit') }}</p>
        <p v-else class="fb-status">{{ t('subscribe.feedbackLeft', { n: left }) }}</p>
      </div>
    </form>
  </div>
</template>

<style scoped>
.fb { max-inline-size: 640px; }
.fb-lead, .fb-note { color: var(--muted); line-height: 1.7; }
.fb-note + .fb-note { margin-block-start: 8px; }
.fb-note a { color: var(--ink); text-decoration: underline; text-decoration-color: var(--control); text-underline-offset: 4px; }
.fb-label { display: block; margin-block: 20px 8px; color: var(--ink); font-weight: 600; }
.fb-text { display: block; inline-size: 100%; min-block-size: 168px; padding: 12px 14px; border: 1px solid var(--control); border-radius: 8px; background: #fff; color: #0d2a1c; caret-color: #0d2a1c; font: inherit; line-height: 1.7; resize: vertical; }
.fb-text::placeholder { color: #6b7670; opacity: 1; }
.fb-text:focus-visible { outline: 2px solid var(--focus); outline-offset: 1px; }
.fb-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 14px; margin-block-start: 16px; }
.fb-actions .btn { min-block-size: 44px; padding-inline: 26px; }
.fb-actions .btn:disabled { opacity: 0.6; }
.fb-status { color: var(--muted); font-size: var(--step-small); }
.fb-error { color: #9a2b13; }
.fb-done { color: var(--ink); font-size: var(--step-1, 1.15rem); font-weight: 600; line-height: 1.6; }
.fb-again { min-block-size: 44px; margin-block-start: 8px; padding: 0; border: 0; background: none; color: var(--ink); font: inherit; text-decoration: underline; text-decoration-color: var(--control); text-underline-offset: 4px; cursor: pointer; }
</style>
