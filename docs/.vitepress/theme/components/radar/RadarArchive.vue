<script setup>
// All papers by month: one month from its route params, or with `list`, the months.
// Built from the site data at build time, with a plain link to every paper page, so
// readers and search engines reach all of them without JavaScript.
import { computed, onMounted, ref } from 'vue'
import { useData, withBase } from 'vitepress'
import { data as snapshot } from '../../radarSnapshot.data.js'
import { data as months } from '../../radarArchive.data.js'
import { useI18n } from '../../i18n/index.js'
import { paperSitePath } from './paperLinks.mjs'
import { archiveTitle, monthName } from './archiveText.mjs'
import { auth, loadAuth, signedIn } from '../../auth.js'
import LoginCover from '../auth/LoginCover.vue'

const props = defineProps({ list: Boolean })
const { params } = useData()
const { t, link, code, fmt, isZh } = useI18n()
const archiveLead = computed(() => {
  const total = months.reduce((sum, m) => sum + m.count, 0)
  const stats = snapshot?.officialConferences
  return t('auth.coverArchiveLead', {
    n: fmt.number(total),
    verified: snapshot?.total === total && stats?.count ? t('auth.officialConferences', { n: fmt.number(stats.count), venues: stats.venues }) : '',
  })
})
const month = computed(() => params.value?.archive || null)
const monthHref = (id) => link(`/arxiv/archive/${id}/`)
const paperHref = (p) => withBase(paperSitePath(p.slug, code.value))
// Within one month the day is enough; the page of older papers needs the year too.
const dateText = (d) => (d.length <= 4 ? d : month.value.id === 'earlier' ? fmt.date(d) : fmt.monthDay(d))
// 登录墙样稿（用户 12-27 定）：和论文列表一起锁。网页里照旧写着每篇论文的链接，搜索引擎照常收录；
// 浏览器里没登录时，从导语下面盖半透明毛玻璃和登录表单，面包屑、标题、导语露在外面。
const lead = ref(null)
const locked = computed(() => auth.ready && !signedIn.value)
onMounted(loadAuth)
const yearOnly = computed(() => month.value?.id.endsWith('-01') && month.value.papers.some((p) => p.date.length === 4))
</script>

<template>
  <article class="page archive">
    <nav class="ar-crumbs" :aria-label="t('paperPage.crumbsLabel')"><a :href="link('/arxiv/')">{{ t('paperPage.crumbRadar') }}</a><span aria-hidden="true"> / </span><a :href="link('/arxiv/papers')">{{ t('paperPage.crumbPapers') }}</a><span aria-hidden="true"> / </span><a v-if="!props.list" :href="link('/arxiv/archive/')">{{ t('paperArchive.crumb') }}</a><span v-else>{{ t('paperArchive.crumb') }}</span></nav>
    <template v-if="props.list">
      <h1>{{ t('paperArchive.listTitle') }}</h1>
      <p ref="lead" class="ar-lead">{{ t('paperArchive.listLead') }}</p>
      <LoginCover v-if="locked" :below="lead" :title="t('auth.coverArchiveTitle')" :lead="archiveLead" />
      <ul v-if="months.length" class="ar-months" :inert="locked || undefined">
        <li v-for="m in months" :key="m.id"><a :href="monthHref(m.id)"><span>{{ monthName(code, m.id) }}</span><small>{{ t('paperArchive.count', { n: m.count, core: m.core }) }}<template v-if="m.current"> · {{ t('paperArchive.current') }}</template></small></a></li>
      </ul>
      <p v-else class="ar-lead">{{ t('paperArchive.empty') }}</p>
    </template>
    <template v-else-if="month">
      <h1>{{ archiveTitle(code, month) }}</h1>
      <p ref="lead" class="ar-lead">{{ t('paperArchive.lead', { n: month.count, core: month.core, current: month.current }) }}<template v-if="yearOnly">{{ isZh ? '' : ' ' }}{{ t('paperArchive.yearOnly') }}</template></p>
      <LoginCover v-if="locked" :below="lead" :title="t('auth.coverArchiveTitle')" :lead="t('auth.coverArchiveMonthLead', { month: monthName(code, month.id) })" />
      <ol class="ar-papers" :inert="locked || undefined">
        <li v-for="p in month.papers" :key="p.slug">
          <p class="ar-meta">{{ dateText(p.date) }}<template v-if="p.core"> · {{ t('paperArchive.core') }}</template></p>
          <div><a class="ar-title" :href="paperHref(p)" lang="en">{{ p.title }}</a><p v-if="p.summary" class="ar-summary">{{ p.summary }}</p></div>
        </li>
      </ol>
      <nav class="ar-pager" :inert="locked || undefined" :aria-label="t('paperArchive.otherMonths')"><a v-if="month.older" :href="monthHref(month.older)">← {{ monthName(code, month.older) }}</a><a :href="link('/arxiv/archive/')">{{ t('paperArchive.allMonths') }}</a><a v-if="month.newer" :href="monthHref(month.newer)">{{ monthName(code, month.newer) }} →</a></nav>
      <p class="ar-note">{{ t('paperPage.note') }}</p>
    </template>
  </article>
</template>

<style scoped>
.archive { max-inline-size: 860px; padding-block: 40px 64px; color: var(--ink); overflow-wrap: anywhere; }
.archive :where(p, h1, ol, ul) { margin: 0; }
.archive :where(ol, ul) { list-style: none; padding: 0; }
.archive a { color: inherit; text-decoration: underline; text-decoration-color: var(--control, var(--rule)); text-underline-offset: 4px; }
.archive a:hover { text-decoration-color: currentColor; }
.ar-crumbs, .ar-crumbs a { font-size: 13.5px; color: var(--muted); }
.archive h1 { margin-block-start: 16px; font-size: clamp(26px, 4vw, 34px); line-height: 1.25; font-weight: 600; letter-spacing: -.01em; }
.ar-lead { margin-block-start: 14px !important; font-size: 16px; line-height: 26px; color: var(--muted); }
.ar-months, .ar-papers { margin-block-start: 24px !important; }
.ar-months li + li { border-block-start: 1px solid var(--rule); }
.ar-months a { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 2px 20px; padding-block: 12px; text-decoration: none; }
.ar-months span { font-size: 17px; line-height: 25px; font-weight: 600; }
.ar-months a:hover span { text-decoration: underline; text-underline-offset: 4px; }
.ar-months small { color: var(--muted); font-size: 13.5px; line-height: 25px; }
.ar-papers li { display: grid; grid-template-columns: 112px minmax(0, 1fr); gap: 16px; padding-block: 14px; border-block-start: 1px solid var(--rule); }
.ar-meta { color: var(--muted); font-size: 13.5px; line-height: 25px; font-variant-numeric: tabular-nums; }
.ar-title { font-family: var(--font-serif, 'Source Serif 4', Georgia, serif); font-size: 17px; line-height: 25px; font-weight: 600; text-decoration: none !important; }
.ar-title:hover { text-decoration: underline !important; }
.ar-summary { margin-block-start: 4px !important; font-size: 14.5px; line-height: 23px; }
.ar-pager { display: flex; flex-wrap: wrap; gap: 20px; margin-block-start: 28px; font-size: 14.5px; }
.ar-note { margin-block-start: 28px !important; color: var(--muted); font-size: 13.5px; line-height: 22px; }
@media (max-width: 640px) {
  .ar-papers li { grid-template-columns: 1fr; gap: 2px; }
}
</style>
