<script setup>
// 「金融领域 × 任务」选择表：订阅卡片（SubscribeCard.vue）和修改方向的页面（SubscribeTopics.vue）共用。
// v-model 是读者选的方向：'d:<领域>' 整行 | 't:<任务>' 整列 | 'd:<领域>|t:<任务>' 一格，最多 9 个。
// 和论文雷达同一套分类（scripts/arxiv_radar/vocab/taxonomy.yaml），去掉"通用金融"；
// 名称在 i18n/messages/subscribe.mjs（'subscribe.domain.<id>'、'subscribe.task.<id>'）。
import { computed } from 'vue'
import { useI18n } from '../i18n/index.js'
const { t } = useI18n()

const picks = defineModel({ type: Array, default: () => [] })

const DOMAIN_IDS = ['asset-pricing', 'trading', 'portfolio-risk', 'derivatives', 'credit-banking', 'corporate-finance', 'fin-nlp', 'crypto-defi',
  'macro-policy', 'insurance-household', 'market-structure']
const TASK_IDS = ['forecasting', 'pricing', 'decision', 'signal-mining', 'understanding', 'risk-assessment', 'generation', 'simulation', 'multi-task']
const DOMAINS = computed(() => DOMAIN_IDS.map((id) => [id, t(`subscribe.domain.${id}`)]))
const TASKS = computed(() => TASK_IDS.map((id) => [id, t(`subscribe.task.${id}`)]))
const MAX = 9
const full = computed(() => picks.value.length >= MAX)

const rowKey = (d) => `d:${d}`
const colKey = (k) => `t:${k}`
const cellKey = (d, k) => `d:${d}|t:${k}`
const has = (k) => picks.value.includes(k)
const covered = (d, k) => has(rowKey(d)) || has(colKey(k))

// 每次点击只给 picks 赋值一次：v-model 的新值要等上层组件更新后才读得到，同一次点击里分两步改会丢掉前一步。
const toggled = (list, k) => (list.includes(k) ? list.filter((x) => x !== k) : list.length >= MAX ? list : [...list, k])
function toggle(k) { picks.value = toggled(picks.value, k) }
function toggleRow(d) {
  const row = rowKey(d)
  const list = !has(row) && !full.value ? picks.value.filter((k) => !k.startsWith(`${row}|`)) : picks.value // 整行包含了这一行的格子
  picks.value = toggled(list, row)
}
function toggleCol(k) {
  const col = colKey(k)
  const list = !has(col) && !full.value ? picks.value.filter((x) => !x.endsWith(`|${col}`)) : picks.value
  picks.value = toggled(list, col)
}
function toggleCell(d, k) { if (!covered(d, k)) toggle(cellKey(d, k)) }
</script>

<template>
<div class="sub-pick">
  <div class="sub-pick-head">
    <p class="sub-pick-title">{{ t('subscribe.pickTitle') }}<span>{{ t('subscribe.pickHint', { max: MAX }) }}</span></p>
    <p class="sub-pick-count"><span class="num">{{ picks.length }}/{{ MAX }}</span><button v-if="picks.length" type="button" @click="picks = []">{{ t('subscribe.clear') }}</button></p>
  </div>
  <div class="sub-grid-wrap">
    <table class="sub-grid">
      <caption>{{ t('subscribe.gridCaption') }}</caption>
      <thead>
        <tr>
          <th scope="col" class="corner"><span class="sr-only">{{ t('subscribe.gridCorner') }}</span></th>
          <th v-for="[k, tn] in TASKS" :key="k" scope="col" class="col-h">
            <button type="button" :aria-pressed="has(colKey(k))" :disabled="full && !has(colKey(k))" :title="t('subscribe.wholeColumn', { name: tn })" @click="toggleCol(k)"><span>{{ tn }}</span></button>
          </th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="[d, dn] in DOMAINS" :key="d">
          <th scope="row" class="row-h">
            <button type="button" :aria-pressed="has(rowKey(d))" :disabled="full && !has(rowKey(d))" :title="t('subscribe.wholeRow', { name: dn })" @click="toggleRow(d)">{{ dn }}</button>
          </th>
          <td v-for="[k, tn] in TASKS" :key="k" class="cell">
            <button type="button" :class="{ on: has(cellKey(d, k)), covered: covered(d, k) }" :aria-pressed="has(cellKey(d, k)) || covered(d, k)"
              :disabled="covered(d, k) || (full && !has(cellKey(d, k)))" :aria-label="`${dn} × ${tn}`" :title="`${dn} × ${tn}`" @click="toggleCell(d, k)"><i></i></button>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</div>

