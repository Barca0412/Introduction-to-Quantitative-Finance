<script setup>
// 一份监管文件的单篇页（/regulation/<id>/，12-28 用户要求）：基本信息、适用对象、主要内容、对金融机构的要求、
// 关键日期、同一条线上的其他文件、站内报道和机构原文。数据由 scripts/site/regulation.mjs 的 regulationRoutes 生成，
// 页面不靠 JavaScript 也完整。登录墙：主要内容露前两条，往下渐渐盖毛玻璃。
import { computed, onMounted, ref } from 'vue'
import { useData } from 'vitepress'
import { useI18n } from '../../i18n/index.js'
import BackLink from '../BackLink.vue'
import LoginCut from '../auth/LoginCut.vue'
import { beforeElement } from '../auth/cut.mjs'
import { loadAuth } from '../../auth.js'
import { regions, types, statuses, langs } from './regulation.mjs'
import '../events/events.css'
import './regulation.css'

const { params } = useData()
const { t, link, code } = useI18n()
const doc = computed(() => params.value?.regDoc || null)
const L = computed(() => code.value !== 'zh')
const name = (pair) => (Array.isArray(pair) ? pair[L.value ? 1 : 0] : pair)
const fullDate = (d) => (L.value
  ? new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(d + 'T00:00:00Z'))
  : `${d.slice(0, 4)} 年 ${Number(d.slice(5, 7))} 月 ${Number(d.slice(8))} 日`)
const docHref = (id) => link(`/regulation/${id}/`)
const newsHref = (n) => (n.id ? link(`/news/item/${n.id}/`) : link(`/news/${n.week}/`) + `#story-${n.key}`)

// 关键日期：原文里写的日期，加上数据里的分阶段适用日；同一天只留一条
const dates = computed(() => {
  const d = doc.value
  if (!d) return []
  const out = [...d.dates, ...d.milestones]
  const seen = new Set()
  return out.filter((x) => (seen.has(x.date + x.note) ? false : seen.add(x.date + x.note))).sort((a, b) => a.date.localeCompare(b.date))
})

const root = ref(null)
// 主要内容露前两条；没有要点时，从「同一条线」起要登录
const cutAt = () => {
  const el = root.value
  if (!el) return null
  return beforeElement(el, el.querySelector('.rgi-points li:nth-child(3), .rgi-finance, .rgi-chain'))
}
onMounted(loadAuth)
</script>

<template>
  <div v-if="doc" ref="root" class="page regulation rgi">
    <BackLink :to="link('/regulation/')" />
    <LoginCut :target="root" :cut="cutAt" :title="t('auth.cutRegItemTitle')" :lead="t('auth.cutRegItemLead')" />

    <header class="rgi-head">
      <p class="rgi-kicker">{{ name(regions[doc.region]) }}　{{ doc.issuer }}</p>
      <h1>{{ doc.title }}</h1>
      <p v-if="doc.other" class="rgi-other" lang="en">{{ doc.other }}</p>
      <dl class="rgi-facts">
        <div><dt>{{ t('regulation.itemType') }}</dt><dd><span class="rg-type" :class="doc.binding">{{ name(types[doc.type]) }}</span></dd></div>
        <div><dt>{{ t('regulation.itemStatus') }}</dt><dd>{{ name(statuses[doc.status]) }}</dd></div>
        <div><dt>{{ t('regulation.itemDate') }}</dt><dd>{{ fullDate(doc.date) }}</dd></div>
        <div v-if="doc.effective"><dt>{{ t('regulation.itemEffective') }}</dt><dd>{{ fullDate(doc.effective) }}</dd></div>
        <div v-if="doc.comment_until"><dt>{{ t('regulation.itemComment') }}</dt><dd>{{ fullDate(doc.comment_until) }}</dd></div>
        <div v-if="doc.ref"><dt>{{ t('regulation.itemRef') }}</dt><dd>{{ doc.ref }}</dd></div>
        <div><dt>{{ t('regulation.itemLang') }}</dt><dd>{{ name(langs[doc.lang]) }}</dd></div>
      </dl>
      <p class="rgi-summary">{{ doc.summary }}</p>
      <p v-if="doc.note" class="rgi-note">{{ doc.note }}</p>
    </header>

    <div class="rgi-grid">
      <div class="rgi-main iqf-locked">
        <template v-if="doc.read">
          <section class="rgi-sec">
            <h2>{{ t('regulation.itemScope') }}</h2>
            <p>{{ doc.scope }}</p>
          </section>
          <section class="rgi-sec">
            <h2>{{ t('regulation.itemPoints') }}</h2>
            <ol class="rgi-points">
              <li v-for="(p, i) in doc.points" :key="i"><span class="rgi-n num">{{ i + 1 }}</span><p>{{ p }}</p></li>
            </ol>
          </section>
          <section v-if="doc.finance.length" class="rgi-sec rgi-finance">
            <h2>{{ t('regulation.itemFinance') }}</h2>
            <ul><li v-for="(p, i) in doc.finance" :key="i">{{ p }}</li></ul>
          </section>
        </template>
        <p v-else class="rgi-unread">{{ t('regulation.itemUnread') }}</p>

        <section v-if="dates.length" class="rgi-sec">
          <h2>{{ t('regulation.itemDates') }}</h2>
          <ol class="rgi-dates">
            <li v-for="d in dates" :key="d.date + d.note"><time :datetime="d.date">{{ fullDate(d.date) }}</time><span>{{ d.note }}</span></li>
          </ol>
        </section>

        <section v-if="doc.chain.length > 1" class="rgi-sec rgi-chain">
          <h2>{{ t('regulation.itemChain') }}</h2>
          <p class="rgi-lead">{{ t('regulation.itemChainLead', { title: doc.chainTitle }) }}</p>
          <ol class="rgi-steps">
            <li v-for="c in doc.chain" :key="c.id" :class="{ current: c.current }">
              <time :datetime="c.date">{{ fullDate(c.date) }}</time>
              <span class="rg-type" :class="types[c.type][2]">{{ name(types[c.type]) }}</span>
              <span v-if="c.current" class="rgi-title">{{ c.title }}<small>{{ t('regulation.itemCurrent') }}</small></span>
              <a v-else class="rgi-title" :href="docHref(c.id)">{{ c.title }}</a>
            </li>
          </ol>
        </section>
      </div>

      <aside class="rgi-side">
        <section class="ev-box">
          <h2>{{ t('regulation.itemSource') }}</h2>
          <p>{{ t('regulation.itemSourceLead', { date: doc.checked }) }}</p>
          <a class="ev-btn accent" :href="doc.source" target="_blank" rel="noopener">{{ t('regulation.sourceLink', { lang: !L || doc.lang !== 'en' ? name(langs[doc.lang]) : '' }) }}</a>
        </section>
        <section v-if="doc.news" class="ev-box">
          <h2>{{ t('regulation.itemNews') }}</h2>
          <p><a :href="newsHref(doc.news)">{{ t('regulation.newsLink', { date: fullDate(doc.news.day) }) }}</a></p>
        </section>
      </aside>
    </div>
  </div>
