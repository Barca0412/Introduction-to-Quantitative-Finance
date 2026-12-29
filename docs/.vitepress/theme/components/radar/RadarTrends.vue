<script setup>
import { computed, onMounted, ref } from 'vue'
import { loadManifest, loadStats, loadTaxonomy, loadAggregate } from '../../radarData.js'
import RadarLoadState from './RadarLoadState.vue'
import RadarTimeBars from './RadarTimeBars.vue'
import { REPOSITORY, COLLECTION_START, DAY, atUTC, isoDate, monthDay as monthDayZh, zhDate as zhDateIn, dateRange as dateRangeIn, weekStart, label as labelIn, shortLabel as shortLabelIn, listUrl as listUrlIn } from './sectionData.js'
import LoginCut from '../auth/LoginCut.vue'
import { beforeElement } from '../auth/cut.mjs'
import { auth, signedIn } from '../../auth.js'
import { useI18n } from '../../i18n/index.js'
const root = ref(null)
const locked = computed(() => auth.ready && !signedIn.value)
// 用户 12-28 定：「论文都在研究什么」和本月 / 全部露在外面，从三张分布图（金融领域、任务、方法）起盖
const cut = () => beforeElement(root.value, root.value?.querySelector('.g-dist'))
const { t, fmt, code, isZh, locale } = useI18n()
// The sectionData helpers in this page's language.
const label=(tax,group,id)=>labelIn(tax,group,id,code.value)
const shortLabel=(tax,group,id)=>shortLabelIn(tax,group,id,code.value)
const listUrl=(params,paperId)=>listUrlIn(params,paperId,code.value)
const dateRange=(from,until)=>dateRangeIn(from,until,code.value)
const zhDate=(date)=>zhDateIn(date,false,code.value)
// Chinese pages keep the short '11/26' axis dates; other languages use their own month names.
const monthDay=(date,withYear=false)=>isZh.value?monthDayZh(date,withYear):withYear?fmt.date(date):fmt.monthDay(date)
const nameOf=(row)=>isZh.value?row.name:(row.name_en||row.name)
const loading=ref(true), error=ref(''), manifest=ref(null), stats=ref(null), taxonomy=ref(null), keywords=ref(null), rising=ref(null), range=ref('month')
const latest=computed(()=>manifest.value?.latest_published_date || '')
const collectionStart=computed(()=>manifest.value?.collection_since || COLLECTION_START)
const monthStart=computed(()=>latest.value ? `${latest.value.slice(0,7)}-01` : '')
const facets=computed(()=>stats.value?.facets || {})
const observed=computed(()=>(facets.value.dates || []).map((date,index)=>({date,n:facets.value.total?.daily[index] || 0,core:facets.value.core?.daily[index] || 0})).filter((row)=>row.date>=collectionStart.value && row.date<=latest.value))
const weeks=computed(()=>{
  if(!latest.value || collectionStart.value>latest.value)return []
  const grouped=new Map()
  // Keep zero-paper weeks on the calendar instead of silently closing the gap.
  const start=Math.max(atUTC(weekStart(collectionStart.value)),atUTC(weekStart(latest.value))-11*7*DAY)
  for(let time=start;time<=atUTC(latest.value);time+=7*DAY){const key=isoDate(time);grouped.set(key,{key,n:0,core:0})}
  for(const row of observed.value){const item=grouped.get(weekStart(row.date));if(item){item.n+=row.n;item.core+=row.core}}
  const withYear=isoDate(start).slice(0,4)!==latest.value.slice(0,4)
  return [...grouped.values()].map((row)=>{const from=row.key<collectionStart.value?collectionStart.value:row.key;const end=isoDate(Math.min(atUTC(row.key)+6*DAY,atUTC(latest.value)));return {...row,label:from===end?monthDay(from,withYear):t('trends.weekRange',{from:monthDay(from,withYear),to:monthDay(end,withYear)}),accessibleLabel:from===end?from:t('trends.weekRange',{from,to:end}),href:listUrl({range:from===end?'day':'week',d:from})}})
})
const days=computed(()=>{
  if(!latest.value)return []
  const start=Math.max(atUTC(collectionStart.value),atUTC(latest.value)-27*DAY), counts=new Map(observed.value.map((row)=>[row.date,row])), out=[]
  for(let t=start;t<=atUTC(latest.value);t+=DAY){const key=isoDate(t), row=counts.get(key)||{n:0,core:0};out.push({...row,key,label:String(Number(key.slice(8))),accessibleLabel:key,href:listUrl({range:'day',d:key})})}
  return out
})
const dimensions=computed(()=>[{group:'finance_domains',param:'domain',name:t('trends.dimDomain')},{group:'task_types',param:'task',name:t('trends.dimTask')},{group:'methods',param:'method',name:t('trends.dimMethod')}])
const distributions=computed(()=>dimensions.value.map((dim)=>{
  const data=facets.value.dims?.[dim.group] || {}, ids=taxonomy.value?.order?.[dim.group] || Object.keys(data.total||{})
  const rows=ids.map((id)=>({id,name:shortLabel(taxonomy.value,dim.group,id),full:label(taxonomy.value,dim.group,id),n:range.value==='all'?(data.total?.[id]||0):(facets.value.dates||[]).reduce((sum,date,index)=>sum+(date>=monthStart.value?(data.daily?.[id]?.[index]||0):0),0)})).sort((a,b)=>b.n-a.n)
  return {...dim,rows,max:Math.max(1,...rows.map((row)=>row.n))}
}))
const rangeCount=computed(()=>range.value==='all'?(stats.value?.summary?.total_papers||0):(facets.value.dates||[]).reduce((sum,date,index)=>sum+(date>=monthStart.value?(facets.value.total?.daily[index]||0):0),0))
const keywordWeeks=computed(()=>(keywords.value?.weeks||[]).slice(-4))
const keywordRows=computed(()=>{
  const allWeeks=keywords.value?.weeks||[], last=allWeeks.length-1
  return Object.entries(keywords.value?.keywords||{}).map(([id,row])=>({id,name:nameOf(row),counts:row.counts})).sort((a,b)=>(b.counts[last]||0)-(a.counts[last]||0)||(b.counts[last-1]||0)-(a.counts[last-1]||0)||a.name.localeCompare(b.name,locale.value.lang)).slice(0,10).map((row)=>({...row,counts:row.counts.slice(-4)}))
})
const keywordMax=computed(()=>Math.max(1,...keywordRows.value.flatMap((row)=>row.counts)))
const risingKinds=computed(()=>[['domain',t('trends.risingDomain')],['method',t('trends.risingMethod')],['keyword',t('trends.risingKeyword')],['institution',t('trends.risingInstitution')]])
const risingName=(kind,item)=>kind==='domain'?label(taxonomy.value,'finance_domains',item.id):kind==='method'?label(taxonomy.value,'methods',item.id):nameOf(item)
async function load(){loading.value=true;error.value='';try{const [m,s,t,k,r]=await Promise.all([loadManifest(),loadStats(),loadTaxonomy(code.value),loadAggregate('weekly_keywords'),loadAggregate('rising')]);manifest.value=m;stats.value=s;taxonomy.value=t;keywords.value=k;rising.value=r}catch(e){error.value=e.message||t('trends.retryLater')}finally{loading.value=false}}
onMounted(load)
</script>
<template>
  <div ref="root" class="page screen radar-trends">
    <LoginCut :target="root" :cut="cut" :title="t('auth.cutTrendsTitle')" :lead="t('auth.cutTrendsLead')" />
    <div class="title-row"><div><h1>{{ t('trends.title') }}</h1><p class="title-sub">{{ t('trends.titleSub',{year:collectionStart.slice(0,4),date:zhDate(collectionStart),fullDate:fmt.date(collectionStart)}) }}</p></div></div>
    <p class="wip">{{ t('trends.wipBefore') }}<a class="text-link" :href="`${REPOSITORY}/issues`" target="_blank" rel="noopener">{{ t('trends.wipIssue') }}</a>{{ t('trends.wipMiddle') }}<a class="text-link" :href="REPOSITORY" target="_blank" rel="noopener">{{ t('trends.wipRepo') }}</a>{{ t('trends.wipAfter') }}</p>
    <RadarLoadState :loading="loading" :error="error" @retry="load"/>
    <template v-if="!loading && !error">
      <div class="grid g-time"><section class="block" aria-labelledby="weeks-title"><div class="block-head"><h2 id="weeks-title">{{ t('trends.weeksTitle') }}</h2><p class="legend"><span><i class="k-core"/>{{ t('trends.legendCore') }}</span><span><i class="k-rest"/>{{ t('trends.legendRest') }}</span></p></div><RadarTimeBars :columns="weeks"/><p class="block-note">{{ t('trends.weeksNote') }}</p></section><section class="block" aria-labelledby="days-title"><div class="block-head"><h2 id="days-title">{{ t('trends.daysTitle') }}</h2><p class="block-note">{{ dateRange(days[0]?.key, latest) }}</p></div><RadarTimeBars :columns="days" daily/></section></div>
      <div class="dist-head"><h2>{{ t('trends.distTitle') }}</h2><span class="seg" role="group" :aria-label="t('trends.rangeLabel')"><button type="button" :aria-pressed="range==='month'" @click="range='month'">{{ t('trends.rangeMonth',{month:Number(latest.slice(5,7)),date:fmt.monthDay(monthStart)}) }}</button><button type="button" :aria-pressed="range==='all'" @click="range='all'">{{ t('trends.rangeAll') }}</button></span><p class="block-note">{{ t('trends.distNote',{all:range==='all',date:zhDate(monthStart),n:rangeCount}) }}</p></div>
      <div class="grid g-dist" :inert="locked || undefined"><section v-for="dim in distributions" :key="dim.group" class="block" :aria-labelledby="`dist-${dim.group}`"><div class="block-head"><h2 :id="`dist-${dim.group}`">{{ dim.name }}</h2></div><div class="blist" :style="{'--label':isZh?'6.5em':'13em'}"><a v-for="row in dim.rows" :key="row.id" :href="listUrl({range,[dim.param]:row.id})" :aria-label="t('trends.rowCount',{name:row.full,n:row.n})"><span>{{ row.name }}</span><span class="bl-track"><span class="bl-fill" :style="{'--w':row.n/dim.max}"/></span><span class="bl-n num">{{ row.n }}</span></a></div></section></div>
      <div class="grid g-kw" :inert="locked || undefined"><section class="block" aria-labelledby="keywords-title"><div class="block-head"><h2 id="keywords-title">{{ t('trends.keywordsTitle') }}</h2><p class="block-note">{{ t('trends.keywordsNote',{n:keywordRows.length}) }}</p></div><div class="kw-scroll"><table v-if="keywordRows.length" class="kw-table"><thead><tr><th scope="col">{{ t('trends.keywordHeader') }}</th><th v-for="(week,index) in keywordWeeks" :key="week" class="n" scope="col">{{ t('trends.keywordWeek',{date:monthDay(week),current:index===keywordWeeks.length-1}) }}</th></tr></thead><tbody><tr v-for="row in keywordRows" :key="row.id"><th scope="row"><a :href="listUrl({range:'all',q:row.name,mode:'kw'})">{{ row.name }}</a></th><td v-for="(count,index) in row.counts" :key="index" class="n"><span class="kw-bar" :class="{'is-now':index===row.counts.length-1}" :style="{'--w':count/keywordMax}"/><span class="num">{{ count }}</span></td></tr></tbody></table><p v-else class="block-note">{{ t('trends.keywordsEmpty') }}</p></div></section><section class="block" aria-labelledby="rising-title"><div class="block-head"><h2 id="rising-title">{{ t('trends.risingTitle') }}</h2></div><template v-if="!rising?.enough_history"><p class="plain">{{ t('trends.risingNotEnough') }}</p><p class="block-note">{{ t('trends.risingNote',{n:rising?.weeks_compared?.length || 0}) }}</p></template><template v-else><div v-for="[key,name] in risingKinds" :key="key"><h3 class="rise-h">{{ name }}</h3><ul v-if="rising.lists?.[key]?.length" class="rise"><li v-for="item in rising.lists[key].slice(0,5)" :key="item.id"><span>{{ risingName(key,item) }}</span><span class="num">{{ t('trends.risingItem',{n:item.n,isNew:item.new,mean:item.mean_before}) }}</span></li></ul><p v-else class="block-note">{{ t('trends.risingNone') }}</p></div></template></section></div>
    </template>
  </div>
</template>
<style scoped src="./visuals.css"></style>
<style scoped src="./trends.css"></style>
<style scoped>.kw-scroll{overflow-x:auto}.kw-table{border-collapse:collapse}.radar-trends{--hover:color-mix(in srgb,var(--surface) 70%,var(--bg))}.rise{list-style:none;padding:0}.title-row h1{margin:0}.kw-table th a:hover{text-decoration:underline;text-underline-offset:3px}@media(prefers-reduced-motion:reduce){*{transition:none!important}}</style>
