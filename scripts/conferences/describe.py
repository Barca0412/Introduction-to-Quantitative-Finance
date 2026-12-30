"""Chinese lines and tags for each conference paper.

    python -m scripts.conferences.describe [--limit 1500]      (needs LLM_API_KEY)
    python -m scripts.conferences.describe --export DIR [--batch 150] [--only cicf,cfrc]
    python -m scripts.conferences.describe --import DIR [--by NAME]

--export writes the papers still to describe as DIR/batch_NNN.json (the instructions, the allowed
area ids and the papers), for another model to answer without the API, e.g. agents in a Claude Code
session; each answer goes to DIR/answer_NNN*.json as {"answers": [{"id": …, "title_zh": …, …}]}.
--import checks every answer with the same rules as the API answers and keeps the good ones.

The model reads the conference, the session, the title and the abstract, and returns a professional
Chinese title, one or two Chinese sentences on what the paper finds, one English sentence, and the
tags the dashboard counts (for a paper with a Chinese title also the title and the session's name in
English, title_en and session_en, for the English pages: titles.py):
  domains  one or two finance areas, from the paper radar's taxonomy (vocab/taxonomy.yaml finance_domains),
           so the radar and the conferences are counted the same way;
  methods  how the paper works: empirical, theory, structural, ml, text, experiment, survey;
  ai       whether it uses or studies AI (machine learning, LLMs, text analysis …).
Numbers must appear in the title or abstract. After a good answer the abstract is deleted.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import re
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional

from scripts.news.enrich import numbers, source_number_set
from scripts.overseas.describe import GLOSSARY, DescribeError, parse_answer

from ..journals.names_en import is_chinese
from . import collect, titles

CONCURRENCY = 8
TITLE_MAX = 50
ZH_MAX = 110
EN_MAX = 260
TITLE_EN_MAX = 260
METHODS = ("empirical", "theory", "structural", "ml", "text", "experiment", "survey")

SYSTEM = """You are a professional translator of finance research and you index the papers presented at
top finance conferences for Chinese readers who study finance. Answer with one JSON object and nothing
else."""


def domains() -> List[Dict[str, str]]:
    """The paper radar's finance areas (scripts/arxiv_radar/vocab/taxonomy.yaml): `en` tells the model what
    belongs in the area, `label` is its name on the English pages."""
    from scripts.arxiv_radar.enrich import taxonomy
    return [{"id": d["id"], "zh": d.get("zh", d["id"]), "en": d.get("en", d["id"]), "label": d.get("label_en", d["id"])} for d in taxonomy()["finance_domains"]]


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
  "title_en": "a Chinese title in English; an empty string when the title is in English",
  "session_en": "a Chinese session name in English; an empty string when it is in English",
  "domains": ["one or two area ids"],
  "methods": ["one to three method ids"],
  "ai": true or false
}}

title_zh: when the title is already in Chinese, the title as it is; otherwise a professional Chinese translation, as a Chinese finance journal would title it: accurate,
natural, no word-for-word calques; keep names of models, indexes and datasets in English; a question
stays a question.
title_en: as an English finance journal would title it, in Title Case, no Chinese characters: accurate and
natural, adding no finding, direction or claim the title does not state; 企业 firms, 上市公司 listed firms,
"——来自…的证据" is ": Evidence from …"; a question stays a question; keep every number.
session_en: short, in Title Case, with the session's number when it has one ("公司金融14组" is "Corporate Finance 14").
zh: the paper's question and main finding in plain Chinese (先说研究什么，再说发现什么). No 本文/该文/作者,
no slogans, do not copy the abstract sentence by sentence. With no abstract (some programs list titles
only), one sentence on what the title says the paper studies, adding no finding the title does not state.
domains: from {areas}. Use "general" only when no other fits.
methods: empirical = data analysis, causal identification; theory = a model solved on paper;
structural = a model estimated on data; ml = machine learning or deep learning; text = text analysis,
NLP or large language models; experiment = lab or field experiment; survey = survey data.
ai: true when the paper uses or studies AI (machine learning, deep learning, LLMs, text analysis or
NLP) or the economics of AI; false otherwise.
Use these terms: {GLOSSARY}
Use only numbers that appear in the title or the abstract."""


