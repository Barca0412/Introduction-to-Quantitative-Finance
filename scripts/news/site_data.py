"""The data behind the news pages (/news/ and /en/news/): data/news/site.json.

    python -m scripts.news.site_data [--no-llm]

From the scored items (enrich.py) it keeps the relevant ones (relevance >= 2), merges
reports of the same event within a week (weekly.events), and writes one record per
event: the day, the kind of news, the checked one-sentence summaries in Chinese and
English, and the links to every source (official ones first). The site build
(scripts/site/news_pages.mjs) turns this file into pages; it writes no text itself.

Each week is one issue. First, reports of the same event that got different keys are merged
(dedup.py); then 本周要闻 (1-5 events) is picked by the LLM from the best-scored events
(picks.py). Both are kept as they were once a week has ended (data/news/merges.json,
data/news/picks.json); the current week's are worked out again on every run.
"""

from __future__ import annotations

import argparse
import json
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

from . import dedup, store, weekly

SITE_FILE = store.NEWS_DIR / "site.json"
PICKS_FILE = store.NEWS_DIR / "picks.json"
MERGES_FILE = store.NEWS_DIR / "merges.json"
# The takedown list, in git (not with the collected data): keep_apart splits wrong merges here.
HIDDEN_FILE = store.ROOT / "data" / "news" / "hidden.yaml"
# Issue 1 is the week of this Monday; earlier weeks are not published.
NEWS_SINCE = "2026-11-30"
MAX_LINKS = 5
KINDS = ("regulation", "institution", "product", "capital", "research")


def monday(day: str) -> str:
    d = date.fromisoformat(day)
    return (d - timedelta(days=d.weekday())).isoformat()


def week_id(mon: str) -> str:
    """ISO week id, as the paper radar writes it: '2026-w49'."""
    year, number, _ = date.fromisoformat(mon).isocalendar()
    return f"{year}-w{number:02d}"


def issue(mon: str) -> int:
    return (date.fromisoformat(mon) - date.fromisoformat(NEWS_SINCE)).days // 7 + 1


def kind_of(item: Dict[str, Any]) -> str:
    """Items scored before "kind" existed: regulation stays regulation, the rest is industry news."""
    kind = item.get("kind")
    if kind in KINDS:
        return kind
    return "regulation" if item.get("section") == "regulation" else "institution"


OFFICIAL_GROUPS = ("regulator", "institution", "ai")


def source_info() -> Dict[str, Dict[str, Any]]:
    """Per source id: the English name, whether it is the organisation's own release, and
    whether the original is behind a paywall (sources.yaml)."""
    return {s["id"]: {"name_en": s.get("name_en") or s["name"],
                      "official": bool(s.get("official", s["group"] in OFFICIAL_GROUPS)),
                      "paywall": bool(s.get("paywall"))} for s in store.load_sources()}


def event_record(event: Dict[str, Any], week: str, sources: Optional[Dict[str, Dict[str, Any]]] = None) -> Dict[str, Any]:
    lead = event["lead"]
    sources = sources or {}
    links, seen = [], set()
    for report in event["reports"]:
        if report["url"] in seen or report["source_name"] in {link["name"] for link in links}:
            continue
        seen.add(report["url"])
        info = sources.get(report.get("source_id")) or {}
        links.append({"name": report["source_name"], "name_en": info.get("name_en", report["source_name"]),
                      "url": report["url"], "title": report["title"],
                      "lang": report.get("lang", "en"), "official": info.get("official", report.get("group") in OFFICIAL_GROUPS),
                      "paywall": info.get("paywall", False)})
    sources = len({r["source_name"] for r in event["reports"]})
    return {
        "key": event["key"],
        "week": week_id(week),
        "day": min(weekly.local_day(r) for r in event["reports"]),
        "kind": kind_of(lead),
        "importance": event["importance"],
        "relevance": event["relevance"],
        "score": weekly.score(event),
        "zh": lead.get("summary_zh", "").strip(),
        # stored summaries from before the rule in enrich.py are put right here
        "en": store.outlet_names(lead.get("summary_en", "").strip(), lead.get("source_name"), lead.get("title"),
                                 lead.get("summary"), lead.get("summary_zh")),
        "domains": event["domains"],
        "sources": sources,
        "links": links[:MAX_LINKS],
    }


def load_picks(path: Path = None) -> Dict[str, Any]:
    path = path or PICKS_FILE
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}


def load_merges(path: Path = None) -> Dict[str, Any]:
    path = path or MERGES_FILE
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}


def load_keep_apart(path: Path = None) -> List[List[str]]:
    """keep_apart in data/news/hidden.yaml: lists of stories (event keys or original links) that
    must not be merged into one event."""
    import yaml

    path = path or HIDDEN_FILE
    if not path.exists():
        return []
    entries = (yaml.safe_load(path.read_text(encoding="utf-8")) or {}).get("keep_apart") or []
    return [[str(v) for v in entry] for entry in entries if isinstance(entry, list) and len(entry) >= 2]


