"""The page data for 研报库 → 学术论文 → 顶刊新论文: data/journals/site.json.

    python -m scripts.journals.site_data [--days 365] [--all]

Papers the model has written lines for (describe.py) and kept, published in the last N days, newest
first. --all also lists papers not described yet (for a local preview only). Papers tagged by tag.py
carry their tags in short keys (dz / de: the data description in Chinese / English), and "tags" lists the names of every id in use (tags.yaml).
Every paper gets `p`, the address of its own page on the site (/library/paper/<p>/), and `al`, all
its authors when the list line (`a`) shows only the first four; `ao` gives each author's institution,
in the authors' order, where the journal's page names them (collect.author_orgs).

Papers whose data was read from the full text (fulltext.py, item["data_full"]) carry a short `df`
in the list ({s, se: the sample; t, te: the period; src: the sources' names; n: [variables,
controls]}); everything else about them goes to data/journals/detail.json (slug -> sample, period,
selection steps, variables, controls, sources), which only the paper's own page reads at build
time. The sentence quoted from the paper stays in items.json: the site shows no text of the paper.

The same run writes data/journals/authors.json (scripts/journals/authors.py): the authors of the
Chinese journals' papers who get a page of their own, worked out again from the papers each time.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
import unicodedata
from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from . import authors, collect, tag

SITE_FILE = collect.DATA_DIR / "site.json"
DETAIL_FILE = collect.DATA_DIR / "detail.json"
FULL_VERSION = 2        # of item["data_full"] (fulltext.VERSION); older ones are not shown


SLUG_WORDS = 60


def slug(item: Dict[str, Any]) -> str:
    """The paper's address on the site: journal, the title's first words and a check of its id
    ("jf-the-real-channel-for-nominal-bond-stock-puzzles-3fa2c1"); a Chinese title has no words to
    use, so journal and a longer check ("jryj-9c1e04a7"). It depends only on the journal, the title
    and the id (DOI or page address), never on the date or on other papers, so it does not move
    when the list changes and no table of addresses has to be kept."""
    check = hashlib.sha1(item["id"].encode("utf-8")).hexdigest()
    title = item.get("title") or ""
    # Accents fold to plain letters; any other character outside ASCII (the typographic hyphen
    # of "Bond‐Stock", curly quotes) separates words like a space does.
    plain = "".join(c if c.isascii() else "" if unicodedata.combining(c) else " "
                    for c in unicodedata.normalize("NFKD", title))
    words = [] if re.search(r"[\u4e00-\u9fff]", title) else re.findall(r"[a-z0-9]+", plain.lower())
    if len(words) < 2:
        return f"{item['src']}-{check[:8]}"
    tail = ""
    for word in words:
        if len(tail) + len(word) + 1 > SLUG_WORDS:
            break
        tail = f"{tail}-{word}" if tail else word
    return f"{item['src']}-{tail or words[0][:SLUG_WORDS]}-{check[:6]}"


# item["tags"] key -> short key on the page
TAG_KEYS = {"fields": "f", "methods": "m", "data": "dt", "regions": "r"}


def tag_fields(item: Dict[str, Any], version: str) -> Dict[str, Any]:
    """The short keys the page reads; nothing for a paper not tagged with the current vocabulary."""
    t = item.get("tags") or {}
    if t.get("v") != version:
        return {}
    out: Dict[str, Any] = {short: t[key] for key, short in TAG_KEYS.items() if t.get(key)}
    if t.get("theory_zh"):
        out["th"], out["the"] = t["theory_zh"], t.get("theory_en", "")
    if t.get("datasets"):
        out["ds"] = t["datasets"]
    if t.get("new_data"):
        out["nd"] = 1
    if t.get("data_zh"):
        out["dz"], out["de"] = t["data_zh"], t.get("data_en", "")
    return out


def full_data(item: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    full = item.get("data_full") or {}
    return full if full.get("v") == FULL_VERSION and full.get("sample_zh") else None


def period(full: Dict[str, Any]) -> str:
    """The period in Chinese without the spaces the PDF's text leaves around digits ("2007年 1月至 2023年 6月")."""
    return re.sub(r"\s+", "", full.get("period_zh", ""))


def full_brief(full: Dict[str, Any]) -> Dict[str, Any]:
    """What the list and the drawer show of the data read from the full text."""
    return {"s": full["sample_zh"], "se": full.get("sample_en", ""), "t": period(full), "te": full.get("period_en", ""),
            "src": [s["name"] for s in full.get("sources", [])], "n": [len(full.get("variables", [])), len(full.get("controls", []))]}


DETAIL_KEYS = ("sample_zh", "sample_en", "period_zh", "period_en", "filters_zh", "filters_en", "variables", "controls", "sources")


# What the paper studies, its theory and its methods, read from the full text (scripts/journals/study.py,
# item["study_full"]); shown on the paper's own page only.
STUDY_VERSION = 2
STUDY_KEYS = ("question_zh", "question_en", "object_zh", "object_en", "theories", "model_zh", "model_en", "hypotheses",
              "contributions_zh", "contributions_en", "methods")