def english(raw: Dict[str, Any], item: Dict[str, Any]) -> Dict[str, str]:
    """title_en and session_en for a paper of a Chinese program, unless titles_en.json has them."""
    out = {}
    for key, source, known in (("title_en", item["title"], titles.title_en(item)), ("session_en", item.get("session") or "", titles.session_en(item.get("session") or "", item))):
        if not is_chinese(source) or known:
            continue
        text = re.sub(r"\s+", " ", str(raw.get(key) or "")).strip().rstrip(".")
        if not text or is_chinese(text) or len(text) > TITLE_EN_MAX:
            raise DescribeError(f"{key} must be the English of 「{source}」, without Chinese characters, at most {TITLE_EN_MAX} characters")
        extra = sorted(set(numbers(text)) - source_number_set(source))
        if extra and not re.search(r"[二三四五六七八九十百千]", source):   # 十八大 is the 18th
            raise DescribeError(f"{key} has numbers that are not in the Chinese: {', '.join(extra)}")
        out[key] = text
    return out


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
    if re.search(r"摘要|仅据标题|仅根据标题|无法判断|无法确定|本文|该文", zh) or re.search(r"\babstract\b", en, re.I):
        raise DescribeError("say what the paper studies, not that the abstract is missing")
    if not picked or not methods:
        raise DescribeError(f"domains must come from {sorted(domain_ids)} and methods from {METHODS}")
    if not isinstance(raw.get("ai"), bool):
        raise DescribeError("ai must be true or false")
    allowed = source_number_set(f"{item['title']} {item.get('abstract', '')}")
    extra = sorted({n for n in numbers(title_zh) + numbers(zh) + numbers(en) if n not in allowed})
    if extra:
        raise DescribeError(f"numbers not in the title or abstract: {', '.join(extra)}")
    return {**english(raw, item), "keep": True, "title_zh": title_zh, "zh": zh, "en": en, "domains": picked, "methods": methods, "ai": raw["ai"]}


def needs_describe(item: Dict[str, Any]) -> bool:
    return "keep" not in item and (item.get("tries") or 0) < 3


def forgive_api_failures(items: List[Dict[str, Any]]) -> int:
    """Papers that failed only because the API refused every request (12-13: the model account was
    in arrears) get their tries back: only answers the model gave and we rejected count."""
    n = 0
    for it in items:
        if "keep" not in it and "LLMError" in str(it.get("error", "")) and it.get("tries"):
            it.pop("tries", None)
            n += 1
    return n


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
        except Exception as exc:  # network, or the API refusing everyone (an unpaid account): not this paper's fault
            item["error"] = f"{type(exc).__name__}: {exc}"[:300]
            return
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


