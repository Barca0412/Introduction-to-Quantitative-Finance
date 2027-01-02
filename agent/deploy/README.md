# 部署在线服务

在线服务是一个 Node 程序，只监听本机端口 8732，由网站的 nginx 转发 `/mcp` 和 `/api/v1/`。它读网站每次部署时生成的 `/var/www/quant/data/v1`，数据更新后一分钟内自动换成新的，不用重启。

## 上线：四步

**1. 网站先部署带 `data/v1` 的版本**（合并代码后自动完成）。服务读的就是这份数据。

**2. 打安装包，传到服务器**（在仓库里执行，需要 Node.js）：

```sh
node agent/deploy/pack.mjs
scp .site-build/finpaperradar-*.tgz 用户名@服务器:
```

包里有程序、锁定版本的依赖和安装脚本，约 4 MB。服务器上不需要 npm，也不需要仓库。

**3. 在服务器上安装**：

```sh
tar -xzf finpaperradar-*.tgz
bash finpaperradar/agent/deploy/install.sh --check
sudo bash finpaperradar/agent/deploy/install.sh
```

`--check` 只看不改，会说明有没有合适的 Node.js、网站数据在不在、nginx 会改哪一行。正式安装做这几件事：

- 建一个只跑这个服务的系统用户 `finpaperradar`，程序放 `/opt/finpaperradar`，调用记录放 `/var/lib/finpaperradar/usage`（只有这个用户和管理员能读）；
- 服务器没有 Node.js 20 以上版本时，下载一份放在 `/opt/finpaperradar/node`，核对校验和，不动系统里的其他程序；
- 装好并启动系统服务 `finpaperradar`。新版启动不了会自动换回上一版；
- 在 `/etc/nginx/conf.d/quant.hfthnu.com.conf` 里加一行 `include`，接上转发，并让 `.md` 页面按文本返回（nginx 默认当成下载文件）。先备份，nginx 不接受就改回原样。

**4. 确认能用之后，让网页显示在线地址**：

```sh
curl -s https://quant.hfthnu.com/api/v1/ | head -c 200
```

有返回，就在 GitHub 仓库的 Settings → Secrets and variables → Actions → Variables 里新建 `HOSTED_AGENT`，值填 `1`，再运行一次网站部署。接入页和 `llms.txt` 会显示在线地址。想撤下来，删掉这个变量再部署一次。

## 更新和移除

- 程序有改动：重新打包、上传、运行安装脚本。只是网站数据更新不用动它。
- 移除：`sudo bash finpaperradar/agent/deploy/install.sh --remove`。调用记录会留下。

## 来源地址记在哪里

调用者的 IP 只记在程序自己的调用记录里（`/var/lib/finpaperradar/usage`，只有服务用户和管理员能读，180 天后只留人数），不进 nginx 的日志：

- 这几个地址单独写一份访问日志，格式里没有来源地址，也没有问号后面的内容。否则用网址接口提的问题会连同 IP 一起进 nginx 的日志，而那份日志谁能读、留多久不归这个程序管。
- 错误日志只留 `crit` 以上。nginx 在服务重启的间隙会记一条 `error`，里面有来源地址和完整网址。
- `X-Real-IP` 传给本机的程序，用来限速（每个地址每分钟 120 次）和写进调用记录。关闭记录的调用（`/mcp/private`、`log=off`）不记地址。

因为不再写进网站的访问日志，`scripts/site/stats` 的统计里看不到 `/mcp` 和 `/api/v1/`，这两个入口看下面的报告。

## 看研究需求

```sh
cd /opt/finpaperradar/current
sudo -u finpaperradar "$(sed -n 's/^ExecStart=\([^ ]*\).*/\1/p' /etc/systemd/system/finpaperradar.service)" agent/usage.mjs report --log-dir /var/lib/finpaperradar/usage --days 7
```

`--days` 可以是 1 到 180；`--format` 可以是 `md`、`html`、`json`；`--out` 写到文件。报告里有问题原文，只给管理员看，不要放到网站目录下。

原始记录每天一个文件，满 180 天后程序自动把那一天折算成一行汇总数字（`summary.jsonl`）并删掉原文件。

## 整届列出的每日上限

