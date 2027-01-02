# 一键订阅：每周 AI × 金融资讯的订阅服务

网站右上角的"一键订阅"按钮和站内看满 45 秒弹出的订阅卡片，都会把邮箱提交给这里的 `subscribe_server.py`。这个服务只用 Python 标准库加 SQLite，只监听 127.0.0.1:8731，由 nginx 把 `https://quant.hfthnu.com/api/subscribe/` 转发过来。

## 存了什么

数据库是 `~qgh/subscribe/subscribers.db`，只存这几项：

- 邮箱
- 关心的方向（金融领域 × 任务，最多 9 个）
- 状态：待确认、已订阅、已退订
- 两个随机令牌：一个用于确认，一个用于退订
- 时间
- 每一期周报发给了谁、成没成功（表 `sends`，用来保证同一期不会给同一个人发两次）
- 读者从周报末尾的"反馈与建议"按钮写来的话：邮箱、内容、时间（表 `feedback`）
- 读者点了周报里的哪些链接：哪一期、哪个邮箱、链接地址、第一次和最近一次点的时间、点了几次（表 `clicks`，见下面"读者点了什么"）
- 读者的周报有没有被打开：哪一期、哪个邮箱、第一次和最近一次的时间、次数（表 `opens`，见下面"读者打开了没有"）
- 每次打开和点击的明细：时间、IP、浏览器标识（User-Agent），以及是不是邮箱服务代取的图片（表 `hits`，每位读者每期最多留 30 条，次数照常累加）
- 从哪个页面订阅的：订阅框所在页面的路径，以及读者点的是哪个按钮（`subscribers` 的 `source_page`、`source` 两列，2026-12-23 起才有）
- 退订原因：退订后的页面上一道选填题，选了哪一项、选"其他"时写的话（表 `leaving`）
- 服务自己的几条备忘（表 `meta`）：给周报链接签名用的密钥，哪几期的点击小结已经发过群

日志里不记邮箱，也不记 IP。邮件里不放追踪打开的小图，所以不知道谁打开了邮件、看了多久；只知道谁点了哪条链接。链接上的 `utm_source=weekly-mail` 另外让网站的访问统计知道"这次访问来自邮件"，那边不认人。

## 流程

1. 读者提交邮箱后，服务发一封确认信，读者点信里的确认链接才算订阅（双重确认）。确认链接 7 天内有效，只能用一次。
   - 确认信同时带网页版和纯文字版：一个「确认订阅」按钮、读者选的方向、每期有什么。不放图片，不做打开追踪。
   - 读者常常在电脑上提交、在手机上点确认。所以提交后，留在电脑上的订阅框每 3 秒问一次服务"刚才那次订阅确认了吗"（`GET /api/subscribe/status?w=…`），确认了就自己变成"订阅好了"，不用刷新。问的时候带的是提交时服务给的一把随机钥匙，不是邮箱。钥匙只放在服务的内存里，不进数据库，一小时后失效，服务重启也会失效（这时订阅框停在"还差一步"，不影响订阅本身）。钥匙只能问这一件事，不能确认、退订或改方向；只有在钥匙发出之后点的确认才会回答"已确认"，所以拿别人的邮箱来提交，也问不出这个邮箱以前订没订过。这类查询不写日志。
   - 3 天没点确认的，可以手动提醒一次（见下面的 `send-confirms --remind`）。每个邮箱最多提醒一次，提醒信里的链接和第一封相同。
2. 每期周报里都带退订链接，一点就退订。这个链接同时支持邮箱客户端的"一键退订"（RFC 8058）。
3. 已经订阅的邮箱再提交一次，不会再发信，只更新关心的方向。再次提交时没选方向的，保留以前选的。提交后的回复也一样，不会透露这个邮箱以前订没订过。
4. 防机器人：同一个 IP 每小时最多提交 60 次（12-31 从 5 次调上来，活动现场几百人共用一个网络；config.env 里 `SUBSCRIBE_PER_IP_HOUR` 可改）；表单里有一个隐藏的陷阱字段，填了它的提交直接丢掉。

