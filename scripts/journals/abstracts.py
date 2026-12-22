"""The papers' abstracts, kept for the paper pages, and a Chinese translation of the English ones.

    python -m scripts.journals.abstracts --fetch                    abstracts the shown papers lack
    python -m scripts.journals.abstracts --english                  only the Chinese journals' English abstracts
    python -m scripts.journals.abstracts --translate [--limit 200]  (needs LLM_API_KEY)
    python -m scripts.journals.abstracts --export DIR [--batch 10]  batches for another model
    python -m scripts.journals.abstracts --import DIR [--by NAME]

Each paper page shows the abstract as the journal published it, under our own summary:
  item["abstract"]     as published: English for the overseas journals, Chinese for the Chinese ones
                       (the journal's page, Crossref, then OpenAlex);
  item["abstract_zh"]  overseas papers: a full Chinese translation, by a model;
  item["abstract_en"]  Chinese papers: the English abstract the journal itself publishes on its
                       English page ("" once that page was read and has none).
The list page and the side panel keep the summary only. Full texts are never shown.
What a publisher prints after the abstract is cut off (who accepted the paper, funding, where the
supplement is, JEL codes), and a text too short to be an abstract (an author's biography note) is
not kept (tidy).

A translation is kept only when it reads as a translation of that abstract: every number in it is in
the abstract (the same number in another unit counts, as in scripts/news/enrich.py), it is long
enough to be the whole abstract and not a summary of it, and it is in Chinese. --translate asks the
weekly model one paper at a time; --export / --import do the same check on another model's answers
(the papers collected before translations existed), and DIR/rejected.json lists what was refused.
"""

from __future__ import annotations

import argparse
import asyncio
import html
import json
import re
import sys
import time
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

from scripts.news.enrich import numbers, source_number_set
from scripts.overseas.describe import GLOSSARY, DescribeError, parse_answer

from . import collect, tag

CONCURRENCY = 8
ABSTRACT_MAX = 12000
# Chinese characters per character of the English abstract: a translation runs near 0.35.
RATIO_MIN, RATIO_MAX = 0.17, 0.95

RULES = f"""Translate the abstract of a finance or economics paper into Chinese, for readers who study finance.
- Translate the whole abstract, sentence by sentence, in the order of the original: every sentence and
  every clause, nothing left out, nothing added, no summary, no comment of your own.
- Write the way a Chinese finance journal writes an abstract: accurate, natural, no word-for-word calques.
  「本文」 for "this paper" / "we".
- Keep every number exactly as in the original (25% stays 25%, 1.5 stays 1.5); a unit may be converted the
  usual way ($2 billion -> 20 亿美元). Do not turn a number written in words into digits and do not write
  a number the abstract does not have.
- Keep names of models, indexes, datasets, laws and institutions in English when they have no settled
  Chinese name (CRSP, Compustat, Dodd-Frank, FOMC); keep abbreviations as they are.
- Formulas, symbols and Greek letters stay as they are.
- Use these terms: {GLOSSARY}"""

SYSTEM = """You are a professional translator of finance and economics research. Answer with one JSON
object and nothing else."""


# What a publisher prints after the abstract, in the same field.
TAIL = re.compile(r"\s(This paper (?:was|has been) accepted by\b|Funding\s*:|Supplemental Material\s*:|Conflict of Interest Statement\s*:|"
                  r"History\s*:|JEL [Cc]lassifications?\s*:|Keywords\s*:)|Received\s*:\s*\d{1,2}\s+[A-Z][a-z]+\s+\d{4}")
MIN_EN, MIN_ZH = 200, 60


class TranslationError(ValueError):
    pass


def clean(text: str) -> str:
    """The abstract alone: entities written out, and nothing of what the publisher prints after it."""
    text = re.sub(r"\s+", " ", html.unescape(text or "")).strip()
    m = TAIL.search(text)
    if m and m.start() > 0.4 * len(text):
        text = text[:m.start()].strip()
    return text