登录的账号每天能整届列出（会议加年份不带关键词，或会议议程按分会场全列）的次数默认 20 次，按 UTC 日期算，记在内存里，服务重启后当天重新计。要改就在服务的环境变量里设 `FINPAPERRADAR_ROSTER_PER_DAY`，0 为不限。上限只对登录的账号生效：调用工具时要把账号传给 `query` 的第四个参数 `{ account }`；按条数扣点用 `pointsFor(result, 工具单价)`。

## 读者申请更多额度

`request_quota` 收到的申请存在 `FINPAPERRADAR_APPLICATIONS` 指的文件里，建议放在状态目录下 `/var/lib/finpaperradar/applications.json`，和 `points.json` 放在一起，不能放进网站目录。不设这个变量时，申请只存在内存里，重启就没了。当场临时给多少用 `FINPAPERRADAR_TEMPORARY_GRANTS` 改，例如 `roster_per_day=10,points=200,papers_per_day=50`。

审核：后台「额度申请」页还没做。做好之前，调 `applications.decide(编号, { status: 'approved', amount, until })` 或 `{ status: 'declined', reply }`。批准的每日次数到 `until` 那天为止有效；批下来的点数由扣点模块用 `pointsToAdd(账号)` 取走，加到余额里。

## 论文总目录和缺口

`check_papers` 和 `report_gap` 要用论文总目录：本站看过的全部论文（整会筛过的会议、雷达抓过的 arXiv、所收期刊），每篇标着读过全文、收录还是看过不收。目录只给这两个工具查，**不要放到网站目录下**（`/var/www/quant/data/v1` 是公开的）。

1. 生成（在网站仓库里，先用 `snap.mjs` 或构建得到 data/v1 快照）：

   ```sh
   python -m scripts.research.coverage build <data/v1 快照目录> coverage-index.json.gz --venues data/venue_library --radar data/papers.json
   ```

2. 放到服务器 `/var/lib/finpaperradar/coverage-index.json.gz`，服务启动参数加 `--coverage /var/lib/finpaperradar/coverage-index.json.gz`（或设环境变量 `FINPAPERRADAR_COVERAGE`）。文件换了会自动重读，不用重启。没有这个文件时，两个工具照常回答，但会说明目录没加载。

3. 缺口报告：AI 查了本站没有的论文、或在别处找到后报上来的，按标题合并计数，已经补进本站的自动去掉。

   ```sh
   sudo -u finpaperradar "$(sed -n 's/^ExecStart=\([^ ]*\).*/\1/p' /etc/systemd/system/finpaperradar.service)" agent/gaps.mjs --log-dir /var/lib/finpaperradar/usage --coverage /var/lib/finpaperradar/coverage-index.json.gz --days 30 > /var/lib/finpaperradar/export/gaps.json
   ```

   后台看板在 config.env 里填 `AGENT_GAPS=/var/lib/finpaperradar/export/gaps.json`，就会在「Agent / MCP 调用」下面出现「站里缺的论文」。

## 内存和两道闸

服务只用一个处理器核心，一次只能算一个查询。人多时有两种风险：请求越排越久，直到调用方那边超时；同时在算的查询太多，内存用光被杀。1-2 起有两道闸挡在重查询前面，都在 `agent/gates.mjs`。

**哪些算重查询**（名单在 `gates.mjs` 的 `HEAVY`，只此一处）：`discover_papers`、`search_research`、`compare_papers`、`search_journal_papers`、`search_meetings`、`check_papers`、`topic_overview`，以及任何工具的整届列出（会议加年份不带关键词）。按 1-2 用全部 18 份数据单独跑一次的耗时定的：`search_research` 约 110 毫秒，`discover_papers` 约 55 毫秒，另外三个 20 多毫秒；`check_papers` 和 `topic_overview` 是因为回答大、占内存。`get_paper` 不算：一次约 7 毫秒，同时读的拆解分片最多 12 个而且多个调用共用。

**排队闸**：重查询同时最多跑 16 个，再来的排队，队里最多 100 个，等了 10 秒还没轮到就不等了。排不上的调用马上得到一句「服务正忙，这次调用没有扣点，请几秒后再试」：网页接口是 503 加 `Retry-After`，MCP 是一条出错的工具结果。要如实说明的是：服务单线程，同时放 16 个并不会比放 1 个算得更快；这道闸的用处是人多时让排不上的请求立刻知道要稍后再来，而不是拖到超时，并且限制同时占内存的查询数。轻查询（看单篇、查记录等）不排队。