## 没有发信服务时：先登记，后补发确认信

- 配置文件里没有填 SMTP 时，服务自动进入"先登记"模式：
  - 邮箱照常存进数据库，状态是"待确认"，但不发确认信；
  - 页面提示读者："第一期周报发出前，我们会先给这个邮箱发一封确认信"。
- 发信服务开通、SMTP 填进配置文件并重启服务以后，运行一次：
  ```bash
  python3 ~/subscribe/subscribe_server.py send-confirms --dry-run   # 先看要发多少封
  python3 ~/subscribe/subscribe_server.py send-confirms             # 真正补发
  ```
  补发后，读者点了确认才算正式订阅。之后新来的订阅恢复正常流程：订阅后马上发确认信。
- 补发的确认信会多一句话，说明读者是哪天订阅的、为什么现在才收到。每两封之间停 2 秒（`SEND_PAUSE`）。

## 新版 Agent 接入的开通提醒

- 新注册的飞书提醒（12-30）由账号服务发，读者走完两页引导后发一条；引导里勾的订阅，这个服务不再另发「新订阅（个人主页）」。「正式开通后邮件通知我」的登记仍存在这里（发开通邮件要用），飞书提醒改由账号服务发到「意见」群，和投票、开源与数据页的许愿一起累计。
- Agent 接入页和个人主页「待上线」倒计时里有个按钮「正式开通后邮件通知我」（`SkillsSoon.vue`）。没登录的读者点了会先登录，登录完自动登记。登记存在 `launch_notify` 表里，走的仍是 `POST /api/subscribe/account`，nginx 不用改。
- 每次有人登记或取消，飞书群里都会收到一条消息。
- 正式开通那天（真发之前先问站长）：
  ```bash
  python3 ~/subscribe/subscribe_server.py send-launch          # 只列出要发给谁，不发
  python3 ~/subscribe/subscribe_server.py send-launch --send   # 真正发
  ```
  每人只发一封，按登记时所在页面的语言发中文或英文；已经取消的不发。

## 发信邮箱：飞书公共邮箱

- 现在用的是飞书公共邮箱 `AI_Finance@hfthnu.com`，SMTP 地址 `smtp.feishu.cn`，端口 465（SSL）。密码是飞书后台给这个邮箱生成的「IMAP/SMTP 密码」，只写在服务器的 `config.env` 里。
- 飞书按版本限制每个邮箱每天的发信量。帮助中心写的最低一档是每天 100 封、每天 50 个外部收件人（同一个人一天只算一次）。订阅人数接近 50 之前，先到飞书管理后台核实自己的上限。
- 域名 `hfthnu.com` 的 SPF 记录已经指向飞书。换发信渠道时要同时改 SPF 和 DKIM，否则容易进垃圾箱。

## 发信前先看样子

给读者的信都要有 HTML 版式，没有就发不出去（`Mailer.send` 会报错）。通知、邀请这类信用 `letter_mail` 写，版式和登录验证码邮件一致，纯文字备用版由同一份内容自动生成。

```bash
# 给自己的邮箱发一封样信。信里的链接不对应任何读者，点了只会到「链接已失效」页面
python3 ~/subscribe/subscribe_server.py send-test --to 你的邮箱                      # 新读者的确认信
python3 ~/subscribe/subscribe_server.py send-test --to 你的邮箱 --kind queued       # 补发给老读者的那一种
python3 ~/subscribe/subscribe_server.py send-test --to 你的邮箱 --kind remind       # 提醒信
python3 ~/subscribe/subscribe_server.py send-test --to 你的邮箱 --kind invite       # 新版上线邀请信，英文加 --lang en
python3 ~/subscribe/subscribe_server.py send-test --to 你的邮箱 --kind launch       # 新版 Agent 接入开通通知
python3 ~/subscribe/subscribe_server.py send-test --to 你的邮箱 --picks 'd:trading|t:forecasting,d:derivatives'

# 3 天没点确认的读者，提醒一次
python3 ~/subscribe/subscribe_server.py send-confirms --remind --dry-run
python3 ~/subscribe/subscribe_server.py send-confirms --remind
```

