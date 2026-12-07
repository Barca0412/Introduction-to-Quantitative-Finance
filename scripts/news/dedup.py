"""Merge reports of the same event that the per-item scoring gave different event keys.

Each item is scored on its own (enrich.py), so two outlets reporting one event often get
different keys ("nvidia-10q-delay", "nvidia-delays-quarterly-filing") and the page showed
the same story several times. Once per run and per week, after scoring:

  - with the LLM: it reads the week's events, one line each (id, date, English summary), and
    returns the groups of ids that report the same event. It only returns ids; checks below
    drop anything else (unknown ids, an id in two groups, dates more than 3 days apart).
    Then each group is checked again on its own (REVIEW): the LLM keeps only the ids that are
    the very same event, so two related stories it put together are split apart again (the
    first live run merged "Anthropic shares rose 8%" with "Anthropic joins the Nasdaq 100");
  - without the LLM: a fixed rule merges events within 2 days whose summaries share most of
    their words.

Merges of a finished week are kept as they were (data/news/merges.json), like 本周要闻.
A person can always split a wrong merge: data/news/hidden.yaml, keep_apart (keep_apart below).
"""

from __future__ import annotations

import asyncio
import json
import logging
import re
from datetime import date
from typing import Any, Dict, List, Optional

logger = logging.getLogger(__name__)

MAX_GAP_DAYS = 3        # a group's dates may differ by at most this much
RULE_GAP_DAYS = 2
RULE_OVERLAP = 0.6      # share of the shorter summary's words
MAX_LINES = 220

_WORD = re.compile(r"[a-z][a-z0-9$%.'-]{3,}|\d[\d.,]*")
_STOP = {"with", "that", "this", "from", "after", "over", "into", "amid", "their", "they", "have", "will", "about",
         "more", "than", "said", "says", "said.", "which", "while", "would", "could", "also", "were", "been", "being",
         "its", "it's", "has", "the", "and", "for", "reportedly", "report", "reports"}

PROMPT = """Below are this week's AI x finance news events, one per line: id | date | summary.
Some lines report the same real-world event (the same announcement, filing, deal, market move or
statement) and were written up separately from different outlets. Group the ids that report the
same event.

Do not group events that are only related: two different statements about one company, a
company's news and the market reaction on another day, or two separate deals are different events.
When unsure, leave them apart.

Return only JSON: {{"groups": [["id", "id", ...], ...]}}, each group with 2 or more ids. Ids that
are not the same as any other are left out.

{lines}"""

REVIEW = """These news lines were grouped as reports of the same event. Check them one by one.
Keep together only the lines that report the very same event: the same announcement, filing,
deal, statement or the same day's market move. Two different things about one company (a share
move and an index inclusion, a filing and a hearing) are NOT the same event.

Return only JSON: {{"groups": [["id", "id", ...], ...]}}: the subgroups that are the same event, each
with 2 or more ids; {{"groups": []}} if none of them are.

{lines}"""


def _day(e: Dict[str, Any]) -> date:
    from .weekly import local_day

    return date.fromisoformat(local_day(e["lead"]))


def words(text: str) -> set:
    return {w.strip(".,'") for w in _WORD.findall((text or "").lower())} - _STOP


def check_groups(raw: Any, evts: List[Dict[str, Any]]) -> List[List[str]]:
    """Keep only groups of 2+ known ids, each id once, with dates at most MAX_GAP_DAYS apart."""
    by_key = {e["key"]: e for e in evts}
    groups, used = [], set()
    for group in (raw or {}).get("groups") or [] if isinstance(raw, dict) else []:
        if not isinstance(group, list):
            continue
        ids = [str(i) for i in dict.fromkeys(group) if str(i) in by_key and str(i) not in used]
        if len(ids) < 2:
            continue
        days = [_day(by_key[i]) for i in ids]
        if (max(days) - min(days)).days > MAX_GAP_DAYS:
            continue
        used.update(ids)
        groups.append(ids)
    return groups


def rule_groups(evts: List[Dict[str, Any]]) -> List[List[str]]:
    """Without the LLM: events within RULE_GAP_DAYS whose English summaries (Chinese when there is
    none) share most of their words, joined transitively."""
    keyed = [(e["key"], _day(e), words(e["lead"].get("summary_en") or e["lead"].get("summary_zh", ""))) for e in evts]
    parent = {k: k for k, _, _ in keyed}

    def find(k):
        while parent[k] != k:
            parent[k] = parent[parent[k]]
            k = parent[k]
        return k

    for i, (a, da, wa) in enumerate(keyed):
        for b, db, wb in keyed[i + 1:]:
            if not wa or not wb or abs((da - db).days) > RULE_GAP_DAYS:
                continue
            if len(wa & wb) / min(len(wa), len(wb)) >= RULE_OVERLAP:
                parent[find(b)] = find(a)
    groups: Dict[str, List[str]] = {}
    for k, _, _ in keyed:
        groups.setdefault(find(k), []).append(k)
    return [g for g in groups.values() if len(g) > 1]


