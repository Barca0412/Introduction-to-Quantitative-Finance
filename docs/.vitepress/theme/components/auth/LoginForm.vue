<script setup>
import { ref, computed, nextTick, onBeforeUnmount, onMounted, useId } from 'vue'
import { useI18n } from '../../i18n/index.js'
import { findDemoUser, signIn, previewEnabled, accountEnabled, sendCode, verifyCode, register, passwordLogin, lastLogin, forgetLogin, previewRead } from '../../auth.js'

const props = defineProps({tone:{type:String,default:'site'}, title:String, lead:String, headingId:String})
const { t } = useI18n()
const step = ref(1), email = ref(''), code = ref(''), error = ref(''), first = ref(null)
const role = ref(''), org = ref(''), accepted = ref(false), wait = ref(0)
const uid = useId()
// 12-28：在这台浏览器登录过的人看到的是登录框（欢迎回来、邮箱已填好），不再看新用户的介绍；
// 密码是备选，默认验证码，上次用密码登录的默认密码。
const known = ref(false), method = ref('code'), password = ref(''), shown = ref(false)
onMounted(()=>{
  const last = lastLogin()
  if (!last) return
  known.value = true
  email.value = last.email
  method.value = last.method
})
const label = computed(()=>step.value===3?t('auth.complete'):step.value===2?t('auth.codeTitle'):known.value?t('auth.welcomeBack'):props.title || t('auth.combined'))
const leadText = computed(()=>known.value ? (props.title || t('auth.welcomeLead')) : props.lead)
function useMethod(next){
  method.value = next
  error.value = ''
  password.value = ''
  nextTick(()=>(next==='password' && email.value ? pw.value : first.value)?.focus({preventScroll:true}))
}
function otherEmail(){
  forgetLogin()
  known.value = false
  email.value = ''
  password.value = ''
  error.value = ''
  nextTick(focus)
}
const pw = ref(null)
let interval, since
// 12-29 用户定：验证码那一步，「没收到看垃圾邮件」单独一行挨着重新发送；发出 30 秒还没输入就展开成一块，写清去哪找。
const elapsed = ref(0)
const spamOpen = computed(()=>!previewEnabled && step.value===2 && !code.value && elapsed.value>=30)
function focus(){ first.value?.focus({preventScroll:true}) }
defineExpose({focus})
function change(s){
  error.value=''
  code.value=''
  step.value=s
  nextTick(focus)
}
const busy = ref(false)
let ticket = ''
function countdown(){
  clearInterval(interval)
  wait.value=60
  interval=setInterval(()=>{if(--wait.value<=0)clearInterval(interval)},1000)
  clearInterval(since)
  elapsed.value=0
  since=setInterval(()=>{if(++elapsed.value>=30)clearInterval(since)},1000)
}
async function send(){
  email.value=email.value.trim().toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.value)) {error.value=t('auth.badEmail');return}
  if (!previewEnabled) {
    busy.value=true
    const answer=await sendCode(email.value)
    busy.value=false
    if(!answer.ok){error.value=t('auth.'+answer.error);return}
  }
  if(step.value!==2) change(2); else error.value=''
  countdown()
}
onBeforeUnmount(()=>{clearInterval(interval);clearInterval(since)})
async function loginWithPassword(){
  email.value=email.value.trim().toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.value)) {error.value=t('auth.badEmail');return}
  if (!password.value) {error.value=t('auth.wrongPassword');pw.value?.focus();return}
  if (previewEnabled) {
    const user=findDemoUser(email.value)
    const saved=previewRead('pw:'+email.value) || (email.value==='reader@example.com' ? 'reader-pass-2027' : null)
    if(!user || saved!==password.value){error.value=t('auth.wrongPassword');pw.value?.focus();return}
    return signIn(user,'password')
  }
  busy.value=true
  const answer=await passwordLogin(email.value, password.value)
  busy.value=false
  if(!answer.ok){error.value=t('auth.'+answer.error);password.value='';pw.value?.focus();return}
  signIn(answer.user,'password')
}
async function submit(){
  if (!accountEnabled || busy.value) return
  if(step.value===1) return method.value==='password' ? loginWithPassword() : send()
  if(step.value===2){
    const typed=code.value.replace(/\s/g,'')
    if (previewEnabled) {
      if(typed!=='123456'){error.value=t('auth.invalidDemo');focus();return}
      const user=findDemoUser(email.value)
      if(user) return signIn(user)
      return change(3)
    }
    if(!/^\d{6}$/.test(typed)){error.value=t('auth.wrongCode');focus();return}
    busy.value=true
    const answer=await verifyCode(email.value, typed)
    busy.value=false
    if(!answer.ok){error.value=t('auth.'+answer.error);focus();return}
    if(answer.user) return signIn(answer.user)
    ticket=answer.ticket
    return change(3)
  }
  if(!role.value||!org.value.trim()||!accepted.value){error.value=t('auth.required');return}
  if (previewEnabled) return signIn({ email:email.value, role:role.value, org:org.value.trim() })
  busy.value=true
  const answer=await register(ticket, role.value, org.value.trim())
  busy.value=false
  if(!answer.ok){
    error.value=t('auth.'+answer.error)
    if(answer.error==='ticketExpired') change(1)
    return
  }
  signIn(answer.user)
}
</script>

