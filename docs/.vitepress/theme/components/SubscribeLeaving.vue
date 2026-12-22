<script setup>
// 退订后的页面（/subscribe/unsubscribed）上的一道选填题：为什么退订。订阅服务退订后把读者带到这页，
// 网址 # 后面带着他的令牌（见 subscribe.js 的 readerToken）。选一项（选「其他」可以写几句）后提交到
// POST /api/subscribe/leaving，存进订阅数据库，同时发到维护者的飞书群。只有已经退订的读者能提交；不选也行。
import { onMounted, ref } from 'vue'
import { readerToken, subscribeEndpoint } from '../subscribe.js'
import { track } from '../analytics.js'
import { useI18n } from '../i18n/index.js'
const { t } = useI18n()

// each choice and the words it shows (keys written out, so the i18n test finds them)
const REASONS = [
  ['too-often', 'subscribe.leaving_too_often'], ['not-relevant', 'subscribe.leaving_not_relevant'],
  ['language', 'subscribe.leaving_language'], ['other', 'subscribe.leaving_other'],
]
const MAX = 300
const reason = ref('')
const text = ref('')
const state = ref('ready') // ready | sending | sent | error | none (no token: nothing to ask)
let token = ''

onMounted(() => { token = readerToken(); if (!token) state.value = 'none' })

async function send() {
  if (state.value === 'sending' || !reason.value) return
  state.value = 'sending'
  try {
    const res = await fetch(`${subscribeEndpoint()}leaving`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ t: token, reason: reason.value, text: reason.value === 'other' ? text.value : '' }),
    })
    const body = await res.json().catch(() => ({}))
    if (!res.ok || !body.ok) throw new Error('failed')
    state.value = 'sent'
    track('subscribe-leaving-sent', { reason: reason.value })
  } catch { state.value = 'error' }
}
</script>

<template>
  <div v-if="state !== 'none'" class="lv">
    <p v-if="state === 'sent'" class="lv-done" role="status">{{ t('subscribe.leavingThanks') }}</p>
    <form v-else class="lv-form" @submit.prevent="send">
      <fieldset>
        <legend class="lv-q">{{ t('subscribe.leavingQuestion') }}</legend>
        <label v-for="[value, key] in REASONS" :key="value" class="lv-opt">
          <input v-model="reason" type="radio" name="leaving" :value="value">
          <span>{{ t(key) }}</span>
        </label>
        <textarea v-if="reason === 'other'" v-model="text" class="lv-text" rows="3" :maxlength="MAX" :placeholder="t('subscribe.leavingPlaceholder')" :aria-label="t('subscribe.leaving_other')"></textarea>
      </fieldset>
      <div class="lv-actions">
        <button type="submit" class="btn btn-accent" :disabled="!reason || state === 'sending'">{{ state === 'sending' ? t('subscribe.feedbackSending') : t('subscribe.feedbackSend') }}</button>
        <p v-if="state === 'error'" class="lv-error" role="alert">{{ t('subscribe.network') }}</p>
      </div>
    </form>
  </div>
</template>

<style scoped>
.lv { max-inline-size: 640px; margin-block: 8px 28px; }
fieldset { margin: 0; padding: 0; border: 0; }
.lv-q { margin-block-end: 12px; color: var(--ink); font-weight: 600; }
.lv-opt { display: flex; align-items: center; gap: 10px; min-block-size: 40px; color: var(--ink); cursor: pointer; }
.lv-opt input { appearance: none; flex: none; inline-size: 18px; block-size: 18px; margin: 0; border: 1.5px solid #6b7670; border-radius: 50%; background: #fff; display: grid; place-content: center; cursor: pointer; }
.lv-opt input::before { content: ''; inline-size: 8px; block-size: 8px; border-radius: 50%; background: #0d2a1c; transform: scale(0); transition: transform 0.12s ease-out; }
.lv-opt input:checked { border-color: #0d2a1c; }
.lv-opt input:checked::before { transform: scale(1); }
.lv-opt input:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
.lv-text { display: block; inline-size: 100%; margin-block-start: 8px; padding: 10px 12px; border: 1px solid var(--control); border-radius: 8px; background: #fff; color: #0d2a1c; font: inherit; line-height: 1.6; resize: vertical; }
.lv-text:focus-visible { outline: 2px solid var(--focus); outline-offset: 1px; }
.lv-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 14px; margin-block-start: 16px; }
.lv-actions .btn { min-block-size: 44px; padding-inline: 26px; }
.lv-actions .btn:disabled { opacity: 0.6; }
.lv-error { color: #9a2b13; font-size: var(--step-small); }
.lv-done { color: var(--ink); font-weight: 600; line-height: 1.6; }
</style>
