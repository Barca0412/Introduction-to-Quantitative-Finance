# 读者账号：在页面里用邮箱验证码登录

读者在 quant.hfthnu.com 上点「登录」，或者读到一半被登录框挡住时，填邮箱、收验证码、填进去，就在原来的页面上登录好了，不跳到别的网站。第一次来的读者多一步：填身份和单位、勾选同意条款。AI 客户端（MCP）登录用的也是同一个账号，一个人只有一个登录。

这个文件夹只放网站这边的东西：nginx 配置、给没登录的人看的代码预览、本机试用的假 Logto。账号服务本身是 `agent/account.mjs`（MCP 登录那边写的，12-28 两边合成一套）。

## 谁在哪台机器上做什么

- **新加坡：`agent/account.mjs`**（端口 8734）。发验证码、验验证码、建账号、签发登录凭证，存资料和个人主页设置。整个系统里只有它拿着 Logto 管理密钥（12-25 定：账号数据都放新加坡）。
  - 登录凭证放在 Cookie `iqf_session` 里（HttpOnly、SameSite=Lax、https 下带 Secure，30 天，用过一天后自动续），内容是 ES256 签名的令牌，带账号编号和邮箱。
  - 个人主页的选择存在 Logto 用户的 `customData.site` 里：关注的研究方向、期刊和会议，收藏，周报栏目，研究技能，语言。身份是 `customData.role`，单位是 `customData.affiliation`。
- **广州：只验凭证，不放密钥。** 凭证用新加坡账号服务公开的公钥就能核对。
  - 给 nginx 用的登录检查在 MCP 服务（`agent/http.mjs`）里，由 MCP 登录会话加。
  - 周报订阅还在原来的订阅服务里（`scripts/site/subscribe/subscribe_server.py`，订阅库只有它一个程序写）。nginx 验过登录后，把账号编号和邮箱放在 `X-Account-Id`、`X-Account-Email` 两个头里转给它。
- **浏览器只访问本站。** 登录接口是 `quant.hfthnu.com/account/api/`，由广州 nginx 转到新加坡，所以国内读者不用直连新加坡，也不用跨域。

## 周报订阅怎么跟着账号走（12-28 定）

- 只是登录，订阅状态一点不变。
- 已订阅的读者，个人主页显示「已订阅」和当初选的语言、方向。改方向、改语言会写回订阅库，以后的周报按新的发。
- 提交过邮箱但一直没点确认信的读者，个人主页提示「还没确认」。勾选订阅、点「确认订阅」就开始收。登录已经证明邮箱是他的，所以不再发确认信。
- 从个人主页订阅或退订，效果和点邮件里的链接一样：退订会删掉这位读者的打开和点击记录。每次订阅、退订照旧发到飞书群，消息里注明「个人主页」。
- 邮箱用的是登录那一刻写进凭证里的（最长 30 天）。读者在 Logto 里换邮箱极少，暂不每次回新加坡核对；换了邮箱的读者重新登录一次就对上了。
- 订阅服务的接口：`GET/POST /api/subscribe/account`。只有 config.env 里设了 `ACCOUNT_ENDPOINT=1` 才打开；在 nginx 改好之前不要设，否则读者可以自己伪造那两个头。

## 服务器上挡住哪些文件（12-28 定「真挡」）

没登录时，nginx 不给下面这些文件，而是把人送回站内对应的阅读页或代码页，页面上会请他登录：

- `/files/` 下的完整 PDF，也就是卖方投研报告和「论文/」目录。`/files/arxiv/` 不挡，因为论文雷达不设墙。
- 期刊附件（`/files/journals/`）。
- 复现代码里的笔记本和脚本（`.ipynb .py .yaml .yml .json`）。README、数据、图片照旧公开。

没登录的人看到的是另外生成的两样东西：PDF 第一页的图，和代码的预览（前 4 个代码格或前 70 行，再加总数）。登录墙露 2 格、30 行，后面再模糊露一点。验登录的服务挂了时，文件照旧给出，不把所有人挡在外面。配置写在 [nginx-account.conf](nginx-account.conf)。

挡不住的：HF 数据集和 GitHub 上本来就公开的副本，以及已经下载走的文件。

## 给 AI 访问者的截断版（12-24 定，12-28 做进来）

要登录的部分照旧写在网页里，在浏览器里盖住，搜索引擎照常收录。结构化标记里写明「这几块要登录」（类名 `iqf-locked`，Google 的「订阅和付费内容」标记，登录墙也适用），这样不算给搜索引擎和人看两套内容。

自报是 AI 的访问者（GPTBot、ClaudeBot、ChatGPT-User、Claude-User、PerplexityBot 等）拿另一份：删去要登录的部分，原处写「本页其余内容需登录后阅读（免费，邮箱验证码登录）」和本页地址，脚本全部去掉。雷达单篇页的 arXiv 摘要本来就公开，截断版里照旧保留。

- 哪些页面有：雷达单篇页、读过全文的顶刊论文页、阅读页、代码页（后两种本来就没有正文，只加说明）。
- 构建：`VITE_ACCOUNT=live` 时 `buildEnd` 调 [ai_copies.mjs](../ai_copies.mjs)，写到网站目录的 `__ai/` 下，日志里有一行 `[ai copies] N pages`。
- 服务器：[nginx-account.conf](nginx-account.conf) 第 7 段，按 User-Agent 送截断版，直接访问 `/__ai/` 回 404。
- 挡不住的：冒充 User-Agent 的程序；能跑脚本、从页面数据文件里读的程序。

## 第一次装（每一步先问用户）

账号服务（新加坡）的装法写在 `agent/deploy/README.md`，由 MCP 登录会话负责。网站这边：

