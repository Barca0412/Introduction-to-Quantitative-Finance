<script setup>
// 研报库 → 金融学会议 → 看板: what the AFA annual meeting presented over ten years
// (data/conferences/dashboard.json, counted by scripts/conferences/site_data.py).
//   1 numbers of the chosen meeting      5 schools with most papers (Chinese ones marked)
//   2 AI papers' share, year by year     6 papers with authors from Chinese schools
//   3 research areas vs the year before  7 sessions, AI-heavy ones first
//   4 methods                            8 where the numbers come from
// Areas, methods and the AI mark come from the language model; schools from the program.
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from '../../i18n/index.js'

const props = defineProps({ dash: { type: Object, required: true } })
const { t, isZh } = useI18n()
const years = props.dash.years
const year = ref(years.at(-1))
const by = (y) => props.dash.byYear[String(y)]
const cur = computed(() => by(year.value))
// Areas, methods and the AI mark need the model's tags: hide those parts until a meeting has some.
const tagged = computed(() => cur.value.described > 0)
const anyTagged = years.some((y) => by(y).described > 0)
const prev = computed(() => by(year.value - 1))
const name = computed(() => (isZh.value ? props.dash.name : props.dash.name_en))
const pct = (n, d) => (d ? Math.round((1000 * n) / d) / 10 : 0)
const aiShare = (b) => pct(b.ai, b.described)
const aiBars = computed(() => years.map((y) => ({ y, v: aiShare(by(y)), n: by(y).ai, d: by(y).described })))
const aiMax = computed(() => Math.max(5, ...aiBars.value.map((b) => b.v)))

const domainName = (id) => props.dash.domains.find((d) => d.id === id)?.zh || id
const areas = computed(() => {
  const b = cur.value, p = prev.value
  const total = Object.values(b.domains).reduce((n, v) => n + v, 0)
  const ptotal = p ? Object.values(p.domains).reduce((n, v) => n + v, 0) : 0
  return Object.entries(b.domains).map(([id, n]) => {
    const share = pct(n, total)
    const before = p && ptotal ? pct(p.domains[id] || 0, ptotal) : null
    return { id, n, share, change: before === null ? null : Math.round((share - before) * 10) / 10 }
  }).sort((a, b) => b.n - a.n)
})
const areaMax = computed(() => Math.max(1, ...areas.value.map((a) => a.n)))
const movers = computed(() => {
  const withChange = areas.value.filter((a) => a.change !== null)
  return { up: [...withChange].sort((a, b) => b.change - a.change).slice(0, 3).filter((a) => a.change > 0),
           down: [...withChange].sort((a, b) => a.change - b.change).slice(0, 3).filter((a) => a.change < 0) }
})
const METHODS = ['empirical', 'theory', 'structural', 'ml', 'text', 'experiment', 'survey']
const methods = computed(() => METHODS.map((m) => ({ m, n: cur.value.methods[m] || 0 })).filter((x) => x.n))
const methodMax = computed(() => Math.max(1, ...methods.value.map((x) => x.n)))
const topMax = computed(() => Math.max(1, ...cur.value.top.map((r) => r[1])))
const sessions = computed(() => cur.value.sessionList.slice(0, 12))
const sign = (v) => (v > 0 ? `+${v}` : `${v}`)
const title = (p) => (isZh.value && p.tz ? p.tz : p.t)

onMounted(() => {
  const y = Number(new URLSearchParams(location.search).get('year'))
  if (years.includes(y)) year.value = y
})
watch(year, (y) => {
  const p = new URLSearchParams(location.search)
  y === years.at(-1) ? p.delete('year') : p.set('year', String(y))
  const qs = p.toString()
  history.replaceState(history.state, '', `${location.pathname}${qs ? `?${qs}` : ''}${location.hash}`)
})
</script>

