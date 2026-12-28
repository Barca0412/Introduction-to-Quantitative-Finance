"""The weekly "全球 AI × 金融" draft: news (this module) + papers (scripts/arxiv_radar/digest.py).

    python -m scripts.news.weekly [--week 2026-11-16] [--no-llm] [--papers-from FILE]

Sections:
  本周要闻       1-5 events the LLM picks (picks.py) from the best-scored ones
  产业资讯       industry news, one line each, the finance area in braces in front
  监管与政策     regulators, governments, courts, rules and liability
  研究           papers grouped by AI method, 本周必读 picked by the LLM (research.py)

Everything in the news sections is written by the program from the enriched items: the
one-sentence summary checked by enrich.py, the source name and the original link. The
LLM only chooses which events lead (by id); it writes no text here, so no fact or
number can come from anywhere but the source item.

Output: docs/weekly/drafts/<year>-W<nn>.md, marked "机器起草，待人工审核".
docs/weekly/drafts/ is excluded from the site build (srcExclude): a draft is published
only when a reviewer moves it to docs/weekly/ in a reviewed pull request.
"""

from __future__ import annotations

import argparse
import re
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from . import picks, store

ROOT = Path(__file__).resolve().parents[2]
DRAFTS_DIR = ROOT / "docs" / "weekly" / "drafts"
CST = timezone(timedelta(hours=8))
MIN_RELEVANCE = 2
MAX_INDUSTRY = 12
MAX_REGULATION = 8
# Who reports an event first matters less than who the event is about: the official
# source (the regulator, the bank, the AI company) is linked first, then the media.
GROUP_ORDER = {"regulator": 0, "institution": 1, "quant": 2, "ai": 3, "news_cn": 4, "news_global": 5}


def local_day(item: Dict[str, Any]) -> str:
    published = datetime.fromisoformat(item["published"].replace("Z", "+00:00"))
    return published.astimezone(CST).date().isoformat()


def week_items(items: List[Dict[str, Any]], week: str) -> List[Dict[str, Any]]:
    """Enriched, relevant items whose Beijing-time date falls in the week (Mon-Sun)."""
    end = (date.fromisoformat(week) + timedelta(days=6)).isoformat()
    return [i for i in items
            if (i.get("enrich") or {}).get("by") and i.get("relevance", 0) >= MIN_RELEVANCE
            and week <= local_day(i) <= end]


