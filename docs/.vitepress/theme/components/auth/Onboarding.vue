<script setup>
// 第一次登录后的两页引导（12-29 定版，原来是三页，样稿在 reports/account-purpose-onboarding-20261229/index.html）：
// 用途 → 身份与单位。盖在读者正在看的页面上面，问完就回到原页原来的位置。
// 用途不单独勾选（12-30 改：有读者只勾了大框，以为等于下面全选）：读者直接选每个用途下面的细项，选了细项就算选了这个用途。
// 至少选一项（或写一句其他用途）。
// 关注方向、周报栏目不在这里问：完成时按用途先设好（方向按用途预设，周报栏目全选），个人主页「概览」会提醒读者去调整。
// 个人主页「关注」里的「重新设置用途」打开的是同一个（mode = 'edit'，只有用途一页，可以关掉）。存什么见 purposes.mjs。
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { auth, closeOnboarding, onboardingMode, resumeAfterOnboarding, updateReader } from '../../auth.js'
import { useI18n } from '../../i18n/index.js'
import { data as feed } from '../../accountFeed.data.js'
import { feeds as ALL_FEEDS } from './preferences.mjs'
import { PURPOSES, OTHER, OTHER_MAX, NOTE_MAX, ROLE_IDS, presetTopics, presetFollows, withRoleFeeds, cleanDetail } from './purposes.mjs'

const { t, pick, link, code } = useI18n()
const mode = computed(() => onboardingMode.value)
const finishing = ref(false)
const visible = computed(() => Boolean(mode.value) || finishing.value)
const user = computed(() => auth.user || {})

const step = ref(1)
const d = reactive({ purposes: [], detail: {}, note: '', subscribe: false, language: 'zh', role: '', org: '' })
const error = ref('')
const toast = ref(false)
const box = ref(null)

// ---- 这位读者带着什么进来 ----
// 老订阅读者：方向来自周报订阅（已订阅或提交过没确认）；以前退订的按新读者处理。
const carried = computed(() => (user.value.topicsFrom === 'mail' && ['subscribed', 'pending'].includes(user.value.weekly) ? user.value.topics || [] : []))
const keepsTopics = computed(() => (mode.value === 'edit' ? (user.value.topics || []).length > 0 : carried.value.length > 0 || user.value.topicsFrom === 'site'))
const keepsFeeds = computed(() => (user.value.feeds || []).length > 0)
const keepsFollows = computed(() => (user.value.follows?.journals?.length || 0) + (user.value.follows?.events?.length || 0) > 0)
const weekly = computed(() => user.value.weekly || 'none')

const DRAFT = () => 'iqf-onboarding:' + String(user.value.email || '').toLowerCase()
function start() {
  const u = user.value
  Object.assign(d, {
    purposes: [...(u.purposes || [])], detail: JSON.parse(JSON.stringify(u.purpose_detail || {})), note: u.purpose_note || '',
    subscribe: mode.value === 'first' && u.weekly !== 'unsubscribed', language: u.language || code.value, role: ROLE_IDS.includes(u.role) ? u.role : '', org: u.org || '',
  })
  error.value = ''
  legacy.value = d.purposes.filter((id) => { const p = PURPOSES.find((x) => x.id === id); return p && !picksIn(p) })
  // 用途问过、只差身份的老账号（注册时没填单位的）：直接到第 2 页
  step.value = mode.value === 'first' && u.purposes !== undefined ? 2 : 1
  // 中途关掉页面的，回来从上次那一页接着（只存在这个标签页里）
  if (mode.value === 'first') try {
    const saved = JSON.parse(sessionStorage.getItem(DRAFT()))
    if (saved && typeof saved === 'object') { Object.assign(d, saved.d); syncPurposes(); if (saved.step === 2) step.value = 2 }
  } catch { /* 没有草稿 */ }
}
watch([d, step], () => {
  if (mode.value !== 'first' || finishing.value) return
  try { sessionStorage.setItem(DRAFT(), JSON.stringify({ d, step: step.value })) } catch { /* 无痕模式 */ }
}, { deep: true })