<template>
  <div class="cd">
    <div class="cd-years" role="group" :aria-label="t('resources.cdYear')">
      <button v-for="y in [...years].reverse()" :key="y" type="button" :aria-pressed="year === y" @click="year = y">{{ y }}</button>
    </div>

    <dl class="cd-stats">
      <div><dt>{{ t('resources.cdPapers') }}</dt><dd class="num">{{ cur.papers }}</dd></div>
      <div><dt>{{ t('resources.cdSessions') }}</dt><dd class="num">{{ cur.sessions }}</dd></div>
      <div><dt>{{ t('resources.cdSchools') }}</dt><dd class="num">{{ cur.schools }}</dd></div>
      <div v-if="tagged"><dt>{{ t('resources.cdAi') }}</dt><dd class="num"><span class="rc-dot" aria-hidden="true"></span>{{ aiShare(cur) }}%</dd></div>
    </dl>
    <p v-if="!tagged" class="cd-note">{{ t('resources.cdUntagged') }}</p>
    <p v-else-if="cur.described < cur.papers" class="cd-note">{{ t('resources.cdPartial', { n: cur.described, total: cur.papers }) }}</p>
    <p v-if="year === 2021" class="cd-note">{{ t('resources.cdVirtual') }}</p>

    <section v-if="anyTagged" class="cd-block">
      <h2>{{ t('resources.cdAiTitle', { name }) }}</h2>
      <p class="cd-lead">{{ t('resources.cdAiLead') }}</p>
      <ol class="cd-cols">
        <li v-for="b in aiBars" :key="b.y" :class="{ on: b.y === year }">
          <button type="button" :aria-label="`${b.y}: ${b.v}%`" @click="year = b.y">
            <span class="cd-col-v num">{{ b.v }}%</span>
            <span class="cd-col"><i :style="{ blockSize: `${(b.v / aiMax) * 100}%` }"></i></span>
            <span class="cd-col-y num">{{ String(b.y).slice(2) }}</span>
          </button>
        </li>
      </ol>
    </section>

    <div v-if="tagged" class="cd-grid">
      <section class="cd-block">
        <h2>{{ t('resources.cdAreas') }}</h2>
        <p v-if="movers.up.length || movers.down.length" class="cd-lead">
          <template v-if="movers.up.length">{{ t('resources.cdUp') }}<b v-for="a in movers.up" :key="a.id" class="cd-up">{{ domainName(a.id) }} {{ sign(a.change) }}</b></template>
          <template v-if="movers.down.length"> {{ t('resources.cdDown') }}<b v-for="a in movers.down" :key="a.id" class="cd-down">{{ domainName(a.id) }} {{ sign(a.change) }}</b></template>
        </p>
        <ul class="cd-bars">
          <li v-for="a in areas" :key="a.id">
            <span class="cd-k">{{ domainName(a.id) }}</span>
            <span class="cd-bar"><i :style="{ inlineSize: `${(a.n / areaMax) * 100}%` }"></i></span>
            <span class="cd-v num">{{ a.n }}</span>
            <span class="cd-d num" :class="{ up: a.change > 0, down: a.change < 0 }">{{ a.change === null ? '' : sign(a.change) }}</span>
          </li>
        </ul>
        <p class="cd-foot">{{ t('resources.cdAreasFoot') }}</p>
      </section>

      <section class="cd-block">
        <h2>{{ t('resources.cdMethods') }}</h2>
        <ul class="cd-bars">
          <li v-for="x in methods" :key="x.m" :class="{ ai: x.m === 'ml' || x.m === 'text' }">
            <span class="cd-k">{{ t(`resources.cdMethod_${x.m}`) }}</span>
            <span class="cd-bar"><i :style="{ inlineSize: `${(x.n / methodMax) * 100}%` }"></i></span>
            <span class="cd-v num">{{ x.n }}</span>
          </li>
        </ul>
      </section>
    </div>

    <div class="cd-grid">
      <section class="cd-block">
        <h2>{{ t('resources.cdTop') }}</h2>
        <ol class="cd-bars cd-rank">
          <li v-for="(r, i) in cur.top" :key="r[0]" :class="{ cn: r[2] }">
            <span class="cd-k"><span class="cd-i num">{{ i + 1 }}</span>{{ r[0] }}<span v-if="r[2]" class="cd-cn">{{ t('resources.cdChinaTag') }}</span></span>
            <span class="cd-bar"><i :style="{ inlineSize: `${(r[1] / topMax) * 100}%` }"></i></span>
            <span class="cd-v num">{{ r[1] }}</span>
          </li>
        </ol>
        <p class="cd-foot">{{ t('resources.cdTopFoot') }}</p>
      </section>

      <section class="cd-block">
        <h2>{{ t('resources.cdChina', { n: cur.china.length }) }}</h2>
        <p v-if="!cur.china.length" class="cd-lead">{{ t('resources.cdChinaNone') }}</p>
        <ul class="cd-papers">
          <li v-for="p in cur.china" :key="p.u + p.t">
            <span class="ol-tags"><b v-for="s in p.sc" :key="s">{{ s }}</b><span v-if="p.ai" class="ol-ai">AI</span></span>
            <a class="rc-title" :href="p.u" target="_blank" rel="noopener">{{ title(p) }}</a>
            <span class="ol-orig">{{ p.a }}</span>
          </li>
        </ul>
      </section>
    </div>

    <section class="cd-block">
      <h2>{{ t('resources.cdSessionsTitle') }}</h2>
      <p class="cd-lead">{{ t('resources.cdSessionsLead') }}</p>
      <ul class="cd-sessions">
        <li v-for="s in sessions" :key="s.n">
          <span class="cd-s-n" lang="en">{{ s.n }}</span>
          <span class="ol-tags"><span v-if="s.d">{{ domainName(s.d) }}</span><span v-if="s.ai" class="ol-ai">AI {{ s.ai }}</span></span>
          <span class="cd-v num">{{ t('resources.cdSessionPapers', { n: s.c }) }}</span>
        </li>
      </ul>
    </section>

    <p class="cd-note">{{ t('resources.cdSource') }}</p>
  </div>
