"""SSRN working papers, read from Crossref (user, 2026-12-13: SSRN in the radar).

    python -m scripts.arxiv_radar.ssrn --since 2026-12-10 --dry-run   # list + rule filter, no LLM
    python -m scripts.arxiv_radar.ssrn --since 2026-12-10             # ... + enrich + merge

The SSRN site itself is never read: its terms forbid automated access. SSRN registers a DOI
for every paper with Crossref (prefix 10.2139, type posted-content, with title, authors and
usually the abstract), about 400 new papers a day across all disciplines.

1. List: Crossref works with prefix 10.2139 created since ``--since``, cursor paging,
   500 per request. No e-mail in the request; the User-Agent names only the site.
2. Rule filter: AI / ML terms (same pattern as the venue library) and finance terms
   (config.FINANCE_TERM_PATTERN) in title or abstract, abstract >= 80 characters.
   Unlike NBER (all economics), SSRN has every discipline, so the finance rule is needed
   to keep the LLM bill small. The LLM then decides relevance as for arXiv.
3. Papers whose title the radar already has (an arXiv or NBER version) are skipped.
   The rest join with id "ssrn:1234567", DOI 10.2139/ssrn.1234567, journal_ref
   "SSRN Working Paper 1234567" (venue: working paper, finance-econ), the SSRN paper page
   as abs_link (a link only, never fetched) and no PDF link.
4. Papers looked at and rejected are remembered in data/ssrn_seen.json (kept in the
   Actions cache), so a daily run that looks back a week does not judge them again.
   Entries older than SEEN_KEEP_DAYS are dropped.
"""

from __future__ import annotations

import argparse
import asyncio
import html
import json
import logging
import re
import time
from datetime import date, timedelta
from typing import Any, Dict, Iterable, List, Optional, Tuple
from urllib.parse import urlencode

from . import venue_library as L
from .config import DATA_DIR, FINANCE_TERM_PATTERN, LLM_API_KEY
from .storage import load_papers

logger = logging.getLogger(__name__)

PREFIX = "10.2139"
WORKS_URL = "https://api.crossref.org/works?"
PAGE_URL = "https://papers.ssrn.com/sol3/papers.cfm?abstract_id={number}"
SEEN_FILE = DATA_DIR / "ssrn_seen.json"
SEEN_KEEP_DAYS = 120
ROWS = 500
DELAY = 1.0
MIN_ABSTRACT = 80
_NUMBER = re.compile(r"^10\.2139/ssrn\.(\d+)$", re.I)


def ssrn_number(doi: str) -> str:
    """'10.2139/ssrn.7808219' -> '7808219'; '' for anything else."""
    found = _NUMBER.match((doi or "").strip())
    return found.group(1) if found else ""


def plain(text: str) -> str:
    """Text without tags and entities. Some SSRN records are escaped twice ("&amp;nbsp;")."""
    text = re.sub(r"<[^>]+>", " ", text or "")
    for _ in range(2):
        text = html.unescape(text)
    return " ".join(re.sub(r"<[^>]+>", " ", text).split())


def clean_abstract(text: str) -> str:
    """Crossref abstracts are JATS XML (<jats:p>, <jats:italic>, ...): plain text."""
    return plain(re.sub(r"<jats:title>.*?</jats:title>", " ", text or "", flags=re.S | re.I))  # "Abstract" heading


def _date(parts: Optional[Dict[str, Any]]) -> str:
    try:
        y, m, d = ((parts or {}).get("date-parts") or [[]])[0][:3]
        return f"{int(y):04d}-{int(m):02d}-{int(d):02d}"
    except (TypeError, ValueError, IndexError):
        return ""


