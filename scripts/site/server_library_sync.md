# 让服务器自己下载研报库文件

研报库的 PDF 和复现代码放在网站的 `/files/` 下，约 1700 个文件、2.3GB。以前每次部署由 GitHub 的美国机器传到服务器上；跨境传输很慢，第一次传了几个小时还没传完。现在改成服务器自己在国内下载，GitHub 部署只传网页（`deploy-site.yml` 里 `LIBRARY_FILES_FROM` 默认是 `server`）。

文件从三个地方来：
- **仓库里提交过的文件**：从 AtomGit 上的镜像仓库拉（GitHub Actions 会自动把 main 同步过去）。
- **arXiv 论文的副本**（作者用知识共享许可发布的那些，`data/library/arxiv_copies.json`）：从 Hugging Face 的国内镜像 hf-mirror.com 下载公开数据集 `Barca21412/FinPaperRadar-arxiv-copies`，不用令牌。
- **不进 Git 的研报、复现代码和论文**（`data/library/external.json`）：服务器不下载。它们的 Hugging Face 数据集是私有的（2027-01-01 起），国内镜像只能读公开数据集。维护的人在新增或改动时把文件直接传到服务器的 `~/iqf-library-sync/hf/`，做法见下面「新增或改动研报库文件」。

每个文件都按清单里的 SHA-256 校验。清单里有、`~/iqf-library-sync/hf/` 里还没有（或还是旧版）的私有文件，脚本只在日志里报出来，网站上同名的文件原样留着，其余照常同步。

脚本是 `scripts/site/server_library_sync.py`。它只写 `/var/www/quant/files/` 和自己的工作目录 `~/iqf-library-sync/`：只复制新增或改动的文件；网站不再列出的文件，只在 `files/` 下面删除；`files/journals/`（期刊论文的数据、代码和附录，由 `server_journal_sync.py` 下载）整个目录不碰；以前从 GitHub 上传中断后留下的 `.~tmp~` 临时目录也会顺带清掉。

## 第一次设置（在服务器上，用对 `/var/www/quant` 有写权限的用户执行）

1. 装工具：

   ```bash
   sudo apt-get install -y git python3-pip
   python3 -m pip install --user 'huggingface_hub>=0.25'
   ```

2. 拉代码（只检出研报库要用的几个目录）：

   ```bash
   git clone --depth 1 --filter=blob:none --sparse https://atomgit.com/Barca12345/Introduction-to-Quantitative-Finance.git ~/iqf-library-sync/repo
   cd ~/iqf-library-sync/repo && git sparse-checkout set 资料 论文 data/library scripts/site
   ```

3. 把研报库文件放进工作目录：从维护的人那里把 `资料/`、`论文/` 两个目录（`data/library/external.json` 列出的那些文件）传到 `~/iqf-library-sync/hf/`，路径和清单里写的一样。换服务器时直接从旧服务器的同一个目录拷。

4. 试一下镜像能不能取到公开的 arXiv 副本：

   ```bash
   curl -sI https://hf-mirror.com/datasets/Barca21412/FinPaperRadar-arxiv-copies/resolve/main/index.json | head -1
   ```

   回 200 或 302 就是通了。

5. 先空跑一遍，看它打算做什么，不改任何文件：

   ```bash
   WEBROOT=/var/www/quant python3 ~/iqf-library-sync/repo/scripts/site/server_library_sync.py --dry-run | tail -5
   ```

6. 正式跑（第一次要下载约 1.8GB 的 arXiv 副本，放在 tmux 或 nohup 里）：

   ```bash
   nohup env WEBROOT=/var/www/quant python3 ~/iqf-library-sync/repo/scripts/site/server_library_sync.py > ~/iqf-library-sync/first-run.log 2>&1 &
   tail -f ~/iqf-library-sync/first-run.log
   ```

   结束时最后一行是「1705 library files: … copied …」。

7. 检查：在浏览器里打开研报库，点一份研报，能在本站阅读器里打开就成功了。

## 每天自动更新

新加的研报进了仓库或数据集后，服务器每天自己拉一次。`crontab -e` 加一行（北京时间每天 4:30）：

```
30 4 * * * WEBROOT=/var/www/quant /usr/bin/python3 $HOME/iqf-library-sync/repo/scripts/site/server_library_sync.py >> $HOME/iqf-library-sync/sync.log 2>&1
```

## 新增或改动研报库文件

服务器不会自己去取私有数据集里的文件，所以新增或改动研报、复现代码、论文时要做三件事：

1. 更新清单并提交：`node scripts/site/library_index.mjs update`，提交 `data/library/external.json`。
2. 传到私有数据集（备份和构建用）：`python3 scripts/site/library_hf.py push`。
3. 把新增或改动的文件传到服务器的工作目录，路径和清单里一样。例如在仓库根目录：

   ```bash
   rsync -avR 资料/卖方金工研报/某券商/某报告.pdf 服务器:iqf-library-sync/hf/
   ```

   下一次每日同步会先核对 SHA-256，对上了才复制到网站目录。想马上生效，在服务器上跑一次 `server_library_sync.py --skip-hf`。

漏了第 3 步不会弄坏网站：同步日志里会有一行「N library files are listed but not in … as listed」，网站上旧的文件照旧，新的文件打不开。

arXiv 副本不用这么做：`python3 scripts/site/arxiv_copies.py push` 传到公开数据集后，服务器每天自己取。

## 如果镜像不行

镜像取不到 arXiv 副本时，这一次同步会中止，不改网站上的任何文件。可以在服务器上把 `HF_ENDPOINT` 设成别的能访问的地址；或者把仓库变量 `LIBRARY_FILES_FROM` 设成 `github`，回到由 GitHub 上传的老办法（慢，但能用）。不要为了让镜像能读而把研报库的数据集改成公开。
