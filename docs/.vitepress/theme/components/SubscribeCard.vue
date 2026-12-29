<script setup>
// 订阅框：点右上角"一键订阅"时在屏幕正中弹出（背后毛玻璃虚化）；自动弹出时是右下角的小卡片（站内读满 45 秒弹第一次，
// 每关掉一次，下次要多读的时间翻倍，见 subscribeSchedule.mjs），
// 在小卡片里点"选关心的方向"会换成正中的大框。
// 提交到 /api/subscribe/（服务器上的 scripts/site/subscribe/subscribe_server.py）。
// 填好邮箱点"订阅"后，先选周报语言（中文或 English，当前页面的语言排在前面），选完才提交、发确认信；
// 订阅服务记下读者选的语言和订阅时所在页面的语言。
// 提交后显示"还差一步：去邮箱点确认"；读者在别的设备上点了信里的链接，这里几秒内自己变成"订阅好了"（subscribeWatch.mjs）。
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { withBase } from 'vitepress'
import GitHubStar from './GitHubStar.vue'
import TopicGrid from './TopicGrid.vue'
import { closeSubscribe, markSubscribed, subscribeEndpoint, subscribeState } from '../subscribe.js'
import { watchConfirmation } from '../subscribeWatch.mjs'
import { useLiveStats } from '../liveStats.js'
import { track } from '../analytics.js'
import { tidyEmail, emailOk } from '../emailRule.mjs'
import { useI18n } from '../i18n/index.js'
const { t, link, isZh } = useI18n()
const LANGS = [{ code: 'zh', name: '中文' }, { code: 'en', name: 'English' }]
// the page's own language first
const langChoices = computed(() => (isZh.value ? LANGS : [...LANGS].reverse()))

// 公众号二维码：图片放到 docs/public/subscribe/wechat-qr.png 后把这里改成 true；只在中文页面显示
const HAS_WECHAT_QR = false

const email = ref('')
const website = ref('') // 陷阱字段，真人看不到
const picks = ref([]) // 读者在 TopicGrid.vue 里选的方向
const expanded = ref(false)
const state = ref('idle') // idle | lang (choosing the digest's language) | sending | done | error
const queued = ref(false) // 发信服务开通前：先登记，周报发出前再补发确认信
const confirmed = ref(false) // 读者已经点了确认信里的链接（多半在手机上），这里跟着变
let watcher = null
const error = ref('')
const chosen = ref('zh') // the language the reader chose: the "read the latest issue" link follows it
const sendingLang = ref('') // while the sign-up with a chosen language is on its way
const input = ref(null)

const open = computed(() => subscribeState.open)
const { subscriberCount } = useLiveStats(open)
const centered = computed(() => subscribeState.source !== 'auto' || expanded.value)
// 服务器的错误代码 → 文案的 key（error 存 key，显示时再翻译）
const MESSAGES = {
  'bad-email': 'subscribe.badEmail',
  'too-many': 'subscribe.tooMany',
  'mail-failed': 'subscribe.mailFailed',
  'mail-rejected': 'subscribe.mailRejected',
}

// step 1: a well-formed email address, then the choice of language
function submit() {
  if (state.value === 'sending') return
  error.value = ''
  email.value = tidyEmail(email.value)
  if (!emailOk(email.value)) { error.value = MESSAGES['bad-email']; return }
  state.value = 'lang'
}

// step 2: the language chosen, the sign-up goes to the server, which sends the confirmation email in that language
async function send(lang) {
  if (state.value === 'sending') return
  error.value = ''
  state.value = 'sending'
  sendingLang.value = lang
  stopWatching(); confirmed.value = false
  const page = isZh.value ? 'zh' : 'en'
  track('subscribe-submit', { source: subscribeState.source, picks: picks.value.length, lang, page })
  try {
    const res = await fetch(subscribeEndpoint(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // from: the page whose box it is; source: the button that opened the box (header, menu, auto, …)
      body: JSON.stringify({ email: email.value.trim(), domains: picks.value, website: website.value, lang, page,
        from: location.pathname, source: subscribeState.source || '' }),
    })
    const body = await res.json().catch(() => ({}))
    if (!res.ok || !body.ok) throw new Error(body.error || 'failed')
    queued.value = Boolean(body.queued)
    chosen.value = lang
    state.value = 'done'
    markSubscribed()
    if (!queued.value && typeof body.watch === 'string') startWatching(body.watch)
  } catch (e) {
    state.value = 'lang' // stay on the choice, with the error under it, so a second click can retry
    error.value = MESSAGES[e.message] || 'subscribe.network'
  } finally {
    sendingLang.value = ''
  }
}