**内存水位闸**：服务用掉的内存（堆里已用的加堆外的缓冲）超过 `FPR_MEMORY_GATE_MB` 时，不再接新的重查询，回的话和排队闸一样；轻查询照常。超线时先主动回收一次内存（最多每 2 秒一次）再量，所以量到的是真正占着的内存，降下来后下一个重查询就能进。这道闸不看常驻内存（RSS）：内存还给系统之前 RSS 不会降，用它判断会在高峰过后一直拒绝。没设 `FPR_MEMORY_GATE_MB` 就没有这道闸。

两道闸都在扣点之前：被拒的调用不扣点，账本里不留未结记录。调用记录里它们是单独一类事件，`tool` 是 `(busy)`，`reason` 是 `queue`（队满）、`wait`（等太久）、`memory`（内存超线）或 `stopping`（服务正在停），`of` 是被拒的工具名；不算进调用失败。排队时对方断开的直接出队，不记。服务停止时队里的马上被告知稍后再试，在跑的照常跑完。

为什么是 16 和 100（1-2 压测，1 GB 容器，Node 20，全是重查询，完整数字在 `reports/mcp-gates-20270102/结果.md`，不在仓库里）：

- 同时只放 4 个时，满负荷下完成的重查询比没有闸时少约三分之一：重查询中途要等读文件，4 个都在等的时候处理器空着。放到 16 个回到没有闸时的 95%，内存峰值没有变高。
- 排队 20 个在压测机器上只相当于半秒多的等待，并发 100 时 85% 的请求被拒。排队 100 个时并发 100 以内一个都不拒，最慢等 3 到 4 秒；并发 200 时约八成请求被拒，没被拒的最慢 4 秒。
- 压测程序被拒后 0.2 到 0.5 秒就重发，比真实客户端急，被拒比例是按请求数算的上限。

**可调的数**（服务的环境变量，`/etc/finpaperradar/auth.env` 里写了就以它为准）：

| 变量 | 默认 | 含义 |
|---|---|---|
| `FPR_HEAVY_RUNNING` | 16 | 重查询同时跑几个 |
| `FPR_HEAVY_QUEUE` | 100 | 最多排几个 |
| `FPR_HEAVY_WAIT_MS` | 10000 | 最多等多少毫秒 |
| `FPR_MEMORY_GATE_MB` | 服务文件里设 420；不设则不启用 | 内存水位线，单位 MB |

**内存的四条线**（`finpaperradar.service`），从低到高：

| 线 | 数值 | 到了会怎样 |
|---|---|---|
| 内存水位闸 | 420 MB（堆已用加堆外） | 不接新的重查询 |
| 堆上限 `--max-old-space-size` | 512 MB | Node 堆耗尽，进程退出，systemd 3 秒后拉起，没结的点数启动时退回 |
| `MemoryHigh` | 850 MB（整个服务） | 系统开始回收这个服务的内存，服务变慢但不死 |
| `MemoryMax` | 1 GB | 系统直接杀掉服务 |

为什么是这几个数（1-2 在 1 GB 的 Linux 容器里实测，Node 20.20 和 22.24，并发 200 个重查询）：

- 数据全装好、没人查询时，堆已用加堆外约 190 到 210 MB。压到并发 200，最高到过 315 MB；同一时刻整个服务占 449 MB，也就是进程本身比「堆已用加堆外」多占约 135 MB。
- 水位闸定 420 MB：比压测见过的最高值高约 100 MB，正常高峰不会误拒；比堆耗尽的位置（堆 512 MB 加堆外 50 到 70 MB）低约 150 MB，来得及挡。大约是这个位置的七成。
- 水位到 420 MB 时整个服务约占 555 MB，堆顶到头时约 720 MB，都在 `MemoryHigh` 850 MB 之下，所以正常情况下先起作用的是水位闸，其次是堆上限，系统那两条线是最后的保险。
- 不把水位闸定在 1 GB 的七成（约 717 MB）：堆最多 512 MB，堆已用加堆外到不了 717 MB，进程会先因堆耗尽退出，闸等于没有。
- 这台服务器上别的服务也要内存，改这几条线之前先看 `free -m`。
- `MemoryHigh` 只在 cgroup v2 的系统上起作用（`stat -fc %T /sys/fs/cgroup` 显示 `cgroup2fs`）；旧系统会忽略这一行，其余三条线不受影响。

