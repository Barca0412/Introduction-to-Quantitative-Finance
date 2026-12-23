# 后台看板

网址 `https://quant.hfthnu.com/admin/`，只给站长一个人用，用密码登录。打开就能看到订阅、访客、AI 读取、Agent 调用和运维状态，不用再登录服务器跑命令。

## 有哪几页

| 页面 | 看什么 | 数据从哪来 |
|---|---|---|
| 概览 | 此刻在线、今天和近 7/30 天的访客、AI 读取、订阅变化，一排状态灯 | 下面各项的汇总 |
| 订阅 | 每位读者的邮箱、学校、状态、确认信什么时候发的、待确认几天；人数曲线；订阅框转化；每期周报的点击；读者反馈；今天飞书邮箱发了多少 | 订阅库 `~/subscribe/subscribers.db`（只读打开）、Umami 事件 |
| 访客 | 访客数、栏目、热门页面、研报、代码、论文、来源、UTM、地区、设备、屏幕、系统、浏览器、语言、自定义事件和属性、读到哪、回访 | Umami 数据库，扣掉 Exa 机器人 |
| 停留与轨迹 | 一次看几页、访问时长、入口页、离开页、常见路径、漏斗、最近 50 次访问的完整时间线 | Umami 数据库 |
| AI 与 Agent | 每天的 AI 读取，各家 AI，搜索引擎抓取；Agent / MCP 调用、问题原文、没搜到的问题 | nginx 日志；管理员导出的 Agent 调用报告 |
| 运维 | 研报库同步、首页统计、磁盘、证书、订阅服务和 Agent 服务、GitHub Actions、各数据源最近一次成功的时间 | 各日志和本机检查、GitHub 公开接口 |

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
- **访问时长**：一次访问里第一个和最后一个动作的时间差。只看了一页就走的访问算不出时长。
- **回访**：Umami 的访客编号每月换一次，跨月回来的人会被当成新访客，所以回访比例偏低。
- **AI 读取**：nginx 日志里按 User-Agent 认出的 AI，一个请求算一次，脚本、样式、图片不算。旧日志会被轮转删掉，所以从收集程序第一次运行时还留着的最早那天开始有数。
- **学校**：按邮箱后缀认，认不出的显示后缀。
