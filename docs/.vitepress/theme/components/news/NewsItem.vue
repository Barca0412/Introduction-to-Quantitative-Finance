<script setup>
// One story's page (/news/item/<id>/), from its route params (scripts/site/news_pages.mjs,
// itemView): our summary, the most original report we have (the organisation's own release,
// else the earliest report we collected), the other reports by time, related stories and
// papers, and the stories before and after it in the same week. Complete without JavaScript.
// A merged-away id gets a forwarding page instead (newsRedirect; config.ts adds the redirect).
import { computed, onMounted, ref } from 'vue'
import { useData } from 'vitepress'
import { useI18n } from '../../i18n/index.js'
import BackLink from '../BackLink.vue'
import { newsShortDay } from './newsText.mjs'
import './news.css'
import { auth, loadAuth, signedIn } from '../../auth.js'
import LoginCut from '../auth/LoginCut.vue'
import { beforeElement } from '../auth/cut.mjs'
import SaveReading from '../auth/SaveReading.vue'

const { params } = useData()
const { t, link, code, fmt } = useI18n()
const item = computed(() => params.value?.newsItem || null)
const redirect = computed(() => params.value?.newsRedirect || null)
const itemHref = (id) => link(`/news/item/${id}/`)
const sep = computed(() => (code.value === 'zh' ? '、' : ', '))
const official = computed(() => item.value?.origin.type === 'official')
// '12-16 03:23' (Beijing time); a report whose source gave no time shows its day only.
const shortTime = (time) => (time ? time.slice(5) : '')
const langName = (lang) => (lang === code.value ? '' : t(lang === 'zh' ? 'news.itemLangZh' : 'news.itemLangEn'))
// 登录墙（用户 12-28 定）：正文照常渲染（网页源码里也有），没登录时从原始报道那一栏起渐渐盖毛玻璃，
// 不再一进页面就弹对话框。被盖的正文带 iqf-locked，结构化标记和 AI 截断版都按它来。
const root = ref(null)
const locked = computed(() => auth.ready && !signedIn.value)
const cutAt = () => beforeElement(root.value, root.value?.querySelector('.nwi-grid'))
onMounted(loadAuth)
</script>

