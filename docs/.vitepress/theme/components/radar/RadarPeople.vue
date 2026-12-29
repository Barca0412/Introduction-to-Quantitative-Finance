<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { loadManifest, loadTaxonomy, loadAggregate } from '../../radarData.js'
import LoginCut from '../auth/LoginCut.vue'
import { beforeElement } from '../auth/cut.mjs'
import { auth, signedIn } from '../../auth.js'
import { useI18n } from '../../i18n/index.js'
import RadarLoadState from './RadarLoadState.vue'
import RadarRankList from './RadarRankList.vue'
import RadarEntityLink from './RadarEntityLink.vue'
import { COLLECTION_START, label, shortLabel, periodOptions, zhDate } from './sectionData.js'
const root = ref(null)
const locked = computed(() => auth.ready && !signedIn.value)
const cut = () => beforeElement(root.value, root.value?.querySelector('.cols'))
const { t, code, link } = useI18n()
const loading=ref(true),error=ref(''),manifest=ref(null),taxonomy=ref(null),leaders=ref(null),teams=ref([]),period=ref('30d'),showAll=ref(false)
// Chinese pages show the data's own names; other languages the English name, else the original.
const zh=computed(()=>code.value==='zh')
const named=(item)=>zh.value?item:{...item,name:item.name_en||item.name}
const options=computed(()=>periodOptions(leaders.value,code.value))
const current=computed(()=>leaders.value?.periods?.[period.value] || null)
const periodName=computed(()=>options.value.find((item)=>item.key===period.value)?.name || '')
const totals=computed(()=>current.value?.totals || {})
const countries=computed(()=>Object.fromEntries((current.value?.countries||[]).map((item)=>[item.code,zh.value?item.name:(item.name_en||taxonomy.value?.countries?.get(item.code)||item.name)])))
const describe=(item)=>zh.value
  ?[item.name_en,item.type_zh||t('people.unknownType'),countries.value[item.country]||item.country||t('people.unknownCountry')]
  :[item.type_en||taxonomy.value?.institution_types?.get(item.type)||t('people.unknownType'),item.country_en||countries.value[item.country]||taxonomy.value?.countries?.get(item.country)||item.country||t('people.unknownCountry')]
