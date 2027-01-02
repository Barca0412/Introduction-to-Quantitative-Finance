// 登录状态等后加载的组件接管完再放出来（1-1）。
//
// 页面先由服务器按「还不知道谁登录了」写成 HTML。雷达、期刊、研报阅读器这类组件是后加载的：浏览器先取它们的
// 脚本，取到后才接管服务器写的那一块。「谁登录了」的请求如果比脚本先回来，组件接管时已按「没登录」或「已登录」
// 算，模板和 HTML 对不上，Vue 会把节点挂错位置（1-1 正式站复现：没登录时雷达论文页整条工具栏被挪到导航栏上面，
// 登录框不见了），控制台报「Hydration completed but contains mismatches」。
//
// 做法：首次打开页面时，后加载组件的加载函数都经过 gateLoader 记一笔；auth.js 拿到登录状态后先等
// afterHydration()，等这些组件都接管完再把状态写进 auth。状态第一次放出来以后就不再拦，之后站内跳转照常。
// 普通组件在页面接管时一次接管完，登录请求那时还没发出，不用经过这里。
let pending = 0
let open = false
const waiters = []

function release() {
  pending -= 1
  if (pending === 0) waiters.splice(0).forEach(resolve => resolve())
}

// 包住 defineAsyncComponent 的加载函数。脚本取到后 Vue 在同一轮里接管这一块，所以放到下一个宏任务再记完成；
// 组件里面如果还有后加载的组件，它们在外层接管时已经记上了，不会漏。
export function gateLoader(loader) {
  if (typeof window === 'undefined') return loader
  return (...args) => {
    if (open) return loader(...args)
    pending += 1
    let loading
    try {
      loading = Promise.resolve(loader(...args))
    } catch (error) {
      setTimeout(release, 0)
      throw error
    }
    const done = () => setTimeout(release, 0)
    loading.then(done, done)
    return loading
  }
}

// 等首次打开时所有后加载的组件接管完。脚本迟迟取不到时最多等 limit 毫秒，照旧放出登录状态，不让页面一直不锁。
export function afterHydration(limit = 8000) {
  if (open || pending === 0) {
    open = true
    return Promise.resolve()
  }
  return new Promise(resolve => {
    let timer
    const finish = () => { clearTimeout(timer); open = true; resolve() }
    waiters.push(finish)
    timer = setTimeout(finish, limit)
  })
}
