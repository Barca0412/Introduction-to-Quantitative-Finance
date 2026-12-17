# 论文实验条件

两篇论文的结果能不能放在一起比，要先看它们的实验条件：用的哪个市场、哪个股票池、什么频率的数据、训练和测试各是哪几年、和谁比、算没算交易成本。摘要里通常不写这些，要读正文。这个目录放的就是从正文里读出来的实验条件，供 `compare_papers` 工具和专题页使用。

现在这里还没有数据。第一批计划做「用大模型挖掘因子」方向，抽样人工核对通过后再放进来。

## 三条规则

1. **论文没写的，填 `null`。** 不推测，不用常识补。读的人看到 `null` 就知道是"论文未说明"。
2. **每个填了的字段都要写出处**：页码、章节或表格编号，至少一项。没有出处的值不收。
3. **每一批都要写清楚谁提取的、人工核对了多少。** 没有人核对过就写 `not reviewed by a person`，工具会把这句话原样告诉使用者。

`scripts/site/experiments.mjs` 在网站构建时检查这三条，不符合就构建失败。

## 文件格式

一批一个 JSON 文件，文件名随意（建议 `方向-年月.json`）。

```json
{
  "batch": "llm-factor-mining-2027-01",
  "extracted_by": "提取用的模型名，或者人名",
  "review": "20 篇里人工核对了 6 篇，改了 2 处，核对人和日期",
  "papers": [
    {
      "id": "2612.10760",
      "source": "https://arxiv.org/abs/2612.10760v2",
      "code_status": "stated_by_authors",
      "fields": {
        "task": { "value": "公式化 alpha 因子挖掘", "where": { "section": "1" } },
        "markets": { "value": ["a-share"], "where": { "section": "4.1" } },
        "universe": { "value": "沪深 300 成分股", "where": { "page": 6, "section": "4.1" } },
        "frequency": { "value": "日频", "where": { "page": 6 } },
        "period_train": { "value": "2010-01 至 2018-12", "where": { "page": 6, "table": "Table 1" } },
        "period_validation": null,
        "period_test": { "value": "2020-01 至 2023-12", "where": { "page": 6, "table": "Table 1" } },
        "data_sources": null,
        "baselines": { "value": ["gplearn", "AlphaGen"], "where": { "table": "Table 2" } },
        "metrics": { "value": ["IC", "RankIC", "年化收益"], "where": { "table": "Table 2" } },
        "transaction_costs": null,
        "out_of_sample": { "value": "测试期在训练期之后，未做滚动检验", "where": { "section": "4.1" } }
      }
    }
  ]
}
```

上面这个例子是为了说明格式编的，不是那篇论文的真实内容。

## 字段

| 字段 | 填什么 |
|---|---|
| `task` | 研究任务，用论文自己的说法 |
| `markets` | 研究市场（列表） |
| `universe` | 股票池或资产范围 |
| `frequency` | 数据频率 |
| `period_train` / `period_validation` / `period_test` | 训练期、验证期、测试期 |
| `data_sources` | 数据来源（列表） |
| `baselines` | 对比基线（列表） |
| `metrics` | 评价指标（列表） |
| `transaction_costs` | 回测里的交易成本假设；论文明说不考虑成本也算一种说明 |
| `out_of_sample` | 样本外检验怎么做的；论文明说没做也算一种说明 |

`code_status` 四选一：`none`（没有代码）、`stated_by_authors`（作者写了链接或声明，没人核实）、`link_confirmed`（有人打开确认过链接有效）、`run_verified`（有人实际跑通）。

论文是预印本、已录用还是已发表，不在这里填，沿用论文雷达已有的状态。

## 怎么做一批

1. 列出还没做的论文：`node scripts/site/experiments.mjs candidates --task signal-mining --method llm,llm-agent`
2. 逐篇读正文，按上面的格式填。
3. 抽样人工核对，把核对情况写进 `review`。
4. `node scripts/site/experiments.mjs check`，通过后提交。
