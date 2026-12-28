"""One LLM call per news item: relevance to AI x finance, the kind of news (监管与央行,
金融机构落地, AI 公司与金融产品, 融资与资本市场, 研究与报告), finance domains, a
one-sentence summary in Chinese and in English, and an event key. Mirrors scripts/arxiv_radar/enrich.py:
a pure prompt + validation module, a version that triggers re-enrichment, and a capped
number of failed attempts.

    python -m scripts.news.enrich [--days 8] [--limit 300]
    python -m scripts.news.enrich --answers answers.jsonl --by NAME   # apply answers written
                                                                       # elsewhere, same checks

The summaries may only use facts from the item's own title and summary: every number in
them must appear there, otherwise the answer is rejected and asked again.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import logging
import re
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple

from scripts.arxiv_radar.enrich import taxonomy

from . import store

logger = logging.getLogger(__name__)

ENRICH_VERSION = "news-v2.2"
# news-v1.1 (2026-11-22): record IPOs, sell-offs and disclosure probes of AI firms are 2, not 1.
# news-v2 (2026-12-05): "kind" (five kinds of news, for the news page) and "summary_en".
# news-v2.1 (2026-12-05): quant firms and hedge funds adopting AI or new technology are 2, kind "institution".
# news-v2.2 (2026-12-05): a source that only reports or believes something must stay attributed in
#   both summaries (check_attribution); the first live run stated the Ghana "agent swarm" as fact.
MAX_ATTEMPTS = 3
SECTIONS = ("industry", "regulation")
# The kinds of news on the news page. "section" (产业 / 监管) follows from the kind.
KINDS = ("regulation", "institution", "product", "capital", "research")
SUMMARY_EN_MAX = 240
CONCURRENCY = 4


class EnrichError(ValueError):
    pass


def domain_ids() -> List[str]:
    return [d["id"] for d in taxonomy()["finance_domains"]]


SYSTEM = ("You screen news for an AI x finance news page (Chinese and English), read by finance "
          "practitioners and students. Be strict: an item that is only about AI, or only about "
          "finance, is not relevant. Answer with one JSON object only.")


def prompt(item: Dict[str, Any]) -> str:
    domains = "\n".join(f'  - "{d["id"]}" ({d["zh"]})' for d in taxonomy()["finance_domains"])
    return f"""News item (source: {item['source_name']}, {item['published'][:10]}):
Title: {item['title']}
Summary: {item.get('summary') or '(none)'}

Return:
{{
  "relevance": 0-3,
  "reason_zh": "一句中文理由",
  "kind": "regulation" | "institution" | "product" | "capital" | "research",
  "finance_domains": 0-2 ids,
  "summary_zh": "一句中文概括",
  "summary_en": "One English sentence",
  "importance": 1-3,
  "event_key": "short-english-key"
}}

relevance:
  3 = AI is used, built, bought, invested in, ruled on or warned about BY or FOR banks, insurers,
      asset managers, exchanges, brokers, payment or fintech firms, or financial regulators
      (e.g. a bank deploys AI agents; a regulator issues AI guidance; an AI lab launches a finance product).
  2 = clearly about both, but less direct: capital-market events of AI firms (record IPOs, financings
      by banks or funds), AI-driven market sell-offs or rallies, regulators probing an AI firm's
      disclosures, surveys or features on AI use in finance; quant trading firms and hedge funds
      (Jane Street, Citadel, G-Research, Bridgewater, Man Group ...) adopting AI, machine learning
      or new research technology.
  1 = touches one side only in passing: an AI company's share price on an ordinary day, AI policy
      with no finance angle, general AI news on a finance site.
  0 = not about AI x finance.
