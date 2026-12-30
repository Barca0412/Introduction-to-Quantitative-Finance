<script setup>
// /library/session?m=<conference>-<year>[&s=<session id>]: one session of a conference meeting
// (time, chair, every paper with its authors, presenter, discussants and our Chinese summary), or
// with no session the meeting's sessions day by day. The data is
// /library-data/sessions/<conference>-<year>.json, written by gen_library.mjs from
// data/conferences/sessions.json (scripts/conferences/site_data.py).
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { withBase } from 'vitepress'
import { useI18n } from '../../i18n/index.js'
import { orgZh } from '../../orgNames.mjs'
import { orgIn } from './journalPaper.mjs'
import './catalog.css'
import LoginCut from '../auth/LoginCut.vue'
import { afterElement, screensFromTop } from '../auth/cut.mjs'

const { t, link, isZh, code } = useI18n()
// 登录墙样稿（用户 12-27 定）：和会议论文一样，往下 1.5 屏要登录，切在一篇论文前面
const root = ref(null)
const sessionCut = () => screensFromTop(root.value, 1.5, '.cs-paper')
const meetingId = ref('')
const sid = ref('')
const meeting = ref(null)
const state = ref('loading') // loading | ready | missing

const confName = computed(() => (meeting.value ? (isZh.value ? meeting.value.name : meeting.value.name_en) : ''))
const sessions = computed(() => meeting.value?.sessions || [])
const index = computed(() => sessions.value.findIndex((s) => String(s.id) === sid.value))
const session = computed(() => (index.value >= 0 ? sessions.value[index.value] : null))
const prev = computed(() => (index.value > 0 ? sessions.value[index.value - 1] : null))
const next = computed(() => (index.value >= 0 && index.value < sessions.value.length - 1 ? sessions.value[index.value + 1] : null))
const days = computed(() => {
  const out = []
  for (const s of sessions.value) {
    const last = out.at(-1)
    if (last && last.d === s.d) last.rows.push(s)
    else out.push({ d: s.d, rows: [s] })
  }
  return out
})

const zhText = (s) => /[㐀-鿿]/.test(s || '')
// 英文页：中文题目和场次名用英文（te、ne，scripts/conferences/titles.py），题目下面留中文原题
const title = (p) => (isZh.value ? p.tz || p.t : p.te || p.t)
const original = (p) => (title(p) !== p.t ? p.t : '')
const nameOf = (s) => (isZh.value ? s.n : s.ne || s.n) || t('resources.csUnnamed')
// 单位有中文名时写在单位后面，用逗号隔开，免得括号套括号（12-28）
const person = (r) => (r[1] ? `${r[0]}（${r[1]}${orgZh(r[1]) ? `，${orgZh(r[1])}` : ''}）` : r[0])
// 英文页：中文名单上的姓名、单位用英文（meeting.en，scripts/conferences/people.py）；没有英文写法的单位不写
const personEn = (r) => {
  const org = orgIn(r[1], meeting.value?.en, code.value)
  return `${meeting.value?.en?.[r[0]] || r[0]}${org ? ` (${org})` : ''}`
}
const who = (r) => (isZh.value ? person(r) : personEn(r))
const people = (rows) => rows.map(who).join(isZh.value ? '；' : '; ')
const dayName = (d) => {
  const [y, m, dd] = d.split('-').map(Number)
  return isZh.value ? `${y} 年 ${m} 月 ${dd} 日` : new Date(Date.UTC(y, m - 1, dd)).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
}
const href = (s) => `${link('/library/session')}?m=${encodeURIComponent(meetingId.value)}${s ? `&s=${encodeURIComponent(s.id)}` : ''}`
const back = computed(() => link('/library/conferences'))

function readAddress() {
  const q = new URLSearchParams(location.search)
  return { m: q.get('m') || '', s: q.get('s') || '' }
}

async function load() {
  const { m, s } = readAddress()
  sid.value = s
  if (m === meetingId.value && meeting.value) return
  meetingId.value = m
  state.value = 'loading'
  if (!/^[a-z]+-\d{4}$/.test(m)) { state.value = 'missing'; return }
  try {
    const r = await fetch(withBase(`/library-data/sessions/${m}.json`))
    if (!r.ok) throw new Error(String(r.status))
    meeting.value = await r.json()
    state.value = 'ready'
  } catch {
    meeting.value = null
    state.value = 'missing'
  }
}

// Moving between sessions of one meeting changes only the address: no new page, no new download.
function go(event, s) {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.button) return
  event.preventDefault()
  history.pushState(null, '', href(s))
  sid.value = s ? String(s.id) : ''
  window.scrollTo({ top: 0 })
}
const onPop = () => { load() }
onMounted(() => { load(); window.addEventListener('popstate', onPop) })
onBeforeUnmount(() => window.removeEventListener('popstate', onPop))
</script>

