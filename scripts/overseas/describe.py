"""Describe each collected article: keep it or not, its type, a professional Chinese translation of
its title and description, and one line in English.

    python -m scripts.overseas.describe [--limit 300]      (needs LLM_API_KEY)

The model reads only the institution, the title and the site's own short description; it never
sees the article body. Finance terms follow one glossary (GLOSSARY), so a term reads the same in
every entry. Every number in a line must appear in that title or description, else the
answer goes back once with the reason. Items the model drops (product pages, fund promotions,
firm news, events, basic investor education) stay in the data with keep=false and are not shown.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import re
import sys
from typing import Any, Dict, List, Optional, Tuple

from scripts.news.enrich import numbers, source_number_set

from . import collect

KINDS = ("paper", "whitepaper", "memo", "outlook")
CONCURRENCY = 6
ZH_MAX = 90
TITLE_MAX = 40
EN_MAX = 220

SYSTEM = """You are a professional financial translator and you index the free research that overseas asset managers, hedge funds and banks publish
on their own websites, for Chinese readers who study quantitative finance and investing.
You see only an article's institution, title and the site's short description. Answer with one
JSON object and nothing else."""


# Terms translated the way Chinese asset managers and sell-side researchers write them, so the
# same English term reads the same in every entry.
GLOSSARY = """factor 因子; momentum 动量; value 价值; quality 质量; low volatility 低波动; carry 套息;
trend following 趋势跟踪; risk parity 风险平价; drawdown 回撤; tail risk 尾部风险; alpha / beta 保留英文;
systematic 量化/系统化; long-short 多空; market neutral 市场中性; tax-aware 税收优化;
direct indexing 直接指数化; asset allocation 资产配置; portfolio construction 组合构建;
equities 股票; fixed income 固定收益; credit 信用; credit spread 信用利差; high yield 高收益债;
investment grade 投资级; duration 久期; yield curve 收益率曲线; Treasuries 美国国债;
private credit 私募信贷; private equity 私募股权; private markets 私募市场; alternatives 另类投资;
liquid alternatives 流动性另类投资; hedge fund 对冲基金; emerging markets 新兴市场;
developed markets 发达市场; preferreds / preferred securities 优先股; ETF 保留英文;
liquidity 流动性; volatility 波动率; implied volatility 隐含波动率; inflation 通胀;
the Fed 美联储; ECB 欧洲央行; BoJ 日本央行; hawkish / dovish 鹰派 / 鸽派; rate cut / hike 降息 / 加息;
soft landing 软着陆; recession 衰退; outlook 展望; tariffs 关税; fiscal 财政; monetary 货币;
LLM 大语言模型; AI 保留英文; machine learning 机器学习; deep learning 深度学习; backtest 回测"""


def prompt(item: Dict[str, Any], name: str) -> str:
    return f"""Institution: {name}
Title: {item['title']}
Description: {item.get('summary') or '(none)'}

Return:
{{
  "keep": true or false,
  "kind": "paper" | "whitepaper" | "memo" | "outlook",
  "title_zh": "the title in Chinese",
  "zh": "the description in Chinese",
  "en": "one plain English sentence"
}}

keep: true for research or analysis a professional investor or quant researcher would read:
papers, white papers, studies of markets, factors, asset classes, portfolio construction, risk,
macro or AI in investing, and market outlooks. false for product or fund pages, firm news,
hiring, events and webinars without content, podcast pages, and basic investor education
(what is an ETF, how to open an account).

kind: paper = journal article or working paper; whitepaper = research report or in-depth study;
memo = commentary, memo, blog post or opinion; outlook = market or economic outlook, regular
market commentary, asset allocation views.