def events(items: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Reports of the same event (same event_key) become one event with several links."""
    groups: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    for item in items:
        groups[item.get("event_key") or item["id"]].append(item)
    out = []
    for key, reports in groups.items():
        reports.sort(key=lambda i: (GROUP_ORDER.get(i["group"], 9), -i.get("relevance", 0),
                                    -i.get("importance", 1), i["published"]))
        lead = reports[0]
        section = "regulation" if any(r["section"] == "regulation" for r in reports) else "industry"
        out.append({
            "key": key, "lead": lead, "reports": reports, "section": section,
            "importance": max(r.get("importance", 1) for r in reports),
            "relevance": max(r.get("relevance", 0) for r in reports),
            "domains": sorted({d for r in reports for d in r.get("finance_domains") or []}),
        })
    out.sort(key=lambda e: (-score(e), e["lead"]["published"]))
    return out


def score(event: Dict[str, Any]) -> int:
    """Importance first, then relevance, then how many sources report it (capped at 5)."""
    sources = len({r["source_name"] for r in event["reports"]})
    return event["importance"] * 10 + event["relevance"] * 3 + min(sources, 5)


def domain_tag(ids: List[str]) -> str:
    """「市场结构与行为」: the finance area, in front of the line."""
    from scripts.arxiv_radar.enrich import taxonomy

    names = {d["id"]: d["zh"] for d in taxonomy()["finance_domains"]}
    return "「" + "、".join(names.get(i, i) for i in ids) + "」" if ids else ""


def sources_line(event: Dict[str, Any], limit: int = 3) -> str:
    links, seen = [], set()
    for report in event["reports"]:
        if report["source_name"] in seen:
            continue
        seen.add(report["source_name"])
        links.append(f"[{report['source_name']}]({report['url']})")
    more = len(links) - limit
    return "、".join(links[:limit]) + (f" 等 {len(links)} 家" if more > 0 else "")


def event_line(event: Dict[str, Any]) -> str:
    tag = domain_tag(event["domains"])
    return f"- {tag + ' ' if tag else ''}{event['lead']['summary_zh'].rstrip('。')}。来源：{sources_line(event)}"


def pick_top(evts: List[Dict[str, Any]], use_llm: bool) -> Tuple[List[Dict[str, Any]], str]:
    """本周要闻: 1-5 events chosen by the LLM from the 15 best-scored; without the LLM,
    the events marked importance 3 (at least the best one)."""
    pool = evts[:15]
    candidates = [{"id": e["key"], "summary_zh": e["lead"]["summary_zh"], "section": e["section"],
                   "importance": e["importance"], "relevance": e["relevance"],
                   "sources": [r["source_name"] for r in e["reports"]]} for e in pool]
    ids, how = picks.choose(candidates, "本周要闻",
                            "对金融机构、市场或监管的影响有多大，是否是 AI 与金融结合的实质进展（不是单纯的 AI 新闻或单纯的金融新闻）",
                            fallback=lambda: [e["key"] for e in pool if e["importance"] >= 3] or [pool[0]["key"]],
                            use_llm=use_llm)
    by_key = {e["key"]: e for e in pool}
    return [by_key[i] for i in ids], "本周要闻：" + how


def news_markdown(evts: List[Dict[str, Any]], top: List[Dict[str, Any]]) -> str:
    keys = {e["key"] for e in top}
    rest = [e for e in evts if e["key"] not in keys]
    industry = [e for e in rest if e["section"] == "industry"][:MAX_INDUSTRY]
    regulation = [e for e in rest if e["section"] == "regulation"][:MAX_REGULATION]
    lines = ["## 本周要闻", ""]
    if not top:
        lines += ["本周没有筛到足够相关的资讯。", ""]
    for n, event in enumerate(top, 1):
        lead, tag = event["lead"], domain_tag(event["domains"])
        lines += [f"**{n}. {lead['summary_zh'].rstrip('。')}。**", "",
                  (f"{tag}　" if tag else "") + f"来源：{sources_line(event)}（{local_day(lead)}）", ""]
    lines += ["## 产业资讯", ""] + ([event_line(e) for e in industry] or ["本周没有其他产业资讯。"]) + [""]
    lines += ["## 监管与政策", ""] + ([event_line(e) for e in regulation] or ["本周没有筛到 AI 相关的监管与政策动态。"]) + [""]
    return "\n".join(lines)


# --------------------------------------------------------------------------
# Papers: research.py (grouped by AI method), or an existing digest file
# --------------------------------------------------------------------------

def paper_sections(markdown: str) -> str:
    """'值得关注的方向' and '本周必读' from a radar digest body, headings one level down."""
    keep, out = False, []
    for line in markdown.splitlines():
        if line.startswith("## "):
            keep = line[3:].strip() in ("值得关注的方向", "本周必读")
        if keep:
            out.append("#" + line if line.startswith("#") else line)
    return "\n".join(out).strip()


def strip_front_matter(text: str) -> str:
    if text.startswith("---"):
        text = text.split("---", 2)[2]
    return re.sub(r"^\s*# .*\n(\s*>.*\n)*", "", text.lstrip())


def papers_markdown(week: str, use_llm: bool, papers_from: Optional[str]) -> tuple:
    """(markdown, note)."""
    if papers_from:
        return paper_sections(strip_front_matter(Path(papers_from).read_text(encoding="utf-8"))), \
            f"研究部分取自 {Path(papers_from).name}"
    from scripts.arxiv_radar.storage import load_papers

    from . import research

    return research.build(load_papers().get("papers", []), week, use_llm)


# --------------------------------------------------------------------------
# Output
# --------------------------------------------------------------------------

def render(week: str, news: str, papers: str, notes: List[str], stats: Dict[str, int]) -> str:
    year, number, _ = date.fromisoformat(week).isocalendar()
    end = (date.fromisoformat(week) + timedelta(days=6)).isoformat()
    title = f"全球 AI × 金融周报 {year} 年第 {number} 周"
    head = [
        "---", f"title: {title}（{week} 至 {end}）",
        "description: 每周一份：本周要闻、产业资讯、监管与政策、值得读的研究。机器起草，待人工审核。",
        "status: draft", "---", "",
        f"# {title}", "",
        f"> {week} 至 {end}（北京时间）。**机器起草，待人工审核**。"
        f"本期从 {stats['sources']} 个来源收集 {stats['collected']} 条，大模型判定相关 {stats['relevant']} 条，"
        f"合并同一事件后 {stats['events']} 件。每条都附原始链接，事实和数字只来自原文的标题和摘要。", "", "",
    ]
    review = ["", "---", "", "<details><summary>审稿清单（发布前删除）</summary>", ""]
    review += [f"- {n}" for n in notes]
    review += ["- 逐条点开原文链接，核对一句话概括和原文一致", "- 本周要闻选得对不对、几件合适；同一件事是否重复出现",
               "- 审完把文件从 docs/weekly/drafts/ 移到 docs/weekly/ 并删掉 status: draft，才会出现在网站上",
               "", "</details>", ""]
    tail = ["", "---", "", "你最近看到哪条值得分享的 AI × 金融资讯？欢迎回复邮件或[投稿与联系](https://quant.hfthnu.com/contact)。", ""]
    research = ["## 研究", "", papers, ""] if papers else []
    return "\n".join(head) + news + "\n" + "\n".join(research + tail + review)


def build(items: List[Dict[str, Any]], week: str, papers: str, notes: List[str], n_sources: int,
          use_llm: bool = True) -> str:
    end = (date.fromisoformat(week) + timedelta(days=6)).isoformat()
    collected = [i for i in items if week <= local_day(i) <= end]
    relevant = week_items(items, week)
    evts = events(relevant)
    pending = sum(1 for i in collected if i.get("gate") and not (i.get("enrich") or {}).get("by"))
    if pending:
        notes = notes + [f"还有 {pending} 条通过预筛但没打分（大模型调用失败或超出上限），不在本期里"]
    scorers = sorted({(i.get("enrich") or {}).get("by") for i in collected if (i.get("enrich") or {}).get("by")})
    if scorers:
        notes = notes + [f"资讯的相关度、分类和一句话概括由 {'、'.join(scorers)} 完成"]
    stats = {"sources": n_sources, "collected": len(collected), "relevant": len(relevant), "events": len(evts)}
    top, how = pick_top(evts, use_llm) if evts else ([], "本周要闻：没有候选")
    return render(week, news_markdown(evts, top), papers, [how] + notes, stats)


def default_week(today: Optional[date] = None) -> str:
    from scripts.arxiv_radar.digest import last_complete_week

    # Beijing date: the Monday job runs at 07:00 Beijing time, still Sunday in UTC.
    return last_complete_week(today or datetime.now(CST).date())


def main(argv: Optional[List[str]] = None) -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--week", help="Monday of the week (default: the last complete week)")
    parser.add_argument("--no-llm", action="store_true", help="no LLM: pick 本周要闻 and 本周必读 by the fixed rule")
    parser.add_argument("--papers-from", help="take the papers part from this digest Markdown file")
    args = parser.parse_args(argv)

    week = args.week or default_week()
    papers, note = papers_markdown(week, not args.no_llm, args.papers_from)
    sources = store.load_sources()
    text = build(store.visible_items(store.load_items(), sources, local_day), week, papers, [note],
                 len(store.shown_sources(sources)), not args.no_llm)
    year, number, _ = date.fromisoformat(week).isocalendar()
    path = DRAFTS_DIR / f"{year}-W{number:02d}.md"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")
    print(f"Draft written to {path}")


if __name__ == "__main__":
    main()
