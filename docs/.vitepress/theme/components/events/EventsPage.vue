<script setup>
// 会议、征稿与竞赛（/events/、/en/events/）。版式参照 AI Pulse 的峰会页：标题与说明，
// 领域 / 类型 / 节点筛选，「一年看全」（12-23 起放在最前：近三个月逐条展开、带倒计时和北京时间，之后九个月是小块），
// 「全部日程」按月折叠，右侧栏是订阅日历、时区说明和纠错（手机上移到页尾）。数据在 data/events/events.json，构建时读入（events.data.js），
// 页面不靠 JavaScript 也完整；浏览器里把时间换成当前时间，倒计时每分钟更新。
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { withBase } from 'vitepress'
import { useI18n } from '../../i18n/index.js'
import { data } from '../../events.data.js'
import {
  fields, types, moments, stages, stageOf, statuses, timeline, display, zoneLabel,
  startDay, upcoming, beijingDate, ongoing, countdown, monthsFrom, eventSource, calendarPath,
} from './events.mjs'
import './events.css'
import LoginCut from '../auth/LoginCut.vue'
import { auth, requireLogin, signedIn, gateLink } from '../../auth.js'
import { track } from '../../analytics.js'
import { afterElement } from '../auth/cut.mjs'

const { t, link, code, fmt } = useI18n()
// 登录墙样稿（用户 12-27 定）：「一年看全」只放近三个月，之后九个月和下面的全部活动要登录
const root = ref(null)
const yearCut = () => afterElement(root.value, root.value?.querySelector('.ev-near'), 8)
const L = computed(() => (code.value === 'zh' ? 0 : 1))
const name = (pair) => pair[L.value]

const nodes = data.rows.length ? timeline(data) : []
const now = ref(data.builtAt)
let timer
onMounted(() => {
  now.value = Date.now()
  timer = setInterval(() => { now.value = Date.now() }, 60000)
})
onUnmounted(() => clearInterval(timer))

// ---- 筛选 ---------------------------------------------------------------------------------------
const f = ref({ field: '', type: '', stage: '' })
const fits = (e, stage, skip) => (skip === 'field' || !f.value.field || e.field === f.value.field) &&
  (skip === 'type' || !f.value.type || e.type === f.value.type) &&
  (skip === 'stage' || !f.value.stage || stage === f.value.stage)
const shown = computed(() => nodes.filter((r) => fits(r.event, stageOf(r.kind))))
const groups = [['field', fields], ['type', types], ['stage', stages]]
// 每个选项旁边的数字：按另外两项筛选后，还剩多少个节点
const count = (key, value) => nodes.filter((r) => fits(r.event, stageOf(r.kind), key) &&
  (key === 'stage' ? stageOf(r.kind) === value : r.event[key] === value)).length
// 12-28 用户定：筛选、复制订阅地址、下载日历都要登录
const toggle = (key, value) => requireLogin('eventsFilter', () => { f.value = { ...f.value, [key]: f.value[key] === value ? '' : value } })
const pickAll = (key) => requireLogin('eventsFilter', () => { f.value = { ...f.value, [key]: '' } })
const filtered = computed(() => Boolean(f.value.field || f.value.type || f.value.stage))
const clear = () => requireLogin('eventsFilter', () => { f.value = { field: '', type: '', stage: '' } })

// ---- 头部的数字 ------------------------------------------------------------------------------------
const eventCount = data.rows.length
const officialCount = nodes.filter((r) => r.status === 'official').length
const estimateCount = nodes.length - officialCount