// ---- 第 1 页 ----
const has = (id) => d.purposes.includes(id)
const answers = (p, q) => d.detail[p]?.[q] || []
// 用途由细项推出：下面选了任何一项就算选了这个用途，全部取消就不算。
// 例外是改版前只勾了大框、没选细项的老账号（legacy）：他原来的用途留着不丢，直到他自己在里面选了细项。
const legacy = ref([])
const picksIn = (p) => p.questions.some((q) => answers(p.id, q.id).length)
function syncPurposes() {
  legacy.value = legacy.value.filter((id) => !picksIn(PURPOSES.find((p) => p.id === id)))
  d.purposes = PURPOSES.filter((p) => picksIn(p) || legacy.value.includes(p.id)).map((p) => p.id)
}
function toggleOption(p, q, id) {
  const group = d.detail[p] || (d.detail[p] = {})
  const list = group[q] || []
  group[q] = list.includes(id) ? list.filter((x) => x !== id) : [...list, id]
  syncPurposes()
}
// 每个细项的「全选」：选上除「其他」以外的全部（「其他」要自己写，不替读者选）；已经全选时再点是清空
const listed = (q) => q.options.map((x) => x.id).filter((id) => id !== OTHER)
const allPicked = (p, q) => listed(q).every((id) => answers(p, q.id).includes(id))
function toggleAllOptions(p, q) {
  const group = d.detail[p] || (d.detail[p] = {})
  const other = answers(p, q.id).filter((id) => id === OTHER)
  group[q.id] = allPicked(p, q) ? other : [...listed(q), ...other]
  syncPurposes()
}
// 整个用途的「全选」：这个用途下每一题都全选（同样不含「其他」）；已经都选上时再点是清空
const allInPurpose = (p) => p.questions.every((q) => allPicked(p.id, q))
function toggleAllInPurpose(p) {
  const clear = allInPurpose(p)
  const group = d.detail[p.id] || (d.detail[p.id] = {})
  for (const q of p.questions) {
    const other = answers(p.id, q.id).filter((id) => id === OTHER)
    group[q.id] = clear ? other : [...listed(q), ...other]
  }
  syncPurposes()
}
const detail = computed(() => cleanDetail(d.purposes, d.detail))
const name = (x) => pick(x.zh, x.en)
const preTopics = computed(() => presetTopics(d.purposes, detail.value))
const preFollows = computed(() => presetFollows(d.purposes, detail.value, feed))

// ---- 下一步 ----
// 至少选一项，或写一句其他用途。
function toStep2() {
  if (!d.purposes.length && !d.note.trim()) { error.value = pick('请至少选一项，或在「其他用途」里写一句', 'Pick at least one option, or describe yours under “Another use”'); return }
  if (mode.value === 'edit') return finish()
  go(2)
}
watch(() => d.purposes.length + d.note, () => { if (step.value === 1) error.value = '' })
const mailTo = computed(() => user.value.email || '')

// 回到哪一页：盖在原页上面，问完就是原页。按钮上写页面标题（去掉站名）。
const pageTitle = ref('')
const doneLabel = computed(() => (mode.value === 'edit' ? t('auth.save') : pick('完成', 'Done')))

function go(n) { step.value = n; error.value = ''; nextTick(() => { box.value?.scrollTo?.({ top: 0 }); box.value?.querySelector('h2')?.focus?.({ preventScroll: true }) }) }

