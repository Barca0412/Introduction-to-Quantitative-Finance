<script setup>
// "本周速览": one week's numbers, the mix of the five kinds, and stories per day.
import { computed } from 'vue'
import { useI18n } from '../../i18n/index.js'
import { newsRange, newsWeekNo } from './newsText.mjs'
import { gateLink, signedIn } from '../../auth.js'

const props = defineProps({ week: { type: Object, default: null }, href: { type: String, default: '' } })
const { t, code } = useI18n()
const total = computed(() => (props.week?.kinds || []).reduce((n, k) => n + k.n, 0))
const peak = computed(() => Math.max(1, ...(props.week?.bars || []).map((b) => b.n)))
const pct = (n) => `${(n / Math.max(1, total.value)) * 100}%`
</script>

<template>
  <aside class="nw-dash">
    <div class="nw-dash-head">
      <h2>{{ t('news.dashTitle') }}</h2>
      <p v-if="week"><a v-if="href" :href="href" :class="{ 'vp-raw': !signedIn }" @click="gateLink('newsWeek', $event)">{{ t('news.dashIssue', { n: newsWeekNo(week).no, range: newsRange(code, week) }) }}</a><template v-else>{{ t('news.dashIssue', { n: newsWeekNo(week).no, range: newsRange(code, week) }) }}</template></p>
    </div>
    <p v-if="!week" class="nw-dash-empty">{{ t('news.dashEmpty') }}</p>
    <template v-else>
      <dl class="nw-stats">
        <div><dt>{{ t('news.statEvents') }}</dt><dd><b>{{ week.events }}</b>{{ t('news.unitEvents') }}</dd></div>
        <div><dt>{{ t('news.statSources') }}</dt><dd><b>{{ week.sources }}</b>{{ t('news.unitSources') }}</dd></div>
        <div><dt>{{ t('news.statCollected') }}</dt><dd><b>{{ week.collected }}</b>{{ t('news.unitItems') }}</dd></div>
      </dl>
      <div v-if="total" class="nw-mix">
        <h3>{{ t('news.mixTitle') }}</h3>
        <div class="nw-mix-bar" aria-hidden="true"><span v-for="k in week.kinds.filter((k) => k.n)" :key="k.kind" :data-kind="k.kind" :style="{ flexBasis: pct(k.n) }"></span></div>
        <ul class="nw-mix-legend">
          <li v-for="k in week.kinds" :key="k.kind" :data-kind="k.kind" :class="{ 'is-zero': !k.n }"><i aria-hidden="true"></i><span>{{ k.name }}</span><b>{{ k.n }}</b></li>
        </ul>
      </div>
      <div class="nw-days">
        <h3>{{ t('news.barsTitle') }}</h3>
        <ol class="nw-days-plot">
          <li v-for="b in week.bars" :key="b.day" :class="{ 'is-today': b.today, 'is-future': b.future }" :aria-label="t('news.barLabel', { day: b.short, n: b.n })">
            <span class="nw-days-n">{{ b.future ? '' : b.n }}</span>
            <span class="nw-days-bar" :style="{ blockSize: `${b.future ? 0 : Math.max(b.n ? 6 : 2, (b.n / peak) * 72)}px` }"></span>
            <span class="nw-days-label">{{ b.label }}</span>
          </li>
        </ol>
      </div>
    </template>
  </aside>
</template>
