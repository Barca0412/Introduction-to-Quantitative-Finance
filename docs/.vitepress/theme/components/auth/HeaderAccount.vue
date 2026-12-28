<script setup>
import { computed, onMounted, onBeforeUnmount, ref } from 'vue'
import { auth, accountEnabled, hasAccount, openAccount, openLogin, signOut } from '../../auth.js'
import { useI18n } from '../../i18n/index.js'
const { t, link, pick } = useI18n()
const root=ref(null), open=ref(false), toggle=ref(null)
const initial=computed(()=>Array.from(auth.user?.name||auth.user?.email||'?')[0].toUpperCase())
function choose(view){open.value=false;toggle.value?.focus();if(view==='exit')signOut();else openAccount(view)}
function outside(e){if(!root.value?.contains(e.target))open.value=false}
function escape(e){if(e.key==='Escape' && open.value){open.value=false;toggle.value?.focus()}}
onMounted(()=>{document.addEventListener('pointerdown',outside);document.addEventListener('focusin',outside);document.addEventListener('keydown',escape)})
onBeforeUnmount(()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('focusin',outside);document.removeEventListener('keydown',escape)})
</script>
<template>
  <div v-if="accountEnabled && !auth.unavailable" class="hd-account" ref="root">
    <button v-if="!hasAccount" type="button" class="hd-login" @click="openLogin('header')">{{ t('auth.login') }}</button>
    <template v-else>
      <button ref="toggle" type="button" class="hd-avatar" :aria-label="t('auth.account')" :aria-expanded="open" @click="open=!open">{{initial}}</button>
      <div class="hd-menu" v-if="open">
        <div>{{auth.user.email}}</div>
        <a :href="link('/account/')" @click="open=false">{{t('auth.dashboard')}}</a>
        <button type="button" @click="choose('follow')">{{pick('关注','Following')}}</button>
        <button type="button" @click="choose('weekly')">{{pick('周报','Weekly digest')}}</button>
        <button type="button" @click="choose('skills')">{{pick('Agent 与技能','Agent & skills')}}</button>
        <button type="button" @click="choose('profile')">{{pick('账号','Account')}}</button>
        <button type="button" @click="choose('exit')">{{t('auth.signOut')}}</button>
      </div>
    </template>
  </div>
</template>
<style scoped>
.hd-account {position:relative;display:flex;align-items:center;flex:none}
.hd-account .hd-login,.hd-account .hd-avatar {position:relative;display:inline-flex;align-items:center;justify-content:center;min-height:34px;white-space:nowrap;font-size:14px;font-weight:600;line-height:1.2;border:0;background:#f7df12;color:#102d21;border-radius:22px;padding:0 18px}
.hd-account .hd-avatar {background:var(--ink);color:var(--bg);width:34px;padding:0}
.hd-account :is(.hd-login,.hd-avatar):before {content:'';position:absolute;inset:-5px 0}
.hd-account .hd-login:hover {background:#ffe936}
.hd-menu {position:absolute;z-index:6;top:calc(100% + 10px);right:0;width:min(238px,82vw);box-sizing:border-box;padding:6px;background:var(--bg);color:var(--ink);border:1px solid var(--rule);border-radius:11px;box-shadow:0 12px 32px #00180c20;text-align:left}
.hd-menu div {font-size:13px;line-height:1.6;color:var(--muted);border-bottom:1px solid var(--rule);padding:9px 12px;margin-bottom:4px;overflow-wrap:anywhere;white-space:normal}
.hd-menu :is(button,a) {display:block;text-align:left;width:100%;font-size:14px;color:var(--ink);padding:9px 12px;border-radius:6px;min-height:42px}
.hd-menu a {font-weight:600}
.hd-menu button:last-child {border-top:1px solid var(--rule);border-radius:0}
.hd-menu :is(button,a):hover {background:var(--surface)}
@media(max-width:1004px){.hd-account .hd-login{font-size:13px;padding-inline:12px}}
@media(max-width:760px){#site-header.on-home .hd-account .hd-avatar{background:#f7df12;color:#102d21}}
</style>
