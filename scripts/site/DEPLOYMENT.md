# 双站发布与维护

主站为 `https://quant.hfthnu.com`。`https://Barca0412.github.io/Introduction-to-Quantitative-Finance/`（GitHub Pages）只放跳转页：旧网址打开后转到主站的同一页，查询参数和锚点一起带过去；没有对应页面的地址由 `404.html` 转过去。

2026-12 以前 GitHub Pages 是完整的第二份网站。整站体积超过 GitHub Pages 的 1 GB 上限，第二遍构建又占了将近一半时间，所以改成跳转页（`scripts/site/pages_redirect.mjs`）。RSS 文件原样保留，因为阅读器不认跳转页；`build-info.json` 和 `page-dates.json` 供部署流程读取。主站出故障时，GitHub Pages 不能代替它，要用下面的回滚办法恢复。

## 本地验证

使用项目的 Python 环境生成公开数据；不要使用缺少依赖的系统 Python。已有内部历史数据和向量时：

```sh
python -m scripts.arxiv_radar.build_site_data
npm run test:site
npm run docs:build:dual
```

结果为 `.site-build/server/`（整站）和 `.site-build/pages/`（跳转页）。这条命令依次做五件事：`prepare`（数据和搜索模型）、`build`（整站构建）、`check`（产物检查）、`links`（站内链接）、`redirects`（GitHub Pages 跳转页）；后面加上名字可以只做其中一件，如 `npm run docs:build:dual -- links`。发布流程把它们分成五个步骤，页面上能看到每一步的状态和用时。生成脚本会检查模型与 WASM 的固定 SHA256、10 MiB 文件上限的唯一精确例外、构建前后 manifest 一致性和站内链接。模型仅在用户执行语义查询时于 Worker 加载，普通访问不下载模型。

## 发布前配置

须先核验服务器 ED25519 指纹，再保存完整 known_hosts 行。不要在工作流中动态信任 ssh-keyscan 结果。2026-11-16 管理员经用户确认的指纹为：

`SHA256:yA0y7TrY627Xav6sh0wYM+zoOOsulj7UdahAcsvtYdM`

仓库 Variables：

| 名称 | 值 |
|---|---|
| DEPLOY_HOST | 106.53.153.215 |
| DEPLOY_PORT | 22 |
| DEPLOY_USER | deploy |
| DEPLOY_TARGET | / |
| DEPLOY_KNOWN_HOSTS | 已核验的完整主机公钥行 |

`DEPLOY_SSH_KEY` 是已有仓库 Secret。不要将私钥写入仓库、报告或聊天。可复用工作流显式声明该 Secret，每日流水线显式传入。服务器实测启用只写 rrsync，所以目标必须是其受限目录根 `/`，不能再拼 `/var/www/quant/`。不要修改 Nginx、服务器权限或 rrsync 限制。

本地预演使用 GNU rsync。macOS 自带 openrsync 分开传递短选项，已被该服务器的 rrsync 参数校验拒绝；GitHub Ubuntu 使用 GNU rsync。

### 海外加速（腾讯云 CDN，仅中国境外）

`scripts/site/cdn_refresh.py` 在每次发布后做两件事：上传完、核对前清掉加速节点上的旧网页（`purge`）；核对通过后把海外读者常进的约 150 个地址提前放到节点上（`prewarm`）。没有设置 `CDN_DOMAIN` 时两步都直接跳过。

| 类型 | 名称 | 值 |
|---|---|---|
| Variable | CDN_DOMAIN | 走加速的域名。先填测试域名试运行，正式切换后改成 `quant.hfthnu.com`；清空即停用 |
| Secret | TENCENT_CDN_SECRET_ID、TENCENT_CDN_SECRET_KEY | 只能刷新和预热的腾讯云子账号密钥 |

- 三个调用 `deploy-site.yml` 的工作流（每日论文、每日资讯、海外研究）都要把这两个 Secret 传过去，测试会检查。
- `CDN_DOMAIN` 等于正式域名时，刷新失败会让发布任务报错（读者可能看到旧网页），处理后重跑失败的任务即可；填的是测试域名时只给警告。预热失败不影响发布。
- 配额：境外每天刷新 100 个目录、预热 1000 条。每次发布只用 1 个目录；预热每次最多 150 条，且不超过当天剩余的一半。
- 预热只到中间层节点。境外默认会推到全部边缘节点，产生的流量要计费。

## 首次覆盖旧站

