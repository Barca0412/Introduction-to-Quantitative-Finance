<script setup>
// 第一次登录后的三页引导（样稿 reports/account-purpose-onboarding-20261229/index.html 的做法 C，12-29）：
// 用途 → 关注方向与周报 → 身份与单位。盖在读者正在看的页面上面，问完就回到原页原来的位置。
// 没有「跳过」，一个用途都不选可以直接下一步；选了用途，它下面每个小问题至少选一项（都有「其他」）。存什么、每个选项会先帮读者选好什么，见 purposes.mjs。
// 个人主页「关注」里的「重新设置用途」打开的是同一个（mode = 'edit'，可以关掉）。
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { auth, closeOnboarding, onboardingMode, resumeAfterOnboarding, updateReader } from '../../auth.js'
import { useI18n } from '../../i18n/index.js'
import { data as feed } from '../../accountFeed.data.js'
import TopicGrid from '../TopicGrid.vue'
import PreferenceGroups from './PreferenceGroups.vue'
import { channels, feeds as ALL_FEEDS } from './preferences.mjs'
import { packs } from '../../../../../agent/reader-skills.mjs'
import { skillsSoon } from './skillsSoon.mjs'
import { PURPOSES, MAX_PURPOSES, MAX_TOPICS, OTHER, OTHER_MAX, NOTE_MAX, ROLE_IDS, ROLE_FEEDS, presetTopics, presetFeeds, presetFollows, suggestedTopics, addTopic, withRoleFeeds, cleanDetail } from './purposes.mjs'

const { t, pick, link, code } = useI18n()
const mode = computed(() => onboardingMode.value)
const finishing = ref(false)
const visible = computed(() => Boolean(mode.value) || finishing.value)
const user = computed(() => auth.user || {})

const step = ref(1)
const d = reactive({ purposes: [], detail: {}, note: '', topics: [], feeds: [], subscribe: false, language: 'zh', role: '', org: '' })
const touched = reactive({ topics: false, feeds: false })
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
    topics: keepsTopics.value ? [...(u.topics || [])] : [], feeds: [...(u.feeds || [])],
    subscribe: mode.value === 'first' && u.weekly !== 'unsubscribed', language: u.language || code.value, role: ROLE_IDS.includes(u.role) ? u.role : '', org: u.org || '',
  })
  touched.topics = false; touched.feeds = false; error.value = ''; step.value = 1
  // 中途关掉页面的，回来从上次那一页接着（只存在这个标签页里）
  if (mode.value === 'first') try {
    const saved = JSON.parse(sessionStorage.getItem(DRAFT()))
    if (saved && typeof saved === 'object') { Object.assign(d, saved.d); Object.assign(touched, saved.touched); step.value = [1, 2, 3].includes(saved.step) ? saved.step : 1 }
  } catch { /* 没有草稿 */ }
}
watch([d, touched, step], () => {
  if (mode.value !== 'first' || finishing.value) return
  try { sessionStorage.setItem(DRAFT(), JSON.stringify({ d, touched, step: step.value })) } catch { /* 无痕模式 */ }
}, { deep: true })

// ---- 第 1 页 ----
const has = (id) => d.purposes.includes(id)
function togglePurpose(id) {
  if (has(id)) d.purposes = d.purposes.filter((x) => x !== id)
  else if (d.purposes.length < MAX_PURPOSES) d.purposes = [...d.purposes, id]
}
const answers = (p, q) => d.detail[p]?.[q] || []
function toggleOption(p, q, id) {
  const group = d.detail[p] || (d.detail[p] = {})
  const list = group[q] || []
  group[q] = list.includes(id) ? list.filter((x) => x !== id) : [...list, id]
}
const detail = computed(() => cleanDetail(d.purposes, d.detail))
const name = (x) => pick(x.zh, x.en)
const topicName = (key) => t(`subscribe.${key.startsWith('d:') ? 'domain' : 'task'}.${key.slice(2)}`)
const feedName = (id) => { const f = ALL_FEEDS.find((x) => x.id === id); return f ? name(f) : id }
const sep = computed(() => pick('、', ', '))