def _line(e: Dict[str, Any]) -> str:
    return f"{e['key']} | {_day(e).isoformat()} | {(e['lead'].get('summary_en') or e['lead'].get('summary_zh', '')).strip()}"


async def _json_groups(client, content: str, evts: List[Dict[str, Any]]) -> Optional[List[List[str]]]:
    for _ in range(2):
        reply = await client.call_llm([{"role": "user", "content": content}])
        try:
            return check_groups(json.loads(re.search(r"\{.*\}", reply, re.S).group(0)), evts)
        except (AttributeError, ValueError):
            continue
    return None


def review(groups: List[List[str]], answers: List[Optional[List[List[str]]]], evts: List[Dict[str, Any]]) -> List[List[str]]:
    """The groups that survive their own check: each group is replaced by the subgroups the
    review kept (ids outside the group are ignored); a group whose review failed is dropped."""
    out = []
    for group, answer in zip(groups, answers):
        if answer is None:
            continue
        inside = [e for e in evts if e["key"] in group]
        out += check_groups({"groups": [[k for k in g if k in group] for g in answer]}, inside)
    return out


async def _ask(evts: List[Dict[str, Any]]) -> Optional[List[List[str]]]:
    from scripts.arxiv_radar.config import LLM_API_KEY
    from scripts.arxiv_radar.llm_processor import LLMClient

    by_key = {e["key"]: e for e in evts}
    async with LLMClient(LLM_API_KEY, 1) as client:
        groups = await _json_groups(client, PROMPT.format(lines="\n".join(_line(e) for e in evts[:MAX_LINES])), evts)
        if groups is None:
            return None
        answers = []
        for group in groups:
            inside = [by_key[k] for k in group]
            answers.append(await _json_groups(client, REVIEW.format(lines="\n".join(_line(e) for e in inside)), inside))
    return review(groups, answers, evts)


def find_groups(evts: List[Dict[str, Any]], use_llm: bool = True) -> tuple:
    """(groups, how). The LLM when it answers usably, else the fixed rule."""
    if len(evts) < 2:
        return [], "不到两件，不用合并"
    if use_llm:
        from scripts.arxiv_radar.config import LLM_API_KEY

        if LLM_API_KEY:
            try:
                groups = asyncio.run(_ask(evts))
            except Exception as exc:  # network etc.
                logger.warning("LLM merge failed: %s", exc)
                groups = None
            if groups is not None:
                return groups, f"大模型合并了 {len(groups)} 组"
    groups = rule_groups(evts)
    return groups, f"没有调用大模型，按固定规则合并了 {len(groups)} 组"


def mapping(groups: List[List[str]], evts: List[Dict[str, Any]]) -> Dict[str, str]:
    """Event key -> the key it is merged into: the best-scored event of its group."""
    from .weekly import score

    by_key = {e["key"]: e for e in evts}
    out = {}
    for group in groups:
        lead = max(group, key=lambda k: (score(by_key[k]), -group.index(k)))
        out.update({k: lead for k in group if k != lead})
    return out


def keep_apart(merged: Dict[str, str], entries: List[List[str]], items: List[Dict[str, Any]]) -> Dict[str, str]:
    """The merge map with wrong merges split by hand (data/news/hidden.yaml, keep_apart).

    Each entry lists stories that must not be one event, by event key or by an original link
    (as shown on the page). Stories of an entry that ended up in the same event are separated:
    the event's lead (or the first listed) stays, the others become events of their own.
    """
    from .fetchers import normalize_url

    if not entries:
        return merged
    out = dict(merged)
    by_url = {normalize_url(i["url"]): i.get("event_key") or i["id"] for i in items if i.get("url")}
    for entry in entries:
        keys = []
        for value in entry or []:
            value = str(value).strip()
            key = by_url.get(normalize_url(value)) if value.startswith("http") else value
            if key and key not in keys:
                keys.append(key)
        together: Dict[str, List[str]] = {}
        for key in keys:
            together.setdefault(out.get(key, key), []).append(key)
        for lead, members in together.items():
            stay = lead if lead in members else members[0]
            for key in members:
                if key != stay:
                    out.pop(key, None)
    return out


def apply(items: List[Dict[str, Any]], merged: Dict[str, str]) -> List[Dict[str, Any]]:
    """The items with merged event keys (copies; the stored items keep their own keys)."""
    if not merged:
        return items
    return [dict(i, event_key=merged[i.get("event_key") or i["id"]]) if (i.get("event_key") or i["id"]) in merged else i
            for i in items]
