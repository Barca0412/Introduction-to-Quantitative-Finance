# 首页访问统计（此刻在线 / 累计访客 / AI 读取）

首页首屏那两行小字的数据由这里的 `site_stats.py` 生成。它每分钟在网站服务器上跑一次，写出一个只有总数的 JSON。

| 东西 | 位置 |
|---|---|
| 脚本（服务器上的副本） | `~qgh/site-stats/site_stats.py` |
| 状态文件（累计数、读到日志的哪里） | `~qgh/site-stats/state.json` |
| 错误日志 | `~qgh/site-stats/error.log` |
| 公开的 JSON | `/var/lib/site-stats/site-stats.json`，由 nginx 提供为 https://quant.hfthnu.com/site-stats.json（配置在 `/etc/nginx/conf.d/quant.hfthnu.com.conf`） |
| 读的 nginx 日志 | `/var/log/nginx/quant.hfthnu.com.access.log`（`qgh` 在 adm 组，可读） |
| 定时任务 | `qgh` 的 crontab：`* * * * * /usr/bin/python3 $HOME/site-stats/site_stats.py >/dev/null 2>>$HOME/site-stats/error.log` |

## 订阅人数

首页和订阅框共用 `site-stats.json` 的 `total.subscribers`。将核对过的其他渠道人数作为单个非负整数写入 `~/site-stats/other-channel-subscribers` 即可启用。跨渠道重合由维护者核对。服务器以只读方式查询 `~/subscribe/subscribers.db` 中待确认和已确认的邮箱总数，再加上这个整数。文件缺失、格式错误或查询失败时省略订阅人数，访客统计照常显示。

每分钟的定时任务生成访客统计后，在这一分钟内每 3 秒检查一次订阅人数，人数变化时才重写公开文件。访客统计的时间戳保持不变。网页在首页加载、打开订阅框和返回前台时请求最新统计，可见时每 5 秒更新一次。只发布总数，确认信、群通知和周报发信名单沿用原有规则。

## 数据怎么来

- **人**：用 `docker exec umami-db-1 psql` 跑只读查询。
  - "此刻"是最近 5 分钟内有活动的 Umami 会话。
  - "累计访客"是所有 Umami 会话。
  - 两者都扣掉 ExaSearchBot 的会话。它用真浏览器抓网页，会被 Umami 当成人；识别规则见脚本里的 `EXA_PATTERN`。
  - 2026-12-23 起还扣掉其他自动程序：Linux、屏幕 1920×1080 或 800×600、语言 en-US，以及 Windows 10、屏幕 1280×1200、语言 en-US 的会话。这几种配置有几千个访客完全相同，几乎从不停留，规则见 `AUTOMATED_PATTERN`。累计访客因此从 9,839 降到 3,595（当天的数）。后台看板用同一条规则（`collect.py` 的 `AUTOMATED_SETUPS`）。
- **AI**：增量读 nginx 日志，按 User-Agent 匹配 `AI_AGENTS` 名单。
  - 一个请求只算一次，脚本、样式、字体、图片这类静态文件不算。
  - 日志每天轮转一次，脚本会先读完 `.1` 里剩下的部分，再接着读新文件。
  - `kind = "user"` 的（ChatGPT-User、Claude-User 等）是"有人让 AI 来读"，另外单独计数。
  - Google、Bing、百度这类普通搜索引擎不算 AI。
- 查不到 Umami 时沿用上次的累计数，"此刻在看"不显示，不会写成 0。网页上数据超过 10 分钟没更新，那两行字整块隐藏。

## 常用操作

```bash
ssh hft
# 停：注释掉 crontab 里那一行
crontab -e
# 手动跑一次，看输出
python3 ~/site-stats/site_stats.py --once
# 更新脚本：在仓库里改好、跑完测试后
scp scripts/site/stats/site_stats.py hft:site-stats/site_stats.py
```

- **改 AI 名单**：改脚本里的 `AI_AGENTS`，跑测试，再复制到服务器。改动只影响以后的计数，已经累计的数不会重算。
- **测试**：`python3 -m unittest scripts/site/stats/test_site_stats.py`
- **自测时要扣回**：用假冒的 User-Agent 测试（比如 `curl -A GPTBot`）也会被计数。测完要从 `state.json` 的 `agent_totals` 里减掉。
