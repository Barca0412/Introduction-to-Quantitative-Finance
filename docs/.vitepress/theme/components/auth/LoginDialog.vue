<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { auth, closeLogin, loadAuth, openLogin, signIn, previewEnabled, accountEnabled, openAccount, findDemoUser, signOut } from '../../auth.js'
import { useI18n } from '../../i18n/index.js'
import LoginForm from './LoginForm.vue'
import art from './note-black.svg'
import AccountPreview from './AccountPreview.vue'

const { t, path } = useI18n()
const dialog = computed(() => auth.dialog)
const phoneMode = computed(() => dialog.value?.mode === 'phone')
const pageOpen = computed(() => dialog.value?.mode === 'login')
const compact = computed(() => ['auto', 'prompt'].includes(dialog.value?.mode))
// 点了按钮弹出的登录框，标题跟着场景走（用户 12-28 定）；其他情况用 LoginForm 的通用标题
const promptTitle = computed(() => dialog.value?.mode === 'prompt' ? t(`auth.promptTitle_${dialog.value.reason}`) : undefined)
const lead = computed(() => {
  if (dialog.value?.mode === 'prompt') return t(`auth.prompt_${dialog.value.reason}`)
  return t(compact.value ? 'auth.timerHint' : 'auth.emailHint')
})
// 换页时关掉上一页弹出的登录框。资讯单条和教程不再一进页面就弹框（用户 12-28 定）：
// 正文照常显示，没登录时由页面里的 LoginCut 从正文上沿盖毛玻璃。
function promptOnEntry() {
  if (auth.dialog?.mode === 'prompt' && auth.dialog.path !== location.pathname) closeLogin()
}
watch(path, promptOnEntry, { flush: 'post' })
const account = computed(() => dialog.value?.mode === 'account')
const box = ref(null)
const pageForm = ref(null)
// 下面是绑定手机号小框的状态
const target = ref('')
const code = ref('')
const step = ref(1) // 1 填手机号，2 填验证码
const error = ref('')
const first = ref(null)
const codeInput = ref(null)

function reset() { target.value = ''; code.value = ''; step.value = 1; error.value = '' }
async function sendCode() {
  if (!/^1\d{10}$/.test(target.value.replace(/\s+/g, ''))) { error.value = t('auth.badPhone'); return }
  error.value = ''
  step.value = 2
  await nextTick()
  codeInput.value?.focus()
}
function submit() {
  if (!/^\d{6}$/.test(code.value.trim())) { error.value = t('auth.badCode'); return }
  signIn({ phone: target.value.replace(/\s+/g, '') })
}
async function back() {
  step.value = 1; code.value = ''; error.value = ''
  await nextTick()
  first.value?.focus()
}


let previousFocus, oldOverflow, oldPadding
function restore() {
  if (oldOverflow === undefined) return
  document.body.style.overflow = oldOverflow
  document.body.style.paddingRight = oldPadding
  oldOverflow = undefined
}
watch(dialog, async (now, before) => {
  if(typeof document==='undefined')return
  if(now && !before) {
    reset()
    previousFocus=document.activeElement
    oldOverflow=document.body.style.overflow
    oldPadding=document.body.style.paddingRight
    const gap=innerWidth-document.documentElement.clientWidth
    if(gap)document.body.style.paddingRight=gap+'px'
    document.body.style.overflow='hidden'
  }
  if(!now)restore()
  await nextTick()
  if(now!==dialog.value)return
  if(compact.value)box.value?.focus({preventScroll:true})
  else if(pageOpen.value)pageForm.value?.focus()
  else if(phoneMode.value)first.value?.focus()
  else if(account.value)box.value?.querySelector('button')?.focus()
  else if(previousFocus?.isConnected)previousFocus.focus({preventScroll:true})
})
function onKey(event){
  if(!dialog.value)return
  if(event.key==='Escape'){event.preventDefault();closeLogin();return}
  if(event.key!=='Tab'||!box.value)return
  const elements=[...box.value.querySelectorAll('a[href],button,input,select,textarea')].filter(el=>!el.disabled&&el.getClientRects().length)
  if(!elements.length)return
  const a=elements[0],z=elements.at(-1)
  if(!box.value.contains(document.activeElement)||event.shiftKey&&document.activeElement===a||!event.shiftKey&&document.activeElement===z){
    event.preventDefault();(event.shiftKey?z:a).focus()
  }
}
onMounted(()=>{
  loadAuth()
  document.addEventListener('keydown',onKey)
  if(!accountEnabled)return
  Promise.resolve(loadAuth()).then(()=>nextTick(promptOnEntry))
  if(!previewEnabled)return
  const url=new URL(location.href)
  const view=url.searchParams.get('ui-preview')
  if(!['login','auto','timer','guest','profile','weekly','skills','reader'].includes(view))return
  url.searchParams.delete('ui-preview')
  history.replaceState(history.state,'',url)
  // Explicit local review links can always start from the same state.
  signOut()
  if(view==='reader')signIn(findDemoUser('reader@example.com'))
  else if(view==='profile'||view==='weekly'||view==='skills'){
    signIn(findDemoUser('reader@example.com'))
    openAccount(view)
  }else if(view==='guest'||view==='timer'){
    if(view==='timer')try{localStorage.removeItem('iqf-login-preview-round')}catch{}
    try{sessionStorage.removeItem('iqf-login-preview-seconds')}catch{}
    window.dispatchEvent(new Event('iqf:restart-reading'))
  }else if(!auth.user)openLogin(view==='auto'?'auto':'header')
})
onBeforeUnmount(()=>{document.removeEventListener('keydown',onKey);restore()})
</script>

