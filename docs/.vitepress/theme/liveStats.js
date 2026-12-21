import { computed, onMounted, ref, watch } from 'vue'
import { withBase } from 'vitepress'
import { useI18n } from './i18n/index.js'

// 首页和订阅框共用一个数字和一个定时器。只读服务端合计，重复提交时不在本地加一。
const MAIN = 'https://quant.hfthnu.com/site-stats.json'
const STALE_MS = 10 * 60 * 1000
const stats = ref(null)
let readers = 0
let timer
let request

async function load() {
  if (!readers || document.hidden) return
  if (request) return
  const current = new AbortController()
  request = current
  const timeout = setTimeout(() => current.abort(), 8000)
  try {
    const url = location.hostname.endsWith('github.io') ? MAIN : withBase('/site-stats.json')
    const res = await fetch(url, { cache: 'no-store', signal: current.signal })
    const data = res.ok ? await res.json() : null
    const age = Date.now() - Date.parse(data?.updated_at)
    if (request === current) stats.value = Number.isFinite(age) && age < STALE_MS ? data : null
  } catch {
    if (request === current) stats.value = null
  } finally {
    clearTimeout(timeout)
    if (request === current) request = null
  }
}

export function useLiveStats(enabled = () => true) {
  const { t, fmt } = useI18n()
  onMounted(() => {
    watch(enabled, (show, _, cleanup) => {
      if (!show) return
      if (++readers === 1) {
        timer = setInterval(load, 5000)
        document.addEventListener('visibilitychange', load)
      }
      load()
      cleanup(() => {
        if (--readers) return
        clearInterval(timer)
        document.removeEventListener('visibilitychange', load)
        request?.abort()
        request = null
        stats.value = null
      })
    }, { immediate: true })
  })
  const subscriberCount = computed(() => {
    const n = stats.value?.total?.subscribers
    return Number.isSafeInteger(n) && n >= 0 ? t('subscribe.count', { n: fmt.number(n) }) : ''
  })
  return { stats, subscriberCount }
}
