"""Write the Chinese (and English) lines for each journal paper.

    python -m scripts.journals.describe [--limit 800]      (needs LLM_API_KEY)

The model reads the journal, the title and the abstract, and returns:
  - overseas papers: a professional Chinese title and one or two Chinese sentences on what the
    paper finds (not the whole abstract), plus one English sentence for the English pages;
  - Chinese papers: one or two Chinese sentences on what the paper finds, plus an English title and
    one English sentence;
  - journals marked finance: true (Management Science) keep only finance and economics papers;
    finance: strict (economics journals, Journal of Econometrics) keep only papers with a finance question;
  - ai: whether the paper uses or studies AI (machine learning, LLMs, text analysis …), shown as a tag.
Terms follow the glossary of scripts/overseas/describe.py. Every number must appear in the title or
abstract, else the answer goes back once. A paper that is kept keeps its abstract: the paper page shows
it under these lines (scripts/journals/abstracts.py). A paper that is dropped loses it.
"""

from __future__ import annotations

import argparse
import asyncio
import sys
from typing import Any, Dict, List, Optional

from scripts.news.enrich import numbers, source_number_set
from scripts.overseas.describe import GLOSSARY, DescribeError, parse_answer

from . import collect

CONCURRENCY = 8
TITLE_MAX = 50
ZH_MAX = 110
EN_MAX = 260

SYSTEM = """You are a professional translator of finance and economics research. You index new papers
from top finance journals for Chinese readers who study quantitative finance. Answer with one JSON
object and nothing else."""


def prompt(item: Dict[str, Any], journal: Dict[str, Any]) -> str:
    domestic = journal["group"] == "domestic"
    if journal.get("finance") == "strict":
        keep_rule = ("keep: true only when the paper asks a finance question: asset prices and returns, banks and credit, "
                     "corporate finance, household finance, financial markets and intermediaries, monetary policy and "
                     "financial stability, or econometric methods for financial data; false for other economics.")
    elif journal.get("finance"):
        keep_rule = ("keep: true only for papers on finance, financial economics, accounting or economics; false for "
                     "operations, marketing, information systems or organization papers without a finance question.")
    else:
        keep_rule = "keep: always true."
    if domestic:
        fields = f"""  "keep": {'true or false' if journal.get('finance') else 'true'},
  "ai": true or false,
  "zh": "one or two Chinese sentences, at most {ZH_MAX} characters: what the paper studies and finds",
  "title_en": "the title in English",
  "en": "one English sentence, at most 35 words: what the paper studies and finds\""""
    else:
        fields = f"""  "keep": true or false,
  "ai": true or false,
  "title_zh": "the title in Chinese, at most {TITLE_MAX} characters",
  "zh": "one or two Chinese sentences, at most {ZH_MAX} characters: what the paper studies and finds",
  "en": "one English sentence, at most 35 words: what the paper studies and finds\""""
    return f"""Journal: {journal['name_en']}
Title: {item['title']}
Abstract: {item.get('abstract') or '(none)'}

Return:
{{
{fields}
}}

{keep_rule}
ai: true when the paper uses or studies AI: machine learning, deep learning, neural networks,
large language models, text analysis or NLP, alternative data processed by such methods, or the
economics of AI. false for papers that only use standard econometrics.
title_zh: a professional Chinese translation, as a Chinese finance journal would title it: accurate,
natural, no word-for-word calques; keep names of models, indexes and datasets in English; a question
stays a question.
zh: the paper's question and main finding in plain Chinese (先说研究什么，再说发现什么). No 本文/该文/作者,
no slogans, do not copy the abstract sentence by sentence. With no abstract, one sentence on what the
title says, adding nothing.
Use these terms: {GLOSSARY}
Use only numbers that appear in the title or the abstract."""


