<script setup>
// 学者名录, beside the lead. Finance scholars: what the directory covers of NBER, as two rings
// (research programmes, working groups), one segment per direction, dark when it is in the
// directory, with the full list behind a toggle. AI × finance scholars: the topics of their AI ×
// finance papers by number of scholars, as bars; a bar filters the list below (v-model:topic).
// The numbers come with the page (library.data.js → researchSummary), so this renders at build time.
import { computed, ref } from 'vue'
import { useI18n } from '../../i18n/index.js'
import { requireLogin } from '../../auth.js'

const props = defineProps({
  kind: { type: String, default: 'finance' },
  summary: { type: Object, required: true },
  topic: { type: String, default: '' },
})
const emit = defineEmits(['update:topic'])
const { t, isZh } = useI18n()
const name = (x) => (isZh.value ? x.zh : x.en)

const scope = computed(() => props.summary.scope)
const programmes = computed(() => scope.value.programmes)
const groups = computed(() => scope.value.groups.map((g) => ({ ...g, in: false })))
const inCount = (list) => list.filter((x) => x.in).length
const open = ref(false)

// A ring of equal segments: each direction is one segment; directions in the directory first.
const R = 42, W = 12, C = 2 * Math.PI * R, GAP = 2
function segments(list) {
  const sorted = [...list].sort((a, b) => b.in - a.in)
  const n = sorted.length, len = C / n
  return sorted.map((x, i) => ({ ...x, dash: `${Math.max(len - GAP, 0.5)} ${C}`, offset: -i * len }))
}
const rings = computed(() => [
  { key: 'programmes', label: t('resources.scProgrammes'), list: programmes.value, segs: segments(programmes.value) },
  { key: 'groups', label: t('resources.scGroups'), list: groups.value, segs: segments(groups.value) },
])

// Hovering (or focusing) a segment shows which direction it is, beside the segment's middle.
const S = 104 / 108 // drawn size / viewBox
const tip = ref(null)
function showTip(r, s, i) {
  const n = r.segs.length, a = ((i + 0.5) / n) * 2 * Math.PI - Math.PI / 2
  tip.value = { ring: r.key, id: s.id, x: (54 + R * Math.cos(a)) * S, y: (54 + R * Math.sin(a)) * S, name: name(s),
    sub: s.in ? t('resources.scTipIn', { n: s.count }) : t('resources.scOut') }
}
const hideTip = () => { tip.value = null }

const topics = computed(() => props.summary.topics || [])
const max = computed(() => Math.max(1, ...topics.value.map((x) => x.count)))
const pick = (id) => requireLogin('scholarFilter', () => emit('update:topic', props.topic === id ? '' : id))
</script>

<template>
  <aside v-if="kind === 'finance'" class="sc" :aria-label="t('resources.scTitle')">
    <h2 class="sc-h">{{ t('resources.scTitle') }}</h2>
    <div class="sc-body">
    <div class="sc-rings">
      <figure v-for="r in rings" :key="r.key" class="sc-ring">
        <div class="sc-svg">
        <svg viewBox="0 0 108 108" role="img" :aria-label="t('resources.scRingLabel', { label: r.label, n: inCount(r.list), total: r.list.length })">
          <g transform="rotate(-90 54 54)">
            <circle v-for="(s, i) in r.segs" :key="s.id" cx="54" cy="54" :r="R" fill="none" :stroke-width="W"
              :class="[s.in ? 'sc-in' : 'sc-out', { 'is-hot': tip?.ring === r.key && tip.id === s.id }]"
              :stroke-dasharray="s.dash" :stroke-dashoffset="s.offset" tabindex="0" :aria-label="`${name(s)}，${s.in ? t('resources.scTipIn', { n: s.count }) : t('resources.scOut')}`"
              @mouseenter="showTip(r, s, i)" @mouseleave="hideTip" @focus="showTip(r, s, i)" @blur="hideTip" />
          </g>
          <text x="54" y="52" text-anchor="middle" class="sc-n">{{ inCount(r.list) }}</text>
          <text x="54" y="68" text-anchor="middle" class="sc-of">/ {{ r.list.length }}</text>
        </svg>
        <div v-if="tip?.ring === r.key" class="sc-tip" :style="{ left: `${tip.x}px`, top: `${tip.y}px` }" aria-hidden="true">
          <strong>{{ tip.name }}</strong><span>{{ tip.sub }}</span>
        </div>
        </div>
        <figcaption>{{ r.label }}</figcaption>
      </figure>
    </div>
    <div class="sc-text">
      <p class="sc-note">{{ t('resources.scNote') }}</p>
      <p class="sc-meta">{{ t('resources.scRoster', { n: summary.finance.count, roster: scope.roster, date: summary.date }) }}</p>
      <button type="button" class="sc-toggle" :aria-expanded="open" @click="open = !open">{{ open ? t('resources.scHide') : t('resources.scAll') }}</button>
    </div>
    </div>
    <div v-if="open" class="sc-all">
      <!-- Included directions one per line with their members; the rest flow on a few short lines. -->
      <section v-for="r in rings" :key="r.key">
        <h3>{{ r.label }}</h3>
        <ul v-if="inCount(r.list)" class="sc-in-list">
          <li v-for="x in r.list.filter((y) => y.in)" :key="x.id"><span>{{ name(x) }}</span><span class="num">{{ x.count }}</span></li>
        </ul>
        <p v-if="r.list.length > inCount(r.list)" class="sc-out">
          <span class="sc-out-h">{{ t('resources.scOutCount', { n: r.list.length - inCount(r.list) }) }}</span>
          <template v-for="(x, i) in r.list.filter((y) => !y.in)" :key="x.id"><span v-if="i" class="sc-sep" aria-hidden="true"> · </span><span class="sc-out-x">{{ name(x) }}</span></template>
        </p>
      </section>
      <p class="sc-links">
        <a :href="scope.sources.directory" target="_blank" rel="noopener">{{ t('resources.scOfficial') }}</a>
        <a :href="scope.sources.roster" target="_blank" rel="noopener">{{ t('resources.scRosterLink') }}</a>
      </p>
    </div>
  </aside>

  <aside v-else-if="topics.length" class="sc" :aria-label="t('resources.tpTitle')">
    <h2 class="sc-h">{{ t('resources.tpTitle') }}</h2>
    <p class="sc-sub">{{ t('resources.tpSub') }}</p>
    <ul class="tp">
      <li v-for="x in topics" :key="x.id">
        <button type="button" :aria-pressed="topic === x.id" @click="pick(x.id)">
          <span class="tp-name">{{ name(x) }}</span>
          <span class="tp-bar" aria-hidden="true"><i :style="{ inlineSize: `${(100 * x.count) / max}%` }"></i></span>
          <span class="num">{{ x.count }}</span>
        </button>
      </li>
    </ul>
  </aside>
