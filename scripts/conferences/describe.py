"""Chinese lines and tags for each conference paper.

    python -m scripts.conferences.describe [--limit 1500]      (needs LLM_API_KEY)

The model reads the conference, the session, the title and the abstract, and returns a professional
Chinese title, one or two Chinese sentences on what the paper finds, one English sentence, and the
tags the dashboard counts:
  domains  one or two finance areas, from the paper radar's taxonomy (vocab/taxonomy.yaml finance_domains),
           so the radar and the conferences are counted the same way;
  methods  how the paper works: empirical, theory, structural, ml, text, experiment, survey;
  ai       whether it uses or studies AI (machine learning, LLMs, text analysis …).
Numbers must appear in the title or abstract. After a good answer the abstract is deleted.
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
METHODS = ("empirical", "theory", "structural", "ml", "text", "experiment", "survey")

SYSTEM = """You are a professional translator of finance research and you index the papers presented at
top finance conferences for Chinese readers who study finance. Answer with one JSON object and nothing
else."""


def domains() -> List[Dict[str, str]]:
    """The paper radar's finance areas (scripts/arxiv_radar/vocab/taxonomy.yaml)."""
    from scripts.arxiv_radar.enrich import taxonomy
    return [{"id": d["id"], "zh": d.get("zh", d["id"]), "en": d.get("en", d["id"])} for d in taxonomy()["finance_domains"]]


def prompt(item: Dict[str, Any], conf_name: str, domain_list: List[Dict[str, str]]) -> str:
    areas = "; ".join(f"{d['id']} = {d['en']}" for d in domain_list)
    return f"""Conference: {conf_name} {item['year']}
Session: {item.get('session') or '(none)'}
Title: {item['title']}
Abstract: {item.get('abstract') or '(none)'}

Return:
{{
  "title_zh": "the title in Chinese, at most {TITLE_MAX} characters",
  "zh": "one or two Chinese sentences, at most {ZH_MAX} characters: what the paper studies and finds",
  "en": "one English sentence, at most 35 words: what the paper studies and finds",
  "domains": ["one or two area ids"],
  "methods": ["one to three method ids"],
  "ai": true or false
}}

title_zh: a professional Chinese translation, as a Chinese finance journal would title it: accurate,
natural, no word-for-word calques; keep names of models, indexes and datasets in English; a question
stays a question.
zh: the paper's question and main finding in plain Chinese (先说研究什么，再说发现什么). No 本文/该文/作者,
no slogans, do not copy the abstract sentence by sentence. With no abstract, one sentence on what the
title says, adding nothing.
domains: from {areas}. Use "general" only when no other fits.
methods: empirical = data analysis, causal identification; theory = a model solved on paper;
structural = a model estimated on data; ml = machine learning or deep learning; text = text analysis,
NLP or large language models; experiment = lab or field experiment; survey = survey data.
ai: true when the paper uses or studies AI (machine learning, deep learning, LLMs, text analysis or
NLP) or the economics of AI; false otherwise.
Use these terms: {GLOSSARY}
Use only numbers that appear in the title or the abstract."""


def validate(raw: Any, item: Dict[str, Any], domain_ids: set) -> Dict[str, Any]:
    if not isinstance(raw, dict):
        raise DescribeError("the answer is not a JSON object")
    title_zh, zh, en = (str(raw.get(k) or "").strip() for k in ("title_zh", "zh", "en"))
    if not title_zh or not zh or not en:
        raise DescribeError("title_zh, zh and en are required")
    if len(title_zh) > TITLE_MAX + 10 or len(zh) > ZH_MAX + 15 or len(en) > EN_MAX:
        raise DescribeError("a line is too long")
    picked = [d for d in raw.get("domains") or [] if d in domain_ids][:2]
    methods = [m for m in raw.get("methods") or [] if m in METHODS][:3]
    if not picked or not methods:
        raise DescribeError(f"domains must come from {sorted(domain_ids)} and methods from {METHODS}")
    if not isinstance(raw.get("ai"), bool):
        raise DescribeError("ai must be true or false")
    allowed = source_number_set(f"{item['title']} {item.get('abstract', '')}")
    extra = sorted({n for n in numbers(title_zh) + numbers(zh) + numbers(en) if n not in allowed})
    if extra:
        raise DescribeError(f"numbers not in the title or abstract: {', '.join(extra)}")
    return {"keep": True, "title_zh": title_zh, "zh": zh, "en": en, "domains": picked, "methods": methods, "ai": raw["ai"]}


def needs_describe(item: Dict[str, Any]) -> bool:
    return "keep" not in item and (item.get("tries") or 0) < 3


async def describe_one(client, item: Dict[str, Any], conf_name: str, domain_list, model: str) -> None:
    ids = {d["id"] for d in domain_list}
    hint, error = "", ""
    for _ in range(2):
        messages = [{"role": "system", "content": SYSTEM}, {"role": "user", "content": prompt(item, conf_name, domain_list) + hint}]
        try:
            item.update(validate(parse_answer(await client.call_llm(messages)), item, ids))
            item["by"] = model
            for key in ("tries", "error", "abstract"):
                item.pop(key, None)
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
    domain_list = domains()
    async with LLMClient(LLM_API_KEY, CONCURRENCY) as client:
        await asyncio.gather(*(describe_one(client, it, names[it["src"]], domain_list, MODEL_NAME) for it in items))


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--limit", type=int, default=1500, help="at most this many papers per run (newest first)")
    args = parser.parse_args(argv)
    names = {c["id"]: c["name_en"] for c in collect.load_sources()}
    store = collect.load_store()
    todo = [it for it in store["items"] if it["src"] in names and needs_describe(it)][: args.limit]
    if todo:
        asyncio.run(run(todo, names))
    collect.save_store(store)
    done = sum(1 for it in todo if it.get("keep"))
    left = sum(1 for it in store["items"] if needs_describe(it))
    print(f"described {len(todo)}: done {done}, failed {len(todo) - done}; {left} still to do")
    return 0


if __name__ == "__main__":
    sys.exit(main())
