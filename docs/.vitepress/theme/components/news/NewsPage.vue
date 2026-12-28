<script setup>
// The news pages: with `list`, /news/ (this week at a glance, top stories, the last 7 days,
// issues, sources); otherwise one weekly issue from its route params (/news/<week>/).
// Built at build time from data/news/site.json; the page is complete without JavaScript
// (the day and kind filters only hide stories).
import { computed, onMounted, ref } from 'vue'
import { useData, withBase } from 'vitepress'
import { useI18n } from '../../i18n/index.js'
import { openSubscribe } from '../../subscribe.js'
import { data as allNews } from '../../news.data.js'
import NewsDash from './NewsDash.vue'
import NewsRow from './NewsRow.vue'
import RssCard from './RssCard.vue'
import { NEWS_KINDS, kindName, newsFeedPath, newsRange, newsWeekNo } from './newsText.mjs'
import { data as soonDeadlines } from '../../eventsSoon.data.js'
import { moments, startDay, upcoming, countdown } from '../events/events.mjs'
import './news.css'

const props = defineProps({ list: Boolean })
const { params } = useData()
const { t, link, code, fmt } = useI18n()
const index = computed(() => allNews[code.value] || allNews.zh || { days: [], weeks: [], groups: [] })
const week = computed(() => (props.list ? index.value.current : params.value?.news) || null)
const weekHref = (id) => link(`/news/${id}/`)
const feed = computed(() => withBase(newsFeedPath(code.value)))
// The English radar has a page per week; otherwise the paper list filtered to that week.
const radarHref = (w) => (code.value !== 'zh' && w.radar ? link(`/arxiv/weekly/${w.id}/`) : `${link('/arxiv/papers')}?range=week&date=${w.from}`)

// the last 7 days, filtered by day and kind
const day = ref('')
const kind = ref('')
const kinds = computed(() => NEWS_KINDS.filter((k) => index.value.days.some((d) => d.events.some((e) => e.kind === k))))
const days = computed(() => index.value.days
  .filter((d) => !day.value || d.day === day.value)
  .map((d) => ({ ...d, events: d.events.filter((e) => !kind.value || e.kind === kind.value) }))
  .filter((d) => d.events.length))
// 12-28 用户定：筛选要登录；整周的页面读到「本周要闻」为止，往下要登录
const pickKind = (k) => requireLogin('newsFilter', () => { kind.value = k })
const pickDay = (d) => requireLogin('newsFilter', () => { day.value = d })
const root = ref(null)
const weekCut = () => beforeElement(root.value, root.value?.querySelector('.nw-block[data-kind], .nw-more'))
const shownCount = computed(() => days.value.reduce((n, d) => n + d.events.length, 0))

// 首屏左下角「最近截稿」（12-23）：接下来三个官方截稿，倒计时按当前时间算（静态 HTML 先按构建时间）
const now = ref(soonDeadlines.built)
onMounted(() => { now.value = Date.now() })
const deadlines = computed(() => soonDeadlines.rows.filter((r) => upcoming(r, now.value)).slice(0, 3).map((r) => {
  const c = countdown(r, now.value)
  return { r, day: fmt.monthDay(startDay(r)), title: r.event.title[code.value === 'zh' ? 0 : 1], what: moments[r.kind][code.value === 'zh' ? 0 : 1],
    left: c.days === 0 ? t('events.today') : t('events.nearLeft', { d: c.days }), hot: c.days < 7 }
}))
</script>