def validate(raw: Any, item: Dict[str, Any], journal: Dict[str, Any]) -> Dict[str, Any]:
    if not isinstance(raw, dict):
        raise DescribeError("the answer is not a JSON object")
    keep = raw.get("keep", True)
    if not isinstance(keep, bool):
        raise DescribeError("keep must be true or false")
    if not keep and journal.get("finance"):
        return {"keep": False}
    domestic = journal["group"] == "domestic"
    zh, en = str(raw.get("zh") or "").strip(), str(raw.get("en") or "").strip()
    title_zh = "" if domestic else str(raw.get("title_zh") or "").strip()
    title_en = str(raw.get("title_en") or "").strip() if domestic else ""
    if not zh or not en or (not domestic and not title_zh) or (domestic and not title_en):
        raise DescribeError("title_zh (or title_en for Chinese papers), zh and en are required")
    if len(title_zh) > TITLE_MAX + 10:
        raise DescribeError(f"title_zh is {len(title_zh)} characters; at most {TITLE_MAX}")
    if len(zh) > ZH_MAX + 15:
        raise DescribeError(f"zh is {len(zh)} characters; at most {ZH_MAX}")
    if len(en) > EN_MAX or len(title_en) > 300:
        raise DescribeError("en is too long; keep it under 35 words")
    allowed = source_number_set(f"{item['title']} {item.get('abstract', '')}")
    extra = sorted({n for n in numbers(title_zh) + numbers(zh) + numbers(en) + numbers(title_en) if n not in allowed})
    if extra:
        raise DescribeError(f"numbers not in the title or abstract: {', '.join(extra)}")
    ai = raw.get("ai")
    if not isinstance(ai, bool):
        raise DescribeError("ai must be true or false")
    out = {"keep": True, "ai": ai, "zh": zh, "en": en}
    if title_zh:
        out["title_zh"] = title_zh
    if title_en:
        out["title_en"] = title_en
    return out


def needs_describe(item: Dict[str, Any]) -> bool:
    return "keep" not in item and (item.get("tries") or 0) < 3


async def describe_one(client, item: Dict[str, Any], journal: Dict[str, Any], model: str) -> None:
    hint, error = "", ""
    for _ in range(2):
        messages = [{"role": "system", "content": SYSTEM}, {"role": "user", "content": prompt(item, journal) + hint}]
        try:
            item.update(validate(parse_answer(await client.call_llm(messages)), item, journal))
            item["by"] = model
            item.pop("tries", None)
            item.pop("error", None)
            if not item.get("keep"):
                item.pop("abstract", None)  # a dropped paper is not shown: its abstract is not kept
            return
        except DescribeError as exc:
            hint, error = f"\n\nYour previous answer was rejected: {exc}. Fix it.", str(exc)
        except Exception as exc:  # network, or the API refusing everyone (an unpaid account): not this paper's fault
            item["error"] = f"{type(exc).__name__}: {exc}"[:300]
            return
    item["tries"] = (item.get("tries") or 0) + 1
    item["error"] = error[:300]


async def run(items: List[Dict[str, Any]], journals: Dict[str, Dict[str, Any]]) -> None:
    from scripts.arxiv_radar.config import LLM_API_KEY, MODEL_NAME
    from scripts.arxiv_radar.llm_processor import LLMClient

    if not LLM_API_KEY:
        raise SystemExit("LLM_API_KEY is not set (put it in .env or the environment).")
    async with LLMClient(LLM_API_KEY, CONCURRENCY) as client:
        await asyncio.gather(*(describe_one(client, it, journals[it["src"]], MODEL_NAME) for it in items))


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--limit", type=int, default=800, help="at most this many papers per run (newest first)")
    args = parser.parse_args(argv)
    journals = {j["id"]: j for j in collect.load_sources()}
    store = collect.load_store()
    todo = [it for it in store["items"] if it["src"] in journals and needs_describe(it)][: args.limit]
    if todo:
        asyncio.run(run(todo, journals))
    collect.save_store(store)
    kept = sum(1 for it in todo if it.get("keep"))
    dropped = sum(1 for it in todo if it.get("keep") is False)
    failed = sum(1 for it in todo if "keep" not in it)
    left = sum(1 for it in store["items"] if needs_describe(it))
    print(f"described {len(todo)}: kept {kept}, dropped {dropped}, failed {failed}; {left} still to do")
    return 0


if __name__ == "__main__":
    sys.exit(main())
