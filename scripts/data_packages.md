# 数据包放在哪

网站的工作数据（资讯、会议论文、期刊论文与精读、学者名录、arXiv 原文拆解、论文总目录）不进 Git，按「数据包」存放，每个数据包一个名字：`news-data`、`conferences-data`、`journals-data`、`overseas-data`、`research-data`、`arxiv-study-data`、`coverage-index`。

存放位置由环境变量 `HF_DATA_REPO` 决定：

| `HF_DATA_REPO` | 从哪读 | 往哪写 |
|---|---|---|
| 没设 | 本仓库公开的 GitHub Release，不用任何凭证 | `gh release upload <数据包> <文件> --clobber` |
| 设了（一个私有的 Hugging Face 数据集，写成 `所有者/名字`） | 先读私有数据集里的 `<数据包>/<文件>`；那里没有这个文件，再读公开 Release | `python -m scripts.data_packages push <数据包> <目录>` |

论文雷达的数据（`radar-data`）不在此列，它本来就公开在 Hugging Face 上。

## 凭证

- 读私有数据集要一个 Hugging Face 令牌：环境变量 `HF_TOKEN`；没设就用本机 `huggingface_hub` 保存的登录（`hf auth login` 登过一次即可）。
- GitHub 上的发布和每日任务用仓库密钥 `HF_TOKEN`，数据集名字放在仓库变量 `HF_DATA_REPO` 里，不写进代码。
- 令牌只发给 Hugging Face；大文件会被转到别的下载地址，转过去时不带令牌。

## 读不到时会怎样

- 设了 `HF_DATA_REPO` 但令牌无效、过期，或令牌看不到这个数据集：直接报错停下。不会当成「还没有数据」，否则每日任务会拿空数据盖掉已有的，网站也会带着空页面发布。
- 数据集读得到、只是里面没有这个文件：再读公开 Release；两边都没有才算「第一次运行」。

## 本机常用命令

```bash
export HF_DATA_REPO=所有者/名字            # 名字见项目记忆，不写进仓库

python -m scripts.data_packages where                                   # 现在用的是哪一处
python -m scripts.journals.release restore                              # 各数据包自己的恢复命令不变
python -m scripts.journals.release stage /tmp/journals-upload           # 先按数据包里的文件名摆好
python -m scripts.data_packages push journals-data /tmp/journals-upload # 再上传
python -m scripts.data_packages pull coverage-index /tmp/coverage       # 整个数据包下载到一个目录
```

上传只新增和覆盖同名文件，数据包里别的文件不动（和 `gh release upload --clobber` 一样）。