// ---- 日期的写法 ----------------------------------------------------------------------------------
const monthName = (m) => (L.value ? new Intl.DateTimeFormat('en-GB', { month: 'long', timeZone: 'UTC' }).format(new Date(`2000-${String(m).padStart(2, '0')}-01T00:00:00Z`)) : `${m} 月`)
const dayText = (date) => fmt.monthDay(date)
const timeOf = (when) => (when.includes('T') ? when.slice(11, 16) : '')
// 日期栏：官方日期写到日（带时刻的写官网原文时刻），按往年预计只写月份
function dateText(r) {
  if (r.status === 'estimate') { const m = Number(r.when.slice(5, 7)); return t('events.estimateDate', { m, month: monthName(m) }) }
  const first = dayText(r.when.slice(0, 10))
  if (r.end > r.start && r.endLabel.slice(0, 10) !== r.when.slice(0, 10)) return `${first} – ${dayText(r.endLabel.slice(0, 10))}`
  return r.when.includes('T') ? `${first} ${timeOf(r.when)}` : first
}
// 官网时区与北京时间
const officialTime = (r) => `${display(r.when, r.zone)} ${zoneLabel(r.when, r.zone, L.value)}`
const beijingTime = (r) => display(r.when, r.zone, true)
const place = (e) => e.location || t('events.placeUnconfirmed')
const title = (e) => name(e.title)
const short = (e) => e.short || name(e.title)

// ---- 一年看全 ------------------------------------------------------------------------------------
const SHOWN = 6
// 从本月起的十二个月；本月剩下的日子里已经没有日程（月底常见）时，从下个月起算
const months = computed(() => {
  const all = monthsFrom(now.value, 13)
  const left = shown.value.some((r) => startDay(r).slice(0, 7) === all[0] && upcoming(r, now.value))
  return left ? all.slice(0, 12) : all.slice(1)
})
const year = computed(() => months.value.map((m, i) => {
  const items = shown.value.filter((r) => startDay(r).slice(0, 7) === m)
  const label = L.value
    ? new Intl.DateTimeFormat('en-GB', { month: 'short', ...(i === 0 || m.endsWith('-01') ? { year: 'numeric' } : {}), timeZone: 'UTC' }).format(new Date(m + '-01T00:00:00Z'))
    : (i === 0 || m.endsWith('-01') ? `${m.slice(0, 4)} 年 ` : '') + `${Number(m.slice(5))} 月`
  return { m, label, all: items, items: items.slice(0, SHOWN), more: Math.max(0, items.length - SHOWN), moreHref: items.length > SHOWN ? anchor(items[SHOWN]) : '' }
}))
// 近三个月：每个月一栏，逐条写日期、倒计时、名称和节点；之后九个月沿用小块
const NEAR = 3
const NEAR_SHOWN = 6
const expanded = ref({})
const locked = computed(() => auth.ready && !signedIn.value)
function openEvent(event) {
  if (!locked.value) return
  event.preventDefault()
  requireLogin('events')
}
// 近三个月只列还没过去的（已经过去的在「全部日程」最下面的「已经过去」里）
const near = computed(() => year.value.slice(0, NEAR).map((col) => {
  const live = col.all.filter((r) => upcoming(r, now.value))
  const rows = live.map((r) => ({ r, c: r.status === 'official' ? countdown(r, now.value) : null }))
  return { ...col, count: rows.length, groups: [rows.slice(0, NEAR_SHOWN), rows.slice(NEAR_SHOWN)] }
}))
const later = computed(() => year.value.slice(NEAR))
// 倒计时的一句话：正在举办、今天、还有几天（带时刻的到小时）
function leftText(c) {
  if (c.ongoing) return t('events.ongoing')
  if (c.days === 0 && !c.timed) return t('events.today')
  return c.timed ? t('events.nearLeftHours', { d: c.days, h: c.hours }) : t('events.nearLeft', { d: c.days })
}
const stageShort = (r) => name(stages[stageOf(r.kind)])

// ---- 全部日程 ------------------------------------------------------------------------------------
const monthTitle = (m) => (L.value
  ? new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(m + '-01T00:00:00Z'))
  : `${m.slice(0, 4)} 年 ${Number(m.slice(5))} 月`)
const byMonth = computed(() => {
  const out = new Map()
  for (const r of shown.value) {
    if (!upcoming(r, now.value) && !ongoing(r, now.value)) continue
    const m = groupOf(r)
    if (!out.has(m)) out.set(m, [])
    out.get(m).push(r)
  }
  return [...out].map(([m, rows]) => ({ m, title: monthTitle(m), rows }))
})
// 节点在「全部日程」里的位置：还没过去的按月（正在举办的归到本月），过去了的在「已经过去」
function groupOf(r) {
  const today = beijingDate(now.value)
  return (startDay(r) < today ? today : startDay(r)).slice(0, 7)
}
const anchor = (r) => (upcoming(r, now.value) ? `#ev-${groupOf(r)}` : '#ev-past')
const past = computed(() => shown.value.filter((r) => !upcoming(r, now.value)).reverse())
const pending = computed(() => data.rows.flatMap((e) => (e.pending || []).map((p) => ({ e, p })))
  .filter(({ e, p }) => fits(e, stageOf(p.kind))))

