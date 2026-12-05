"""Daily check against LLMQuant (llmquant.substack.com): do our sources cover what they write about?

    python -m scripts.news.benchmark [--days 14] [--no-llm] [--out FILE]

Internal only. Nothing from LLMQuant is shown on the site or stored with the news data;
the result is a Markdown table for the workflow's run summary (and --out, if given).

For each recent post (title, link and the free opening from their RSS feed):
  - what it is about: a paper, a news event, a quant firm, their own product, or an essay;
  - which outlets or sites it relies on (named in the text, or linked);
  - paper: is its arXiv id on the paper radar (the live /arxiv-data/paper-index.json)?
  - news event: did we collect a report of the same event within 3 days (data/news/items.json)?
  - outlets: is each one in sources.yaml? An outlet we do not have is a gap to fill.
With the LLM, one call per post reads the post and judges the event match; without it,
fixed rules do (outlet names, arXiv ids, shared names in the titles).
"""

from __future__ import annotations

import argparse
import asyncio
import json
import re
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import urlsplit

from . import fetchers, store

FEED = "https://llmquant.substack.com/feed"
PAPER_INDEX = "https://quant.hfthnu.com/arxiv-data/paper-index.json"
KINDS = ("paper", "news", "firm", "product", "essay")
KIND_ZH = {"paper": "论文", "news": "新闻事件", "firm": "机构介绍", "product": "自家产品", "essay": "评论"}
WINDOW_DAYS = 3
CANDIDATES = 20

# Outlets and sites LLMQuant cites, by the name in the text -> the domain. The ones in
# sources.yaml are found there; these are only for recognising names in the text.
OUTLETS = {
    "Bloomberg": "bloomberg.com", "Odd Lots": "bloomberg.com", "Wall Street Journal": "wsj.com", "WSJ": "wsj.com",
    "Financial Times": "ft.com", "Reuters": "reuters.com", "CNBC": "cnbc.com", "Business Insider": "businessinsider.com",
    "Fortune": "fortune.com", "The Information": "theinformation.com", "Forbes": "forbes.com", "Barron's": "barrons.com",
    "New York Times": "nytimes.com", "The Economist": "economist.com", "Axios": "axios.com", "Semafor": "semafor.com",
    "Nikkei": "nikkei.com", "Caixin": "caixin.com", "Hedgeweek": "hedgeweek.com", "Institutional Investor": "institutionalinvestor.com",
    "Risk.net": "risk.net", "TechCrunch": "techcrunch.com", "arXiv": "arxiv.org", "SSRN": "ssrn.com", "NBER": "nber.org",
    "SEC": "sec.gov", "S-1": "sec.gov", "10-K": "sec.gov", "13F": "sec.gov", "Federal Reserve": "federalreserve.gov",
}
# Firms: a post about one is about a firm; naming a firm is not citing a source (only a link to its site is).
FIRMS = ("OpenAI", "Anthropic", "DeepMind", "Jane Street", "G-Research", "Man Group", "AQR", "Bridgewater",
         "Two Sigma", "Citadel", "Renaissance", "Millennium", "Point72", "D. E. Shaw", "Jump Trading", "XTX", "NBIM")
OWN_SITES = ("substack.com", "llmquant.com", "llmquantdata.com", "quantpaper.com", "quant-wiki.com", "wallquant.com")
# QuantPaper is LLMQuant's own paper site; the papers on it come from arXiv.
DOMAIN_ALIASES = {"quantpaper.com": "arxiv.org", "export.arxiv.org": "arxiv.org", "papers.ssrn.com": "ssrn.com",
                  "omnycontent.com": "bloomberg.com", "feeds.bloomberg.com": "bloomberg.com", "blog.janestreet.com": "janestreet.com",
                  "blog.google": "deepmind.google"}
# Covered by the paper radar rather than the news sources.
RADAR_DOMAINS = {"arxiv.org", "nber.org"}

_ARXIV = re.compile(r"(?:arxiv\.org/(?:abs|pdf|html)/|arXiv:\s?)(\d{4}\.\d{4,5})", re.I)
_WORD = re.compile(r"[A-Z][A-Za-z0-9&.\-]{2,}|[一-鿿]{2,}")
_STOP = {"The", "This", "That", "When", "What", "How", "Why", "Your", "And", "But", "For", "With", "From", "Inside", "Into",
         "After", "Before", "Most", "Every", "Stop", "Start", "Who", "AI", "LLMQuant", "Wall", "Street", "Model", "Models"}


def domain(url: str) -> str:
    host = urlsplit(url).netloc.lower().removeprefix("www.")
    for alias, target in DOMAIN_ALIASES.items():
        if host == alias or host.endswith("." + alias):
            return target
    return host


def our_domains(sources: List[Dict[str, Any]]) -> Dict[str, str]:
    """Domain -> source name, for every source we collect (from each source's URL)."""
    out = {}
    for s in sources:
        host = domain(s["config"].get("url", ""))
        out[host] = s.get("name_en") or s["name"]
        parts = host.split(".")
        if len(parts) > 2:                       # feeds.bloomberg.com also counts as bloomberg.com
            out.setdefault(".".join(parts[-2:]), s.get("name_en") or s["name"])
    return out