// 订阅框关掉了也接着问：读者点完确认再打开订阅框，看到的就是"订阅好了"
function startWatching(key) {
  watcher = watchConfirmation({
    url: `${subscribeEndpoint()}status?w=${encodeURIComponent(key)}`,
    onConfirmed: () => { confirmed.value = true; track('subscribe-confirmed-live', { source: subscribeState.source }) },
  })
}
function stopWatching() { watcher?.stop(); watcher = null }
function onVisible() { if (document.visibilityState === 'visible') watcher?.wake() }

function close() {
  track('subscribe-close', { source: subscribeState.source, round: subscribeState.round, done: state.value === 'done' })
  closeSubscribe(); expanded.value = false
}
function onKey(e) { if (e.key === 'Escape' && open.value) close() }

watch(open, async (v) => {
  if (!v) return
  track('subscribe-shown', { source: subscribeState.source, round: subscribeState.round })
  if (state.value !== 'done') { state.value = 'idle'; error.value = '' }
  await nextTick()
  // 读者自己点开的才把光标放进邮箱框；自动弹出的不抢焦点
  if (subscribeState.source !== 'auto') input.value?.focus()
})
// 正中弹框打开时，页面本身不跟着滚
watch(() => open.value && centered.value, (lock) => { document.documentElement.style.overflow = lock ? 'hidden' : '' })
onMounted(() => { window.addEventListener('keydown', onKey); document.addEventListener('visibilitychange', onVisible) })
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey); document.removeEventListener('visibilitychange', onVisible)
  stopWatching(); document.documentElement.style.overflow = ''
})
</script>

<template>
  <Transition name="sub-fade">
    <div v-if="open && centered" class="sub-scrim" aria-hidden="true" @click="close"></div>
  </Transition>
  <Transition :name="centered ? 'sub-pop' : 'sub'">
    <section v-if="open" class="sub-card" :class="{ centered }" role="dialog" :aria-modal="centered ? 'true' : 'false'" aria-labelledby="sub-title">
      <button type="button" class="sub-close" :aria-label="t('subscribe.close')" @click="close">×</button>
      <template v-if="sendingLang || state === 'lang'">
        <h2 id="sub-title" class="sub-title"><i class="sub-dot" aria-hidden="true"></i>{{ t('subscribe.langTitle') }}</h2>
        <p class="sub-lead">{{ t('subscribe.langLead') }}<strong>{{ email.trim() }}</strong>{{ t('subscribe.langLeadAfter') }}</p>
        <div class="sub-langs" role="group" :aria-label="t('subscribe.langTitle')">
          <button v-for="(l, i) in langChoices" :key="l.code" type="button" class="btn sub-lang" :class="i === 0 ? 'btn-accent' : 'sub-lang-other'"
            :lang="l.code === 'zh' ? 'zh-CN' : 'en'" :disabled="state === 'sending'" @click="send(l.code)">{{ state === 'sending' && sendingLang === l.code ? t('subscribe.sending') : l.name }}</button>
        </div>
        <p v-if="error" class="sub-error" role="alert">{{ t(error) }}</p>
        <button type="button" class="sub-more" :disabled="state === 'sending'" @click="state = 'idle'; error = ''">{{ t('subscribe.langBack') }}</button>
      </template>
      <template v-else-if="state !== 'done'">
        <h2 id="sub-title" class="sub-title"><i class="sub-dot" aria-hidden="true"></i><span><span class="nb">{{ t('subscribe.titleA') }}</span>{{ isZh ? '' : ' ' }}<span class="nb">{{ t('subscribe.titleB') }}</span></span></h2>
        <p v-if="subscriberCount" class="sub-count">{{ subscriberCount }}</p>
        <p class="sub-lead">{{ t('subscribe.lead') }}</p>
        <form class="sub-form" novalidate @submit.prevent="submit">
          <label class="sr-only" for="sub-email">{{ t('subscribe.emailLabel') }}</label>
          <input id="sub-email" ref="input" v-model="email" type="email" inputmode="email" autocomplete="email" :placeholder="t('subscribe.emailPlaceholder')" maxlength="254" required>
          <input v-model="website" class="sub-trap" type="text" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">
          <button type="submit" class="btn btn-accent sub-submit" :disabled="state === 'sending'">{{ state === 'sending' ? t('subscribe.sending') : t('subscribe.submit') }}</button>
        </form>
        <p v-if="error" class="sub-error" role="alert">{{ t(error) }}</p>

        <button v-if="!centered" type="button" class="sub-more" @click="expanded = true">{{ t('subscribe.more') }}</button>
        <TopicGrid v-else v-model="picks" class="sub-pick-in-card" />

        <div v-if="HAS_WECHAT_QR && isZh" class="sub-wechat">
          <img :src="withBase('/subscribe/wechat-qr.png')" :alt="t('subscribe.wechatAlt')" width="88" height="88">
          <p>{{ t('subscribe.wechatA') }}<br>{{ t('subscribe.wechatB') }}</p>
        </div>
      </template>
      <template v-else>
        <template v-if="confirmed">
          <h2 id="sub-title" class="sub-title"><i class="sub-dot" aria-hidden="true"></i>{{ t('subscribe.confirmedTitle') }}</h2>
          <p class="sub-lead" role="status"><strong>{{ email.trim() }}</strong>{{ t('subscribe.confirmedAfter') }}</p>
          <!-- 链到读者所选语言的最近一期 -->
          <a class="sub-more sub-next" :href="withBase(chosen === 'en' ? '/en/news/' : '/weekly/')" @click="close">{{ t('subscribe.confirmedNext') }}</a>
        </template>
        <template v-else-if="queued">
          <h2 id="sub-title" class="sub-title"><i class="sub-dot" aria-hidden="true"></i>{{ t('subscribe.queuedTitle') }}</h2>
          <p class="sub-lead">{{ t('subscribe.queuedBefore') }}<strong>{{ email.trim() }}</strong>{{ t('subscribe.queuedAfter') }}</p>
        </template>
        <template v-else>
          <h2 id="sub-title" class="sub-title"><i class="sub-dot" aria-hidden="true"></i>{{ t('subscribe.confirmTitle') }}</h2>
          <p class="sub-lead">{{ t('subscribe.confirmBefore') }}<strong>{{ email.trim() }}</strong>{{ t('subscribe.confirmAfter') }}</p>
        </template>
      </template>
      <p v-if="state === 'done' && subscriberCount" class="sub-count">{{ subscriberCount }}</p>
      <div class="sub-foot">
        <div class="sub-star"><GitHubStar /><span>{{ t('subscribe.star') }}</span></div>
        <p>{{ t('subscribe.footBefore') }}<a :href="link('/contact')">{{ t('subscribe.footLink') }}</a>{{ t('subscribe.footAfter') }}</p>
      </div>
    </section>
  </Transition>