<template>
  <div v-if="item" ref="root" class="page news nwi">
    <BackLink :to="link(`/news/${item.week}/`)" />

    <header class="nwi-head" :data-kind="item.kind">
      <p class="nw-story-kind"><i aria-hidden="true"></i><span>{{ item.kindName }}</span><span class="nw-story-date">{{ fmt.date(item.day) }}</span></p>
      <h1>{{ item.text }}</h1>
      <p v-if="item.other" class="nwi-other" lang="en">{{ item.other }}</p>
      <p class="nwi-facts">
        <span>{{ t('news.itemSources', { n: item.sources }) }}</span>
        <span v-if="item.domains.length">{{ t('news.itemDomains') }}{{ item.domains.join(sep) }}</span>
        <span>{{ t('news.itemIn') }} <a :href="link(`/news/${item.week}/`)">{{ t('news.itemInWeek', { week: item.weekName }) }}</a></span>
      </p>
      <SaveReading :title="item.text" />
    </header>

    <LoginCut :target="root" :cut="cutAt" :title="t('auth.read_news')" :lead="t('auth.prompt_news')" />
    <div class="nwi-grid iqf-locked" :inert="locked || undefined">
      <div class="nwi-main">
        <section class="nwi-origin" aria-labelledby="nwi-o">
          <h2 id="nwi-o" class="nwi-label">{{ official ? t('news.itemOrigin') : t('news.itemEarliest') }}</h2>
          <p class="nwi-pub"><b>{{ item.origin.name }}</b><small v-if="official" class="nw-tag is-official">{{ t('news.itemOfficial') }}</small><small v-if="item.origin.paywall" class="nw-tag">{{ t('news.paywall') }}</small></p>
          <p class="nwi-title" :lang="item.origin.lang === 'zh' ? 'zh-CN' : 'en'"><a :href="item.origin.url" target="_blank" rel="noopener nofollow">{{ item.origin.title }}</a></p>
          <p class="nwi-meta">
            <span v-if="item.origin.time">{{ item.origin.time }}{{ item.origin.time.length > 10 ? t('news.itemBeijing') : '' }}</span>
            <span v-if="item.origin.host">{{ item.origin.host }}</span>
            <span v-if="langName(item.origin.lang)">{{ langName(item.origin.lang) }}</span>
          </p>
          <p class="nwi-why">{{ official ? t('news.itemOriginWhy', { name: item.origin.name }) : t('news.itemEarliestWhy') }}</p>
          <p class="nwi-acts"><a class="btn btn-accent" :href="item.origin.url" target="_blank" rel="noopener nofollow">{{ t('news.itemRead') }}</a></p>
        </section>

        <section v-if="item.reports.length" class="nwi-sec" aria-labelledby="nwi-r">
          <div class="nwi-sec-head"><h2 id="nwi-r">{{ t('news.itemReports') }}</h2><p>{{ t('news.itemReportsLead', { n: item.reports.length }) }}</p></div>
          <ol class="nwi-reports">
            <li v-for="r in item.reports" :key="r.url">
              <time :datetime="r.published || undefined">{{ shortTime(r.time) }}</time>
              <span class="who">{{ r.name }}<small v-if="r.official" class="nw-tag is-official">{{ t('news.itemOfficial') }}</small><small v-if="r.paywall" class="nw-tag">{{ t('news.paywall') }}</small></span>
              <span><a :href="r.url" target="_blank" rel="noopener nofollow" :lang="r.lang === 'zh' ? 'zh-CN' : 'en'">{{ r.title }}</a><small v-if="langName(r.lang)" class="why">{{ langName(r.lang) }}</small></span>
            </li>
          </ol>
        </section>

        <p class="nwi-note">{{ t('news.note') }} <a :href="link('/contact')">{{ t('news.noteLink') }}</a>{{ t('news.noteAfter') }}</p>
      </div>

      <aside v-if="item.related.length || item.papers.length" class="nwi-side">
        <section v-if="item.related.length" class="nwi-sec" aria-labelledby="nwi-n">
          <div class="nwi-sec-head"><h2 id="nwi-n">{{ t('news.itemRelated') }}</h2></div>
          <ol class="nwi-rel">
            <li v-for="r in item.related" :key="r.id" :data-kind="r.kind">
              <p class="nw-story-kind"><i aria-hidden="true"></i><span>{{ r.kindName }}</span><span class="nw-story-date">{{ newsShortDay(code, r.day) }}</span></p>
              <a class="t" :href="itemHref(r.id)">{{ r.text }}</a>
              <p class="src">{{ r.source }}</p>
            </li>
          </ol>
        </section>
        <section v-if="item.papers.length" class="nwi-sec" aria-labelledby="nwi-p">
          <div class="nwi-sec-head"><h2 id="nwi-p">{{ t('news.itemPapers') }}</h2></div>
          <ol class="nwi-rel nwi-paper">
            <li v-for="p in item.papers" :key="p.slug">
              <a class="t" :href="link(`/arxiv/paper/${p.slug}/`)" lang="en">{{ p.title }}</a>
              <p v-if="p.summary" class="tl">{{ p.summary }}</p>
            </li>
          </ol>
          <a class="nwi-more" :href="link('/arxiv/')">{{ t('news.itemMorePapers') }}</a>
        </section>
      </aside>
    </div>

    <nav v-if="item.newer || item.older" class="nwi-pager" :aria-label="t('news.itemPager')">
      <a v-if="item.newer" :href="itemHref(item.newer.id)"><small>{{ t('news.itemNewer') }}</small><span>{{ item.newer.text }}</span></a><span v-else></span>
      <a v-if="item.older" class="next" :href="itemHref(item.older.id)"><small>{{ t('news.itemOlder') }}</small><span>{{ item.older.text }}</span></a>
    </nav>
  </div>

  <div v-else-if="redirect" class="page news nwi">
    <p class="nwi-moved">{{ t('news.itemMoved') }} <a :href="link(`/news/item/${redirect.to}/`)">{{ t('news.itemMovedGo') }}</a></p>
  </div>
</template>