# --------------------------------------------------------------------------
# Reading the posts
# --------------------------------------------------------------------------

def read_feed(content: bytes, since: datetime) -> List[Dict[str, Any]]:
    import feedparser

    posts = []
    for entry in feedparser.parse(content).entries:
        parsed = entry.get("published_parsed") or entry.get("updated_parsed")
        published = datetime(*parsed[:6], tzinfo=timezone.utc) if parsed else None
        if not published or published < since:
            continue
        body = ""
        if entry.get("content"):
            body = entry["content"][0].get("value", "")
        links = re.findall(r'href="(https?://[^"]+)"', body)
        posts.append({
            "title": fetchers.clean_text(entry.get("title", ""), 300),
            "url": entry.get("link", ""),
            "published": fetchers.to_iso(published),
            "text": fetchers.clean_text(f"{entry.get('summary', '')} {body}", 4000),
            "links": [l for l in links if not any(domain(l).endswith(o) for o in OWN_SITES) or "quantpaper.com" in l],
        })
    return posts


def rule_reading(post: Dict[str, Any]) -> Dict[str, Any]:
    """Kind and outlets by fixed rules (no LLM)."""
    text = f"{post['title']} {post['text']}"
    outlets = {name for name in OUTLETS if re.search(rf"(?<![A-Za-z]){re.escape(name)}(?![A-Za-z])", text)}
    domains = {OUTLETS[n] for n in outlets} | {domain(l) for l in post["links"]}
    arxiv = sorted(set(_ARXIV.findall(text + " " + " ".join(post["links"]))))
    if arxiv or "arxiv.org" in domains:
        kind = "paper"
    elif any(re.search(rf"(?<![A-Za-z]){re.escape(f)}(?![A-Za-z])", post["title"]) for f in FIRMS) and not outlets:
        kind = "firm"
    elif re.search(r"\b(LLMQuant Data|data-mcp|QuantPaper|Quant Wiki|WallQuant|our (new )?(product|platform))\b", text):
        kind = "product"
    elif outlets - {"arXiv", "SSRN", "NBER"}:
        kind = "news"
    else:
        kind = "essay"
    return {"kind": kind, "outlets": sorted(outlets), "domains": sorted(d for d in domains if d), "arxiv": arxiv}


# --------------------------------------------------------------------------
# Matching against what we collected
# --------------------------------------------------------------------------

def names_in(text: str) -> set:
    return {w.strip(".-") for w in _WORD.findall(text or "") if w.strip(".-") not in _STOP}


def candidates(post: Dict[str, Any], items: List[Dict[str, Any]], limit: int = CANDIDATES) -> List[Tuple[int, Dict[str, Any]]]:
    """Our items within WINDOW_DAYS of the post, by how many names they share with its title and opening."""
    when = datetime.fromisoformat(post["published"].replace("Z", "+00:00"))
    lo, hi = (when - timedelta(days=WINDOW_DAYS)).strftime("%Y-%m-%dT%H:%M:%SZ"), (when + timedelta(days=1)).strftime("%Y-%m-%dT%H:%M:%SZ")
    wanted = names_in(post["title"] + " " + post["text"][:600])
    scored = []
    for item in items:
        if not lo <= item["published"] <= hi:
            continue
        shared = len(wanted & names_in(f"{item['title']} {item.get('summary', '')}"))
        if shared:
            scored.append((shared, item))
    scored.sort(key=lambda pair: -pair[0])
    return scored[:limit]


def rule_match(post: Dict[str, Any], cands: List[Tuple[int, Dict[str, Any]]]) -> List[Dict[str, Any]]:
    """Without the LLM: the same event if an item shares at least 3 names with the post."""
    return [item for shared, item in cands if shared >= 3][:3]


PROMPT = """LLMQuant 的一篇文章（只有开头）：
标题：{title}
日期：{date}
开头：{text}

下面是我们同一时间前后收集的新闻（JSON，每条有 id）：
{cands}

只返回 JSON：
{{"kind": "paper" | "news" | "firm" | "product" | "essay",
  "outlets": ["文章依据的媒体或网站名，原文里写了才填，如 Bloomberg、SEC、arXiv"],
  "same_event_ids": ["报道同一件事的候选 id，没有就空"]}}

kind：paper = 讲一篇论文；news = 讲一件新闻事件（公司、市场、监管）；firm = 介绍一家量化机构或投资人；
product = 介绍 LLMQuant 自己的产品；essay = 观点评论，不围绕某件具体的新事。"""


