"""Daily news collection for the weekly AI x finance digest.

    python -m scripts.news.collect [--days 8] [--only cnbc-tech,yicai]

Fetches every source in sources.yaml once, keeps items from the last --days days,
adds new ones to data/news/items.json and marks which pass the keyword gate
("gate": true means the LLM will look at it). One failing source never stops the
others; each run appends per-source counts or errors to data/news/collect_log.jsonl.
"""

from __future__ import annotations

import argparse
import logging
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from . import fetchers, store

logger = logging.getLogger(__name__)


def collect(sources: List[Dict[str, Any]], items: List[Dict[str, Any]], since: datetime,
            fetch: Optional[Dict[str, Any]] = None) -> tuple:
    """Returns (items, log rows). `fetch` overrides fetchers.FETCHERS (tests)."""
    fetch = fetch or fetchers.FETCHERS
    known = {i["id"] for i in items}
    log = []
    run_at = fetchers.to_iso(datetime.now(timezone.utc))
    for source in sources:
        row = {"run_at": run_at, "source_id": source["id"], "type": source["type"]}
        try:
            kwargs = {"known": known} if source["type"] == "sitemap" else {}
            new = fetch[source["type"]](source, since, **kwargs)
            for item in new:
                item["gate"] = store.gate_pass(item, source["gate"])
            items, added = store.merge(items, new)
            known |= {i["id"] for i in new}
            row.update(ok=True, fetched=len(new), added=added, gate=sum(1 for i in new if i["gate"]))
            logger.info("%-20s fetched %3d  new %3d  gate %3d", source["id"], len(new), added, row["gate"])
        except Exception as exc:  # one broken source must not stop the run
            row.update(ok=False, error=f"{type(exc).__name__}: {exc}"[:300])
            logger.warning("%-20s FAILED %s", source["id"], row["error"])
        log.append(row)
    return items, log


def main(argv: Optional[List[str]] = None) -> int:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s")
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--days", type=int, default=8, help="keep items published in the last N days")
    parser.add_argument("--only", default="", help="comma-separated source ids")
    args = parser.parse_args(argv)

    sources = store.load_sources()
    if args.only:
        wanted = set(args.only.split(","))
        sources = [s for s in sources if s["id"] in wanted]
    since = datetime.now(timezone.utc) - timedelta(days=args.days)
    items, log = collect(sources, store.load_items(), since)
    store.save_items(items)
    store.append_log(log)
    failed = [r["source_id"] for r in log if not r["ok"]]
    print(f"{len(items)} items stored; {sum(r.get('added', 0) for r in log)} new; "
          f"failed sources: {', '.join(failed) or 'none'}")
    return 1 if failed and len(failed) == len(log) else 0


if __name__ == "__main__":
    raise SystemExit(main())
