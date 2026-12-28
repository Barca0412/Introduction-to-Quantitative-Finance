<script setup>
// The condensed weekly digest (Chinese only): with `list`, /weekly/ (every issue); otherwise one
// issue from its route params (/weekly/<week>/, scripts/site/weekly_digest.mjs).
//
// Two layouts are on trial, the same two as the e-mail templates: 简报 (a: a numbered list
// under a dark band) and 报纸 (b: a front page). The reader can switch; the choice is kept in
// localStorage, and ?v=a / ?v=b picks one for a shared link. The page is complete without
// JavaScript (layout a).
import { computed, onMounted, ref } from 'vue'
import { useData, withBase } from 'vitepress'
import { useI18n } from '../../i18n/index.js'
import { signedIn } from '../../auth.js'
import { openSubscribe } from '../../subscribe.js'
import { data as issues } from '../../weekly.data.js'
import { paperSitePath } from '../radar/paperLinks.mjs'
import './weekly.css'

const props = defineProps({ list: Boolean })
const { params } = useData()
const { link } = useI18n()
const d = computed(() => (props.list ? null : params.value?.weekly || null))

const LAYOUTS = [['a', '简报'], ['b', '报纸']]
const STORE = 'iqf-weekly-layout'
const layout = ref('a')
onMounted(() => {
  let saved = null
  try { saved = localStorage.getItem(STORE) } catch { /* private mode */ }
  const asked = new URLSearchParams(location.search).get('v')
  const pick = [asked, saved].find((v) => v === 'a' || v === 'b')
  if (pick) layout.value = pick
})
function choose(v) {
  layout.value = v
  try { localStorage.setItem(STORE, v) } catch { /* private mode */ }
}