def tidy(items: List[Dict[str, Any]]) -> int:
    """Clean the abstracts of the shown papers in place; drop a text too short to be an abstract.
    Returns how many were dropped."""
    dropped = 0
    for it in items:
        if not is_shown(it) or not it.get("abstract"):
            continue
        text = clean(it["abstract"])
        if len(text) < (MIN_ZH if chinese(text) > 0.3 * len(text) else MIN_EN):
            del it["abstract"]
            it.pop("abstract_zh", None)
            dropped += 1
        elif text != it["abstract"]:
            it["abstract"] = text
            it.pop("abstract_zh", None)  # translated from the longer text
    return dropped


def is_shown(item: Dict[str, Any]) -> bool:
    return item.get("keep") is True


def needs_translation(item: Dict[str, Any]) -> bool:
    """An English abstract of a paper on the page, with no Chinese translation yet."""
    return (is_shown(item) and bool(item.get("abstract")) and not item.get("abstract_zh")
            and tag.language(item) != "zh" and (item.get("abs_tries") or 0) < 3)


def chinese(text: str) -> int:
    return len(re.findall(r"[一-鿿]", text))


_ORDINALS = {"fifteenth": "15", "sixteenth": "16", "seventeenth": "17", "eighteenth": "18", "nineteenth": "19",
             "twentieth": "20", "twenty-first": "21"}


def implied_numbers(abstract: str) -> set:
    """Numbers a faithful Chinese translation writes although the English has no such digits:
    "the early 1980s" is 「20 世纪 80 年代」, "the twenty-first century" 「21 世纪」, "each dollar"
    「每 1 美元」, "two in hundred" 「每 100 人中有 2 人」."""
    text = abstract.lower().replace("‐", "-")
    found = set()
    for century, decade in re.findall(r"\b(1[5-9]|20)(\d)0s\b", text):
        found |= {str(int(century) + 1), f"{decade}0"}
    found |= {n for word, n in _ORDINALS.items() if re.search(rf"\b{word}[-\s]centur", text)}
    if re.search(r"\b(each|every|per|single)\b", text):
        found.add("1")
    for word, n in (("hundred", "100"), ("thousand", "1000")):
        if re.search(rf"\b{word}\b", text):
            found.add(n)
    return found


def validate(zh: Any, abstract: str) -> str:
    """The translation, tidied, or TranslationError saying why it is not one."""
    zh = re.sub(r"\s+", " ", str(zh or "")).strip()
    zh = re.sub(r"^(摘要|译文|中文翻译|翻译)\s*[:：]\s*", "", zh)
    if not zh:
        raise TranslationError("the translation is empty")
    ratio = len(zh) / max(1, len(abstract))
    if chinese(zh) < 0.5 * len(re.sub(r"[\s\d\W]", "", zh)):
        raise TranslationError("the translation is not in Chinese")
    if ratio < RATIO_MIN:
        raise TranslationError(f"too short to be the whole abstract ({len(zh)} characters for {len(abstract)}): translate every sentence")
    if ratio > RATIO_MAX:
        raise TranslationError(f"too long for a translation ({len(zh)} characters for {len(abstract)}): add nothing")
    allowed = source_number_set(abstract) | tag._spelled_numbers(abstract) | implied_numbers(abstract)
    extra = sorted({n for n in numbers(zh) if n not in allowed})
    if extra:
        raise TranslationError(f"numbers not in the abstract: {', '.join(extra)}")
    return zh


# --------------------------------------------------------------------------
# Fetching
# --------------------------------------------------------------------------

def english_abstract(text: str) -> str:
    """The English abstract on a Chinese journal's English article page: its longest block in Latin letters."""
    best = ""
    for m in re.finditer(r'class="J_zhaiyao"[^>]*>(.*?)</td>', text, re.S):
        block = collect.plain(m.group(1), ABSTRACT_MAX)
        block = re.sub(r"^(abstract|summary)\s*[:：.]?\s*", "", block, flags=re.I)
        latin = len(re.findall(r"[A-Za-z]", block))
        if len(block) > 200 and latin > 0.6 * len(block) and "@" not in block[:200] and len(block) > len(best):
            best = block
    return best


def english_page(text: str) -> Dict[str, str]:
    """The newer Magtech template (世界经济): the English article page carries the journal's own English
    title and abstract in its metadata. {"abstract_en": …, "title_en": …}, each "" when the page has none."""
    abstract = collect.plain(collect._meta(text, "citation_abstract") or collect._meta(text, "dc.description"), ABSTRACT_MAX)
    title = collect.plain(collect._meta(text, "citation_title") or collect._meta(text, "dc.title"), 400)
    latin = lambda value: len(re.findall(r"[A-Za-z]", value)) > 0.6 * len(value)
    return {"abstract_en": abstract if len(abstract) > 200 and latin(abstract) else "", "title_en": title if title and latin(title) else ""}