const preTopics = computed(() => presetTopics(d.purposes, detail.value))
const preFeeds = computed(() => presetFeeds(d.purposes, detail.value))
const preFollows = computed(() => presetFollows(d.purposes, detail.value, feed))
const packsOn = computed(() => packs.filter((p, i) => i === 0 || d.purposes.includes(p.id)))
// 「先帮你选好」只列真会写进账号的：已经有方向、栏目或关注的读者，那一项不动，也就不列
const gets = computed(() => {
  if (!d.purposes.length) return []
  const rows = []
  if (!keepsTopics.value && preTopics.value.length) rows.push([pick(`关注方向 ${preTopics.value.length} 个`, `${preTopics.value.length} research areas`), preTopics.value.map(topicName).join(sep.value) + pick('；下一页可以改', '; change them on the next page')])
  if (!keepsFollows.value && (preFollows.value.journals.length || preFollows.value.events.length)) rows.push([pick('关注期刊和会议', 'Journals and conferences'),
    [preFollows.value.journals.length && pick(`${preFollows.value.journals.length} 本期刊`, `${preFollows.value.journals.length} journals`), preFollows.value.events.length && pick(`${preFollows.value.events.length} 个会议`, `${preFollows.value.events.length} conferences`)].filter(Boolean).join(sep.value) + pick('；个人主页「关注」里可以改', '; change them under Following')])
  if (!keepsFeeds.value && preFeeds.value.length) rows.push([pick(`周报栏目 ${preFeeds.value.length} 个`, `${preFeeds.value.length} digest sections`), preFeeds.value.map(feedName).join(sep.value)])
  // 待上线期间不提技能；读者自己保存过技能的，以他保存的为准，也不提
  if (!skillsSoon && !Array.isArray(user.value.skills)) rows.push([pick(`研究技能默认开 ${packsOn.value.length * 3} 项`, `${packsOn.value.length * 3} research skills on by default`), packsOn.value.map(name).join(sep.value) + pick('各 3 项', ', 3 each')])
  return rows
})

// ---- 第 2 页 ----
// 选了用途却没答它下面的小问题：不让过，标出第一处没答的。小问题决定先帮读者选好什么，空着就等于白选。
const missing = ref('')
function firstMissing() {
  for (const p of PURPOSES) {
    if (!has(p.id)) continue
    for (const q of p.questions) if (!answers(p.id, q.id).length) return { p, q }
  }
  return null
}
watch(() => JSON.stringify(d.detail) + d.purposes.join(), () => { if (missing.value && !firstMissing()) { missing.value = ''; error.value = '' } })
function toStep2() {
  const gap = firstMissing()
  if (gap) {
    missing.value = gap.p.id + '.' + gap.q.id
    error.value = pick(`请为「${name(gap.p)}」选择${name(gap.q)}（至少一项）`, `Choose at least one under “${name(gap.q)}” for ${name(gap.p)}`)
    nextTick(() => box.value?.querySelector('fieldset.need')?.scrollIntoView({ block: 'center', behavior: 'smooth' }))
    return
  }
  missing.value = ''
  if (!keepsTopics.value && !touched.topics) d.topics = [...preTopics.value]
  if (!keepsFeeds.value && !touched.feeds) d.feeds = [...preFeeds.value]
  go(2)
}
const topics = computed({ get: () => d.topics, set: (list) => { d.topics = [...list]; touched.topics = true } })
const feedPicks = computed({ get: () => d.feeds, set: (list) => { d.feeds = [...list]; touched.feeds = true } })
const more = computed(() => (keepsTopics.value || touched.topics ? suggestedTopics(d.purposes, detail.value, d.topics) : []))
function add(key) { d.topics = addTopic(d.topics, key); touched.topics = true }
const mailTo = computed(() => user.value.email || '')

// ---- 第 3 页 ----
const roleNote = computed(() => (ROLE_FEEDS[d.role] || []).map(feedName).join(sep.value))
// 回到哪一页：盖在原页上面，问完就是原页。按钮上写页面标题（去掉站名）。
const pageTitle = ref('')
const doneLabel = computed(() => (mode.value === 'edit' ? t('auth.save') : pick('完成', 'Done')))

