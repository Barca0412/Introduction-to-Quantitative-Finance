<script setup>
import RadarNav from '../RadarNav.vue'
import { computed, onMounted, ref } from 'vue'
import { loadManifest, loadStats } from '../../radarData.js'
import { data as snapshot } from '../../radarSnapshot.data.js'
import { useI18n } from '../../i18n/index.js'
import { REPOSITORY, COLLECTION_START, zhDate } from './sectionData.js'
import { feedPath } from './radarFacts.mjs'
import { withBase } from 'vitepress'
const { t, code, link } = useI18n()
const manifest=ref(null),stats=ref(null),error=ref('')
const collectionStart=computed(()=>manifest.value?.collection_since || COLLECTION_START)
const hfRepo=__HF_DATASET_REPO__
const releaseUrl=__RADAR_RELEASE_URL__
const contents=computed(()=>[['what-h','tocWhat'],['pick-h','tocPick'],['src-h','tocSrc'],['dl-h','tocDownload'],['cite-h','tocCite'],['ack-h','tocAck']].map(([id,key])=>[id,t(`radarAbout.${key}`)]))
// Same entry as the About page (docs/about.md, docs/en/about.md).
const citation=computed(()=>`@misc{finpaperradar,\n  title        = {FinPaperRadar: AI × Finance Paper Radar},\n  author       = {{${t('radarAbout.citeAuthor')}}},\n  howpublished = {\\url{${hfRepo ? `https://huggingface.co/datasets/${hfRepo}` : REPOSITORY}}},\n  note         = {${hfRepo ? 'Hugging Face dataset' : 'GitHub repository'}}\n}`)
async function load(){error.value='';try{const [m,s]=await Promise.all([loadManifest(),loadStats()]);manifest.value=m;stats.value=s}catch{error.value=t('radarAbout.countError')}}
onMounted(load)
</script>
<template>
  <div class="page doc radar-about">
    <div class="doc-head"><h1>{{ t('radarAbout.title') }}</h1><p class="doc-lead">{{ t('radarAbout.lead') }}</p></div>
    <RadarNav />
    <nav class="toc" :aria-label="t('radarAbout.tocLabel')"><a v-for="[id,name] in contents" :key="id" :href="`#${id}`">{{ name }}</a></nav>
    <div class="doc-body">
      <section aria-labelledby="what-h"><h2 id="what-h">{{ t('radarAbout.tocWhat') }}</h2><p>{{ t('radarAbout.what') }}{{ t('radarAbout.countBefore') }}<span class="num">{{ stats?.summary?.total_papers ?? snapshot?.total ?? '—' }}</span>{{ t('radarAbout.countMiddle') }}<span class="num">{{ stats?.summary?.core_papers ?? snapshot?.core ?? '—' }}</span>{{ t('radarAbout.countAfter') }}<template v-if="snapshot?.generated || manifest?.generated_at">{{ ' ' + t('paperPage.dataDate', { date: zhDate(String(manifest?.generated_at || snapshot.generated).slice(0, 10), true, code) }) }}</template></p><p v-if="error" class="count-error" role="status">{{ error }} <button type="button" @click="load">{{ t('radarAbout.retry') }}</button></p><p>{{ t('radarAbout.audience') }}</p></section>
      <section aria-labelledby="pick-h"><h2 id="pick-h">{{ t('radarAbout.tocPick') }}</h2><p>{{ t('radarAbout.pickIntro') }}</p><dl class="rel"><div><dt><span class="core-mark">{{ t('radarAbout.rel3') }}</span></dt><dd>{{ t('radarAbout.rel3Text') }}</dd></div><div><dt>{{ t('radarAbout.rel2') }}</dt><dd>{{ t('radarAbout.rel2Text') }}</dd></div><div><dt>{{ t('radarAbout.rel1') }}</dt><dd>{{ t('radarAbout.rel1Text') }}</dd></div><div><dt>{{ t('radarAbout.rel0') }}</dt><dd>{{ t('radarAbout.rel0Text') }}</dd></div></dl><p>{{ t('radarAbout.pickRule') }}</p></section>
      <section aria-labelledby="src-h"><h2 id="src-h">{{ t('radarAbout.tocSrc') }}</h2><ul class="src"><li><b>{{ t('radarAbout.srcArxiv') }}</b>{{ t('radarAbout.srcArxivText',{year:collectionStart.slice(0,4),date:zhDate(collectionStart),fullDate:zhDate(collectionStart,true,code)}) }}</li><li><b>{{ t('radarAbout.srcVenues') }}</b>{{ t('radarAbout.srcVenuesText') }}</li><li><b>{{ t('radarAbout.srcNber') }}</b>{{ t('radarAbout.srcNberText') }}</li></ul><p>{{ t('radarAbout.srcStatus') }}</p></section>
      <section aria-labelledby="dl-h"><h2 id="dl-h">{{ t('radarAbout.tocDownload') }}</h2><p>{{ t('radarAbout.download') }}</p><ul class="links"><li v-if="hfRepo"><a class="text-link" :href="`https://huggingface.co/datasets/${hfRepo}`" target="_blank" rel="noopener">{{ t('radarAbout.linkHf',{repo:hfRepo}) }}</a></li><li><a class="text-link" :href="releaseUrl" target="_blank" rel="noopener">{{ t('radarAbout.linkRelease') }}</a></li><li><a class="text-link" :href="REPOSITORY" target="_blank" rel="noopener">{{ t('radarAbout.linkRepo') }}</a></li><li><a class="text-link" :href="withBase(feedPath(code))">{{ t('radarAbout.linkRss') }}</a></li>
        <li><a class="text-link" :href="link('/agent/')">{{ t('radarAbout.linkMcp') }}</a></li>
        <li><a class="text-link" :href="withBase('/data/v1/catalog.json')" target="_blank" rel="noopener">{{ t('radarAbout.linkCatalog') }}</a></li>
      </ul><p v-if="hfRepo">{{ t('radarAbout.mirror') }}</p></section>
      <section aria-labelledby="cite-h"><h2 id="cite-h">{{ t('radarAbout.tocCite') }}</h2><p>{{ t('radarAbout.citeIntro') }}</p><pre class="cite">{{ citation }}</pre><p>{{ t('radarAbout.citePaper') }}</p></section>
      <section aria-labelledby="ack-h"><h2 id="ack-h">{{ t('radarAbout.tocAck') }}</h2><p lang="en" class="ack">Thank you to arXiv for use of its open access interoperability.</p><p>{{ t('radarAbout.ack') }}</p><p v-if="t('radarAbout.faqLink')" class="faq-link"><a :href="withBase(`/${code}/arxiv/faq`)">{{ t('radarAbout.faqLink') }}</a></p></section>
    </div>
  </div>
</template>
<style scoped src="./visuals.css"></style>
<style scoped src="./about.css"></style>
<style scoped>
.doc h1{margin:0}.doc-body ul{list-style:none;padding:0}.doc dd{margin:0}.doc h2{scroll-margin-top:calc(var(--head-h,106px) + 20px)}.count-error{color:var(--muted)}.faq-link{margin-block-start:28px;font-size:14px;color:var(--muted)}.faq-link a{color:inherit;text-decoration:underline;text-underline-offset:4px}.count-error button{text-decoration:underline;text-underline-offset:4px}.doc .toc{inset-block-start:calc(var(--head-h,106px) + 24px)}
</style>
