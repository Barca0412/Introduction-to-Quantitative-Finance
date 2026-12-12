"""The page data for 研报库 → 海外机构研究 → 最新研究: data/overseas/site.json.

    python -m scripts.overseas.site_data [--days 365] [--all]

Only articles the model kept (describe.py), published in the last N days, newest first. --all also
lists articles not described yet, without a type or a line (for a local preview only).
"""

from __future__ import annotations

import argparse
import json
import sys
from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from . import collect

SITE_FILE = collect.DATA_DIR / "site.json"


def build(store: Dict[str, Any], sources: List[Dict[str, Any]], today: date, days: int = 365, everything: bool = False) -> Dict[str, Any]:
    since = (today - timedelta(days=days)).isoformat()
    ids = {s["id"] for s in sources}
    shown = [it for it in store["items"]
             if it["src"] in ids and it["date"] >= since and (it.get("keep") is True or (everything and "keep" not in it))]
    shown.sort(key=lambda it: (it["date"], it["id"]), reverse=True)
    items = [{"d": it["date"], "s": it["src"], "t": it["title"], "tz": it.get("title_zh", ""), "u": it["url"], "k": it.get("kind", ""),
              "z": it.get("zh", ""), "e": it.get("en", "")} for it in shown]
    out_sources = []
    for s in sources:
        mine = [it for it in items if it["s"] == s["id"]]
        out_sources.append({"id": s["id"], "name": s["name"], "name_en": s["name_en"], "home": s["home"],
                            "count": len(mine), "latest": mine[0]["d"] if mine else ""})
    return {"generated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "days": days,
            "sources": out_sources, "items": items}


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--days", type=int, default=365)
    parser.add_argument("--all", action="store_true", help="also list articles not described yet (local preview)")
    args = parser.parse_args(argv)
    data = build(collect.load_store(), collect.load_sources(), datetime.now(timezone.utc).date(), args.days, args.all)
    SITE_FILE.parent.mkdir(parents=True, exist_ok=True)
    SITE_FILE.write_text(json.dumps(data, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"site.json: {len(data['items'])} articles from {sum(1 for s in data['sources'] if s['count'])} institutions")
    for s in data["sources"]:
        print(f"- {s['name']}: {s['count']} (latest {s['latest'] or '—'})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
