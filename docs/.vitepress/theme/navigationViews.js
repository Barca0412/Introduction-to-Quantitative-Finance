import { defineAsyncComponent, h, shallowRef } from 'vue'
import { useI18n } from './i18n/index.js'
import { sharedLoader } from './navigation.mjs'
import { gateLoader } from './hydrationGate.js'

// The component and the selected collection load in parallel, on both the
// server and the client. No client-only data fetch or loss of static HTML.
function catalog(kind, records) {
  return async () => {
    const [{ default: View }, section] = await Promise.all([
      import('./components/library/ReportCatalog.vue'), records?.(),
    ])
    return () => h(View, { kind, section: section?.data })
  }
}

// The research and open-source overviews (/research/, /open/) share one small component.
function overview(section) {
  return async () => {
    const { default: View } = await import('./components/SectionOverview.vue')
    return () => h(View, { section })
  }
}

const destinations = {
  '/': () => import('./components/HomePage.vue'),
  '/tutorials/': () => import('./components/TutorialIndex.vue'),
  '/library/': catalog('reports', () => import('./libraryReports.data.js')),
  '/library/papers': catalog('papers', () => import('./libraryPapers.data.js')),
  '/library/overseas': catalog('overseas', () => import('./libraryOverseas.data.js')),
  '/library/opensource': catalog('opensource', () => import('./libraryOpensource.data.js')),
  '/library/conferences': catalog('conferences'),
  '/library/scholars': catalog('scholars'),
  '/research/': overview('research'),
  '/open/': overview('open'),
  '/arxiv/': () => import('./components/radar/RadarOverview.vue'),
  '/atlas/': () => import('./components/atlas/AtlasPage.vue'),
  '/news/': () => import('./components/news/NewsPage.vue'),
  '/events/': () => import('./components/events/EventsPage.vue'),
  '/regulation/': () => import('./components/regulation/RegulationPage.vue'),
  '/capital/': () => import('./components/capital/CapitalPage.vue'),
  '/industry/': () => import('./components/industry/IndustryPage.vue'),
  '/agent/': () => import('./components/agent/AgentAccess.vue'),
  '/contact': () => import('./components/SiteArticle.vue'),
}
export const loaders = Object.fromEntries(Object.entries(destinations).map(([path, load]) => [path, sharedLoader(load)]))
export const pending = shallowRef(false)

function LoadingView() {
  const { t } = useI18n()
  return h('div', { class: 'page nav-wait', role: 'status' }, t('site.loadingPage'))
}

function FailedView() {
  const { t } = useI18n()
  return h('div', { class: 'page nav-wait', role: 'alert' }, [
    t('site.pageLoadFailed'), ' ',
    h('button', { type: 'button', onClick: () => location.reload() }, t('site.reloadPage')),
  ])
}

export const view = path => defineAsyncComponent({
  loader: gateLoader(loaders[path]), delay: 120, loadingComponent: LoadingView, errorComponent: FailedView,
})

const catalogs = {
  reports: view('/library/'), papers: view('/library/papers'), overseas: view('/library/overseas'),
  conferences: view('/library/conferences'), scholars: view('/library/scholars'), opensource: view('/library/opensource'),
}
export function ReportCatalog({ kind = 'reports' }) {
  return h(catalogs[kind])
}