<template>
  <div ref="root" class="content-view cs">
    <LoginCut :target="root" :cut="sessionCut" :title="t('auth.cutSessionTitle')" :lead="t('auth.cutSessionLead')" />
    <nav class="cs-crumbs" :aria-label="t('resources.csCrumbs')">
      <a :href="back">{{ t('resources.csBack') }}</a>
      <template v-if="meeting">
        <span aria-hidden="true">/</span>
        <a :href="href(null)" @click="go($event, null)">{{ confName }} {{ meeting.year }}</a>
      </template>
    </nav>

    <p v-if="state === 'loading'" class="cd-note">{{ t('resources.cfListLoading') }}</p>
    <p v-else-if="state === 'missing'" class="cd-note">{{ t('resources.csMissing') }}</p>

    <template v-else-if="session">
      <header class="cs-head">
        <p class="cs-kicker">{{ confName }} {{ meeting.year }} · {{ t('resources.csSessionOf', { i: index + 1, n: sessions.length }) }}</p>
        <h1 :lang="zhText(nameOf(session)) ? 'zh' : undefined">{{ nameOf(session) }}</h1>
        <dl class="cs-meta">
          <div><dt>{{ t('resources.csWhen') }}</dt><dd>{{ dayName(session.d) }}<template v-if="session.tm"> · <span class="num">{{ session.tm }}</span></template></dd></div>
          <div v-if="session.ch.length"><dt>{{ t('resources.csChair') }}</dt><dd>{{ people(session.ch) }}</dd></div>
          <div v-if="session.ds.length"><dt>{{ t('resources.csDiscussants') }}</dt><dd>{{ people(session.ds) }}</dd></div>
          <div><dt>{{ t('resources.cdPapers') }}</dt><dd class="num">{{ session.p.length }}</dd></div>
        </dl>
      </header>

      <ol class="cs-papers">
        <li v-for="(p, i) in session.p" :key="i" class="cs-paper">
          <span class="cs-n num">{{ i + 1 }}</span>
          <div class="cs-body">
            <span v-if="p.ai" class="ol-tags"><span class="ol-ai">AI</span></span>
            <a v-if="p.u" class="rc-title" :href="p.u" target="_blank" rel="noopener" :lang="zhText(title(p)) ? 'zh' : 'en'">{{ title(p) }}</a>
            <span v-else class="rc-title" :lang="zhText(title(p)) ? 'zh' : 'en'">{{ title(p) }}</span>
            <span v-if="original(p)" class="ol-orig" :lang="zhText(p.t) ? 'zh' : 'en'">{{ original(p) }}</span>
            <p v-if="isZh && p.z" class="cs-zh">{{ p.z }}</p>
            <dl class="cs-people">
              <div v-if="p.a.length"><dt>{{ t('resources.csAuthors') }}</dt><dd>{{ people(p.a) }}</dd></div>
              <div v-if="p.pr"><dt>{{ t('resources.csPresenter') }}</dt><dd>{{ who(p.pr) }}</dd></div>
              <div v-if="p.ds && p.ds.length"><dt>{{ t('resources.csDiscussant') }}</dt><dd>{{ people(p.ds) }}</dd></div>
            </dl>
          </div>
          <a v-if="p.u" class="rc-pdf cs-link" :href="p.u" target="_blank" rel="noopener" :aria-label="`${t('resources.olOriginal')}: ${title(p)}`">{{ t('resources.olOriginal') }}</a>
        </li>
      </ol>
      <p v-if="session.su" class="cd-note">{{ t('resources.csStream') }} <a :href="session.su" target="_blank" rel="noopener">{{ t('resources.csStreamLink') }}</a></p>
      <p v-else-if="meeting.shared.length" class="cd-note">{{ t('resources.csBook') }} <a :href="meeting.shared[0]" target="_blank" rel="noopener">{{ t('resources.csBookLink') }}</a></p>

      <nav class="cs-pager" :aria-label="t('resources.csPager')">
        <a v-if="prev" :href="href(prev)" @click="go($event, prev)"><small>← {{ t('resources.csPrev') }}</small><span>{{ nameOf(prev) }}</span></a><span v-else></span>
        <a v-if="next" :href="href(next)" class="next" @click="go($event, next)"><small>{{ t('resources.csNext') }} →</small><span>{{ nameOf(next) }}</span></a>
      </nav>
    </template>

    <section v-if="state === 'ready'" class="cs-all">
      <h2 v-if="session">{{ t('resources.csAll', { name: confName, y: meeting.year, n: sessions.length }) }}</h2>
      <h1 v-else>{{ t('resources.csAll', { name: confName, y: meeting.year, n: sessions.length }) }}</h1>
      <p v-if="!session && sid" class="cd-note">{{ t('resources.csNoSession') }}</p>
      <section v-for="g in days" :key="g.d" class="cs-day">
        <h3>{{ dayName(g.d) }}</h3>
        <ol>
          <li v-for="s in g.rows" :key="s.id" :class="{ on: session && s.id === session.id }">
            <a :href="href(s)" @click="go($event, s)">
              <span class="cs-t num">{{ s.tm || '' }}</span>
              <span class="cs-sn">{{ nameOf(s) }}</span>
              <span class="cs-c num">{{ t('resources.cdSessionPapers', { n: s.p.length }) }}<span v-if="s.p.some((p) => p.ai)" class="ol-ai">AI</span></span>
            </a>
          </li>
        </ol>
      </section>
    </section>
  </div>
