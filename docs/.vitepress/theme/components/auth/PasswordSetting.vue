<script setup>
// 个人主页「账号」里的登录密码（12-28）：注册只用验证码，密码可选。
// 设置和修改都要先收一个发到本人邮箱的验证码，单凭登录状态改不了密码；忘了密码就用验证码登录后在这里重设。
import { onMounted, ref } from 'vue'
import { auth, passwordStatus, sendCode, setPassword, previewEnabled } from '../../auth.js'
import { useI18n } from '../../i18n/index.js'

const { t } = useI18n()
const has = ref(null)          // true / false / null（查不到）
const open = ref(false), sent = ref(false), busy = ref(false), shown = ref(false)
const code = ref(''), password = ref(''), error = ref(''), done = ref(false), wait = ref(0)
let timer
onMounted(async () => { has.value = await passwordStatus() })

function start() { open.value = true; sent.value = false; code.value = ''; password.value = ''; error.value = ''; done.value = false }
function cancel() { open.value = false; error.value = ''; clearInterval(timer) }
async function mail() {
  error.value = ''
  if (!previewEnabled) {
    busy.value = true
    const answer = await sendCode(auth.user.email)
    busy.value = false
    if (!answer.ok) { error.value = t('auth.' + answer.error); return }
  }
  sent.value = true
  clearInterval(timer); wait.value = 60
  timer = setInterval(() => { if (--wait.value <= 0) clearInterval(timer) }, 1000)
}
async function save() {
  error.value = ''
  if (password.value.length < 8) { error.value = t('auth.weakPassword'); return }
  const typed = code.value.replace(/\s/g, '')
  if (!/^\d{6}$/.test(typed)) { error.value = t('auth.wrongCode'); return }
  busy.value = true
  const answer = await setPassword(typed, password.value)
  busy.value = false
  if (!answer.ok) { error.value = t('auth.' + answer.error); return }
  has.value = true; open.value = false; done.value = true; password.value = ''; code.value = ''
}
</script>

<template>
  <section class="pw-block" aria-labelledby="pw-title">
    <h2 id="pw-title">{{ t('auth.pwTitle') }}</h2>
    <p class="pw-note">{{ has ? t('auth.pwSet') : t('auth.pwNone') }}</p>
    <p v-if="done" class="pw-ok" role="status">{{ t('auth.pwSaved') }}</p>
    <button v-if="!open" type="button" class="btn pw-start" @click="start">{{ has ? t('auth.pwChangeBtn') : t('auth.pwSetBtn') }}</button>
    <form v-else class="pw-form" novalidate @submit.prevent="sent ? save() : mail()">
      <p class="pw-note">{{ t('auth.pwCodeLead', { email: auth.user.email }) }}<template v-if="previewEnabled"> {{ t('auth.demoCode') }}</template></p>
      <template v-if="sent">
        <label class="cs-field">{{ t('auth.codeLabel') }}<input type="text" v-model="code" inputmode="numeric" maxlength="6" autocomplete="one-time-code" :placeholder="t('auth.codePh')" required></label>
        <label class="cs-field">{{ t('auth.pwNew') }}
          <span class="pw-wrap"><input :type="shown ? 'text' : 'password'" v-model="password" autocomplete="new-password" maxlength="128" :placeholder="t('auth.pwNewPh')" required>
            <button type="button" class="pw-eye" :aria-pressed="shown" @click="shown = !shown">{{ shown ? t('auth.pwHide') : t('auth.pwShow') }}</button></span></label>
      </template>
      <p v-if="error" class="pw-bad" role="alert">{{ error }}</p>
      <div class="pw-actions">
        <button type="submit" class="btn btn-accent" :disabled="busy">{{ sent ? t('auth.pwSave') : t('auth.sendCode') }}</button>
        <button v-if="sent" type="button" class="pw-link" :disabled="busy || wait > 0" @click="mail">{{ t('auth.resend') }}{{ wait ? ' (' + wait + 's)' : '' }}</button>
        <button type="button" class="pw-link" @click="cancel">{{ t('auth.pwCancel') }}</button>
      </div>
    </form>
  </section>
</template>

<style scoped>
.pw-block { margin-top:36px; padding-top:24px; border-top:1px solid var(--rule); }
.pw-block h2 { font-size:18px; font-weight:600; line-height:1.5; }
.pw-note { color:var(--muted); font-size:14px; line-height:1.7; margin:6px 0 14px; }
.pw-ok { font-size:14px; margin:0 0 12px; }
.pw-start { block-size:42px; padding-inline:20px; border:1px solid var(--control); font-weight:500; }
.pw-start:hover { border-color:var(--ink); }
.pw-bad { color:#ac3e25; font-size:13px; margin-top:10px; }
:global(.dark .pw-block .pw-bad) { color:#ffb1a1; }
.pw-form .cs-field { display:block; margin-top:14px; font-size:14px; }
.pw-form input { display:block; width:100%; box-sizing:border-box; border:1px solid var(--control); background:var(--bg); color:var(--ink); padding:8px 12px; margin-top:6px; min-height:44px; font-size:16px; border-radius:7px; }
.pw-wrap { position:relative; display:block; }
.pw-wrap input { padding-right:64px; }
.pw-eye { position:absolute; right:4px; bottom:0; height:44px; padding:0 12px; font-size:13px; color:var(--muted); }
.pw-actions { display:flex; align-items:center; gap:8px 18px; flex-wrap:wrap; margin-top:18px; }
.pw-link { font-size:14px; color:var(--muted); text-decoration:underline; text-underline-offset:4px; }
.pw-link:disabled { opacity:.5; }
</style>