async function finish() {
  if (finishing.value) return
  const first = mode.value === 'first'
  if (first && (!d.role || !d.org.trim())) { error.value = pick('请选择身份并填写单位', 'Choose your role and enter your affiliation'); return }
  const u = user.value
  const fields = { purposes: [...d.purposes], purpose_detail: detail.value, purpose_note: d.note.trim().slice(0, NOTE_MAX) }
  if (first) {
    // 方向和栏目不在引导里问：没有的先替读者设好，已经有的不动
    if (!keepsTopics.value) fields.topics = [...preTopics.value]
    const feeds = keepsFeeds.value ? withRoleFeeds(u.feeds || [], d.role) : ALL_FEEDS.map((x) => x.id)
    if (JSON.stringify(feeds) !== JSON.stringify(u.feeds || [])) fields.feeds = feeds
    // 设好的东西请读者过目：个人主页「概览」从今天起提醒（AccountHome.vue）
    if ((!keepsTopics.value || !keepsFeeds.value) && !u.setup_nudge) fields.setup_nudge = new Date().toISOString().slice(0, 10)
  }
  if (!keepsFollows.value && (preFollows.value.journals.length || preFollows.value.events.length)) fields.follows = preFollows.value
  if (first && d.language !== u.language) fields.language = d.language
  if (first && d.role !== u.role) fields.role = d.role
  if (first && d.org.trim() !== u.org) fields.org = d.org.trim().slice(0, 100)
  // 订阅框默认勾上（站长 12-29 定），读者可以取消；以前退订过的人、以及事后从「关注」重新打开的，默认不勾，免得替他重新订上
  if (first && d.subscribe && weekly.value !== 'subscribed' && weekly.value !== 'unknown') fields.subscribed = true
  finishing.value = true
  const ok = await updateReader(fields)
  finishing.value = false
  if (!ok) { error.value = t('auth.' + (auth.error || 'saveFailed')); return }
  try { sessionStorage.removeItem(DRAFT()) } catch { /* 无痕模式 */ }
  closeOnboarding()
  if (first) {
    toast.value = true
    setTimeout(() => { toast.value = false }, 7000)
    resumeAfterOnboarding()
  }
}

// ---- 打开、关闭 ----
// 浏览器的返回键：引导是盖在原页上的一层，本来不占历史记录，点返回会直接退到上一页（比如从中文页切到英文页的人
// 会回到中文页），引导还盖在上面。所以打开时占一条历史记录：返回只在引导里起作用（第 2 页回第 1 页，
// 「重新设置用途」则关掉），关掉时把这一条退掉。先把滚动位置记进原来那条，退回去时页面停在原处。
let held = false
function hold() {
  history.replaceState({ ...history.state, scrollPosition: scrollY }, '')
  history.pushState({ ...history.state, iqfOnboarding: true }, '')
  held = true
}
function release() { if (held) { held = false; history.back() } }
function onPop() {
  if (!held) return
  held = false
  if (mode.value === 'edit') { closeOnboarding(); return }
  if (step.value === 2) go(1)
  if (visible.value) hold()
}
let oldOverflow
function restore() { if (oldOverflow !== undefined) { document.body.style.overflow = oldOverflow; oldOverflow = undefined } }
watch(mode, (now, before) => {
  if (typeof document === 'undefined') return
  if (now && !before && !finishing.value) {
    start()
    pageTitle.value = document.title.split(' | ')[0].trim().slice(0, 40)
    if (/^\/(?:en\/)?account\/?$/.test(location.pathname)) pageTitle.value = pick('个人主页', 'your account')
    // 等登录框先把它锁的滚动还原，再记原值、上锁；不然会把登录框的「锁住」当成原值存下来
    nextTick(() => {
      if (!visible.value) return
      if (oldOverflow === undefined) oldOverflow = document.body.style.overflow
      document.body.style.overflow = 'hidden'
      if (!held) hold()
      box.value?.focus({ preventScroll: true })
    })
  }
}, { immediate: true })
watch(visible, (now) => { if (!now) { restore(); release() } })
function onKey(event) {
  if (!visible.value || auth.dialog || auth.requests) return
  if (event.key === 'Escape' && mode.value === 'edit') { event.preventDefault(); closeOnboarding(); return }
  if (event.key !== 'Tab' || !box.value) return
  const els = [...box.value.querySelectorAll('a[href],button,input,select,textarea')].filter((el) => !el.disabled && el.getClientRects().length)
  if (!els.length) return
  const a = els[0], z = els.at(-1)
  if (!box.value.contains(document.activeElement) || (event.shiftKey && document.activeElement === a) || (!event.shiftKey && document.activeElement === z)) {
    event.preventDefault(); (event.shiftKey ? z : a).focus()
  }
}
onMounted(() => { document.addEventListener('keydown', onKey); addEventListener('popstate', onPop) })
onBeforeUnmount(() => { document.removeEventListener('keydown', onKey); removeEventListener('popstate', onPop); restore() })
const STEPS = [['用途', 'Purpose'], ['身份与单位', 'Role and Affiliation']]
</script>