<template>
  <div class="page news">
    <nav v-if="!props.list && week" class="nw-crumbs" :aria-label="t('site.crumbsLabel')"><a :href="link('/news/')">{{ t('news.crumb') }}</a><span aria-hidden="true"> / </span><span>{{ t('news.issueCrumb', { n: newsWeekNo(week).no }) }}</span></nav>

    <!-- head: title, lead and actions on the left; this week at a glance on the right -->
    <section class="nw-hero">
      <div class="nw-hero-text">
        <template v-if="props.list">
          <h1>{{ t('news.title') }}</h1>
          <p class="nw-lead m-long">{{ t('news.lead') }}</p>
          <p class="nw-lead m-short">{{ t('news.leadShort') }}</p>
        </template>
        <template v-else-if="week">
          <h1 class="is-issue">{{ t('news.issueTitle', { n: newsWeekNo(week).no }) }}</h1>
          <p class="nw-lead">{{ t('news.weekLead', { range: newsRange(code, week), sources: week.sources, collected: week.collected, relevant: week.relevant, events: week.events }) }}<template v-if="week.current"> {{ t('news.weekInProgress') }}</template></p>
        </template>
        <div class="nw-actions">
          <button type="button" class="btn btn-accent" @click="openSubscribe('news')">{{ t('news.subscribe') }}</button>
          <RssCard :feed="feed" />
          <a class="text-link" :href="props.list ? '#issues' : link('/news/')">{{ props.list ? t('news.issuesLink') : t('news.allIssues') }}</a>
        </div>
        <section v-if="props.list && deadlines.length" class="nw-deadlines" aria-labelledby="nw-dl">
          <h2 id="nw-dl"><span>{{ t('news.deadlinesTitle') }}</span><a :href="link('/events/')">{{ t('news.deadlinesAll') }} →</a></h2>
          <ol>
            <li v-for="d in deadlines" :key="d.r.id" :data-field="d.r.event.field">
              <a :href="link('/events/')"><span class="nw-dl-day num">{{ d.day }}</span><span class="nw-dl-t">{{ d.title }}<small>{{ d.what }}</small></span><b class="nw-dl-left" :class="{ hot: d.hot }">{{ d.left }}</b></a>
            </li>
          </ol>
        </section>
      </div>
      <NewsDash :week="week" :href="props.list && week ? weekHref(week.id) : ''" />
    </section>

    <!-- 本周要闻 -->
    <section v-if="week && week.top.length" class="nw-block">
      <div class="nw-block-head"><h2>{{ t('news.top') }}</h2><p>{{ t('news.topLead') }}</p></div>
      <div class="nw-cards" :class="`n${Math.min(week.top.length, 3)}`">
        <NewsRow v-for="e in week.top" :key="e.key" :e="e" card :anchor="!props.list" />
      </div>
    </section>

    <!-- /news/: the last 7 days -->
    <section v-if="props.list" class="nw-block">
      <div class="nw-block-head"><h2>{{ t('news.latest') }}</h2><p v-if="index.count">{{ t('news.latestCount', { n: shownCount }) }}</p></div>
      <p v-if="!index.days.length" class="nw-empty">{{ t('news.empty') }}</p>
      <template v-else>
        <div v-if="kinds.length > 1" class="nw-chips" role="group" :aria-label="t('news.filterLabel')">
          <button type="button" :aria-pressed="!kind" @click="pickKind('')">{{ t('news.all') }}</button>
          <button v-for="k in kinds" :key="k" type="button" :data-kind="k" :aria-pressed="kind === k" @click="pickKind(kind === k ? '' : k)"><i aria-hidden="true"></i>{{ kindName(code, k) }}</button>
        </div>
        <div class="nw-latest">
          <div class="nw-daytabs" role="group" :aria-label="t('news.dayTabsLabel')">
            <button type="button" :aria-pressed="!day" @click="pickDay('')"><b>{{ t('news.allDays') }}</b><small>{{ index.count }}</small></button>
            <button v-for="d in index.days" :key="d.day" type="button" :aria-pressed="day === d.day" @click="pickDay(day === d.day ? '' : d.day)"><b>{{ d.short }}</b><span>{{ d.weekday }}</span><small>{{ d.events.length }}</small></button>
          </div>
          <div class="nw-list">
            <p v-if="!days.length" class="nw-empty">{{ t('news.emptyKind') }}</p>
            <section v-for="d in days" :key="d.day" class="nw-day">
              <h3>{{ d.label }}</h3>
              <NewsRow v-for="e in d.events" :key="e.key" :e="e" />
            </section>
          </div>
        </div>
      </template>
    </section>

    <!-- one issue: the rest by kind -->
    <template v-else-if="week">
      <p v-if="!week.shown" class="nw-empty nw-block">{{ t('news.weekEmpty') }}</p>
      <section v-for="s in week.sections" :key="s.kind" class="nw-block" :data-kind="s.kind">
        <div class="nw-block-head"><h2 class="nw-kind-head"><i aria-hidden="true"></i>{{ s.name }}</h2><p>{{ t('news.issueCount', { n: s.events.length }) }}</p></div>
        <div class="nw-list"><NewsRow v-for="e in s.events" :key="e.key" :e="e" show-date no-kind anchor /></div>
      </section>
    </template>

    <!-- issues, sources, the paper radar -->
    <section id="issues" class="nw-more">
      <div class="nw-panel">
        <h2>{{ props.list ? t('news.issues') : t('news.allIssues') }}</h2>
        <nav v-if="!props.list && week" class="nw-pager" :aria-label="t('news.issues')">
          <a v-if="week.older" :href="weekHref(week.older)" :class="{ 'vp-raw': !signedIn }" @click="gateLink('newsWeek', $event)"><small>{{ t('news.older') }}</small></a>
          <a v-if="week.newer" :href="weekHref(week.newer)" :class="{ 'vp-raw': !signedIn }" @click="gateLink('newsWeek', $event)"><small>{{ t('news.newer') }}</small></a>
        </nav>
        <ul class="nw-issues">
          <li v-for="w in index.weeks.slice(0, 8)" :key="w.id"><a :href="weekHref(w.id)" :class="{ 'vp-raw': !signedIn }" @click="gateLink('newsWeek', $event)" :aria-current="!props.list && week && w.id === week.id ? 'page' : undefined"><b>{{ t('news.issueCrumb', { n: newsWeekNo(w).no }) }}</b><span>{{ w.range }}</span><small>{{ t('news.issueCount', { n: w.events }) }}<template v-if="w.current"> · {{ t('news.inProgress') }}</template></small></a></li>
        </ul>
      </div>
      <div class="nw-panel">
        <h2>{{ t('news.sourcesTitle') }}</h2>
        <p class="nw-panel-lead">{{ t('news.sourcesLead', { n: index.sourceTotal }) }}</p>
        <details v-for="g in index.groups" :key="g.group" class="nw-group">
          <summary><span>{{ g.name }}</span><b>{{ g.count }}</b></summary>
          <p>{{ g.names.join(code === 'zh' ? '、' : ', ') }}</p>
        </details>
      </div>
      <div class="nw-panel is-ink">
        <h2>{{ t('news.radarTitle') }}</h2>
        <p class="nw-panel-lead">{{ week && week.radar ? t('news.radarLine', { papers: week.radar.papers, core: week.radar.core }) : t('news.radarNone') }}</p>
        <a class="btn btn-accent" :href="week ? radarHref(week) : link('/arxiv/')">{{ t('news.radarGo') }}</a>
      </div>
    </section>

    <p class="nw-note">{{ t('news.note') }} <a :href="link('/contact')">{{ t('news.noteLink') }}</a>{{ t('news.noteAfter') }}</p>
  </div>
</template>
