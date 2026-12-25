# 贡献与署名规范

感谢你参与本项目！我们按实际分工记录每个人的贡献。**提交人负责将内容提交到仓库，作品署名由实际参与的工作决定。** 无论是否使用 GitHub，参与者都可以获得相应署名。

## 一、选择提交方式

| 贡献类型 | 提交方式 |
| --- | --- |
| 个人独立完成的工作 | 由本人提交自己独立完成的部分 |
| 多人合作开发的项目或功能 | 优先由各参与者分别提交自己负责的部分 |
| 多人共创的教程 | 由教程负责人汇总并统一提交，参与者不单独提交整篇教程或其中的章节 |
| 团队希望每个人分别提交的共创内容 | 在开工前确定采用项目形式，按模块分工、开发和提交 |

### 个人贡献

请仅提交本人独立完成的部分，并在拉取请求（PR）中简要说明改动内容和目的。涉及其他成员共同完成的内容时，请按下方对应的协作方式提交。

### 项目或功能的合作开发

开始前，请先明确任务分工和各部分的衔接方式。各参与者优先为自己负责的模块分别发起 PR，并在说明中标明相关任务和依赖。如有多人共同完成且难以拆分的改动，可由一人汇总提交，并在 PR 中列出共同作者及各自的工作。

### 多人共创的教程

为方便所有成员参与，教程采用统一提交的方式。参与者无需注册 GitHub 账号或学习 Git 操作。

1. **分工撰写。** 参与者按约定完成各自的内容，通过团队使用的协作工具交给教程负责人。
2. **汇总核对。** 负责人整合内容、统一格式，邀请参与者核对各自负责的部分和署名。
3. **统一提交。** 负责人发起一个 PR，在教程正文中保留作者及分工，并负责跟进审核和修改。

参与者即使独立撰写了某一章，也请交由负责人统一提交。已单独发起的共创教程 PR，维护者会说明原因并请提交人将内容交给负责人汇总，原 PR 可在交接后关闭。

### 需要每个人分别提交时

如果团队希望每位参与者都通过自己的账号提交成果，请在策划阶段就按**项目形式**组织工作。由团队确定项目目标、模块分工和各模块的交付内容，再由每位参与者分别发起 PR，按项目开发流程审核和合并。

例如，团队可以围绕一个可运行的示例项目，分别负责数据准备、核心功能、测试和使用说明。若最终成果仍是一篇分章撰写的共创教程，则沿用教程统一提交的方式。

## 二、署名与分工

多人协作成果应列出实际参与者和各自完成的工作。请使用本人同意公开的姓名、昵称或 GitHub 用户名，尊重选择不公开署名的意愿。

共创教程可在正文末尾按以下格式记录分工。同一部分由多人共同完成时，可并列署名。

| 参与者 | 具体工作 |
| --- | --- |
| 小林 | 撰写环境配置章节，验证安装步骤 |
| 小周、小陈 | 共同撰写示例讲解，整理示例代码 |
| 小许 | 统稿、校对并负责提交 |

## 三、PR 审核与沟通

- **审核标准。** 维护者会综合考虑改动是否符合项目方向、内容是否准确完整、署名是否符合实际分工，并检查相关代码或示例能否正常运行。
- **审核结果。** 提交 PR 不代表一定会合并。对于需要调整的内容，维护者会说明修改建议。对于不适合合并的 PR，维护者会说明关闭原因。
- **沟通方式。** 审核按项目维护计划进行。如有补充信息或时间限制，请在原 PR 中集中说明，避免反复留言或私信催促。

## 四、贡献者身份

项目根据实际工作和持续承担的职责区分以下角色。

| 角色 | 参与方式 |
| --- | --- |
| 一般贡献者 | 为项目提供代码、文档、教程、测试或其他实际贡献 |
| 长期贡献者 | 持续参与项目迭代、内容更新、问题排查或评审 |
| 核心维护者 | 持续承担项目规划、质量把关、合并决策或版本维护等职责 |

GitHub 自动展示的贡献者列表与项目内的角色分工分别记录。通过负责人统一提交的教程，作者及分工以教程中的署名记录为准。对外介绍项目经历时，请如实说明自己参与的部分和承担的职责。

---

## 参与贡献

