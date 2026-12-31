# 后台看板

网址 `https://quant.hfthnu.com/admin/`，只给站长一个人用，用密码登录。打开就能看到订阅、访客、AI 读取、Agent 调用和运维状态，不用再登录服务器跑命令。

## 有哪几页

| 页面 | 看什么 | 数据从哪来 |
|---|---|---|
| 概览 | 此刻在线、今天和近 7/30 天的访客、AI 读取、订阅变化，一排状态灯 | 下面各项的汇总 |
| 订阅 | 每位读者的邮箱、学校、状态、确认信什么时候发的、待确认几天；人数曲线；订阅框转化；每期周报的点击；读者反馈；今天飞书邮箱发了多少 | 订阅库 `~/subscribe/subscribers.db`（只读打开）、Umami 事件 |
| 读者 | 网站登录和注册：看到登录框、发验证码、新注册、填完引导的转化，登录框从哪里弹出，出错在哪一步，登录墙挡在哪些页面；每位读者的身份、单位、用途和细项，读者提的需求 | 上半页是 Umami 事件（网站 `auth.js` 发的）；下半页由看板服务器带着钥匙向新加坡的账号服务要（`/account/api/admin/readers`），转给页面，不存到看板的服务器上 |
| 访客 | 访客数、各栏目（中英文站分开）、热门页面、研报、代码、论文、来源、UTM、地区、设备、屏幕、系统、浏览器、语言、自定义事件和属性、读到哪、回访 | Umami 数据库，扣掉 Exa 机器人 |
| 停留与轨迹 | 一次看几页、访问时长、入口页、离开页、常见路径、漏斗、最近 50 次访问的完整时间线 | Umami 数据库 |
| AI 与 Agent | 每天（选「今天」时每小时）的 AI 读取，各家 AI，搜索引擎抓取；Agent / MCP 调用、问题原文、没搜到的问题 | nginx 日志；管理员导出的 Agent 调用报告 |
| 运维 | 服务器负载（广州、新加坡）、验证码发送、研报库同步、首页统计、磁盘、证书、订阅服务和 Agent 服务、GitHub Actions、各数据源最近一次成功的时间 | /proc、nginx 日志、新加坡账号服务、各日志和本机检查、GitHub 公开接口 |

拿不到的数据会写明原因，不会显示成 0。

## 两个程序

- **`collect.py`**：收集程序。qgh 的 crontab 每分钟跑一次，读各个数据源，把结果写成 `~/admin-dash/data/snapshot.json`（权限 600）。Umami 每 10 分钟查一次，GitHub 每 30 分钟查一次。某个数据源出错时，保留上一次成功的那份，并在运维页写明出错原因。
- **`admin_server.py`**：看板服务，监听 `127.0.0.1:8733`，由 nginx 转发 `/admin/`。只读快照文件，不碰数据库、docker 和日志。
  - 一个密码，存的是加盐的 PBKDF2 哈希（60 万轮）。
  - 登录后发 Cookie：HttpOnly、Secure、SameSite=Strict，7 天有效；退出后服务器端立刻作废。
  - 同一个地址 15 分钟内输错 5 次就暂停这个地址；一小时内所有地址加起来错 30 次就暂停全部登录。触发时推送飞书群。
  - 页面不加载任何第三方脚本，响应带 `noindex`、`no-store` 和严格的 CSP；不写访问日志。

页面在 `static/`，纯 HTML、CSS、JS，不需要构建。

## 第一次部署（qgh 身份）

```bash
mkdir -p ~/admin-dash/data && chmod 700 ~/admin-dash ~/admin-dash/data
# 从仓库拷过去（在本机运行）
scp -r scripts/site/admin/{collect.py,admin_server.py,static} hft:admin-dash/
scp scripts/site/admin/config.env.example hft:admin-dash/config.env
# 服务器上
chmod 600 ~/admin-dash/config.env
python3 ~/admin-dash/collect.py --check     # 跑一次，列出每个数据源是否成功
python3 ~/admin-dash/admin_server.py set-password   # 自己输入，至少 12 位
```

`collect.py` 要用到 `site_stats.py`，会在同目录、`../stats` 和 `~/site-stats` 里找；服务器上已经在 `~/site-stats`。订阅库的读取复用 `~/subscribe/subscribe_server.py`。

crontab 加一行：

```
* * * * * /usr/bin/python3 $HOME/admin-dash/collect.py >/dev/null 2>>$HOME/admin-dash/error.log
```

装服务（sudo 由服务器主人输入）：

```bash
sudo cp admin.service /etc/systemd/system/iqf-admin.service
sudo systemctl daemon-reload && sudo systemctl enable --now iqf-admin
```