本地不发信也能看：`MAIL_MODE=outbox` 时，每封信会存成 `.eml` 文件，放在 `OUTBOX` 文件旁边的 `outbox.txt.d/` 目录里，用邮件软件或浏览器都能打开。

## 每周的周报邮件

**内容从哪来**：网站每次构建（`npm run docs:gen` 里的 `scripts/site/weekly_mail.mjs`）会为每一周生成 `weekly-mail/<周>.json`，随网站一起部署到 `/var/www/quant/weekly-mail/`。里面是这一周的头条、其他要闻的候选和全部论文候选，都是站上已经公开的内容。发信程序 `weekly_mail.py` 读这个文件，按每位读者选的方向挑内容、套模板。

**每个人收到的一样长**：5 条头条（人人相同）、6 条其他要闻、10 篇论文。

- 没选方向的读者：10 篇论文在各金融领域之间轮流选，不会某一周全是同一个领域。
- 选了方向的读者：先从命中他所选方向的论文里选，最多 6 篇，放在"您关注的方向"；其余从其他方向里均匀补，放在"其他方向"。命中的不够 6 篇就多补几篇，总数还是 10。一篇都没命中，信里会说明，10 篇全部均匀选。
- 命中的算法：选了一格（领域 × 任务）要两个都对上；选了整行只看领域；选了整列只看任务。
- 其他要闻：选了方向的读者，领域对得上的最多 3 条排在前面。要闻没有任务标签，所以只看领域。
- 读者可以随时改：每封信里有他自己的"修改关注方向"链接（`/subscribe/topics#t=…`）。令牌放在 `#` 后面，浏览器打开页面时不会把它发给服务器，页面一打开就把它从地址栏拿掉，所以它不会进访问统计。页面随后向订阅服务读取和保存方向时会带上令牌，这和退订链接一样。

**读者提建议**：每封周报末尾，"看完整一期""更多论文"后面有第三个按钮"反馈与建议"，打开读者自己的页面（`/subscribe/feedback#t=…`，令牌的处理和上面一样）。读者不用再填邮箱，写完提交即可。

- 只有已经确认订阅的读者能提交；每条最多 1000 字；每人 24 小时内最多 5 条。
- 提交的内容存进表 `feedback`，同时发到飞书群（"读者建议：邮箱"加正文）。飞书没配或发不出去时，内容仍然在数据库里。
- 看最近 50 条：`python3 ~/subscribe/subscribe_server.py feedback`。

**读者点了什么**：为了知道读者真正关心哪些内容，周报网页版里的链接不直接指向原文，而是先到本站的 `/api/subscribe/go`，服务记一笔"这位读者点了这条"，再立刻跳到原文。读者感觉不到区别。

