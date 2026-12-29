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

## 出问题时

- `systemctl status finpaperradar`、`journalctl -u finpaperradar -n 50`
- `curl -s http://127.0.0.1:8732/healthz`：`ok` 是 `false` 说明还没读到网站数据；`usage_log_failures` 不是 0 说明记录写不进去。
