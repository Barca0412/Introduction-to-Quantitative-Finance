"""The 研究 part of the weekly issue, grouped by AI method (what readers of an AI x finance
newsletter look for first), with the finance area as a tag in front of each paper.

  ### 本周必读        1-5 papers chosen by the LLM (picks.py), else the top scores
  ### 大模型与智能体 / 深度学习与时序模型 / ...   up to PER_GROUP papers each, by score

Every line comes from the radar's own enrichment (Chinese TL;DR and key points, checked
when the paper was scored), a link to the paper's page on our site and the institutions. Papers: the
ones the site lists (site_visible) published in the week.
"""

from __future__ import annotations

from datetime import date, timedelta
from typing import Any, Dict, List, Tuple
from urllib.parse import quote

from scripts.arxiv_radar import digest
from scripts.arxiv_radar.site_filter import site_visible
from scripts.arxiv_radar.trends import representative_score, week_of

from . import picks

# (heading, radar method ids). A paper goes to the group of its first listed method.
METHOD_GROUPS: List[Tuple[str, Tuple[str, ...]]] = [
    ("大模型与智能体", ("llm-agent", "llm")),
    ("深度学习与时序模型", ("deep-ts", "graph")),
    ("强化学习", ("rl",)),
    ("生成模型与市场仿真", ("generative",)),
    ("机器学习与计量方法", ("classic-ml", "econometrics", "other")),
]
PER_GROUP = 4
SITE = "https://quant.hfthnu.com"   # absolute links: the issue is also sent by email
RADAR_URL = f"{SITE}/arxiv/"


def method_group(paper: Dict[str, Any]) -> str:
    for method in paper.get("methods") or []:
        for heading, ids in METHOD_GROUPS:
            if method in ids:
                return heading
    return METHOD_GROUPS[-1][0]


def domain_tag(paper: Dict[str, Any]) -> str:
    names = [digest._zh(d, "finance_domains") for d in paper.get("finance_domains") or []]
    return "「" + "、".join(names) + "」" if names else ""


def site_link(paper: Dict[str, Any]) -> str:
    """The paper on our site (the radar opens it from #paper=<id>, the link the site itself
    shares); the arXiv link is one click away from there."""
    return f"{SITE}/arxiv/papers#paper={quote(str(paper['id']), safe='')}"


def institutions(paper: Dict[str, Any]) -> str:
    from scripts.arxiv_radar import leaders

    names = [leaders._institution_label(i) for i in (paper.get("institutions") or [])]
    names = list(dict.fromkeys(n for n in names if n))
    return "、".join(names[:3]) + (" 等" if len(names) > 3 else "")


def week_papers(papers: List[Dict[str, Any]], week: str) -> List[Dict[str, Any]]:
    this = [p for p in papers if site_visible(p) and week_of(p["published_date"]) == week]
    newest = max((p["published_date"][:10] for p in this), default=week)
    return sorted(this, key=lambda p: (-representative_score(p, newest), p["published_date"]))


def byline(paper: Dict[str, Any]) -> str:
    from scripts.arxiv_radar import leaders

    return digest.byline({
        "authors": [a.get("name", "") if isinstance(a, dict) else str(a) for a in paper.get("authors") or []],
        "institutions": [leaders._institution_label(i) for i in (paper.get("institutions") or [])][:3],
    })


def label(paper: Dict[str, Any]) -> str:
    return digest.short_name(paper["title"]) or paper["title"]


def must_read_block(paper: Dict[str, Any]) -> List[str]:
    tags = domain_tag(paper) + f"「{method_group(paper)}」"   # 「金融问题」「AI 方法」
    lines = [f"#### [{paper['title']}]({site_link(paper)})", ""]
    meta = byline(paper)
    if meta:
        lines += [f"<small>{meta}</small>", ""]
    # Separate paragraphs: a single newline would run them together in Markdown.
    lines += [f"{tags}　{paper.get('tldr_zh', '').strip()}", ""]
    result = (paper.get("points_zh") or {}).get("result", "")
    if result and result != "摘要未说明":
        lines += [f"结果：{result}", ""]
    extra = []
    if (paper.get("venue") or {}).get("name"):
        extra.append(f"发表去向：{paper['venue']['name']}")
    if (paper.get("reproducibility") or {}).get("code"):
        extra.append("有开源代码")
    if extra:
        lines.append("（" + "；".join(extra) + "）")
    return lines + [""]


def paper_line(paper: Dict[str, Any]) -> str:
    """- 「领域」 [名称](官网链接)：一句话概括。（机构：…）"""
    tag = domain_tag(paper)
    tldr = paper.get("tldr_zh", "").strip().rstrip("。")
    inst = institutions(paper)
    return (f"- {tag + ' ' if tag else ''}[{label(paper)}]({site_link(paper)})：{tldr}。"
            + (f"（机构：{inst}）" if inst else ""))


def build(papers: List[Dict[str, Any]], week: str, use_llm: bool = True) -> Tuple[str, str]:
    """(markdown, note on how 本周必读 was chosen)."""
    this = week_papers(papers, week)
    if not this:
        return "", "论文数据里没有这一周的论文"
    pool = this[:20]
    candidates = [{"id": p["id"], "title": p["title"], "tldr_zh": p.get("tldr_zh", ""), "relevance": p.get("relevance"),
                   "method": method_group(p), "finance": domain_tag(p), "venue": (p.get("venue") or {}).get("name"),
                   "code": bool((p.get("reproducibility") or {}).get("code"))} for p in pool]
    ids, how = picks.choose(candidates, "本周最值得读的论文",
                            "对 AI × 金融的新意、结论是否扎实、对从业者是否有用（有发表去向、有开源代码加分）",
                            fallback=lambda: [p["id"] for p in pool if p.get("relevance") == 3][:3] or [pool[0]["id"]],
                            use_llm=use_llm)
    by_id = {p["id"]: p for p in this}
    chosen = [by_id[i] for i in ids]
    end = (date.fromisoformat(week) + timedelta(days=6)).isoformat()
    newest = max(p["published_date"][:10] for p in this)
    counts = {h: sum(1 for p in this if method_group(p) == h) for h, _ in METHOD_GROUPS}
    summary = "、".join(f"{h} {n} 篇" for h, n in counts.items() if n)
    lines = [f"本周论文雷达收录 {len(this)} 篇（按发布日期，{week} 至 {min(end, newest)}）：{summary}。"
             f"每篇论文前面标出它研究的金融问题（必读还标出所用的 AI 方法），点标题打开论文雷达上的详情页。完整列表见[论文雷达]({RADAR_URL})。", "",
             "### 本周必读", ""]
    for paper in chosen:
        lines += must_read_block(paper)
    shown = set(ids)
    for heading, _ in METHOD_GROUPS:
        group = [p for p in this if method_group(p) == heading and p["id"] not in shown][:PER_GROUP]
        if not group:
            continue
        more = counts[heading] - len(group) - sum(1 for p in chosen if method_group(p) == heading)
        lines += [f"### {heading}", ""] + [paper_line(p) for p in group]
        if more > 0:
            lines.append(f"- 另有 {more} 篇见[论文雷达]({RADAR_URL})")
        lines.append("")
    return "\n".join(lines).strip(), "本周必读：" + how
