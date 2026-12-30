<script setup>
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { loadManifest } from '../radarData.js'
import { useI18n } from '../i18n/index.js'
const { t, link, path, fmt, code } = useI18n()
const latest = ref('')
const schedule = ref(null)
const tabs = [['radarOverview', '/arxiv/'], ['radarPapers', '/arxiv/papers'], ['radarNber', '/arxiv/nber'], ['radarTrends', '/arxiv/trends'], ['radarPeople', '/arxiv/people'], ['radarAbout', '/arxiv/about']]
const bar = ref(null)
// 雷达各页都显示这排导航（12-28 起单篇论文、研究方向、问题、周报、常见问题页也显示，面包屑只留导航条上没有的那一层）
const visible = computed(() => /^\/arxiv\/(?:index|papers|nber|trends|people|about|faq|institution|author|archive(?:\/.*)?|paper\/.+|topic(?:\/.*)?|question\/.+|weekly(?:\/.*)?)?\/?$/.test(path.value))
function reveal() {
  const el = bar.value
  const tab = el?.querySelector('[aria-current]')
  if (!tab) return
  const rect = tab.getBoundingClientRect(), bounds = el.getBoundingClientRect()
  if (rect.left < bounds.left) el.scrollLeft -= bounds.left - rect.left + 12
  if (rect.right > bounds.right) el.scrollLeft += rect.right - bounds.right + 12
}
onMounted(reveal)
watch(path, () => nextTick(reveal))
// NBER 论文的单篇页亮「NBER」，其他单篇页、研究方向和问题页亮「论文」，常见问题亮「说明」
const current = p => p === '/arxiv/people' ? /\/arxiv\/(people|institution|author)/.test(path.value)
  : p === '/arxiv/papers' ? /\/arxiv\/(papers$|archive(\/|$)|paper\/(?!nber-)|topic(\/|$)|question\/)/.test(path.value)
  : p === '/arxiv/nber' ? path.value === p || /^\/arxiv\/paper\/nber-/.test(path.value)
  : p === '/arxiv/about' ? path.value === p || /^\/arxiv\/faq/.test(path.value)
  : path.value === p
// 周末或 arXiv 停发时，在日期后面补一句原因（文案来自 manifest.arxiv_schedule 的 short_zh / short_en）
const pause = () => schedule.value?.[`short_${code.value}`] || schedule.value?.short_en || ''
onMounted(async () => { try { const m = await loadManifest(); latest.value = m.latest_published_date || ''; schedule.value = m.arxiv_schedule || null } catch { latest.value = '' } })
</script>
<template><div v-if="visible" class="page radar-nav"><nav ref="bar" class="radar-tabs" :aria-label="t('radar.tabsLabel')"><a v-for="[key,p] in tabs" :key="p" class="tab" :href="link(p)" :aria-current="current(p) ? 'page' : undefined">{{ t(`site.${key}`) }}</a><span v-if="latest" class="radar-fresh">{{ t('radar.dataThrough', { date: fmt.monthDay(latest) }) }}<template v-if="pause()"> · {{ pause() }}</template></span></nav></div></template>
<style scoped>
.radar-nav { width: 100%; min-width: 0; padding-block-start: 20px; }
.radar-nav .radar-tabs { margin-block: 0; }
@media (max-width: 760px) {
  .radar-nav { padding-block-start: 4px; }
  .radar-nav .radar-tabs { gap: 16px; }
  .radar-nav .tab { font-size: 14px; }
}
</style>