</template>

<style scoped>
.sc { container-type: inline-size; }
.sc-h { font-size: var(--step-small); font-weight: 600; color: var(--muted); }
.sc-sub { margin-block-start: 2px; color: var(--muted); font-size: 0.8125rem; }
.sc-rings { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-block-start: 10px; }
.sc-ring { margin: 0; display: grid; justify-items: center; gap: 6px; }
.sc-ring svg { overflow: visible; }
.sc-svg { position: relative; inline-size: 104px; block-size: 104px; }
.sc-tip { position: absolute; z-index: 2; translate: -50% calc(-100% - 12px); display: grid; gap: 1px; padding: 6px 10px; border-radius: 6px; background: var(--ink); color: var(--bg); font-size: 0.75rem; line-height: 1.4; white-space: nowrap; pointer-events: none; }
.sc-tip strong { font-weight: 600; }
.sc-tip span { opacity: 0.8; }
.sc-ring svg { inline-size: 104px; block-size: 104px; border-radius: 0; }
.sc-ring figcaption { font-size: 0.8125rem; color: var(--ink); }
.sc-in { stroke: var(--ink); }
.sc-out { stroke: var(--control); }
.sc-ring circle { transition: stroke-width 100ms ease-out; }
.sc-ring circle { cursor: default; outline: none; }
.sc-ring circle.is-hot { stroke-width: 16; }
.sc-in.is-hot { stroke: var(--ink); }
.sc-out.is-hot { stroke: var(--muted); }
.sc-n { font-size: 24px; font-weight: 700; fill: var(--ink); font-variant-numeric: tabular-nums; }
.sc-of { font-size: 12px; fill: var(--muted); }
.sc-note { margin-block-start: 12px; color: var(--muted); font-size: 0.8125rem; line-height: 1.6; }
.sc-meta { margin-block-start: 6px; color: var(--ink); font-size: 0.8125rem; line-height: 1.6; }
.sc-toggle { margin-block-start: 8px; padding: 0; color: var(--ink); font-size: 0.8125rem; text-decoration: underline; text-decoration-color: var(--control); text-underline-offset: 3px; }
.sc-toggle:hover { text-decoration-color: currentColor; }
.sc-all { margin-block-start: 12px; padding-block-start: 10px; border-block-start: 1px solid var(--rule); }
.sc-all h3 { margin-block: 8px 4px; font-size: 0.8125rem; font-weight: 600; color: var(--muted); }
.sc-in-list li { display: flex; justify-content: space-between; gap: 12px; padding-block: 2px; font-size: 0.8125rem; font-weight: 600; color: var(--ink); }
.sc-out { margin-block-start: 4px; font-size: 0.75rem; line-height: 1.7; color: var(--muted); }
.sc-out-h { margin-inline-end: 6px; color: var(--ink); }
.sc-out-x { white-space: nowrap; }
.sc-sep { color: var(--control); }
.sc-links { display: flex; flex-wrap: wrap; gap: 6px 16px; margin-block-start: 10px; font-size: 0.8125rem; }
.sc-links a { text-decoration: underline; text-decoration-color: var(--control); text-underline-offset: 3px; }
.tp { margin-block-start: 10px; display: grid; gap: 2px; }
.tp button { display: grid; grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: "name n" "bar bar"; align-items: center; gap: 5px 10px; inline-size: 100%; padding: 6px 8px; border-radius: 8px; font-size: 0.875rem; text-align: start; color: var(--ink); transition: background-color 100ms ease-out; }
.tp button:hover { background: var(--surface); }
.tp button[aria-pressed="true"] { background: var(--ink); color: var(--bg); font-weight: 600; }
.tp-name { grid-area: name; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tp-bar { grid-area: bar; display: block; block-size: 6px; border-radius: 3px; background: var(--surface); overflow: hidden; }
.tp-bar i { display: block; block-size: 100%; border-radius: 3px; background: var(--ink); }
.tp button[aria-pressed="true"] .tp-bar { background: color-mix(in srgb, var(--bg) 25%, transparent); }
.tp button[aria-pressed="true"] .tp-bar i { background: var(--accent); }
/* 卡片够宽时：环在左、说明在右；对照列表和主题横条分两列 */
@container (min-width: 520px) {
  .sc-body { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 28px; align-items: center; }
  .sc-rings { gap: 24px; }
  .sc-text .sc-note { margin-block-start: 0; }
  .sc-in-list { display: grid; grid-template-columns: 1fr 1fr; gap: 0 28px; }
  .tp { grid-template-columns: 1fr 1fr; gap: 2px 20px; }
}
.tp .num { grid-area: n; text-align: end; font-variant-numeric: tabular-nums; color: inherit; }
</style>