function go(n) { step.value = n; error.value = ''; nextTick(() => { box.value?.scrollTo?.({ top: 0 }); box.value?.querySelector('h2')?.focus?.({ preventScroll: true }) }) }

async function finish() {
  if (finishing.value) return
  const u = user.value
  const fields = { purposes: [...d.purposes], purpose_detail: detail.value, purpose_note: d.note.trim().slice(0, NOTE_MAX) }
  const feeds = withRoleFeeds(d.feeds, d.role)
  if (JSON.stringify(d.topics) !== JSON.stringify(u.topics || []) || u.topicsFrom !== 'site') fields.topics = [...d.topics]
  if (JSON.stringify(feeds) !== JSON.stringify(u.feeds || [])) fields.feeds = feeds
  if (!keepsFollows.value && (preFollows.value.journals.length || preFollows.value.events.length)) fields.follows = preFollows.value
  if (d.language !== u.language) fields.language = d.language
  if (d.role && d.role !== u.role) fields.role = d.role
  if (d.org.trim() && d.org.trim() !== u.org) fields.org = d.org.trim().slice(0, 100)
  // 订阅框默认勾上（站长 12-29 定），读者可以取消；以前退订过的人、以及事后从「关注」重新打开的，默认不勾，免得替他重新订上
  if (d.subscribe && weekly.value !== 'subscribed' && weekly.value !== 'unknown') fields.subscribed = true
  const first = mode.value === 'first'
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
      box.value?.focus({ preventScroll: true })
    })
  }
}, { immediate: true })
watch(visible, (now) => { if (!now) restore() })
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
onMounted(() => document.addEventListener('keydown', onKey))
onBeforeUnmount(() => { document.removeEventListener('keydown', onKey); restore() })
const STEPS = [['用途', 'Purpose'], ['关注方向与周报', 'Areas and digest'], ['身份与单位', 'Role and affiliation']]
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
          <small>{{ pick('下一页可以改', 'Change them on the next page') }}</small>
        </p>
        <div class="ob-intro">
          <b>{{ pick('设置你的个人主页和周报', 'Set up your home page and weekly digest') }}</b>
          <span>{{ pick('共三步，约一分钟。我们按你的用途和关注方向，为你选好个人主页的内容和每周周报。', 'Three steps, about a minute. From what you use the site for and the areas you follow, we set up your home page and your weekly digest.') }}<template v-if="mode === 'first'">{{ pick('完成后回到你刚才阅读的页面，继续阅读。', ' When you finish, you return to the page you were reading.') }}</template></span>
        </div>
        <ol class="ob-steps">
          <li v-for="([zh, en], i) in STEPS" :key="i" :class="{ now: step === i + 1, done: step > i + 1 }" :aria-current="step === i + 1 ? 'step' : undefined">{{ i + 1 }}　{{ pick(zh, en) }}</li>
        </ol>

        <!-- 1 用途 -->
        <div v-if="step === 1" class="ob-one">
          <div>
            <h2 id="ob-title" tabindex="-1">{{ mode === 'edit' ? pick('你主要用这个站做什么？', 'What do you mainly use this site for?') : carried.length ? pick('欢迎回来。你主要用这个站做什么？', 'Welcome back. What do you mainly use this site for?') : pick('欢迎。你主要用这个站做什么？', 'Welcome. What do you mainly use this site for?') }}</h2>
            <p class="ob-sub">{{ pick(`可多选，最多 ${MAX_PURPOSES} 项。选中后下面会展开几个细一点的问题，之后都能改。`, `Choose up to ${MAX_PURPOSES}. Each opens a few finer questions; everything can be changed later.`) }}</p>
            <div class="ob-opts">
              <div v-for="p in PURPOSES" :key="p.id" class="ob-opt" :class="{ on: has(p.id) }">
                <label class="ob-opt-head">
                  <input type="checkbox" :checked="has(p.id)" :disabled="!has(p.id) && d.purposes.length >= MAX_PURPOSES" @change="togglePurpose(p.id)">
                  <span><b>{{ name(p) }}</b><small>{{ pick(p.descZh, p.descEn) }}</small></span>
                </label>
                <div v-if="has(p.id)" class="ob-subq">
                  <fieldset v-for="q in p.questions" :key="q.id" :class="{ need: missing === p.id + '.' + q.id }">
                    <legend>{{ name(q) }}<em v-if="q.hintZh">{{ pick(q.hintZh, q.hintEn) }}</em></legend>
                    <div class="ob-pills">
                      <button v-for="x in q.options" :key="x.id" type="button" :aria-pressed="answers(p.id, q.id).includes(x.id)" @click="toggleOption(p.id, q.id, x.id)">{{ name(x) }}</button>
                    </div>
                    <input v-if="answers(p.id, q.id).includes(OTHER)" v-model="d.detail[p.id][q.id + '_other']" class="ob-own" type="text" :maxlength="OTHER_MAX" :aria-label="name(q) + pick('：其他', ': other')" :placeholder="pick('自己写，30 字以内', 'In your own words')">
                  </fieldset>
                </div>
              </div>
              <label class="ob-note">{{ pick('其他用途', 'Another use') }}
                <input v-model="d.note" type="text" :maxlength="NOTE_MAX" :placeholder="pick('写一句，比如「做金融科技报道」', 'One sentence, e.g. “I report on fintech”')">
              </label>
            </div>
          </div>
          <aside class="ob-side">
            <h3>{{ pick('按你的选择，我们会先帮你选好', 'From your choices, we will set up') }}</h3>
            <ul v-if="gets.length"><li v-for="[head, body] in gets" :key="head">{{ head }}<small>{{ body }}</small></li></ul>
            <p v-else>{{ d.purposes.length ? pick('你已经选过关注方向和周报栏目，这些不会被改动。', 'Your research areas and digest sections are already set and stay as they are.') : pick('选了用途后，这里会列出先帮你选好的关注方向和周报栏目。', 'Pick a purpose to see the research areas and digest sections we would set up for you.') }}</p>
            <p class="ob-small">{{ pick('这些只是起点，个人主页里随时能改。', 'These are a starting point; change them any time in your account.') }}</p>
          </aside>
        </div>

        <!-- 2 关注方向与周报 -->
        <div v-else-if="step === 2">
          <h2 id="ob-title" tabindex="-1">{{ pick('你关注哪些方向，周报里想看什么？', 'Which areas do you follow, and what should your digest include?') }}</h2>
          <p class="ob-sub">{{ carried.length && mode === 'first' ? pick('下面是你订阅周报时选的方向，可以增减。', 'These are the areas you chose when you subscribed; add or remove any.')
            : keepsTopics ? pick('下面是你现在关注的方向，可以增减。', 'These are the areas you follow now; add or remove any.')
              : d.topics.length ? pick('已按你第 1 页的选择帮你选好了，可以增减。', 'Set from your choices on the first page; add or remove any.')
                : pick('可以先选一两个感兴趣的领域：点行名选整行，点列名选整列，点格子选一格。', 'Start with one or two areas: click a row name, a column name or a single cell.') }}</p>
          <div class="ob-grid">
            <div class="ob-matrix">
              <TopicGrid v-model="topics" />
              <p v-if="more.length" class="ob-more">{{ pick('按你选的用途，还可以加：', 'From your purposes, you could add:') }}
                <button v-for="key in more" :key="key" type="button" :disabled="d.topics.length >= MAX_TOPICS" @click="add(key)">+ {{ topicName(key) }}</button></p>
            </div>
            <aside class="ob-side">
              <h3>{{ pick('这些方向会用在', 'Where These Areas Are Used') }}</h3>
              <p>{{ pick('个人主页「概览」：只列这些方向一周内的新论文。', 'Your overview lists only the past week’s new papers in these areas.') }}</p>
              <p>{{ pick('每周周报：这些方向的论文排在最前面。', 'Your weekly digest puts papers in these areas first.') }}</p>
              <div class="ob-mail">
                <p v-if="weekly === 'subscribed'" class="ob-subd"><i aria-hidden="true"></i><span>{{ pick('你已订阅，发到 ', 'Subscribed, sent to ') }}{{ mailTo }}<small>{{ pick('改了方向，下一期周报就按新方向排。', 'Change the areas and the next issue follows them.') }}</small></span></p>
                <template v-else-if="weekly !== 'unknown'">
                  <label class="ob-check"><input type="checkbox" v-model="d.subscribe"><span>{{ pick('订阅每周周报，发到 ', 'Send me the weekly digest at ') }}{{ mailTo }}</span></label>
                  <p v-if="weekly === 'pending'" class="ob-small">{{ pick('你之前提交过订阅，还没确认。勾上就开始收，不用再去邮箱点确认。', 'You signed up before but never confirmed. Tick the box to start; no confirmation email needed.') }}</p>
                  <p v-else-if="weekly === 'unsubscribed'" class="ob-small">{{ pick('你之前退订过，想再收可以勾上。', 'You unsubscribed before; tick the box to get it again.') }}</p>
                </template>
                <div class="ob-lang" role="group" :aria-label="pick('周报语言', 'Digest language')"><span>{{ pick('周报语言', 'Digest language') }}</span><span class="ob-pills"><button v-for="[k, label] in [['zh', '中文'], ['en', 'English']]" :key="k" type="button" :aria-pressed="d.language === k" @click="d.language = k">{{ label }}</button></span></div>
              </div>
            </aside>
          </div>
          <section class="ob-feeds">
            <h3>{{ pick('周报里放哪些栏目', 'Sections in Your Digest') }}<small>{{ pick('选好的栏目先存进账号，周报按栏目编排上线后直接按这里发', 'Saved to your account now; the digest will follow them once per-section issues go out') }}</small></h3>
            <PreferenceGroups v-model="feedPicks" :groups="channels" />
          </section>
        </div>

        <!-- 3 身份与单位 -->
        <div v-else class="ob-three">
          <h2 id="ob-title" tabindex="-1">{{ pick('你现在在哪里学习或工作？', 'Where do you study or work?') }}</h2>
          <p class="ob-sub">{{ pick('按身份，我们会在你的周报栏目里补上几类内容：学生补征稿与竞赛、教程与方法，金融机构从业者补卖方研报、监管与央行。只加不减，个人主页里可以改。', 'Your role adds a few sections to your digest: calls and tutorials for students, sell-side research and regulators for finance professionals. Nothing is removed, and you can change it in your account.') }}</p>
          <div class="ob-fields">
            <fieldset>
              <legend>{{ t('auth.role') }}</legend>
              <div class="ob-pills ob-roles"><button v-for="id in ROLE_IDS" :key="id" type="button" :aria-pressed="d.role === id" @click="d.role = d.role === id ? '' : id">{{ t('auth.' + id) }}</button></div>
              <p v-if="roleNote" class="ob-small">{{ pick('会补上的栏目：', 'Sections added: ') }}{{ roleNote }}</p>
            </fieldset>
            <label class="ob-field">{{ t('auth.affiliation') }}
              <input v-model="d.org" type="text" maxlength="100" autocomplete="organization" :placeholder="t('auth.orgHint')">
              <small>{{ pick('不公开，也不会提供给第三方。', 'Not shown publicly and never shared with third parties.') }}</small>
            </label>
          </div>
        </div>

        <footer class="ob-foot">
          <button v-if="step === 1" type="button" class="btn btn-accent" @click="toStep2">{{ pick('下一步', 'Next') }}</button>
          <button v-else-if="step === 2" type="button" class="btn btn-accent" @click="go(3)">{{ pick('下一步', 'Next') }}</button>
          <button v-else type="button" class="btn btn-accent ob-done" :disabled="finishing" @click="finish">{{ doneLabel }}</button>
          <button v-if="step > 1" type="button" class="ob-back" @click="go(step - 1)">{{ pick('上一步', 'Back') }}</button>
          <span v-if="step === 3 && mode === 'first' && pageTitle" class="ob-to">{{ pick('完成后回到：', 'Then back to: ') }}{{ pageTitle }}</span>
          <span v-if="error" class="ob-bad" role="alert">{{ error }}</span>
          <span class="ob-count">{{ pick(`第 ${step} 步，共 3 步`, `Step ${step} of 3`) }}</span>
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
.ob-subq fieldset.need legend { color:#ac3e25; }
.ob-subq fieldset.need .ob-pills button:not([aria-pressed=true]) { border-color:#ac3e25; }
:global(html.dark .ob-subq fieldset.need legend) { color:#ffb1a1; }
:global(html.dark .ob-subq fieldset.need .ob-pills button:not([aria-pressed=true])) { border-color:#ffb1a1; }
.ob-to { max-width:min(46ch, 100%); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-size:13px; color:var(--muted); }
.ob-steps { display:flex; flex-wrap:wrap; gap:4px 22px; margin:0; padding:0; list-style:none; font-size:13px; color:var(--muted); }
.ob-steps .now { color:var(--ink); font-weight:600; }
.ob-steps .done { color:var(--ink); }
.ob h2 { margin:12px 0 0; padding:0; border:0; font-size:clamp(22px,2.4vw,26px); font-weight:600; line-height:1.35; letter-spacing:-.01em; }
.ob h2:focus { outline:none; }
.ob-sub { margin:6px 0 18px; color:var(--muted); }
.ob-one { display:grid; grid-template-columns:minmax(0,1.15fr) minmax(0,1fr); gap:44px; align-items:start; }
.ob-opts { display:grid; gap:8px; }
.ob-opt { border:1px solid var(--rule); border-radius:8px; padding:11px 14px; }
.ob-opt.on { border-color:var(--ink); }
.ob-opt-head { display:grid; grid-template-columns:20px minmax(0,1fr); gap:10px; cursor:pointer; }
.ob-opt-head input { appearance:auto; accent-color:var(--ink); width:16px; height:16px; margin:5px 0 0; }
.ob-opt-head b { display:block; font-weight:600; }
.ob-opt-head small { display:block; font-size:13px; line-height:1.55; color:var(--muted); }
.ob-subq { display:grid; gap:12px; margin:10px 0 2px 30px; padding-top:10px; border-top:1px solid var(--rule); }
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
.ob-note { display:block; margin-top:4px; font-size:13px; color:var(--muted); }
.ob-note input { display:block; width:100%; margin-top:6px; }
.ob-side { border:1px solid var(--rule); border-radius:8px; padding:16px 18px; font-size:14px; }
.ob-side h3, .ob-feeds h3 { margin:0; padding:0; border:0; font-size:14px; font-weight:600; line-height:1.6; }
.ob-side ul { list-style:none; margin:8px 0 0; padding:0; }
.ob-side li { padding:9px 0; border-top:1px solid var(--rule); }
.ob-side li small { display:block; font-size:12.5px; color:var(--muted); }
.ob-side > p { margin:6px 0 0; font-size:13.5px; color:var(--muted); }
.ob .ob-small { margin:10px 0 0; font-size:13px; color:var(--muted); }
.ob-grid { display:grid; grid-template-columns:auto minmax(0,1fr); gap:40px; align-items:start; }
.ob-matrix { min-width:0; }
.ob-more { margin:12px 0 0; font-size:13px; color:var(--muted); }
.ob-more button { margin:4px 0 0 6px; padding:2px 10px; border:1px dashed var(--control); border-radius:999px; color:var(--ink); font-size:13px; }
.ob-more button:hover:not(:disabled) { border-color:var(--ink); }
.ob-more button:disabled { opacity:.45; }
.ob-mail { margin-top:14px; padding-top:12px; border-top:1px solid var(--rule); }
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
  .ob-one, .ob-grid, .ob-fields { grid-template-columns:minmax(0,1fr); gap:22px; }
  .ob-body { padding:22px 18px 40px; }
  .ob-feeds h3 small { display:block; margin:2px 0 0; }
}
@media (max-width:540px) {
  .ob-subq { margin-left:0; }
  .ob-carry small { margin-left:0; }
  .ob-count { width:100%; margin-left:0; }
  .ob-toast { bottom:76px; flex-wrap:wrap; gap:4px 14px; width:calc(100vw - 32px); }
}
</style>
