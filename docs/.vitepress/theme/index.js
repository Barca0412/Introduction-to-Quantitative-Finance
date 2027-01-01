import { computed, defineAsyncComponent, h } from 'vue'
import DefaultTheme from 'vitepress/theme'
import { useData } from 'vitepress'
import './tokens.css'
import './content.css'
import './style.css'
import SiteHeader from './components/SiteHeader.vue'
import SiteFooter from './components/SiteFooter.vue'
import TabBar from './components/TabBar.vue'
import SectionBar from './components/SectionBar.vue'
import TutorialSidebar from './components/TutorialSidebar.vue'
import RadarNav from './components/RadarNav.vue'
import RadarNotice from './components/radar/RadarNotice.vue'
import ResourceIntro from './components/ResourceIntro.vue'
import ResourceOutline from './components/ResourceOutline.vue'
import WikiBacklinks from './components/WikiBacklinks.vue'
import WikiMeta from './components/WikiMeta.vue'
import TutorialList from './components/TutorialList.vue'
import { installAnalytics } from './analytics.js'
import { warmReaderOnIntent } from './components/library/pdfEngine.js'
import { installNavigation } from './navigation.mjs'
import { installBackNav } from './backNav.mjs'
import BackLink from './components/BackLink.vue'
import { loaders, pending, ReportCatalog, view } from './navigationViews.js'
import LoginDialog from './components/auth/LoginDialog.vue'
import Onboarding from './components/auth/Onboarding.vue'
import RequestForm from './components/auth/RequestForm.vue'
import SubscribeCard from './components/SubscribeCard.vue'
import { installSubscribeTimer } from './subscribe.js'
import LessonCut from './components/auth/LessonCut.vue'
import SaveReading from './components/auth/SaveReading.vue'
import { accountEnabled, auth, signedIn } from './auth.js'
import PageComments from './components/auth/PageComments.vue'
import { installLoginTimer } from './loginTimer.js'
import { installStaleBuildReload } from './staleBuild.js'
import { splitLocale } from '../locales.mjs'
import { useI18n } from './i18n/index.js'
import { firstVisitLanguage } from './i18n/firstVisit.js'
import { patchSvgLinkPathname } from './svgLinks.js'
import { gateLoader } from './hydrationGate.js'
const TutorialIndex = view('/tutorials/')
const HomePage = view('/')
const loadPdfReader = () => import('./components/library/PdfReader.vue')
const PdfReader = defineAsyncComponent(gateLoader(loadPdfReader))
const CodeViewer = defineAsyncComponent(gateLoader(() => import('./components/library/CodeViewer.vue')))
const ConferenceSession = defineAsyncComponent(gateLoader(() => import('./components/library/ConferenceSession.vue')))
const SiteArticle = view('/contact')
// 后加载的组件都经过 gateLoader：登录状态等它们接管完再放出来（hydrationGate.js，1-1）
const asyncComponent = load => defineAsyncComponent(gateLoader(load))
const RadarOverview = view('/arxiv/')
const RadarPapers = asyncComponent(() => import('./components/radar/RadarPapers.vue'))
const RadarTrends = asyncComponent(() => import('./components/radar/RadarTrends.vue'))
const RadarPeople = asyncComponent(() => import('./components/radar/RadarPeople.vue'))
const RadarEntity = asyncComponent(() => import('./components/radar/RadarEntity.vue'))
const RadarAbout = asyncComponent(() => import('./components/radar/RadarAbout.vue'))
const RadarPaperPage = asyncComponent(() => import('./components/radar/RadarPaperPage.vue'))
const LibraryPaperPage = asyncComponent(() => import('./components/papers/LibraryPaperPage.vue'))
const JournalPaperPage = asyncComponent(() => import('./components/library/JournalPaperPage.vue'))
const JournalAuthorPage = asyncComponent(() => import('./components/library/JournalAuthorPage.vue'))
const RadarArchive = asyncComponent(() => import('./components/radar/RadarArchive.vue'))
const RadarTopic = asyncComponent(() => import('./components/radar/RadarTopic.vue'))
const RadarWeekly = asyncComponent(() => import('./components/radar/RadarWeekly.vue'))
const RadarFaq = asyncComponent(() => import('./components/radar/RadarFaq.vue'))
const SectionOverview = asyncComponent(() => import('./components/SectionOverview.vue'))
const AgentAccess = view('/agent/')
const AtlasPage = view('/atlas/')
const NewsPage = view('/news/')
const NewsItemPage = asyncComponent(() => import('./components/news/NewsItem.vue'))
const EventsPage = view('/events/')
const RegulationPage = view('/regulation/')
const RegulationItem = asyncComponent(() => import('./components/regulation/RegulationItem.vue'))
const CapitalPage = view('/capital/')
const IndustryPage = view('/industry/')
const WeeklyDigest = asyncComponent(() => import('./components/weekly/WeeklyDigest.vue'))
const SubscribeTopics = asyncComponent(() => import('./components/SubscribeTopics.vue'))
const SubscribeFeedback = asyncComponent(() => import('./components/SubscribeFeedback.vue'))
const SubscribeLeaving = asyncComponent(() => import('./components/SubscribeLeaving.vue'))
const IconWrapper = asyncComponent(() => import('./components/IconWrapper.vue'))
const externalLink = (href,text) => h('a',{href,target:'_blank',rel:'noopener'},text)
export const RadarDatasetLinks = {setup(){ const {t}=useI18n(); return ()=>h('span',{class:'radar-dataset-links'},[
 t('site.fullData'), ...(__HF_DATASET_REPO__ ? [externalLink(`https://huggingface.co/datasets/${__HF_DATASET_REPO__}`,'Hugging Face'),' · '] : []), externalLink(__RADAR_RELEASE_URL__,'GitHub Release')
])}}
// Page checks use the path inside its language ('en/resources/x.md' -> 'resources/x.md').
const Layout = {setup(){
 const {frontmatter,page}=useData()
 const {t,link}=useI18n()
 const rel=computed(()=>splitLocale(page.value.relativePath).rest)
 const tutorial=computed(()=>Boolean(frontmatter.value.tutorial))
 const resource=computed(()=>rel.value.startsWith('resources/'))
 const radar=computed(()=>rel.value.startsWith('arxiv/'))
 // 教程和方法笔记：正文照常渲染，没登录时由 LessonCut 从约一屏半处盖毛玻璃（用户 12-28 定，不再只给目录）
 const lesson=computed(()=>tutorial.value || rel.value.startsWith('resources/method-'))
 return ()=>[h(DefaultTheme.Layout,{class:{'lecture-page':tutorial.value,'resource-page':resource.value}},{
 'layout-top':()=>[h(SiteHeader), h(SectionBar), radar.value ? h(RadarNav) : null, radar.value ? h(RadarNotice) : null, tutorial.value ? h('div',{class:'lecture-intro page'},[h(BackLink,{to:link('/tutorials/')}),h('header',{class:'lecture-heading'},[h('h1',frontmatter.value.title),h('p',{class:'read-lead'},frontmatter.value.lead||frontmatter.value.description)]),h(TutorialSidebar,{class:'lecture-mobile-sidebar',mobile:true})]) : null],
 'sidebar-nav-before':()=>tutorial.value?h(TutorialSidebar):null,
 'doc-before':()=>[...(tutorial.value?[h(SaveReading,{title:frontmatter.value.title})]:[resource.value?h(ResourceIntro):null,h(WikiMeta),rel.value.startsWith('resources/method-')?h(SaveReading,{title:frontmatter.value.title}):null]),lesson.value&&!signedIn.value?h(LessonCut):null],
 'aside-outline-before':()=>resource.value?h(ResourceOutline):null,
 'doc-after':()=>[h(WikiBacklinks),h(PageComments,{auto:true,place:'doc'})],
 // 登录关着或账号服务连不上时，照旧挂订阅卡（见 subscribe.js 的 openSubscribe）
 'layout-bottom':()=>[h(PageComments,{auto:true,place:'bottom'}),h(SiteFooter),h(TabBar),...(accountEnabled&&!auth.unavailable?[]:[h(SubscribeCard)])]
 }), h(LoginDialog), ...(accountEnabled?[h(Onboarding),h(RequestForm)]:[])]
}}
export default {extends:DefaultTheme,Layout,enhanceApp({app,router,siteData}){
 // First visit only: the language of the visitor's country (i18n/firstVisit.js).
 if(typeof window!=='undefined') firstVisitLanguage({base:siteData.value.base,pages:typeof __LOCALE_PAGES__==='object'&&__LOCALE_PAGES__?__LOCALE_PAGES__:{}})
 // SVG 里的链接（全景图的点和小方块）补上 pathname，VitePress 预取读它时不再报错（svgLinks.js，12-30）
 if(typeof window!=='undefined') patchSvgLinkPathname()
 if(typeof window!=='undefined') {
  installStaleBuildReload()
  installAnalytics(router)
  warmReaderOnIntent(loadPdfReader)
  installNavigation(router, siteData.value.base, loaders, loading => { pending.value = loading })
  installBackNav()
 }
 if(typeof window!=='undefined') { installLoginTimer(); installSubscribeTimer() }
 if(typeof window!=='undefined') document.addEventListener('click',event=>{const img=event.target.closest?.('.vp-doc img');if(img&&!img.closest('a'))window.open(img.currentSrc||img.src,'_blank','noopener')})
 for(const [name,component] of Object.entries({HomePage,TutorialIndex,TutorialList,ReportCatalog,PdfReader,CodeViewer,ConferenceSession,SiteArticle,RadarOverview,RadarPapers,RadarTrends,RadarPeople,RadarEntity,RadarAbout,RadarPaperPage,LibraryPaperPage,JournalPaperPage,JournalAuthorPage,RadarArchive,RadarTopic,RadarWeekly,RadarFaq,AgentAccess,AtlasPage,NewsPage,NewsItemPage,EventsPage,RegulationPage,RegulationItem,CapitalPage,IndustryPage,WeeklyDigest,SubscribeTopics,SubscribeFeedback,SubscribeLeaving,IconWrapper,RadarDatasetLinks,SectionOverview}))app.component(name,component)
}}