def study(item: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    read = item.get("study_full") or {}
    return {k: read[k] for k in STUDY_KEYS if read.get(k)} if read.get("v") == STUDY_VERSION and read.get("methods") else None


# The abstract as published, its Chinese translation (overseas papers) and the English abstract a
# Chinese journal publishes itself (scripts/journals/abstracts.py): item key -> key in detail.json.
ABSTRACT_KEYS = {"abstract": "ab", "abstract_zh": "abz", "abstract_en": "abe"}


def details(store: Dict[str, Any], shown: List[Dict[str, Any]]) -> Dict[str, Any]:
    """slug -> what only the paper's own page shows, for the papers on the page: the abstract (ab,
    abz, abe), the data read from the full text, without the quoted sentence and the page it is on, and
    what the paper studies, its theory and its methods (study)."""
    wanted = {it["p"] for it in shown}
    read = {it["p"] for it in shown if "df" in it}
    out = {}
    for item in store["items"]:
        key = slug(item)
        if key not in wanted:
            continue
        entry = {short: item[name] for name, short in ABSTRACT_KEYS.items() if item.get(name)}
        full = full_data(item)
        if full and key in read:
            entry.update({k: full[k] for k in DETAIL_KEYS if full.get(k)})
            if period(full):
                entry["period_zh"] = period(full)
        if study(item):
            entry["study"] = study(item)
        if entry:
            out[key] = entry
    return out


def shown_papers(store: Dict[str, Any], site: Dict[str, Any]) -> List[Dict[str, Any]]:
    """The papers on the page as items.json has them (authors, institutions, id), each with `p`, its slug."""
    wanted = {it["p"] for it in site["items"]}
    return [{**item, "p": slug(item)} for item in store["items"] if slug(item) in wanted]


def tag_names(items: List[Dict[str, Any]], vocabulary: Dict[str, Any]) -> Dict[str, Any]:
    """Names and counts of the ids in use, in the vocabulary's order, for the page's filters."""
    out: Dict[str, Any] = {"version": vocabulary["version"], "tagged": sum(1 for it in items if "f" in it)}
    for key, short in TAG_KEYS.items():
        counts: Dict[str, int] = {}
        for it in items:
            for i in it.get(short, []):
                counts[i] = counts.get(i, 0) + 1
        out[short] = [{"id": x["id"], "zh": x["zh"], "en": x["label_en"], "n": counts[x["id"]],
                       **({"g": x["group"]} if x.get("group") else {})} for x in vocabulary[key] if x["id"] in counts]
    return out


def build(store: Dict[str, Any], journals: List[Dict[str, Any]], today: date, days: int = 365, everything: bool = False) -> Dict[str, Any]:
    # A journal with its own `since` in sources.yaml is shown from that day on, the others for the rolling window.
    starts = {j["id"]: collect.window_start(j, today - timedelta(days=days)).isoformat() for j in journals}
    # A conference program is out before the meeting: its papers carry the opening day, up to 60 days ahead.
    ahead = (today + timedelta(days=60)).isoformat()
    ids = {j["id"] for j in journals}
    vocabulary = tag.vocab()
    shown = [it for it in store["items"]
             if it["src"] in ids and starts[it["src"]] <= it["date"] <= (ahead if it.get("conf") else today.isoformat())
             and (it.get("keep") is True or (everything and "keep" not in it))]
    shown.sort(key=lambda it: (it["date"], it["id"]), reverse=True)
    items = [{"p": slug(it), "d": it["date"], "s": it["src"], "t": it["title"], "tz": it.get("title_zh", ""), "te": it.get("title_en_journal") or it.get("title_en", ""),  # the journal's own English title before the model's
              # A page the journal has taken down is not linked ("u" empty); where the paper was printed stays ("ci").
              "u": "" if it.get("offline") else it["url"], "a": ", ".join(it.get("authors", [])[:4]) + (" 等" if len(it.get("authors", [])) > 4 else ""),
              "z": it.get("zh", ""), "e": it.get("en", ""), **({"al": it["authors"]} if len(it.get("authors", [])) > 4 else {}),
              **({"ao": it["orgs"]} if any(it.get("orgs") or []) else {}),
              **({"ai": 1} if it.get("ai") else {}),
              **({"ci": [it["cite"]["year"], it["cite"]["issue"], it["cite"].get("pages", "")]} if it.get("cite") else {}),
              **tag_fields(it, vocabulary["version"]),
              **({"df": full_brief(full_data(it))} if full_data(it) else {})} for it in shown]
    sources = []
    for j in journals:
        mine = [it for it in items if it["s"] == j["id"]]
        sources.append({"id": j["id"], "name": j["name"], "name_en": j["name_en"], "group": j["group"],
                        "home": j.get("home", ""), "count": len(mine), "latest": mine[0]["d"] if mine else ""})
    return {"generated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "days": days,
            "sources": sources, "tags": tag_names(items, vocabulary), "items": items}


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--days", type=int, default=365)
    parser.add_argument("--all", action="store_true")
    args = parser.parse_args(argv)
    store, journals = collect.load_store(), collect.load_sources()
    data = build(store, journals, datetime.now(timezone.utc).date(), args.days, args.all)
    detail = details(store, data["items"])
    SITE_FILE.parent.mkdir(parents=True, exist_ok=True)
    SITE_FILE.write_text(json.dumps(data, ensure_ascii=False) + "\n", encoding="utf-8")
    DETAIL_FILE.write_text(json.dumps(detail, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"site.json: {len(data['items'])} papers from {sum(1 for s in data['sources'] if s['count'])} journals")
    print(f"detail.json: {sum(1 for d in detail.values() if 'ab' in d)} papers with an abstract "
          f"({sum(1 for d in detail.values() if 'abz' in d)} with a Chinese translation), "
          f"{sum(1 for d in detail.values() if 'sample_zh' in d)} with data read from the full text, "
          f"{sum(1 for d in detail.values() if 'study' in d)} with question, theory and methods")
    print("\n".join(authors.summary(*authors.write(shown_papers(store, data), journals))))
    for s in data["sources"]:
        print(f"- {s['name']}: {s['count']} (latest {s['latest'] or '—'})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
