# 首次访问按 IP 选择中文或英文

读者第一次打开网站时，网站按他所在的国家或地区决定显示中文还是英文：

- 中国大陆、香港、澳门、台湾的 IP 看中文；
- 其他地方，以及查不到的 IP，看英文。

如果他打开的页面不是这种语言，网站会跳到同一页的另一种语言版本。那种语言没有这一页时（比如两篇只有中文的讲义），就留在原页面，因为读者是冲着这一页来的。网站会记住这次的结果（浏览器 localStorage 里的 `iqf-lang`）。之后的访问不再自动切换，读者点顶栏的 EN / 中文 按钮也会被记住。

**这些情况不会切换**：

- 搜索引擎和其他爬虫（每种语言的页面都照常收录）；
- GitHub Pages 镜像，因为那里没有这个接口；
- 浏览器禁用了存储；
- 接口失败或 2 秒内没有回应。接口失败后，这次浏览期间不再重试。

## 怎么做到的

| 部分 | 位置 |
| --- | --- |
| 网站里的逻辑 | `docs/.vitepress/theme/i18n/firstVisit.js`；国家和语言的对应关系在 `docs/.vitepress/locales.mjs` 的 `regions` |
| 查国家的接口 | nginx 的 `GET /api/geo`，返回 `{"country":"CN"}`，不在表里的 IP 返回 `{"country":""}` |
| IP 到国家的表 | `make_geo_conf.py` 从 APNIC 公开的地址分配记录生成，写成 nginx 能直接读的文件 `/etc/nginx/iqf-geo-cidrs.conf` |

整个过程只用到 nginx 自带的 `geo` 模块，在服务器上查表，读者的 IP 不会发给任何第三方。表里只有中文对应的四个地区，约 1.6 万条，约 300 KB。

## 安装（在服务器上，用有 sudo 的账号）

1. 放好脚本，生成地址表：

   ```bash
   sudo mkdir -p /usr/local/lib/iqf-geo
   sudo curl -fsSL https://raw.githubusercontent.com/Barca0412/Introduction-to-Quantitative-Finance/main/scripts/site/geo/make_geo_conf.py -o /usr/local/lib/iqf-geo/make_geo_conf.py
   sudo python3 /usr/local/lib/iqf-geo/make_geo_conf.py --out /etc/nginx/iqf-geo-cidrs.conf
   ```

   服务器连不上 GitHub 时，从自己电脑上传：`scp scripts/site/geo/make_geo_conf.py 服务器:~/`，再用 `sudo mv` 移到 `/usr/local/lib/iqf-geo/`。最后一步会显示"Wrote 15xxx address blocks"。

2. 让 nginx 认识 `$iqf_country`，把 `iqf-geo.conf` 放进 `conf.d`：

   ```bash
   sudo curl -fsSL https://raw.githubusercontent.com/Barca0412/Introduction-to-Quantitative-Finance/main/scripts/site/geo/iqf-geo.conf -o /etc/nginx/conf.d/iqf-geo.conf
   ```

3. 在 `/etc/nginx/conf.d/quant.hfthnu.com.conf` 的 HTTPS server 里，`location /api/subscribe/` 旁边加上：

   ```nginx
   location = /api/geo {
       default_type application/json;
       add_header Cache-Control "no-store" always;
       return 200 '{"country":"$iqf_country"}';
   }
   ```

4. 检查配置，再让 nginx 重新加载。重新加载不会中断正在访问的人：

   ```bash
   sudo nginx -t && sudo systemctl reload nginx
   ```

5. 核对：

   ```bash
   curl -s https://quant.hfthnu.com/api/geo
   ```

   在国内网络下应该看到 `{"country":"CN"}`，开海外代理时应该看到 `{"country":""}`。

## 每月更新地址表

IP 地址的分配会变，但变化很慢，每月更新一次就够了。在 root 的 crontab（`sudo crontab -e`）里加一行：

```cron
30 4 1 * * python3 /usr/local/lib/iqf-geo/make_geo_conf.py --out /etc/nginx/iqf-geo-cidrs.conf && nginx -t -q && systemctl reload nginx
```

下载失败或内容明显不完整（少于 1000 条）时，脚本不会覆盖原来的表。

## 改规则

- **改哪些地区看中文**：改 `locales.mjs` 里 `regions` 的列表。如果加了新的地区，生成地址表时也要用 `--countries` 带上它，否则这些地区的 IP 查不出来，会被当成英文。
- **以后加一种语言**：给它写上 `regions`，生成地址表时带上这些国家。
- **在本地预览里试**：启动预览时加上环境变量，比如 `IQF_DEV_COUNTRY=US npm run docs:dev`。`US` 换成 `CN` 就是国内访客，换成 `-` 就是查不到国家。然后清掉浏览器 localStorage 里的 `iqf-lang`，用新的标签页打开网站。
