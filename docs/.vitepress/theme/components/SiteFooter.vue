<script setup>
import GitHubStar from './GitHubStar.vue'
import { useI18n } from '../i18n/index.js'
import { NEWS_LIVE } from './news/newsText.mjs'
import { FILING } from '../siteFiling.mjs'
// Filing numbers: main site only (__SITE_FILING__ is set by build_dual.mjs for the server build).
const showFiling = typeof __SITE_FILING__ !== 'undefined' && __SITE_FILING__
const { t, link, code } = useI18n()
const groups = [
 {title:'footResources',links:[['secReports','/library/'],['navResources','/library/opensource'],['navTutorials','/tutorials/'],...(NEWS_LIVE?[['footNews','/news/']]:[])]},
 {title:'footRadar',links:[['radarOverview','/arxiv/'],['radarPapers','/arxiv/papers'],['radarTrends','/arxiv/trends'],['radarPeople','/arxiv/people'],['radarAbout','/arxiv/about']]},
 {title:'footAbout',links:[['navAgent','/agent/'],['navContact','/contact'],['footAboutCite','/about'],['footChangelog','/changelog']]}
]
</script>
<template><footer id="site-footer" class="site-foot"><div class="foot-inner">
<div class="foot-star"><p>{{ t('site.footStar') }}</p><GitHubStar /></div>
<div class="foot-grid"><div v-for="g in groups" :key="g.title"><p>{{ t(`site.${g.title}`) }}</p><a v-for="[key,url] in g.links" :key="url" :href="link(url)">{{ t(`site.${key}`) }}</a><a v-if="g.title === 'footAbout'" href="https://github.com/Barca0412/Introduction-to-Quantitative-Finance" target="_blank" rel="noopener">{{ t('site.footRepo') }}</a></div><div><p>{{ t('site.footSources') }}</p><span>{{ t('site.footSourcePapers') }}</span><span>{{ t('site.footSourceModel') }}</span><span>{{ t('site.footOrg') }}</span></div></div>
<p class="foot-name" aria-hidden="true"><i></i>{{ t('site.siteName') }}</p>
<p class="foot-legal">{{ t('site.footArxiv') }}</p>
<!-- The condensed weekly digest (Chinese only): for now only this small link points to it. -->
<p v-if="code === 'zh'" class="foot-weekly"><a :href="link('/weekly/')">周报</a></p>
<p v-if="showFiling" class="foot-filing"><a :href="FILING.icpUrl" target="_blank" rel="noopener noreferrer">{{ FILING.icp }}</a><a :href="FILING.mpsUrl" target="_blank" rel="noopener noreferrer">{{ FILING.mps }}</a></p>
</div></footer></template>