def fetch(store: Dict[str, Any], journals: Dict[str, Dict[str, Any]], http: Callable = collect._get,
          wait: Callable = time.sleep, limit: int = 0, missing: bool = True) -> Dict[str, int]:
    """Abstracts for the shown papers that have none (not with missing=False: that lists every
    journal's year again, which the weekly collection has just done), and the English abstracts of
    the Chinese ones."""
    shown = [it for it in store["items"] if is_shown(it) and it["src"] in journals]
    todo = [it for it in shown if not it.get("abstract")] if missing else []
    if limit:
        todo = todo[:limit]
    found: Dict[str, str] = {}
    tag.fetch_abstracts(todo, journals, found, http=http, wait=wait)
    for it in todo:
        if found.get(it["id"]):
            it["abstract"] = found[it["id"]]
    english = 0
    domestic = [it for it in shown if journals[it["src"]].get("kind") in ("magtech", "magtech2") and "abstract_en" not in it and "/CN/" in it.get("url", "")]
    for it in domestic[:limit or None]:
        wait(collect.DELAY)
        try:
            response = http(it["url"].replace("/CN/", "/EN/"), collect.BROWSER_UA)
            response.encoding = response.apparent_encoding or "utf-8"
            if journals[it["src"]]["kind"] == "magtech2":
                page = english_page(response.text)
                it["abstract_en"] = page["abstract_en"]
                if page["title_en"]:
                    it["title_en"] = page["title_en"]  # the journal's own English title, in place of the model's
            else:
                it["abstract_en"] = english_abstract(response.text)
        except Exception:
            continue  # asked again next time
        english += bool(it["abstract_en"])
    tidy(shown)
    return {"wanted": len(todo), "found": sum(1 for it in todo if it.get("abstract")), "english": english,
            "shown": len(shown), "with_abstract": sum(1 for it in shown if it.get("abstract"))}


# --------------------------------------------------------------------------
# Translating: the weekly model, one paper at a time
# --------------------------------------------------------------------------

def prompt(item: Dict[str, Any]) -> str:
    return f"""{RULES}

Title: {item['title']}
Abstract: {item['abstract']}

Return: {{"zh": "the whole abstract in Chinese"}}"""


async def translate_one(client, item: Dict[str, Any], model: str) -> None:
    hint, error = "", ""
    for _ in range(2):
        messages = [{"role": "system", "content": SYSTEM}, {"role": "user", "content": prompt(item) + hint}]
        try:
            raw = parse_answer(await client.call_llm(messages))
            item["abstract_zh"] = validate(raw.get("zh") if isinstance(raw, dict) else "", item["abstract"])
            item["abstract_zh_by"] = model
            item.pop("abs_tries", None)
            return
        except (TranslationError, DescribeError) as exc:
            hint, error = f"\n\nYour previous answer was rejected: {exc}. Fix it.", str(exc)
        except Exception:  # network, or the API refusing everyone: not this paper's fault
            return
    item["abs_tries"] = (item.get("abs_tries") or 0) + 1
    item["abs_error"] = error[:300]


async def run(items: List[Dict[str, Any]]) -> None:
    from scripts.arxiv_radar.config import LLM_API_KEY, MODEL_NAME
    from scripts.arxiv_radar.llm_processor import LLMClient

    if not LLM_API_KEY:
        raise SystemExit("LLM_API_KEY is not set (put it in .env or the environment).")
    async with LLMClient(LLM_API_KEY, CONCURRENCY) as client:
        await asyncio.gather(*(translate_one(client, it, MODEL_NAME) for it in items))


# --------------------------------------------------------------------------
# Batches for another model, and its answers
# --------------------------------------------------------------------------