</template>

<style>
.content-view.cs { max-inline-size: calc(920px + 2 * var(--margin)); margin-inline: auto; padding-block: 28px 64px; padding-inline: var(--margin); }
.content-view .cs-crumbs { display: flex; flex-wrap: wrap; gap: 8px; font-size: 0.875rem; color: var(--muted); }
.content-view .cs-crumbs a { color: var(--ink); text-decoration: underline; text-underline-offset: 3px; text-decoration-color: var(--control); }
.content-view .cs-head { margin-block: 20px 8px; }
.content-view .cs-kicker { margin: 0; color: var(--muted); font-size: 0.875rem; }
.content-view .cs-head h1, .content-view .cs-all > h1 { margin: 6px 0 14px; font-size: 1.6rem; line-height: 1.3; letter-spacing: 0; border: 0; padding: 0; }
.content-view .cs-meta, .content-view .cs-people { display: grid; gap: 6px; margin: 0; }
.content-view .cs-meta div, .content-view .cs-people div { display: grid; grid-template-columns: 5.5em 1fr; gap: 10px; }
.content-view .cs-meta dt, .content-view .cs-people dt { color: var(--muted); font-size: 0.8125rem; }
.content-view .cs-meta dd, .content-view .cs-people dd { margin: 0; font-size: 0.875rem; line-height: 1.5; }
.content-view .cs-papers { list-style: none; margin: 18px 0 0; padding: 0; }
.content-view .cs-paper { display: grid; grid-template-columns: 28px 1fr auto; gap: 12px; padding-block: 18px; border-block-start: 1px solid var(--control); }
.content-view .cs-n { color: var(--muted); font-size: 0.875rem; padding-block-start: 2px; }
.content-view .cs-body { display: grid; gap: 6px; min-inline-size: 0; }
.content-view .cs-zh { margin: 2px 0; font-size: 0.875rem; line-height: 1.6; }
.content-view .cs-people { margin-block-start: 4px; }
.content-view .cs-link { align-self: start; white-space: nowrap; font-size: 0.8125rem; }
.content-view .cs-pager { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-block: 24px 8px; }
.content-view .cs-pager a { display: grid; gap: 4px; padding: 12px 14px; border: 1px solid var(--control); border-radius: 8px; color: var(--ink); font-size: 0.875rem; }
.content-view .cs-pager a.next { text-align: end; }
.content-view .cs-pager a:hover { border-color: var(--ink); }
.content-view .cs-pager small { color: var(--muted); }
.content-view .cs-all { margin-block-start: 36px; }
.content-view .cs-all > h2 { font-size: 1.15rem; margin: 0 0 8px; border: 0; padding: 0; }
.content-view .cs-day h3 { font-size: 0.9375rem; margin: 18px 0 6px; color: var(--muted); font-weight: 600; }
.content-view .cs-day ol { list-style: none; margin: 0; padding: 0; }
.content-view .cs-day li a { display: grid; grid-template-columns: 9.5em 1fr auto; gap: 12px; align-items: baseline; padding: 9px 8px; border-block-start: 1px solid var(--control); color: var(--ink); font-size: 0.875rem; }
.content-view .cs-day li a:hover, .content-view .cs-day li.on a { background: color-mix(in srgb, var(--accent) 22%, transparent); border-radius: 6px; }
.content-view .cs-t, .content-view .cs-c { color: var(--muted); font-size: 0.8125rem; }
.content-view .cs-c { display: inline-flex; gap: 6px; align-items: center; white-space: nowrap; }
.content-view .cs-c .ol-ai { padding: 1px 6px; border-radius: 999px; background: var(--accent); color: var(--accent-ink); font-weight: 700; font-size: 0.6875rem; }
@media (max-width: 640px) {
  .content-view.cs { padding-block: 16px 48px; }
  .content-view .cs-head h1, .content-view .cs-all > h1 { font-size: 1.3rem; }
  .content-view .cs-paper { grid-template-columns: 22px 1fr; }
  .content-view .cs-link { grid-column: 2; justify-self: start; }
  .content-view .cs-day li a { grid-template-columns: 1fr auto; }
  .content-view .cs-t { grid-column: 1 / -1; }
  .content-view .cs-pager { grid-template-columns: 1fr; }
}
</style>
