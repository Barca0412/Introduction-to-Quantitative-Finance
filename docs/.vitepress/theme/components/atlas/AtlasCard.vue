<script setup>
// 一项里程碑的详情：悬停时出现在页面右下角，点击后固定，直到点关闭。四张图共用。
import { computed } from 'vue'
import { useI18n } from '../../i18n/index.js'
import { shortNumber } from './layout.mjs'

const props = defineProps({ entry: { type: Object, required: true }, byId: { type: Object, required: true }, pinned: { type: Boolean, default: false } })
const emit = defineEmits(['close', 'pick'])
const { t, code, link, pick } = useI18n()

const orgs = computed(() => (code.value !== 'zh' && props.entry.org_en.length ? props.entry.org_en : props.entry.org).join(code.value === 'zh' ? '、' : ', '))
const parents = computed(() => props.entry.from.map((item) => ({ ...item, entry: props.byId.get(item.id) })).filter((item) => item.entry))
const stats = computed(() => ['stars', 'cites'].filter((name) => Number.isFinite(props.entry[name])).map((name) => ({ name, value: shortNumber(props.entry[name], code.value) })))
const hfUrl = computed(() => (props.entry.hf ? `https://huggingface.co/${props.entry.hf_kind === 'models' ? '' : `${props.entry.hf_kind}/`}${props.entry.hf}` : ''))
</script>

<template>
<aside class="atlas-card" :class="{ pinned }" :data-lane="entry.lane" :aria-label="t('atlas.card')">
  <button v-if="pinned" type="button" class="ac-close" :aria-label="t('atlas.close')" @click="emit('close')">×</button>
  <div class="ac-body" :key="entry.id">
    <p class="ac-meta"><i></i>{{ t(`atlas.lane.${entry.lane}`) }} · {{ t(`atlas.kind.${entry.kind}`) }} · {{ entry.date }} · {{ entry.open ? t('atlas.open') : t('atlas.closed') }}</p>
    <h3>{{ entry.name }}</h3>
    <p v-if="entry.title && entry.title !== entry.name" class="ac-title serif">{{ entry.title }}</p>
    <p class="ac-org">{{ orgs }}<template v-if="entry.venue"> · {{ entry.venue }}</template></p>
    <p class="ac-line">{{ pick(entry.zh, entry.en) }}</p>
    <p v-if="entry.basis?.length" class="ac-rel">{{ t('atlas.basis') }}：{{ entry.basis.map((b) => t(`atlas.basisName.${b}`)).join(code === 'zh' ? '、' : ', ') }}</p>
    <p v-if="entry.base.length" class="ac-rel">{{ t('atlas.base') }}：{{ entry.base.join(code === 'zh' ? '、' : ', ') }}</p>
    <p v-if="parents.length" class="ac-rel">{{ t('atlas.from') }}：<template v-for="(item, i) in parents" :key="item.id"><template v-if="i">{{ code === 'zh' ? '、' : ', ' }}</template><button type="button" @click="emit('pick', item.id)">{{ item.entry.name }}</button><span>（{{ item.evidence === 'explicit' ? t('atlas.explicit') : t('atlas.lineage') }}）</span></template></p>
    <ul v-if="stats.length" class="ac-stats"><li v-for="s in stats" :key="s.name"><b>{{ s.value }}</b> {{ t(`atlas.stat.${s.name}`) }}</li></ul>
    <p class="ac-links">
      <a v-if="entry.paper" :href="entry.paper" target="_blank" rel="noopener">{{ t('atlas.paper') }} ↗</a>
      <a v-if="entry.github" :href="`https://github.com/${entry.github}`" target="_blank" rel="noopener">{{ t('atlas.code') }} ↗</a>
      <a v-if="hfUrl" :href="hfUrl" target="_blank" rel="noopener">{{ t('atlas.model') }} ↗</a>
      <a v-if="!entry.paper && !entry.github" :href="entry.source" target="_blank" rel="noopener">{{ t('atlas.source') }} ↗</a>
      <a v-if="entry.fd[0] && entry.fd[0] !== 'general'" :href="link(`/arxiv/topic/${entry.fd[0]}/`)">{{ t('atlas.radarLink') }} →</a>
    </p>
  </div>
</aside>
</template>
