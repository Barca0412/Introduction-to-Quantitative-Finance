<script setup>
// 个人主页：左栏导航的控制台（Claude 12-28 重做，原版备份在 reports/account-console-design-20261228/backup-codex-before）。
// 关注 = 研究方向矩阵（user.topics，和周报订阅同一份，最多 9 个）+ 期刊 + 会议：概览按它筛新内容和截稿，周报按它挑论文。
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { auth, hasAccount, accountEnabled, previewEnabled, signOut, updateReader, editPurposes, onboardingMode } from '../../auth.js'
import { ChevronDown, ChevronUp } from 'lucide-vue-next'
import { useI18n } from '../../i18n/index.js'
import { data as feed } from '../../accountFeed.data.js'
import { journalSitePath } from '../library/journalPaper.mjs'
import LoginForm from './LoginForm.vue'
import PreferenceGroups from './PreferenceGroups.vue'
import PasswordSetting from './PasswordSetting.vue'
import TopicGrid from '../TopicGrid.vue'
import { channels } from './preferences.mjs'
import { packs, selectedSkills } from '../../../../../agent/reader-skills.mjs'
import RequestEntry from './RequestEntry.vue'
import RequestForm from './RequestForm.vue'
import SkillsSoon from './SkillsSoon.vue'
import { skillsSoon } from './skillsSoon.mjs'
import { readPoints } from './points.mjs'
import { PURPOSES, ROLE_IDS } from './purposes.mjs'

const { t, pick, link, code, isZh } = useI18n()
const user = computed(() => auth.user)
const DAY = 86400000
const SECTIONS = [
  ['overview', '概览', 'Overview'], ['follow', '关注', 'Following'], ['saved', '收藏', 'Saved'],
  ['weekly', '周报', 'Weekly Digest'], ['skills', 'Agent 与技能', 'Agent & Skills'], ['profile', '账号', 'Account'],
  ['feedback', '意见与需求', 'Feedback & Requests'],
]
const current = ref('overview')
function fromHash() {
  const id = location.hash.slice(1)
  current.value = SECTIONS.some(([key]) => key === id) ? id : 'overview'
}
function go(id) {
  if (id === current.value) return
  history.replaceState(history.state, '', id === 'overview' ? location.pathname + location.search : '#' + id)
  current.value = id
  if (innerWidth <= 810) document.querySelector('.cs-main')?.scrollIntoView({ block: 'start' })
}
onMounted(() => { fromHash(); addEventListener('hashchange', fromHash) })
onBeforeUnmount(() => removeEventListener('hashchange', fromHash))

// ---- 提醒调整 ----
// 引导不再问关注方向和周报栏目（12-29），完成时先替读者设好。这里提醒他看一眼：第一次进来就显示，
// 点「先这样」7 天后再提醒一次，再点隔 30 天；自己改过方向或栏目就不再提醒（auth.js 的 updateReader 记成 done）。
const nudge = computed(() => {
  const mark = user.value?.setup_nudge
  return typeof mark === 'string' && mark !== 'done' && mark.slice(0, 10) <= new Date().toISOString().slice(0, 10)
})
function later() {
  const again = user.value.setup_nudge.endsWith('+')
  const date = new Date(Date.now() + (again ? 30 : 7) * 86400000).toISOString().slice(0, 10)
  updateReader({ setup_nudge: date + '+' })
}

// ---- 关注 ----
const follows = computed(() => ({ journals: [], events: [], ...(user.value?.follows || {}) }))
const topics = computed({ get: () => user.value?.topics || [], set: (list) => updateReader({ topics: [...list] }) })
const followCount = computed(() => topics.value.length + follows.value.journals.length + follows.value.events.length)
const MAX_TOPICS = 9
// 矩阵的行：和 TopicGrid 同一组领域（不含通用金融）。首次进来的快捷选择按整行写进矩阵。
const GRID_DOMAINS = ['asset-pricing', 'trading', 'portfolio-risk', 'derivatives', 'credit-banking', 'corporate-finance', 'fin-nlp', 'crypto-defi', 'macro-policy', 'insurance-household', 'market-structure']
function toggleRow(id) {
  const key = 'd:' + id, list = topics.value
  topics.value = list.includes(key) ? list.filter((k) => k !== key) : list.length >= MAX_TOPICS ? list : [...list, key]
}
// 'd:领域' 整行 | 't:任务' 整列 | 'd:领域|t:任务' 一格
function topicHit(p) {
  for (const key of topics.value) {
    const [d, k] = key.split('|').reduce((acc, part) => (part.startsWith('d:') ? [part.slice(2), acc[1]] : [acc[0], part.slice(2)]), [null, null])
    if ((!d || p.fd.includes(d)) && (!k || p.tt.includes(k))) return d ? t(`subscribe.domain.${d}`) : t(`subscribe.task.${k}`)
  }
  return ''
}
function toggle(kind, id) {
  const list = follows.value[kind]
  updateReader({ follows: { ...follows.value, [kind]: list.includes(id) ? list.filter((x) => x !== id) : [...list, id] } })
}
const journalName = (id) => { const j = feed.journals.find((x) => x.id === id); return j ? pick(j.name, j.en) : id }
const eventOf = (id) => feed.events.find((x) => x.id === id)
const journalGroups = computed(() => [
  ['cn', '中文期刊', 'Chinese journals', feed.journals.filter((j) => j.group !== 'overseas')],
  ['overseas', '海外期刊', 'International journals', feed.journals.filter((j) => j.group === 'overseas')],
])
const eventGroups = computed(() => [
  ['finance', '金融', 'Finance'], ['aifin', 'AI × 金融', 'AI × finance'], ['cs', '计算机', 'Computer science'],
].map(([id, zh, en]) => [id, zh, en, feed.events.filter((e) => e.field === id)]))

