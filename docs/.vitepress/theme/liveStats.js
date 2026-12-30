import { computed, onMounted, ref, watch } from 'vue'
import { withBase } from 'vitepress'
import { useI18n } from './i18n/index.js'
import { accountMode } from './auth.js'

// 首页和订阅框共用一个数字和一个定时器。只读服务端合计，重复提交时不在本地加一。
const MAIN = 'https://quant.hfthnu.com/site-stats.json'
const STALE_MS = 10 * 60 * 1000
const stats = ref(null)
// 注册账号数由账号服务报（/account/api/count），十分钟取一次；取不到就只显示订阅数。
const accounts = ref(null)
let accountsAt = 0
let readers = 0
let timer
let request

async function loadAccounts() {
  if (accountMode !== 'live' || Date.now() - accountsAt < STALE_MS) return
  accountsAt = Date.now()
  try {
    const res = await fetch(withBase('/account/api/count'), { signal: AbortSignal.timeout(8000) })
    const n = res.ok ? (await res.json())?.accounts : null
    accounts.value = Number.isSafeInteger(n) && n >= 0 ? n : null
  } catch {
    accounts.value = null
  }
}

async function load() {
  if (!readers || document.hidden) return
  loadAccounts()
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
    // 注册数和订阅数直接相加（12-29 定，不按邮箱去重）。没有账号服务的站点只有订阅数，文案也照旧。
    const n = stats.value?.total?.subscribers
    if (!Number.isSafeInteger(n) || n < 0) return ''
    if (accounts.value === null) return t('subscribe.count', { n: fmt.number(n) })
    return t('subscribe.readers', { n: fmt.number(n + accounts.value) })
  })
  return { stats, subscriberCount }
}
