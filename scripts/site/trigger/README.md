# 服务器按时触发每日任务

## 为什么要这个

每日任务 `daily-arxiv.yml` 原本只靠 GitHub 的定时触发。2026 年 11 月中到 12 月初，GitHub 的定时触发经常晚 8 到 23 小时才开始，有时整天不触发。同一仓库的 AtomGit 同步任务也晚得一样多，所以问题在 GitHub 的调度，不在工作流本身。GitHub 文档也写明，负载高时定时任务会延迟，甚至被丢掉。

现在的做法是两路触发、只跑一次：

- GitHub 定时：每天 01:47 UTC（北京时间 9:47），避开整点，保留作备用。
- 服务器触发：每天 01:40 UTC（北京时间 9:40），服务器上的 cron 调用 GitHub 接口，带 `auto=true` 手动触发工作流。手动触发一般会马上开始。
- 工作流第一个 job `guard` 会检查：最近一次 arXiv 发布（以 01:30 UTC 为界）之后，是否已经有一次成功的运行。有就跳过，后面的采集、发布、部署都不跑；没有就照常跑。判断逻辑在 `scripts/arxiv_radar/batch_guard.mjs`。
- 在 Actions 页面手动点 "Run workflow" 时，不勾 `auto` 就总会运行，不受这项检查影响。

## 安装（在服务器上做，需要 sudo）

1. **生成令牌**（在 GitHub 网页上做）：打开 https://github.com/settings/personal-access-tokens/new ，选 fine-grained token：
   - Repository access：Only select repositories，只选 `Introduction-to-Quantitative-Finance`；
   - Permissions → Repository permissions → **Actions：Read and write**，其他都不加；
   - 有效期按需要选，并记下到期日。到期后服务器触发会失败，日志会写 HTTP 401，那时换新令牌即可；GitHub 定时仍会照常作为备用。

2. **把令牌存到服务器**。下面的命令会提示粘贴，输入不显示，也不会进 shell 历史：

   ```bash
   sudo install -d -m 700 /etc/iqf
   sudo bash -c 'read -rsp "粘贴令牌后回车: " T; echo; umask 077; printf %s "$T" > /etc/iqf/github-dispatch-token'
   ```

3. **安装脚本**：

   ```bash
   curl -fsSL https://raw.githubusercontent.com/Barca0412/Introduction-to-Quantitative-Finance/main/scripts/site/trigger/daily-dispatch.sh -o /tmp/iqf-daily-dispatch.sh
   sudo install -m 755 /tmp/iqf-daily-dispatch.sh /usr/local/bin/iqf-daily-dispatch
   ```

   服务器连不上 raw.githubusercontent.com 时，把仓库里这个文件的内容复制过去即可。

4. **加定时**。cron 按服务器本地时间执行，下面的命令会按时区自动写对时间：

   ```bash
   case "$(date +%z)" in +0800) H=9 ;; +0000) H=1 ;; *) echo "时区是 $(date +%z)，请手动换算 01:40 UTC"; H= ;; esac
   [ -n "$H" ] && echo "40 $H * * * root /usr/local/bin/iqf-daily-dispatch" | sudo tee /etc/cron.d/iqf-daily-dispatch
   ```

5. **试一次**：

   ```bash
   sudo /usr/local/bin/iqf-daily-dispatch; sudo tail -3 /var/log/iqf-daily-dispatch.log
   ```

   日志最后一行是 `ok: dispatched daily-arxiv.yml` 就成功了。注意这会真的触发一次每日任务：如果这一批已经跑过，`guard` 会让它直接结束；如果还没跑，就会采集、发布数据（包括 Hugging Face）并部署网站。

## 从 11:10 改到 9:40（2026-12-28）

arXiv 北京时间 9:00 发布（夏令时 8:00），9:40 开始跑，新论文约 10:30 上线。已经按旧步骤装过的服务器，只要把定时那一行换掉，脚本和令牌都不用动。上面第 4 步的命令会整行覆盖 `/etc/cron.d/iqf-daily-dispatch`，再跑一次即可；改完用下面这条看一眼：

```bash
cat /etc/cron.d/iqf-daily-dispatch
```

服务器是北京时间时应显示 `40 9 * * * root /usr/local/bin/iqf-daily-dispatch`。没改之前，旧的 11:10 那次仍会触发，但 9:47 的 GitHub 定时一旦先跑完，它只跑 `guard` 就结束。

## 日常查看

- 服务器日志：`/var/log/iqf-daily-dispatch.log`，每天一行。`HTTP 401` 是令牌过期或失效；`HTTP 422` 多半是 main 上的工作流还没有 `auto` 这个输入。
- GitHub Actions：每天应该有一次完整运行；另一路触发的那次只跑 `guard` 就结束（显示为成功，后面的 job 显示为跳过）。
- 停用：`sudo rm /etc/cron.d/iqf-daily-dispatch`，再到 GitHub 设置里删掉令牌。

## 资讯页的每日任务（news-daily.yml）

资讯页的采集任务 `news-daily.yml` 和论文雷达分开跑：新闻周末也有，而论文雷达在 arXiv 不更新的日子会被 `guard` 跳过。它也有同样的问题（GitHub 定时会晚），所以用同一个脚本、同一个令牌，再加一行定时，北京时间 10:40（02:40 UTC）触发。它的 `guard` 检查的是"北京时间今天是否已经成功采集过"（`scripts/news/release.py guard`）。

前提：上面第 1–2 步已经做过（令牌已在 `/etc/iqf/github-dispatch-token`），并且包含 `news-daily.yml` 的改动已经合并到 main。

1. **更新脚本**（新版脚本可以用 `WORKFLOW` 选择要触发哪个工作流，默认仍是 `daily-arxiv.yml`，原来那行定时不用改）：

   ```bash
   curl -fsSL https://raw.githubusercontent.com/Barca0412/Introduction-to-Quantitative-Finance/main/scripts/site/trigger/daily-dispatch.sh -o /tmp/iqf-daily-dispatch.sh
   sudo install -m 755 /tmp/iqf-daily-dispatch.sh /usr/local/bin/iqf-daily-dispatch
   ```

2. **加一行定时**：

   ```bash
   case "$(date +%z)" in +0800) H=10 ;; +0000) H=2 ;; *) echo "时区是 $(date +%z)，请手动换算 02:40 UTC"; H= ;; esac
   [ -n "$H" ] && echo "40 $H * * * root WORKFLOW=news-daily.yml /usr/local/bin/iqf-daily-dispatch" | sudo tee /etc/cron.d/iqf-news-dispatch
   ```

3. **试一次**（会真的触发一次资讯采集，并在完成后部署网站）：

   ```bash
   sudo WORKFLOW=news-daily.yml /usr/local/bin/iqf-daily-dispatch; sudo tail -3 /var/log/iqf-daily-dispatch.log
   ```

   日志最后一行是 `ok: dispatched news-daily.yml` 就成功了。

停用：`sudo rm /etc/cron.d/iqf-news-dispatch`。