<template>
  <Teleport to="body">
    <div v-if="visible && !auth.dialog" ref="box" class="ob" role="dialog" aria-modal="true" aria-labelledby="ob-title" tabindex="-1">
      <header class="ob-bar">
        <span class="ob-name"><i aria-hidden="true"></i>{{ t('site.siteName') }}</span>
        <button v-if="mode === 'edit'" type="button" class="ob-x" :aria-label="t('auth.close')" @click="closeOnboarding">×</button>
      </header>
      <div class="ob-body">
        <p v-if="step === 1 && mode === 'first' && carried.length" class="ob-carry">
          <b>{{ weekly === 'subscribed' ? pick('你已订阅周报，已为你带过来：', 'You already get the weekly digest. Carried over:') : pick('你之前提交过周报订阅，已为你带过来：', 'You signed up for the weekly digest before. Carried over:') }}</b>
          <span>{{ pick(`${carried.length} 个关注方向、${user.language === 'en' ? '英文' : '中文'}周报`, `${carried.length} research areas, digest in ${user.language === 'en' ? 'English' : 'Chinese'}`) }}</span>
          <small>{{ pick('个人主页里可以改', 'Change them in your account') }}</small>
        </p>
        <template v-if="mode === 'first'">
          <div class="ob-intro">
            <b>{{ pick('设置你的个人主页和周报', 'Set Up Your Home Page and Weekly Digest') }}</b>
            <span>{{ pick('共两步，约半分钟。平台按你的用途为你选好个人主页的内容和每周周报，填完回到刚才的页面继续阅读。', 'Two steps, about half a minute. Your answers set up your home page and weekly digest, and then you return to the page you were reading.') }}</span>
          </div>
          <ol class="ob-steps">
            <li v-for="([zh, en], i) in STEPS" :key="i" :class="{ now: step === i + 1, done: step > i + 1 }" :aria-current="step === i + 1 ? 'step' : undefined">{{ i + 1 }}　{{ pick(zh, en) }}</li>
          </ol>
        </template>

        <!-- 1 用途 -->
        <div v-if="step === 1" class="ob-one">
            <h2 id="ob-title" tabindex="-1">{{ mode === 'edit' ? pick('你主要用这个站做什么？', 'What do you mainly use this site for?') : carried.length ? pick('欢迎回来。你主要用这个站做什么？', 'Welcome back. What do you mainly use this site for?') : pick('欢迎。你主要用这个站做什么？', 'Welcome. What do you mainly use this site for?') }}</h2>
            <p class="ob-sub">{{ pick('在和你有关的用途下面选几项，可以跨用途选。关注方向、周报栏目和为你关注的期刊会议按这些来配，之后都能改。', 'Pick what applies under any purpose; you can choose across several. Your topics, digest sections and the journals and conferences followed for you are set from these, and you can change everything later.') }}</p>
            <div class="ob-opts">
              <div v-for="p in PURPOSES" :key="p.id" class="ob-opt" :class="{ on: has(p.id) }">
                <div class="ob-opt-head">
                  <span><b>{{ name(p) }}</b><small>{{ pick(p.descZh, p.descEn) }}</small></span>
                  <button type="button" class="ob-all" :aria-label="name(p) + pick('：', ': ') + (allInPurpose(p) ? pick('取消全选', 'Clear') : pick('全选', 'Select all'))" @click="toggleAllInPurpose(p)">{{ allInPurpose(p) ? pick('取消全选', 'Clear') : pick('全选', 'Select all') }}</button>
                </div>
                <p v-if="legacy.includes(p.id)" class="ob-legacy">{{ pick('之前选过这个用途，还没选具体方向。', 'You chose this purpose before, without the details.') }}</p>
                <div class="ob-subq" :class="{ wide: code === 'en' }">
                  <div v-for="q in p.questions" :key="q.id" class="ob-q" role="group" :aria-label="name(q)">
                    <span class="ob-q-name">{{ name(q) }}
                      <button type="button" class="ob-all" @click="toggleAllOptions(p.id, q)">{{ allPicked(p.id, q) ? pick('取消全选', 'Clear') : pick('全选', 'Select all') }}</button></span>
                    <div class="ob-pills">
                      <button v-for="x in q.options" :key="x.id" type="button" :aria-pressed="answers(p.id, q.id).includes(x.id)" @click="toggleOption(p.id, q.id, x.id)">{{ name(x) }}</button>
                    </div>
                    <input v-if="answers(p.id, q.id).includes(OTHER)" v-model="d.detail[p.id][q.id + '_other']" class="ob-own" type="text" :maxlength="OTHER_MAX" :aria-label="name(q) + pick('：其他', ': other')" :placeholder="pick('自己写，30 字以内', 'In your own words')">
                  </div>
                </div>
              </div>
              <label class="ob-note">{{ pick('其他用途', 'Another use') }}
                <input v-model="d.note" type="text" :maxlength="NOTE_MAX" :placeholder="pick('写一句，比如「做金融科技报道」', 'One sentence, e.g. “I report on fintech”')">
              </label>
            </div>
        </div>

        <!-- 2 身份与单位 -->
        <div v-else class="ob-three">
          <h2 id="ob-title" tabindex="-1">{{ pick('你现在在哪里学习或工作？', 'Where do you study or work?') }}</h2>
          <p class="ob-sub">{{ pick('平台据此了解读者的需要，安排后续内容。不公开，也不会提供给第三方。', 'This tells the platform who its readers are and what to add next. It is not shown publicly and never shared with third parties.') }}</p>
          <div class="ob-fields">
            <fieldset>
              <legend>{{ t('auth.role') }}</legend>
              <div class="ob-pills ob-roles"><button v-for="id in ROLE_IDS" :key="id" type="button" :aria-pressed="d.role === id" @click="d.role = d.role === id ? '' : id">{{ t('auth.' + id) }}</button></div>
            </fieldset>
            <label class="ob-field">{{ t('auth.affiliation') }}
              <input v-model="d.org" type="text" maxlength="100" autocomplete="organization" :placeholder="t('auth.orgHint')">
            </label>
          </div>
          <div class="ob-mail">
            <p v-if="weekly === 'subscribed'" class="ob-subd"><i aria-hidden="true"></i><span>{{ pick('你已订阅，发到 ', 'Subscribed, sent to ') }}{{ mailTo }}</span></p>
            <template v-else-if="weekly !== 'unknown'">
              <label class="ob-check"><input type="checkbox" v-model="d.subscribe"><span>{{ pick('订阅每周周报，发到 ', 'Send me the weekly digest at ') }}{{ mailTo }}</span></label>
              <p v-if="weekly === 'pending'" class="ob-small">{{ pick('你之前提交过订阅，还没确认。勾上就开始收，不用再去邮箱点确认。', 'You signed up before but never confirmed. Tick the box to start; no confirmation email needed.') }}</p>
              <p v-else-if="weekly === 'unsubscribed'" class="ob-small">{{ pick('你之前退订过，想再收可以勾上。', 'You unsubscribed before; tick the box to get it again.') }}</p>
            </template>
            <div class="ob-lang" role="group" :aria-label="pick('周报语言', 'Digest language')"><span>{{ pick('周报语言', 'Digest language') }}</span><span class="ob-pills"><button v-for="[k, label] in [['zh', '中文'], ['en', 'English']]" :key="k" type="button" :aria-pressed="d.language === k" @click="d.language = k">{{ label }}</button></span></div>
          </div>
        </div>

        <footer class="ob-foot">
          <button v-if="step === 1" type="button" class="btn btn-accent" :disabled="finishing" @click="toStep2">{{ mode === 'edit' ? doneLabel : pick('下一步', 'Next') }}</button>
          <button v-else type="button" class="btn btn-accent ob-done" :disabled="finishing" @click="finish">{{ doneLabel }}</button>
          <button v-if="step > 1" type="button" class="ob-back" @click="go(step - 1)">{{ pick('上一步', 'Back') }}</button>
          <span v-if="step === 2 && mode === 'first' && pageTitle" class="ob-to">{{ pick('完成后回到：', 'Then back to: ') }}{{ pageTitle }}</span>
          <span v-if="error" class="ob-bad" role="alert">{{ error }}</span>
          <span v-if="mode === 'first'" class="ob-count">{{ pick(`第 ${step} 步，共 2 步`, `Step ${step} of 2`) }}</span>
        </footer>
      </div>
    </div>
    <Transition name="ob-toast">
      <p v-if="toast" class="ob-toast" role="status"><span>{{ pick('已按你的选择设好。个人主页里随时可以修改。', 'All set from your choices. Change them any time in your account.') }}</span><a :href="link('/account/')" @click="toast = false">{{ pick('去看看', 'Take a look') }}</a></p>
    </Transition>
  </Teleport>