</template>

<style scoped>
/* 毛玻璃背景：只在正中弹框时出现 */
.sub-scrim { position: fixed; inset: 0; z-index: 59; background: rgba(247, 247, 247, 0.38); backdrop-filter: blur(10px) saturate(1.05); -webkit-backdrop-filter: blur(10px) saturate(1.05); }
@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) { .sub-scrim { background: rgba(247, 247, 247, 0.86); } }

.sub-card { position: fixed; inset-inline-end: 24px; inset-block-end: 24px; z-index: 60; inline-size: min(400px, calc(100vw - 48px)); max-block-size: calc(100svh - 48px); overflow-y: auto; padding: 24px 24px 20px; background: var(--bg); color: var(--ink); border: 1px solid var(--rule); border-radius: var(--box); box-shadow: 0 18px 48px rgba(13, 42, 28, 0.16); }
.sub-card.centered { inset: 50% auto auto 50%; transform: translate(-50%, -50%); inline-size: min(600px, calc(100vw - 32px)); max-block-size: calc(100svh - 40px); padding: 28px 32px 22px; box-shadow: 0 24px 64px rgba(13, 42, 28, 0.18); }
.sub-close { position: absolute; inset-block-start: 10px; inset-inline-end: 10px; inline-size: 36px; block-size: 36px; border-radius: 50%; font-size: 22px; line-height: 1; color: var(--muted); }
.sub-close:hover { background: var(--surface); color: var(--ink); }
.sub-title { display: flex; gap: 10px; align-items: baseline; text-wrap: balance; padding-inline-end: 28px; font-size: 1.1875rem; font-weight: 700; line-height: 1.35; letter-spacing: -0.01em; }
.centered .sub-title { font-size: 1.375rem; }
.sub-title .nb { white-space: nowrap; }
.sub-count { margin-block-start: 8px; font-size: var(--step-small); font-weight: 600; font-variant-numeric: tabular-nums; }
.sub-dot { flex: none; inline-size: 11px; block-size: 11px; border-radius: 50%; background: var(--accent); border: 1.5px solid var(--ink); transform: translateY(-1px); }
.sub-lead { margin-block-start: 8px; color: var(--muted); font-size: 0.9375rem; line-height: 1.6; }
.sub-lead strong { color: var(--ink); font-weight: 600; word-break: break-all; }
.sub-form { display: flex; gap: 8px; margin-block-start: 16px; }
/* 邮箱框在浅色、深色模式下都是白底，所以文字、光标、占位字都用固定的深色，不跟主题变 */
.sub-form input[type="email"] { flex: 1; min-inline-size: 0; block-size: 44px; padding-inline: 16px; border: 1px solid var(--control); border-radius: var(--radius); background: #fff; color: #0d2a1c; caret-color: #0d2a1c; font-size: 1rem; }
.sub-form input[type="email"]::placeholder { color: #6b7670; opacity: 1; }
.sub-form input[type="email"]:focus-visible { outline: 2px solid var(--focus); outline-offset: 1px; }
.sub-submit { block-size: 44px; padding-inline: 20px; }
.sub-submit:disabled { opacity: 0.6; }
.sub-trap { position: absolute; inline-size: 1px; block-size: 1px; opacity: 0; pointer-events: none; }
.sub-error { margin-block-start: 8px; color: #9a2b13; font-size: var(--step-small); }
.sub-langs { display: flex; flex-wrap: wrap; gap: 10px; margin-block-start: 16px; }
.sub-lang { min-inline-size: 132px; justify-content: center; }
.sub-lang-other { border: 1px solid var(--control); background: transparent; color: var(--ink); }
.sub-lang-other:hover:not(:disabled) { border-color: var(--ink); }
.sub-more { margin-block-start: 12px; min-block-size: 32px; color: var(--muted); font-size: var(--step-small); text-decoration: underline; text-decoration-color: var(--control); text-underline-offset: 4px; }
.sub-more:hover { color: var(--ink); }
.sub-next { display: inline-flex; align-items: center; }

/* 金融领域 × 任务 选择表在 TopicGrid.vue；这里只管它在卡片里上方的间隔和分隔线 */
.sub-pick-in-card { margin-block-start: 20px; padding-block-start: 16px; border-block-start: 1px solid var(--rule); }

.sub-wechat { display: flex; gap: 14px; align-items: center; margin-block-start: 16px; padding-block-start: 16px; border-block-start: 1px solid var(--rule); font-size: var(--step-small); color: var(--muted); }
.sub-wechat img { border-radius: var(--fig-radius); background: #fff; }
.sub-foot { display: flex; flex-direction: column; align-items: flex-start; gap: 10px; margin-block-start: 18px; padding-block-start: 16px; border-block-start: 1px solid var(--rule); }
.centered .sub-foot { flex-direction: row; align-items: center; justify-content: space-between; flex-wrap: wrap; }
.sub-star { display: flex; align-items: center; gap: 10px; color: var(--muted); font-size: var(--step-small); }
.sub-foot p { color: var(--muted); font-size: var(--step-small); line-height: 1.6; }
.sub-foot p a { color: var(--ink); text-decoration: underline; text-decoration-color: var(--control); text-underline-offset: 4px; }
.sr-only { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }

.sub-enter-active, .sub-leave-active { transition: opacity 180ms ease-out, transform 180ms ease-out; }
.sub-enter-from, .sub-leave-to { opacity: 0; transform: translateY(12px); }
.sub-pop-enter-active, .sub-pop-leave-active { transition: opacity 180ms ease-out, transform 180ms ease-out; }
.sub-pop-enter-from, .sub-pop-leave-to { opacity: 0; transform: translate(-50%, -48%) scale(0.98); }
.sub-fade-enter-active, .sub-fade-leave-active { transition: opacity 180ms ease-out; }
.sub-fade-enter-from, .sub-fade-leave-to { opacity: 0; }
@media (prefers-reduced-motion: reduce) { .sub-enter-active, .sub-leave-active, .sub-pop-enter-active, .sub-pop-leave-active, .sub-fade-enter-active, .sub-fade-leave-active { transition: none; } }

@media (max-width: 375px) {
  .sub-title .nb { white-space: normal; }
}
@media (max-width: 640px) {
  /* 自动弹出的小卡片：从底部升起 */
  .sub-card:not(.centered) { inset-inline: 0; inset-block-end: 0; inline-size: 100%; max-block-size: 85svh; border-radius: var(--box) var(--box) 0 0; border-inline: 0; border-block-end: 0; padding: 20px 20px calc(16px + env(safe-area-inset-bottom)); }
  .sub-card.centered { padding: 22px 16px 18px; max-block-size: calc(100svh - 24px); }
}
</style>