def export_batches(items: List[Dict[str, Any]], directory: Path, size: int = 10) -> int:
    directory.mkdir(parents=True, exist_ok=True)
    n = 0
    for start in range(0, len(items), size):
        n += 1
        papers = [{"id": it["id"], "title": it["title"], "abstract": it["abstract"]} for it in items[start:start + size]]
        (directory / f"batch_{n:03d}.json").write_text(json.dumps(
            {"instructions": RULES, "answer_file": f"answer_{n:03d}.json",
             "answer_format": '{"answers": [{"id": "the paper\'s id, copied", "title": "the paper\'s title, copied", '
                              '"zh": "the whole abstract in Chinese"}, … one object per paper, in the order given]}',
             "papers": papers}, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    return n


def import_answers(store: Dict[str, Any], directory: Path, by: str) -> Dict[str, int]:
    by_id = {it["id"]: it for it in store["items"]}
    got, rejected = {"kept": 0, "rejected": 0, "unknown": 0}, []
    for path in sorted(directory.glob("answer_*.json")):
        try:
            answers = json.loads(path.read_text(encoding="utf-8")).get("answers") or []
        except (ValueError, AttributeError):
            got["rejected"] += 1
            rejected.append({"file": path.name, "why": "not a JSON object with answers"})
            continue
        for raw in answers:
            item = by_id.get(str((raw or {}).get("id", "")))
            if item is None or not item.get("abstract"):
                got["unknown"] += 1
                continue
            if item.get("abstract_zh"):
                continue  # already has one: an answer file read twice
            try:
                if not tag.same_title(raw.get("title"), item["title"]):
                    raise TranslationError("title does not match the paper with this id")
                item["abstract_zh"] = validate(raw.get("zh"), item["abstract"])
            except TranslationError as exc:
                got["rejected"] += 1
                rejected.append({"file": path.name, "id": item["id"], "title": item["title"], "why": str(exc), "zh": str(raw.get("zh") or "")})
                continue
            item["abstract_zh_by"] = by
            item.pop("abs_tries", None)
            item.pop("abs_error", None)
            got["kept"] += 1
    (directory / "rejected.json").write_text(json.dumps(rejected, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    return got


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--fetch", action="store_true")
    parser.add_argument("--english", action="store_true")
    parser.add_argument("--translate", action="store_true")
    parser.add_argument("--export", metavar="DIR")
    parser.add_argument("--import", dest="import_dir", metavar="DIR")
    parser.add_argument("--ids", metavar="FILE", help="a JSON list of paper ids: only these papers")
    parser.add_argument("--batch", type=int, default=10)
    parser.add_argument("--limit", type=int, default=0)
    parser.add_argument("--by", default="claude-haiku (agent)")
    args = parser.parse_args(argv)
    journals = {j["id"]: j for j in collect.load_sources()}
    store = collect.load_store()
    tidy(store["items"])  # the weekly collection's new abstracts come as the publisher sent them
    todo = [it for it in store["items"] if it["src"] in journals and needs_translation(it)]
    if args.ids:
        wanted = set(json.loads(Path(args.ids).read_text(encoding="utf-8")))
        todo = [it for it in todo if it["id"] in wanted]
    if args.limit:
        todo = todo[:args.limit]
    if args.fetch or args.english:
        got = fetch(store, journals, limit=args.limit, missing=args.fetch)
        collect.save_store(store)
        print(f"摘要：缺 {got['wanted']} 篇，取回 {got['found']} 篇；国内刊英文摘要取回 {got['english']} 篇；"
              f"页面上 {got['shown']} 篇里现在 {got['with_abstract']} 篇有摘要")
    elif args.translate:
        if todo:
            asyncio.run(run(todo))
        collect.save_store(store)
        print(f"摘要翻译：{len(todo)} 篇里译好 {sum(1 for it in todo if it.get('abstract_zh'))} 篇")
    elif args.export:
        n = export_batches(todo, Path(args.export), args.batch)
        collect.save_store(store)
        print(f"{len(todo)} abstracts to translate in {n} batches -> {args.export}")
    elif args.import_dir:
        got = import_answers(store, Path(args.import_dir), args.by)
        collect.save_store(store)
        left = sum(1 for it in store["items"] if it["src"] in journals and needs_translation(it))
        print(f"kept {got['kept']}, rejected {got['rejected']}, unknown ids {got['unknown']}; {left} still to translate")
    else:
        parser.print_help()
    return 0


if __name__ == "__main__":
    sys.exit(main())