kind (pick the one that fits best):
  "regulation"  the actor is a regulator, central bank, government, standard setter or court, or the news
                is about rules, enforcement, policy or legal liability (监管与央行)
  "institution" a bank, insurer, asset manager, hedge fund, quant trading firm, exchange, broker or payment firm
                uses or adopts AI (金融机构落地)
  "product"     an AI company or cloud provider launches or expands a finance product or partnership (AI 公司与金融产品)
  "capital"     financing, IPOs, deals, earnings or market moves of AI or AI-finance firms (融资与资本市场)
  "research"    a report, survey, bulletin or working paper by a central bank, BIS, IMF, OECD, consultancy or
                research body (研究与报告; academic papers belong to the paper radar, not here)
finance_domains (from the radar's taxonomy; [] if none fits):
{domains}
summary_zh: ONE Chinese sentence, at most 60 characters: who did what, and for whom it matters.
  Use only facts in the title and summary above. Copy any number exactly as written there;
  do not convert units or add numbers. No hype words. When the source only reports what someone else
  said or found (a newspaper citing another paper, investigators "believe", "reportedly"), say so:
  "据……报道" / "……认为", even if the headline states it as fact.
summary_en: the same sentence in plain English, at most 200 characters. Same rule for numbers: copy them
  as written in the source; from Chinese 亿 / 万 you may write billion / million (95.2亿 = 9.52 billion).
importance: 3 = a big move that many readers should know this week; 1 = minor.
event_key: lowercase words joined by '-', the same for reports of the same event by different sources
  (e.g. "anthropic-ipo", "wells-fargo-ai-agent-terms")."""


# --------------------------------------------------------------------------
# Validation
# --------------------------------------------------------------------------

_NUMBER = re.compile(r"\d+(?:[.,]\d+)*")


def numbers(text: str) -> List[str]:
    return [n.replace(",", "") for n in _NUMBER.findall(text or "")]


# A month name next to a day ("Nov 24", "24 November"), so the verb "may" does not count.
_MONTHS = re.compile(r"\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?(?=\s+\d)|(?<=\d\s)(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b", re.I)
_MONTH_NO = {m: str(n) for n, m in enumerate(("jan", "feb", "mar", "apr", "may", "jun",
                                              "jul", "aug", "sep", "oct", "nov", "dec"), 1)}


# A month name on its own ("in November" may be written "11 月"). "May" only before a day or a year,
# so the verb does not count.
_MONTH_NAMES = re.compile(r"\b(January|February|March|April|June|July|August|September|October|November|December)\b|\bMay(?=\s+\d)")
_MONTH_FULL = {m: str(n) for n, m in enumerate(("January", "February", "March", "April", "May", "June", "July",
                                               "August", "September", "October", "November", "December"), 1)}
# Quarters: 第四季度 / 四季度 / fourth quarter may be written Q4, 4 and the other way round.
_QUARTER = re.compile(r"第?([一二三四])季度|\b(first|second|third|fourth)[- ]quarter\b", re.I)
_QUARTER_NO = {"一": "1", "二": "2", "三": "3", "四": "4", "first": "1", "second": "2", "third": "3", "fourth": "4"}

_CN_SCALED = re.compile(r"(\d+(?:[.,]\d+)*)\s*(万亿|亿|万)")
_SCALED = re.compile(r"(\d+(?:[.,]\d+)*)\s*(bn|billion|million|mn|m|trillion|tn|thousand|k)\b", re.I)
# How a number with a unit may be written with another unit: (multiplier, ...) for each unit.
#   $81bn -> 810 亿; $900m -> 9 亿 or 90000 万; $40m -> 4000 万; 50 thousand -> 5 万; 1.25 trillion -> 1.25 万亿
_EN_FACTORS = {"b": (10,), "m": (100, 0.01), "t": (1,), "k": (0.1,)}
#   9.52 亿 -> 0.952 billion or 952 million or 952000000; 5 万 -> 0.05 million or 50000; 1.25 万亿 -> 1.25 trillion
_CN_FACTORS = {"亿": (0.1, 100, 1e8), "万": (0.01, 1e4), "万亿": (1, 1e12)}


def _plain(x: float) -> str:
    return f"{x:.4f}".rstrip("0").rstrip(".")


def source_number_set(text: str) -> set:
    """Numbers in the source, plus the same numbers written another way: in another unit
    (亿/万 <-> billion/million/thousand, $900m <-> 9 亿), month and quarter names as numbers
    ("November" -> 11 月, 第四季度 -> Q4), and large numbers in 万 (48,000 -> 4.8 万).
    Nothing else may be converted."""
    text = re.sub(r"(?<=\d)，(?=\d{3})", ",", text or "")          # 48，000 (a full-width comma)
    found = set(numbers(text))
    for value, unit in _SCALED.findall(text):
        for factor in _EN_FACTORS[unit.lower()[0] if unit.lower() != "mn" else "m"]:
            found.add(_plain(float(value.replace(",", "")) * factor))
    for value, unit in _CN_SCALED.findall(text):
        for factor in _CN_FACTORS[unit]:
            found.add(_plain(float(value.replace(",", "")) * factor))
    for n in list(found):
        try:
            big = float(n) >= 10000
        except ValueError:                                             # "0.721.72": numbers run together
            continue
        if big:                                          # 48000 -> 4.8 (万), 120000000 -> 1.2 (亿)
            found |= {_plain(float(n) / 1e4), _plain(float(n) / 1e8)}
    found |= {_MONTH_NO[(m.group(1) or m.group(2)).lower()[:3]] for m in _MONTHS.finditer(text)}
    found |= {_MONTH_FULL[m.group(0)] for m in _MONTH_NAMES.finditer(text)}
    found |= {_QUARTER_NO[(m.group(1) or m.group(2)).lower() if m.group(2) else m.group(1)] for m in _QUARTER.finditer(text)}
    return found


# The source hedges: what it says is reported, believed or rumoured, not confirmed.
_HEDGE = re.compile(
    r"据报道|据悉|据[^，。,]{0,12}(?:报道|消息|透露|援引)|据称|知情人士|消息人士|传闻|传出|当局认为|调查人员认为|疑似|疑为|或系|"
    r"\breportedly\b|\ballegedly\b|\b(?:is|are|was|were) said to\b|\bbelieved? to\b|"
    r"\baccording to (?:people|sources|a person|reports?|media)|\bpeople familiar\b|\bsources? (?:said|say|told)\b|"
    r"\brumou?rs?\b|\bunconfirmed\b|\bsuspected\b|"
    r"\b(?:WSJ|Bloomberg|Reuters|Nikkei|Semafor|the Information|Financial Times|FT) (?:reports?|reported)\b", re.I)
# The summary keeps some attribution or hedge.
_ATTR_ZH = re.compile(r"据|称|报道|认为|表示|透露|传闻|疑|或|可能|指出|消息|援引")
_ATTR_EN = re.compile(r"\breport|\bsaid\b|\bsays?\b|\baccording\b|\balleged|\bbeliev|\bsuspect|\brumou?r|\bclaim|"
                      r"\btold\b|\bper\b|\bmay\b|\bmight\b|\bcould\b|\bsees\b", re.I)


def check_attribution(item: Dict[str, Any], summary_zh: str, summary_en: str) -> None:
    """When the source only reports, believes or rumours something, the summaries may not state it
    as fact: each must keep an attribution (据……报道, 称, reportedly, says ...) or a hedge."""
    hedge = _HEDGE.search(f"{item.get('title', '')} {item.get('summary', '')}")
    if not hedge:
        return
    if summary_zh and not _ATTR_ZH.search(summary_zh):
        raise EnrichError(f"the source attributes what it says (\"{hedge.group(0)}\"): summary_zh must say who reports "
                          "or believes it (据……报道 / ……认为), not state it as fact")
    if summary_en and not _ATTR_EN.search(summary_en):
        raise EnrichError(f"the source attributes what it says (\"{hedge.group(0)}\"): summary_en must say who reports "
                          "or believes it (reportedly / X says), not state it as fact")


def validate(raw: Any, item: Dict[str, Any]) -> Tuple[Dict[str, Any], List[str]]:
    if not isinstance(raw, dict):
        raise EnrichError("answer is not a JSON object")
    warnings: List[str] = []
    try:
        relevance = int(raw.get("relevance"))
    except (TypeError, ValueError):
        raise EnrichError("relevance must be 0-3")
    if not 0 <= relevance <= 3:
        raise EnrichError("relevance must be 0-3")
    kind = raw.get("kind")
    if kind not in KINDS:
        raise EnrichError(f"kind must be one of {', '.join(KINDS)}")
    section = "regulation" if kind == "regulation" else "industry"
    valid = domain_ids()
    domains = [d for d in (raw.get("finance_domains") or []) if d in valid][:2]
    if len(domains) < len(raw.get("finance_domains") or []):
        warnings.append("unknown or extra finance_domains dropped")
    summary = str(raw.get("summary_zh") or "").strip()
    if relevance >= 2 and not summary:
        raise EnrichError("summary_zh is required when relevance >= 2")
    if len(summary) > 90:
        raise EnrichError("summary_zh is longer than one sentence (90 characters)")
    source_numbers = source_number_set(f"{item.get('title', '')} {item.get('summary', '')}")
    invented = [n for n in numbers(summary) if n not in source_numbers]
    if invented:
        raise EnrichError(f"summary_zh has numbers not in the title or summary: {', '.join(invented)}")
    summary_en = re.sub(r"\s+", " ", str(raw.get("summary_en") or "")).strip()
    summary_en = store.outlet_names(summary_en, item.get("source_name"), item.get("title"), item.get("summary"), summary)
    if relevance >= 2 and not summary_en:
        raise EnrichError("summary_en is required when relevance >= 2")
    if len(summary_en) > SUMMARY_EN_MAX:
        raise EnrichError(f"summary_en is longer than one sentence ({SUMMARY_EN_MAX} characters)")
    invented = [n for n in numbers(summary_en) if n not in source_numbers]
    if invented:
        raise EnrichError(f"summary_en has numbers not in the title or summary: {', '.join(invented)}")
    if relevance >= 2:
        check_attribution(item, summary, summary_en)
    try:
        importance = min(3, max(1, int(raw.get("importance") or 1)))
    except (TypeError, ValueError):
        importance = 1
    key = re.sub(r"[^a-z0-9]+", "-", str(raw.get("event_key") or "").lower()).strip("-")[:60]
    return {
        "relevance": relevance,
        "reason_zh": str(raw.get("reason_zh") or "").strip(),
        "section": section,
        "kind": kind,
        "finance_domains": domains,
        "summary_zh": summary,
        "summary_en": summary_en,
        "importance": importance,
        "event_key": key or item["id"],
    }, warnings


def apply_result(item: Dict[str, Any], result: Dict[str, Any], warnings: List[str], by: str) -> Dict[str, Any]:
    item.update(result)
    item["enrich"] = {"version": ENRICH_VERSION, "by": by, "warnings": warnings, "attempts": 0, "error": ""}
    return item


def record_failure(item: Dict[str, Any], error: str) -> Dict[str, Any]:
    state = dict(item.get("enrich") or {})
    if state.get("version") != ENRICH_VERSION:
        state = {"version": ENRICH_VERSION, "attempts": 0}
    state["attempts"] = int(state.get("attempts", 0)) + 1
    state["error"] = error[:300]
    state.pop("by", None)
    item["enrich"] = state
    return item


def needs_enrich(item: Dict[str, Any]) -> bool:
    if not item.get("gate"):
        return False
    state = item.get("enrich") or {}
    if state.get("version") != ENRICH_VERSION:
        return True
    return not state.get("by") and int(state.get("attempts", 0)) < MAX_ATTEMPTS


def parse_answer(reply: str) -> Any:
    try:
        return json.loads(reply)
    except json.JSONDecodeError:
        match = re.search(r"\{.*\}", reply, re.S)
        if not match:
            raise EnrichError("no JSON object in the answer")
        return json.loads(match.group(0))


# --------------------------------------------------------------------------
# Runners
# --------------------------------------------------------------------------

async def enrich_one(client, item: Dict[str, Any], model: str) -> None:
    hint = ""
    for _ in range(2):
        messages = [{"role": "system", "content": SYSTEM}, {"role": "user", "content": prompt(item) + hint}]
        try:
            result, warnings = validate(parse_answer(await client.call_llm(messages)), item)
            apply_result(item, result, warnings, by=model)
            return
        except EnrichError as exc:
            hint = f"\n\nYour previous answer was rejected: {exc}. Fix it."
            error = str(exc)
        except Exception as exc:  # network etc.: count it, try again next run
            error = f"{type(exc).__name__}: {exc}"
            break
    record_failure(item, error)


async def enrich_with_llm(items: List[Dict[str, Any]]) -> int:
    from scripts.arxiv_radar.config import LLM_API_KEY, MODEL_NAME
    from scripts.arxiv_radar.llm_processor import LLMClient

    if not LLM_API_KEY:
        raise SystemExit("LLM_API_KEY is not set (put it in .env or the environment).")
    async with LLMClient(LLM_API_KEY, CONCURRENCY) as client:
        await asyncio.gather(*(enrich_one(client, item, MODEL_NAME) for item in items))
    return sum(1 for i in items if (i.get("enrich") or {}).get("by"))


def apply_answers(items: List[Dict[str, Any]], answers: Dict[str, Any], by: str) -> Tuple[int, List[str]]:
    """Answers produced outside this program (by id), through the same validation."""
    by_id = {i["id"]: i for i in items}
    done, errors = 0, []
    for item_id, raw in answers.items():
        item = by_id.get(item_id)
        if item is None:
            errors.append(f"{item_id}: unknown id")
            continue
        try:
            result, warnings = validate(raw, item)
        except EnrichError as exc:
            errors.append(f"{item_id}: {exc}")
            continue
        apply_result(item, result, warnings, by=by)
        done += 1
    return done, errors


def main(argv: Optional[List[str]] = None) -> int:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s")
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--days", type=int, default=8)
    parser.add_argument("--limit", type=int, default=300, help="at most this many LLM calls per run")
    parser.add_argument("--answers", help="JSONL of {id, ...answer fields} to apply instead of calling the LLM")
    parser.add_argument("--by", default="manual", help="who wrote the --answers (recorded on each item)")
    args = parser.parse_args(argv)

    items = store.load_items()
    if args.answers:
        with open(args.answers, encoding="utf-8") as fh:
            answers = {row.pop("id"): row for row in map(json.loads, filter(str.strip, fh))}
        done, errors = apply_answers(items, answers, args.by)
        for error in errors:
            logger.warning("rejected %s", error)
        store.save_items(items)
        print(f"{done} answers applied, {len(errors)} rejected")
        return 1 if errors else 0

    since = (datetime.now(timezone.utc) - timedelta(days=args.days)).strftime("%Y-%m-%dT%H:%M:%SZ")
    # Sources on trial are scored too (the trial report needs it), after the others if the limit is reached.
    trial = store.trial_ids(store.load_sources())
    todo = [i for i in items if i["published"] >= since and needs_enrich(i)]
    todo = sorted(todo, key=lambda i: i.get("source_id") in trial)[: args.limit]
    done = asyncio.run(enrich_with_llm(todo)) if todo else 0
    store.save_items(items)
    print(f"{done}/{len(todo)} items enriched")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