</template>

<style>
.content-view .cd { margin-block-start: 28px; }
.content-view .cd-years { display: flex; flex-wrap: wrap; gap: 6px; }
.content-view .cd-years button { block-size: 34px; padding-inline: 12px; border: 1px solid var(--control); border-radius: 999px; font-size: 0.875rem; font-variant-numeric: tabular-nums; }
.content-view .cd-years button[aria-pressed="true"] { background: var(--ink); border-color: var(--ink); color: var(--bg); font-weight: 600; }
.content-view .cd-stats { display: flex; flex-wrap: wrap; gap: 12px 48px; margin-block-start: 24px; padding-block: 18px; border-block: 1px solid var(--rule); }
.content-view .cd-stats div { display: grid; gap: 2px; }
.content-view .cd-stats dt { color: var(--muted); font-size: var(--step-small); }
.content-view .cd-stats dd { margin: 0; display: inline-flex; align-items: center; gap: 8px; font-size: clamp(1.5rem, 1.2rem + 1vw, 2.25rem); font-weight: 600; letter-spacing: -0.02em; }
.content-view .cd-note { margin-block-start: 10px; color: var(--muted); font-size: var(--step-small); }
.content-view .cd-block { margin-block-start: 40px; }
.content-view .cd-block h2 { font-size: clamp(1.125rem, 1rem + 0.4vw, 1.375rem); font-weight: 650; padding-block-end: 8px; border-block-end: 1px solid var(--ink); }
.content-view .cd-lead { margin-block-start: 10px; color: var(--muted); font-size: 0.875rem; line-height: 1.7; }
.content-view .cd-lead b { margin-inline: 4px 2px; font-weight: 600; }
.content-view .cd-up { color: var(--ink); }
.content-view .cd-down { color: var(--muted); }
.content-view .cd-foot { margin-block-start: 10px; color: var(--muted); font-size: 0.8125rem; }
.content-view .cd-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 48px; }

