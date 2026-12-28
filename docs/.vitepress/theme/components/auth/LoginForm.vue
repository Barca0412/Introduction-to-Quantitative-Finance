<script setup>
import { ref, computed, nextTick, onBeforeUnmount, useId } from 'vue'
import { useI18n } from '../../i18n/index.js'
import { findDemoUser, signIn, previewEnabled, accountEnabled, sendCode, verifyCode, register } from '../../auth.js'

const props = defineProps({tone:{type:String,default:'site'}, title:String, lead:String, headingId:String})
const { t } = useI18n()
const step = ref(1), email = ref(''), code = ref(''), error = ref(''), first = ref(null)
const role = ref(''), org = ref(''), accepted = ref(false), wait = ref(0)
const uid = useId()
const label = computed(()=>step.value===3?t('auth.complete'):step.value===2?t('auth.codeTitle'):props.title || t('auth.combined'))
let interval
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
onBeforeUnmount(()=>clearInterval(interval))
async function submit(){
  if (!accountEnabled || busy.value) return
  if(step.value===1) return send()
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
      <p v-if="lead" class="lf-lead">{{ lead }}</p>
      <input ref="first" class="lf-input" type="email" v-model="email" autocomplete="off" inputmode="email" :aria-label="t('auth.email')" :placeholder="t('auth.email')" maxlength="254" required />
    </template>
    <template v-else-if="step===2">
      <p class="lf-lead">{{ email }}<br>{{ previewEnabled ? t('auth.demoCode') : t('auth.codeMailed') }}</p>
      <input ref="first" class="lf-input digits" type="text" v-model="code" maxlength="6" inputmode="numeric" autocomplete="off" :placeholder="t('auth.codePh')" :aria-label="t('auth.codeLabel')" required />
    </template>
    <template v-else>
      <p class="lf-lead">{{ email }}</p>
      <label>{{ t('auth.role') }}<select ref="first" class="lf-input" v-model="role" required>
        <option disabled value="">{{ t('auth.choose') }}</option>
        <option v-for="key in ['student','faculty','industry','other']" :value="key" :key="key">{{ t('auth.'+key) }}</option>
      </select></label>
      <label>{{ t('auth.affiliation') }}<input class="lf-input" v-model="org" maxlength="100" required :placeholder="t('auth.orgHint')" autocomplete="off"></label>
      <label class="accept"><input type="checkbox" v-model="accepted" required> {{ t('auth.consent') }}</label>
    </template>
    <p v-if="error" class="lf-error" role="alert">{{error}}</p>
    <button class="lf-btn" type="submit" :disabled="!accountEnabled || busy || (step===3 && (!role || !org.trim() || !accepted))">{{ t(step===1?'auth.sendCode':step===2?'auth.verify':'auth.confirm') }}</button>
    <div class="lf-alt" v-if="step>1">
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
.lf .digits::placeholder {letter-spacing:0}
.lf .lf-btn {border:0;min-height:46px;margin-top:16px;border-radius:30px;font-size:15px;font-weight:600;text-align:center;background:var(--button);color:var(--button-text);cursor:pointer}
.lf button:disabled {opacity:.48;cursor:default}
.lf button:enabled:hover {filter:brightness(.94)}
.lf-alt {display:flex;gap:8px 18px;align-items:center;justify-content:center;flex-wrap:wrap;margin-top:10px}
.lf-alt button {font-size:13px;min-height:34px;text-decoration:underline;text-underline-offset:4px;color:var(--hint)}
.lf label {display:block;font-size:13px;margin-top:12px}
.lf label .lf-input {margin-top:4px;height:42px}
.lf label.accept {display:flex;align-items:center;gap:8px;min-height:32px}
.accept input {appearance:auto;width:16px;height:16px;flex:none;accent-color:var(--text)}
.lf-site .lf-title,.lf-site .lf-lead {text-align:center;text-wrap:balance}
.lf-site .lf-lead {color:var(--ink);opacity:.8}
@media(max-width:640px){.lf .lf-title{font-size:21px}.lf .lf-lead{font-size:13px}.lf .lf-btn{margin-top:13px}}
</style>
