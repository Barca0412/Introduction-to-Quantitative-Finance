<script setup>
// 「待上线」加倒计时：VITE_SKILLS_SOON=1 时代替新版 MCP 相关的一切（选研究技能、点数余额、接入的客户端），见 skillsSoon.mjs。
// 用法：<SkillsSoon v-if="mcpSoon" />；可传 title（默认「研究技能与点数」）和 heading（标题用的标签，默认 h2）。
// 数字只在浏览器里挂载后才算：静态生成的页面里没有数字，免得和打开时的时间对不上。
// 「正式开通后邮件通知我」（12-29 站长定）：没登录的先登录，登录完自动登记；登记存在订阅服务（launch_notify），
// 开通那天由站长批准后用 subscribe_server.py send-launch 发信。两处倒计时共用这一份，在一处登记，另一处也显示已登记。
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from '../../i18n/index.js'
import { accountEnabled, auth, hasAccount, requireLogin, sendWish, updateReader } from '../../auth.js'
import { skillsLiveAt, countdownParts } from './skillsSoon.mjs'
defineProps({ heading: { type: String, default: 'h2' }, title: String, text: String })
const { pick } = useI18n()
const state = ref('wait')   // 'wait' 还没挂载 | 'count' 倒计时 | 'due' 时间到了
const left = ref(null)
let timer
function tick() {
  left.value = countdownParts(skillsLiveAt, Date.now())
  state.value = left.value ? 'count' : 'due'
  if (!left.value) clearInterval(timer)
}
onMounted(() => { tick(); if (left.value) timer = setInterval(tick, 20000) })
onBeforeUnmount(() => clearInterval(timer))
const two = (n) => String(n).padStart(2, '0')

// 账号服务关着或连不上时不放按钮：登记不了，就不让人点。
const canAsk = computed(() => accountEnabled && !auth.unavailable)
const asked = computed(() => hasAccount.value && Boolean(auth.user?.launchNotify))
const busy = ref(false)
const failed = ref(false)
const masked = computed(() => {
  const [name, host] = String(auth.user?.email || '').split('@')
  return host ? name.slice(0, 1) + '***@' + host : ''
})
async function set(on) {
  if (!hasAccount.value) return
  busy.value = true
  failed.value = false
  failed.value = !(await updateReader({ launchNotify: on }))
  if (!failed.value) sendWish({ area: 'launch', on })
  busy.value = false
}
const ask = () => requireLogin('launch', () => set(true))
</script>

<template>
  <section class="soon" aria-live="off">
    <component :is="heading" class="soon-title">{{ title || pick('研究技能与点数', 'Research Skills and Points') }}<span class="soon-tag">{{ state === 'due' ? pick('即将上线', 'Launching Soon') : pick('待上线', 'Coming Soon') }}</span></component>
    <p class="soon-text">{{ text || pick('新版 Agent 接入正在做上线前的检查。上线后可以在这里选择研究技能、查看点数余额和已接入的客户端。', 'The new Agent connection is in final testing. After launch, this is where you choose research skills and see your points and connected clients.') }}</p>
    <p v-if="state === 'count'" class="soon-count">
      <span>{{ pick('距上线', 'Launches in') }}</span>
      <b>{{ left.days }}</b><i>{{ pick('天', left.days === 1 ? 'day' : 'days') }}</i>
      <b>{{ two(left.hours) }}</b><i>{{ pick('小时', left.hours === 1 ? 'hour' : 'hours') }}</i>
      <b>{{ two(left.minutes) }}</b><i>{{ pick('分', 'min') }}</i>
    </p>
    <p v-else-if="state === 'due'" class="soon-count soon-due">{{ pick('即将上线，请稍候。', 'Opening shortly.') }}</p>
    <p v-else class="soon-count" aria-hidden="true">&nbsp;</p>
    <div v-if="canAsk" class="soon-notify">
      <template v-if="asked">
        <span role="status">{{ pick('已登记，正式开通后发邮件到 ', 'Noted. We will email ') }}<b>{{ masked }}</b>{{ pick('。', ' at launch.') }}</span>
        <button type="button" class="soon-undo" :disabled="busy" @click="set(false)">{{ pick('取消', 'Cancel') }}</button>
      </template>
      <button v-else type="button" class="btn btn-accent" :disabled="busy" @click="ask">{{ pick('正式开通后邮件通知我', 'Email me at launch') }}</button>
      <span v-if="failed" role="alert" class="soon-bad">{{ pick('没有保存上，请稍后再试。', 'Not saved. Please try again later.') }}</span>
    </div>
  </section>
</template>

<style scoped>
.soon { border:1px solid var(--rule); border-radius:8px; padding:18px 20px; background:var(--bg); color:var(--ink); }
.soon-title { margin:0; padding:0; border:0; font-size:18px; font-weight:600; line-height:1.5; display:flex; align-items:center; flex-wrap:wrap; gap:10px; }
.soon-tag { font-size:12px; font-weight:600; line-height:1.6; padding:1px 9px; border-radius:999px; background:var(--surface); color:var(--ink); white-space:nowrap; }
.soon-text { margin:6px 0 0; font-size:14px; line-height:1.7; color:var(--muted); }
.soon-count { margin:14px 0 0; min-height:38px; display:flex; align-items:baseline; flex-wrap:wrap; gap:0 6px; font-family:var(--font); font-size:14px; color:var(--muted); }
.soon-count span { margin-right:6px; }
.soon-count b { font-size:28px; font-weight:500; line-height:1.3; color:var(--ink); font-variant-numeric:tabular-nums; }
.soon-count i { font-style:normal; margin-right:8px; }
.soon-due { color:var(--ink); align-items:center; }
.soon-notify { margin:14px 0 0; min-height:40px; display:flex; align-items:center; flex-wrap:wrap; gap:8px 14px; font-size:14px; line-height:1.7; color:var(--muted); }
.soon-notify .btn { min-height:40px; font-size:14px; }
.soon-notify b { font-weight:500; color:var(--ink); }
.soon-undo { padding:0; border:0; background:none; font:inherit; color:var(--ink); text-decoration:underline; text-underline-offset:3px; cursor:pointer; }
.soon-undo:disabled { opacity:.5; cursor:default; }
.soon-bad { color:#ac3e25; font-size:13px; }
</style>
