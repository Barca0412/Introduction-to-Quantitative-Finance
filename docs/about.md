---
layout: page
sidebar: false
title: 关于与引用
description: 平台的定位与内容范围、内容署名与授权方式、本项目及 FinPaperRadar 数据集的引用格式，以及合作与联系方式。
---

<SiteArticle>

**AI+金融开放平台**是 Agent 时代的金融数据基础设施，面向人工智能与金融的交叉领域，覆盖全球学术界与业界，持续收录并整理该领域的学术成果、行业研究、市场动态与监管政策，供从业者、研究人员、学生和 AI Agent 检索、阅读与调用。

**愿景**：致力于成为 AI × 金融领域的开放研究基础设施，让人类研究者和 AI Agent 都能够发现、理解、验证已有研究，并拓展研究前沿。

平台内容分为六个部分：

- **研究**：AI × 金融论文、金融学与经济学期刊论文、金融学会议论文和学者名录，以及国内卖方投研报告和海外机构研究。
- **资本与产业**：AI × 金融公司的融资、并购、上市与专项基金，以及该领域的机构、研究团队和应用。
- **资讯**：每日要闻、监管原文与时间线，以及会议征稿和竞赛的截止日期。
- **全景图**：以图表呈现研究路线的演进、人工智能在金融业务中的分布，以及论文之间的关系。
- **开源与数据**：开源项目、教程与方法笔记，以及可下载的 FinPaperRadar 论文数据集。
- **Agent 接入**：通过 MCP 接入一次，Claude、ChatGPT 等 AI 工具即可直接查询论文、卖方投研报告目录、资讯与会议报告，每条附原文链接。

论文与资讯每日更新。论文的分类与概括、资讯的摘要由大语言模型生成，并附原文链接，引用时请以原文为准。

本站曾用名「AI+金融与量化研究资源站」「量化研究入门与AI+金融」，2026 年 12 月改用现名。

## 内容署名

不同内容的作者不同：有的出自个人，有的出自协会，有的来自课程团队。每一讲在开头注明署名；没有单独注明的页面由项目维护者整理。

## 授权

- 代码：[MIT](https://github.com/Barca0412/Introduction-to-Quantitative-Finance/blob/main/LICENSE)。
- 知识库页面和资源点评（本项目自己撰写的文字）：[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/deed.zh-hans)。转载、改编、用于课程或商业用途都可以，注明来自"AI+金融开放平台"并附上原页面链接即可。
- 讲义：每一讲在开头注明授权方式。
- FinPaperRadar 数据集：我们生成的标签、中文摘要、评分和向量按 CC BY 4.0 授权；arXiv 元数据本身是 CC0。
- 研报和论文：版权归原作者和原机构所有，本项目只做学习研究用的索引。

## 如何引用

引用本项目：

```bibtex
@misc{introduction_to_quantitative_finance,
  title        = {AI+金融开放平台 (Introduction to Quantitative Finance)},
  author       = {{湖南大学金融科技协会 Quant Group}},
  howpublished = {\url{https://github.com/Barca0412/Introduction-to-Quantitative-Finance}},
  note         = {GitHub repository}
}
```

引用 FinPaperRadar 数据集：

```bibtex
@misc{finpaperradar,
  title        = {FinPaperRadar: AI × Finance Paper Radar},
  author       = {{湖南大学金融科技协会 Quant Group}},
  howpublished = {\url{https://huggingface.co/datasets/Barca21412/FinPaperRadar}},
  note         = {Hugging Face dataset}
}
```

## 合作与联系

欢迎交流讲义内容、数据集使用、课程合作或研究合作。

- Email：qgh124430@hnu.edu.cn / guohaoqi@u.nus.edu
- 微信：qgh985695077
- [湖南大学金融科技协会介绍](https://www.guohaoqi.cn/hft-association)
- 问题和建议：[GitHub Discussions](https://github.com/Barca0412/Introduction-to-Quantitative-Finance/discussions)

## 访问统计

为了了解哪些内容对读者有用，本站使用我们自己部署的开源统计工具 [Umami](https://umami.is/) 记录访问情况，比如页面浏览量、来源网站、停留时间，以及打开 PDF、点击代码链接这类操作。在站内 PDF 阅读器里，还会记录 PDF 加载用了多久、读到全文的四分之一、一半、四分之三或末页，以及阅读时长达到 30 秒、2 分钟、5 分钟、10 分钟这几个档位，每个档位只记一次，不记录逐页翻看的细节。

- 不使用 cookie，也不跨站追踪；
- 不收集姓名、邮箱等个人信息；
- 不记录你在论文雷达里搜索的内容，只记录"搜索过一次"；
- 用 AI 工具通过 MCP 或网址接口查询本站数据时记录什么、不记录什么、怎么关闭，逐项写在 [Agent 接入页](/agent/)。装在你自己电脑上的版本不记录也不上传你的问题；
- 数据保存在协会自己的服务器上，只用来改进内容，不提供给任何第三方。

首页显示的"此刻多少人在看、多少 agent 在读"和累计数，是服务器每分钟算一次的总数：

- 人数来自 Umami，"此刻"指最近 5 分钟内有活动的访客。已经识别出的 AI 爬虫（比如用真浏览器抓网页的 ExaSearchBot）不计入。
- agent 指 AI 爬虫和 AI 助手，数据来自网站服务器的访问日志，只统计在请求里自报身份的，比如 GPTBot、ClaudeBot、ChatGPT-User、PerplexityBot。伪装成普通浏览器的 agent 识别不出来，会被算成人。Google、Bing、百度这类普通搜索引擎不算 agent。
- 公开的只有这几个总数和"来过哪些 agent"，不公开任何访客的信息。

## 周报订阅与隐私

右上角的"一键订阅"用来订阅每周的全球 AI × 金融资讯。

- 订阅时只收集你填的邮箱、你选的关心方向（可以不选）、你想用哪种语言接收周报（中文或英文），以及你是在中文站还是英文站订阅的。不收集姓名、手机号等其他信息。
- 邮箱只用来发周报和订阅确认信，不会提供给任何第三方，也不会用来发广告。
- 订阅要先点确认信里的链接才生效，这样别人没法用你的邮箱替你订阅。
- 每封周报底部都有退订链接，点一下就退订，不用登录。
- 周报里的要闻和论文链接会先经过本站再跳到原文，我们由此记下你的订阅邮箱点了哪些链接、什么时候点的，用来了解读者关心什么、改进选题。不记录看了多久。退订时这些记录一并删除。
- 周报末尾有"反馈与建议"按钮。你在那个页面写的内容，会和你的订阅邮箱一起保存，并发到协会内部的飞书群，用来改进周报和回复你，不对外公开。
- 数据保存在协会自己的服务器上。新订阅和退订会同步通知到协会内部的飞书群，用来管理订阅名单，不对外公开。
- 想彻底删除你的记录，到"投稿与联系"告诉我们即可。

本项目用于教育与研究，不构成投资建议。

</SiteArticle>