<template>
  <form class="lf" :class="'lf-'+tone" novalidate @submit.prevent="submit">
    <h2 class="lf-title" :id="headingId || uid" aria-live="polite">{{ label }}</h2>
    <template v-if="step===1">
      <p v-if="leadText" class="lf-lead">{{ leadText }}</p>
      <input ref="first" class="lf-input" type="email" v-model="email" :autocomplete="method==='password'?'username':'off'" inputmode="email" :aria-label="t('auth.email')" :placeholder="t('auth.email')" maxlength="254" required />
      <div v-if="method==='password'" class="lf-pw">
        <input ref="pw" class="lf-input" :type="shown?'text':'password'" v-model="password" autocomplete="current-password" :aria-label="t('auth.password')" :placeholder="t('auth.password')" maxlength="128" required />
        <button type="button" class="lf-eye" :aria-pressed="shown" @click="shown=!shown">{{ shown ? t('auth.pwHide') : t('auth.pwShow') }}</button>
      </div>
    </template>
    <template v-else-if="step===2">
      <p class="lf-lead">{{ email }}<br>{{ previewEnabled ? t('auth.demoCode') : t('auth.codeMailed') }}</p>
      <input ref="first" class="lf-input digits" type="text" v-model="code" maxlength="6" inputmode="numeric" autocomplete="off" :placeholder="t('auth.codePh')" :aria-label="t('auth.codeLabel')" required />
    </template>
    <template v-else>
      <p class="lf-lead">{{ email }}</p>
      <div class="lf-role" role="group" :aria-label="t('auth.role')"><span>{{ t('auth.role') }}</span>
        <div><button v-for="(key, i) in ['student','faculty','finance','tech','public','other']" :key="key" :ref="el => { if (i === 0) first = el }" type="button" :aria-pressed="role === key" @click="role = key">{{ t('auth.'+key) }}</button></div>
      </div>
      <label>{{ t('auth.affiliation') }}<input class="lf-input" v-model="org" maxlength="100" required :placeholder="t('auth.orgHint')" autocomplete="off"></label>
      <label class="accept"><input type="checkbox" v-model="accepted" required> {{ t('auth.consent') }}</label>
    </template>
    <p v-if="error" class="lf-error" role="alert">{{error}}</p>
    <button class="lf-btn" type="submit" :disabled="!accountEnabled || busy || (step===3 && (!role || !org.trim() || !accepted))">{{ t(step===1?(method==='password'?'auth.signInBtn':'auth.sendCode'):step===2?'auth.verify':'auth.confirm') }}</button>
    <div class="lf-alt" v-if="step===1">
      <button type="button" @click="useMethod(method==='password'?'code':'password')">{{ t(method==='password'?'auth.useCode':'auth.usePassword') }}</button>
      <button type="button" v-if="known" @click="otherEmail">{{ t('auth.changeEmail') }}</button>
    </div>
    <template v-if="step===2 && !previewEnabled">
      <div v-if="spamOpen" class="lf-spam" role="status"><b>{{ t('auth.spamTitle') }}</b>{{ t('auth.spamLead') }}
        <ul><li>{{ t('auth.spamFolder') }}</li><li>{{ t('auth.spamGmail') }}</li><li>{{ t('auth.spamWork') }}</li></ul></div>
      <p v-else class="lf-hint">{{ t('auth.spamHint') }}</p>
    </template>
    <div class="lf-alt" :class="{tight: step===2 && !previewEnabled && !spamOpen}" v-if="step>1">
      <button type="button" @click="change(1)">{{ t('auth.changeEmail') }}</button>
      <button type="button" v-if="step===2" :disabled="wait>0 || busy" @click="send">{{ t('auth.resend') }}{{ wait?' ('+wait+'s)':'' }}</button>
    </div>
  </form>
