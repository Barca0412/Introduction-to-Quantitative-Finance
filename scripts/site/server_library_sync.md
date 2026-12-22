# 让服务器自己下载研报库文件

研报库的 PDF 和复现代码放在网站的 `/files/` 下，约 1700 个文件、2.3GB。以前每次部署由 GitHub 的美国机器传到服务器上；跨境传输很慢，第一次传了几个小时还没传完。现在改成服务器自己在国内下载，GitHub 部署只传网页（`deploy-site.yml` 里 `LIBRARY_FILES_FROM` 默认是 `server`）。

服务器从两个国内能快速访问的地方取文件：
- **仓库里提交过的 PDF**：从 AtomGit 上的镜像仓库拉（GitHub Actions 会自动把 main 同步过去）；
- **不进 Git 的 1393 个文件**：从 Hugging Face 的国内镜像 hf-mirror.com 下载私有数据集 `Barca21412/iqf-library`，每个文件都按 `data/library/external.json` 里的 SHA-256 校验。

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

3. 放一个**只读** token：在 Hugging Face「Settings → Access Tokens」新建一个 Fine-grained token，只勾选对 `Barca21412/iqf-library` 的读权限。然后在服务器上：

   ```bash
   mkdir -p ~/.cache/huggingface && chmod 700 ~/.cache/huggingface
   nano ~/.cache/huggingface/token      # 粘贴 token，保存
   chmod 600 ~/.cache/huggingface/token
   ```

4. 先试镜像能不能访问私有数据集：

   ```bash
   HF_ENDPOINT=https://hf-mirror.com python3 -c "from huggingface_hub import HfApi; print(HfApi().dataset_info('Barca21412/iqf-library').id)"
   ```

   打印出 `Barca21412/iqf-library` 就是通了。报 401/404 说明镜像不支持这个私有数据集或 token 不对，先停在这一步。

5. 先空跑一遍，看它打算做什么，不改任何文件：

   ```bash
   WEBROOT=/var/www/quant python3 ~/iqf-library-sync/repo/scripts/site/server_library_sync.py --dry-run | tail -5
   ```

6. 正式跑（第一次要下载 1.8GB，放在 tmux 或 nohup 里）：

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

## 如果镜像不行

第 4 步不通时，有两个办法：把仓库变量 `LIBRARY_FILES_FROM` 设成 `github`，回到由 GitHub 上传的老办法（慢，但能用）；或者把数据集改成公开（要先想清楚版权问题）。