- 记哪些链接：要闻的来源、论文标题、"看完整一期"和"更多论文"两个按钮。不记：修改方向、反馈与建议、退订这三个读者自己的链接，落款里的网址，以及纯文字版里的链接（纯文字版放的是原地址）。
- 只跳到自己签过名的地址：链接里带着原文地址和一段签名，签名对不上就只跳到网站首页。所以别人没法改一下链接，就借本站的域名跳到别的地方去。签名用的密钥是服务第一次需要时自己生成的，存在数据库的 `meta` 表里，不用配置。
- 链接里代表读者的那一小段（`r=…`）只用来记"是谁点的"，它不是退订令牌。读者把周报里的文章链接转给别人，别人拿着它退订不了他，也改不了他的方向；别人点了会算成他点的。
- 同一位读者点同一条链接，不管几次都只有一行记录，记下第一次、最近一次的时间和次数。
- 读者退订时，他的点击记录一并删掉。没确认订阅的人、样信和预览里的链接照常能跳转，但不记录。
- 告知：周报末尾写着"为改进选题，本站会记录您点击了信中的哪些链接"，网站"关于"页的"周报订阅与隐私"里也有一条。
- 有些公司邮箱的安全网关会在收信时把信里的链接挨个打开一遍。小结里把"3 秒内连点 4 条以上"的当成机器，不算数，单独列出；其中某条读者后来又点过，就算数。这只是个经验办法，不保证全对。
- 看某一期：`python3 ~/subscribe/subscribe_server.py clicks --week 2026-w51`。先是总数，然后每条链接有几位读者点过，再是每位读者按时间点了什么。加 `--notify` 把开头的总数和点得最多的 5 条发到飞书群（发群的内容里没有邮箱）。
- 自动发小结：`clicks --due --notify` 找出"第一封发出满 3 天、还没发过小结"的那些期，各发一次。放进 qgh 的 crontab 每天跑一次即可：`0 10 * * * cd ~/subscribe && python3 subscribe_server.py clicks --due --notify >> ~/subscribe/clicks.log 2>&1`。链接开始记录之前发出的那几期没有可记的东西，不会发小结。
- 每次点击还记下 IP 和 User-Agent，存在 `hits` 表（服务前面的 nginx 用 `X-Real-IP` 把读者的 IP 传进来）。

**读者打开了没有**：周报网页版的最后放了一张 1×1 的透明小图，地址是本站的 `/api/subscribe/open?w=期号&r=读者标记`。邮件程序加载这张图时，服务记一笔"这位读者的这一期被打开了"，同时记下时间、IP 和 User-Agent。`r=…` 和链接里的是同一段，不是退订令牌。

- 这个数只能当参考：苹果邮件会在收信时替读者把图预先加载一遍，不管他有没有打开；Gmail 是读者打开时经 Google 自己的服务器取图，IP 是 Google 的；QQ、163 等邮箱常默认不显示外部图片，这些读者打开了也记不到。服务按 User-Agent 给明细标上是哪家邮箱代取的（`hits.proxy`：apple、gmail、yahoo、outlook、qq、netease、feishu），后台看板把"有自己邮件程序打开记录的读者"单独算一个数。
- 同一位读者同一期只有一行（`opens`），记第一次、最近一次和次数；明细在 `hits`。HEAD 请求、样信和预览（`r=sample`）、不认识的标记都只回图片，不记。
- 退订时他的打开记录和明细一并删掉。

**从哪订阅、漏斗、退订原因**：

- 订阅框提交时带上所在页面的路径（`from`）和打开订阅框的方式（`source`：header、menu、auto、news、rss、tabbar、weekly）。路径只收以 `/` 开头的、最长 200 字；飞书新订阅通知里会多一句"来自 …"。
- 订阅漏斗在后台看板上：看到订阅框、提交邮箱这两步是 Umami 事件，只计数；新的订阅记录、确认信发出、点了确认这三步按数据库里的时间算。
- 退订链接现在跳到 `/subscribe/unsubscribed#t=令牌`，页面上有一道选填题（太频繁、内容不相关、语言不合适、其他）。提交到 `POST /api/subscribe/leaving`，只有已退订的读者能交，同一人再交会覆盖上一次；"其他"可以写 300 字以内。同时发到飞书群。
- 从周报点进网站的访问（链接带 `utm_source=weekly-mail`）在后台看板"订阅"页下面按期号和落地页列出来，数据来自 Umami。

- 改了程序要先重启服务再发周报：信里的链接要靠正在运行的服务来跳转。`send-weekly` 发信前会先问一下正在运行的服务认不认这种链接，不认就不发，并提示重启。
- 服务停了的时候，信里的这些链接打不开（退订链接也一样）。服务由 systemd 守着，出错会自己重启。