健康检查里能看到两道闸的情况：

```sh
curl -s http://127.0.0.1:8732/healthz
```

- `memory.used_mb` 是此刻堆已用加堆外，`memory.peak_used_mb` 是启动以来的最高值（每秒量一次），`memory.rss_mb`、`memory.peak_rss_mb` 是整个进程此刻和最高占用，`memory.gate_mb` 是水位线（`null` 是没启用）。
- `heavy.running`、`heavy.queued` 是此刻在跑和在排队的重查询数，`heavy.refused` 是启动以来各种原因拒绝的次数。`refused.memory` 不是 0、或 `peak_used_mb` 接近 420，就该查是哪类查询占内存了。

## 出问题时

- `systemctl status finpaperradar`、`journalctl -u finpaperradar -n 50`
- `curl -s http://127.0.0.1:8732/healthz`：`ok` 是 `false` 说明还没读到网站数据；`usage_log_failures` 不是 0 说明记录写不进去。
- 调用方说收到「服务正忙，请几秒后再试」：看 `healthz` 的 `heavy.refused`，哪一项在涨就是哪道闸在挡，见上一节。

## 让只会自动注册的客户端也能登录（只在登录服务那台服务器上装）

Codex、Claude Code 登录时用一个网址说明自己是谁，登录服务（Logto）认这种方式。DeepSeek Harness 这类客户端只会先向登录服务「注册」一个客户端再登录，Logto 没有注册接口，它们在打开登录页之前就放弃了。`agent/register.mjs` 补上这个接口：客户端来注册时，它在 Logto 里建一个不带密钥的公开应用，把应用编号回给客户端。

MCP 规范在 2026 年 7 月的版本里已经把这种注册方式标为过渡方案，至少保留一年。所以这里只做了最小的一版：注册、重复注册时回同一个应用、限速、总数上限。没有自动清理。

它是单独的一个服务，不放进 8732 那个在线服务里，因为它要拿 Logto 的管理密钥，而 Logto 1.47 的管理密钥只有「全部权限」一档。安装脚本不装它，手工做这几步：

**1. 在 Logto 控制台建一个机器对机器的应用**，给它「Logto Management API access」角色。记下应用编号和密钥。

**2. 写配置文件** `/etc/finpaperradar/register.env`，属主 root、权限 600：

```sh
FPR_AUTH_ISSUER=https://auth.hfthnu.com/oidc
FPR_LOGTO_M2M_ID=应用编号
FPR_LOGTO_M2M_SECRET=密钥
```

注册服务通过公开域名访问 Logto，不要改成 `127.0.0.1:3001`：Logto 按请求的地址生成说明，走本机地址得到的是一份写着本机地址的说明，注册服务会拒绝转发。其余设置都有默认值，见 `agent/register.mjs` 开头。

**3. 装系统服务**：

```sh
sudo sed "s#@NODE@#$(command -v node)#" /opt/finpaperradar/current/agent/deploy/finpaperradar-register.service | sudo tee /etc/systemd/system/finpaperradar-register.service > /dev/null
sudo systemctl daemon-reload
sudo systemctl enable --now finpaperradar-register
curl -s http://127.0.0.1:8733/healthz
```

**4. 在登录服务的域名上接两条转发**（Caddy 的写法，放在 `reverse_proxy 127.0.0.1:3001` 之前）：

```
@register path /.well-known/oauth-authorization-server/oidc /connect/register
handle @register {
	reverse_proxy 127.0.0.1:8733 {
		header_up X-Real-IP {remote_host}
	}
}
```

第一个地址是客户端最先去找的登录服务说明，Logto 自己在这个地址上回 404；注册服务在这里回 Logto 的说明原文，只多一行注册地址。Logto 原有的地址都不动。

**检查**：

```sh
curl -s https://auth.hfthnu.com/.well-known/oauth-authorization-server/oidc | grep -o '"registration_endpoint":"[^"]*"'
sudo journalctl -u finpaperradar-register -n 20
```

