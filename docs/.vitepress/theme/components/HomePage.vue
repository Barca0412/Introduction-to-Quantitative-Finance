<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { withBase } from 'vitepress'
import { data as tutorials } from '../tutorials.data.js'
import { data as siteMeta } from '../siteMeta.data.js'
import { lectureImages, lectureCardImages } from '../lectureImages.js'
import { loadManifest, loadGroupPapers, loadTaxonomy, hydratePaper, taxonomyFrom } from '../radarData.js'
import { data as snapshot } from '../radarSnapshot.data.js'
import { data as homeNews } from '../homeNews.data.js'
import './home-cover.css'
import { paperSitePath } from './radar/paperLinks.mjs'
import SiteLiveStats from './SiteLiveStats.vue'
import RadarNotice from './radar/RadarNotice.vue'
import { useI18n } from '../i18n/index.js'
import { lectureView, levelText } from '../paths.js'
const { t, link, fmt, code, isZh } = useI18n()
// Phone widths: a cover instead of the hero (home-cover.css): today's top story and the numbers.
const cover = computed(() => homeNews[code.value] || null)
const selected = ref(tutorials.at(-1)?.slug || '')
const lecture = computed(() => tutorials.find(t => t.slug === selected.value))
// The build-time snapshot fills the radar block in the HTML; the current data replaces it on load.
const manifest = ref(null), day = ref(''), error = ref('')
const papers = ref((snapshot?.papers || []).map((record) => hydratePaper(record, 'recent')))
const taxonomy = ref(snapshot ? taxonomyFrom(snapshot.taxonomy, code.value) : null)
const paperHref = p => withBase(paperSitePath(p.id, code.value))
const days = computed(() => [...new Set(papers.value.filter(p=>p.relevance===3).map(p=>p.published_date))].sort().reverse().slice(0,4))
const core = computed(() => papers.value.filter(p=>p.relevance===3 && p.published_date===day.value))
const count = computed(()=>{ const n = manifest.value?.total_papers ?? snapshot?.total; return n == null ? '—' : isZh.value ? n : fmt.number(n) })
const shortDate = d => fmt.monthDay(d)
const weekday = d => fmt.weekday(d)
const domain = id => taxonomy.value?.finance_domains?.get(id) || id
const meta = p => [fmt.list(p.finance_domains.map(domain)), p.venue?.name, p.affiliations.slice(0,2).join(' · ')].filter(Boolean).join(' · ')
// Summaries: Chinese pages show tldr_zh; other languages only their own summary, never the Chinese one.
const tldr = p => isZh.value ? p.tldr_zh : (p[`tldr_${code.value}`] || '')
// Lectures are Chinese only for now. On other languages: 'Lecture n' instead of '实战一', and
// lecture pages link to the Chinese page (an English lecture page does not exist yet).
day.value = days.value[0] || ''
const pickNumber = (l,i) => isZh.value ? l.title.split(/[：:]/)[0] : t('home.lectureNumber', { n: i+1 })
const lectureUrl = l => withBase(l.url)
const zhLang = computed(() => isZh.value ? undefined : 'zh')
// The lecture in this page's language (English title and summary when the frontmatter has them).
const view = l => lectureView(l, code.value)
function moveLecture(e,i) { if(!['ArrowRight','ArrowDown','ArrowLeft','ArrowUp'].includes(e.key))return;e.preventDefault(); const n=(i+(['ArrowRight','ArrowDown'].includes(e.key)?1:-1)+tutorials.length)%tutorials.length;selected.value=tutorials[n].slug;document.getElementById(`pick-${selected.value}`)?.focus() }
function moveDay(e,i) { if(!['ArrowRight','ArrowDown','ArrowLeft','ArrowUp'].includes(e.key))return;e.preventDefault();day.value=days.value[(i+(['ArrowRight','ArrowDown'].includes(e.key)?1:-1)+days.value.length)%days.value.length];document.getElementById(`day-${day.value}`)?.focus() }
onMounted(async()=>{try{const [m,p,t]=await Promise.all([loadManifest(),loadGroupPapers('recent'),loadTaxonomy(code.value)]);manifest.value=m;papers.value=p.sort((a,b)=>b.published_date.localeCompare(a.published_date));taxonomy.value=t;day.value=days.value[0]||''}catch{error.value='loadError'}})
watch(code, async c => { try { taxonomy.value = await loadTaxonomy(c) } catch { /* keep the old names */ } })
</script>
<template><div class="content-view home"><main id="main">
<div class="m-cover"><div class="mc-in">
<p class="mc-kicker"><span>{{ t('home.coverKicker') }}</span><span v-if="cover" class="num">{{ cover.label }}</span></p>
<p class="mc-title" role="heading" aria-level="1"><template v-if="t('home.coverLine1')">{{ t('home.coverLine1') }}<br></template><em>{{ t('home.coverAccent') }}</em><template v-for="k in ['coverLine3', 'coverLine4']" :key="k"><template v-if="t(`home.${k}`)"><br>{{ t(`home.${k}`) }}</template></template></p>
<p class="mc-lead">{{ t('home.coverLead') }}</p>
<a v-if="cover" class="mc-top" :href="link('/news/')"><span class="mc-top-l"><i aria-hidden="true"></i>{{ t('home.coverTop') }}<template v-if="cover.top.kind"> · {{ cover.top.kind }}</template></span><span class="mc-top-t">{{ cover.top.text }}</span></a>
<a class="mc-btn" :href="link('/news/')">{{ cover ? t('home.coverRead', { n: cover.count }) : t('home.coverReadNone') }}</a>
<a class="mc-more" :href="link('/arxiv/')">{{ t('home.coverRadar') }} →</a>
</div>
<div class="mc-ribbon"><a :href="link('/arxiv/papers')"><b class="num">{{ count }}</b><span>{{ t('home.coverPapers') }}</span></a><a :href="link('/library/reports')"><b class="num">{{ siteMeta.reports.count }}</b><span>{{ t('home.coverReports') }}</span></a><a :href="link('/resources/')"><b class="num">{{ siteMeta.resources }}</b><span>{{ t('home.coverResources') }}</span></a></div>
</div>
<section class="hero page" aria-labelledby="home-title"><div class="hero-talk"><p class="hero-sentence">{{ t('home.heroSentence') }}</p><a class="btn btn-accent hero-action" :href="link('/resources/')">{{ t('home.heroAction') }}</a><p v-if="t('home.heroBy')" class="hero-by">{{ t('home.heroBy') }}</p><SiteLiveStats /></div><div class="hero-main"><h1 id="home-title" class="mask-title"><span class="line"><span>{{ t('home.titleLine1') }}</span></span><span class="line"><span>{{ t('home.titleLine2') }}</span></span></h1><figure class="hero-fig"><span class="fig-box"><img :src="withBase('/site/hero-size-effect.webp')" :alt="t('home.heroAlt')" width="1600" height="780" fetchpriority="high"></span><figcaption>{{ t('home.heroCaptionBefore') }}<a :href="withBase('/tutorials/02-size-value-effects/')" :hreflang="zhLang">{{ t('home.heroCaptionLink') }}</a>{{ t('home.heroCaptionAfter') }}</figcaption></figure></div></section>
<section class="home-overview page" aria-labelledby="h-overview"><h2 id="h-overview">{{ t('home.overviewTitle') }}</h2><ol class="ledger overview-ledger">
<li class="ov-row"><h3 class="ov-name">{{ t('home.resName') }}</h3><p class="ov-desc">{{ t('home.resDesc', { categories: siteMeta.categories }) }}</p><div class="ov-side"><p class="ov-nums num">{{ t('home.resCount', { n: siteMeta.resources }) }}<br>{{ t('home.methodCount', { n: siteMeta.methods }) }}<br>{{ t('home.reportCount', { n: siteMeta.reports.count }) }}<br>{{ t('home.paperCount', { n: siteMeta.papers.count }) }}</p><p class="ov-links"><a class="text-link" :href="link('/resources/')">{{ t('site.navResources') }}</a><a class="text-link" :href="link('/library/')">{{ t('site.navLibrary') }}</a></p></div></li>
<li class="ov-row"><h3 class="ov-name">{{ t('home.radarName') }}</h3><p class="ov-desc">{{ t('home.radarDesc') }}</p><div class="ov-side"><p class="ov-nums num">{{ t('home.radarCount', { n: count }) }}</p><p class="ov-links"><a class="text-link" :href="link('/arxiv/')">{{ t('home.radarLink') }}</a></p></div></li>
<li class="ov-row"><h3 class="ov-name">{{ t('home.tutName') }}</h3><p class="ov-desc">{{ t('home.tutDesc') }}</p><div class="ov-side"><p class="ov-nums num">{{ t('home.tutCount', { n: tutorials.length }) }}</p><p class="ov-links"><a class="text-link" :href="link('/tutorials/')">{{ t('home.tutLink') }}</a></p></div></li>
</ol></section>
<section v-if="lecture" class="home-lectures page" aria-labelledby="h-lectures"><div class="lect-pick"><h2 id="h-lectures">{{ t('home.lecturesTitle') }}</h2><p class="sec-sub">{{ t('home.lecturesSub') }}</p><div class="picks" role="tablist" :aria-label="t('home.lecturesLabel')"><button v-for="(l,i) in tutorials" :key="l.slug" type="button" class="pick" role="tab" :id="`pick-${l.slug}`" :aria-controls="`sheet-${l.slug}`" :aria-selected="selected===l.slug" :tabindex="selected===l.slug?0:-1" @click="selected=l.slug" @keydown="moveLecture($event,i)"><span class="pick-img"><img v-if="lectureImages[l.slug]" :src="lectureImages[l.slug]" alt="" width="1600" height="1024" loading="lazy"></span><span class="pick-n">{{ pickNumber(l,i) }}<template v-if="!isZh">{{ ' ' + t('home.inChinese') }}</template></span><span class="pick-t" :lang="view(l).titleLang">{{ view(l).shortTitle }}</span></button></div><a class="text-link" :href="link('/tutorials/')">{{ t('home.allLectures') }}</a></div><div class="stage"><div class="sheet" :id="`sheet-${lecture.slug}`" role="tabpanel" :aria-labelledby="`pick-${lecture.slug}`"><h3 v-if="isZh">{{ lecture.title }}</h3><h3 v-else><span :lang="view(lecture).titleLang">{{ view(lecture).title }}</span> <span class="in-zh">{{ t('home.lectureInChinese') }}</span></h3><p class="sheet-level"><template v-if="isZh">{{ lecture.level }}</template><template v-else-if="lecture.level">{{ levelText(lecture.level, t) }}</template><span v-if="lecture.slug===tutorials.at(-1)?.slug" class="latest">{{ t('home.latest') }}</span></p><p class="sheet-desc" :lang="view(lecture).descriptionLang">{{ view(lecture).description }}</p><figure v-if="lectureCardImages[lecture.slug]" class="sheet-fig"><img :src="lectureCardImages[lecture.slug]" :alt="t('home.lectureFigAlt', { title: lecture.title })" width="1600" height="1024" loading="lazy"></figure><dl class="sheet-meta"><div><dt>{{ t('home.prerequisites') }}</dt><dd :lang="view(lecture).metaLang">{{ view(lecture).prerequisites }}</dd></div><div><dt>{{ t('home.data') }}</dt><dd :lang="view(lecture).metaLang">{{ view(lecture).data }}</dd></div><div><dt>{{ t('home.author') }}</dt><dd :lang="zhLang">{{ lecture.author }}</dd></div></dl><template v-if="isZh"><p class="sheet-steps-h">{{ t('home.stepsHeading') }}</p><ol class="sheet-steps"><li v-for="s in lecture.steps" :key="s">{{ s }}</li></ol></template><a class="text-link" :href="lectureUrl(lecture)" :hreflang="zhLang">{{ t('home.readLecture') }}</a></div></div></section>
<section class="home-radar page" aria-labelledby="h-radar"><div class="radar-head"><div><h2 id="h-radar">{{ t('home.radarTitle') }}</h2><p class="sec-sub">{{ t('home.radarSubBefore') }}<span class="num">{{ count }}</span>{{ t('home.radarSubAfter') }}</p></div><a class="btn btn-ink" :href="link('/arxiv/papers')">{{ t('home.openRadar') }}</a></div><p v-if="error" class="index-note" role="status">{{ t(`home.${error}`) }}</p><template v-else-if="days.length"><RadarNotice variant="note" /><div class="radar-board"><div class="days" role="tablist" :aria-label="t('home.daysLabel')"><button v-for="(d,i) in days" :key="d" type="button" class="day" role="tab" :id="`day-${d}`" aria-controls="home-paper-band" :aria-selected="day===d" :tabindex="day===d?0:-1" @click="day=d" @keydown="moveDay($event,i)"><span class="day-d">{{ shortDate(d) }}</span><span class="day-w">{{ weekday(d) }} · <span class="num">{{ papers.filter(p=>p.relevance===3 && p.published_date===d).length }}</span>{{ t('home.coreOnDay', { n: papers.filter(p=>p.relevance===3 && p.published_date===d).length }) }}</span></button></div><ol class="band-list" id="home-paper-band" role="tabpanel" :aria-labelledby="`day-${day}`"><li v-for="p in core.slice(0,4)" :key="p.id" class="band"><a class="band-title serif" :href="paperHref(p)" lang="en">{{ p.title }}</a><p v-if="isZh || tldr(p)" class="band-tldr">{{ tldr(p) }}</p><p class="band-meta">{{ meta(p) }}</p></li></ol></div></template><p v-else class="index-note" role="status">{{ t('home.loading') }}</p></section>
</main></div></template>
<style scoped>
.in-zh { color: var(--muted); font-size: var(--step-small); font-weight: 400; letter-spacing: 0; white-space: nowrap; }
</style>