**刊头和「本站新内容」**：刊头日期下面有两行：第一行说这封信给读者什么，第二行说来自哪个网站，后半句和首页标语的第一句相同（2026-12-27 起）。本周概况和本周要闻之间是「本站新内容」：这一周网站上新增的、读者用得上的栏目、页面、数据和讲义，最多 4 条，每位读者看到的都一样。条目由编辑写在仓库的 `data/weekly-mail/site-news.json` 里，每条有上线日期、标题、一句给读者看的说明和站内地址；网站构建时按日期放进对应那一周的 `weekly-mail/<周>.json`。部署、搜索标题、后台看板这类内部改动不写。某一周没有条目，这一栏就不出现。读者点了这些链接，点击小结里记作「本站新内容」。

**中文和英文两种周报**：读者在订阅框填好邮箱后，先选周报语言（中文或 English，当前页面的语言排在前面），选完才发确认信。订阅库记两样：`lang` 是读者选的周报语言，确认信、周报、确认和退订后跳到的页面都按它来；`page_lang` 是订阅时所在页面的语言（中文站或英文站），只用来看读者从哪里来，2026-12-22 以前订阅的没有记录，那时的读者都按中文。英文周报用同一份 `weekly-mail/<周>.json`：要闻用英文句子和信源英文名，论文用英文一句话概括和机构英文名、链到英文站的论文页；「本站新内容」用条目里的 `title_en`、`text_en`，没写英文的条目英文周报不放。试发英文样信加 `--lang en`。后台看板的订阅页按周报语言和订阅页面分开统计，订阅框转化也分中文站和英文站。

**版式**是简报清单式。报纸头版式那一版 2026-12-16 在真实邮箱里对比过，没有采用。

**结尾**有两个二维码（公众号、网站；英文邮件只放英文站的）和两行落款（站名、网址）。二维码图片放在 `mail-assets/` 里：`wechat-qr.png`、`site-qr.png`、`site-qr-en.png`，随邮件一起发出、直接显示，不从网上加载，所以打开邮件不会被记录。哪张图不在，结尾就不放哪个；两张都不在，结尾只有落款。

**发一期的步骤**（上一周的内容要到周一中午的每日更新跑完才齐，所以周一下午发）：

```bash
# 1. 只生成文件，不发信：按"没选方向"和每一种选法各出一份 .html 和 .eml，文件里没有任何读者的邮箱
python3 ~/subscribe/subscribe_server.py preview-weekly --week 2026-w50 --out ~/subscribe/preview

# 2. 给自己发一封看效果。标题带 [测试]，信里的退订和修改方向链接是示例，点了不会改动任何读者的数据
python3 ~/subscribe/subscribe_server.py send-test --to 你的邮箱 --week 2026-w50
python3 ~/subscribe/subscribe_server.py send-test --to 你的邮箱 --week 2026-w50 --picks 'd:trading|t:forecasting,d:derivatives'

# 3. 看要发给多少人
python3 ~/subscribe/subscribe_server.py send-weekly --week 2026-w50 --dry-run

# 4. 真正发。只发给已确认订阅的读者
python3 ~/subscribe/subscribe_server.py send-weekly --week 2026-w50
```

**发到一半出问题怎么办**：每封信发之前先在 `sends` 表里记一笔，所以随时可以重跑同一条命令，已经发过的人不会再收到。

| 情况 | 记成 | 重跑时 |
|---|---|---|
| 发信服务收下了 | `sent` | 跳过 |
| 发信服务明确拒收（地址不存在、超过当天上限等） | `failed` | 跳过；加 `--retry-failed` 才重发 |
| 断线或超时，不知道发没发出去 | `unknown` | 永远不自动重发。到发信邮箱的"已发送"里查，确认没发出去再手动处理 |
| 连不上发信服务或密码不对 | 不记 | 整批停下，修好后重跑 |

连续 3 封被拒收也会整批停下，多半是到了当天的发信上限。这一周还没过完时 `send-weekly` 不会发，除非加 `--force`。

## 飞书通知