每次注册在日志里记一行：时间、应用名、回调地址的主机、来源地址、是新建还是复用。已注册的应用列表在 `/var/lib/finpaperradar-register/clients.json`，在 Logto 控制台里它们的名字后面带「(self-registered)」。

回调地址只接受三种：本机地址（`127.0.0.1`、`localhost`、`[::1]`）、应用自己的协议（如 `cursor://`）、名单里的 https 主机（默认 `claude.ai`、`claude.com`、`chatgpt.com`）。其他 https 地址一律拒绝，否则任何人都能冒用别家的名字注册，把用户的登录结果收到自己的网站上。

**撤下来**：删掉 Caddy 里那一段并重新加载，`sudo systemctl disable --now finpaperradar-register`。已经注册的应用留在 Logto 里，可以在控制台按名字后缀筛出来删。

## 积分

登录打开后（`FPR_AUTH_MODE` 是 optional 或 required），已登录的账号调用工具要扣积分：

- 每个账号第一次出现时送 1000 点。想改这个数，在 `/etc/finpaperradar/auth.env` 里写 `FPR_POINTS_GRANT=…`。
- 调用成功才扣，出错不扣。每种工具扣几点写在 `agent/points.mjs` 的 `COSTS` 里（现在是 1 到 3 点，等有真实用量后再调）。
- 做法是工具运行前先扣，工具出错再退回。这样同一账号同时发来的多个请求不会都花同一笔余额。两个后果：余额见底时，同时到的请求里后到的会被拒，即使先到的那个随后出错退了点，再发一次就行；工具运行到一半服务被重启，那一次扣的点不会退。
- 整届会议列出按返回行数计价，运行前先按工具价扣，返回后多退少补；补扣时余额不够就扣到 0 为止。
- 余额不够时，工具不执行，调用方收到一句说明（网页接口是 402）。现在还不能充值。
- 没登录的调用不扣点。要让所有调用都扣点，把登录设成 required。
- 查余额：AI 工具里问 `get_points`，或带着令牌请求 `/api/v1/account`。两者都不扣点。

账本在 `/var/lib/finpaperradar/points.json`，每个账号一条：余额、送过多少、花了多少、调用次数。给某个账号加点：直接改这个文件里的 `balance`，服务两秒内会读到，不用重启。改之前先复制一份。

每次扣点也记在调用记录里（`points` 是这次扣的，`points_left` 是扣完剩的，`req` 是这次调用在账本里的编号）。

一次调用在账本里分三步（12-31）：工具运行前先扣点，同时在文件的 `pending` 里记一条「这一笔还没结」；工具成功后删掉这条（整届列出按行计价的在这一步多退少补），然后才把回答发出去；工具失败就退点并删掉这条。服务被杀或内存耗尽时，没结完的调用会留在 `pending` 里，下次启动时在开始接请求之前全部退回，每笔只退一次。要知道的几点：

- 启动日志里有一行 `points: gave back N point(s) for M call(s) …`，或者 `points: no unsettled calls at the start`。退给了谁记在调用记录里（`tool` 是 `(points-back)`）；隐私模式的调用只记一行不带账号的。
- `curl -s http://127.0.0.1:8732/healthz` 里的 `points_pending` 是此刻没结完的笔数，没有调用在跑时应当是 0。
- 已经结算、但回答没送到调用方的（恰好在这一刻服务中断或对方断线），不退。账本没法知道回答有没有送到，对方重试算新的一次调用。
- 启动时账本写不进去（磁盘满、权限不对）：服务照常起来，日志里有一行错误，之后每 60 秒重试，直到退回为止。期间这些账号的余额偏低，不会多出来。
- 一个状态目录只能有一个服务进程在写。启动时还留着的 `pending` 被当作上一个进程没结完的，两个进程同时用一个目录会互相退掉对方正在跑的调用。
- 没有 `pending` 的旧账本照常读写。退回旧版程序时，旧版会原样带着 `pending` 不处理，以后换回新版时再退。换版本前先正常停止服务（日志里 `points: unsettled calls at the stop: 0`）。
- 手工改余额的办法不变；不要手工改 `pending`。

这个账本是一个整体重写的文件，每次付费调用写两次（扣点、结算），几千个账号以内没有问题。账号再多，或者开始收费以后，要换成数据库。

## 研报和复现代码的下载、阅读篇数（12-31）