</template>

<style scoped>
.rgi { padding-block-end: 64px; }
.rgi-head { margin-block-start: 20px; }
.rgi-kicker { font-size: 14px; color: var(--muted); }
.rgi-head h1 { margin-block-start: 8px; font-size: clamp(1.75rem, 3.2vw, 2.4rem); line-height: 1.25; font-weight: 700; text-wrap: pretty; }
.rgi-other { margin-block-start: 8px; font-size: 15px; color: var(--muted); line-height: 1.5; }
.rgi-facts { display: flex; flex-wrap: wrap; gap: 12px 32px; margin-block-start: 24px; padding-block: 14px; border-block: 1px solid var(--rule); }
.rgi-facts div { display: grid; gap: 4px; }
.rgi-facts dt { font-size: 12.5px; color: var(--muted); }
.rgi-facts dd { font-size: 14.5px; font-weight: 600; }
.rgi-facts .rg-type { font-weight: 500; display: inline-block; }
.rgi-summary { margin-block-start: 20px; font-size: 16.5px; line-height: 1.75; }
.rgi-note { margin-block-start: 8px; font-size: 14px; color: var(--muted); line-height: 1.65; }
.rgi-grid { display: grid; grid-template-columns: minmax(0, 8fr) minmax(0, 4fr); column-gap: 56px; align-items: start; margin-block-start: 16px; }
.rgi-sec { margin-block-start: 36px; }
.rgi-sec h2 { font-size: 1.2rem; font-weight: 650; padding-block-end: 10px; border-block-end: 1px solid var(--ink); }
.rgi-sec > p { margin-block-start: 14px; font-size: 15.5px; line-height: 1.75; }
.rgi-lead { color: var(--muted); font-size: 14px !important; }
.rgi-points { list-style: none; padding: 0; margin: 0; }
.rgi-points li { display: grid; grid-template-columns: 28px minmax(0, 1fr); gap: 8px; padding-block: 14px; border-block-end: 1px solid var(--rule); }
.rgi-points p { font-size: 15.5px; line-height: 1.75; }
.rgi-n { font-weight: 650; color: var(--muted); line-height: 1.75; }
.rgi-finance ul { margin: 14px 0 0; padding-inline-start: 1.2em; }
.rgi-finance li { font-size: 15.5px; line-height: 1.75; margin-block-end: 6px; }
.rgi-dates, .rgi-steps { list-style: none; padding: 0; margin: 0; }
.rgi-dates li { display: grid; grid-template-columns: 150px minmax(0, 1fr); gap: 12px; padding-block: 11px; border-block-end: 1px solid var(--rule); font-size: 15px; line-height: 1.6; }
.rgi-dates time { font-weight: 600; }
.rgi-steps li { display: grid; grid-template-columns: 130px auto minmax(0, 1fr); gap: 12px; align-items: baseline; padding-block: 12px; border-block-end: 1px solid var(--rule); font-size: 15px; line-height: 1.6; }
.rgi-steps time { color: var(--muted); font-size: 14px; }
.rgi-steps .current .rgi-title { font-weight: 650; }
.rgi-steps small { margin-inline-start: 8px; font-size: 12.5px; color: var(--muted); font-weight: 400; }
.rgi-steps a { color: var(--ink); text-decoration: underline; text-decoration-color: var(--rule); text-underline-offset: 3px; }
.rgi-steps a:hover { text-decoration-color: var(--ink); }
.rgi-unread { margin-block-start: 32px; padding: 14px 16px; border: 1px solid var(--rule); border-radius: 6px; font-size: 14.5px; color: var(--muted); }
.rgi-side { display: grid; gap: 16px; margin-block-start: 36px; }
.rgi-side .ev-btn { justify-self: start; }
@media (max-width: 900px) {
  .rgi-grid { grid-template-columns: minmax(0, 1fr); }
  .rgi-steps li { grid-template-columns: minmax(0, 1fr); gap: 4px; }
  .rgi-dates li { grid-template-columns: 110px minmax(0, 1fr); }
}
</style>
