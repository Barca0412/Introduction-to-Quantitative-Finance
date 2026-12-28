"""Report on the sources on trial (sources.yaml, trial: <start date>): what each would add to the site.

    python -m scripts.news.trial [--examples 2]

A source on trial is collected, gated and scored like the others, but site_data.py leaves its items
out. This report, written to the daily run's summary, says per source since its start: how many days
it was fetched and failed, how many items came in, passed the keyword gate, were scored and judged
relevant, and then, with its items put back, how many stories it would add on its own, how many
existing stories would get one more report, and how many would get the organisation's own release
(the site shows the most original report first). Reports of one event are put together as on the
site, by event key, then by the fixed rule of dedup.py (the LLM merge is not asked again here).
Internal only: nothing of it is shown on the site.
"""

from __future__ import annotations

import argparse
import json
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any, Dict, List, Optional

from . import dedup, store, weekly
from .site_data import OFFICIAL_GROUPS

TRIAL_DAYS = 7


def is_official(item: Dict[str, Any], sources: Dict[str, Dict[str, Any]]) -> bool:
    s = sources.get(item.get("source_id")) or {}
    return bool(s.get("official", s.get("group", item.get("group")) in OFFICIAL_GROUPS))


def week_events(items: List[Dict[str, Any]], week: str) -> List[Dict[str, Any]]:
    """The week's events with every source in, merged by event key and then by the fixed rule."""
    chosen = weekly.week_items(items, week)
    evts = weekly.events(chosen)
    merged = dedup.mapping(dedup.rule_groups(evts), evts)
    return weekly.events(dedup.apply(chosen, merged))


def report(items: List[Dict[str, Any]], sources: List[Dict[str, Any]], log: List[Dict[str, Any]],
           today: date, examples: int = 2) -> str:
    trial = {s["id"]: s for s in sources if s.get("trial")}
    if not trial:
        return ""
    by_id = {s["id"]: s for s in sources}
    stats: Dict[str, Counter] = {sid: Counter() for sid in trial}
    samples: Dict[str, List[str]] = defaultdict(list)
    errors: Dict[str, str] = {}

    for row in log:
        sid = row.get("source_id")
        if sid in trial and row.get("run_at", "")[:10] >= trial[sid]["trial"]:
            stats[sid]["ok" if row.get("ok") else "failed"] += 1
            if not row.get("ok"):
                errors[sid] = row.get("error", "")[:80]

    mine = [i for i in items if i.get("source_id") in trial
            and (i.get("fetched_at") or i["published"])[:10] >= trial[i["source_id"]]["trial"]]
    for i in mine:
        c = stats[i["source_id"]]
        c["items"] += 1
        c["gate"] += bool(i.get("gate"))
        c["scored"] += bool((i.get("enrich") or {}).get("by"))
        c["relevant"] += bool((i.get("enrich") or {}).get("by") and i.get("relevance", 0) >= weekly.MIN_RELEVANCE)

    mine_ids = {i["id"] for i in mine}
    weeks = sorted({weekly.local_day(i) for i in mine})
    mondays = sorted({(date.fromisoformat(d) - timedelta(days=date.fromisoformat(d).weekday())).isoformat() for d in weeks})
    for mon in mondays:
        for e in week_events(items, mon):
            ours = [r for r in e["reports"] if r["id"] in mine_ids]
            if not ours:
                continue
            others = [r for r in e["reports"] if r.get("source_id") not in trial]
            first = min(ours, key=lambda r: r["published"])
            sid = first["source_id"]
            official_now = any(is_official(r, by_id) for r in others)
            if not others:
                stats[sid]["new"] += 1
                if len(samples[sid]) < examples:
                    samples[sid].append((first.get("summary_zh") or first["title"]).strip())
            else:
                for s in {r["source_id"] for r in ours}:
                    stats[s]["more"] += 1
            if not official_now:
                for s in {r["source_id"] for r in ours if is_official(r, by_id)}:
                    stats[s]["official"] += 1

    lines = ["### 试跑信源（不上网站）", "",
             "| 信源 | 开始 | 抓取成功/失败（次） | 抓到 | 过预筛 | 已打分 | 判定相关 | 新增事件 | 给已有事件加报道 | 多出机构原文 |",
             "|---|---|---|---|---|---|---|---|---|---|"]
    for sid, s in trial.items():
        c = stats[sid]
        lines.append(f"| {s['name']} | {s['trial']} | {c['ok']}/{c['failed']} | {c['items']} | {c['gate']} | {c['scored']} "
                     f"| {c['relevant']} | {c['new']} | {c['more']} | {c['official']} |")
    lines.append("")
    lines.append("同一件事按事件键和固定规则合并（不再问大模型），数字是近似值。「多出机构原文」= 这件事原来没有机构自己的原文。")
    for sid, texts in samples.items():
        if texts:
            lines.append(f"- {trial[sid]['name']} 新增事件举例：" + "；".join(t[:60] for t in texts))
    for sid, err in errors.items():
        lines.append(f"- {trial[sid]['name']} 最近一次失败：{err}")
    due = [s["name"] for s in trial.values() if (today - date.fromisoformat(s["trial"])).days >= TRIAL_DAYS]
    if due:
        lines.append(f"- 已试跑满 {TRIAL_DAYS} 天、可以定去留：{'、'.join(due)}（留下的在 sources.yaml 里把 trial 改成 added）")
    return "\n".join(lines) + "\n"


def read_log(path: Path) -> List[Dict[str, Any]]:
    if not path.exists():
        return []
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--examples", type=int, default=2, help="new stories to quote per source")
    args = parser.parse_args(argv)
    text = report(store.load_items(), store.load_sources(), read_log(store.LOG_FILE),
                  datetime.now(weekly.CST).date(), args.examples)
    print(text or "没有试跑中的信源。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