网站上要登录才能拿的文件里，卖方投研报告（`/files/资料/卖方金工研报/`）和复现代码的笔记本、脚本（`/files/资料/研报复现代码/`）按账号、按北京时间的一天来数。代码在 `agent/file-quota.mjs`。

- **下载**：地址带 `download=1`，网站上的下载按钮会带。
  - 每天前 5 篇免费；之后一篇 5 点，读者在页面上确认后（地址带 `pay=1`）才扣。
  - 每天最多 30 篇。
  - 积点没开时（`FPR_AUTH_MODE=off`），30 篇以内全部免费。
- **在线阅读、在线看代码**：不扣点，每天最多 100 篇不同的。
- **怎么算一篇**：一份 PDF，或一份研报的整个代码文件夹，同一天再拿同一份不重复算。下载过的那份也可以在线读，不另算。
- **调数**：在服务的环境文件里写 `FPR_FILES_FREE_PER_DAY`、`FPR_FILES_DOWNLOAD_PER_DAY`、`FPR_FILES_READ_PER_DAY`、`FPR_FILES_COST`，重启服务生效。
- **nginx 要配合**：`/_account/check` 要传 `X-Original-URI`，`/files/` 要把 403 送到 `@files_limit`。写法见 `scripts/site/account/nginx-account.conf` 第 2、4、5 段。没传这个头时，`/check` 只看登录，和以前一样。
- **计数存在哪**：存在状态目录的 `file-quota.json`；登录关着时存在调用记录目录。服务每分钟写一次、停的时候再写一次，只留当天。
- **查看**：在服务器上 `curl -s 127.0.0.1:8732/files-quota/today`，可以看到每个账号今天下了几篇、读了几篇。nginx 不转发这个地址。后台看板「读者」页读的也是它。
- **出错时**：计数出错时照旧给文件，错误记在服务日志里（轮得到计数的都是已登录的读者）。验登录本身答不上来时不同：nginx 一律回 503，不给文件。
- **地址的写法**：`/files//资料/…`、`/files/./资料/…`、`/files/x/../资料/…` 这些写法 nginx 都当成同一份文件给出去，计数时先按同样的办法整理地址，算在同一份上。

## 网站自己的登录（只在登录服务那台服务器上装）

读者在网站页面里的表单填邮箱和验证码就能登录，不用跳到登录服务的页面。`agent/account.mjs` 负责这件事：让登录服务发验证码、核对验证码、按邮箱找到或新建账号，然后给浏览器一个登录凭证（cookie）。账号和 AI 工具授权时用的是同一个。

它和上面的注册服务一样要用登录服务的管理密钥，所以装在同一台服务器上，读同一个 `/etc/finpaperradar/register.env`。

**1. 写配置文件** `/etc/finpaperradar/account.env`（这里面没有密钥）：

```
FPR_ACCOUNT_URL=https://网站的地址/account
```

网站和这个服务不在同一个域名下时再加两行：`FPR_ACCOUNT_ORIGINS=https://网站的地址` 和 `FPR_ACCOUNT_COOKIE_DOMAIN=hfthnu.com`。

后台看板的「读者」页要看每位读者的身份、单位、用途和提的需求：看板服务器带着一把钥匙（请求头 `X-Dashboard-Key`）来取 `/account/api/admin/readers`，平台打开看板就能看到，不用再登录网站。钥匙写在这台机器的一个单独文件里，再给服务加一个 drop-in 读它：

```bash
umask 077; openssl rand -hex 32 | sed 's/^/FPR_ACCOUNT_DASHBOARD_KEY=/' | sudo tee /etc/finpaperradar/account-dashboard.env >/dev/null
sudo mkdir -p /etc/systemd/system/finpaperradar-account.service.d
printf '[Service]\nEnvironmentFile=-/etc/finpaperradar/account-dashboard.env\n' | sudo tee /etc/systemd/system/finpaperradar-account.service.d/dashboard.conf >/dev/null
sudo systemctl daemon-reload && sudo systemctl restart finpaperradar-account
```

同一把钥匙（等号后面那一串）放到看板服务器的 `~/admin-dash/dashboard.key`（权限 600），见 `scripts/site/admin/README.md`。钥匙不到 32 个字符时不生效。另外仍可以加 `FPR_ACCOUNT_ADMINS=平台的邮箱`（逗号隔开）：用这些邮箱登录网站的人，在浏览器里也能直接取这份资料。