def parse_item(item: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """Number, title, authors, date and abstract of one Crossref record, or None if it is
    not an SSRN paper."""
    number = ssrn_number(item.get("DOI", ""))
    if not number:
        return None
    authors = []
    for a in item.get("author") or []:
        name = " ".join(f"{a.get('given', '')} {a.get('family', '')}".split()) or str(a.get("name") or "").strip()
        if name:
            authors.append(name)
    return {
        "number": number,
        "title": plain((item.get("title") or [""])[0]),
        "authors": authors,
        # "posted" and "issued" carry only the year; "created" is the day SSRN registered it.
        "date": _date(item.get("created")) or _date(item.get("posted")),
        "abstract": clean_abstract(item.get("abstract") or ""),
    }


def gate(paper: Dict[str, Any]) -> Dict[str, bool]:
    """Rule flags: AI terms, finance terms, an abstract long enough for the LLM."""
    text = f"{paper['title']} {paper['abstract']}"
    return {
        "ai": bool(L.AI_TERM_PATTERN.search(text)),
        "fin": bool(FINANCE_TERM_PATTERN.search(text)),
        "abstract": len(paper["abstract"]) >= MIN_ABSTRACT,
    }


def to_record(paper: Dict[str, Any]) -> Dict[str, Any]:
    number = paper["number"]
    return {
        "id": f"ssrn:{number}",
        "title": paper["title"],
        "abstract": paper["abstract"],
        "authors": [{"name": a} for a in paper["authors"]],
        "categories": [],
        "published_date": paper["date"],
        "pdf_link": "",
        "abs_link": PAGE_URL.format(number=number),
        "doi": f"{PREFIX}/ssrn.{number}",
        "journal_ref": f"SSRN Working Paper {number}",
        "source": "ssrn",
        "tags": [], "keywords": [], "summary_zh": "", "affiliation": "",
    }


def list_items(since: str, until: str = "", budget_s: float = 0) -> Tuple[List[Dict[str, Any]], str]:
    """Crossref records created from ``since`` (to ``until``), and why listing stopped early ('' if not)."""
    deadline = time.monotonic() + budget_s if budget_s > 0 else None
    filters = f"prefix:{PREFIX},type:posted-content,from-created-date:{since}"
    if until:
        filters += f",until-created-date:{until}"
    out: List[Dict[str, Any]] = []
    cursor = "*"
    while cursor:
        if deadline is not None and time.monotonic() > deadline:
            return out, "time budget"
        query = urlencode({"filter": filters, "rows": ROWS, "cursor": cursor,
                           "select": "DOI,title,author,abstract,created,posted"})
        try:
            data = L._json(WORKS_URL + query)
        except RuntimeError as exc:
            return out, str(exc)
        if data is None:
            return out, "Crossref did not answer"
        message = data.get("message") or {}
        items = message.get("items") or []
        if not items:
            break
        out.extend(items)
        if len(out) % 2000 < ROWS:
            logger.info("SSRN: %s of %s records listed", len(out), message.get("total-results"))
        cursor = message.get("next-cursor")
        time.sleep(DELAY)
    return out, ""


def load_seen() -> Dict[str, Any]:
    try:
        return json.loads(SEEN_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def save_seen(seen: Dict[str, Any], today: Optional[date] = None) -> None:
    floor = ((today or date.today()) - timedelta(days=SEEN_KEEP_DAYS)).isoformat()
    kept = {k: v for k, v in seen.items() if str(v.get("date") or "9999") >= floor}
    SEEN_FILE.parent.mkdir(parents=True, exist_ok=True)
    SEEN_FILE.write_text(json.dumps(kept, indent=0), encoding="utf-8")


def select(items: Iterable[Dict[str, Any]], radar: List[Dict[str, Any]], seen: Dict[str, Any]
           ) -> Tuple[List[Dict[str, Any]], Dict[str, int]]:
    """Records of AI x finance candidates not in the radar yet; ``seen`` gets the rejected ones."""
    have_ids = {str(p.get("id")) for p in radar}
    have_titles = {L.title_key(p.get("title", "")) for p in radar}
    counts = {"listed": 0, "new": 0, "ai": 0, "ai_and_finance": 0, "short_abstract": 0, "already_in_radar_by_title": 0}
    records: Dict[str, Dict[str, Any]] = {}
    for item in items:
        paper = parse_item(item)
        if paper is None:
            continue
        counts["listed"] += 1
        number = paper["number"]
        if f"ssrn:{number}" in have_ids or number in seen or number in records:
            continue
        counts["new"] += 1
        flags = gate(paper)
        counts["ai"] += flags["ai"]
        counts["ai_and_finance"] += flags["ai"] and flags["fin"]
        dup = L.title_key(paper["title"]) in have_titles
        if flags["ai"] and flags["fin"] and not flags["abstract"]:
            counts["short_abstract"] += 1
        if flags["ai"] and flags["fin"] and dup:
            counts["already_in_radar_by_title"] += 1
        if all(flags.values()) and not dup:
            # Not remembered as seen: once merged its id is in the radar; if the LLM run
            # fails it is looked at again next time.
            records[number] = to_record(paper)
        else:
            seen[number] = {**flags, "dup": dup, "date": paper["date"]}
    counts["candidates"] = len(records)
    return list(records.values()), counts


def collect(since: str, until: str = "", budget_s: float = 0) -> Tuple[List[Dict[str, Any]], Dict[str, Any]]:
    items, stopped = list_items(since, until, budget_s)
    seen = load_seen()
    records, counts = select(items, load_papers().get("papers", []), seen)
    save_seen(seen)
    if stopped:
        logger.warning("SSRN: listing stopped early (%s); the rest is listed next run", stopped)
    logger.info("SSRN since %s: %s", since, counts)
    return records, {**counts, "stopped": stopped}


def main(argv: Optional[List[str]] = None) -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s")
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--since", default=(date.today() - timedelta(days=7)).isoformat(), help="YYYY-MM-DD (created on or after)")
    parser.add_argument("--until", default="", help="YYYY-MM-DD (created on or before; empty = today)")
    parser.add_argument("--dry-run", action="store_true", help="list and filter only, no LLM, seen-list unchanged")
    parser.add_argument("--budget-minutes", type=float, default=10, help="stop listing after this long (0 = no limit)")
    args = parser.parse_args(argv)

    if args.dry_run:
        items, stopped = list_items(args.since, args.until, args.budget_minutes * 60)
        records, counts = select(items, load_papers().get("papers", []), load_seen())
        summary = {**counts, "stopped": stopped}
    else:
        records, summary = collect(args.since, args.until, budget_s=args.budget_minutes * 60)
    print(json.dumps({**summary, "examples": [r["title"] for r in records[:15]]}, ensure_ascii=False, indent=1))
    if args.dry_run or not records:
        return
    if not LLM_API_KEY:
        raise SystemExit("LLM_API_KEY is not set: run with --dry-run, or export the key.")
    from .fetch_papers import run_pipeline

    asyncio.run(run_pipeline(fetched=records))


if __name__ == "__main__":
    main()