- 在协会内部的飞书群里添加一个"自定义机器人"，把它的 Webhook 地址写进 `config.env`：`FEISHU_WEBHOOK=…`。
- 如果机器人开了"签名校验"，再把签名密钥写进 `FEISHU_SECRET=…`。
- 写好后重启服务（`sudo systemctl restart iqf-subscribe`）。之后每来一个新订阅、每有一个退订、每有一条读者建议，群里都会收到一条消息。每期周报的点击小结也发到这里（见上面"读者点了什么"）。
- 推送失败不影响订阅本身，只在日志里记一笔。

## 服务器上的文件

| 文件 | 说明 |
|---|---|
| `~qgh/subscribe/subscribe_server.py` | 服务本身，从仓库这个目录复制过去 |
| `~qgh/subscribe/weekly_mail.py` | 周报邮件的选稿规则和模板，和上面那个文件放在一起 |
| `~qgh/subscribe/mail-assets/` | 周报结尾的二维码图片，和上面两个文件放在一起 |
| `~qgh/subscribe/config.env` | 配置文件，权限设成 600。发信密钥只写在这里，不进仓库 |
| `~qgh/subscribe/subscribers.db` | 订阅数据 |
| `/etc/systemd/system/iqf-subscribe.service` | 开机自启，由管理员安装，见 `subscribe.service` |

`config.env` 示例（没填 SMTP 时进入"先登记"模式，见上文）：

```
SITE_URL=https://quant.hfthnu.com
MAIL_FROM=AI_Finance@hfthnu.com
MAIL_FROM_NAME=AI + Finance Open Platform
REPLY_TO=AI_Finance@hfthnu.com
SMTP_HOST=smtp.feishu.cn
SMTP_PORT=465
SMTP_USER=AI_Finance@hfthnu.com
SMTP_PASS=（飞书给这个邮箱的 IMAP/SMTP 密码，只写在服务器上）
DOMAINS=asset-pricing,trading,portfolio-risk,derivatives,credit-banking,corporate-finance,fin-nlp,crypto-defi,macro-policy,insurance-household,market-structure
FEISHU_WEBHOOK=（飞书群自定义机器人的地址）
FEISHU_SECRET=（开了签名校验才需要）
WEEKLY_DATA=/var/www/quant/weekly-mail
```

改了 `subscribe_server.py` 或 `weekly_mail.py` 之后要重启服务（`sudo systemctl restart iqf-subscribe`），网页上的订阅和修改方向才会用到新代码；`send-test`、`send-weekly` 这些命令每次都读最新的文件，不用重启。

## nginx（加在 `/etc/nginx/conf.d/quant.hfthnu.com.conf` 的 HTTPS server 里）

```nginx
location /api/subscribe/ {
    proxy_pass http://127.0.0.1:8731;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    client_max_body_size 8k;
    limit_except GET POST OPTIONS { deny all; }
}
```

## 常用操作

```bash
python3 ~/subscribe/subscribe_server.py count      # 各状态各有多少人
python3 ~/subscribe/subscribe_server.py feedback   # 读者写来的建议，最新的在前，最多 50 条
python3 ~/subscribe/subscribe_server.py clicks --week 2026-w51   # 这一期读者点了哪些链接
sudo systemctl status iqf-subscribe                 # 看服务是否在跑
journalctl -u iqf-subscribe -n 50                    # 最近日志
```

- 测试：`python3 -m unittest scripts/site/subscribe/test_subscribe_server.py scripts/site/subscribe/test_weekly_mail.py`（测试会在 127.0.0.1 上开一个端口）。
- 读者要求删除数据：用 `sqlite3` 删掉 `subscribers` 里对应那一行，以及 `sends`、`feedback`、`clicks`、`opens`、`hits`、`leaving` 里同一个邮箱的记录，并在回信里告知已删除。
- 每天的备份方式和 Umami 一样：放进 qgh 的 crontab，每天复制一份数据库，保留 14 天。