nginx 的 `location /admin/` 和 Agent 调用报告的导出由管理员配置，说明另附。

## 改密码、忘记密码

再运行一次 `admin_server.py set-password`，然后 `sudo systemctl restart iqf-admin`。旧的登录全部失效。

## 本地预览（合成数据）

```bash
S=/tmp/admin-demo
python3 scripts/site/admin/demo_data.py $S --psql "<连到一个空 Postgres 的 psql 命令>"
python3 scripts/site/admin/collect.py --config $S/config.env --full
python3 scripts/site/admin/admin_server.py set-password --config $S/config.env
python3 scripts/site/admin/admin_server.py serve --config $S/config.env   # config.env 里 SECURE_COOKIE=0
```

合成数据的页面顶上标着「合成数据」。

## 测试

```bash
python3 -m unittest scripts/site/admin/test_collect.py scripts/site/admin/test_admin_server.py
```

## 口径

- **访客**：Umami 的访客，只扣掉确定是机器人的：Umami 按浏览器自报身份挡掉的机器人，以及 Exa（迈阿密、Linux、1920×1080、en-US 的那批会话），和首页统计用同一条规则。其他都算访客，其中可能混有装成普通浏览器、还没被认出来的程序。访客按「网络地址＋浏览器」每月计一次，不完全等于人数。
- **真实访客**（访客、停留与轨迹、阅读三页和概览默认显示，可切回「全部访客」）：在上面的访客里再去掉两类。
  - 自动程序：Linux、屏幕 1920×1080 或 800×600、语言 en-US 的会话，和 Windows 10、屏幕 1280×1200、语言 en-US 的会话。2026-12-23 查过近 30 天：这两种配置有 6,200 多个访客，只有 1 个停留到 45 秒（订阅框弹出的时间），其余访客里有 287 个。规则在 `collect.py` 的 `AUTOMATED_SETUPS`。
  - 每次访问都不超过 1 秒的访客。只看一页、没有别的动作的访问算不出时长，也算在这里面，所以真实访客是偏少的数。
  - 「此刻在看」只去掉自动程序，不按 1 秒筛，因为人可能还在读。累计真实访客只算查询窗口（90 天）里的。
- **今天**（访客、停留与轨迹、阅读、AI 与 Agent 四页的时段开关，和概览）：北京时间今天 0 点到现在。图改成每小时一个点，虚线是昨天同一小时。一位访客在几个小时都来过，每小时各算一次，所以各小时加起来比全天访客多。「比昨天同一时间」拿今天到现在和昨天 0 点到同一时刻比，不和昨天全天比；AI 读取按小时计数，当前这一小时按已过去的分钟折算。
  - AI 读取的小时计数存在 `state.json` 的 `ai_hours`，只留今天和昨天。新版第一次运行时用还留着的日志把今天和昨天补上，日志最早一行之前的小时显示「没有数据」，不当成 0。
- **注册账号**（概览、运维，12-30 起）：每 10 分钟问一次账号服务的总数（`ACCOUNT_COUNT`，默认 `https://quant.hfthnu.com/account/api/count`，不用配置）。账号存在新加坡的 Logto 里，测试站注册的账号也算。新注册数 = 现在的总数减去时段开始前一天最后记下的总数，所以从看板开始记的那天起才有；删掉的账号会让新注册数偏少。每天的总数存在 `state.json` 的 `accounts_days`。
- **服务器负载**（运维，12-30 起）：
  - 广州每分钟读一次 `/proc/loadavg`、`/proc/meminfo`；数 `/proc/net/tcp`、`tcp6` 里 80、443 端口已建立的连接，作为连接数。这是近似值：只数网站和读者之间的连接，nginx 连去新加坡的那一段不算，所以比 nginx 自己算的略少。
  - 上限 = `/etc/nginx/nginx.conf` 的 `worker_processes`（auto 即核数）×`worker_connections`。
  - nginx 错误日志（`NGINX_ERROR_LOG`，qgh 在 adm 组里能读）只数「worker_connections are not enough」；访问日志另数 5xx、504、499。都按分钟存在 `state.json` 的 `load_minutes`，留 24 小时，页面上每 5 分钟一个点。
  - 出网带宽（12-31 起）：每分钟读 `/proc/net/dev` 默认网卡（`/proc/net/route` 里默认路由那张，`NET_IFACE` 可指定）的发送字节，和上一分钟相减得出平均 Mbit/s。`BANDWIDTH_MBPS` 填腾讯云控制台上这台轻量服务器的峰值带宽后，七成标黄、九成标红并提醒；没填只显示数字。
  - 新加坡的负载、内存由账号服务的 `/account/api/admin/stats` 报，带看板钥匙（`DASHBOARD_KEY_FILE`）去取，地址是 `ACCOUNT_STATS_URL`。
