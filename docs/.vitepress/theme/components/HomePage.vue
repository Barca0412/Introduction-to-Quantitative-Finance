<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { withBase } from 'vitepress'
import { data as tutorials } from '../tutorials.data.js'
import { data as siteMeta } from '../siteMeta.data.js'
import { lectureCardImages } from '../lectureImages.js'
import { loadManifest, loadGroupPapers, loadTaxonomy, hydratePaper, taxonomyFrom } from '../radarData.js'
import { data as snapshot } from '../radarSnapshot.data.js'
import { data as homeNews } from '../homeNews.data.js'
import './home-cover.css'
import { data as dash } from '../homeDash.data.js'
import './home-dash.css'
import { paperSitePath } from './radar/paperLinks.mjs'
import SiteLiveStats from './SiteLiveStats.vue'
import SectionOverview from './SectionOverview.vue'
import { useLiveStats } from '../liveStats.js'
import RadarNotice from './radar/RadarNotice.vue'
import { useI18n } from '../i18n/index.js'
import { trackLoadError } from '../analytics.js'
import { lectureView } from '../paths.js'
const { t, link, fmt, code, isZh } = useI18n()
const { stats, subscriberCount } = useLiveStats()
// What is here today, in the parts between which the desktop cover ends a line (see home.mjs).
const lead = computed(() => t('home.coverLead').split('|'))
// Phone widths: a cover instead of the hero (home-cover.css): today's top story and the numbers.
const cover = computed(() => homeNews[code.value] || null)
// Desktop cover and dashboard (home-dash.css): today's news, the numbers and the panels below.
const news = computed(() => dash.news?.[code.value] || null)
const lib = dash.library
const num = n => n == null ? '—' : isZh.value ? n : fmt.number(n)
const ai = dash.ai
const aiLast = ai ? { year: ai.years.at(-1), share: ai.share.at(-1) } : null
const aiMax = ai ? Math.max(...ai.share) : 1
const aiName = computed(() => ai ? (isZh.value ? ai.name : ai.name_en) : '')
const topDomains = dash.domains.slice(0, 6)
const domainMax = topDomains[0]?.n || 1
const resourceNames = computed(() => Object.keys(siteMeta.resourceCategoriesByLocale?.[code.value] || siteMeta.resourceCategories || {}).filter(k => !k.includes('&amp;')))
// The four newest core papers are part of the HTML. Only a newer feed needs a fetch.
const manifest = ref(null), error = ref('')
const papers = ref((snapshot?.home || []).map((record) => hydratePaper(record, 'recent')))
const taxonomy = ref(snapshot ? taxonomyFrom(snapshot.taxonomy, code.value) : null)
const paperHref = p => withBase(paperSitePath(p.id, code.value))
// The newest core papers (relevance 3), newest first.
const PAPERS_SHOWN = 4
const latest = computed(() => papers.value.filter(p=>p.relevance===3).sort((a,b)=>b.published_date.localeCompare(a.published_date)).slice(0,PAPERS_SHOWN))
const count = computed(()=>{ const n = manifest.value?.total_papers ?? snapshot?.total; return n == null ? '—' : isZh.value ? n : fmt.number(n) })
const shortDate = d => fmt.monthDay(d)
const weekday = d => fmt.weekday(d)
const domain = id => taxonomy.value?.finance_domains?.get(id) || id
const meta = p => [fmt.list(p.finance_domains.map(domain)), p.venue?.name, p.affiliations.slice(0,2).join(' · ')].filter(Boolean).join(' · ')
// Summaries: Chinese pages show tldr_zh; other languages only their own summary, never the Chinese one.
const tldr = p => isZh.value ? p.tldr_zh : (p[`tldr_${code.value}`] || '')
// Lectures are Chinese only for now. On other languages: 'Lecture n' instead of '实战一', and
// lecture pages link to the Chinese page (an English lecture page does not exist yet).
const pickNumber = (l,i) => isZh.value ? l.title.split(/[：:]/)[0] : t('home.lectureNumber', { n: i+1 })
const lectureUrl = l => withBase(l.url)
const zhLang = computed(() => isZh.value ? undefined : 'zh')
// The lecture in this page's language (English title and summary when the frontmatter has them).
const view = l => lectureView(l, code.value)
let disposed = false
onBeforeUnmount(() => { disposed = true })
onMounted(async () => {
  try {
    const current = await loadManifest()
    if (disposed || (snapshot?.version && current.generated_at === snapshot.version)) return
    const [feed, names] = await Promise.all([loadGroupPapers('recent'), loadTaxonomy(code.value)])
    if (disposed) return
    manifest.value = current
    papers.value = feed
    taxonomy.value = names
  } catch {
    if (!snapshot) { error.value = 'loadError'; trackLoadError('home-radar') }
  }
})
watch(code, async c => {
  if (snapshot && !manifest.value) taxonomy.value = taxonomyFrom(snapshot.taxonomy, c)
  else try { taxonomy.value = await loadTaxonomy(c) } catch { /* keep the old names */ }
})
</script>
<template><div class="content-view home"><main id="main">
<div class="m-cover"><div class="mc-in">
<p class="mc-kicker"><span>{{ t('home.coverKicker') }}</span><span v-if="cover" class="num">{{ cover.label }}</span></p>
<p class="mc-title" role="heading" aria-level="1"><template v-if="t('home.coverLine1')">{{ t('home.coverLine1') }}<br></template><span><em>{{ t('home.coverAccent') }}</em>{{ t('home.coverLine3') }}</span>{{ isZh ? '' : ' ' }}<span v-if="t('home.coverLine4')">{{ t('home.coverLine4') }}</span></p>
<p class="mc-tag">{{ t('home.tagline') }}</p>
<p class="mc-tag-sub">{{ t('home.taglineSub') }}</p>
<p class="mc-lead">{{ lead.join('') }}<br>{{ t('home.coverAgent') }}</p>
<a v-if="cover" class="mc-top" :href="cover.top.id ? link(`/news/item/${cover.top.id}/`) : link('/news/')"><span class="mc-top-l"><i aria-hidden="true"></i>{{ t('home.coverTop') }}<template v-if="cover.top.kind"> · {{ cover.top.kind }}</template></span><span class="mc-top-t">{{ cover.top.text }}</span></a>
<a class="mc-btn" :href="link('/news/')">{{ cover ? t('home.coverRead', { n: cover.count }) : t('home.coverReadNone') }}</a>
<a class="mc-more" :href="link('/arxiv/')">{{ t('home.coverRadar') }} →</a>
<p v-if="subscriberCount" class="mc-now mc-subscribers num">{{ subscriberCount }}</p>
</div>
<div class="mc-ribbon"><a :href="link('/arxiv/papers')"><b class="num">{{ count }}</b><span>{{ t('home.coverPapers') }}</span></a><a :href="link('/library/')"><b class="num">{{ siteMeta.reports.count }}</b><span>{{ t('home.coverReports') }}</span></a><a :href="link('/library/opensource')"><b class="num">{{ siteMeta.resources }}</b><span>{{ t('home.coverResources') }}</span></a></div>
</div>
<div class="d-cover"><div class="d-cover-in page">
<div class="d-intro">
<p class="d-kicker"><span>{{ t('home.coverKicker') }}</span><span v-if="cover" class="num">{{ cover.label }}</span></p>
<h1 id="home-title" class="d-title"><span v-if="t('home.coverLine1')">{{ t('home.coverLine1') }} </span><span><em>{{ t('home.coverAccent') }}</em>{{ t('home.coverLine3') }}</span>{{ isZh ? '' : ' ' }}<span v-if="t('home.coverLine4')">{{ t('home.coverLine4') }}</span></h1>
<p class="d-tag">{{ t('home.tagline') }}</p>
<p class="d-tag-sub">{{ t('home.taglineSub') }}</p>
<p class="d-lead"><span v-for="(s, i) in lead" :key="i">{{ s }}</span><span>{{ t('home.coverAgent') }}</span></p>
<p class="d-actions"><a class="btn btn-accent" :href="link('/news/')">{{ news ? t('home.dashNewsAll', { n: news.count }) : t('home.coverReadNone') }}</a><a class="d-link" :href="link('/arxiv/')">{{ t('home.coverRadar') }} →</a></p>
<SiteLiveStats v-if="stats" :stats="stats" :subscriber-count="subscriberCount" />
</div>
<section v-if="news" class="d-news" aria-labelledby="h-news">
<h2 id="h-news"><span>{{ t('home.dashNewsTitle') }}</span><span class="d-news-n num">{{ news.label }} · {{ t('home.dashNewsCount', { n: news.count }) }}</span></h2>
<ol><li v-for="(e,i) in news.list" :key="i"><a :href="e.id ? link(`/news/item/${e.id}/`) : link('/news/')"><span class="d-news-k"><i aria-hidden="true"></i>{{ e.kind }}<template v-if="e.sources > 1"> · {{ t('home.dashSources', { n: e.sources }) }}</template></span><span class="d-news-t">{{ e.text }}</span></a></li></ol>
</section>
</div>
<div class="d-ribbon"><div class="d-ribbon-in page">
<a :href="link('/arxiv/papers')"><b class="num">{{ count }}</b><span>{{ t('home.ribbonPapers') }}</span></a>
<a v-if="dash.accepted?.count" :href="link('/arxiv/papers') + '?range=all&pub=accepted'"><b class="num">{{ num(dash.accepted.count) }}</b><span>{{ t('home.ribbonAccepted') }}</span></a>
<a v-if="lib.conferences" :href="link('/library/conferences')"><b class="num">{{ num(lib.conferences) }}</b><span>{{ t('home.ribbonConferences') }}</span></a>
<a v-if="lib.journals" :href="link('/library/papers')"><b class="num">{{ num(lib.journals) }}</b><span>{{ t('home.ribbonJournals') }}</span></a>
<a v-if="lib.reports" :href="link('/library/')"><b class="num">{{ num(lib.reports) }}</b><span>{{ t('home.ribbonReports') }}</span></a>
<a v-if="lib.overseas" :href="link('/library/overseas')"><b class="num">{{ num(lib.overseas) }}</b><span>{{ t('home.ribbonOverseas') }}</span></a>
<a :href="link('/library/opensource')"><b class="num">{{ siteMeta.resources }}</b><span>{{ t('home.ribbonResources') }}</span></a>
</div></div>
</div>
<SectionOverview section="home" />
<div class="d-grid page">
<section class="d-panel d-papers" aria-labelledby="h-radar">
<header class="d-head"><div><h2 id="h-radar">{{ t('home.papersTitle') }}</h2><p class="d-sub">{{ t('home.papersSub', { n: count }) }}</p></div><a class="d-more" :href="link('/arxiv/papers')">{{ t('home.papersMore') }} →</a></header>
<p v-if="error" class="d-note" role="status">{{ t(`home.${error}`) }}</p>
<template v-else-if="latest.length"><RadarNotice variant="note" />
<ol class="d-paper-list"><li v-for="p in latest" :key="p.id"><a class="d-paper-t serif" :href="paperHref(p)" lang="en">{{ p.title }}</a><p v-if="tldr(p)" class="d-paper-s">{{ tldr(p) }}</p><p class="d-paper-m"><span class="num">{{ shortDate(p.published_date) }}</span> · {{ meta(p) }}</p></li></ol></template>
<p v-else class="d-note" role="status">{{ t('home.loading') }}</p>
</section>
<div class="d-side">
<section v-if="topDomains.length" class="d-panel" aria-labelledby="h-domains">
<header class="d-head"><div><h2 id="h-domains">{{ t('home.domainsTitle') }}</h2><p class="d-sub">{{ t('home.domainsSub') }}</p></div></header>
<ol class="d-bars"><li v-for="(d,i) in topDomains" :key="d.id"><span class="d-bar-name">{{ domain(d.id) }}</span><span class="d-bar-track"><i :class="{ top: i === 0 }" :style="{ inlineSize: (100 * d.n / domainMax) + '%' }"></i></span><span class="d-bar-n num">{{ d.n }}</span></li></ol>
<a class="d-more" :href="link('/arxiv/trends')">{{ t('home.domainsMore') }} →</a>
</section>
<section v-if="news?.week" class="d-panel" aria-labelledby="h-week">
<header class="d-head"><div><h2 id="h-week">{{ t('home.weekTitle') }} · {{ t('home.weekIssue', { n: news.week.issue }) }}</h2><p v-if="news.week.range" class="d-sub">{{ news.week.range }}</p></div></header>
<ol class="d-week-list"><li v-for="(x,i) in news.week.tops" :key="i"><span class="num" aria-hidden="true">{{ i + 1 }}</span><span>{{ x }}</span></li></ol>
<p class="d-week-n num">{{ t('home.weekEvents', { n: news.week.events }) }}<template v-if="news.week.papers > 0"> · {{ t('home.weekPapers', { n: news.week.papers }) }}</template></p>
<a class="d-more" :href="link(news.week.href)">{{ t('home.weekMore') }} →</a>
</section>
</div>
<section class="d-panel d-lib" aria-labelledby="h-lib">
<header class="d-head"><div><h2 id="h-lib">{{ t('home.libTitle') }}</h2><p class="d-sub">{{ t('home.libSub') }}</p></div><a class="d-more" :href="link('/research/')">{{ t('home.libMore') }} →</a></header>
<ul class="d-rows">
<li v-if="lib.reports"><a :href="link('/library/')"><span class="d-row-name">{{ t('home.libReports') }}</span><span class="d-row-note">{{ t('home.libReportsNote', { brokers: lib.brokers, code: lib.withCode }) }}</span><b class="num">{{ num(lib.reports) }}</b></a></li>
<li v-if="lib.overseas"><a :href="link('/library/overseas')"><span class="d-row-name">{{ t('home.libOverseas') }}</span><span class="d-row-note">{{ t('home.libOverseasNote', { n: lib.institutions }) }}</span><b class="num">{{ num(lib.overseas) }}</b></a></li>
<li v-if="lib.journals"><a :href="link('/library/papers')"><span class="d-row-name">{{ t('home.libJournals') }}</span><span class="d-row-note">{{ t('home.libJournalsNote', { n: lib.journalCount }) }}</span><b class="num">{{ num(lib.journals) }}</b></a></li>
<li v-if="lib.conferences"><a :href="link('/library/conferences')"><span class="d-row-name">{{ t('home.libConferences') }}</span><span class="d-row-note">{{ t('home.libConferencesNote', { n: lib.boards }) }}</span><b class="num">{{ num(lib.conferences) }}</b></a></li>
<li v-if="lib.scholars"><a :href="link('/library/scholars')"><span class="d-row-name">{{ t('home.libScholars') }}</span><span class="d-row-note">{{ t('home.libScholarsNote', { n: lib.scholars }) }}</span><b class="num">{{ num(lib.scholars) }}</b></a></li>
</ul>
</section>
<section v-if="ai" class="d-panel d-ai" aria-labelledby="h-ai">
<header class="d-head"><div><h2 id="h-ai">{{ t('home.aiTitle') }}</h2></div><a class="d-more" :href="link('/library/conferences')">{{ t('home.aiMore') }} →</a></header>
<p class="d-ai-lead"><b class="num">{{ aiLast.share }}%</b><span>{{ t('home.aiLead', { conf: aiName, year: aiLast.year }) }}<br>{{ t('home.aiSince', { year: ai.years[0], share: ai.share[0] }) }}</span></p>
<ol class="d-cols" :aria-label="t('home.aiChartLabel', { conf: aiName })"><li v-for="(y,i) in ai.years" :key="y"><span class="d-col-v num">{{ ai.share[i] }}</span><i :class="{ top: i === ai.years.length - 1 }" :style="{ blockSize: Math.round(120 * ai.share[i] / aiMax) + 'px' }"></i><span class="d-col-y num">{{ String(y).slice(2) }}</span></li></ol>
<p class="d-foot">{{ t('home.aiNote') }}</p>
</section>
<section v-if="tutorials.length" class="d-panel d-tut" aria-labelledby="h-lectures">
<header class="d-head"><div><h2 id="h-lectures">{{ t('home.tutTitle') }}</h2><p class="d-sub">{{ t('home.tutSub') }}</p></div><a class="d-more" :href="link('/tutorials/')">{{ t('home.allLectures') }} →</a></header>
<ul class="d-lects"><li v-for="(l,i) in tutorials" :key="l.slug"><a :href="lectureUrl(l)" :hreflang="zhLang"><span class="d-lect-img"><img v-if="lectureCardImages[l.slug]" :src="lectureCardImages[l.slug]" alt="" width="1600" height="1024" loading="lazy"></span><span class="d-lect-n">{{ pickNumber(l,i) }}<template v-if="!isZh">{{ ' ' + t('home.inChinese') }}</template><template v-if="l.slug===tutorials.at(-1)?.slug"> · {{ t('home.latest') }}</template></span><span class="d-lect-t" :lang="view(l).titleLang">{{ view(l).shortTitle }}</span></a></li></ul>
</section>
<section class="d-panel d-res" aria-labelledby="h-res">
<header class="d-head"><div><h2 id="h-res">{{ t('home.resTitle') }}</h2><p class="d-sub">{{ t('home.resSub', { n: siteMeta.resources, categories: siteMeta.categories, methods: siteMeta.methods }) }}</p></div><a class="d-more" :href="link('/library/opensource')">{{ t('home.resMore') }} →</a></header>
<ul class="d-chips"><li v-for="name in resourceNames.slice(0, 10)" :key="name">{{ name }}</li><li class="d-chip-etc">{{ t('home.resEtc', { n: siteMeta.categories }) }}</li></ul>
</section>
</div>
</main></div></template>
<style scoped>
.in-zh { color: var(--muted); font-size: var(--step-small); font-weight: 400; letter-spacing: 0; white-space: nowrap; }
</style>