const institutions=computed(()=>(current.value?.institutions||[]).map((item)=>({...named(item),description:describe(item).filter(Boolean).join(' · ')})))
const shownInstitutions=computed(()=>showAll.value?institutions.value:institutions.value.slice(0,16))
const companies=computed(()=>(current.value?.companies||[]).slice(0,5).map(named))
const authors=computed(()=>(current.value?.authors||[]).slice(0,10).map((item)=>zh.value?item:{...item,institution:item.institution_en||item.institution}))
const countryRows=computed(()=>(current.value?.countries||[]).slice(0,7).map((item)=>({...item,name:countries.value[item.code]||item.name})))
const grid=computed(()=>current.value?.institution_domain||{domains:[],rows:[]})
const gridRows=computed(()=>grid.value.rows.map((row)=>({...named(row),cells:row.counts||row.cells||[],n:row.n ?? institutions.value.find((item)=>item.id===row.id)?.n ?? 0})))
const gridMax=computed(()=>Math.max(0,...gridRows.value.flatMap((row)=>row.cells)))
const finding=computed(()=>{
  if(!current.value)return ''
  const beginning=t('people.findingStart',{period:periodName.value,papers:current.value.papers,institutions:totals.value.institutions || 0}), top=institutions.value[0]
  if(!top)return beginning
  const tied=institutions.value.filter((item)=>item.n===top.n)
  return beginning+(tied.length===1?t('people.findingTop',{name:top.name,n:top.n,core:top.core}):t('people.findingTied',{names:tied.map((item)=>item.name),n:top.n}))
})
const collaboration=computed(()=>{
  const co=current.value?.collaboration||{}
  return [['collabEducation','education','sw-data'],['collabMixed','mixed','sw-muted'],['collabCompany','company','sw-soft'],['collabOther','other','sw-pale'],['collabUnknown','unknown','sw-none']].map(([name,key,cls])=>({name:t(`people.${name}`),key,cls,n:co[key]||0}))
})
const collaborationTotal=computed(()=>collaboration.value.reduce((sum,item)=>sum+item.n,0))
const crossPairs=computed(()=>(current.value?.cross_country?.pairs||[]).slice(0,5).map((item)=>({...item,id:item.pair,name:(zh.value?item.names:(item.names_en||item.names)).join(t('people.pairJoin'))})))
const dotSize=(n)=>n===0?0:n===1?1:n<=3?2:n<=5?3:4
const domainSummary=(row)=>row.cells.map((n,index)=>({id:grid.value.domains[index],n})).filter((item)=>item.n).sort((a,b)=>b.n-a.n).slice(0,3).map((item)=>`${shortLabel(taxonomy.value,'finance_domains',item.id,code.value)} ${item.n}`).join(' · ')
const cellLabel=(row,index,count)=>t('people.cellLabel',{name:row.name,domain:label(taxonomy.value,'finance_domains',grid.value.domains[index],code.value),n:count})
function selectPeriod(key){period.value=key;showAll.value=false}
async function load(){loading.value=true;error.value='';try{const [m,tx,l,te]=await Promise.all([loadManifest(),loadTaxonomy(code.value),loadAggregate('leaders'),loadAggregate('teams')]);manifest.value=m;taxonomy.value=tx;leaders.value=l;teams.value=te?.teams||[];if(!l?.periods?.[period.value])period.value=Object.keys(l?.periods||{})[0]||'30d'}catch(e){error.value=e.message||t('people.tryLater')}finally{loading.value=false}}
onMounted(load)
watch(code,()=>{if(typeof window!=='undefined')load()})
</script>
<template>
  <div ref="root" class="page people">
    <LoginCut :target="root" :cut="cut" :title="t('auth.cutPeopleTitle')" :lead="t('auth.cutPeopleLead')" />
    <div class="head"><div><h1>{{ t('people.title') }}</h1><p class="finding">{{ finding }}</p></div><div class="seg" role="group" :aria-label="t('people.periodLabel')"><button v-for="item in options" :key="item.key" type="button" :aria-pressed="period===item.key" @click="selectPeriod(item.key)">{{ item.name }}</button></div></div>
    <p class="note">{{ t('people.scope') }}<a :href="link('/library/scholars')">{{ t('people.scopeLink') }}</a>{{ t('people.scopeEnd') }}</p>
    <p class="note">{{ t('people.collectionNote',{date:zhDate(manifest?.collection_since || COLLECTION_START, true, code),year:manifest?.latest_published_date?.slice(0,4)}) }}</p>
    <RadarLoadState :loading="loading" :error="error" @retry="load"/>
    <template v-if="current && !loading && !error">
      <section class="block"><header><h2>{{ t('people.matrixTitle') }}</h2><span>{{ t('people.matrixNote',{period:periodName,rows:gridRows.length,domains:grid.domains.length}) }}</span></header><table class="matrix"><thead><tr><th scope="col"><span class="sr-only">{{ t('people.institutionCol') }}</span></th><th v-for="domain in grid.domains" :key="domain" scope="col" :title="label(taxonomy,'finance_domains',domain,code)">{{ shortLabel(taxonomy,'finance_domains',domain,code) }}</th></tr></thead><tbody><tr v-for="row in gridRows" :key="row.id"><th class="row" scope="row"><RadarEntityLink :item="row"/><small>{{ t('people.papersN',{n:row.n}) }}</small></th><td v-for="(count,index) in row.cells" :key="grid.domains[index]"><span class="dot" :class="[`s${dotSize(count)}`,{'top':count===gridMax && count>1}]" role="img" :aria-label="cellLabel(row,index,count)" :title="cellLabel(row,index,count)">{{ count>1?count:'' }}</span></td></tr></tbody></table><p v-if="!gridRows.length" class="empty">{{ t('people.matrixEmpty') }}</p><p class="legend matrix-legend"><span><span class="dot s1"/>{{ t('people.legendOne') }}</span><span><span class="dot s2">3</span>{{ t('people.legendTwoThree') }}</span><span><span class="dot s3">5</span>{{ t('people.legendFourFive') }}</span><span><span class="dot s0"/>{{ t('people.legendNone') }}</span><span v-if="gridMax>1"><span class="dot s2 top">{{ gridMax }}</span>{{ t('people.legendTop') }}</span></p><ol class="rank plain matrix-list"><li v-for="(row,index) in gridRows" :key="row.id"><span class="no">{{ index+1 }}</span><span class="name"><RadarEntityLink :item="row"/><small>{{ domainSummary(row) }}</small></span><span class="num">{{ t('people.papersN',{n:row.n}) }}</span></li></ol></section>
      <div class="cols" :inert="locked || undefined"><div class="stack"><section><header><h2>{{ t('people.institutionsTitle') }}</h2><span>{{ t('people.institutionsNote',{n:totals.institutions}) }}</span><button v-if="institutions.length>16" class="more" type="button" :aria-expanded="showAll" @click="showAll=!showAll">{{ showAll?t('people.showTop16'):t('people.showTopN',{n:institutions.length}) }}</button></header><RadarRankList :items="shownInstitutions" kind="institution" numbered show-core/><p class="legend"><span><i class="sw-data"/>{{ t('people.legendCore') }}</span><span><i class="sw-soft"/>{{ t('people.legendOther') }}</span><span>{{ t('people.legendTies') }}</span></p></section></div>
        <div class="stack"><section><header><h2>{{ t('people.companiesTitle') }}</h2><span>{{ t('people.companiesNote',{n:totals.companies,papers:(current.collaboration?.company||0)+(current.collaboration?.mixed||0)}) }}</span></header><RadarRankList :items="companies" kind="institution" compact/></section><section><header><h2>{{ t('people.countriesTitle') }}</h2><span>{{ t('people.countriesNote',{n:totals.countries}) }}</span></header><RadarRankList :items="countryRows" compact/></section><section><header><h2>{{ t('people.crossTitle') }}</h2><span>{{ t('people.crossNote',{n:current.cross_country?.papers || 0}) }}</span></header><RadarRankList :items="crossPairs" compact/></section><section><header><h2>{{ t('people.collabTitle') }}</h2><span>{{ t('people.collabNote') }}</span></header><div class="split" role="img" :aria-label="collaboration.map((item)=>t('people.collabPart',{name:item.name,n:item.n})).join(t('people.collabSep'))"><i v-for="part in collaboration.filter((item)=>item.n)" :key="part.key" :class="part.cls" :style="{width:`${100*part.n/(collaborationTotal||1)}%`}"/></div><ul class="kv"><li v-for="part in collaboration" :key="part.key"><span><i :class="part.cls"/>{{ part.name }}</span><span>{{ t('people.papersN',{n:part.n}) }}<small>{{ Math.round(100*part.n/(collaborationTotal||1)) }}%</small></span></li></ul></section></div>
      </div>
      <div class="cols" :inert="locked || undefined"><div class="stack"><section><header><h2>{{ t('people.teamsTitle') }}</h2><span>{{ t('people.teamsNote',{n:teams.length}) }}</span></header><ol v-if="teams.length" class="teams"><li v-for="(team,index) in teams.slice(0,6)" :key="team.id || index"><div class="where"><template v-for="(institution,i) in team.institutions.slice(0,2)" :key="institution.id"><span v-if="i">{{ t('people.sep') }}</span><RadarEntityLink :item="institution"/></template><small>{{ t('people.teamMeta',{members:team.members.length,papers:team.papers,core:team.core}) }}</small></div><div class="who"><template v-for="(person,i) in team.members.slice(0,7)" :key="person.id"><span v-if="i" class="sep"> · </span><RadarEntityLink kind="author" :item="person"/></template><span v-if="team.members.length>7">{{ t('people.teamMore',{n:team.members.length}) }}</span></div><div class="what">{{ team.domains.map(([id,n])=>`${shortLabel(taxonomy,'finance_domains',id,code)} ${n}`).join(' · ') }}</div></li></ol><p v-else class="empty">{{ t('people.teamsEmpty') }}</p></section></div><div class="stack"><section><header><h2>{{ t('people.authorsTitle') }}</h2><span>{{ t('people.authorsNote',{n:totals.authors,shown:Math.min(10,current.authors?.length||0)}) }}</span></header><RadarRankList :items="authors" kind="author" numbered plain show-core/></section></div></div>
      <p class="note missing">{{ t('people.scopeNote') }}</p>
    </template><p v-else-if="!loading && !error" class="empty">{{ t('people.noData') }}</p>
  </div>
</template>
<style scoped src="./people.css"></style>
<style scoped>
ol,ul{list-style:none;padding:0;margin:0}.head h1{margin:0}.missing{margin-top:40px}.matrix{border-collapse:collapse}.matrix thead th:not(:first-child){max-width:4em;white-space:normal}.people :deep(a:hover){text-decoration:underline;text-underline-offset:4px}.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0)}@media(prefers-reduced-motion:reduce){*{transition:none!important}}
</style>