**2. 装系统服务**：

```bash
sudo sed "s|@NODE@|$(command -v node)|" /opt/finpaperradar/current/agent/deploy/finpaperradar-account.service | sudo tee /etc/systemd/system/finpaperradar-account.service >/dev/null
sudo systemctl daemon-reload
sudo systemctl enable --now finpaperradar-account
curl -s http://127.0.0.1:8734/healthz
```

应该回 `"sign_in":true`。第一次启动会在 `/var/lib/finpaperradar-account/` 里生成给登录凭证签名的钥匙，不要删：删了以后所有人都要重新登录。

**3. 接转发**（Caddy 的写法，放在网站那一段里）：

```
@account path /account/api/*
handle @account {
	reverse_proxy 127.0.0.1:8734 {
		header_up X-Real-IP {remote_host}
	}
}
```

**4. 让 MCP 服务认这个登录凭证**（读者在网站上看自己的积分余额要用）。在 MCP 服务的 `/etc/finpaperradar/auth.env` 里加两行，然后重启 `finpaperradar`：

```
FPR_SESSION_JWKS=http://127.0.0.1:8734/account/api/keys
FPR_SESSION_ISSUER=https://网站的地址/account
```

MCP 服务和这个服务不在同一台机器上时，`FPR_SESSION_JWKS` 写公开地址 `https://网站的地址/account/api/keys`。

**停用的账号立刻失效（可选，建议开）。** 登录凭证只验签名，账号在登录系统里停用后，旧凭证在到期前（最长 30 天）仍能取文件。给 MCP 服务和备用验登录服务都加一行：

```
FPR_SESSION_ENDED=https://网站的地址/account/api/ended
```

- 账号服务在这个地址给出已停用账号的名单（只有编号的哈希，没有编号和邮箱）。MCP 服务每 5 分钟取一次，名单里的账号按没登录处理。
- 取不到时沿用上一份（名单存在状态目录的 `session-ended.json`，重启后仍在）。从没取到过、磁盘上也没有时，验登录直接报错，nginx 按出错处理：不给文件。
- **顺序：先换账号服务并确认这个地址能打开，再给 MCP 服务加这一行。** 反过来会让已登录的读者取不到文件。
- 不加这一行时和以前一样，只验签名。

**限制**（2026-12-30 起）：
- 一个邮箱一分钟一封验证码、一小时五封；一个邮箱一刻钟内最多试八次验证码。
- 一个网络地址一小时 300 封（`FPR_ACCOUNT_CODES_PER_ADDRESS_HOUR`），一分钟最多 3000 次请求（`FPR_ACCOUNT_REQUESTS_PER_MINUTE`；读者每打开一次网页要调两次），一刻钟最多试 300 次密码（`FPR_ACCOUNT_PASSWORD_PER_ADDRESS`）。会场、机房里几百人共用一个出口地址，所以放得宽。
- 同时最多发 4 封验证码（`FPR_ACCOUNT_SEND_CONCURRENCY`，12-31 起）。每封要经 Logto 连一次飞书的发信服务器，要 1–5 秒；几十人同时点发送时，其余的排队，等 10 秒还没轮到，网页请读者半分钟后再点（`mail_busy`），这次不算读者的次数。
- 明确没发出去的（飞书拒收、说到了额度、登录服务回了错误），不算读者的次数，可以马上再要；超时的照旧算，因为可能已经发出去了。
- 全站一天给 150 个不同的邮箱发验证码（`FPR_ACCOUNT_MAILS_PER_DAY`）。「一天」按发信邮箱的算法：UTC 0 点（北京时间早上 8 点）清零；同一邮箱一天收几封都只算一个。
  - 现在发信的是飞书公共邮箱，飞书按版本限制它每天能发给多少个不同的外部邮箱：基础版已认证 200 个，周报订阅的确认信也从这里发，所以留 50 个。
  - Logto 自己的登录页（AI 客户端连接时登录用）发的码也走这个邮箱：账号服务每 5 分钟读一次 Logto 的日志，把当天的条数算进去（12-31 起）。读不到时用上次的数。两个测试站发的不算在内。
  - 换成阿里云、腾讯云这类专门的发信服务后，按它的额度改这个数。
