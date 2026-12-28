"""News items on disk, and the keyword gate that decides which items the LLM sees.

data/news/items.json   {"items": [...]}  every item ever collected (gitignored)
data/news/collect_log.jsonl   one line per source per run: counts or the error
"""

from __future__ import annotations

import json
import os
import re
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

import yaml

ROOT = Path(__file__).resolve().parents[2]
NEWS_DIR = Path(os.environ.get("NEWS_DATA_DIR") or ROOT / "data" / "news")
ITEMS_FILE = NEWS_DIR / "items.json"
LOG_FILE = NEWS_DIR / "collect_log.jsonl"
SOURCES_FILE = Path(__file__).resolve().parent / "sources.yaml"

GROUPS = ("regulator", "institution", "quant", "ai", "news_cn", "news_global")
TYPES = ("rss", "sitemap", "json", "html", "browser")
GATES = ("ai", "finance", "both", "none")


def load_sources(path: Path = SOURCES_FILE) -> List[Dict[str, Any]]:
    with open(path, encoding="utf-8") as fh:
        sources = yaml.safe_load(fh)["sources"]
    seen = set()
    for s in sources:
        for key in ("id", "name", "group", "type", "gate", "config"):
            if key not in s:
                raise ValueError(f"source {s.get('id')}: missing {key}")
        if s["id"] in seen:
            raise ValueError(f"duplicate source id {s['id']}")
        seen.add(s["id"])
        if s["group"] not in GROUPS or s["type"] not in TYPES or s["gate"] not in GATES:
            raise ValueError(f"source {s['id']}: bad group/type/gate")
        for key in ("trial", "added"):
            if key in s:
                s[key] = str(s[key])  # YAML reads 2026-12-28 as a date
                if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", s[key]):
                    raise ValueError(f"source {s['id']}: {key} must be a date (YYYY-MM-DD)")
        if "trial" in s and "added" in s:
            raise ValueError(f"source {s['id']}: trial and added together")
    return sources


# --------------------------------------------------------------------------
# Sources on trial (sources.yaml, trial: <start date>): collected and scored like the others, never shown.
# A source taken on (added: <date>) shows only what it published from that day on.
# --------------------------------------------------------------------------

def trial_ids(sources: List[Dict[str, Any]]) -> set:
    return {s["id"] for s in sources if s.get("trial")}


def shown_sources(sources: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """The sources the site counts and shows: all but those on trial."""
    return [s for s in sources if not s.get("trial")]


def visible_items(items: List[Dict[str, Any]], sources: List[Dict[str, Any]], day: Callable[[Dict[str, Any]], str]) -> List[Dict[str, Any]]:
    """The items the site may use: none from a source on trial, and from a source taken on only those
    of its `added` day or later (`day` gives an item's Beijing-time date), so that a finished week does
    not gain stories after its merges and 本周要闻 were settled."""
    trial = trial_ids(sources)
    added = {s["id"]: s["added"] for s in sources if s.get("added")}
    return [i for i in items if i.get("source_id") not in trial
            and (i.get("source_id") not in added or day(i) >= added[i["source_id"]])]


def load_items(path: Path = None) -> List[Dict[str, Any]]:
    path = path or ITEMS_FILE
    if not path.exists():
        return []
    with open(path, encoding="utf-8") as fh:
        return json.load(fh).get("items", [])


def save_items(items: List[Dict[str, Any]], path: Path = None) -> None:
    path = path or ITEMS_FILE
    path.parent.mkdir(parents=True, exist_ok=True)
    items = sorted(items, key=lambda i: i["published"], reverse=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps({"items": items}, ensure_ascii=False, indent=1), encoding="utf-8")
    tmp.replace(path)


def append_log(rows: List[Dict[str, Any]], path: Path = None) -> None:
    path = path or LOG_FILE
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "a", encoding="utf-8") as fh:
        for row in rows:
            fh.write(json.dumps(row, ensure_ascii=False) + "\n")


def merge(existing: List[Dict[str, Any]], new: List[Dict[str, Any]]) -> tuple:
    """Add new items by id. A known item is kept as it is (its enrichment too), except that
    a title guessed from a URL slug is replaced by a real one. Returns (items, added)."""
    by_id = {i["id"]: i for i in existing}
    added = 0
    for item in new:
        old = by_id.get(item["id"])
        if old is None:
            by_id[item["id"]] = item
            added += 1
        elif old.get("date_kind") == "lastmod" and item.get("date_kind") == "published":
            old.update(title=item["title"], summary=item["summary"] or old.get("summary", ""),
                       published=item["published"], date_kind="published")
    return list(by_id.values()), added


# --------------------------------------------------------------------------
# Keyword gate: cheap, generous; the LLM makes the real call
# --------------------------------------------------------------------------

AI_WORDS = re.compile(
    r"\bAI\b|A\.I\.|artificial intelligence|machine learning|\bLLMs?\b|large language model|generative|GenAI|"
    r"chatbot|agentic|\bagents?\b|copilot|ChatGPT|\bGPT|Claude|Gemini|OpenAI|Anthropic|DeepSeek|Nvidia|"
    r"人工智能|大模型|智能体|生成式|机器学习|算力|AIGC|模型|机器人|自动化", re.I)
FINANCE_WORDS = re.compile(
    r"bank|financ|fintech|payment|invest|trading|trader|insur|stock|fund|wall street|lend|loan|credit|"
    r"crypto|asset manag|wealth|broker|exchange|hedge|capital market|IPO|fraud|AML|compliance|regulat|"
    r"金融|银行|证券|保险|支付|基金|券商|理财|资管|量化|信贷|贷款|交易所|投资|股|监管|央行|反洗钱|风控|财富", re.I)


def gate_pass(item: Dict[str, Any], gate: str) -> bool:
    text = f"{item.get('title', '')} {item.get('summary', '')}"
    ai, fin = bool(AI_WORDS.search(text)), bool(FINANCE_WORDS.search(text))
    return {"none": True, "ai": ai, "finance": fin, "both": ai and fin}[gate]


_CLS_EN = re.compile(r"\b(?:Caixin(?: Global)?|Cailian ?She)\b", re.I)


def outlet_names(summary_en: str, *source_texts: Optional[str]) -> str:
    """财联社 is Cailian Press (as in sources.yaml). The model has called it Caixin, which is another outlet
    (财新), and spelled it "Cailianshe". Left alone when the source or the Chinese summary names 财新 too."""
    text = " ".join(t for t in source_texts if t)
    if "财联社" not in text or "财新" in text or "caixin" in text.lower():
        return summary_en
    return _CLS_EN.sub("Cailian Press", summary_en)
