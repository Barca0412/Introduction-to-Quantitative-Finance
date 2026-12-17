<script setup>
import { onMounted, ref } from 'vue'
import { loadManifest } from '../radarData.js'
import { useI18n } from '../i18n/index.js'
const { t, link, path, fmt, code } = useI18n()
const latest = ref('')
const schedule = ref(null)
const tabs = [['radarOverview', '/arxiv/'], ['radarPapers', '/arxiv/papers'], ['radarNber', '/arxiv/nber'], ['radarTrends', '/arxiv/trends'], ['radarPeople', '/arxiv/people'], ['radarAbout', '/arxiv/about']]
const current = p => p === '/arxiv/people' ? /\/arxiv\/(people|institution|author)/.test(path.value) : p === '/arxiv/papers' ? /\/arxiv\/(papers$|archive\/)/.test(path.value) : path.value === p
// 周末或 arXiv 停发时，在日期后面补一句原因（文案来自 manifest.arxiv_schedule 的 short_zh / short_en）
const pause = () => schedule.value?.[`short_${code.value}`] || schedule.value?.short_en || ''
onMounted(async () => { try { const m = await loadManifest(); latest.value = m.latest_published_date || ''; schedule.value = m.arxiv_schedule || null } catch { latest.value = '' } })
</script>
<template><nav class="radar-tabs" :aria-label="t('radar.tabsLabel')"><a v-for="[key,p] in tabs" :key="p" class="tab" :href="link(p)" :aria-current="current(p) ? 'page' : undefined">{{ t(`site.${key}`) }}</a><span v-if="latest" class="radar-fresh">{{ t('radar.dataThrough', { date: fmt.monthDay(latest) }) }}<template v-if="pause()"> · {{ pause() }}</template></span></nav></template>