def export_batches(items: List[Dict[str, Any]], names: Dict[str, str], domain_list: List[Dict[str, str]],
                   directory: Path, size: int = 150) -> int:
    """The papers still to describe, `size` per file, each file with everything needed to answer it."""
    directory.mkdir(parents=True, exist_ok=True)
    rules = prompt({"year": "", "title": "(each paper's title)", "abstract": "(each paper's abstract)"}, "(each paper's conference)", domain_list)
    rules = rules.split("Return:", 1)[1]
    n = 0
    for start in range(0, len(items), size):
        n += 1
        papers = [{"id": it["id"], "conference": f"{names[it['src']]} {it['year']}", "session": it.get("session") or "",
                   "title": it["title"], "abstract": it.get("abstract") or ""} for it in items[start:start + size]]
        (directory / f"batch_{n:03d}.json").write_text(json.dumps(
            {"answer_with": "one object per paper, the paper's id included: " + rules.strip(), "papers": papers},
            ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    return n


def _bare(title: str) -> str:
    """A title without control characters, list numbers ("2 、") and spaces, for matching."""
    return re.sub(r"\s+", "", re.sub(r"^\s*\d{1,2}\s*[、.]", "", re.sub(r"[\x00-\x1f]", "", title or "")))


def import_answers(store: Dict[str, Any], directory: Path, domain_list: List[Dict[str, str]], by: str) -> Dict[str, int]:
    """Answers in DIR/answer_*.json -> the papers, checked by validate(); rejected answers are counted
    and the paper stays to do."""
    ids = {d["id"] for d in domain_list}
    by_id = {it["id"]: it for it in store["items"]}
    # Ids can move when a program is read again (a paper dropped from a session renumbers the rest):
    # an answer goes to the paper with the title it was written for.
    asked = {}
    for path in directory.glob("batch_*.json"):
        for p in json.loads(path.read_text(encoding="utf-8")).get("papers") or []:
            asked[p["id"]] = (p["id"].split(":")[0], p["title"])
    by_title = {(it["src"], it["title"]): it for it in store["items"]}
    got = {"kept": 0, "rejected": 0, "unknown": 0}
    for path in sorted(directory.glob("answer_*.json")):
        try:
            answers = json.loads(path.read_text(encoding="utf-8")).get("answers") or []
        except (ValueError, AttributeError):
            got["rejected"] += 1
            continue
        for raw in answers:
            pid = str((raw or {}).get("id", ""))
            item = by_id.get(pid)
            if pid in asked and (item is None or item["title"] != asked[pid][1]):
                # The program read again may complete a title cut short before: the same paper when
                # the old start is still the start of the title under this id.
                old = _bare(asked[pid][1])
                if not (item is not None and len(old) >= 12 and _bare(item["title"]).startswith(old[:24])):
                    item = by_title.get(asked[pid])
            if item is None:
                got["unknown"] += 1
                continue
            if "keep" in item:
                continue
            if re.search(r"[\u4e00-\u9fa5]", item["title"]) and len(item["title"]) > TITLE_MAX:
                raw = dict(raw, title_zh=item["title"][:TITLE_MAX])  # a Chinese title is kept, not reworded
            try:
                item.update(validate(raw, item, ids))
                if re.search(r"[\u4e00-\u9fa5]", item["title"]):
                    item["title_zh"] = item["title"]
            except DescribeError as exc:
                item["error"] = str(exc)[:300]
                got["rejected"] += 1
                continue
            item["by"] = by
            for key in ("tries", "error", "abstract"):
                item.pop(key, None)
            got["kept"] += 1
    return got


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--limit", type=int, default=1500, help="at most this many papers per run (newest first)")
    parser.add_argument("--export", type=Path, help="write the papers to describe here instead of calling the API")
    parser.add_argument("--import", dest="answers", type=Path, help="read answers written for --export batches")
    parser.add_argument("--batch", type=int, default=150)
    parser.add_argument("--only", default="", help="comma-separated conference ids (with --export)")
    parser.add_argument("--by", default="agent", help="who answered (with --import), kept on each paper")
    args = parser.parse_args(argv)
    names = {c["id"]: c["name_en"] for c in collect.load_sources()}
    store = collect.load_store()
    if args.export:
        only = set(args.only.split(",")) if args.only else set(names)
        todo = [it for it in store["items"] if it["src"] in names and it["src"] in only and needs_describe(it)]
        print(f"{len(todo)} papers in {export_batches(todo, names, domains(), args.export, args.batch)} batches -> {args.export}")
        return 0
    if args.answers:
        got = import_answers(store, args.answers, domains(), args.by)
        collect.save_store(store)
        print(f"imported: {got['kept']} kept, {got['rejected']} rejected, {got['unknown']} unknown ids; "
              f"{sum(1 for it in store['items'] if needs_describe(it))} still to do")
        return 0
    forgiven = forgive_api_failures(store["items"])
    if forgiven:
        print(f"{forgiven} papers had failed only on API errors; tried again")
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
