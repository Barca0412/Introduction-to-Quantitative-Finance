"""The page data for 研报库 → 金融学会议: data/conferences/site.json (the paper list) and
data/conferences/dashboard.json (the AFA dashboard).

    python -m scripts.conferences.site_data [--all]

--all also lists papers the model has not described yet (for a local preview only); the dashboard
always counts only described papers for areas, methods and AI, and every paper for schools.
"""

from __future__ import annotations

import argparse
import json
import sys
from collections import Counter, defaultdict
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from . import collect
from .schools import school

SITE_FILE = collect.DATA_DIR / "site.json"
DASHBOARD_FILE = collect.DATA_DIR / "dashboard.json"
TOP_SCHOOLS = 20


def paper_schools(item: Dict[str, Any]) -> List[tuple]:
    """Distinct (school, in China) of a paper's authors, in author order."""
    out = []
    for a in item.get("authors") or []:
        name, china = school(a.get("org", ""))
        if name and name not in [n for n, _ in out]:
            out.append((name, china))
    return out


def authors_line(item: Dict[str, Any]) -> str:
    names = [a["name"] for a in item.get("authors") or []]
    return ", ".join(names[:4]) + (" 等" if len(names) > 4 else "")


def build_list(store: Dict[str, Any], confs: List[Dict[str, Any]], everything: bool = False) -> Dict[str, Any]:
    ids = {c["id"] for c in confs}
    shown = [it for it in store["items"] if it["src"] in ids and (it.get("keep") is True or everything)]
    shown.sort(key=lambda it: (it["date"], it["id"]), reverse=True)
    items = [{"d": it["date"], "s": it["src"], "y": it["year"], "t": it["title"], "tz": it.get("title_zh", ""),
              "u": it["url"], "a": authors_line(it), "z": it.get("zh", ""), "e": it.get("en", ""),
              "se": it.get("session", ""), **({"ai": 1} if it.get("ai") else {})} for it in shown]
    sources = []
    for c in confs:
        mine = [it for it in items if it["s"] == c["id"]]
        sources.append({"id": c["id"], "name": c["name"], "name_en": c["name_en"], "group": "conference",
                        "home": c["home"], "count": len(mine), "latest": mine[0]["d"] if mine else "",
                        "years": sorted({it["y"] for it in mine}, reverse=True)})
    return {"generated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "sources": sources, "items": items}


def build_dashboard(store: Dict[str, Any], conf: Dict[str, Any], domain_list: List[Dict[str, str]]) -> Dict[str, Any]:
    papers = [it for it in store["items"] if it["src"] == conf["id"]]
    years = sorted({it["year"] for it in papers})
    by_year: Dict[str, Any] = {}
    for y in years:
        mine = [it for it in papers if it["year"] == y]
        done = [it for it in mine if it.get("keep")]
        domains = Counter(d for it in done for d in it.get("domains") or [])
        methods = Counter(m for it in done for m in it.get("methods") or [])
        schools = Counter()
        china = []
        for it in mine:
            ss = paper_schools(it)
            schools.update(n for n, _ in ss)
            cn = [n for n, c in ss if c]
            if cn:
                china.append({"t": it["title"], "tz": it.get("title_zh", ""), "u": it["url"], "a": authors_line(it),
                              "sc": cn, **({"ai": 1} if it.get("ai") else {})})
        in_china = {n for it in mine for n, c in paper_schools(it) if c}
        sessions = defaultdict(list)
        for it in mine:
            sessions[it.get("session") or ""].append(it)
        session_list = []
        for name, rows in sessions.items():
            if not name:
                continue
            area = Counter(d for it in rows for d in (it.get("domains") or [])[:1]).most_common(1)
            session_list.append({"n": name, "c": len(rows), "d": area[0][0] if area else "",
                                 "ai": sum(1 for it in rows if it.get("ai"))})
        session_list.sort(key=lambda s: (-s["ai"], -s["c"], s["n"]))
        by_year[str(y)] = {
            "papers": len(mine), "described": len(done), "sessions": len(sessions), "schools": len(schools),
            "ai": sum(1 for it in done if it.get("ai")),
            "domains": dict(domains), "methods": dict(methods),
            "top": [[n, c, n in in_china] for n, c in schools.most_common(TOP_SCHOOLS)],
            "china": sorted(china, key=lambda x: x["sc"][0]),
            "sessionList": session_list,
        }
    return {"generated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "conf": conf["id"],
            "name": conf["name"], "name_en": conf["name_en"], "years": years,
            "domains": [{"id": d["id"], "zh": d["zh"]} for d in domain_list], "byYear": by_year}


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--all", action="store_true")
    args = parser.parse_args(argv)
    from .describe import domains
    confs, store = collect.load_sources(), collect.load_store()
    data = build_list(store, confs, args.all)
    SITE_FILE.parent.mkdir(parents=True, exist_ok=True)
    SITE_FILE.write_text(json.dumps(data, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"site.json: {len(data['items'])} papers")
    board = [c for c in confs if c.get("dashboard")]
    if board:
        dash = build_dashboard(store, board[0], domains())
        DASHBOARD_FILE.write_text(json.dumps(dash, ensure_ascii=False) + "\n", encoding="utf-8")
        for y in dash["years"]:
            b = dash["byYear"][str(y)]
            print(f"- {dash['name']} {y}: {b['papers']} papers, {b['sessions']} sessions, {b['schools']} schools, "
                  f"described {b['described']}, AI {b['ai']}, China {len(b['china'])}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