- **验证码发送**（运维，12-30 起）：同一个接口给出今天已发给几个不同邮箱、上限、最近 48 小时每小时的发出、被挡（分原因）、验证、注册次数。
  - 「一天」按飞书发信邮箱的算法，UTC 0 点（北京 8 点）清零。
  - 今天已发分「网站」「Logto 登录页」两项（12-31 起）；还显示正在发、排队中的个数和排队超时的次数。
  - 「今天的发信量」那盏灯把订阅确认信和验证码的收件人加在一起，比飞书上限 `MAIL_DAILY_RECIPIENTS`（默认 200），因为两者用的是同一个飞书邮箱。
- **提醒**（12-30 起）：广州连接数过上限七成、近 5 分钟出现「连接数不够」、5 分钟 5xx 超过 30 次、1 分钟负载超过核数两倍、出网带宽到上限九成（填了 `BANDWIDTH_MBPS` 才有）时，collect.py 把提醒交给账号服务（`ACCOUNT_ALERT_URL`），由它发到意见群。同一类一小时最多一条，`ALERTS=0` 关掉。验证码那边的提醒由账号服务自己发。
- **网站登录和注册**（读者页，12-30 起）：网站的登录组件发 Umami 事件，只记走到哪一步，不记邮箱、验证码或输入的内容。`login-shown`（登录框弹出，`why` 是从哪里弹出）、`login-wall`（登录墙挡住内容，`page` 是哪一页，每页只记第一次）、`login-code`（验证码发出）、`login-verified`（验证码通过，`who` 分新老读者）、`signup-done`（建好账号）、`onboarding-done`（第一次填完两页引导）、`login-password`（密码登录）、`login-close`（没登录就关掉）、`login-error`（`step` 哪一步、`error` 什么错）。注册转化按访客先后做到哪一步算，只算新读者。网站带着这些事件上线以前，这部分是空的。
- **功能使用、搜索词和出错**（12-30 起，网站 `analytics.js` 发）：
  - `file-download {file, ext}`：本站 `/files/` 下不是 PDF 的文件和带 download 的链接（数据、代码、.ics）；
  - `search {area, q, results}`：站内所有搜索框，读者停下 1 秒、至少 2 个字才记，同页同词只记一次，q 截到 60 字，results 是页面上显示的结果数分档（0、1-9、10+）；论文雷达原来的 `radar-search` 从这天起不再发；
  - `filter {area}`：列表页的筛选按钮，每页每个栏目只记一次（原来只有论文雷达的 `radar-filter`）；
  - `paper-open {source, id}`：雷达和期刊列表里点开论文弹窗；
  - `account-change {what}`：登录后改了哪项设置（收藏、关注、方向、周报栏目、订阅等），同页同项一次；`request-open`、`request-sent {kind}`：意见与需求表单；`password-set`、`logout`；`calendar-subscribe`：复制活动日历订阅地址；
  - `lang-switch {to}`、`theme-toggle {to}`；
  - `load-error {what, page}`：页面数据没加载出来；`js-error {page, msg}`：网站自己的脚本出错，每页最多 3 次。
  `area` 是去掉 /en/ 以后地址的前两段，例如 library/scholars。
