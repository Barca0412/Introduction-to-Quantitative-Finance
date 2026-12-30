<script setup>
// One paper in the computer-science conference lists (CsConferences.vue, CsVenuePage.vue): awards
// and talks, the AI mark and topic tags, the Chinese title over the English one, our one-line
// summary, authors, and links to the paper's page on this site and the source.
import { computed } from 'vue'
import { withBase } from 'vitepress'
import { useI18n } from '../../i18n/index.js'
import { libraryPaperPath, paperSitePath } from '../radar/paperLinks.mjs'
import { awardLabel } from './csPaper.mjs'

const props = defineProps({ row: { type: Object, required: true }, labels: { type: Object, default: () => ({ tt: {}, m: {} }) }, showVenue: Boolean, venueName: { type: String, default: '' } })
const { t, isZh, code } = useI18n()
const r = computed(() => props.row)
const label = (kind, id) => (props.labels[kind]?.[id] || [id, id])[isZh.value ? 0 : 1]
const authors = computed(() => (r.value.a.length > 4 ? `${r.value.a.slice(0, 4).join(', ')}${isZh.value ? ' 等' : ' et al.'}` : r.value.a.join(', ')))
const radarHref = computed(() => (r.value.radar ? withBase(paperSitePath(r.value.radar, code.value)) : ''))
const pageHref = computed(() => radarHref.value || (r.value.p ? withBase(libraryPaperPath(r.value.p, code.value)) : ''))
const zhTitle = computed(() => (isZh.value && r.value.tz ? r.value.tz : ''))
</script>

<template>
  <li class="rc-row cc-row">
    <div class="rc-body">
      <div class="ol-tags cc-tags">
        <a v-for="(a, i) in r.aw || []" :key="i" :class="a.k === 'award' ? 'cc-award' : 'cc-talk'" :href="a.u || undefined" target="_blank" rel="noopener" :title="a.n">{{ awardLabel(a, r.year, isZh) }}</a>
        <span v-if="showVenue" lang="en">{{ venueName }} {{ r.year }}</span>
        <span :class="{ 'ol-ai': r.ai === 'yes' }">{{ t(`resources.ccAi_${r.ai}`) }}</span>
        <span v-if="r.track !== 'main'">{{ t(`resources.ccTrack_${r.track}`) }}</span>
        <span v-for="x in (r.tt || []).filter((m) => m !== 'other')" :key="x">{{ label('tt', x) }}</span>
        <span v-for="x in (r.m || []).filter((m) => m !== 'other')" :key="x">{{ label('m', x) }}</span>
      </div>
      <template v-if="zhTitle">
        <a class="rc-title" :href="pageHref || r.u" :target="pageHref ? undefined : '_blank'" :rel="pageHref ? undefined : 'noopener'">{{ zhTitle }}</a>
        <span class="ol-orig" lang="en">{{ r.t }}</span>
      </template>
      <a v-else class="rc-title" :href="pageHref || r.u" :target="pageHref ? undefined : '_blank'" :rel="pageHref ? undefined : 'noopener'" lang="en">{{ r.t }}</a>
      <span class="ol-orig ol-authors" lang="en">{{ authors }}</span>
      <span v-if="isZh && r.tl" class="rc-note">{{ r.tl }}</span>
    </div>
    <span class="rc-acts">
      <a v-if="r.radar" class="rc-pdf" :href="radarHref">{{ t('resources.ccRadar') }}</a>
      <a v-else-if="r.p" class="rc-pdf" :href="pageHref">{{ t('resources.ccPage') }}</a>
      <a class="rc-pdf" :href="r.u" target="_blank" rel="noopener">{{ t('resources.ccOriginal') }}</a>
    </span>
  </li>
</template>

<style scoped>
.cc-row { grid-template-columns: minmax(0, 1fr) auto; }
/* 标签和标题之间留一点空 */
.cc-tags { margin-block-end: 3px; }
/* 获奖：黄点加细边框；口头报告、亮点报告只有细边框（样稿 D） */
.ol-tags .cc-award, .ol-tags .cc-talk { display: inline-flex; align-items: center; gap: 6px; block-size: 22px; padding-inline: 8px; line-height: 1; border-radius: 999px; border: 1px solid var(--ink); color: var(--ink); text-decoration: none; }
.ol-tags .cc-award { font-weight: 600; }
.ol-tags .cc-award::before { content: ''; inline-size: 7px; block-size: 7px; border-radius: 50%; background: var(--accent); border: 1.5px solid var(--ink); }
@media (max-width: 640px) { .cc-row { grid-template-columns: minmax(0, 1fr); } }
</style>