// ---- 订阅日历 --------------------------------------------------------------------------------------
const ics = computed(() => withBase(calendarPath(code.value)))
const copied = ref(false)
async function copyIcs() {
  if (!signedIn.value) return requireLogin('eventsCalendar', copyIcs)
  const url = new URL(ics.value, location.href).href.replace(/^https?:/, 'webcal:')
  track('calendar-subscribe', { how: 'copy' })
  try { await navigator.clipboard.writeText(url); copied.value = true; setTimeout(() => { copied.value = false }, 2500) } catch { window.prompt(t('events.railCalCopy'), url) }
}
const checkedText = (date) => t('events.checked', { date })
</script>

<template>
  <div ref="root" class="page events">
    <LoginCut :target="root" :cut="yearCut" :title="t('auth.cutEventsTitle')" :lead="t('auth.cutEventsLead')" />

    <div class="ev-layout">
      <div class="ev-main">
        <header class="ev-head">
          <h1>{{ t('events.title') }}</h1>
          <p class="ev-lead m-long">{{ t('events.lead') }}</p>
          <p class="ev-lead m-short">{{ t('events.leadShort') }}</p>
          <dl class="ev-stats">
            <div><dt>{{ t('events.statEvents') }}</dt><dd><b>{{ eventCount }}</b> {{ t('events.statEventsUnit') }}</dd></div>
            <div><dt>{{ t('events.statOfficial') }}</dt><dd><b>{{ officialCount }}</b> {{ t('events.statNodes') }}</dd></div>
            <div><dt>{{ t('events.statEstimate') }}</dt><dd><b>{{ estimateCount }}</b> {{ t('events.statNodes') }}</dd></div>
            <div v-if="data.checked"><dt>{{ t('events.statChecked') }}</dt><dd><b>{{ data.checked }}</b></dd></div>
          </dl>
        </header>

        <div class="ev-filters" role="group" :aria-label="t('events.filterLabel')">
          <div v-for="[key, table] in groups" :key="key" class="ev-filter">
            <span class="ev-filter-name">{{ t(`events.filter${key[0].toUpperCase() + key.slice(1)}`) }}</span>
            <button type="button" :aria-pressed="!f[key]" @click="pickAll(key)">{{ t('events.all') }}</button>
            <button v-for="(label, value) in table" :key="value" type="button" :data-field="key === 'field' ? value : undefined" :aria-pressed="f[key] === value" @click="toggle(key, value)">
              <i v-if="key === 'field'" aria-hidden="true"></i>{{ name(label) }}<small>{{ count(key, value) }}</small>
            </button>
          </div>
          <button v-if="filtered" type="button" class="ev-clear" @click="clear">{{ t('events.clear') }}</button>
        </div>

        <!-- 一年看全：近三个月逐条展开，之后九个月是小块 -->
        <section class="ev-block ev-block-year" aria-labelledby="ev-year">
          <div class="ev-block-head"><h2 id="ev-year">{{ t('events.yearTitle') }}</h2><p>{{ t('events.yearLead') }}</p></div>
          <div class="ev-near">
            <section v-for="(col, i) in near" :key="col.m" :id="locked ? 'ev-' + col.m : undefined" class="ev-near-m" :class="{ now: i === 0 }" :aria-label="col.label">
              <h3>{{ col.label }}<small>{{ t('events.nodeCount', { n: col.count }) }}</small></h3>
              <p v-if="!col.count" class="ev-near-empty">{{ t('events.nearEmpty') }}</p>
              <template v-for="(rows, group) in col.groups" :key="group">
                <button v-if="group && rows.length" class="ev-pip-more" type="button" :aria-expanded="!!expanded[col.m]"
                  :aria-controls="'more-' + col.m" @click="expanded[col.m] = !expanded[col.m]">
                  {{ expanded[col.m] ? t('events.collapse') : t('events.yearMore', { n: rows.length }) }}
                </button>
                <ol v-if="rows.length" v-show="!group || expanded[col.m]" :id="group ? 'more-' + col.m : undefined" :start="group ? NEAR_SHOWN + 1 : 1">
                  <li v-for="{ r, c } in rows" :key="r.id" :data-field="r.event.field" :class="{ est: r.status === 'estimate' }">
                    <a :href="anchor(r)" :class="{ 'vp-raw': locked }" @click="openEvent">
                      <span class="ev-near-when"><span>{{ dateText(r) }}</span>
                        <b v-if="c" class="ev-near-left" :class="{ hot: c.ongoing || c.days < 7 }">{{ leftText(c) }}</b>
                        <em v-else>{{ name(statuses.estimate) }}</em>
                      </span>
                      <span class="ev-near-t">{{ title(r.event) }}</span>
                      <span class="ev-near-k"><i aria-hidden="true"></i>{{ name(moments[r.kind]) }}<template v-if="r.when.includes('T') && r.status === 'official'"> · {{ t('events.beijing') }} {{ beijingTime(r) }}</template></span>
                    </a>
                  </li>
                </ol>
              </template>
            </section>
          </div>
          <h3 class="ev-later-h">{{ t('events.laterTitle') }}</h3>
          <div class="ev-year is-later" role="list" :inert="locked || undefined">
            <div v-for="col in later" :key="col.m" role="listitem">
              <span class="ev-year-m">{{ col.label }}</span>
              <a v-for="r in col.items" :key="r.id" class="ev-pip" :class="{ est: r.status === 'estimate', past: !upcoming(r, now) }" :data-field="r.event.field" :href="anchor(r)" :title="`${title(r.event)} · ${name(moments[r.kind])} · ${dateText(r)} · ${name(statuses[r.status])}`">{{ short(r.event) }} <span>{{ stageShort(r) }}</span></a>
              <a v-if="col.more" class="ev-pip-more" :href="col.moreHref">{{ t('events.yearMore', { n: col.more }) }}</a>
            </div>
          </div>
          <ul class="ev-legend">
            <li><i class="fill" aria-hidden="true"></i>{{ t('events.legendOfficial') }}</li>
            <li><i class="line" aria-hidden="true"></i>{{ t('events.legendEstimate') }}</li>
            <li v-for="(label, value) in fields" :key="value" :data-field="value"><i class="dot" aria-hidden="true"></i>{{ name(label) }}</li>
          </ul>
        </section>

        <!-- 全部日程 -->
        <section class="ev-block" aria-labelledby="ev-all" :inert="locked || undefined">
          <div class="ev-block-head"><h2 id="ev-all">{{ t('events.allTitle') }}</h2><p>{{ t('events.allLead') }}</p></div>
          <p v-if="!byMonth.length && !pending.length && !past.length" class="ev-empty">{{ t('events.empty') }}</p>
          <details v-for="(g, i) in byMonth" :id="locked ? undefined : `ev-${g.m}`" :key="g.m" class="ev-month" :open="i < 2">
            <summary><b>{{ g.title }}</b><span>{{ t('events.nodeCount', { n: g.rows.length }) }}</span></summary>
            <ul class="ev-list">
              <li v-for="r in g.rows" :key="r.id" :data-field="r.event.field">
                <span class="ev-date">{{ dateText(r) }}</span>
                <div class="ev-row-body">
                  <p class="ev-row-title"><b>{{ title(r.event) }}</b><span v-if="r.event.parent" class="ev-parent">{{ r.event.parent }}</span></p>
                  <p class="ev-row-meta">{{ name(moments[r.kind]) }} · {{ place(r.event) }} · {{ name(fields[r.event.field]) }} · {{ name(types[r.event.type]) }}</p>
                  <p v-if="r.when.includes('T') && r.status === 'official'" class="ev-row-meta">{{ t('events.official') }} {{ officialTime(r) }} · {{ t('events.beijing') }} {{ beijingTime(r) }}</p>
                  <p v-if="r.note" class="ev-row-meta">{{ name(r.note) }}</p>
                  <p class="ev-row-src">
                    <template v-if="r.status === 'estimate'"><a :href="r.basis" target="_blank" rel="noopener">{{ t('events.basisLink') }}</a> · </template>
                    <a :href="r.status === 'estimate' ? r.event.source : eventSource(r)" target="_blank" rel="noopener">{{ t('events.sourceLink') }}</a> · {{ checkedText(r.event.checked) }}
                  </p>
                </div>
                <span class="ev-tag" :class="r.status">{{ name(statuses[r.status]) }}</span>
              </li>
            </ul>
          </details>
          <details v-if="pending.length" id="ev-pending" class="ev-month">
            <summary><b>{{ t('events.pendingTitle') }}</b><span>{{ t('events.nodeCount', { n: pending.length }) }}</span></summary>
            <p class="ev-month-lead">{{ t('events.pendingLead') }}</p>
            <ul class="ev-list">
              <li v-for="{ e, p } in pending" :key="e.id + p.kind" :data-field="e.field">
                <span class="ev-date">{{ t('events.unconfirmed') }}</span>
                <div class="ev-row-body">
                  <p class="ev-row-title"><b>{{ title(e) }}</b><span v-if="e.parent" class="ev-parent">{{ e.parent }}</span></p>
                  <p class="ev-row-meta">{{ name(moments[p.kind]) }} · {{ place(e) }} · {{ name(fields[e.field]) }} · {{ name(types[e.type]) }}</p>
                  <p v-if="p.note" class="ev-row-meta">{{ name(p.note) }}</p>
                  <p class="ev-row-src"><a :href="e.source" target="_blank" rel="noopener">{{ t('events.sourceLink') }}</a> · {{ checkedText(e.checked) }}</p>
                </div>
                <span class="ev-tag pending">{{ t('events.unconfirmed') }}</span>
              </li>
            </ul>
          </details>
          <details v-if="past.length" id="ev-past" class="ev-month is-past">
            <summary><b>{{ t('events.pastTitle') }}</b><span>{{ t('events.nodeCount', { n: past.length }) }}</span></summary>
            <ul class="ev-list">
              <li v-for="r in past" :key="r.id" :data-field="r.event.field">
                <span class="ev-date">{{ dateText(r) }}</span>
                <div class="ev-row-body">
                  <p class="ev-row-title"><b>{{ title(r.event) }}</b><span v-if="r.event.parent" class="ev-parent">{{ r.event.parent }}</span></p>
                  <p class="ev-row-meta">{{ name(moments[r.kind]) }} · {{ place(r.event) }} · {{ name(fields[r.event.field]) }} · {{ name(types[r.event.type]) }}</p>
                  <p class="ev-row-src"><a :href="eventSource(r)" target="_blank" rel="noopener">{{ t('events.sourceLink') }}</a> · {{ checkedText(r.event.checked) }}</p>
                </div>
                <span class="ev-tag" :class="r.status">{{ name(statuses[r.status]) }}</span>
              </li>
            </ul>
          </details>
        </section>
      </div>

      <aside class="ev-rail" :aria-label="t('events.railCalTitle')">
        <section class="ev-box is-ink">
          <h2>{{ t('events.railCalTitle') }}</h2>
          <p>{{ t('events.railCal') }}</p>
          <div class="ev-cal-actions">
            <button type="button" class="ev-btn accent" @click="copyIcs">{{ copied ? t('events.railCalCopied') : t('events.railCalCopy') }}</button>
            <a class="ev-btn" :href="ics" download @click="gateLink('eventsCalendar', $event)">{{ t('events.railCalDownload') }}</a>
          </div>
        </section>
        <section class="ev-box">
          <h2>{{ t('events.railZoneTitle') }}</h2>
          <p>{{ t('events.railZone') }}</p>
        </section>
        <section class="ev-box">
          <h2>{{ t('events.railFixTitle') }}</h2>
          <p>{{ t('events.railFix') }} <a :href="link('/contact')">{{ t('events.railFixLink') }}</a></p>
        </section>
      </aside>
    </div>
  </div>
</template>