const WD = '一二三四五六日'
const shortDay = (iso) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`
const weekday = (iso) => `周${WD[(new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7]}`
const dates = (w) => `${w.from.slice(0, 4)}.${w.from.slice(5).replace('-', '.')} – ${w.to.slice(5).replace('-', '.')}`
const orgLine = (p) => (p.orgs.length ? p.orgs.join('、') + (p.moreOrgs ? ' 等' : '')
  : p.authors.length ? `作者：${p.authors.join('、')}${p.moreAuthors ? ' 等' : ''}` : '')
const paperHref = (p) => withBase(paperSitePath(p.id, 'zh'))
const issueHref = (id) => link(`/weekly/${id}/`)
// A story's own page (/news/item/<id>/): its original and every other report.
const storyHref = (s) => link(`/news/item/${s.id}/`)
const sourceLink = (story,url) => signedIn.value ? {href:url,target:'_blank',rel:'noopener'} : {href:storyHref(story)}
const summary = computed(() => {
  const w = d.value
  if (!w) return ''
  const when = w.current ? `本周（截至 ${shortDay(w.today)}）` : '这一周'
  const papers = w.paperTotal ? `；论文雷达收录 ${w.paperTotal} 篇新论文${w.paperCore ? `，其中核心 ${w.paperCore} 篇` : ''}` : ''
  return `${when}从 ${w.sources} 个信源收集 ${w.collected.toLocaleString('en-US')} 篇报道，筛出 ${w.relevant} 篇相关，归并为 ${w.events} 个事件${papers}。`
})
const papersTitle = computed(() => (d.value?.onlyCore === false ? '本周论文（本周没有核心论文，按关注度列出）' : '本周论文'))
</script>

<template>
  <div class="page weekly" :data-layout="layout">
    <!-- /weekly/: every issue -->
    <template v-if="props.list">
      <header class="wk-index-head">
        <h1><i aria-hidden="true"></i>AI × 金融周报</h1>
        <p>每周一期，把一周的全球 AI × 金融资讯和值得读的论文精简到 5 分钟读完。想看全部，去<a :href="link('/news/')">资讯页</a>和<a :href="link('/arxiv/')">论文雷达</a>。</p>
        <button type="button" class="btn btn-accent" @click="openSubscribe('weekly')">订阅周报</button>
      </header>
      <ol class="wk-issues">
        <li v-for="w in issues" :key="w.id">
          <a :href="issueHref(w.id)">
            <span class="wk-issue-no">第 {{ w.weekNo }} 周</span>
            <span class="wk-issue-range">{{ w.range }}<template v-if="w.current">（本周进行中）</template></span>
            <span class="wk-issue-head">{{ w.headline }}</span>
          </a>
        </li>
      </ol>
    </template>

    <!-- /weekly/<week>/: one issue -->
    <template v-else-if="d">
      <nav class="wk-bar" aria-label="周报">
        <a :href="link('/weekly/')">全部周报</a>
        <div class="wk-switch" role="group" aria-label="版式">
          <span>版式</span>
          <button v-for="[v, name] in LAYOUTS" :key="v" type="button" :aria-pressed="layout === v" @click="choose(v)">{{ name }}</button>
        </div>
      </nav>

      <!-- A 简报清单式 -->
      <article v-if="layout === 'a'" class="wk-a">
        <header class="wk-a-mast">
          <h1><i aria-hidden="true"></i>AI × 金融周报 · 第 {{ d.weekNo }} 周</h1>
          <p>{{ dates(d) }}<template v-if="d.current"> · 本周进行中</template></p>
        </header>
        <p class="wk-a-lead">{{ summary }}</p>

        <section class="wk-a-sec">
          <h2>本周要闻 <b>{{ d.top.length }}</b></h2>
          <ol class="wk-a-top">
            <li v-for="s in d.top" :key="s.key">
              <p class="wk-one"><a class="wk-story" :href="storyHref(s)">{{ s.text }}</a></p>
              <p class="wk-meta">
                <span v-if="s.domains.length">{{ s.domains.join(' · ') }}</span>
                <span class="wk-links"><a v-for="l in s.links.slice(0, 2)" :key="l.url" v-bind="sourceLink(s,l.url)">{{ l.name }}</a></span>
              </p>
            </li>
          </ol>
        </section>

        <section v-if="d.others.length" class="wk-a-sec">
          <h2>其他值得一看</h2>
          <ul class="wk-a-more">
            <li v-for="s in d.others" :key="s.key"><a class="wk-story" :href="storyHref(s)">{{ s.text }}</a> <a class="wk-src" v-bind="sourceLink(s,s.links[0].url)">{{ s.links[0].name }}</a></li>
          </ul>
        </section>

        <section v-if="d.papers.length" class="wk-a-sec">
          <h2>{{ papersTitle }} <b>{{ d.papers.length }}</b></h2>
          <div v-for="p in d.papers" :key="p.id" class="wk-paper">
            <a class="wk-paper-title" :href="paperHref(p)" lang="en">{{ p.title }}</a>
            <p class="wk-paper-sum">{{ p.summary }}</p>
            <p class="wk-meta"><span v-if="orgLine(p)">{{ orgLine(p) }}</span><span v-if="p.domains.length">{{ p.domains.join(' · ') }}</span></p>
          </div>
        </section>

        <footer class="wk-a-end">
          <div class="wk-actions">
            <a class="btn btn-accent" :href="link(`/news/${d.id}/`)">看完整一期（{{ d.events }} 个事件）</a>
            <a class="btn wk-btn-quiet" :href="link('/arxiv/')">更多论文</a>
            <button type="button" class="text-link wk-sub" @click="openSubscribe('weekly')">订阅，每周发到邮箱</button>
          </div>
          <p class="wk-note">资讯和论文总结由大模型整理，引用请以原文为准。</p>
        </footer>
      </article>

      <!-- B 报纸头版式 -->
      <article v-else class="wk-b">
        <header class="wk-b-mast">
          <h1>AI<i aria-hidden="true"></i>金融周报</h1>
          <p class="wk-b-dateline"><span>第 {{ d.weekNo }} 周　{{ dates(d) }}</span><span>{{ d.sources }} 个信源 · {{ d.events }} 个事件 · {{ d.paperTotal }} 篇论文</span></p>
        </header>

        <section v-if="d.top[0]" class="wk-b-lead">
          <p class="wk-tag">头条 · {{ d.top[0].kindName }}<template v-if="d.top[0].domains.length"> · {{ d.top[0].domains.join(' · ') }}</template></p>
          <h2><a class="wk-story" :href="storyHref(d.top[0])">{{ d.top[0].text }}</a></h2>
          <p v-if="d.top[0].en" class="wk-b-en" lang="en">{{ d.top[0].en }}</p>
          <p class="wk-meta">来源：<span class="wk-links"><a v-for="l in d.top[0].links" :key="l.url" v-bind="sourceLink(d.top[0],l.url)">{{ l.name }}</a></span></p>
        </section>

        <section v-if="d.top.length > 1" class="wk-b-stories">
          <article v-for="s in d.top.slice(1)" :key="s.key">
            <p class="wk-tag">{{ s.kindName }}</p>
            <h3><a class="wk-story" :href="storyHref(s)">{{ s.text }}</a></h3>
            <p class="wk-meta"><span class="wk-links"><a v-for="l in s.links.slice(0, 2)" :key="l.url" v-bind="sourceLink(s,l.url)">{{ l.name }}</a></span></p>
          </article>
        </section>

        <section v-if="d.others.length" class="wk-b-brief">
          <h2 class="wk-tag">简　讯</h2>
          <p v-for="s in d.others" :key="s.key"><b>{{ shortDay(s.day) }} {{ weekday(s.day) }}</b><a class="wk-story" :href="storyHref(s)">{{ s.text }}</a></p>
        </section>

        <section v-if="d.papers.length" class="wk-b-read">
          <h2 class="wk-tag">{{ d.onlyCore === false ? papersTitle : '本 周 必 读 论 文' }}</h2>
          <div v-for="p in d.papers" :key="p.id" class="wk-paper">
            <a class="wk-paper-title" :href="paperHref(p)" lang="en">{{ p.title }}</a>
            <p class="wk-paper-sum">{{ p.summary }}</p>
            <p class="wk-meta"><span v-if="orgLine(p)">{{ orgLine(p) }}</span><span v-if="p.domains.length">{{ p.domains.join(' · ') }}</span></p>
          </div>
        </section>

        <footer class="wk-b-end">
          <div class="wk-actions">
            <a class="btn btn-accent" :href="link(`/news/${d.id}/`)">看完整一期</a>
            <a class="text-link" :href="link('/arxiv/')">论文雷达 →</a>
            <button type="button" class="text-link wk-sub" @click="openSubscribe('weekly')">订阅周报</button>
          </div>
          <p class="wk-note">资讯和论文总结由大模型整理，引用请以原文为准。</p>
        </footer>
      </article>

      <nav class="wk-pager" aria-label="翻页">
        <a v-if="d.older" :href="issueHref(d.older)">← 上一期</a><span v-else></span>
        <a v-if="d.newer" :href="issueHref(d.newer)">下一期 →</a>
      </nav>
    </template>
  </div>
</template>