</template>

<style scoped>
.ob { position:fixed; inset:0; z-index:1300; overflow:auto; overscroll-behavior:contain; background:var(--bg); color:var(--ink); font-family:var(--font); font-size:15px; line-height:1.65; }
.ob:focus { outline:none; }
.ob, .ob * { box-sizing:border-box; }
.ob-bar { display:flex; align-items:center; height:60px; padding-inline:max(20px, calc(50% - 580px)); border-bottom:1px solid var(--rule); }
.ob-name { display:inline-flex; align-items:center; gap:10px; font-weight:700; letter-spacing:-.01em; }
.ob-name i { width:14px; height:14px; border-radius:50%; background:var(--accent); border:1.5px solid var(--ink); }
.ob-x { margin-left:auto; width:40px; height:40px; border-radius:50%; font-size:24px; font-weight:300; line-height:1; color:var(--muted); }
.ob-x:hover { background:var(--surface); color:var(--ink); }
.ob-body { max-width:1160px; margin:0 auto; padding:36px 20px 56px; }
.ob-carry { display:flex; flex-wrap:wrap; align-items:baseline; gap:4px 14px; margin:0 0 20px; padding:12px 16px; border:1px solid var(--rule); border-radius:8px; font-size:14px; }
.ob-carry b { font-weight:600; }
.ob-carry small { margin-left:auto; font-size:13px; color:var(--muted); }
.ob-intro { margin:0 0 18px; padding-bottom:16px; border-bottom:1px solid var(--rule); }
.ob-intro b { display:block; font-size:15px; font-weight:600; }
.ob-intro span { display:block; margin-top:2px; color:var(--muted); font-size:14px; }
.ob-to { max-width:min(46ch, 100%); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-size:13px; color:var(--muted); }
.ob-steps { display:flex; flex-wrap:wrap; gap:4px 22px; margin:0; padding:0; list-style:none; font-size:13px; color:var(--muted); }
.ob-steps .now { color:var(--ink); font-weight:600; }
.ob-steps .done { color:var(--ink); }
.ob h2 { margin:12px 0 0; padding:0; border:0; font-size:clamp(22px,2.4vw,26px); font-weight:600; line-height:1.35; letter-spacing:-.01em; }
.ob h2:focus { outline:none; }
.ob-sub { margin:6px 0 18px; color:var(--muted); }
/* 细项的「全选」：放在题名下面（手机上跟在题名后面），不占选项的位置 */
.ob-all { display:block; margin-top:1px; font-size:12.5px; font-weight:400; color:var(--muted); text-decoration:underline; text-underline-offset:3px; text-decoration-color:var(--control); }
.ob-all:hover { color:var(--ink); }
/* 文字很小，点按范围向外放大一圈（和「上一步」同一做法） */
.ob-all { position:relative; }
.ob-all::after { content:''; position:absolute; inset:-9px -6px; }
/* 用途卡片两列排；每个细项一行：左边题名，右边选项 */
.ob-opts { display:grid; grid-template-columns:repeat(2, minmax(0,1fr)); gap:10px; }
.ob-opt { border:1px solid var(--rule); border-radius:8px; padding:11px 14px; }
.ob-opt.on { border-color:var(--ink); }
.ob-opt-head { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:10px; align-items:start; }
.ob-opt-head .ob-all { margin-top:4px; white-space:nowrap; }
.ob-legacy { margin:6px 0 0; font-size:13px; color:var(--muted); }
.ob-opt-head b { display:block; font-weight:600; }
.ob-opt-head small { display:block; font-size:13px; line-height:1.55; color:var(--muted); }
.ob-subq { display:grid; gap:7px; margin:9px 0 2px; padding-top:9px; border-top:1px solid var(--rule); }
.ob-q { display:grid; grid-template-columns:5em minmax(0,1fr); column-gap:10px; align-items:baseline; }
.ob-q-name { font-size:13px; font-weight:600; line-height:1.5; }
.ob-q .ob-pills { margin-top:0; gap:5px; }
.ob-q .ob-pills button { min-height:28px; padding:2px 10px; }
.ob-q .ob-own { grid-column:2; }
.ob-subq.wide .ob-q { grid-template-columns:7.5em minmax(0,1fr); }
.ob fieldset { min-width:0; margin:0; padding:0; border:0; }
.ob legend { padding:0; font-size:13px; font-weight:600; }
.ob legend em { font-style:normal; font-weight:400; color:var(--muted); margin-left:8px; }
.ob-pills { display:flex; flex-wrap:wrap; gap:6px; margin-top:6px; }
.ob-pills button { min-height:30px; padding:3px 11px; border:1px solid var(--control); border-radius:999px; font-size:13px; line-height:1.5; color:var(--ink); }
.ob-pills button:hover { border-color:var(--ink); }
.ob-pills button[aria-pressed=true] { background:var(--ink); border-color:var(--ink); color:var(--bg); }
.ob-roles { gap:8px; }
.ob-roles button { min-height:36px; padding:6px 14px; font-size:14px; }
.ob input[type=text], .ob select { border:1px solid var(--control); border-radius:6px; background:var(--bg); color:var(--ink); font:inherit; font-size:16px; padding:6px 12px; min-height:40px; appearance:auto; }
.ob input[type=text]:focus-visible, .ob select:focus-visible { outline:2px solid var(--focus); outline-offset:0; }
.ob input::placeholder { color:var(--muted); opacity:.75; }
.ob .ob-own { display:block; width:min(260px,100%); margin-top:6px; min-height:34px; font-size:14px; }
.ob-note { display:block; align-self:stretch; border:1px solid var(--rule); border-radius:8px; padding:11px 14px; font-size:14px; font-weight:600; color:var(--ink); }
.ob-note input { display:block; width:100%; margin-top:6px; }
.ob .ob-small { margin:10px 0 0; font-size:13px; color:var(--muted); }
.ob-grid { display:grid; grid-template-columns:auto minmax(0,1fr); gap:40px; align-items:start; }
.ob-matrix { min-width:0; }
.ob-more { margin:12px 0 0; font-size:13px; color:var(--muted); }
.ob-more button { margin:4px 0 0 6px; padding:2px 10px; border:1px dashed var(--control); border-radius:999px; color:var(--ink); font-size:13px; }
.ob-more button:hover:not(:disabled) { border-color:var(--ink); }
.ob-more button:disabled { opacity:.45; }
.ob-mail { max-width:900px; margin-top:24px; padding-top:16px; border-top:1px solid var(--rule); }
.ob-check { display:flex; align-items:flex-start; gap:8px; color:var(--ink); overflow-wrap:anywhere; cursor:pointer; }
.ob-check input { appearance:auto; accent-color:var(--ink); flex:none; width:16px; height:16px; margin-top:4px; }
.ob-subd { display:flex; gap:10px; margin:0; color:var(--ink); overflow-wrap:anywhere; }
.ob-subd i { flex:none; width:8px; height:8px; margin-top:8px; border-radius:50%; background:#36a16b; }
.ob-subd small { display:block; font-size:13px; color:var(--muted); }
.ob-lang { display:flex; align-items:center; gap:10px; margin-top:12px; font-size:13px; color:var(--muted); }
.ob-lang .ob-pills { margin-top:0; }
.ob-feeds { margin-top:28px; padding-top:16px; border-top:1px solid var(--rule); }
.ob-feeds h3 small { margin-left:10px; font-size:13px; font-weight:400; color:var(--muted); }
.ob-fields { display:grid; grid-template-columns:minmax(0,1.2fr) minmax(0,1fr); gap:28px; max-width:900px; }
.ob-field { display:block; font-size:13px; font-weight:600; }
.ob-field input { display:block; width:100%; margin-top:6px; font-weight:400; }
.ob-field small { display:block; margin-top:6px; font-size:13px; font-weight:400; color:var(--muted); }
.ob-foot { display:flex; align-items:center; flex-wrap:wrap; gap:10px 16px; margin-top:26px; padding-top:16px; border-top:1px solid var(--rule); }
.ob-foot .btn { block-size:42px; padding-inline:24px; font-size:15px; max-width:100%; }
.ob-foot .btn:disabled { opacity:.5; }
.ob-back { color:var(--muted); font-size:14px; text-decoration:underline; text-underline-offset:3px; }
.ob-back:hover { color:var(--ink); }
/* 文字按钮本身只有一行字高，手机上不好点：加一圈看不见的点击区（12-29 全站检查） */
.ob-back { position:relative; }
.ob-back::after { content:''; position:absolute; inset:-9px -6px; }
.ob-bad { color:#ac3e25; font-size:13.5px; }
.ob-count { margin-left:auto; font-size:13px; color:var(--muted); }
.ob-toast { position:fixed; z-index:1290; left:50%; bottom:28px; transform:translateX(-50%); display:flex; align-items:center; gap:18px; max-width:calc(100vw - 32px); margin:0; padding:10px 18px; border-radius:8px; background:#0d2a1c; color:#fff; font-family:var(--font); font-size:14px; line-height:1.5; box-shadow:0 12px 32px rgb(0 0 0 / .18); }
.ob-toast a { flex:none; color:#fff; opacity:.8; text-decoration:underline; text-underline-offset:3px; }
.ob-toast a:hover { opacity:1; }
.ob-toast-enter-active, .ob-toast-leave-active { transition:opacity 200ms ease-out; }
.ob-toast-enter-from, .ob-toast-leave-to { opacity:0; }
:global(html.dark .ob-bad) { color:#ffb1a1; }
:global(html.dark .ob-toast) { background:#222226; border:1px solid #34343a; }
@media (prefers-reduced-motion:reduce) { .ob-toast-enter-active, .ob-toast-leave-active { transition:none; } }
@media (max-width:900px) {
  .ob-opts, .ob-grid, .ob-fields { grid-template-columns:minmax(0,1fr); }
  .ob-grid, .ob-fields { gap:22px; }
  .ob-body { padding:22px 18px 40px; }
  .ob-feeds h3 small { display:block; margin:2px 0 0; }
}
@media (max-width:540px) {
  .ob-q, .ob-subq.wide .ob-q { grid-template-columns:minmax(0,1fr); row-gap:4px; }
  .ob-q .ob-own { grid-column:1; }
  .ob-all { display:inline; margin:0 0 0 10px; }
  .ob-q .ob-pills button { min-height:32px; }
  .ob-carry small { margin-left:0; }
  .ob-count { width:100%; margin-left:0; }
  .ob-toast { bottom:76px; flex-wrap:wrap; gap:4px 14px; width:calc(100vw - 32px); }
}
</style>
