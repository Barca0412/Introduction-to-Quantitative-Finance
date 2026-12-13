"""The page data for 研报库 → 学术论文 → 顶刊新论文: data/journals/site.json.

    python -m scripts.journals.site_data [--days 365] [--all]

Papers the model has written lines for (describe.py) and kept, published in the last N days, newest
first. --all also lists papers not described yet (for a local preview only).
"""

from __future__ import annotations

import argparse
import json
import sys
from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from . import collect

SITE_FILE = collect.DATA_DIR / "site.json"


def build(store: Dict[str, Any], journals: List[Dict[str, Any]], today: date, days: int = 365, everything: bool = False) -> Dict[str, Any]:
    since = (today - timedelta(days=days)).isoformat()
    # A conference program is out before the meeting: its papers carry the opening day, up to 60 days ahead.
    ahead = (today + timedelta(days=60)).isoformat()
    ids = {j["id"] for j in journals}
    shown = [it for it in store["items"]
             if it["src"] in ids and since <= it["date"] <= (ahead if it.get("conf") else today.isoformat())
             and (it.get("keep") is True or (everything and "keep" not in it))]
    shown.sort(key=lambda it: (it["date"], it["id"]), reverse=True)
    items = [{"d": it["date"], "s": it["src"], "t": it["title"], "tz": it.get("title_zh", ""), "te": it.get("title_en", ""),
              "u": it["url"], "a": ", ".join(it.get("authors", [])[:4]) + (" 等" if len(it.get("authors", [])) > 4 else ""),
              "z": it.get("zh", ""), "e": it.get("en", ""), **({"ai": 1} if it.get("ai") else {})} for it in shown]
    sources = []
    for j in journals:
        mine = [it for it in items if it["s"] == j["id"]]
        sources.append({"id": j["id"], "name": j["name"], "name_en": j["name_en"], "group": j["group"],
                        "home": j.get("home", ""), "count": len(mine), "latest": mine[0]["d"] if mine else ""})
    return {"generated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "days": days,
            "sources": sources, "items": items}


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--days", type=int, default=365)
    parser.add_argument("--all", action="store_true")
    args = parser.parse_args(argv)
    data = build(collect.load_store(), collect.load_sources(), datetime.now(timezone.utc).date(), args.days, args.all)
    SITE_FILE.parent.mkdir(parents=True, exist_ok=True)
    SITE_FILE.write_text(json.dumps(data, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"site.json: {len(data['items'])} papers from {sum(1 for s in data['sources'] if s['count'])} journals")
    for s in data["sources"]:
        print(f"- {s['name']}: {s['count']} (latest {s['latest'] or '—'})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