1. 确认广州能连上新加坡账号服务（另一个会话报告广州访问新加坡登录服务正常，部署时再测一次）。广州 nginx 有 auth_request 模块（12-28 用 `nginx -V` 查过）。
2. 订阅服务换成新版本，先**不**设 `ACCOUNT_ENDPOINT`。
3. 生成预览，放在网站目录外面：
   - `python3 file_previews.py --files /var/www/quant/files --out /var/www/quant-previews/code`
   - `node scripts/site/pdf_covers.mjs --files /var/www/quant/files --out /var/www/quant-previews/covers`（要装 poppler）
   - 两个都加进文件每日同步之后，旧的预览会跳过。
4. nginx 加 [nginx-account.conf](nginx-account.conf)：填上新加坡账号服务的地址和 MCP 服务 /check 的入口，现有 `/api/subscribe/` 里加清头的两行。`nginx -t` 通过后再 reload。
5. 订阅服务 config.env 加 `ACCOUNT_ENDPOINT=1`，重启。
6. 网站构建打开登录：在 GitHub 仓库的 Settings → Secrets and variables → Actions → Variables 里新建 `SITE_ACCOUNT`，值填 `live`，再运行一次网站部署。发布流程只给服务器那份构建加 `VITE_ACCOUNT=live`，GitHub Pages 那份不加。新版 MCP 开通前，同一处再建 `SKILLS_SOON`（填 `1`）和 `SKILLS_LIVE_AT`（倒计时走到的时刻，如 `2027-01-05T00:00:00+08:00`）。不加这个开关时，网站和现在一样：没有登录，顶栏照旧「一键订阅」。账号服务连不上时，网站也自动退回这个样子。

每次改完挡文件的 nginx 规则、换验登录的服务、或者在网站前面加一层（CDN），都跑一遍复测（不用登录，每个文件只取 1 个字节）：

```bash
python3 scripts/site/account/check_files_guard.py                      # 正式站
python3 scripts/site/account/check_files_guard.py --base https://测试域名
```

它查四件事：没登录要研报会被送去登录；Cookie 里带控制字符、请求头凑到 21 KB 都拿不到文件；不设登录的文件照常能取。验登录的服务答不上来时 nginx 一律回 503，不给文件（2027-01-01 改，原因写在 nginx-account.conf 里）。为了不让已登录的读者在服务重启时看到 503，验登录有主备两个（备用是 `agent/check-only.mjs`，只验登录、不数下载），主服务答不上来时同一次请求里换去问备用；两个都答不上来才 503。

上线顺序建议：先在新加坡测试站把整套跑通（真实验证码信只发 juxue1@waveworld.org），再上国内。上国内时先装账号转发和周报，最后再加挡文件那几段。

## 本机试

四个服务，各开一个终端（在仓库根目录）：

```bash
# 1. 假的 Logto：验证码打印在这个终端里，不发信；有两个老读者：reader@example.com（密码 reader-pass-2027）、nopass@example.com（没设密码）
python3 scripts/site/account/fake_logto.py --port 8735
```

```bash
# 2. 账号服务（agent/account.mjs）
cd agent && FPR_AUTH_ISSUER=http://127.0.0.1:8735/oidc FPR_LOGTO_ENDPOINT=http://127.0.0.1:8735 FPR_LOGTO_M2M_ID=local FPR_LOGTO_M2M_SECRET=local FPR_ACCOUNT_URL=http://127.0.0.1:4328/account FPR_ACCOUNT_STATE_DIR=../.site-build/account-local/state node account.mjs --port 8734
```

```bash
# 3. 订阅服务：config 里设 DB_PATH、MAIL_MODE=outbox、ACCOUNT_ENDPOINT=1、ALLOWED_ORIGINS=http://127.0.0.1:4328
python3 scripts/site/subscribe/subscribe_server.py --config .site-build/account-local/subscribe.env serve
```

```bash
# 4. 网站开发服务：/account/api 转到 8734；/api/subscribe/account 由开发服务替 nginx 验登录再转给 8731
VITE_ACCOUNT=live SITE_FILES=1 npx vitepress dev docs --port 4328
```

测试：`python3 -m unittest scripts/site/account/test_file_previews.py scripts/site/subscribe/test_subscribe_server.py`；账号服务的测试在 `agent/test/account.test.mjs`。

## 密码登录和老用户（12-28）

- 注册仍然只用邮箱验证码。密码是可选的：登录后在个人主页「账号」里设置，设置和修改都要先收一个发到本人邮箱的验证码。忘了密码就用验证码登录，再到这里重设。
- 账号服务新增三个接口：`POST /password-login`、`GET /password`、`POST /password`。密码错、邮箱没注册、账号没设过密码，三种情况的回答一样。同一个邮箱 15 分钟最多试 8 次，同一个网络最多试 30 次，因为 Logto 的核对接口自己不限次数。
- 设密码时先用 Logto 的 `/api/sign-in-exp/default/check-password` 查密码规则，通过了才核对验证码，这样密码不合格时验证码不会被用掉。用管理接口改密码会跳过规则，所以这一步不能省。
- 在这台浏览器登录成功后，会在 localStorage 的 `iqf-last-login` 里记下邮箱和登录方式。下次遇到登录框就显示「欢迎回来」，邮箱已填好。点「换个邮箱」会清掉这条记录，退出登录不清。
- 未核实：真 Logto 改密码接口 `PATCH /api/users/{id}/password` 的出错状态码，以及账号没设密码时核对接口返回什么。这两处目前按 400、404、422 一律当作「不对」处理。上线前要用测试账号在真 Logto 上各试一次。