title_zh: a professional Chinese translation of the title, as a Chinese asset manager's research
team would title it: accurate, natural Chinese, no word-for-word calques, at most {TITLE_MAX}
characters. Keep the names of institutions, funds, indexes, models and people in English. A
question stays a question. Do not add anything the title does not say.
zh: a faithful, professional Chinese translation of the description, at most {ZH_MAX} characters;
if it is longer, translate its main point. If there is no description, one sentence on what the
title says, adding nothing. No 本文/该文, no slogans.
en: at most 35 words: what the piece studies or argues.
Use these terms: {GLOSSARY}
Use only numbers that appear in the title or the description. If keep is false, title_zh, zh and
en may be empty."""


class DescribeError(ValueError):
    pass


def parse_answer(reply: str) -> Any:
    try:
        return json.loads(reply)
    except json.JSONDecodeError:
        m = re.search(r"\{.*\}", reply, re.S)
        if not m:
            raise DescribeError("no JSON object in the answer")
        return json.loads(m.group(0))


def validate(raw: Any, item: Dict[str, Any]) -> Dict[str, Any]:
    if not isinstance(raw, dict):
        raise DescribeError("the answer is not a JSON object")
    keep = raw.get("keep")
    if not isinstance(keep, bool):
        raise DescribeError("keep must be true or false")
    if not keep:
        return {"keep": False}
    kind = raw.get("kind")
    if kind not in KINDS:
        raise DescribeError(f"kind must be one of {', '.join(KINDS)}")
    title_zh = str(raw.get("title_zh") or "").strip()
    zh, en = str(raw.get("zh") or "").strip(), str(raw.get("en") or "").strip()
    if not title_zh or not zh or not en:
        raise DescribeError("title_zh, zh and en are required when keep is true")
    if len(title_zh) > TITLE_MAX + 10:
        raise DescribeError(f"title_zh is {len(title_zh)} characters; at most {TITLE_MAX}")
    if len(zh) > ZH_MAX + 10:
        raise DescribeError(f"zh is {len(zh)} characters; at most {ZH_MAX}")
    if len(en) > EN_MAX:
        raise DescribeError(f"en is {len(en)} characters; keep it under 35 words")
    allowed = source_number_set(f"{item['title']} {item.get('summary', '')}")
    extra = sorted({n for n in numbers(title_zh) + numbers(zh) + numbers(en) if n not in allowed})
    if extra:
        raise DescribeError(f"numbers not in the title or description: {', '.join(extra)}")
    return {"keep": True, "kind": kind, "title_zh": title_zh, "zh": zh, "en": en}


def needs_describe(item: Dict[str, Any]) -> bool:
    return "keep" not in item and (item.get("tries") or 0) < 3


async def describe_one(client, item: Dict[str, Any], name: str, model: str) -> None:
    hint, error = "", ""
    for _ in range(2):
        messages = [{"role": "system", "content": SYSTEM}, {"role": "user", "content": prompt(item, name) + hint}]
        try:
            item.update(validate(parse_answer(await client.call_llm(messages)), item))
            item["by"] = model
            item.pop("tries", None)
            return
        except DescribeError as exc:
            hint, error = f"\n\nYour previous answer was rejected: {exc}. Fix it.", str(exc)
        except Exception as exc:  # network etc.: try again next run
            error = f"{type(exc).__name__}: {exc}"
            break
    item["tries"] = (item.get("tries") or 0) + 1
    item["error"] = error[:300]


async def run(items: List[Dict[str, Any]], names: Dict[str, str]) -> None:
    from scripts.arxiv_radar.config import LLM_API_KEY, MODEL_NAME
    from scripts.arxiv_radar.llm_processor import LLMClient

    if not LLM_API_KEY:
        raise SystemExit("LLM_API_KEY is not set (put it in .env or the environment).")
    async with LLMClient(LLM_API_KEY, CONCURRENCY) as client:
        await asyncio.gather(*(describe_one(client, it, names.get(it["src"], it["src"]), MODEL_NAME) for it in items))


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--limit", type=int, default=300, help="at most this many model calls per run")
    args = parser.parse_args(argv)
    names = {s["id"]: s["name_en"] for s in collect.load_sources()}
    store = collect.load_store()
    todo = [it for it in store["items"] if needs_describe(it)][: args.limit]
    if todo:
        asyncio.run(run(todo, names))
    collect.save_store(store)
    kept = sum(1 for it in todo if it.get("keep"))
    dropped = sum(1 for it in todo if it.get("keep") is False)
    failed = sum(1 for it in todo if "keep" not in it)
    print(f"described {len(todo)}: kept {kept}, dropped {dropped}, failed {failed}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