<template>
  <Teleport to="body">
    <div v-if="pageOpen || compact" ref="box" tabindex="-1" :class="compact?'lp-overlay':'lp-full'" role="dialog" aria-modal="true" aria-labelledby="lg-title">
      <div class="lp-panel">
        <header class="lp-head">
          <span class="lp-name"><i aria-hidden="true"></i>{{t('site.siteName')}}</span>
          <span class="lp-domain" v-if="pageOpen">quant.hfthnu.com</span>
          <button class="lp-back" type="button" :aria-label="t('auth.close')" @click="closeLogin">×</button>
        </header>
        <div class="lp-body">
          <div class="lp-intro" v-if="pageOpen">
            <p class="lp-label">{{t('auth.pageLabel')}}</p>
            <h1>{{t('auth.pageHeadline')}}</h1>
            <p class="lp-desc">{{t('auth.pageSub')}}<br>{{t('auth.pageDesc')}}</p>
            <img class="lp-art" :src="art" width="1280" height="682" alt="" />
          </div>
          <div class="lp-side"><LoginForm ref="pageForm" tone="dark" heading-id="lg-title" :title="promptTitle" :lead="lead" /></div>
        </div>
        <footer class="lp-foot" v-if="pageOpen">© 2026 {{ t('site.siteName') }}<span v-if="previewEnabled">{{t('auth.previewOnly')}}</span></footer>
      </div>
    </div>
    <div v-if="account" ref="box"><AccountPreview /></div>
    <!-- 2. 绑定手机号：站内小框 -->
    <Transition name="lp-fade"><div v-if="dialog && phoneMode" class="lg-scrim" aria-hidden="true" @click="closeLogin"></div></Transition>
    <Transition name="lg-pop">
      <div v-if="dialog && phoneMode" ref="box" class="lg-card" role="dialog" aria-modal="true" aria-labelledby="lg-phone-title">
        <button type="button" class="lg-close" :aria-label="t('auth.close')" @click="closeLogin">×</button>
        <h2 id="lg-phone-title" class="lg-title">{{ t('auth.phoneTitle') }}</h2>
        <p class="lg-lead">{{ t('auth.phoneWhy') }}</p>
        <form v-if="step === 1" novalidate @submit.prevent="sendCode">
          <label class="lg-sr" for="lg-phone">{{ t('auth.phone') }}</label>
          <input id="lg-phone" ref="first" v-model="target" class="lg-input" type="tel" inputmode="numeric" autocomplete="tel" :placeholder="t('auth.phonePh')" />
          <p v-if="error" class="lg-error" role="alert">{{ error }}</p>
          <button type="submit" class="lg-btn">{{ t('auth.sendCode') }}</button>
        </form>
        <form v-else novalidate @submit.prevent="submit">
          <p class="lg-sent">{{ t('auth.codeSent', { to: target }) }} <button type="button" class="lg-link" @click="back">{{ t('auth.change') }}</button></p>
          <label class="lg-sr" for="lg-phone-code">{{ t('auth.codeLabel') }}</label>
          <input id="lg-phone-code" ref="codeInput" v-model="code" class="lg-input" inputmode="numeric" autocomplete="one-time-code" maxlength="6" :placeholder="t('auth.codePh')" />
          <p v-if="error" class="lg-error" role="alert">{{ error }}</p>
          <button type="submit" class="lg-btn">{{ t('auth.bind') }}</button>
        </form>
        <p class="lg-preview"><span class="lp-tag">{{ t('auth.previewTag') }}</span>{{ t('auth.previewPhone') }}</p>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.lp-full,.lp-overlay {position:fixed;z-index:1400;inset:0;overflow:auto;overscroll-behavior:contain;font-family:var(--font);font-size:15px;line-height:1.55;color:#f6f6f8;background:#0c0c0f;--lp-line:#ffffff26;--lp-soft:#bdbdc2}
.lp-panel,.lp-panel * {box-sizing:border-box}
.lp-panel {position:relative;display:flex;flex-direction:column;margin:auto}
.lp-full .lp-panel {width:min(1200px,88%);min-height:100dvh}
.lp-head,.lp-foot {display:flex;align-items:center;gap:12px;font-size:14px}
.lp-full .lp-head {height:68px;flex:none;position:relative}
.lp-full .lp-head::after {content:'';position:absolute;bottom:0;left:calc(50% - 50vw);right:calc(50% - 50vw);border-bottom:1px solid var(--lp-line);pointer-events:none}
.lp-name {display:inline-flex;align-items:center;gap:10px;font-size:16px;font-weight:600;margin-right:auto}
.lp-name i {background:#f9df12;border-radius:50%;width:14px;height:14px}
.lp-domain {color:var(--lp-soft);font-size:13px;letter-spacing:.02em}
.lp-back {color:#dddde0;height:44px;width:44px;display:grid;place-items:center;font-size:26px;line-height:1;font-weight:300;border-radius:50%;margin-right:-9px}
.lp-back:hover {color:#fff;background:#ffffff10}
.lp-panel button:focus-visible {outline:2px solid #f9df12;outline-offset:1px}
.lp-full .lp-body {flex:1;display:grid;grid-template-columns:minmax(0,1.48fr) minmax(355px,1fr);align-items:center;padding:clamp(36px,7vh,80px) 0}
.lp-intro {border-right:1px solid var(--lp-line);padding-right:clamp(26px,5vw,78px);display:flex;flex-direction:column;justify-content:center;min-height:min(60vh,580px)}
.lp-intro .lp-label,.lp-intro .lp-desc,.lp-intro h1 {color:inherit;margin:0;padding:0;border:0}
.lp-intro .lp-label {font-size:13px;color:var(--lp-soft)}
.lp-intro h1 {font-size:clamp(34px,3.55vw,48px);font-weight:550;line-height:1.28;letter-spacing:-.015em;white-space:pre-line;text-wrap:balance;margin-block:22px}
.lp-intro .lp-desc {color:#cacacf;font-size:16px;line-height:1.8;text-wrap:pretty}
.lp-art {width:100%;max-height:min(36vh,332px);object-fit:contain;object-position:left center;margin-top:22px;display:block}
.lp-full .lp-side {width:100%;max-width:480px;justify-self:end;padding-left:clamp(30px,4vw,60px)}
.lp-foot {border-top:1px solid var(--lp-line);min-height:64px;color:#a4a4ac;font-size:12px;flex-wrap:wrap;padding-block:12px;justify-content:space-between}
.lp-overlay:focus {outline:none}
.lp-overlay {display:flex;padding:16px;background:rgb(15 24 22 / .34);backdrop-filter:blur(2.5px);-webkit-backdrop-filter:blur(2.5px)}
.lp-overlay .lp-panel {width:min(425px,100%);background:#0c0c0f;overflow:hidden;padding:28px 32px;border-radius:16px;box-shadow:0 20px 55px #0003}
.lp-overlay .lp-panel::before {content:'';position:absolute;right:-42px;top:-24px;opacity:.85;background:url('./note-black.svg') no-repeat center / contain;width:256px;height:139px;mask-image:linear-gradient(135deg,transparent 24%,black 54%,transparent 93%);pointer-events:none}
.lp-overlay .lp-head {margin-bottom:28px;position:relative}
.lp-overlay .lp-name {font-size:14px;gap:8px}
.lp-overlay .lp-name i {width:11px;height:11px}
.lp-overlay .lp-back {position:absolute;right:-16px;top:-20px}
.lp-overlay .lp-body {position:relative}
@media(max-width:800px){
 .lp-full .lp-panel {width:min(88%,510px)}
 .lp-full .lp-head {height:58px;border-bottom:1px solid var(--lp-line)}
 .lp-full .lp-head::after,.lp-domain,.lp-intro .lp-desc,.lp-intro .lp-label {display:none}
 .lp-full .lp-body {display:flex;flex-direction:column;align-items:stretch;justify-content:center;gap:22px;padding-block:28px}
 .lp-intro {position:relative;min-height:0;border-right:0;padding:0 0 22px;border-bottom:1px solid var(--lp-line)}
 .lp-intro h1 {position:relative;font-size:clamp(24px,6.2vw,32px);margin:0;z-index:1}
 .lp-art {position:absolute;width:64%;top:-12px;right:-24px;margin:0;object-position:right top;max-height:110%;opacity:.5}
 .lp-full .lp-side {max-width:none;padding:0}
 .lp-foot {font-size:11px;gap:4px}
 .lp-name {font-size:14px}
}
@media(max-width:480px){.lp-overlay .lp-panel{padding:25px 22px}.lp-overlay .lp-back{right:-8px;top:-18px}.lp-overlay .lp-head{margin-bottom:23px}}
.lp-tag {font-weight:600;margin-right:6px}
.lg-scrim { position: fixed; inset: 0; z-index: 69; background: rgba(247, 247, 247, 0.38); backdrop-filter: blur(10px) saturate(1.05); -webkit-backdrop-filter: blur(10px) saturate(1.05); }
@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) { .lg-scrim { background: rgba(247, 247, 247, 0.86); } }
.lg-card { position: fixed; inset: 50% auto auto 50%; transform: translate(-50%, -50%); z-index: 70; box-sizing: border-box; inline-size: min(460px, calc(100vw - 32px)); max-block-size: calc(100svh - 40px); overflow-y: auto; padding: 32px; background: var(--bg); color: var(--ink); border: 1px solid var(--control); border-radius: 12px; font-family: var(--font); }
.lg-close { position: absolute; inset-block-start: 12px; inset-inline-end: 12px; inline-size: 36px; block-size: 36px; border-radius: 50%; font-size: 22px; line-height: 1; color: var(--muted); }
.lg-close:hover { background: var(--surface); color: var(--ink); }
.lg-title { margin: 0; padding-inline-end: 28px; font-size: 22px; font-weight: 500; line-height: 1.4; }
.lg-lead { margin: 10px 0 24px; color: var(--muted); font-size: 0.9375rem; line-height: 1.7; }
.lg-input { box-sizing: border-box; display: block; inline-size: 100%; block-size: 44px; padding-inline: 16px; border: 1px solid var(--control); border-radius: 8px; background: #fff; color: #0d2a1c; caret-color: #0d2a1c; font: inherit; font-size: 16px; }
.lg-input::placeholder { color: #6b7670; opacity: 1; }
.lg-input:focus-visible { outline: 3px solid var(--focus); outline-offset: 0; }
.lg-btn { display: flex; align-items: center; justify-content: center; inline-size: 100%; min-block-size: 46px; margin-block-start: 20px; border-radius: 999px; background: var(--accent); color: var(--accent-ink); font-size: 16px; font-weight: 500; }
.lg-btn:hover { background: var(--accent-hover); }
.lg-sent { margin: 0 0 12px; font-size: var(--step-small); line-height: 1.6; word-break: break-all; }
.lg-link { color: var(--muted); font-size: var(--step-small); text-decoration: underline; text-decoration-color: var(--control); text-underline-offset: 4px; }
.lg-link:hover { color: var(--ink); }
.lg-error { margin: 8px 0 0; color: #9a2b13; font-size: var(--step-small); }
.lg-sr { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.lg-preview { margin: 20px 0 0; padding-block-start: 14px; border-block-start: 1px solid var(--rule); color: var(--muted); font-size: 0.8125rem; line-height: 1.6; }
.lg-pop-enter-active, .lg-pop-leave-active { transition: opacity 180ms ease-out, transform 180ms ease-out; }
.lg-pop-enter-from, .lg-pop-leave-to { opacity: 0; transform: translate(-50%, -48%) scale(0.98); }
@media (prefers-reduced-motion: reduce) { .lp-fade-enter-active, .lp-fade-leave-active, .lg-pop-enter-active, .lg-pop-leave-active { transition: none; } }
@media (max-width: 640px) { .lg-card { padding: 24px 20px 18px; } }

</style>
