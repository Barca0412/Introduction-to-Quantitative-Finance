<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute } from 'vitepress'
import { loadTaxonomy, loadAggregate, loadPapersByIds } from '../../radarData.js'
import { useI18n } from '../../i18n/index.js'
import LoginCut from '../auth/LoginCut.vue'
import { beforeElement } from '../auth/cut.mjs'
import { auth, signedIn } from '../../auth.js'
import RadarLoadState from './RadarLoadState.vue'
import RadarRankList from './RadarRankList.vue'
import RadarEntityLink from './RadarEntityLink.vue'
import { label, shortLabel } from './sectionData.js'
import { withBase } from 'vitepress'
import { paperSitePath } from './paperLinks.mjs'
const props=defineProps({kind:{type:String,default:'institution'}}), route=useRoute()
const { t, link, code } = useI18n()
// A paper opens on this site's own page (/arxiv/paper/<id>/), like everywhere else in the radar;
// the original (arXiv, the journal) is linked from there.
const paperHref = (paper) => withBase(paperSitePath(paper.id, code.value))
const root = ref(null)
const details = ref(null)
const locked = computed(() => auth.ready && !signedIn.value)
const cut = () => beforeElement(root.value, details.value)
const entity=ref(null),taxonomy=ref(null),papers=ref([]),loading=ref(true),error=ref(''),missing=ref(false)
let generation=0
const zh=computed(()=>code.value==='zh')
// Chinese pages show the data's own names; other languages the English name, else the original.
const nameOf=(item)=>(!zh.value && item?.name_en) || item?.name || ''
const named=(item)=>zh.value?item:{...item,name:nameOf(item)}
const kindName=computed(()=>t('people.kind',{kind:props.kind}))
const related=computed(()=>props.kind==='author'?entity.value?.coauthors||[]:entity.value?.authors||[])
const entityName=computed(()=>nameOf(entity.value))
const institutionSub=computed(()=>{
  const x=entity.value;if(!x)return ''
  if(zh.value)return `${x.name_en && x.name_en!==x.name?`${x.name_en} · `:''}${x.type_zh || t('people.unknownType')} · ${x.country_zh || x.country || t('people.unknownCountry')}`
  return `${x.type_en || taxonomy.value?.institution_types?.get(x.type) || t('people.unknownType')} · ${x.country_en || taxonomy.value?.countries?.get(x.country) || x.country || t('people.unknownCountry')}`
})
const finding=computed(()=>{
  const x=entity.value;if(!x)return ''
  const dom=x.domains?.[0], second=x.domains?.[1], method=x.methods?.[0], partner=(props.kind==='author'?x.coauthors:x.co_institutions)?.[0]
  const name=(group,id)=>label(taxonomy.value,group,id,code.value)
  return t('people.entityFinding',{kind:props.kind,dom:dom&&name('finance_domains',dom[0]),domN:dom?.[1],second:second&&name('finance_domains',second[0]),secondN:second?.[1],method:method&&name('methods',method[0]),methodN:method?.[1],partner:partner&&nameOf(partner),partnerN:partner?.n})
})
const pairRows=(pairs,group)=>(pairs||[]).slice(0,6).map(([id,n])=>({id,name:label(taxonomy.value,group,id,code.value),n}))
const plus=(n)=>`${n}${n>=10?'+':''}`
// English pages show only English summaries; a missing one stays empty (never the Chinese text).
const summary=(paper)=>zh.value?paper.tldr_zh:paper.tldr_en
async function load(){
  const ticket=++generation;loading.value=true;error.value='';missing.value=false;entity.value=null;papers.value=[]
  const id=new URLSearchParams(window.location.search).get('id')
  if(!id || !/^[a-zA-Z0-9_-]+$/.test(id)){missing.value=true;loading.value=false;return}
  try{const [x,tx]=await Promise.all([loadAggregate(`${props.kind}/${id}`),loadTaxonomy(code.value)]);if(ticket!==generation)return;if(!x){missing.value=true;return}entity.value=x;taxonomy.value=tx;const p=await loadPapersByIds(x.papers||[]);if(ticket!==generation)return;papers.value=[...p].sort((a,b)=>b.published_date.localeCompare(a.published_date)||a.id.localeCompare(b.id));document.title=`${nameOf(x)} · ${kindName.value} · FinPaperRadar`}
  catch(e){if(ticket===generation)error.value=e.message||t('people.tryLater')}finally{if(ticket===generation)loading.value=false}
}
onMounted(()=>{load();window.addEventListener('popstate',load)})
watch(()=>route.path,()=>{if(typeof window!=='undefined')load()})
watch(()=>props.kind,()=>{if(typeof window!=='undefined')load()})
onUnmounted(()=>{generation++;window.removeEventListener('popstate',load)})
</script>
<template>
  <div ref="root" class="page people">
    <a class="back" :href="link('/arxiv/people')">{{ t('people.back') }}</a>
    <RadarLoadState :loading="loading" :error="error" @retry="load"/>
    <div v-if="missing && !loading" class="entity"><div><h1>{{ t('people.notFound',{kind}) }}</h1><p class="sub">{{ t('people.notFoundNote',{kind}) }}</p></div></div>
    <template v-else-if="entity && !loading && !error">
      <div class="entity"><div><h1>{{ entityName }}</h1><p v-if="kind==='institution'" class="sub">{{ institutionSub }}</p><p v-else class="sub"><template v-if="entity.institutions?.length"><template v-for="(institution,index) in entity.institutions" :key="institution.id"><span v-if="index">{{ t('people.sep') }}</span><RadarEntityLink :item="institution"/></template></template><span v-else>{{ t('people.noInstitution') }}</span><template v-if="entity.spellings?.length>1">{{ t('people.spellings',{names:entity.spellings.join(' / ')}) }}</template><template v-if="entity.openalex"> · <a :href="entity.openalex" target="_blank" rel="noopener">{{ t('people.openalex') }}</a></template></p></div><div class="figures"><div><b>{{ entity.papers.length }}</b><span>{{ t('people.figPapers',{n:entity.papers.length}) }}</span></div><div><b>{{ entity.core }}</b><span>{{ t('people.figCore',{n:entity.core}) }}</span></div><div><b>{{ plus(related.length) }}</b><span>{{ t('people.figRelated',{kind,n:related.length}) }}</span></div></div></div>
      <p class="finding">{{ finding }}</p><p v-if="kind==='author'" class="note">{{ t('people.authorNote') }}</p>
      <LoginCut :target="root" :cut="cut" :title="t(kind === 'author' ? 'auth.cutAuthorTitle' : 'auth.cutInstitutionTitle')"
        :lead="t(kind === 'author' ? 'auth.cutAuthorLead' : 'auth.cutInstitutionLead')" />
      <div ref="details" class="cols" :inert="locked || undefined"><div class="stack"><section><header><h2>{{ t('people.papersTitle') }}</h2><span>{{ t('people.papersNote') }}<template v-if="entity.papers.length>papers.length">{{ t('people.papersMissing',{n:entity.papers.length-papers.length}) }}</template></span></header><ol class="papers"><li v-for="paper in papers" :key="paper.id"><span class="date">{{ paper.published_date.slice(2).replaceAll('-','.') }}</span><span v-if="paper.relevance===3" class="core" :aria-label="t('people.corePaper')" :title="t('people.corePaper')" role="img"/><span v-else/><div><a class="title" :href="paperHref(paper)" lang="en">{{ paper.title }}</a><div v-if="summary(paper)" class="tl">{{ summary(paper) }}</div><div class="meta"><template v-if="paper.venue"><b>{{ paper.venue.name }}</b>{{ paper.venue.official?t('people.official'):'' }}{{ zh?'　':(paper.finance_domains.length?' · ':'') }}</template>{{ paper.finance_domains.map((id)=>shortLabel(taxonomy,'finance_domains',id,code)).join(' · ') }}</div></div></li></ol><p v-if="!papers.length" class="empty">{{ t('people.papersEmpty') }}</p></section></div>
        <div class="stack"><section v-if="kind==='author'"><header><h2>{{ t('people.coauthorsTitle') }}</h2><span>{{ t('people.coauthorsNote') }}</span></header><RadarRankList :items="(entity.coauthors||[]).slice(0,8)" kind="author" compact/></section><section><header><h2>{{ t('people.domainsTitle') }}</h2><span>{{ t('people.domainsNote') }}</span></header><RadarRankList :items="pairRows(entity.domains,'finance_domains')" compact/></section><section><header><h2>{{ t('people.methodsTitle') }}</h2></header><RadarRankList :items="pairRows(entity.methods,'methods')" compact/></section><section v-if="kind==='institution'"><header><h2>{{ t('people.partnersTitle') }}</h2></header><RadarRankList :items="(entity.co_institutions||[]).slice(0,6).map(named)" kind="institution" compact/></section><section v-if="kind==='institution'"><header><h2>{{ t('people.authorsTitle') }}</h2><span>{{ t('people.instAuthorsNote') }}</span></header><RadarRankList :items="(entity.authors||[]).slice(0,8)" kind="author" compact/></section><section v-else><header><h2>{{ t('people.affiliationsTitle') }}</h2></header><RadarRankList :items="(entity.institutions||[]).map(named)" kind="institution" compact/></section></div>
      </div>
    </template>
  </div>
</template>
<style scoped src="./people.css"></style>
<style scoped>ol{list-style:none;padding:0;margin:0}.entity h1{margin:0}.people :deep(a:hover){text-decoration:underline;text-underline-offset:4px}.papers .core{background:var(--accent);border:1px solid var(--ink)}@media(prefers-reduced-motion:reduce){*{transition:none!important}}</style>