async def llm_read(posts: List[Dict[str, Any]], cand_lists: List[List[Tuple[int, Dict[str, Any]]]]) -> List[Optional[Dict[str, Any]]]:
    from scripts.arxiv_radar.config import LLM_API_KEY
    from scripts.arxiv_radar.llm_processor import LLMClient

    async def one(client, post, cands):
        listing = json.dumps([{"id": i["id"], "source": i["source_name"], "date": i["published"][:10], "title": i["title"]}
                              for _, i in cands], ensure_ascii=False)
        content = PROMPT.format(title=post["title"], date=post["published"][:10], text=post["text"][:1500], cands=listing)
        try:
            reply = await client.call_llm([{"role": "user", "content": content}])
            raw = json.loads(re.search(r"\{.*\}", reply, re.S).group(0))
        except Exception:
            return None
        valid = {i["id"]: i for _, i in cands}
        kind = raw.get("kind") if raw.get("kind") in KINDS else None
        return {"kind": kind, "outlets": [str(o) for o in raw.get("outlets") or []][:8],
                "same": [valid[i] for i in raw.get("same_event_ids") or [] if i in valid][:3]}

    async with LLMClient(LLM_API_KEY, 2) as client:
        return await asyncio.gather(*(one(client, p, c) for p, c in zip(posts, cand_lists)))


# --------------------------------------------------------------------------
# The check
# --------------------------------------------------------------------------

def check(posts: List[Dict[str, Any]], items: List[Dict[str, Any]], sources: List[Dict[str, Any]],
          radar_ids: Optional[set], llm: Optional[List[Optional[Dict[str, Any]]]] = None) -> List[Dict[str, Any]]:
    ours = our_domains(sources)
    rows = []
    for n, post in enumerate(posts):
        reading = rule_reading(post)
        cands = candidates(post, items)
        same = rule_match(post, cands)
        judged = (llm or [None] * len(posts))[n]
        if judged:
            reading["kind"] = judged["kind"] or reading["kind"]
            extra = {o for o in judged["outlets"] if o in OUTLETS}
            reading["outlets"] = sorted(set(reading["outlets"]) | extra)
            reading["domains"] = sorted(set(reading["domains"]) | {OUTLETS[o] for o in extra})
            same = judged["same"]
        missing = sorted({d for d in reading["domains"] if d not in ours and d not in RADAR_DOMAINS})
        row = {"title": post["title"], "url": post["url"], "date": post["published"][:10], "kind": reading["kind"],
               "outlets": reading["outlets"], "missing_sources": missing, "covered_by": [], "status": ""}
        if reading["kind"] == "paper":
            if reading["arxiv"] and radar_ids is not None:
                hit = [a for a in reading["arxiv"] if a in radar_ids]
                row["covered_by"] = [f"论文雷达 {a}" for a in hit]
                row["status"] = "覆盖" if hit else "论文雷达没有"
            else:
                row["status"] = "未核对（没有 arXiv 编号）" if not reading["arxiv"] else "未核对（论文列表没取到）"
        elif reading["kind"] in ("news", "firm"):
            row["covered_by"] = sorted({i["source_name"] for i in same})
            row["status"] = "覆盖" if same else ("缺信源" if missing else "没收集到")
        else:
            row["status"] = "不需要"
        if missing and row["status"] == "覆盖":
            row["status"] = "覆盖（另缺信源）"
        rows.append(row)
    return rows


def markdown(rows: List[Dict[str, Any]], days: int) -> str:
    if not rows:
        return f"\n### 对照 LLMQuant\n\n最近 {days} 天 LLMQuant 没有新文章。\n"
    need = [r for r in rows if r["status"] not in ("不需要",)]
    ok = [r for r in need if r["status"].startswith("覆盖")]
    lines = ["", "### 对照 LLMQuant（只做内部检查）", "",
             f"最近 {days} 天 {len(rows)} 篇，其中需要核对的 {len(need)} 篇，已覆盖 {len(ok)} 篇。", "",
             "| 日期 | 文章 | 类型 | 依据的信源 | 结果 | 我们的来源 | 缺的信源 |", "|---|---|---|---|---|---|---|"]
    for r in rows:
        title = r["title"].replace("|", "/")[:70]
        lines.append(f"| {r['date']} | [{title}]({r['url']}) | {KIND_ZH.get(r['kind'], r['kind'])} | {'、'.join(r['outlets']) or '—'} | "
                     f"{r['status']} | {'、'.join(r['covered_by']) or '—'} | {'、'.join(r['missing_sources']) or '—'} |")
    gaps = sorted({d for r in rows for d in r["missing_sources"]})
    if gaps:
        lines += ["", "**我们还没有的信源：** " + "、".join(gaps)]
    return "\n".join(lines) + "\n"


def radar_index(http=fetchers.get) -> Optional[set]:
    try:
        return set(json.loads(http(PAPER_INDEX).content))
    except Exception:
        return None


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--days", type=int, default=14)
    parser.add_argument("--no-llm", action="store_true")
    parser.add_argument("--out", help="also write the Markdown here")
    args = parser.parse_args(argv)
    since = datetime.now(timezone.utc) - timedelta(days=args.days)
    posts = read_feed(fetchers.get(FEED).content, since)
    items, sources = store.load_items(), store.load_sources()
    llm = None
    if posts and not args.no_llm:
        from scripts.arxiv_radar.config import LLM_API_KEY

        if LLM_API_KEY:
            llm = asyncio.run(llm_read(posts, [candidates(p, items) for p in posts]))
    text = markdown(check(posts, items, sources, radar_index(), llm), args.days)
    print(text)
    if args.out:
        with open(args.out, "w", encoding="utf-8") as fh:
            fh.write(text)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