</template>

<style scoped>
.lf {--text:var(--ink);--hint:var(--muted);--border:var(--control);--fill:var(--bg);--button:var(--accent);--button-text:#102a1f;--bad:#ac3e25;min-width:0;width:100%;color:var(--text);font:400 14px/1.55 var(--font);text-align:left;}
.lf-dark {--text:#f6f6f7;--hint:#bdbdc3;--border:#414147;--fill:#161619;--button:#f2f2f3;--button-text:#141417;--bad:#ffb1a1}
.lf .lf-title {margin:0;border:0;padding:0;color:var(--text);font-size:24px;font-weight:550;line-height:1.36;letter-spacing:0;text-wrap:balance}
.lf .lf-lead,.lf .lf-error {margin:8px 0 0;font-size:14px;line-height:1.7;color:var(--hint);overflow-wrap:anywhere;text-wrap:pretty}
.lf .lf-title + .lf-input,.lf .lf-lead + .lf-input {margin-block-start:20px}
.lf .lf-error {color:var(--bad);font-size:13px}
.lf .lf-input,.lf .lf-btn {display:block;width:100%;height:46px;min-width:0;box-sizing:border-box;border-radius:8px;padding:0 15px;font:inherit;font-size:16px;text-align:left;line-height:normal;letter-spacing:normal}
.lf .lf-input {background:var(--fill);border:1px solid var(--border);color:var(--text)}
.lf .lf-input::placeholder {color:var(--hint);opacity:.85}
.lf-dark {color-scheme:dark}
.lf .lf-input:focus-visible {outline:2px solid var(--hint);outline-offset:2px}
.lf .digits {letter-spacing:.36em;text-align:center}
.lf-pw {position:relative;margin-top:10px}
.lf-pw .lf-input {padding-right:64px}
.lf .lf-eye {position:absolute;top:0;right:4px;height:46px;padding:0 12px;font-size:13px;color:var(--hint);background:none;border:0;cursor:pointer}
.lf .digits::placeholder {letter-spacing:0}
.lf .lf-btn {border:0;min-height:46px;margin-top:16px;border-radius:30px;font-size:15px;font-weight:600;text-align:center;background:var(--button);color:var(--button-text);cursor:pointer}
.lf button:disabled {opacity:.48;cursor:default}
.lf button:enabled:hover {filter:brightness(.94)}
.lf-alt {display:flex;gap:8px 18px;align-items:center;justify-content:center;flex-wrap:wrap;margin-top:10px}
.lf .lf-hint {margin:14px 0 0;font-size:13px;line-height:1.65;color:var(--hint);text-align:center}
.lf-alt.tight {margin-top:2px}
.lf .lf-spam {margin-top:14px;padding:12px 14px;border:1px solid var(--border);border-radius:8px;background:var(--fill);font-size:13px;line-height:1.65;color:var(--text)}
.lf .lf-spam b {font-weight:600}
.lf .lf-spam ul {margin:6px 0 0 18px;padding:0;list-style:disc}
.lf .lf-spam li {margin:0}
.lf-alt button {font-size:13px;min-height:34px;text-decoration:underline;text-underline-offset:4px;color:var(--hint)}
.lf label {display:block;font-size:13px;margin-top:12px}
.lf label .lf-input {margin-top:4px;height:42px}
.lf-role {margin-top:14px;font-size:13px}
.lf-role > div {display:flex;flex-wrap:wrap;gap:6px;margin-top:6px}
.lf-role button {min-height:34px;padding:4px 12px;border:1px solid var(--border);border-radius:999px;background:var(--fill);color:var(--text);font:inherit;font-size:14px;line-height:1.4}
.lf-role button:hover {border-color:var(--text)}
.lf-role button[aria-pressed=true] {background:var(--text);border-color:var(--text);color:var(--fill)}
.lf label.accept {display:flex;align-items:center;gap:8px;min-height:32px}
.accept input {appearance:auto;width:16px;height:16px;flex:none;accent-color:var(--text)}
.lf-site .lf-title,.lf-site .lf-lead {text-align:center;text-wrap:balance}
.lf-site .lf-lead {color:var(--ink);opacity:.8}
@media(max-width:640px){.lf .lf-title{font-size:21px}.lf .lf-lead{font-size:13px}.lf .lf-btn{margin-top:13px}}
</style>