1. 本地准备可审查的提交、构建产物和验证记录。
2. 分别取得推送、开 PR、仓库配置修改、线上部署的明确授权；PR 由用户合并。
3. 先保存旧站完整备份、文件清单及 SHA256，备份放在 webroot 之外。只写部署密钥不能直接通过 SSH 下载旧站，但可以从公开 HTTPS 保存静态文件：先用本地空目录作源执行 `rsync --dry-run --delete` 获取完整清单，逐项下载，再从备份向服务器执行 `rsync --checksum --dry-run --delete`。只有内容差异、新增和删除均为零，才能将该本地副本归档为可回滚版本。文件无法公开读取或校验不一致时，须由管理员归档 `/var/www/quant`；不能将部分下载视为完整备份。
4. 用同一份候选产物执行 GNU rsync `--dry-run --delete-delay --delay-updates --itemize-changes`，展示新增、覆盖和删除清单。预演不代表已经部署。
5. 确认备份和具体部署授权后，再运行工作流。工作流上传时带 `--checksum --itemize-changes`，日志里列出新增、覆盖和删除的文件（2026-12-22 起不再单独跑一遍 dry-run，省去一次全量比对）。
6. `verify_deployment.py` 校验关键页面 HTML 的 SHA256、manifest 和 build-info，防止相同数据下旧 UI 被误认为发布成功。

## 自动运行

`daily-arxiv.yml` 每天由两路触发：GitHub 定时（01:47 UTC，北京时间 9:47）和服务器 cron（01:40 UTC，北京时间 9:40，带 `auto=true`），第一个 job `guard` 保证同一批 arXiv 论文只处理一次。原因和服务器上的安装步骤见 `scripts/site/trigger/README.md`。

`daily-arxiv.yml` 完成采集和数据发布后调用 `deploy-site.yml`。每次只恢复和生成一次数据，整站只构建一遍，再由它生成 GitHub Pages 的跳转页；两个部署 job 仅依赖公共构建，互不依赖。Pages 专属步骤全部在 Pages job 中。

完整发布使用 `site-release` 串行锁。每个部署 job 在上传前核对产物 commit 仍是 origin/main，并拒绝比目标站 built_at 更旧的产物。网络失败、坏元数据均停止该目标部署；目标首次没有 build-info（HTTP 404）允许迁移。重跑失败 job 使用它原构建的确切 artifact 名，不会误取其他运行的文件。

**连着合并时。** 一次构建要十几分钟，这期间 main 又有新提交，这次构建就发不出去了。构建开始前和结束后各问一次（`scripts/site/check_superseded.py`）：如果后一次发布已经在排队，这一次直接停下，显示为「已跳过」，不再白跑完再报失败；如果看不到后一次发布（新提交没有改到会触发发布的文件，或者问不到 GitHub），照旧跑完，由部署 job 拒绝，保留一个看得见的失败。所以同一时段的几个 PR 连着合并即可，最后一次发布带上全部改动。

**发布后核对。** 传到服务器之后，从外面不登录查一遍（`scripts/site/check_live.py`）：首页、线上版本是不是刚发布的提交、登录状态接口、Agent 接口、数据快照里受保护的分片是否拒绝、登录保护下的文件是否要求登录。这一步失败时网站已经发布，表示线上有一处不对，要马上看。线上 Agent 的版本和仓库不同只提示，不算失败（Agent 不随网站发布）。本机也可以随时跑：`python3 scripts/site/check_live.py`。

## 回滚

- 首次改版回滚：将已核验的旧站压缩包解压到本地临时目录，先确认文件哈希，再以其中 `site/` 为源向 rrsync 目标 `/` 做 dry-run，经授权后恢复。管理员保存的服务器归档也可由管理员恢复。不要直接叠加解压到当前站点并保留新文件。
- 后续回滚：每次 Actions 的构建产物（整站和跳转页）只保留 1 天：产物是整站成品，公开仓库里任何登录 GitHub 的人都能下载，所以不多留。一天之内可以选已验证版本下载并检查哈希，批准后用相应站点目录恢复；超过一天，就在 main 上用一个新提交把出问题的改动撤回（`git revert`），照常发布一次（约 25 分钟）。回滚是明确的人工操作，不能通过重跑旧任务绕过防旧覆盖检查。
- 恢复后核验旧版本 manifest、关键页面和文件哈希；有 build-info 时一并核对，旧站没有该文件时以备份清单和全量 checksum dry-run 为准。记录恢复版本和时间。需要暂停每日发布时，另行取得停用工作流授权。

## 日常检查

1. 查看最近一次每日任务的采集、NBER、数据发布、公共构建、主站部署和 GitHub Pages 部署各步骤，不以整个任务绿色代替来源核对。
2. 查看主站 manifest 的 latest_published_date 和论文数，对比主站和 GitHub Pages 的 build-info（commit / built_at / manifest_sha256 应一致）。
3. 抽查实际新收录 ID 与原文地址；来源无新论文可能正常，接口错误或连续落后需要看对应日志。
4. 检查模型首用、失败降级、HTTPS 和移动导航。大陆网络手机访问须由用户实机确认。
5. 首次获准完整发布后，在当前任务继续验证下一次定时运行；尚未运行的步骤必须标为待验。

完整数据集仍沿用原有发布策略。公开站点产物不含英文摘要及研究者邮箱；本次没有发布未审核周报，也没有移动仓库 PDF。