- 发满时网页会说「今天的验证码已经发完」；发信邮箱回话说到了额度，网页也这么说。几个不同邮箱接连发不出去（10 分钟内 5 个，其间一封也没发出），网页说「验证码邮件暂时发不出去」，并往意见群发提醒。
- 前三条按邮箱、按网络的计数只在内存里，重启清零。每天的发信数和每小时的统计存在状态目录的 `signup-stats.json` 里（邮箱只存短哈希），重启不清零。
- 日志里不记邮箱，只记账号编号和邮箱的域名；被限额挡住的也记一条，写明原因（`reason`）。

**看板取数和提醒**：看板服务器用同一把钥匙取 `/account/api/admin/stats`，拿到今天发了多少、最近 48 小时每小时的发码、被挡、注册次数，以及这台机器的负载和内存。
- 广州看板发现连接数、出错次数或负载过高时，`POST /account/api/admin/alert` 交给这个服务转发到意见群。
- 只认 `gz_` 开头的几种固定类型，文字在这边按数字拼好，不转发对方写的字。
- 同一类提醒一小时最多一条。
- 往意见群发的消息排队发，每秒不超过约 3 条（飞书机器人每秒最多收 5 条）；积压超过 20 条时，多出来的合成一条「另有 N 条通知」。

## 让网页服务器按登录状态放行文件

要登录才能拿的文件（完整 PDF、期刊附件、复现代码），由网页服务器在放行前先问 MCP 服务一句：这位读者在网站上登录了吗。入口是 `http://127.0.0.1:8732/check`：

- 已登录：回 204，带两个响应头，`X-Account-Id`（账号编号）和 `X-Account-Email`（邮箱，凭证里没有就不带）；
- 没登录、凭证过期或是伪造的：回 401。

它只认网站的登录凭证（cookie），不认 AI 工具的令牌，也不需要任何密钥：用上一节第 4 步配的公钥就能验。所以 `FPR_SESSION_JWKS` 和 `FPR_SESSION_ISSUER` 要先配好；没配时一律回 401。

nginx 的写法（需要 `auth_request` 模块，`nginx -V` 里有 `--with-http_auth_request_module` 才行）：

```nginx
location = /_account/check {
    internal;
    proxy_pass http://127.0.0.1:8732/check;
    proxy_pass_request_body off;
    proxy_set_header Content-Length "";
    proxy_set_header Cookie $http_cookie;
    proxy_connect_timeout 2s;
    proxy_read_timeout 3s;
}

# 要登录才能拿的文件
location ^~ /files/ {
    auth_request /_account/check;
    # …原来的内容不变
}

# 需要知道是谁的接口：把账号编号和邮箱转给后面的服务（这里是周报订阅，GET 读、POST 改）
location = /api/subscribe/account {
    auth_request /_account/check;
    auth_request_set $acct_id $upstream_http_x_account_id;
    auth_request_set $acct_email $upstream_http_x_account_email;
    proxy_pass http://127.0.0.1:8731;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Account-Id $acct_id;
    proxy_set_header X-Account-Email $acct_email;
}
```

现有的 `location ^~ /api/subscribe/` 里再加两行，把读者自己带来的同名头清掉：

```nginx
proxy_set_header X-Account-Id "";
proxy_set_header X-Account-Email "";
```

这样后面的服务可以相信这两个头，前提是它只听 127.0.0.1。订阅服务要在自己的配置里设 `ACCOUNT_ENDPOINT=1` 才认它们。

邮箱是登录那一刻写进凭证的，最长 30 天不变；读者换了邮箱，重新登录一次就更新。

广州那台完整的 nginx 配置（哪些文件要登录、没登录时跳到哪里）写在 `scripts/site/account/nginx-account.conf`。`/check` 答不上来时（出错、超时、服务不在）nginx 在同一次请求里改问备用的验登录小服务（`agent/check-only.mjs`，广州本机 8739，只验登录、不数下载）；两个都答不上来才回 503，不给文件。改完规则用 `scripts/site/account/check_files_guard.py` 复测。

Caddy 的写法（测试站用）：

```
forward_auth 127.0.0.1:8732 {
	uri /check
	copy_headers X-Account-Id X-Account-Email
}
```
