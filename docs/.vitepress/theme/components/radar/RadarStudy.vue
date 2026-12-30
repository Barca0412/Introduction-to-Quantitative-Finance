<script setup>
// What was read from a radar paper's full text (scripts/arxiv_radar/study.py, shaped by
// scripts/site/arxiv_study.mjs): the task and every data set, the method part by part with its
// equations (typeset at build time), the experiments, the backtest set-up and the code.
import { h } from 'vue'
import 'katex/dist/katex.min.css'
import { useI18n } from '../../i18n/index.js'
import { unpackAll } from '../library/mathTags.mjs'

const props = defineProps({ study: { type: Object, required: true } })
const { t, isZh } = useI18n()
// The page data carries the typeset equations packed (paper_pages.mjs paperPaths): the HTML is put back here.
const s = unpackAll(props.study)

// A text of paragraphs and equations (journalPaper.mjs, richBlocks).
const Rich = (p) => p.blocks.map((block) => h(block.math ? 'div' : 'p', { class: block.math ? 'rs-math' : 'rs-par', innerHTML: block.math || block.html }))
Rich.props = ['blocks']

const label = (group, key) => (key ? t(`paperStudy.${group}.${key}`) : '')
const esc = (text) => String(text || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const facts = (d) => [
  ['provides', d.provides], ['provider', esc(d.provider)], ['market', d.market], ['assets', d.assets], ['period', esc(d.period)],
  ['size', d.size], ['split', d.split],
  ['use', d.uses.map((u) => label('uses', u)).join(isZh.value ? '、' : ', ')],
].filter(([, v]) => v)
const availability = (d) => (d.public === true ? t('paperStudy.public') : d.public === false ? t('paperStudy.private') : t('paperStudy.publicUnknown'))
// An empirical paper compares a result of interest with another estimate or group, not a method with baselines.
const headGroup = s.kind === 'empirical' || s.kind === 'benchmark' ? 'resultHeadEmpirical' : 'resultHead'
const head = ['table', 'dataset', 'metric', 'ours', 'baseline', 'value'].map((key) => t(`paperStudy.${headGroup}.${key}`))
// The method and the metrics are folded: their names show, the text stays in the page for search and agents.
const sep = isZh.value ? '、' : ', '
const methodNames = s.groups.map((g) => label('part', g.kind)).join(sep)
const metricNames = s.metrics.map((m) => m.name).join(sep)
const hasExperiments = s.findings.length || s.scoreTables.length || s.baselines.length || s.metrics.length || s.results.length
  || s.ablations.length || s.setup
</script>

<template>
  <section class="rs" aria-labelledby="rs-task-h">
    <h2 id="rs-task-h">{{ t('paperStudy.taskTitle') }}</h2>
    <dl class="rs-kvs">
      <div v-if="s.question"><dt>{{ t('paperStudy.question') }}</dt><dd v-html="s.question" /></div>
      <div v-if="s.task.input"><dt>{{ t('paperStudy.input') }}</dt><dd v-html="s.task.input" /></div>
      <div v-if="s.task.output"><dt>{{ t('paperStudy.output') }}</dt><dd v-html="s.task.output" /></div>
      <div v-if="s.task.horizon"><dt>{{ t('paperStudy.horizon') }}</dt><dd v-html="s.task.horizon" /></div>
    </dl>
    <template v-if="s.data.length">
      <h3>{{ t('paperStudy.dataTitle') }}</h3>
      <ul class="rs-data">
        <li v-for="(d, index) in s.data" :key="index">
          <p class="rs-data-head"><strong lang="en">{{ d.name }}</strong>
            <span class="rs-tag">{{ label('kind', d.kind) }}</span>
            <span v-if="d.frequency" class="rs-tag">{{ label('frequency', d.frequency) }}</span>
            <span class="rs-tag">{{ label('origin', d.origin) }}</span>
            <span class="rs-tag" :class="{ 'is-open': d.public === true }">{{ availability(d) }}</span>
          </p>
          <dl class="rs-facts">
            <div v-for="[key, value] in facts(d)" :key="key"><dt>{{ t(`paperStudy.${key}`) }}</dt><dd v-html="value" /></div>
            <div v-if="d.link"><dt>{{ t('paperStudy.link') }}</dt><dd class="rs-wrap"><a :href="d.link" target="_blank" rel="noopener">{{ d.link }}</a></dd></div>
            <div v-if="d.where"><dt>{{ t('paperStudy.where') }}</dt><dd>{{ d.where }}</dd></div>
          </dl>
        </li>
      </ul>
    </template>
  </section>

  <section v-if="s.groups.length" class="rs" aria-labelledby="rs-method-h">
    <h2 id="rs-method-h">{{ t('paperStudy.methodTitle') }}</h2>
    <details class="rs-fold">
      <summary><span class="rs-fold-names">{{ methodNames }}</span><span class="rs-fold-act" :data-open="t('paperStudy.show')" :data-close="t('paperStudy.hide')" /></summary>
      <div v-for="group in s.groups" :key="group.kind" class="rs-group">
        <h3>{{ label('part', group.kind) }}</h3>
        <ul class="rs-items">
          <li v-for="(item, index) in group.items" :key="index"><strong v-html="item.name" /><Rich :blocks="item.body" /></li>
        </ul>
      </div>
    </details>
  </section>

  <section v-if="hasExperiments" class="rs" aria-labelledby="rs-exp-h">
    <h2 id="rs-exp-h">{{ t('paperStudy.experimentTitle') }}</h2>
    <template v-if="s.findings.length">
      <h3>{{ t('paperStudy.findings') }}</h3>
      <ul class="rs-items"><li v-for="(item, index) in s.findings" :key="index"><strong v-html="item.name" /><Rich :blocks="item.body" /></li></ul>
    </template>
    <template v-if="s.scoreTables.length">
      <h3>{{ t('paperStudy.scores') }}</h3>
      <div v-for="table in s.scoreTables" :key="table.table" class="rs-score">
        <p class="rs-score-label">{{ table.table }}</p>
        <div class="rs-table-wrap">
          <table class="rs-table">
            <thead><tr><th scope="col">{{ t('paperStudy.model') }}</th><th v-for="(c, k) in table.columns" :key="k" scope="col"><span lang="en" v-html="c.dataset" /><span class="rs-better"><span lang="en" v-html="c.metric" /><template v-if="c.better">{{ isZh ? '，' : ', ' }}{{ t(`paperStudy.better.${c.better}`) }}</template></span></th></tr></thead>
            <tbody><tr v-for="row in table.rows" :key="row.key"><td lang="en" v-html="row.model" /><td v-for="(cell, k) in row.cells" :key="k" class="rs-num" :class="{ 'rs-win': cell.best }" v-html="cell.html" /></tr></tbody>
          </table>
        </div>
      </div>
    </template>
    <template v-else-if="s.results.length">
      <h3>{{ t(s.kind === 'empirical' ? 'paperStudy.keyNumbers' : 'paperStudy.results') }}</h3>
      <div class="rs-table-wrap">
        <table class="rs-table">
          <thead><tr><th v-for="name in head" :key="name" scope="col">{{ name }}</th></tr></thead>
          <tbody><tr v-for="(r, index) in s.results" :key="index"><td>{{ r.table }}</td><td lang="en" v-html="r.dataset" /><td><span lang="en" v-html="r.metric" /><span v-if="r.better" class="rs-better">{{ t(`paperStudy.better.${r.better}`) }}</span></td><td class="rs-num" :class="{ 'rs-win': r.win === 'ours', 'rs-lose': r.win === 'base' }" v-html="r.ours" /><td lang="en" v-html="r.baseline" /><td class="rs-num" :class="{ 'rs-win': r.win === 'base', 'rs-lose': r.win === 'ours' }" v-html="r.value" /></tr></tbody>
        </table>
      </div>
    </template>
    <template v-if="s.baselines.length">
      <h3>{{ t(s.kind === 'benchmark' ? 'paperStudy.evaluated' : s.kind === 'empirical' ? 'paperStudy.resultHeadEmpirical.baseline' : 'paperStudy.baselines') }}</h3>
      <p class="rs-inline" lang="en" v-html="s.baselines.join(' · ')" />
    </template>
    <template v-if="s.metrics.length">
      <h3>{{ t('paperStudy.metrics') }}</h3>
      <details class="rs-fold">
        <summary><span class="rs-fold-names" lang="en">{{ metricNames }}</span><span class="rs-fold-act" :data-open="t('paperStudy.show')" :data-close="t('paperStudy.hide')" /></summary>
        <ul class="rs-items"><li v-for="(m, index) in s.metrics" :key="index"><strong lang="en">{{ m.name }}</strong><Rich :blocks="m.how" /></li></ul>
      </details>
    </template>
    <template v-if="s.ablations.length">
      <h3>{{ t('paperStudy.ablations') }}</h3>
      <ul class="rs-items"><li v-for="(a, index) in s.ablations" :key="index"><strong v-html="a.change" /><p class="rs-par" v-html="a.effect" /></li></ul>
    </template>
    <template v-if="s.setup">
      <h3>{{ t('paperStudy.setup') }}</h3>
      <p class="rs-par" v-html="s.setup" />
    </template>
  </section>

  <section v-if="s.backtest" class="rs" aria-labelledby="rs-bt-h">
    <h2 id="rs-bt-h">{{ t('paperStudy.backtestTitle') }}</h2>
    <p class="rs-intro">{{ t('paperStudy.backtestIntro') }}</p>
    <dl class="rs-kvs rs-bt">
      <div v-for="note in s.backtest" :key="note.key"><dt>{{ label('backtest', note.key) }}</dt>
        <dd v-if="note.stated"><span v-html="note.text" /><small v-if="note.where" class="rs-where">{{ note.where }}</small></dd>
        <dd v-else class="rs-missing">{{ t('paperStudy.notStated') }}</dd></div>
    </dl>
  </section>

  <section v-if="s.contributions.length || s.limitations.length || s.code.length || s.codeOnRequest || s.dataLinks?.length || s.thirdParty?.length || s.llm" class="rs" aria-labelledby="rs-more-h">
    <h2 id="rs-more-h">{{ t('paperStudy.moreTitle') }}</h2>
    <dl class="rs-kvs">
      <div v-if="s.contributions.length"><dt>{{ t('paperStudy.contributions') }}</dt><dd><ol class="rs-list"><li v-for="(c, index) in s.contributions" :key="index" v-html="c" /></ol></dd></div>
      <div v-if="s.limitations.length"><dt>{{ t('paperStudy.limitations') }}</dt><dd><ul class="rs-list"><li v-for="(c, index) in s.limitations" :key="index" v-html="c" /></ul></dd></div>
      <div v-if="s.llm"><dt>{{ t('paperStudy.llm') }}</dt><dd>
        <template v-if="s.llm.base_models.length">{{ t('paperStudy.baseModels') }}{{ isZh ? '：' : ': ' }}<span lang="en">{{ s.llm.base_models.join(', ') }}</span>{{ isZh ? '；' : '; ' }}</template>{{ t('paperStudy.adaptation') }}{{ isZh ? '：' : ': ' }}{{ label('adapt', s.llm.adaptation) }}<template v-if="s.llm.eval_sets.length">{{ isZh ? '；' : '; ' }}{{ t('paperStudy.evalSets') }}{{ isZh ? '：' : ': ' }}<span lang="en">{{ s.llm.eval_sets.join(', ') }}</span></template>
      </dd></div>
      <div v-if="s.codeOnRequest"><dt>{{ t('paperStudy.code') }}</dt><dd>{{ t('paperStudy.codeOnRequest') }}</dd></div>
      <div v-for="row in [['code', s.code], ['dataLinks', s.dataLinks], ['thirdParty', s.thirdParty]].filter((r) => r[1]?.length)" :key="row[0]"><dt>{{ t('paperStudy.' + row[0]) }}</dt><dd class="rs-wrap"><template v-for="(link, index) in row[1]" :key="link"><template v-if="index"><br></template><a :href="link" target="_blank" rel="noopener">{{ link }}</a></template></dd></div>
    </dl>
    <p class="rs-note">{{ t('paperStudy.note') }} {{ s.fromPdf ? t('paperStudy.notePdf') : t('paperStudy.noteHtml') }}</p>
  </section>
</template>

<style scoped>
.rs { margin-block-start: 28px; }
.rs :where(p, h2, h3, dl, dd, ul, ol) { margin: 0; }
.rs h2 { margin-block-end: 8px; font-size: 13.5px; line-height: 20px; font-weight: 600; }
.rs a { color: inherit; text-decoration: underline; text-decoration-color: var(--control, var(--rule)); text-underline-offset: 4px; }
.rs ul, .rs ol { padding: 0; }
.rs h3 { margin-block: 18px 8px; font-size: 13.5px; line-height: 20px; font-weight: 600; color: var(--muted); }
.rs-kvs { display: grid; gap: 8px; }
.rs-kvs > div { display: grid; grid-template-columns: 7.5em minmax(0, 1fr); column-gap: 16px; font-size: 15px; line-height: 25px; }
.rs-kvs dt { font-weight: 600; font-size: 14px; }
.rs-data { list-style: none; display: grid; grid-template-columns: minmax(0, 1fr); gap: 10px; }
.rs-data > li { padding: 14px 16px; border-radius: 8px; background: var(--surface); }
.rs-data-head { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; font-size: 15px; line-height: 24px; }
.rs-data-head strong { margin-inline-end: 4px; }
.rs-tag { display: inline-flex; align-items: center; block-size: 22px; padding-inline: 8px; border-radius: 6px; border: 1px solid var(--rule); font-size: 12.5px; color: var(--muted); }
.rs-tag.is-open { border-color: var(--ink); color: var(--ink); }
.rs-facts { display: grid; gap: 4px; margin-block-start: 8px !important; }
.rs-facts > div { display: grid; grid-template-columns: 5.5em minmax(0, 1fr); column-gap: 12px; font-size: 14px; line-height: 22px; }
.rs-facts dt { color: var(--muted); }
.rs-group + .rs-group { margin-block-start: 4px; }
.rs-items { list-style: none; display: grid; grid-template-columns: minmax(0, 1fr); }
.rs-items > li { padding-block: 10px; border-block-start: 1px solid var(--rule); }
.rs-items > li:first-child { border-block-start: 0; padding-block-start: 0; }
.rs-items strong { display: block; font-size: 15px; line-height: 24px; }
.rs :deep(.rs-par) { margin: 2px 0 0 !important; font-size: 14.5px; line-height: 23px; overflow-wrap: anywhere; }
.rs :deep(.rs-par + .rs-par) { margin-block-start: 7px !important; }
.rs :deep(.rs-math) { margin-block: 10px; padding-block: 2px; overflow-x: auto; overflow-y: hidden; text-align: center; }
.rs :deep(.katex-display) { margin: 0; }
.rs :deep(.katex) { font-size: 1.06em; }
.rs :deep(.pp-tex) { font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace); font-size: 13px; overflow-wrap: anywhere; }
.rs-table-wrap { overflow-x: auto; border-radius: 8px; border: 1px solid var(--rule); }
.rs-table { inline-size: 100%; border-collapse: collapse; font-size: 14px; line-height: 21px; }
.rs-table th, .rs-table td { padding: 8px 12px; text-align: start; border-block-end: 1px solid var(--rule); white-space: nowrap; }
.rs-table th { font-weight: 600; color: var(--muted); background: var(--surface); }
.rs-table tr:last-child td { border-block-end: 0; }
.rs-num { font-variant-numeric: tabular-nums; }
.rs-inline { font-size: 14.5px; line-height: 23px; }
.rs-intro { margin-block-end: 10px !important; color: var(--muted); font-size: 13.5px; line-height: 21px; }
.rs-missing { color: var(--muted); }
.rs-where { margin-inline-start: 8px; color: var(--muted); font-size: 12.5px; }
.rs-list { padding-inline-start: 1.3em !important; }
.rs-list li + li { margin-block-start: 4px; }
.rs-wrap { overflow-wrap: anywhere; }
.rs-better { display: block; color: var(--muted); font-size: 12.5px; line-height: 18px; }
.rs-win { font-weight: 600; }
.rs-fold > summary { display: flex; align-items: baseline; gap: 12px; list-style: none; cursor: pointer; font-size: 14.5px; line-height: 23px; }
.rs-fold > summary::-webkit-details-marker { display: none; }
.rs-fold-names { min-inline-size: 0; overflow-wrap: anywhere; }
.rs-fold-act { flex: none; color: var(--muted); font-size: 13px; text-decoration: underline; text-decoration-color: var(--rule); text-underline-offset: 4px; }
.rs-fold-act::before { content: attr(data-open); }
.rs-fold[open] > summary .rs-fold-act::before { content: attr(data-close); }
.rs-fold[open] > summary { margin-block-end: 10px; }
.rs-fold > summary:hover .rs-fold-act { color: var(--ink); }
.rs-score + .rs-score { margin-block-start: 14px; }
.rs-score-label { margin-block-end: 6px !important; color: var(--muted); font-size: 13px; line-height: 20px; }
.rs-table th .rs-better { font-weight: 400; }
.rs-lose { color: var(--muted); }
.rs-note { margin-block-start: 16px !important; padding-block-start: 12px; border-block-start: 1px solid var(--rule); color: var(--muted); font-size: 13px; line-height: 21px; }
@media (min-width: 960px) {
  .rs-data { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .rs-bt { grid-template-columns: repeat(2, minmax(0, 1fr)); column-gap: 40px; }
}
@media (max-width: 640px) {
  .rs-kvs > div, .rs-facts > div { grid-template-columns: minmax(0, 1fr); }
}
</style>