- **登录账号看过的页面**（读者页表格最后一列）：读者登录后，网站用账号 id 调 `umami.identify`，Umami 把这个 id 记在会话的 `distinct_id` 上，以后的浏览都归到这个账号；登录前的浏览不算，退出后这次会话也不会解绑。收集程序单独查这一列（查不到就留空，不影响别的），每个账号存近 90 天最近 30 页，存的是 id 不是邮箱；看板页面用下半页取到的读者 id 对上。
- **每位读者的回答和需求**（读者页下半）：看板服务器在广州，读者资料在新加坡。每次打开读者页，看板服务器（`/admin/api/readers`，要先登录看板）带着钥匙去问新加坡的账号服务，把回答原样转给页面，不写进硬盘；打开看板就能看到，不用再登录网站。钥匙是 `~/admin-dash/dashboard.key` 这个文件（只放钥匙，权限 600），和新加坡那台 `/etc/finpaperradar/account-dashboard.env` 里的 `FPR_ACCOUNT_DASHBOARD_KEY` 是同一把（设法见 `agent/deploy/README.md`）。两边没放或对不上时，读者页下半会说是哪种情况。换钥匙：新加坡那边重新生成并重启账号服务，再把新的写进这个文件，看板服务不用重启。账号服务一分钟内只问 Logto 一次。
- **访问时长**：一次访问里第一个和最后一个动作的时间差。只看了一页就走的访问算不出时长。
- **回访**：Umami 的访客编号每月换一次，跨月回来的人会被当成新访客，所以回访比例偏低。
- **AI 读取**：nginx 日志里按 User-Agent 认出的 AI，一个请求算一次，脚本、样式、图片不算。旧日志会被轮转删掉，所以从收集程序第一次运行时还留着的最早那天开始有数。
- **学校**：按邮箱后缀认，认不出的显示后缀。
- **栏目**（2026-12-24 起按网站 12-22 改版后的页头分）：一级栏目是页头的研究、资本与产业、资讯、全景图、开源与数据、Agent 接入，加上首页、订阅/关于/联系、其他页面；每栏下面是下拉菜单里的子栏目和它们的详情页。英文站（`/en/` 开头）用同一套划分，单独统计。规则在 `collect.py` 的 `SITE_SECTIONS` 和 `SECTIONS`。看板不按栏目存数，每次从 Umami 取数都按新规则重新分，所以改版前的访问也按新栏目算；旧地址按它现在跳转到的栏目算。网站加了新页面、规则还没覆盖时，地址会出现在「没归进栏目的页面」里。

  看板旧栏目名和新栏目的对应：

  | 改版前看板里的名字 | 现在算在 |
  |---|---|
  | 研报库（`/library/` 下除阅读页、代码页外的所有页面） | 拆开：`/library/` 和 `/library/reports` → 研究 / 卖方投研报告；`/library/papers` → 研究 / 期刊与工作论文；`/library/conferences` → 研究 / 会议论文；`/library/scholars` → 研究 / 学者名录；`/library/overseas` → 研究 / 海外机构研究；`/library/opensource` → 开源与数据 / 开源项目 |
  | 研报阅读页 | 研究 / 研报阅读页 |
  | 复现代码页 | 开源与数据 / 复现代码页 |
  | 论文雷达 | 研究 / 论文雷达 |
  | 论文详情页 | 研究 / 雷达论文页 |
  | 论文阅读页 | 研究 / arXiv 阅读器 |
  | 资讯 | 资讯 / 每日资讯（含往期 `/news/<期号>/`） |
  | 周报 | 资讯 / 周报 |
  | 教程 | 开源与数据 / 教程与方法笔记 |
  | 学习资源 | `/resources/` 本身 → 开源与数据 / 开源项目；`/resources/method-…` 等 → 教程与方法笔记 |
  | 知识库 | `/wiki/` 本身 → 开源项目；`/wiki/…` → 教程与方法笔记 |
  | Agent 接入页、订阅页面、关于 | 不变 |
  | 联系 | 账号、订阅与关于 / 投稿与联系 |
  | 其他页面里的新页面 | `/research/` → 研究总览；`/library/paper/…` → 期刊论文页；`/library/author/…` → 期刊作者页；`/library/session` → 会议场次页；`/paper/…` → 会议论文页；`/capital/` → 融资与交易；`/industry/…` → 产业专题；`/regulation/` → 监管原文与时间线；`/events/` → 会议征稿与竞赛；`/atlas/` → 全景图；`/open/` → 开源与数据总览 |

  2026-12-30 起，网站登录上线后新增的三个页面也有了栏目：`/account/` → 账号、订阅与关于 / 个人主页；`/privacy`、`/terms` → 隐私政策与用户协议。原来的「订阅、关于与联系」改叫「账号、订阅与关于」。

  漏斗也跟着改名：「研报」漏斗叫「卖方投研报告」，第二步是卖方投研报告列表；「论文」漏斗叫「论文雷达」，第二步是雷达论文页。

## What readers read (`reading_content.py`)

Joins the page-by-page trails of the PDF reader to what is on each page. Put it next to `collect.py`; it needs `pdftotext` (poppler-utils), and uses `PyPDF2`/`pypdf` for bookmarks when installed.

- `python3 reading_content.py index`: reads the files that appear in reader events, once each, into `DATA_DIR/page-content.json`. Run it hourly from cron, 20 files a run. `PRIVATE_PDFS` in config.env names a folder outside the web root with arXiv papers the site may not republish (`<id>.pdf`); it is read there and must never be served. The next Umami query of `collect.py` picks it up.
- `python3 reading_content.py export --out trails.csv`: every trail ever recorded, one row per page turn, with topic, section, figures and seconds. The dashboard itself shows the newest 100 readers of the last `UMAMI_DAYS`.