/* 十届 AI 占比：竖柱，点哪届就看哪届 */
.content-view .cd-cols { display: grid; grid-template-columns: repeat(10, minmax(0, 1fr)); gap: 8px; align-items: end; margin-block-start: 16px; }
.content-view .cd-cols button { display: grid; justify-items: center; gap: 4px; inline-size: 100%; }
.content-view .cd-col { display: flex; align-items: flex-end; inline-size: 100%; block-size: 140px; }
.content-view .cd-col i { display: block; inline-size: 100%; min-block-size: 2px; border-radius: 6px 6px 0 0; background: var(--control); }
.content-view .cd-cols .on .cd-col i { background: var(--accent); box-shadow: inset 0 0 0 1.5px var(--ink); }
.content-view .cd-col-v { font-size: 0.75rem; color: var(--muted); }
.content-view .cd-cols .on .cd-col-v { color: var(--ink); font-weight: 600; }
.content-view .cd-col-y { font-size: 0.75rem; color: var(--muted); }

/* 横条：名字 | 条 | 数 | 变化 */
.content-view .cd-bars { display: grid; gap: 6px; margin-block-start: 14px; }
.content-view .cd-bars li { display: grid; grid-template-columns: minmax(0, 11em) minmax(0, 1fr) 2.6em 3.4em; gap: 10px; align-items: center; font-size: 0.875rem; }
.content-view .cd-rank li { grid-template-columns: minmax(0, 15em) minmax(0, 1fr) 2.6em; }
.content-view .cd-k { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.content-view .cd-i { display: inline-block; inline-size: 1.6em; color: var(--muted); }
.content-view .cd-bar { block-size: 12px; background: var(--surface); border-radius: 6px; overflow: hidden; }
.content-view .cd-bar i { display: block; block-size: 100%; border-radius: 6px; background: var(--ink); }
.content-view .cd-bars li.ai .cd-bar i, .content-view .cd-rank li.cn .cd-bar i { background: var(--accent); box-shadow: inset 0 0 0 1.5px var(--ink); }
.content-view .cd-v { text-align: end; }
.content-view .cd-d { font-size: 0.75rem; text-align: end; color: var(--muted); }
.content-view .cd-d.up { color: var(--ink); font-weight: 600; }
.content-view .cd-cn { margin-inline-start: 6px; padding-inline: 6px; border-radius: 999px; background: var(--accent); color: var(--accent-ink); font-size: 0.6875rem; font-weight: 700; }

.content-view .cd-papers { margin-block-start: 8px; max-block-size: 520px; overflow-y: auto; }
.content-view .cd-papers li { display: grid; gap: 3px; padding-block: 10px; border-block-end: 1px solid var(--rule); }
.content-view .cd-sessions { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 32px; margin-block-start: 8px; }
.content-view .cd-sessions li { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 4px 12px; padding-block: 10px; border-block-end: 1px solid var(--rule); font-size: 0.875rem; }
.content-view .cd-s-n { grid-column: 1 / -1; color: var(--ink); line-height: 1.45; }

@media (max-width: 860px) {
  .content-view .cd-grid, .content-view .cd-sessions { grid-template-columns: minmax(0, 1fr); }
}
@media (max-width: 640px) {
  .content-view .cd-stats { gap: 12px 28px; }
  .content-view .cd-cols { gap: 4px; }
  .content-view .cd-col { block-size: 110px; }
  .content-view .cd-bars li { grid-template-columns: minmax(0, 8em) minmax(0, 1fr) 2.2em 3em; gap: 8px; font-size: 0.8125rem; }
  .content-view .cd-rank li { grid-template-columns: minmax(0, 11em) minmax(0, 1fr) 2.2em; }
}
</style>
