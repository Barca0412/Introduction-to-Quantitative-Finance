# 读者账号：在页面里用邮箱验证码登录

读者在 quant.hfthnu.com 上点「登录」，或者读到一半被登录框挡住时，填邮箱、收验证码、填进去，就在原来的页面上登录好了，不跳到别的网站。第一次来的读者多一步：填身份和单位、勾选同意条款。这里的 `account_server.py` 就是背后做这件事的服务。它只用 Python 标准库，只监听 127.0.0.1:8733，由 nginx 把 `https://quant.hfthnu.com/api/account/` 转过来。

## 东西存在哪

- **账号存在新加坡的登录服务 Logto（auth.hfthnu.com）**（12-24 定：用户数据都放新加坡）。这包括邮箱、身份、单位，以及读者在个人主页上的选择：关注的研究方向、期刊和会议，收藏，周报栏目，研究技能。这些都放在 Logto 用户的 custom data 里，身份是 `role`，单位是 `affiliation`，其余放在 `site` 下。AI 客户端登录 MCP 时用的也是同一个 Logto，所以一个人只有一个账号。
- **验证码也由 Logto 发**（Management API 的 verification-codes 接口，用 Logto 里「Generic」那个邮件模板）。所以这封信和 AI 客户端登录时收到的验证码信样子一样。
- **国内服务器上不另存账号**。浏览器里存一个签了名的登录凭证（Cookie `iqf_account`：HttpOnly、Secure、SameSite=Lax，30 天；用到最后 23 天时自动续成 30 天）。服务凭配置文件里的密钥验它，不建会话表。
- **周报订阅还在原来的订阅库**（`~/subscribe/subscribers.db`）。账号服务按登录时验证过的邮箱去找订阅记录，规则如下（12-28 定）：
  - 只是登录，订阅状态一点不变。
  - 已订阅的读者，个人主页显示「已订阅」，以及当初选的语言和方向。改方向、改语言会直接写回订阅库，以后的周报就按新的发。
  - 提交过邮箱但一直没点确认信的读者，个人主页提示「还没确认」。勾选订阅、点「确认订阅」就开始收。登录已经证明了邮箱是他的，所以不再发确认信。
  - 从个人主页订阅或退订，效果和点邮件里的链接一样：退订同样会删掉这位读者的打开和点击记录。每次订阅、退订照旧发到飞书群，消息里注明「个人主页」。

## 接口

| 接口 | 做什么 |
|---|---|
| `POST /api/account/code` `{email}` | 请 Logto 发验证码。不管这个邮箱有没有账号，回答都一样 |
| `POST /api/account/verify` `{email, code}` | 验证码对：老读者直接登录（写 Cookie）；新读者拿到一张 20 分钟有效的「注册票」 |
| `POST /api/account/register` `{ticket, role, org, agree}` | 新读者填完资料，在 Logto 建账号并登录 |
| `GET /api/account/me` | 当前读者（没登录时是 `null`） |
| `POST /api/account/me` | 改个人主页上的设置，回答改完的样子 |
| `POST /api/account/logout` | 退出 |
| `GET /api/account/check` | 给 nginx 用：登录了回 204，没登录回 401 |
| `GET /api/account/files-login?u=…` | 没登录的人直接打开受保护的文件时，nginx 把他送到这里，再转到这份文件在站里的页面 |

防刷：同一 IP 每小时最多要 10 次验证码；同一邮箱每小时最多 5 次，两次之间至少隔 50 秒；同一邮箱 10 分钟内最多试 8 次验证码。只接受 JSON 请求，别的网站来的请求一律拒绝。日志里不记邮箱和 IP。

Logto 连不上时：已经登录的人照常算登录（凭 Cookie 里的邮箱），个人主页提示「登录服务暂时连不上」；新登录会失败。账号服务本身挂了时，网页按没有登录功能处理：正文全部能看，顶栏不显示登录。nginx 那边，文件也照旧给出，不把所有人挡在外面。

## 服务器上挡住哪些文件（第 2 条，12-28 定「真挡」）

没登录时，nginx 不给下面这些文件，而是把人送回站内对应的阅读页或代码页，页面上会请他登录：

- `/files/` 下的完整 PDF，也就是卖方投研报告和「论文/」目录。`/files/arxiv/` 不挡，因为论文雷达不设墙。
- 期刊附件（`/files/journals/`）。
- 复现代码里的笔记本和脚本（`.ipynb .py .yaml .yml .json`）。README、数据、图片照旧公开。

没登录的人看到的是另外生成的两样东西：PDF 第一页的图，和代码的预览（前 4 个代码格或前 70 行）。登录墙露 2 格、30 行，后面再模糊露一点。配置写在 [nginx-account.conf](nginx-account.conf)。

挡不住的：HF 数据集和 GitHub 上本来就公开的副本，以及已经下载走的文件。

## 第一次装（每一步先问用户）

1. **Logto 后台**：
   - 新建一个机器对机器（M2M）应用，给它 Management API 的权限（`all`）。应用 ID 和密钥由用户自己填进下面的配置文件。
   - 确认邮件连接器里有「Generic」模板。12-28 的验证码信模板里有，还要用 juxue1@waveworld.org 实测一封。
2. **国内服务器**（qgh 用户）：
   - 把这个文件夹拷到 `~/account/`。`subscribe_server.py` 照旧放在 `~/subscribe/`，账号服务会去那里找它。
   - 写 `~/account/config.env`，权限设成 600：
     ```
     LOGTO_ENDPOINT=https://auth.hfthnu.com
     LOGTO_M2M_ID=（用户填）
     LOGTO_M2M_SECRET=（用户填）
     SESSION_KEY=（在服务器上用 python3 -c 'import secrets; print(secrets.token_urlsafe(48))' 生成，不要发出来）
     SUBSCRIBE_DB=/home/qgh/subscribe/subscribers.db
     FEISHU_WEBHOOK=（和订阅服务的一样，可以不填）
     ```
   - 先确认国内服务器能连上 auth.hfthnu.com：`curl -sS -o /dev/null -w '%{http_code}\n' https://auth.hfthnu.com/oidc/.well-known/openid-configuration`，应该回 200。
   - 装 systemd 服务：`account.service`，要 sudo。
   - 生成预览：`python3 ~/account/file_previews.py --files /var/www/quant/files --out /var/www/quant-previews/code`；`node scripts/site/pdf_covers.mjs --files /var/www/quant/files --out /var/www/quant-previews/covers`（要装 poppler）。两个都加进文件每日同步之后，旧的预览会跳过。
   - nginx 加 [nginx-account.conf](nginx-account.conf)，`nginx -t` 通过后再 reload。
3. **网站**：构建时加 `VITE_ACCOUNT=live`（只在服务器那份构建加，GitHub Pages 那份不加，那边没有登录）。不加这个开关时，网站和现在一样，没有登录。

上线顺序建议：先在新加坡测试站把整套跑通（真实验证码信只发 juxue1@waveworld.org），再上国内。上国内时先装账号服务、加 `/api/account/`，最后再加挡文件那几段。

## 本机试

```bash
# 1. 假的 Logto：验证码打印在这个终端里，不发信；有一个老读者 reader@example.com
python3 scripts/site/account/account_server.py fake-logto --port 8734
# 2. 账号服务，用本机的配置（例子见 config.local.example）
python3 scripts/site/account/account_server.py --config scripts/site/account/config.local.example serve
# 3. 网站开发服务，打开真实登录
VITE_ACCOUNT=live SITE_FILES=1 npx vitepress dev docs --port 4328
```

测试：`python3 -m unittest scripts/site/account/test_account_server.py`