欢迎修正错误、补充资料、改进讲义。小的修正可以直接提 PR，有想法也可以先在 [Discussions](https://github.com/Barca0412/Introduction-to-Quantitative-Finance/discussions) 交流。

[从 Fork 提交](#开发者共创) · [验证改动](#怎样验证改动) · [写一讲新讲义](#写一讲新讲义) · [推荐资源](#往资源清单里加项目)

## 仓库里有什么

| 目录 | 内容 |
|:-----|:-----|
| `docs/tutorials/` | 讲义，每一讲一个文件夹 |
| `docs/wiki/` | 知识库概念页 |
| `docs/library/` | 研报库（`papers.md`、`overseas.md`、`reports.md` 由脚本生成，不要手改） |
| `docs/arxiv/` | FinPaperRadar 论文雷达页面 |
| `docs/resources/` | 资源清单 |
| `资料/`、`论文/` | 研报、论文和代码原文件 |
| `data/registry/` | 资源清单的数据（YAML），站点资源页和 README 精选由它生成 |
| `.github/templates/tutorial/`、`.github/templates/wiki-page.md` | 讲义模板、知识库概念页模板 |
| `scripts/` | 论文雷达流水线（`arxiv_radar/`）和站点生成脚本（`site/`） |

本地预览：

```bash
npm install
npm run docs:dev
```

## 开发者共创

没有原仓库的写权限也可以提 PR。改错字可以直接在 GitHub 上编辑文件，按提示创建 Fork 和分支。改网站、数据源或脚本时，建议先搜一下现有的 [Issues](https://github.com/Barca0412/Introduction-to-Quantitative-Finance/issues) 和 [PR](https://github.com/Barca0412/Introduction-to-Quantitative-Finance/pulls)，避免重复开发。

### 从自己的 Fork 提交

1. [Fork 原仓库](https://github.com/Barca0412/Introduction-to-Quantitative-Finance/fork) 到个人账号。已有 Fork 可以先点 **Sync fork** 更新 `main`。
2. 把下面的 `YOUR_NAME` 换成自己的 GitHub 用户名，分支名按改动取。站点部署使用 Node.js 20。

```bash
git clone https://github.com/YOUR_NAME/Introduction-to-Quantitative-Finance.git
cd Introduction-to-Quantitative-Finance
git switch -c fix/paper-link
npm ci
npm run docs:dev
```

3. 修改后按下表验证。用 `git status` 检查文件，`git add` 只暂存相关改动，再运行 `git diff --cached --check`、`git commit` 和 `git push -u origin HEAD`。
4. 在 GitHub 点 **Compare & pull request**。目标选 `Barca0412/Introduction-to-Quantitative-Finance` 的 `main`，来源选个人 Fork 的开发分支。找不到入口时可以[跨 Fork 比较](https://docs.github.com/en/pull-requests/how-tos/create-pull-requests/creating-a-pull-request-from-a-fork)。
5. 写明读者遇到的问题、改动和复现步骤，列出实际跑过的检查和未验证的部分。收到意见后继续推送到同一分支，PR 会自动更新。由维护者审核、合并后再部署。

### 怎样验证改动

| 改动 | 提交前检查 |
|:-----|:-----|
| 站点页面、组件或生成脚本 | `npm run test:site` 和 `npm run docs:build`。涉及界面时检查中英文页面和手机宽度，附访问路径或截图。 |
| 资源清单 | `npm run registry:check`，具体字段见下文。 |
| 论文雷达采集 | 说明来源、筛选规则、去重依据和请求失败后的处理。用固定样本测试，列出一条可核对的原文链接。 |

例如，修改 NBER 解析时，可以在 Python 3.11 虚拟环境里运行以下命令，无需模型密钥。

```bash
python -m pip install -r scripts/arxiv_radar/requirements.txt
python -m unittest scripts.arxiv_radar.tests.test_nber
```

雷达数据在部署时生成，新克隆的仓库可能看不到论文。请勿提交 `.env`、密钥、本地缓存或 `docs/public/arxiv-data/` 下的生成文件。

## 写一讲新讲义

[多人撰写同一讲](#多人共创的教程)时，请先确定教程负责人。负责人在正文中保留作者与分工，核对署名后统一提交。

1. 把 `.github/templates/tutorial/` 整个复制到 `docs/tutorials/<两位编号>-<英文短名>/`，例如 `docs/tutorials/01-factor-ic-test/`。
2. 改 `index.md` 开头的字段：标题、80–120 字的描述、难度、时长、前置知识、数据来源、署名、授权，以及用到的知识库页面和研报。
3. 正文按模板的八节写：要解决的问题、你会做出什么、数据与环境、分步实现、结果与解读、常见的坑、延伸阅读、练习。
4. 完整代码放 `code/`，要能在全新环境里从头跑通；只能用读者免费拿得到的数据，必要时在 `data/sample/` 放小样本。
5. 写完、审完后，删掉开头的 `draft: true`，讲义就会出现在讲义列表里。

几条硬规则：

- "常见的坑"一节至少检查前视偏差、幸存者偏差和交易成本。
- 不放课程作业的标准答案；作业相关内容晚于课程进度发布。
- 结论只写数据支持的部分，不写收益承诺，不构成投资建议。
- 图片用自己画的，或许可证允许转载的（例如 CC BY）。

## 往资源清单里加项目

资源清单由 `data/registry/` 里的 YAML 生成，站点页面和 README 精选都不要手改。字段和命令见 [data/registry/README.md](../data/registry/README.md)。

两种方式都可以：

- **提 issue**：用"推荐一个资源"模板填写，维护者整理后加入。
- **直接提 PR**：在 `data/registry/items/<页面>.yaml` 里新增一条，`reviewed` 留空，运行 `npm run registry:check` 通过后提交。

我们希望清单里的每一项都值得推荐，提交时请写清：

- 一句话说明它解决什么问题、适合谁（`why_zh`，60 字以内，自己写，不要照搬别处的描述）；
- 它和清单里已有的同类项目有什么不同；
- 项目仍在维护（近一年有更新）。

**商业产品和自荐**：可以推荐，但必须在 PR 或 issue 里说明你和项目的关系，收费产品要标明 `pricing`。纯广告或和量化研究关系不大的会被婉拒。

维护者会在 **7 天内** 首次回复每个 PR 和 issue。

## AtomGit 镜像

仓库在 AtomGit 上有一份镜像（[Barca12345/Introduction-to-Quantitative-Finance](https://atomgit.com/Barca12345/Introduction-to-Quantitative-Finance)），由 GitHub Actions 自动把 GitHub 的 `main` 推过去。请在 GitHub 上提交修改；直接在 AtomGit `main` 上的提交会在下一次同步时被覆盖。

## 研报库

`资料/` 和 `论文/` 下的文件不要改名、不要移动，站点目录和外部链接都依赖这些路径。新增文件放进对应的系列或主题目录即可，目录页会在下次构建时自动更新。

## 添加一种新语言

README 已经支持多种语言：中文是仓库首页的 `README.md`，其他语言放在 `.github/i18n/README.<语言代码>.md`。每份 README 顶部的语言切换行、论文雷达状态块和三张图，都由每日任务（`scripts/arxiv_radar/update_readme.mjs`）自动更新。加一种语言（以日语 `ja` 为例）要做四件事：

1. 在 `update_readme.mjs` 的 `README_LANGS` 里加一项：`{ code: 'ja', label: '日本語', file: '.github/i18n/README.ja.md', assets: '.github/assets/ja' }`。
2. 在 `scripts/arxiv_radar/readme_svg.mjs` 的 `STRINGS` 里加 `ja`：横幅、快照卡、流程图上的文字。不加的话，图上的文字会用英文。
3. 在 `update_readme.mjs` 的 `SUMMARY` 里加 `ja`：快照卡下面那段说明。不加的话也用英文。
4. 照着英文版翻译出 `.github/i18n/README.ja.md`。文件里要保留 `<!-- LANG_SWITCH:START -->`/`END` 和 `<!-- ARXIV_RADAR_STATUS:START -->`/`END` 两对标记，标记中间留空即可，运行一次 `npm run arxiv:readme`（需要先有 `data/stats.json`）就会填上。

所有 README 的语言切换行会自动加上新语言，不用逐个改。

### 网站加一种语言

网站 quant.hfthnu.com 的中文在根路径（`/arxiv/`），其他语言放在各自的目录下（英文是 `/en/arxiv/`）。顶栏的语言按钮会跳到当前页面的另一种语言版本；那种语言没有这一页时，跳到它的首页。还是以日语 `ja` 为例：

1. 在 `docs/.vitepress/locales.mjs` 的 `LOCALES` 里加一项，比如 `{ code: 'ja', prefix: 'ja', lang: 'ja', label: '日本語', short: '日本語', og: 'ja_JP', dir: 'ltr', regions: ['JP'] }`。语言超过两种时，顶栏按钮会自动变成下拉菜单。`regions` 写哪些国家或地区的读者第一次访问时看这种语言；服务器上的 IP 地址表也要带上这些地区，见 `scripts/site/geo/README.md`。
2. 在 `docs/.vitepress/theme/i18n/messages/` 下的每个文件里加 `ja: { ... }`，照着 `en` 逐条翻译界面文字。没翻译的条目会先用英文；`npm run test:site` 会列出缺了哪些。
3. 在 `docs/.vitepress/config.ts` 的 `TEXT` 里加 `ja`：侧栏、搜索框和 VitePress 自带按钮的文字。
4. 照着 `docs/en/` 在 `docs/ja/` 下写页面，路径和中文页面一一对应。正文里的站内链接要写成 `/ja/...`。研报和论文目录由 `scripts/site/gen_library.mjs` 生成，在它的语言表里加一项即可。
5. 论文雷达的英文摘要来自 `scripts/arxiv_radar/enrich_en.py`；其他语言目前显示英文摘要，要加自己的摘要需要另外扩展流水线。

`hreflang`、站点地图里的多语言对应关系，都会按实际存在的页面自动生成。

读者第一次访问时，网站按 IP 所在地区选择语言，之后只听读者自己的选择，见 `scripts/site/geo/README.md`。