def merged_events(week_items: List[Dict[str, Any]], stored: Dict[str, Any], use_llm: bool,
                  keep: Optional[List[List[str]]] = None, reuse: bool = False) -> tuple:
    """(events, merge record, merge map in effect). A stored final record (with `reuse`, any
    stored record) is applied as it is; otherwise the groups are worked out again. The record
    keeps the merges as found; keep_apart is applied on top each time, so removing an entry
    from the list brings the merge back."""
    if stored.get("final") or (reuse and "map" in stored):
        record = stored
    else:
        evts = weekly.events(week_items)
        groups, how = dedup.find_groups(evts, use_llm)
        record = {"map": dedup.mapping(groups, evts), "groups": groups, "how": how}
    merged = dedup.keep_apart(record.get("map") or {}, keep or [], week_items)
    return weekly.events(dedup.apply(week_items, merged)), record, merged


def pick(evts: List[Dict[str, Any]], use_llm: bool) -> Dict[str, Any]:
    if not evts:
        return {"ids": [], "how": "没有候选"}
    top, how = weekly.pick_top(evts, use_llm)
    return {"ids": [e["key"] for e in top], "how": how}


def build(items: List[Dict[str, Any]], picks: Dict[str, Any], today: date, use_llm: bool = True,
          n_sources: int = 0, merges: Optional[Dict[str, Any]] = None,
          keep: Optional[List[List[str]]] = None, reuse: bool = False) -> Dict[str, Any]:
    """(site data). `picks` and `merges` are updated in place: the current week's are worked out
    again, a finished week's only once (after it ended). With `reuse` (a rebuild after the
    takedown list changed) every stored merge and pick is used as it is and nothing is asked."""
    merges = {} if merges is None else merges
    weeks_out, events_out = [], []
    sources = source_info()
    start = date.fromisoformat(NEWS_SINCE)
    current = date.fromisoformat(monday(today.isoformat()))
    mon = start
    while mon <= current:
        week = mon.isoformat()
        end = (mon + timedelta(days=6)).isoformat()
        collected = [i for i in items if week <= weekly.local_day(i) <= end]
        wid = week_id(week)
        finished = today.isoformat() > end
        evts, merge, merged = merged_events(weekly.week_items(items, week), merges.get(wid) or {}, use_llm, keep, reuse)
        if not merge.get("final") and not reuse:
            merges[wid] = dict(merge, final=finished, at=today.isoformat())
        stored = picks.get(wid) or {}
        if not stored.get("final") and not (reuse and "ids" in stored):
            stored = dict(pick(evts, use_llm), final=finished, at=today.isoformat())
            picks[wid] = stored
        keys = {e["key"] for e in evts}
        records = [event_record(e, week, sources) for e in evts]
        events_out += records
        weeks_out.append({
            "id": wid, "issue": issue(week), "from": week, "to": end, "current": not finished,
            "collected": len(collected),
            "sources": len({i["source_id"] for i in collected}),
            "sources_total": n_sources,
            "relevant": len(weekly.week_items(items, week)),
            "events": len(records),
            "picks": list(dict.fromkeys(m for m in (merged.get(k, k) for k in stored.get("ids", [])) if m in keys)),
        })
        mon += timedelta(days=7)
    weeks_out.reverse()
    events_out.sort(key=lambda e: (e["day"], e["score"]), reverse=True)
    return {
        "generated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "today": today.isoformat(),
        "since": NEWS_SINCE,
        "weeks": weeks_out,
        "events": events_out,
    }


def write_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    tmp.replace(path)


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--no-llm", action="store_true", help="pick 本周要闻 by the fixed rule")
    parser.add_argument("--reuse", action="store_true",
                        help="rebuild only: use the stored merges and picks as they are (after the takedown list changed)")
    args = parser.parse_args(argv)
    picks, merges, keep = load_picks(), load_merges(), load_keep_apart()
    data = build(store.load_items(), picks, datetime.now(weekly.CST).date(), not args.no_llm and not args.reuse,
                 len(store.load_sources()), merges, keep, args.reuse)
    if keep:
        print(f"keep_apart: {len(keep)} entries from {HIDDEN_FILE.name}")
    write_json(SITE_FILE, data)
    write_json(PICKS_FILE, picks)
    write_json(MERGES_FILE, merges)
    for wid, merge in merges.items():
        if not merge.get("final"):
            print(f"{wid}: {merge.get('how', '')}")
    print(f"{len(data['events'])} events in {len(data['weeks'])} weeks written to {SITE_FILE}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