// ---- 概览：最近一周按关注筛的新内容 ----
const latestMs = Date.parse(feed.latest || new Date(feed.built).toISOString().slice(0, 10))
const sinceDay = new Date(latestMs - 6 * DAY).toISOString().slice(0, 10)
function day(iso) {
  const [, m, d] = iso.split('-').map(Number)
  return isZh.value ? `${m} 月 ${d} 日` : new Date(Date.UTC(2000, m - 1, d)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
}
const updates = computed(() => {
  const f = follows.value
  const papers = feed.papers.map((p) => [p, topicHit(p)]).filter(([, tag]) => tag).map(([p, tag]) => ({
    key: 'a' + p.id, kind: 'radar', d: p.d, title: p.t, en: true, sum: pick(p.tl, p.te || p.tl), tag, href: link(`/arxiv/paper/${p.id}/`),
  }))
  const articles = feed.articles.filter((a) => f.journals.includes(a.s)).map((a) => ({
    key: 'j' + a.p, kind: 'journal', d: a.d, title: pick(a.tz || a.t, a.te || a.t), en: !isZh.value || !a.tz,
    sum: pick(a.z, a.e || a.z), tag: journalName(a.s), href: link(journalSitePath(a.p, 'zh')),
  }))
  return [...papers, ...articles].sort((x, y) => y.d.localeCompare(x.d))
})
const recent = computed(() => updates.value.filter((u) => u.d >= sinceDay))
const kindFilter = ref('all')
const shown = computed(() => (kindFilter.value === 'all' ? updates.value : updates.value.filter((u) => u.kind === kindFilter.value)).slice(0, 20))
const deadlines = computed(() => {
  const mine = follows.value.events
  const rows = mine.length ? feed.deadlines.filter((r) => mine.includes(r.event)) : feed.deadlines
  return rows.map((r) => {
    const e = eventOf(r.event)
    return { ...r, name: e ? `${e.short} ${pick(moment(r.kind)[0], moment(r.kind)[1])}` : r.id, days: Math.ceil((Date.parse(r.when) - feed.built) / DAY) }
  })
})
const MOMENTS = { abstract: ['摘要截止', 'abstract'], paper: ['论文截稿', 'paper'], register: ['报名截止', 'registration'], entry: ['作品提交截止', 'entry'], final: ['决赛作品截止', 'final round'] }
const moment = (kind) => MOMENTS[kind] || ['截止', 'deadline']
const soon = computed(() => deadlines.value.filter((r) => r.days <= 14))
const reading = computed(() => (user.value?.reading || []).filter((item) => /^\/(?![\\/])/.test(item.href)))
const skillsOn = computed(() => selectedSkills(user.value))
// MCP 点数：只读，从账号服务拿；读不到就说读不到，不显示 0（12-29）
const points = ref(null)   // null 还在读 | { ok, balance, granted, spent, calls }
const num = (n) => Number(n).toLocaleString('en-US')
// 新版 MCP 待上线期间（skillsSoon）不显示余额，也不去请求
watch(() => user.value?.email, async (email) => { points.value = null; if (email && !skillsSoon) points.value = await readPoints() }, { immediate: true })
const stats = computed(() => [
  [recent.value.length, pick('本周新论文', 'New papers this week'), 'follow'],
  [soon.value.length, pick('两周内截稿', 'Deadlines within two weeks'), 'follow'],
  [reading.value.length, pick('我的收藏', 'Saved'), 'saved'],
  // 新版 MCP 待上线期间，不放技能和点数的数字
  ...(skillsSoon ? [] : [[skillsOn.value.length, pick('已开研究技能', 'Research skills on'), 'skills']]),
])
// ---- 概览的版面（12-29）：读者自己定放哪几块、谁在前、放左栏还是右栏。----
// 账号里 overview 是显示的块，先后就是显示顺序；overview_left 是放在左边宽栏的块。没存过就用默认。
// 每块：[编号, 中文名, 英文名, 中文小字, 英文小字]
const BLOCKS = [
  ['updates', '新论文', 'New Papers', '按你关注的方向和期刊', 'From the areas and journals you follow'],
  ['news', '最新资讯', 'Latest News', '按你在「周报」里选的分类', 'In the categories chosen under Weekly Digest'],
  ['deadlines', '近期截稿', 'Upcoming Deadlines', '你关注的会议与比赛', 'Conferences and competitions you follow'],
  ['saved', '我的收藏', 'Saved', '', ''],
  ...(skillsSoon ? [] : [['skills', '研究技能', 'Research Skills', '', '']]),
]
const BLOCK_IDS = BLOCKS.map(([id]) => id)
const DEFAULT_BLOCKS = ['updates', 'deadlines', 'saved']
const DEFAULT_LEFT = ['updates', 'news']
const known = (list, fallback) => (Array.isArray(list) ? list : fallback).filter((id) => BLOCK_IDS.includes(id))
const blocks = computed(() => known(user.value?.overview, DEFAULT_BLOCKS))
const leftIds = computed(() => known(user.value?.overview_left, DEFAULT_LEFT))
const on = (id) => blocks.value.includes(id)
const isLeft = (id) => leftIds.value.includes(id)
const columns = computed(() => [
  { side: 'left', ids: blocks.value.filter(isLeft) },
  { side: 'right', ids: blocks.value.filter((id) => !isLeft(id)) },
].filter((col) => col.ids.length))
const blockOf = (id) => { const [, zh, en, note, noteEn] = BLOCKS.find(([key]) => key === id); return { title: pick(zh, en), note: pick(note, noteEn) } }
// 调整版面的面板：和页面上一样，先左栏、再右栏，各按显示顺序；收起的排最后
const arranged = computed(() => [...columns.value.flatMap((col) => col.ids), ...BLOCK_IDS.filter((id) => !on(id))])
const arranging = ref(false)
const saveLayout = (overview, left = leftIds.value) => updateReader({ overview, overview_left: left })
const toggleBlock = (id) => saveLayout(on(id) ? blocks.value.filter((x) => x !== id) : [...blocks.value, id])
const setSide = (id, side) => saveLayout(blocks.value, side === 'left' ? [...new Set([...leftIds.value, id])] : leftIds.value.filter((x) => x !== id))
// 上移、下移：和同一栏里相邻的那一块换位置
const peer = (id, step) => { const col = blocks.value.filter((x) => isLeft(x) === isLeft(id)); return col[col.indexOf(id) + step] }
function move(id, step) {
  const other = peer(id, step)
  if (!other) return
  saveLayout(blocks.value.map((x) => (x === id ? other : x === other ? id : x)))
}
// 资讯：按「周报」里选的资讯分类挑；一类都没选就各类都放
const newsKinds = computed(() => (user.value?.feeds || []).filter((id) => id.startsWith('news-')).map((id) => id.slice(5)))
const news = computed(() => (feed.news?.[code.value] || []).filter((n) => !newsKinds.value.length || newsKinds.value.includes(n.k)).slice(0, 20))

// 登录后问过的用途（Onboarding.vue）；改的时候重新打开引导的用途那一页
const purposeNames = computed(() => PURPOSES.filter((p) => (user.value?.purposes || []).includes(p.id)).map((p) => pick(p.zh, p.en)))
// 改版前只勾了用途大框、下面一项没选的账号：提醒一句，点「重新设置用途」补上（Onboarding.vue 里旧用途不会丢）
const purposeBare = computed(() => PURPOSES.some((p) => (user.value?.purposes || []).includes(p.id) && !p.questions.some((q) => (user.value?.purpose_detail?.[p.id]?.[q.id] || []).length)))
// 身份：现在六项；老账号可能还是 industry，照样显示出来，改了才换
const roleOptions = computed(() => (draft.role === 'industry' ? [...ROLE_IDS.slice(0, 2), 'industry', ...ROLE_IDS.slice(2)] : ROLE_IDS))

// ---- 收藏 ----
function removeSaved(href) { updateReader({ reading: reading.value.filter((item) => item.href !== href) }) }

// ---- 周报、技能、账号：各自一份草稿，点保存才写入 ----
const draft = reactive({})
function resetDraft() {
  const u = user.value || {}
  Object.assign(draft, {
    subscribed: Boolean(u.subscribed), language: u.language || (isZh.value ? 'zh' : 'en'),
    feeds: [...(u.feeds || [])],
    skills: selectedSkills(u).map((s) => s.id), role: u.role || 'other', org: u.org || '',
  })
}
watch(() => user.value?.email, resetDraft, { immediate: true })
// 引导（Onboarding.vue）改的是同一个账号：它关掉以后草稿重填，不然这里点保存会把刚选的栏目和身份写回旧值
watch(onboardingMode, (now, before) => { if (before && !now) resetDraft() })
const saved = ref('')
function flash(id) { saved.value = id; setTimeout(() => { if (saved.value === id) saved.value = '' }, 2400) }
const mailChanged = computed(() => draft.subscribed !== Boolean(user.value?.subscribed))
const weeklyLabel = computed(() => (mailChanged.value ? (draft.subscribed ? pick('确认订阅', 'Subscribe') : pick('确认退订', 'Unsubscribe')) : draft.subscribed ? t('auth.save') : pick('仅保存偏好', 'Save preferences')))
const pendingMail = computed(() => user.value?.weekly === 'pending' && !mailChanged.value)
const mailUnknown = computed(() => user.value?.weekly === 'unknown')
function save(id, fields) { updateReader(fields).then((ok) => { if (ok) flash(id) }) }
// 订阅状态只在读者改了勾选时才发：登录本身和只改偏好都不碰订阅（12-28 定）
function saveWeekly() { save('weekly', { ...(mailChanged.value && { subscribed: draft.subscribed }), language: draft.language, feeds: [...draft.feeds] }) }
function saveSkills() { if (!skillsSoon) save('skills', { skills: [...draft.skills] }) }
function saveProfile() { if (!draft.org.trim()) return; save('profile', { role: draft.role, org: draft.org.trim() }) }
const roleName = computed(() => (user.value?.role ? t('auth.' + user.value.role) : ''))
</script>

<template>
  <main class="account-home page" id="main">
    <div v-if="hasAccount" class="cs">
      <aside class="cs-nav">
        <div class="cs-who">
          <p class="cs-name">{{ user.name || user.email }}</p>
          <p class="cs-meta">{{ [user.org, roleName].filter(Boolean).join('　') }}</p>
        </div>
        <nav :aria-label="t('auth.dashboard')">
          <button v-for="[id, zh, en] in SECTIONS" :key="id" type="button" :aria-current="current === id ? 'page' : undefined" @click="go(id)">{{ pick(zh, en) }}</button>
        </nav>
      </aside>

      <section class="cs-main">
        <!-- 概览 -->
        <template v-if="current === 'overview'">
          <div class="cs-top">
            <h1>{{ pick('概览', 'Overview') }}</h1>
            <button type="button" class="cs-link" :aria-expanded="arranging" @click="arranging = !arranging">{{ arranging ? pick('完成', 'Done') : pick('调整版面', 'Arrange') }}</button>
          </div>
          <div v-if="arranging" class="cs-arrange">
            <p>{{ pick('选概览里放哪几块、谁排在前、放左栏还是右栏。点了马上生效。', 'Choose what your overview shows, in what order and on which side. Changes apply at once.') }}</p>
            <ul>
              <li v-for="id in arranged" :key="id" :class="{ off: !on(id) }">
                <b>{{ blockOf(id).title }}</b>
                <span class="cs-tools">
                  <template v-if="on(id)">
                    <span class="cs-seg" role="group" :aria-label="pick('放在哪一栏', 'Column')">
                      <button type="button" :aria-pressed="isLeft(id)" @click="setSide(id, 'left')">{{ pick('左栏', 'Left') }}</button>
                      <button type="button" :aria-pressed="!isLeft(id)" @click="setSide(id, 'right')">{{ pick('右栏', 'Right') }}</button>
                    </span>
                    <button type="button" class="cs-mv" :disabled="!peer(id, -1)" :aria-label="pick('上移', 'Move up') + '：' + blockOf(id).title" @click="move(id, -1)"><ChevronUp :size="16" aria-hidden="true" /></button>
                    <button type="button" class="cs-mv" :disabled="!peer(id, 1)" :aria-label="pick('下移', 'Move down') + '：' + blockOf(id).title" @click="move(id, 1)"><ChevronDown :size="16" aria-hidden="true" /></button>
                  </template>
                  <button type="button" class="cs-show" :aria-pressed="on(id)" @click="toggleBlock(id)">{{ on(id) ? pick('显示中', 'Shown') : pick('已收起', 'Hidden') }}</button>
                </span>
              </li>
            </ul>
          </div>
          <div v-if="nudge" class="cs-nudge">
            <p>{{ pick(`已按你的用途为你选好 ${topics.length} 个关注方向和 ${(user.feeds || []).length} 个周报栏目，可以按自己的需要调整。`, `Your account starts with ${topics.length} research areas and ${(user.feeds || []).length} digest sections chosen from your purposes. Adjust them to suit you.`) }}</p>
            <span>
              <button type="button" class="cs-link" @click="go('follow')">{{ pick('调整关注方向', 'Adjust areas') }}</button>
              <button type="button" class="cs-link" @click="go('weekly')">{{ pick('调整周报栏目', 'Adjust digest') }}</button>
              <button type="button" class="cs-link cs-later" @click="later">{{ pick('先这样', 'Not now') }}</button>
            </span>
          </div>
          <div v-if="!topics.length && !follows.journals.length" class="cs-start">
            <h2>{{ pick('你最关心哪几个方向？选两三个，这里和周报就按它们给你挑。', 'Which areas matter most to you? Pick a few and this page and your digest will follow them.') }}</h2>
            <div class="cs-pick">
              <button v-for="id in GRID_DOMAINS" :key="id" type="button" :aria-pressed="topics.includes('d:' + id)" @click="toggleRow(id)">{{ t(`subscribe.domain.${id}`) }}</button>
            </div>
            <p class="cs-note">{{ pick('想选得更细（比如只看资产定价里的预测类论文），或者按期刊和会议关注，到', 'To pick finer cells, such as forecasting papers in asset pricing, or to follow journals and conferences, open ') }}<button type="button" class="cs-link" @click="go('follow')">{{ pick('关注', 'Following') }}</button>{{ pick('里选。', '.') }}</p>
          </div>
          <div class="cs-stats" :class="{ three: stats.length === 3 }">
            <button v-for="[n, label, to] in stats" :key="label" type="button" @click="go(to)"><b>{{ n }}</b><span>{{ label }}</span></button>
          </div>
          <p v-if="!columns.length" class="cs-empty">{{ pick('版面里一块都没选。点右上角「调整版面」选几块。', 'Nothing is shown. Use Arrange to choose what appears here.') }}</p>
          <div v-else class="cs-two" :class="{ one: columns.length === 1 }">
            <div v-for="col in columns" :key="col.side" class="cs-col" :class="col.side">
              <section v-for="id in col.ids" :key="id" class="cs-box" :data-block="id">
                <div class="cs-head">
                  <h2>{{ blockOf(id).title }}<small v-if="blockOf(id).note">{{ blockOf(id).note }}</small></h2>
                  <a v-if="id === 'news'" :href="link('/news/')">{{ pick('全部资讯', 'All news') }}</a>
                  <a v-else-if="id === 'deadlines'" :href="link('/events/')">{{ pick('全部日程', 'All dates') }}</a>
                  <button v-else-if="id === 'saved'" type="button" @click="go('saved')">{{ pick('全部', 'All') }}</button>
                  <button v-else-if="id === 'skills'" type="button" @click="go('skills')">{{ pick('管理', 'Manage') }}</button>
                </div>
                <div v-if="id === 'updates' && updates.length" class="cs-tabs">
                  <button v-for="[k, zh, en] in [['all','全部','All'],['radar','AI+金融论文雷达','AI + finance papers'],['journal','期刊','Journals']]" :key="k" type="button" :aria-pressed="kindFilter === k" @click="kindFilter = k">{{ pick(zh, en) }}</button>
                </div>
                <!-- 区内上下滚动；tabindex 让键盘也能滚 -->
                <div class="cs-scroll" tabindex="0" role="group" :aria-label="blockOf(id).title">
                  <template v-if="id === 'updates'">
                    <ul v-if="shown.length" class="cs-rows">
                      <li v-for="u in shown" :key="u.key">
                        <a :href="u.href" :class="{ en: u.en }">{{ u.title }}</a>
                        <p class="cs-sum">{{ u.sum }}</p>
                        <p class="cs-meta">{{ u.tag }}　{{ day(u.d) }}</p>
                      </li>
                    </ul>
                    <p v-else class="cs-empty">{{ followCount ? pick('你关注的方向和期刊最近没有新论文。', 'No new papers in what you follow yet.') : pick('选了关注之后，这里会列出相关的新论文。', 'Follow something and its new papers will be listed here.') }}</p>
                  </template>
                  <template v-else-if="id === 'news'">
                    <ul v-if="news.length" class="cs-rows">
                      <li v-for="n in news" :key="n.id"><a :href="link(`/news/item/${n.id}/`)">{{ n.t }}</a><p class="cs-meta">{{ n.kn }}　{{ day(n.d) }}</p></li>
                    </ul>
                    <p v-else class="cs-empty">{{ pick('这几天没有你选的那几类资讯。分类在「周报」里改。', 'No recent stories in the categories you chose. Change them under Weekly digest.') }}</p>
                  </template>
                  <template v-else-if="id === 'deadlines'">
                    <ul v-if="deadlines.length" class="cs-rows cs-dl">
                      <li v-for="r in deadlines" :key="r.id"><span>{{ r.name }}</span><b>{{ day(r.when) }}</b></li>
                    </ul>
                    <p v-else class="cs-empty">{{ pick('你关注的会议近期没有截稿。', 'No upcoming deadlines for what you follow.') }}</p>
                  </template>
                  <template v-else-if="id === 'saved'">
                    <ul v-if="reading.length" class="cs-rows"><li v-for="r in reading" :key="r.href"><a :href="r.href">{{ r.title }}</a></li></ul>
                    <p v-else class="cs-empty">{{ pick('读到想留着的论文，点「加入阅读清单」就会出现在这里。', 'Use “Save for later” on any paper to keep it here.') }}</p>
                  </template>
                  <template v-else-if="id === 'skills'">
                    <ul v-if="skillsOn.length" class="cs-rows"><li v-for="k in skillsOn" :key="k.id">{{ pick(k.zh, k.en) }}</li></ul>
                    <p v-else class="cs-empty">{{ pick('还没开研究技能。', 'No research skills on yet.') }}</p>
                  </template>
                </div>
              </section>
            </div>
          </div>
        </template>

        <!-- 关注 -->
        <template v-else-if="current === 'follow'">
          <h1>{{ pick('关注', 'Following') }}</h1>
          <p class="cs-lead">{{ pick('概览里的「为你更新」和「快到的截止」都按这里的选择来。点一下就关注，再点一下取消，马上生效。', 'Your overview follows these choices. Click to follow or unfollow; changes apply at once.') }}</p>
          <section class="cs-block cs-purpose">
            <h2>{{ pick('用途', 'What You Use the Site For') }} <small>{{ pick('决定先帮你选好哪些方向和周报栏目', 'Sets which areas and digest sections are picked for you first') }}</small></h2>
            <p class="cs-note"><template v-if="purposeNames.length">{{ purposeNames.join(pick('、', ', ')) }}</template><template v-else>{{ pick('还没选。', 'Not chosen yet.') }}</template>
              <button type="button" class="cs-link" @click="editPurposes">{{ pick('重新设置用途', 'Change') }}</button></p>
            <p v-if="purposeBare" class="cs-note cs-bare">{{ pick('还没选具体方向，选上后推荐更准。', 'No details chosen yet. Add them for closer recommendations.') }}</p>
          </section>
          <section class="cs-block">
            <h2>{{ pick('研究方向', 'Research Areas') }} <small>{{ pick('概览和周报里的论文都按这里挑', 'Your overview and digest pick papers from here') }}</small></h2>
            <TopicGrid v-model="topics" />
          </section>
          <section class="cs-block">
            <h2>{{ pick('期刊', 'Journals') }} <small>{{ pick('新发表的论文', 'Newly published papers') }}</small></h2>
            <div v-for="[id, zh, en, list] in journalGroups" :key="id" class="cs-sub">
              <h3>{{ pick(zh, en) }}</h3>
              <div class="cs-pick"><button v-for="j in list" :key="j.id" type="button" :aria-pressed="follows.journals.includes(j.id)" @click="toggle('journals', j.id)">{{ pick(j.name, j.en) }}</button></div>
            </div>
          </section>
          <section class="cs-block">
            <h2>{{ pick('会议与比赛', 'Conferences and Competitions') }} <small>{{ pick('截稿和报名日期', 'Deadlines') }}</small></h2>
            <div v-for="[id, zh, en, list] in eventGroups" :key="id" class="cs-sub">
              <h3>{{ pick(zh, en) }}</h3>
              <div class="cs-pick"><button v-for="e in list" :key="e.id" type="button" :aria-pressed="follows.events.includes(e.id)" :title="pick(e.zh, e.en)" @click="toggle('events', e.id)">{{ e.short }}</button></div>
            </div>
          </section>
        </template>

        <!-- 收藏 -->
        <template v-else-if="current === 'saved'">
          <h1>{{ pick('收藏', 'Saved') }} <span class="cs-num">{{ reading.length }}</span></h1>
          <ul v-if="reading.length" class="cs-rows cs-saved">
            <li v-for="entry in reading" :key="entry.href">
              <a :href="entry.href">{{ entry.title }}</a>
              <button type="button" :aria-label="pick('移除 ', 'Remove ') + entry.title" @click="removeSaved(entry.href)">{{ pick('移除', 'Remove') }}</button>
            </li>
          </ul>
          <p v-else class="cs-empty">{{ pick('在论文、资讯或讲义页点「加入阅读清单」，就能在这里找到它。', 'Use “Save for later” on a paper, story or lesson to find it here.') }} <a :href="link('/research/')">{{ pick('去看研究', 'Explore research') }}</a></p>
        </template>

        <!-- 周报 -->
        <form v-else-if="current === 'weekly'" class="cs-form" @submit.prevent="saveWeekly">
          <h1>{{ pick('周报', 'Weekly Digest') }}</h1>
          <p class="cs-lead">{{ pick('每周一封邮件，把你关注的方向、期刊和会议里最值得看的挑出来。', 'One email a week with the best of what you follow.') }}</p>
          <label class="cs-check"><input type="checkbox" v-model="draft.subscribed"><span>{{ t('auth.mailOn') }}</span>
            <small>{{ mailChanged ? pick('待保存', 'Not saved yet') : user.weekly === 'pending' ? pick('还没确认', 'Not confirmed') : t(user.subscribed ? 'auth.activeMail' : 'auth.inactiveMail') }}</small></label>
          <p v-if="pendingMail" class="cs-note">{{ pick('你之前用这个邮箱提交过订阅，还没点确认信。勾选上面这项并点「确认订阅」就开始收，不用再去邮箱确认。', 'You signed up with this address before but never confirmed. Tick the box above and choose Subscribe to start; no need to confirm by email.') }}</p>
          <p v-if="mailUnknown" class="cs-note">{{ t('auth.serviceDown') }}</p>
          <div class="cs-field cs-inline" role="group" :aria-label="t('auth.language')"><span>{{ t('auth.language') }}</span><span class="cs-pick"><button v-for="[k, label] in [['zh', '中文'], ['en', 'English']]" :key="k" type="button" :aria-pressed="draft.language === k" @click="draft.language = k">{{ label }}</button></span></div>
          <p class="cs-note">{{ pick('收件邮箱：', 'Sent to: ') }}{{ user.email }}</p>
          <section class="cs-block">
            <h2>{{ pick('周报里的论文按哪些方向挑', 'Research Areas for Your Digest') }} <small>{{ pick('和「关注」里是同一份，点选马上生效', 'The same choices as under Following; changes apply at once') }}</small></h2>
            <TopicGrid v-model="topics" />
            <p class="cs-note">{{ topics.length ? pick('已选 ' + topics.length + ' 个方向，周报里这些方向的论文排在最前面。', topics.length + ' selected; papers in these areas come first in your digest.') : pick('还没选方向，论文部分会各个方向均衡推荐。', 'No areas yet, so papers are a balanced mix.') }}</p>
          </section>
          <section class="cs-block">
            <h2>{{ pick('周报里放哪些栏目', 'Sections in Your Digest') }} <small>{{ pick('留空就收综合精选', 'Leave blank for a balanced mix') }}</small></h2>
            <PreferenceGroups v-model="draft.feeds" :groups="channels" />
          </section>
          <div class="cs-save"><button type="submit" class="btn btn-accent" :disabled="mailUnknown || auth.saving > 0">{{ weeklyLabel }}</button><span v-if="saved === 'weekly'" role="status">{{ pick('已保存', 'Saved') }}</span><span v-else-if="auth.error" role="alert" class="cs-bad">{{ t('auth.' + auth.error) }}</span></div>
        </form>

        <!-- Agent 与技能 -->
        <form v-else-if="current === 'skills'" class="cs-form" @submit.prevent="saveSkills">
          <h1>{{ pick('Agent 与技能', 'Agent & Skills') }}</h1>
          <template v-if="!skillsSoon">
          <section class="cs-block">
            <h2>{{ pick('接入的客户端', 'Connected Clients') }}</h2>
            <p class="cs-empty">{{ pick('还没有客户端接入。在 Claude Code、Codex 等工具里添加本站的 MCP 地址并登录后，会在这里列出客户端、最近一次调用和本周用量。', 'No clients yet. After you add this site’s MCP address in Claude Code, Codex or a similar tool and sign in, it will be listed here with recent usage.') }}
              <a :href="link('/agent/')">{{ pick('去接入', 'Connect a client') }}</a></p>
          </section>
          <section class="cs-block">
            <h2>{{ pick('点数', 'Points') }} <small>{{ pick('AI 工具每次调用本站工具扣 1 到 3 点', 'Each tool call from your AI tool costs 1 to 3 points') }}</small></h2>
            <div v-if="points?.ok" class="cs-points">
              <p><b>{{ num(points.balance) }}</b><span>{{ pick('剩余点数', 'Points left') }}</span></p>
              <p><b>{{ num(points.granted) }}</b><span>{{ pick('登录赠送', 'Given at sign-up') }}</span></p>
              <p><b>{{ num(points.spent) }}</b><span>{{ pick('已用', 'Used') }}</span></p>
            </div>
            <p v-else-if="points" class="cs-empty" role="status">{{ pick('点数暂时读不到，请稍后再看。', 'Your points cannot be read right now. Please check again later.') }}</p>
            <p v-else class="cs-empty" aria-hidden="true">&nbsp;</p>
            <p class="cs-note">{{ pick('调用成功才扣点。目前还不能充值。', 'Points are taken only when a call succeeds. They cannot be topped up yet.') }}</p>
          </section>
          </template>
          <section v-if="skillsSoon" class="cs-block"><SkillsSoon /></section>
          <section v-else class="cs-block">
            <h2>{{ pick('研究技能', 'Research Skills') }} <small>{{ pick('已选 ' + draft.skills.length + ' 项，接入的客户端会带上这些技能', draft.skills.length + ' selected; connected clients get these skills') }}</small></h2>
            <PreferenceGroups v-model="draft.skills" :groups="packs" />
          </section>
          <div v-if="!skillsSoon" class="cs-save"><button type="submit" class="btn btn-accent">{{ t('auth.save') }}</button><span v-if="saved === 'skills'" role="status">{{ pick('已保存', 'Saved') }}</span></div>
          <RequestEntry />
        </form>

        <!-- 意见与需求：和各页「告诉我们」是同一份记录 -->
        <template v-else-if="current === 'feedback'">
          <h1>{{ pick('意见与需求', 'Feedback & Requests') }}</h1>
          <p class="cs-lead">{{ pick('遇到问题、有建议，或者需要新的数据、方法和技能，写在这里。处理进展会显示在下面。', 'Report a problem, make a suggestion, or ask for new data, methods and skills. Progress is shown below.') }}</p>
          <RequestForm inline />
        </template>

        <!-- 账号 -->
        <div v-else class="cs-narrow">
        <form class="cs-form" @submit.prevent="saveProfile">
          <h1>{{ pick('账号', 'Account') }}</h1>
          <label class="cs-field">{{ pick('邮箱', 'Email') }}<input type="text" :value="user.email" readonly></label>
          <div class="cs-field" role="group" :aria-label="t('auth.role')">{{ t('auth.role') }}
            <div class="cs-pick"><button v-for="k in roleOptions" :key="k" type="button" :aria-pressed="draft.role === k" @click="draft.role = k">{{ t('auth.' + k) }}</button></div></div>
          <label class="cs-field">{{ t('auth.affiliation') }}<input type="text" v-model="draft.org" required maxlength="100" autocomplete="off" :placeholder="t('auth.orgHint')"></label>
          <div class="cs-save"><button type="submit" class="btn btn-accent" :disabled="!draft.org.trim()">{{ t('auth.save') }}</button><span v-if="saved === 'profile'" role="status">{{ pick('已保存', 'Saved') }}</span></div>
        </form>
        <PasswordSetting />
        <p class="cs-out"><button type="button" @click="signOut">{{ t('auth.signOut') }}</button></p>
        </div>

        <p v-if="previewEnabled" class="cs-scope">{{ pick('本地预览：设置和收藏只存在当前标签页，不发邮件，也不授权外部客户端。', 'Local preview: settings stay in this tab. No emails are sent and no clients are authorized.') }}</p>
      </section>
    </div>
    <div v-else-if="auth.ready && (!accountEnabled || auth.unavailable)" class="account-entry">
      <p class="cs-lead">{{ accountEnabled ? t('auth.serviceDown') : pick('登录暂时没有开放。', 'Sign-in is not open yet.') }}</p>
    </div>
    <div v-else-if="auth.ready" class="account-entry">
      <LoginForm :title="pick('登录个人主页', 'Sign in to your account')" :lead="pick('管理关注、周报、研究技能和收藏。', 'Manage what you follow, your digest, research skills and saved items.')" />
    </div>
  </main>
</template>

<style scoped>
.account-home { max-width:1160px; padding-block:clamp(28px,4vw,48px) 64px; color:var(--ink); }
.account-entry { width:min(410px,100%); margin:6vh auto 12vh; }
.cs-bad { color:#ac3e25; font-size:13px; }
.cs { display:grid; grid-template-columns:200px minmax(0,1fr); gap:0 48px; align-items:start; }
.cs-nav { position:sticky; top:96px; }
.cs-name { font-size:16px; font-weight:600; line-height:1.5; overflow-wrap:anywhere; }
.cs-meta { font-size:13px; color:var(--muted); line-height:1.6; overflow-wrap:anywhere; }
.cs-who { padding-bottom:16px; border-bottom:1px solid var(--rule); margin-bottom:10px; }
.cs-nav nav { display:flex; flex-direction:column; }
.cs-nav nav button { text-align:left; font-size:15px; line-height:1.5; padding:8px 0; color:var(--muted); min-height:40px; }
.cs-nav nav button:hover { color:var(--ink); }
.cs-nav nav button[aria-current=page] { color:var(--ink); font-weight:600; }
.cs-nav nav button[aria-current=page]::after { content:""; display:inline-block; width:7px; height:7px; border-radius:50%; background:var(--accent); box-shadow:0 0 0 1px var(--ink); margin-left:9px; vertical-align:2px; }
.cs-main { min-width:0; }
.cs-main h1 { font-size:clamp(28px,3vw,36px); font-weight:600; letter-spacing:-.02em; line-height:1.3; }
.cs-num { color:var(--muted); font-weight:400; font-size:.6em; margin-left:6px; }
.cs-lead { color:var(--muted); font-size:15px; line-height:1.7; margin-top:8px; }
.cs-note,.cs-empty { color:var(--muted); font-size:14px; line-height:1.7; margin-top:10px; }
.cs-empty a,.cs-head a,.cs-head > button { color:var(--ink); text-decoration:underline; text-underline-offset:4px; text-decoration-color:var(--rule); }
.cs-nudge { display:flex; flex-wrap:wrap; align-items:baseline; justify-content:space-between; gap:8px 24px; margin-top:16px; padding:12px 16px; border:1px solid var(--rule); border-radius:8px; font-size:14px; }
.cs-nudge p { margin:0; }
.cs-nudge span { display:flex; flex-wrap:wrap; gap:6px 18px; }
.cs-nudge .cs-later { color:var(--muted); }
.cs-start { margin-top:20px; padding:20px 22px; background:#fff; border:1px solid var(--rule); border-radius:8px; }
.cs-start h2 { font-size:18px; font-weight:600; line-height:1.5; }
.cs-pick { display:flex; flex-wrap:wrap; gap:8px; margin-top:12px; }
.cs-pick button { font-size:14px; line-height:1.4; padding:7px 14px; border-radius:999px; border:1px solid var(--rule); background:#fff; color:var(--ink); min-height:36px; }
.cs-pick button:hover { border-color:var(--ink); }
.cs-pick button[aria-pressed=true] { background:var(--ink); border-color:var(--ink); color:#fff; }
.cs-stats { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); border-top:1px solid var(--ink); border-bottom:1px solid var(--rule); margin:22px 0 30px; }
.cs-stats.three { grid-template-columns:repeat(3,minmax(0,1fr)); }
.cs-stats button { text-align:left; padding:14px 16px 14px 0; display:block; min-width:0; }
.cs-stats button + button { padding-left:16px; border-left:1px solid var(--rule); }
.cs-stats b { display:block; font-size:30px; font-weight:500; line-height:1.2; font-variant-numeric:tabular-nums; }
.cs-stats span { font-size:13px; color:var(--muted); line-height:1.5; display:block; }
.cs-stats button:hover span { color:var(--ink); }
.cs-top { display:flex; align-items:baseline; justify-content:space-between; gap:12px; }
.cs-arrange { margin-top:14px; padding:14px 16px; border:1px solid var(--rule); border-radius:8px; }
.cs-arrange p { font-size:14px; color:var(--muted); }
.cs-arrange ul { list-style:none; padding:0; margin:10px 0 0; }
.cs-arrange li { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:8px 12px; padding:9px 0; border-top:1px solid var(--rule); }
.cs-arrange li b { font-size:15px; font-weight:600; }
.cs-arrange li.off b { color:var(--muted); font-weight:500; }
.cs-tools { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
.cs-seg { display:inline-flex; gap:2px; }
.cs-seg button,.cs-show { font-size:13px; line-height:1.3; min-height:32px; padding:5px 12px; border:1px solid var(--rule); color:var(--ink); }
.cs-seg button:first-child { border-radius:999px 0 0 999px; }
.cs-seg button:last-child { border-radius:0 999px 999px 0; }
.cs-seg button[aria-pressed=true],.cs-show[aria-pressed=true] { background:var(--ink); border-color:var(--ink); color:var(--bg); }
.cs-show { border-radius:999px; min-width:68px; }
.cs-mv { display:inline-flex; align-items:center; justify-content:center; width:32px; height:32px; border:1px solid var(--rule); border-radius:50%; color:var(--ink); }
.cs-mv:hover:not(:disabled),.cs-seg button:hover,.cs-show:hover { border-color:var(--ink); }
.cs-mv:disabled { opacity:.35; cursor:default; }
.cs-two { display:grid; grid-template-columns:minmax(0,1fr) 320px; gap:24px; align-items:start; }
.cs-two.one { grid-template-columns:minmax(0,1fr); }
.cs-col { min-width:0; }
.cs-col > section + section { margin-top:20px; }
/* 一块一个区：整圈细边框、小圆角，标题行不动，下面的列表在区内滚动。宽栏约四条，窄栏约五行 */
.cs-box { border:1px solid var(--rule); border-radius:8px; padding:14px 16px 4px; }
.cs-box .cs-head { margin-bottom:6px; }
.cs-box .cs-head h2 small { margin-left:10px; font-size:13px; font-weight:400; color:var(--muted); }
.cs-box .cs-tabs { margin:0 0 8px -6px; flex-wrap:wrap; }
.cs-scroll { max-height:236px; overflow-y:auto; margin-right:-10px; padding-right:10px; scrollbar-width:thin; }
.cs-col.left .cs-scroll,.cs-two.one .cs-scroll { max-height:404px; }
.cs-scroll:focus-visible { outline:2px solid var(--focus); outline-offset:2px; border-radius:4px; }
.cs-box .cs-rows li:first-child { border-top:0; }
.cs-box .cs-rows li:last-child { border-bottom:0; }
.cs-box .cs-empty { margin:4px 0 12px; }
.cs-inline .cs-pick { margin-top:0; }
.cs-head { display:flex; align-items:baseline; justify-content:space-between; gap:8px 16px; flex-wrap:wrap; margin-bottom:8px; }
.cs-head h2,.cs-block h2 { font-size:18px; font-weight:600; line-height:1.5; }
.cs-head a,.cs-head > button { font-size:13px; }
.cs-tabs { display:flex; gap:4px; }
.cs-tabs button { font-size:13px; padding:3px 11px; border-radius:999px; color:var(--muted); min-height:30px; }
.cs-tabs button[aria-pressed=true] { background:var(--ink); color:#fff; }
.cs-rows { list-style:none; padding:0; margin:0; }
.cs-rows li { border-top:1px solid var(--rule); padding:12px 0; }
.cs-rows li:last-child { border-bottom:1px solid var(--rule); }
.cs-rows a { font-weight:500; line-height:1.5; overflow-wrap:anywhere; }
.cs-rows a.en { font-family:var(--font-serif); font-weight:500; }
.cs-rows a:hover { text-decoration:underline; text-underline-offset:4px; }
.cs-sum { font-size:14px; color:var(--muted); line-height:1.6; margin-top:3px; }
.cs-rows .cs-meta { margin-top:4px; }
.cs-dl li { display:flex; justify-content:space-between; gap:12px; font-size:15px; padding:10px 0; }
.cs-dl b { font-weight:600; white-space:nowrap; font-variant-numeric:tabular-nums; }
.cs-saved li { display:flex; justify-content:space-between; align-items:baseline; gap:16px; }
.cs-saved button { flex:none; color:var(--muted); font-size:14px; }
.cs-saved button:hover { color:var(--ink); }
.cs-block { margin-top:28px; padding-top:18px; border-top:1px solid var(--rule); }
.cs-block h2 small { font-size:13px; font-weight:400; color:var(--muted); margin-left:10px; }
.cs-sub { margin-top:14px; }
.cs-sub h3 { font-size:13px; font-weight:600; color:var(--muted); }
.cs-sub .cs-pick { margin-top:8px; }
.cs-form .cs-check { display:flex; align-items:center; gap:10px; margin-top:22px; font-size:15px; }
.cs-check input { appearance:auto; accent-color:var(--ink); width:18px; height:18px; }
.cs-check small { color:var(--muted); font-size:13px; }
.cs-field { display:block; margin-top:18px; font-size:14px; }
.cs-field input { display:block; width:100%; box-sizing:border-box; border:1px solid var(--control); background:var(--bg); color:var(--ink); padding:8px 12px; margin-top:6px; min-height:44px; font-size:16px; border-radius:7px; appearance:auto; }
.cs-field input[readonly] { color:var(--muted); background:var(--surface); }
.cs-inline { display:flex; align-items:center; gap:12px; }
.cs-narrow { max-width:440px; }
.cs-points { display:flex; flex-wrap:wrap; gap:8px 44px; margin-top:12px; }
.cs-points p { min-width:96px; }
.cs-points b { display:block; font-size:30px; font-weight:500; line-height:1.2; font-variant-numeric:tabular-nums; }
.cs-points span { display:block; font-size:13px; color:var(--muted); line-height:1.5; }
.cs-purpose .cs-note { margin-top:6px; color:var(--ink); }
.cs-purpose .cs-link { margin-left:12px; color:var(--muted); }
.cs-purpose .cs-bare { margin-top:4px; font-size:13.5px; color:var(--muted); }
/* 深色：浅色下写死的白底、白字在近黑页面上看不见（12-29 站长在测试站看到）。浅色的样子不变，只补这几条。 */
:global(html.dark .account-home .cs-start) { background:var(--surface); }
:global(html.dark .account-home .cs-pick button) { background:var(--bg); }
:global(html.dark .account-home .cs-pick button[aria-pressed=true]) { background:var(--ink); border-color:var(--ink); color:var(--bg); }
:global(html.dark .account-home .cs-tabs button[aria-pressed=true]) { color:var(--bg); }
:global(html.dark .account-home .cs-bad) { color:#ffb1a1; }
.cs-link { color:var(--ink); text-decoration:underline; text-underline-offset:4px; text-decoration-color:var(--rule); font-size:inherit; }
/* 文字按钮只有一行字高，手机上不好点：加一圈看不见的点击区（12-29 全站检查） */
.cs-link,.cs-head > a,.cs-head > button { position:relative; }
.cs-link::after,.cs-head > a::after,.cs-head > button::after { content:''; position:absolute; inset:-9px -6px; }
.cs-save { display:flex; align-items:center; gap:14px; margin-top:28px; }
.cs-save .btn { min-height:42px; font-size:14px; }
.cs-save span { font-size:14px; color:var(--muted); }
.cs-out { margin-top:36px; padding-top:18px; border-top:1px solid var(--rule); }
.cs-out button { font-size:14px; color:var(--muted); text-decoration:underline; text-underline-offset:4px; }
.cs-scope { margin-top:44px; font-size:13px; line-height:1.65; color:var(--muted); }
@media (max-width:980px) { .cs-two { grid-template-columns:1fr; gap:20px; } }
@media (max-width:810px) {
  .cs { display:block; }
  .cs-nav { position:static; }
  .cs-who { border:0; padding-bottom:6px; margin:0; }
  .cs-nav nav { flex-direction:row; overflow-x:auto; gap:20px; border-bottom:1px solid var(--rule); margin:0 calc(var(--gutter, 0px) * -1) 20px; scrollbar-width:none; }
  .cs-nav nav button { flex:none; padding:10px 0; border-bottom:2px solid transparent; white-space:nowrap; }
  .cs-nav nav button[aria-current=page] { border-bottom-color:var(--ink); }
  .cs-nav nav button[aria-current=page]::after { display:none; }
  .cs-stats, .cs-stats.three { grid-template-columns:1fr 1fr; }
  .cs-stats button:nth-child(3) { padding-left:0; border-left:0; border-top:1px solid var(--rule); }
  .cs-stats button:nth-child(4) { border-top:1px solid var(--rule); }
  .cs-stats b { font-size:26px; }
  .cs-block h2 small { display:block; margin:2px 0 0; }
  .cs-box .cs-head h2 small { display:block; margin:0; }
  /* 手机上「调整版面」收紧：字小一号、按钮矮一点，尽量一块一行 */
  .cs-top .cs-link { font-size:14px; }
  .cs-arrange { padding:10px 12px; }
  .cs-arrange p { font-size:13px; line-height:1.6; }
  .cs-arrange li { padding:7px 0; gap:6px 8px; }
  .cs-arrange li b { font-size:14px; }
  .cs-tools { gap:6px; }
  .cs-seg button,.cs-show { font-size:12px; min-height:30px; padding:4px 9px; }
  .cs-show { min-width:56px; }
  .cs-mv { width:30px; height:30px; }
}
</style>