</template>

<style scoped>
/* 金融领域 × 任务 选择表：和论文雷达同一种圆点格子 */
.sub-pick-head { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; }
.sub-pick-title { font-weight: 600; font-size: 0.9375rem; }
.sub-pick-title span { margin-inline-start: 8px; color: var(--muted); font-weight: 400; font-size: var(--step-small); }
.sub-pick-count { display: flex; gap: 10px; align-items: baseline; color: var(--muted); font-size: var(--step-small); white-space: nowrap; }
.sub-pick-count button { color: var(--ink); text-decoration: underline; text-decoration-color: var(--control); text-underline-offset: 3px; }
.sub-pick-count button { position: relative; }
.sub-pick-count button::after { content: ''; position: absolute; inset: -9px -6px; }
.sub-grid-wrap { margin-block-start: 8px; overflow-x: auto; }
.sub-grid { --cell: 34px; --dot: 16px; border-collapse: collapse; margin-inline: auto; font-size: 12.5px; }
.sub-grid caption { caption-side: bottom; padding-block-start: 10px; color: var(--muted); font-size: 12px; text-align: start; }
.sub-grid th { padding: 0; font-weight: 400; white-space: nowrap; }
.sub-grid button { color: var(--ink); }
.col-h { inline-size: var(--cell); vertical-align: bottom; padding-block-end: 6px !important; padding-inline: 2px !important; }
.col-h button { display: inline-flex; justify-content: center; inline-size: 100%; min-block-size: 64px; align-items: flex-end; padding-block: 4px; border-radius: 8px; }
.col-h button span { writing-mode: vertical-rl; letter-spacing: 0.05em; line-height: 1.2; }
.row-h { padding-inline-end: 8px !important; text-align: start; }
.row-h button { min-block-size: 28px; padding-inline: 8px; border-radius: 8px; text-align: start; }
.col-h button:hover:not(:disabled), .row-h button:hover:not(:disabled) { background: var(--surface); }
.col-h button[aria-pressed="true"], .row-h button[aria-pressed="true"] { background: var(--ink); color: var(--bg); font-weight: 600; }
/* 已选中的行名/列名：悬停时背景变浅，文字同时换成深色，保证看得清 */
.col-h button[aria-pressed="true"]:hover, .row-h button[aria-pressed="true"]:hover { background: var(--surface); color: var(--ink); }
.sub-grid th button:disabled { opacity: 0.4; }
.cell { inline-size: var(--cell); block-size: 30px; padding: 0; text-align: center; }
.cell button { display: inline-grid; place-items: center; inline-size: 30px; block-size: 28px; border-radius: 8px; }
.cell button i { inline-size: 9px; block-size: 9px; border-radius: 50%; border: 1.5px solid var(--control); transition: transform 100ms ease-out, background-color 100ms ease-out; }
.cell button:hover:not(:disabled) i { border-color: var(--ink); transform: scale(1.25); }
.cell button.on i { inline-size: var(--dot); block-size: var(--dot); background: var(--accent); border-color: var(--ink); }
.cell button.covered i { inline-size: 12px; block-size: 12px; background: var(--ink); border-color: var(--ink); }
.cell button:disabled:not(.covered) { opacity: 0.35; }
/* 放在文章页里时（/subscribe/topics），不要文章表格的那套样式：满宽、单元格留白、行间横线、悬停底色 */
.sub-pick .sub-grid { inline-size: auto; font-size: 12.5px; font-variant-numeric: normal; }
.sub-pick .sub-grid :is(th, td) { padding: 0; border: 0; color: inherit; font-size: inherit; font-weight: 400; vertical-align: middle; }
.sub-pick .sub-grid .col-h { vertical-align: bottom; }
.sub-pick .sub-grid tbody tr:hover { background: transparent; }

.sr-only { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }

@media (max-width: 640px) {
  .sub-grid { --cell: 27px; font-size: 12px; }
  .cell button { inline-size: 26px; }
  .row-h button { padding-inline: 4px; }
}
</style>
