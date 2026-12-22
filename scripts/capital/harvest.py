"""资本栏目：按时间翻交易新闻，列出某段日期里可能是交易的全部文章（不依赖事先知道公司名字）。

    python3 scripts/capital/harvest.py list DIR --start 2026-06-01 --end 2026-09-30   # 列文章 + 粗筛，写 DIR/listed.jsonl、DIR/candidates.jsonl
    python3 scripts/capital/harvest.py batches DIR --size 300                         # 候选切成批次 DIR/triage/batch-NN.json，交给子代理挑
    python3 scripts/capital/harvest.py picked DIR --size 20                           # 汇总子代理挑出的「收 / 拿不准」，切成抽字段批次 DIR/extract/batch-NN.json
    python3 scripts/capital/harvest.py prefetch DIR                                   # 脚本先把要抽字段的原文取回来，存 DIR/text/
    python3 scripts/capital/harvest.py pack DIR --size 30                             # 去掉原文不提 AI 的「拿不准」，同公司合并，切成抽字段批次
    python3 scripts/capital/harvest.py merge DIR [DIR...]                             # 合并几个工作目录抽出的交易、去重，标出 capital.json 里没有的
    python3 scripts/capital/harvest.py recall DIR                                     # 用对照名单 DIR/gold.json（或 --gold 指定）算找回率

来源，都是按日期能列全的（站点地图或分页），12-21 试过能打开、robots 允许：
- fintechglobal：FinTech Global 的文章站点地图，网址里带发布日期；全球金融科技、保险科技、监管科技的融资和并购。
- techcrunch：TechCrunch 金融科技栏目的分页列表。
- inc42：Inc42 的文章站点地图（印度创业公司的融资和并购）；链接像交易的再打开原文取发布日期。
- insurancejournal：Insurance Journal 全部新闻的分页列表（保险和保险科技，含小型收购）。
- dealroom：Dealroom 交易简讯的周度站点地图（全球、全行业），标题按金融词、AI 词、交易词先筛。
- prnasia：美通社亚洲的金融科技、金融两个栏目（公司自己发的新闻稿，中国香港和亚太公司多）。
- ffnews：FF News 的新闻站点地图（金融科技公司自己发的稿多）；只有修改时间，日期先记它，抽字段时以原文为准。
- crunchbase：Crunchbase News 的文章站点地图（全球融资报道和每周最大融资榜），同样只有修改时间。
- pedailynews：投资界新闻的「融资事件」栏目（约一年）和「金融」栏目（到 2020 年），列表页带标题和时间。
- pedaily：投资界投资事件库，按行业（金融、企业服务、新一代信息技术）和年份筛选后分页；后两个行业只留描述里有金融词的。

只做「列」和「按词粗筛」，不做判断：判断是不是 AI × 金融交易由子代理按 rules.md 做。
原始页面缓存在 DIR/../raw/，重跑不重复请求；请求之间至少隔 1 秒。
"""

from __future__ import annotations

import argparse
import hashlib
import html
import json
import re
import sys
import time
import urllib.request
from collections import Counter, defaultdict
from pathlib import Path

USER_AGENT = "FinPaperRadar-conferences/0.1 (+https://quant.hfthnu.com)"
_last = [0.0]


def fetch(url: str, cache: Path, refresh: bool = False) -> str:
    cache.mkdir(parents=True, exist_ok=True)
    path = cache / (hashlib.sha1(url.encode()).hexdigest()[:16] + ".html")
    if path.exists() and not refresh:
        return path.read_text(encoding="utf-8", errors="ignore")
    wait = 1.0 - (time.time() - _last[0])
    if wait > 0:
        time.sleep(wait)
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=40) as resp:
                text = resp.read().decode("utf-8", errors="ignore")
            break
        except Exception as e:  # noqa: BLE001 — 网络错误重试两次，仍失败就让调用方知道
            if attempt == 2:
                raise RuntimeError(f"{url}: {e}") from e
            time.sleep(3 * (attempt + 1))
    _last[0] = time.time()
    path.write_text(text, encoding="utf-8")
    return text


def text_of(fragment: str) -> str:
    return " ".join(html.unescape(re.sub(r"<[^>]+>", " ", fragment)).split())


def slug_title(url: str) -> str:
    return url.rstrip("/").split("/")[-1].replace("-", " ")


# ---- 各来源 ----------------------------------------------------------------------------------------

def fintechglobal(start: str, end: str, raw: Path):
    index = fetch("https://fintech.global/sitemap_index.xml", raw, refresh=True)
    maps = [u.replace("http://", "https://") for u in re.findall(r"<loc>([^<]+post-sitemap\d*\.xml)</loc>", index)]
    for i, m in enumerate(maps):
        # 最后两份还在增长，每次重读；其余缓存
        body = fetch(m, raw, refresh=i >= len(maps) - 2)
        for url in re.findall(r"<loc>([^<]+)</loc>", body):
            d = re.search(r"fintech\.global/(\d{4})/(\d{2})/(\d{2})/", url)
            if not d:
                continue
            day = "-".join(d.groups())
            if start <= day <= end:
                yield {"source": "fintechglobal", "url": url, "date": day, "title": slug_title(url), "blurb": ""}


def techcrunch(start: str, end: str, raw: Path):
    page = 1
    while True:
        url = "https://techcrunch.com/category/fintech/" + (f"page/{page}/" if page > 1 else "")
        body = fetch(url, raw, refresh=page <= 2)
        # 只取列表正文的卡片（loop-card__title-link）；侧栏也有旧文章链接，不能用来判断翻到了哪天
        cards = re.findall(r'href="(https://techcrunch\.com/(\d{4})/(\d{2})/(\d{2})/[^"]+)"[^>]*class="loop-card__title-link">(.*?)</a>', body, flags=re.S)
        if not cards:
            return
        days = []
        for link, y, m, d, title in cards:
            day = f"{y}-{m}-{d}"
            days.append(day)
            if start <= day <= end:
                yield {"source": "techcrunch", "url": link, "date": day, "title": text_of(title), "blurb": ""}
        if sum(x < start for x in days) * 2 > len(days):  # 这一页多数卡片已早于起点，后面只会更早
            return
        page += 1


def _meta(body: str, prop: str) -> str:
    m = re.search(r'<meta[^>]+(?:property|name)="%s"[^>]+content="([^"]*)"' % re.escape(prop), body)
    return html.unescape(m.group(1)) if m else ""


def inc42(start: str, end: str, raw: Path):
    """Inc42（印度）：文章站点地图按发文先后排，每份约一千篇。条目只带「最后修改时间」，
    所以先按修改时间圈出范围，链接里像交易的再打开原文取发布日期和摘要。"""
    from datetime import date, timedelta
    late = (date.fromisoformat(end) + timedelta(days=60)).isoformat()
    index = fetch("https://inc42.com/sitemap_index.xml", raw, refresh=True)
    maps = re.findall(r"<loc>([^<]+post-sitemap\d*\.xml)</loc>\s*<lastmod>([^<]+)</lastmod>", index)
    maps.sort(key=lambda m: int(re.search(r"post-sitemap(\d*)\.xml", m[0]).group(1) or 1))
    for i, (m, lm) in enumerate(maps):
        prev = maps[i - 1][1][:10] if i else "0000"
        if lm[:10] < start or prev > late:  # 这份地图里的文章都早于起点，或都晚于终点两个月以上
            continue
        body = fetch(m, raw, refresh=lm[:10] >= (date.today() - timedelta(days=7)).isoformat())
        for url, mod in re.findall(r"<loc>(https://inc42\.com/[^<]+)</loc>\s*<lastmod>([^<]+)</lastmod>", body):
            mod = mod[:10]
            if not (start <= mod <= late):
                continue
            title = slug_title(url)
            if not DEAL_WORDS.search(title):
                if mod <= end:
                    yield {"source": "inc42", "url": url, "date": mod, "title": title, "blurb": ""}
                continue
            page = fetch(url, raw)
            day = (_meta(page, "article:published_time") or (re.search(r'"datePublished":"([^"]+)"', page) or [None, mod])[1])[:10]
            if start <= day <= end:
                yield {"source": "inc42", "url": url, "date": day, "title": _meta(page, "og:title") or title,
                       "blurb": _meta(page, "og:description")[:300]}


def insurancejournal(start: str, end: str, raw: Path):
    """Insurance Journal（保险）：全部新闻的列表页 /news/page/N（首页是分栏版式，从第 2 页起是按时间的列表）。
    网址里带发布日期，标题取链接文字；同一页侧栏的旧文章靠日期过滤掉。"""
    page = 2
    seen = set()
    while True:
        url = f"https://www.insurancejournal.com/news/page/{page}/"
        body = fetch(url, raw, refresh=page <= 3)
        links = re.findall(r'<a href="(https://www\.insurancejournal\.com/news/[a-z-]+/(\d{4})/(\d\d)/(\d\d)/\d+\.htm)"[^>]*>(.*?)</a>', body, flags=re.S)
        days = []
        for link, y, m, d, title in links:
            title = text_of(title)
            if not title or link in seen:
                continue
            seen.add(link)
            day = f"{y}-{m}-{d}"
            days.append(day)
            if start <= day <= end:
                yield {"source": "insurancejournal", "url": link, "date": day, "title": title, "blurb": ""}
        if not days or sorted(days)[len(days) // 2] < start:  # 这一页过半已早于起点
            return
        page += 1


# Dealroom 的交易简讯全行业都有（每周约 700 条），只留标题里同时有金融词和 AI 词、或有金融科技强词和交易词的
DR_FIN = re.compile(r"\b(fintech|bank\w*|neobank|credit|lend\w*|loan\w*|mortgage|insur\w*|underwrit\w*|claims?|payment\w*|pay|wealth|invest\w*|asset|trading|trader\w*|hedge|quant\w*|broker\w*|fraud|aml|kyc|kyb|compliance|regtech|risk|finance|financial|treasury|accounting|stablecoin|financ\w*|audit|portfolio|cards?|remittance|bnpl|savings|pension|retirement|advis\w*|identity|equity research|analysts?)\b")
DR_AI = re.compile(r"\b(ai|agentic|agents?|machine learning|ml|llm|genai|gpt|intelligen\w*|autonomous|algorithmic|copilot|automat\w*)\b")
DR_STRONG = re.compile(r"\b(fintech|insurtech|regtech|wealthtech|neobank|underwrit\w*|fraud|aml|kyc|kyb|compliance|risk|trading|quant\w*|hedge fund|wealth|lending|lender|credit scor\w*|payments?|claims|equity research|investment research|treasury|fund admin\w*|broker\w*|insurer|insurance)\b")
DR_DEAL = re.compile(r"\b(rais\w*|secur\w*|lands?|closes?|backs?|invests?|acquir\w*|buys?|merg\w*|seed|series|funding|round|ipo|financing|credit line|facility)\b")
# 金融行业词（不含 loan、credit、invest、financing 这类交易本身的词），给「模型不能删」那条规则用
FIN_INDUSTRY = re.compile(r"\b(fintech|insurtech|regtech|wealthtech|financial|finance|bank|banking|banks|insur\w*|underwrit\w*|fraud|aml|kyc|kyb|compliance|trading|quant\w*|hedge|wealth|asset manag\w*|payments?|lending|lender|credit scor\w*|equity research|investment research|investing|brokerage|actuar\w*|claims)\b")
DR_STAKE = re.compile(r"\b(stake in|takes new|adds .* stake|position in|shares of|cuts|trims)\b")


def dealroom(start: str, end: str, raw: Path):
    """Dealroom 交易简讯：/news/sitemap.xml 是周度站点地图的索引，每条带日期，标题取自链接（会被截断）。"""
    from datetime import date, timedelta
    lo = (date.fromisoformat(start) - timedelta(days=7)).isoformat()
    hi = (date.fromisoformat(end) + timedelta(days=14)).isoformat()
    index = fetch("https://dealroom.co/news/sitemap.xml", raw, refresh=True)
    for m in re.findall(r"<loc>(https://dealroom\.co/news/sitemap-(\d{4}-\d\d-\d\d)\.xml)</loc>", index):
        url, week = m
        if not (lo <= week <= hi):
            continue
        body = fetch(url, raw, refresh=week >= (date.today() - timedelta(days=14)).isoformat())
        for link, mod in re.findall(r"<loc>(https://dealroom\.co/news/\d+-[^<]+)</loc>\s*<lastmod>([^<]+)</lastmod>", body):
            day = mod[:10]
            if not (start <= day <= end):
                continue
            title = link.rstrip("/").split("/news/")[-1].split("-", 1)[-1].replace("-", " ")
            keep = bool(((DR_FIN.search(title) and DR_AI.search(title)) or (DR_STRONG.search(title) and DR_DEAL.search(title))) and not DR_STAKE.search(title))
            yield {"source": "dealroom", "url": link, "date": day, "title": title, "blurb": "", "keep": keep}


def prnasia(start: str, end: str, raw: Path):
    """美通社亚洲（PR Newswire Asia）亚太区新闻稿：金融科技（FNT）和金融（FIN）两个栏目，每页 20 条，带标题、摘要和时间。"""
    seen = set()
    for cat in ("FNT", "FIN"):
        offset = 0
        while True:
            url = f"https://en.prnasia.com/apac_releases/industry_{cat}" + (f"_{offset}" if offset else "") + ".shtml"
            body = fetch(url, raw, refresh=offset <= 20)
            cards = re.findall(r'<a href="(https://en\.prnasia\.com/releases/apac/[^"]+\.shtml)"\s*>(.*?)</a>\s*</h3>\s*<p class="card-text-summary">(.*?)</p>.*?class="datetime">(\d{4}-\d\d-\d\d)', body, flags=re.S)
            if not cards:
                break
            days = []
            for link, title, summary, day in cards:
                days.append(day)
                if start <= day <= end and link not in seen:
                    seen.add(link)
                    yield {"source": "prnasia", "url": link, "date": day, "title": text_of(title), "blurb": text_of(summary)[:300]}
            if sum(x < start for x in days) * 2 > len(days):
                break
            offset += 20


PEDAILY_INDUSTRIES = {"2745": "金融", "2749": "企业服务", "2738": "新一代信息技术"}
FINANCE_WORDS = re.compile(r"金融|银行|保险|证券|券商|投研|量化|风控|支付|信贷|贷款|财富|资管|资产管理|投资者|交易|基金|理财|反欺诈|反洗钱|合规|征信|期货|财税|保司|理赔|核保|投顾|二级市场|股票|债券|清算|跨境收款")


def pedaily(start: str, end: str, raw: Path):
    for code, industry in PEDAILY_INDUSTRIES.items():
        for year in range(int(end[:4]), int(start[:4]) - 1, -1):
            page = 1
            while True:
                url = f"https://vc.pedaily.cn/invest/f{code}-y{year}" + (f"-p{page}" if page > 1 else "")
                body = fetch(url, raw, refresh=year == int(end[:4]) and page <= 2)
                rows = re.findall(r"<dl>\s*(<dt class=\"t\">.*?)</dl>", body, flags=re.S)
                if not rows:
                    break
                oldest = "9999"
                for row in rows:
                    cell = {k: v for k, v in re.findall(r'<dt class="(\w+)">(.*?)</dt>', row, flags=re.S)}
                    day = text_of(cell.get("date", ""))
                    oldest = min(oldest, day or "9999")
                    if not (start <= day <= end):
                        continue
                    t = cell.get("t", "")
                    name = text_of(re.sub(r'<span class="cname hide">.*?</span>', "", re.search(r'<div class="txt">\s*(<a .*?</a>)', t, flags=re.S).group(1)))
                    full = text_of((re.search(r'<span class="cname hide">(.*?)</span>', t) or [None, ""])[1])
                    tags = [text_of(x) for x in re.findall(r"<span>(.*?)</span>", (re.search(r'<div class="info">(.*?)</div>', t, flags=re.S) or [None, ""])[1])]
                    intro = text_of((re.search(r'<div class="block introshort">(.*?)</div>', t, flags=re.S) or [None, ""])[1])
                    money = text_of(cell.get("money", "").replace("<br/>", " / "))
                    vcs = [text_of(x) for x in re.findall(r"<a [^>]*>(.*?)</a>", cell.get("vc", ""))]
                    ai = text_of(re.sub(r'<a class="hide".*?</a>', "", cell.get("ai", "")))
                    detail = re.search(r'href="(/invest/\d+\.html)"', cell.get("ai", ""))
                    blurb = f"{full}｜{'、'.join(tags)}｜{intro}｜{money}｜投资方：{'、'.join(vcs) or '未披露'}｜{ai}"
                    if code != "2745" and not FINANCE_WORDS.search(f"{tags} {intro} {ai}"):
                        continue
                    yield {"source": "pedaily", "url": "https://vc.pedaily.cn" + detail.group(1) if detail else url, "date": day,
                           "title": f"{name} {money}", "blurb": blurb, "industry": industry}
                if oldest < start:
                    break
                page += 1


def _lastmod_sitemaps(index_url: str, pattern: str, start: str, end: str, raw: Path, slack: int = 60):
    """WordPress 一类的站点地图：条目只有「最后修改时间」。修改时间不早于发布时间，所以先按 [起点, 终点+slack 天] 圈出来，
    日期先记修改时间（近似），抽字段时以原文为准。"""
    from datetime import date, timedelta
    late = (date.fromisoformat(end) + timedelta(days=slack)).isoformat()
    index = fetch(index_url, raw, refresh=True)
    for m in re.findall(rf"<loc>([^<]*{pattern}[^<]*)</loc>", index):
        m = html.unescape(m)
        body = fetch(m, raw, refresh=True)
        for url, mod in re.findall(r"<loc>([^<]+)</loc>\s*<lastmod>([^<]+)</lastmod>", body):
            mod = mod[:10]
            if start <= mod <= late:
                yield url, min(mod, end)


def ffnews(start: str, end: str, raw: Path):
    """FF News（金融科技新闻稿和报道，几乎都是公司自己发的稿）：news-N 站点地图，标题取自链接。12-22 试过 robots 全部允许。"""
    for url, day in _lastmod_sitemaps("https://ffnews.com/sitemap.xml", r"part=news-\d+", start, end, raw):
        if "/news/" not in url:
            continue
        title = slug_title(url)
        yield {"source": "ffnews", "url": url, "date": day, "title": title, "blurb": "",
               "keep": bool(DR_DEAL.search(title) and not DR_STAKE.search(title))}


def crunchbase(start: str, end: str, raw: Path):
    """Crunchbase News（全球融资报道，含每周最大融资榜）：post-sitemap 站点地图，标题取自链接。12-22 试过 robots 允许。"""
    for url, day in _lastmod_sitemaps("https://news.crunchbase.com/sitemap_index.xml", r"post-sitemap\d*\.xml", start, end, raw):
        title = slug_title(url)
        t = title.lower()
        deal = DR_DEAL.search(t) or re.search(r"biggest|funding|venture|exclusive", t)
        fin = DR_STRONG.search(t) or (DR_FIN.search(t) and (DR_AI.search(t) or "fintech" in t)) or "fintech" in url
        yield {"source": "crunchbase", "url": url, "date": day, "title": title, "blurb": "",
               "keep": bool(deal and fin) or bool(re.search(r"biggest-funding-rounds|biggest-rounds", url))}


CN_DEAL = re.compile(r"融资|收购|并购|投资|上市|IPO|募资|领投|跟投|战投|入股|控股")


def pedailynews(start: str, end: str, raw: Path):
    """投资界新闻（news.pedaily.cn）：「融资事件」栏目（全行业，每页 20 条，只能往前翻约一年）和「金融」行业栏目（能翻到 2020 年）。
    列表页每条带标题和发布时间。融资事件只留标题里有金融词的；金融栏目只留标题里有交易词的。12-21 试过 robots 全部允许。"""
    for cat, need in (("vcpeevent", FINANCE_WORDS), ("i-finance", CN_DEAL)):
        page = 1
        while True:
            url = f"https://www.pedaily.cn/{cat}/" + (f"{page}/" if page > 1 else "")
            body = fetch(url, raw, refresh=page <= 3)
            items = re.findall(r'<h3><a href="(https://news\.pedaily\.cn/[^"]+\.shtml)"[^>]*>(.*?)</a></h3>\s*<span class="date">.*?(\d{4}-\d\d-\d\d)', body, flags=re.S)
            if not items:
                break
            days = []
            for link, title, day in items:
                days.append(day)
                title = text_of(title)
                if start <= day <= end:
                    yield {"source": "pedailynews", "url": link, "date": day, "title": title, "blurb": "", "keep": bool(need.search(title))}
            if sum(x < start for x in days) * 2 > len(days):
                break
            page += 1


# pedaily：带筛选的第 2 页起返回 403，不带筛选的翻到第 100 页返回 429、更深返回 404，列不全，12-21 停用；读取器留着备查
SOURCES = {"fintechglobal": fintechglobal, "techcrunch": techcrunch, "inc42": inc42, "insurancejournal": insurancejournal,
           "dealroom": dealroom, "prnasia": prnasia, "pedailynews": pedailynews,
           "ffnews": ffnews, "crunchbase": crunchbase}

# 粗筛只去掉明显不是交易的文章，宁可多留
DEAL_WORDS = re.compile(r"\b(rais\w*|secur\w*|bag\w*|land\w*|net\w*|snag\w*|clos\w*|fund\w*|round|seed|series|pre seed|invest\w*|back\w*|acqui\w*|buy\w*|bought|merg\w*|ipo|list\w*|spac|valuation|unicorn|financing|debt|credit|stake|capital|million|billion|\d+m|\d+bn|\d+b)\b", re.I)


def listing(workdir: Path, start: str, end: str, only: list[str], prefix: str = "c") -> None:
    raw = workdir.parent / "raw"
    workdir.mkdir(parents=True, exist_ok=True)
    listed, kept = [], []
    for name, reader in SOURCES.items():
        if only and name not in only:
            continue
        n = 0
        for row in reader(start, end, raw / name):
            n += 1
            listed.append(row)
            if row.pop("keep", None) if "keep" in row else (row["source"] == "pedaily" or DEAL_WORDS.search(row["title"])):
                kept.append(row)
        print(f"{name}: {n} listed", file=sys.stderr)
    seen = set()
    listed = [r for r in listed if not (r["url"] in seen or seen.add(r["url"]))]
    seen = set()
    kept = [r for r in kept if not (r["url"] in seen or seen.add(r["url"]))]
    for i, r in enumerate(kept, 1):
        r["cid"] = f"{prefix}{i:05d}"
    (workdir / "listed.jsonl").write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in listed), encoding="utf-8")
    (workdir / "candidates.jsonl").write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in kept), encoding="utf-8")
    months = defaultdict(Counter)
    for r in listed:
        months[r["source"]][r["date"][:7]] += 1
    report = {"window": [start, end], "listed": len(listed), "candidates": len(kept),
              "by_source": {s: {"listed": sum(c.values()), "kept": sum(r["source"] == s for r in kept), "per_month": dict(sorted(c.items()))} for s, c in months.items()}}
    (workdir / "listing-report.json").write_text(json.dumps(report, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(json.dumps(report, ensure_ascii=False, indent=1))


def batches(workdir: Path, size: int, skip: list[Path] | None = None) -> None:
    rows = [json.loads(x) for x in (workdir / "candidates.jsonl").read_text(encoding="utf-8").splitlines()]
    # 别的工作目录（试点）已经挑过的文章不再挑
    judged = set()
    for d in skip or []:
        cids = {json.loads(x)["cid"]: json.loads(x)["url"] for x in (d / "candidates.jsonl").read_text(encoding="utf-8").splitlines()} if (d / "candidates.jsonl").exists() else {}
        judged |= {cids[v["cid"]] for p in (d / "triage").glob("answer-*.json") for v in json.loads(p.read_text(encoding="utf-8")) if v["cid"] in cids}
    before = len(rows)
    rows = [r for r in rows if r["url"] not in judged]
    if judged:
        print(f"skipped {before - len(rows)} candidates already judged elsewhere")
    out = workdir / "triage"
    out.mkdir(exist_ok=True)
    for i in range(0, len(rows), size):
        part = [{k: r[k] for k in ("cid", "source", "date", "title", "blurb", "url")} for r in rows[i:i + size]]
        (out / f"batch-{i // size + 1:02d}.json").write_text(json.dumps(part, ensure_ascii=False, indent=0) + "\n", encoding="utf-8")
    print(f"triage: {len(rows)} candidates in {(len(rows) + size - 1) // size} batches of {size}")


def picked(workdir: Path, size: int, skip: list[Path] | None = None) -> None:
    cand_file = workdir / "candidates.jsonl"
    rows = {json.loads(x)["cid"]: json.loads(x) for x in cand_file.read_text(encoding="utf-8").splitlines()} if cand_file.exists() else {}
    verdicts = {}
    for p in sorted((workdir / "triage").glob("answer-*.json")):
        for v in json.loads(p.read_text(encoding="utf-8")):
            verdicts[v["cid"]] = v
    # 标题里同时有 AI 词、金融词和交易词的，模型判「不收」也照样送去抽字段（模型只能加候选，不能删掉这一类）
    forced = 0
    for cid, r in rows.items():
        v = verdicts.get(cid)
        if v and v.get("verdict") == "out" and DR_AI.search(r["title"].lower()) and FIN_INDUSTRY.search(r["title"].lower()) and DEAL_WORDS.search(r["title"]):
            verdicts[cid] = {**v, "verdict": "unsure", "reason": "rule: AI + finance + deal words in title; " + (v.get("reason") or "")}
            forced += 1
    missing = [c for c in rows if c not in verdicts]
    keep = [dict(rows[c], verdict=v["verdict"], reason=v.get("reason"), company_guess=v.get("company")) for c, v in verdicts.items() if v.get("verdict") in ("in", "unsure") and c in rows]
    # 按月搜索得到的文章不经过挑候选，直接抽字段
    search = sorted({r["url"]: r for p in sorted((workdir / "search").glob("answer-*.json")) for r in json.loads(p.read_text(encoding="utf-8"))}.values(), key=lambda r: r["url"])
    keep += [dict(r, cid=f"s{i:04d}", verdict="in", reason=f"search: {r.get('query')}") for i, r in enumerate(search, 1)]
    # 别的工作目录已经抽过的文章不再抽
    done = {r["url"] for d in (skip or []) for p in (d / "extract").glob("batch-*.json") for r in json.loads(p.read_text(encoding="utf-8"))}
    seen = set()
    keep = [r for r in keep if r["url"] not in done and not (r["url"] in seen or seen.add(r["url"]))]
    keep.sort(key=lambda r: (r.get("company_guess") or r["title"]).lower())  # 同一家公司的几篇放进同一批，方便子代理合并
    out = workdir / "extract"
    out.mkdir(exist_ok=True)
    for i in range(0, len(keep), size):
        (out / f"batch-{i // size + 1:02d}.json").write_text(json.dumps(keep[i:i + size], ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    (workdir / "picked.jsonl").write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in keep), encoding="utf-8")
    c = Counter(v.get("verdict") for v in verdicts.values())
    print(f"picked: {dict(c)} ({forced} raised from out by the title rule); {len(missing)} candidates without a verdict; {len(keep)} to extract in {(len(keep) + size - 1) // size} batches")


# ---- 全量省钱的三步：脚本先取原文、原文里没有 AI 字样的「拿不准」不送、同一家公司的几篇合成一条 ----------------

AI_CASE = re.compile(r"\bA\.?I\b|\bGenAI\b|\bLLMs?\b|AI-|人工智能|大模型|智能体|机器学习|AI")
AI_WORDS = re.compile(r"artificial intelligence|machine learning|large language model|generative|agentic|deep learning|neural network|natural language processing", re.I)
# 每个站点自己的请求间隔（秒）；美通社亚洲限流严，放慢
SITE_DELAY = {"en.prnasia.com": 20.0, "dealroom.co": 2.0}
SHORT_TEXT = 800
# 这些来源的文章页靠浏览器脚本渲染，脚本取回来只有空壳，不算有正文（12-22 查过 FF News）
NO_TEXT_SOURCES = {"ffnews"}  # 正文不到这么长的多半是摘要页（如 Dealroom 只写「Read more」），不能据此判断没提 AI


# 正文后面常跟着「相关文章」「热门」列表，里面的 AI 新闻标题不能算这篇提了 AI；遇到这些标志就截断（12-22 查过 TechCrunch、Crunchbase News）
BODY_END = re.compile(r" Topics (?=[A-Z])| Most Popular | Stay up to date with recent funding| You may also like | Related Articles | Related Posts | Read More News ")


def body_of(text: str) -> str:
    m = BODY_END.search(text, 800)
    return text[:m.start()] if m else text


def has_ai(text: str) -> bool:
    return bool(AI_CASE.search(text) or AI_WORDS.search(text))


def page_text(body: str) -> str:
    body = re.sub(r"<(script|style|nav|header|footer|aside|form|noscript)\b.*?</\1>", " ", body, flags=re.S | re.I)
    for tag in ("article", "main"):
        m = re.search(rf"<{tag}\b.*?</{tag}>", body, flags=re.S | re.I)
        if m and len(m.group(0)) > 2000:
            body = m.group(0)
            break
    return text_of(body)


def _host(url: str) -> str:
    return re.sub(r"^https?://", "", url).split("/")[0].lower().removeprefix("www.")


def prefetch(workdir: Path, rows: list[dict] | None = None) -> None:
    """把要抽字段的文章先由脚本取回来（每个站点一条线程、各自限速），正文存 DIR/text/<cid>.txt，
    结果记在 DIR/prefetch.json：{cid: {"status": "ok" | 错误, "ai": 正文或标题里有没有 AI 字样, "chars": n}}。
    子代理以后读本地正文，不再各自去开网页（省额度，也不会一起撞上限流）。"""
    import threading
    import urllib.error
    if rows is None:
        rows = [json.loads(x) for x in (workdir / "picked.jsonl").read_text(encoding="utf-8").splitlines()]
    out_dir = workdir / "text"
    out_dir.mkdir(exist_ok=True)
    state_file = workdir / "prefetch.json"
    state = json.loads(state_file.read_text(encoding="utf-8")) if state_file.exists() else {}
    cache = workdir.parent / "raw" / "articles"
    lock = threading.Lock()
    by_host = defaultdict(list)
    for r in rows:
        if state.get(r["cid"], {}).get("status") != "ok":
            by_host[_host(r["url"])].append(r)
        elif (out_dir / f"{r['cid']}.txt").exists():  # 已取到的按现在的规则重算一遍 AI 字样
            text = (out_dir / f"{r['cid']}.txt").read_text(encoding="utf-8")
            state[r["cid"]]["ai"] = has_ai(r["title"] + " " + (r.get("blurb") or "") + " " + body_of(text))

    def work(host: str, items: list[dict]) -> None:
        delay = SITE_DELAY.get(host, 1.5)
        for r in items:
            path = cache / host / (hashlib.sha1(r["url"].encode()).hexdigest()[:16] + ".html")
            status = "ok"
            if path.exists():
                body = path.read_text(encoding="utf-8", errors="ignore")
            else:
                body = ""
                for attempt in range(2):
                    try:
                        req = urllib.request.Request(r["url"], headers={"User-Agent": USER_AGENT})
                        with urllib.request.urlopen(req, timeout=40) as resp:
                            body = resp.read().decode("utf-8", errors="ignore")
                        status = "ok"
                        break
                    except urllib.error.HTTPError as e:
                        status = f"http {e.code}"
                        if e.code not in (429, 503):
                            break
                        time.sleep(max(60, delay * 4))
                    except Exception as e:  # noqa: BLE001 — 记下原因，这篇交给子代理自己开
                        status = type(e).__name__
                time.sleep(delay)
                if status == "ok":
                    path.parent.mkdir(parents=True, exist_ok=True)
                    path.write_text(body, encoding="utf-8")
            text = page_text(body) if status == "ok" else ""
            if text:
                (out_dir / f"{r['cid']}.txt").write_text(text[:60000], encoding="utf-8")
            with lock:
                state[r["cid"]] = {"status": status if text or status != "ok" else "empty", "chars": len(text),
                                   "ai": has_ai(r["title"] + " " + (r.get("blurb") or "") + " " + body_of(text))}

    threads = [threading.Thread(target=work, args=(h, items)) for h, items in by_host.items()]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    state_file.write_text(json.dumps(state, ensure_ascii=False, indent=0) + "\n", encoding="utf-8")
    c = Counter(v["status"] for v in state.values())
    print(json.dumps({"rows": len(rows), "status": dict(c), "no_ai": sum(not v["ai"] for v in state.values() if v["status"] == "ok")}, ensure_ascii=False))


# 同一家公司被几个来源报道时，留哪一篇给子代理读：公司新闻稿优先，Dealroom 的简讯最短放最后
SOURCE_RANK = ["prnasia", "pedailynews", "fintechglobal", "crunchbase", "techcrunch", "inc42", "insurancejournal", "pedaily", "dealroom", "ffnews"]


def pack(workdir: Path, size: int, known: list[Path] | None = None) -> None:
    """picked.jsonl + prefetch.json → 抽字段批次：
    1. 「拿不准」且原文取到了、标题和正文里都没有 AI 字样的，不送（规则：AI 必须是核心，原文一句不提 AI 的不收）。
    2. 同一家公司（子代理挑候选时写的公司名）30 天内的几篇合成一条，主条读本地正文，其余列在 also 里备查。
    3. 拿不到正文的来源（NO_TEXT_SOURCES）独家报道的：known 目录里已抽过同一家公司（前后 45 天）的不送；
       「收」或标题带 AI 的单独成批（batch-sNNN.json，每批 20 条），子代理可以搜一次原稿；其余是「拿不准」且标题不提 AI，暂时剔除。
    写 DIR/extract/batch-NNN.json、batch-sNNN.json（先删掉旧批次）和 DIR/pack-report.json。"""
    sys.path.insert(0, str(Path(__file__).parent))
    from datetime import date
    from backfill import name_key  # noqa: E402
    rows = [json.loads(x) for x in (workdir / "picked.jsonl").read_text(encoding="utf-8").splitlines()]
    state = json.loads((workdir / "prefetch.json").read_text(encoding="utf-8")) if (workdir / "prefetch.json").exists() else {}
    dropped = [r for r in rows if r["verdict"] == "unsure" and state.get(r["cid"], {}).get("status") == "ok"
               and state[r["cid"]].get("chars", 0) >= SHORT_TEXT and not state[r["cid"]]["ai"]]
    drop_ids = {r["cid"] for r in dropped}
    rows = [r for r in rows if r["cid"] not in drop_ids]

    def usable(r):
        st = state.get(r["cid"], {})
        return st.get("status") == "ok" and st.get("chars", 0) >= 300 and r.get("source") not in NO_TEXT_SOURCES

    def nm(x):
        if isinstance(x, dict):
            x = x.get("name_en") or x.get("name") or x.get("name_zh") or ""
        return x if isinstance(x, str) else ""

    seen_deals: dict[str, list] = {}
    for d in known or []:
        for p in sorted((d / "extract").glob("answer-*.json")):
            try:
                objs = json.loads(p.read_text(encoding="utf-8"))
            except ValueError:
                continue
            for o in objs if isinstance(objs, list) else []:
                c = o.get("company") or {}
                for deal in o.get("deals") or []:
                    try:
                        seen_deals.setdefault(name_key(nm(c)), []).append(date.fromisoformat(str(deal.get("date"))[:10]))
                    except ValueError:
                        pass

    def rank(r):
        ok = usable(r)
        src = SOURCE_RANK.index(r["source"]) if r.get("source") in SOURCE_RANK else len(SOURCE_RANK)
        return (not ok, src, -state.get(r["cid"], {}).get("chars", 0))

    groups: list[list[dict]] = []
    for r in sorted(rows, key=lambda r: r.get("date") or ""):
        key = name_key(r.get("company_guess") or "")
        g = None
        if len(key) >= 3:
            g = next((g for g in groups if g[0]["_key"] == key and r.get("date") and g[0].get("date")
                      and abs((date.fromisoformat(r["date"][:10]) - date.fromisoformat(g[0]["date"][:10])).days) <= 30), None)
        if g:
            g.append({**r, "_key": key})
        else:
            groups.append([{**r, "_key": key}])
    items, search_items, known_away, no_text_dropped = [], [], [], []
    for g in groups:
        g.sort(key=rank)
        main_ = {k: v for k, v in g[0].items() if k != "_key"}
        main_["text"] = str(workdir / "text" / f"{main_['cid']}.txt") if usable(main_) else None
        main_["cids"] = [x["cid"] for x in g]
        main_["also"] = [{"cid": x["cid"], "source": x["source"], "url": x["url"], "title": x["title"],
                          "text": str(workdir / "text" / f"{x['cid']}.txt") if usable(x) else None} for x in g[1:]]
        if all(x.get("source") in NO_TEXT_SOURCES for x in g):
            key, day = g[0]["_key"], date.fromisoformat(main_["date"][:10])
            if len(key) >= 3 and any(abs((day - d).days) <= 45 for d in seen_deals.get(key, [])):
                known_away.append({"cid": main_["cid"], "title": main_["title"]})
            elif any(x["verdict"] == "in" or AI_CASE.search(x["title"]) or AI_WORDS.search(x["title"]) or re.search(r"\bai\b", x["title"]) for x in g):
                main_["need_search"] = True
                search_items.append(main_)
            else:
                no_text_dropped.append({"cid": main_["cid"], "title": main_["title"], "cids": main_["cids"]})
            continue
        items.append(main_)
    items.sort(key=lambda r: (r.get("company_guess") or r["title"]).lower())
    out = workdir / "extract"
    out.mkdir(exist_ok=True)
    for old in out.glob("batch-*.json"):
        old.unlink()
    for i in range(0, len(items), size):
        (out / f"batch-{i // size + 1:03d}.json").write_text(json.dumps(items[i:i + size], ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    search_items.sort(key=lambda r: (r.get("company_guess") or r["title"]).lower())
    for i in range(0, len(search_items), 20):
        (out / f"batch-s{i // 20 + 1:03d}.json").write_text(json.dumps(search_items[i:i + 20], ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    report = {"picked": len(rows) + len(dropped), "dropped_no_ai": len(dropped), "items": len(items),
              "grouped_away": len(rows) - len(items) - len(search_items) - len(known_away) - len(no_text_dropped),
              "no_text": sum(not i["text"] for i in items), "batches": (len(items) + size - 1) // size,
              "need_search": len(search_items), "search_batches": (len(search_items) + 19) // 20,
              "known_away": len(known_away), "no_text_dropped": len(no_text_dropped),
              "dropped": [{"cid": r["cid"], "title": r["title"]} for r in dropped],
              "dropped_no_text": no_text_dropped, "known": known_away}
    (workdir / "pack-report.json").write_text(json.dumps(report, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(json.dumps({k: v for k, v in report.items() if k not in ("dropped", "dropped_no_text", "known")}, ensure_ascii=False))


def gather(target: Path, parts: list[Path], searches: list[Path]) -> None:
    """几个来源目录各自的 picked.jsonl、prefetch.json、text/ 拼进 TARGET（编号前缀不同，不冲突）；
    按月搜索的结果（SEARCH/search/answer-*.json）按网址去重后加进来，编号 s0001 起，判「收」。之后在 TARGET 上跑 prefetch、pack。"""
    target.mkdir(parents=True, exist_ok=True)
    (target / "text").mkdir(exist_ok=True)
    rows, state, seen = [], {}, set()
    for p in parts:
        for line in (p / "picked.jsonl").read_text(encoding="utf-8").splitlines():
            r = json.loads(line)
            if r["url"] in seen:
                continue
            seen.add(r["url"])
            rows.append(r)
        if (p / "prefetch.json").exists():
            state.update(json.loads((p / "prefetch.json").read_text(encoding="utf-8")))
        for f in (p / "text").glob("*.txt"):
            link = target / "text" / f.name
            if not link.exists():
                link.symlink_to(f.resolve())
    found = {}
    for d in searches:
        for f in sorted((d / "search").glob("answer-*.json")):
            for r in json.loads(f.read_text(encoding="utf-8")):
                if r.get("url") and r["url"] not in seen and r["url"] not in found:
                    found[r["url"]] = r
    for i, r in enumerate(sorted(found.values(), key=lambda r: r["url"]), 1):
        rows.append({**r, "cid": f"s{i:04d}", "source": r.get("source") or "search", "verdict": "in",
                     "reason": f"search: {r.get('query')}", "company_guess": r.get("company") or r.get("company_guess"),
                     "date": r.get("date")})
    (target / "picked.jsonl").write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows), encoding="utf-8")
    (target / "prefetch.json").write_text(json.dumps(state, ensure_ascii=False, indent=0) + "\n", encoding="utf-8")
    print(json.dumps({"rows": len(rows), "from_search": len(found), "with_state": sum(r["cid"] in state for r in rows)}, ensure_ascii=False))


def join(target: Path, parts: list[Path]) -> None:
    """几个来源分开列的结果（各自一个目录、各自的编号前缀）拼成一份 listed.jsonl / candidates.jsonl。"""
    target.mkdir(parents=True, exist_ok=True)
    for name in ("listed.jsonl", "candidates.jsonl"):
        lines = []
        for p in parts:
            if (p / name).exists():
                lines += (p / name).read_text(encoding="utf-8").splitlines(keepends=True)
        (target / name).write_text("".join(lines), encoding="utf-8")
    reports = {p.name: json.loads((p / "listing-report.json").read_text(encoding="utf-8"))["by_source"] for p in parts if (p / "listing-report.json").exists()}
    by_source = {s: v for r in reports.values() for s, v in r.items()}
    (target / "listing-report.json").write_text(json.dumps({"by_source": by_source}, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(json.dumps({s: {"listed": v["listed"], "kept": v["kept"]} for s, v in by_source.items()}, ensure_ascii=False))


def _aliases(c: dict) -> set[str]:
    """公司的几种写法：中英文名、括号里的别名，都化成 name_key。"""
    from backfill import name_key  # noqa: E402
    out = set()
    for n in (c.get("name_en"), c.get("name_zh"), c.get("name") if isinstance(c.get("name"), str) else None, *(c.get("name") if isinstance(c.get("name"), list) else [])):
        if not n:
            continue
        for part in re.split(r"[()（）/]", n):
            k = name_key(part)
            if len(k) >= 3:
                out.add(k)
    return out


def _domain(site: str | None) -> str:
    if not site:
        return ""
    host = re.sub(r"^https?://", "", site).split("/")[0].lower().removeprefix("www.")
    return host


def merge(workdirs: list[Path], capital: Path, window: tuple[str, str] = ("2024-01-01", "9999-12-31")) -> None:
    """把几个工作目录抽出的交易合成一张表：同一家公司（官网域名相同，或名字互相包含）、同一类型、日期相差 30 天以内算一笔。
    官方来源优先；金额对不上的列出来人工看；再和 capital.json 已有的交易比，标出新交易。写 workdirs[0]/merged.json。"""
    sys.path.insert(0, str(Path(__file__).parent))
    from datetime import date
    from backfill import name_key  # noqa: E402

    def same_company(a: dict, b: dict) -> bool:
        if a["domain"] and a["domain"] == b["domain"]:
            return True
        return any(x == y or (min(len(x), len(y)) >= 5 and (x in y or y in x)) for x in a["keys"] for y in b["keys"])

    def close(a: str, b: str) -> bool:
        return abs((date.fromisoformat(a) - date.fromisoformat(b)).days) <= 30

    rows = []
    for wd in workdirs:
        for p in sorted((wd / "extract").glob("answer-*.json")):
            for e in json.loads(p.read_text(encoding="utf-8")):
                if not e.get("deals") or not isinstance(e.get("company"), dict):
                    continue  # 「不是交易」的条目只有 name/scope/why
                c = e["company"]
                for d in e["deals"]:
                    if not d.get("date") or not (window[0] <= d["date"] <= window[1]):
                        continue
                    rows.append({"keys": _aliases(c), "domain": _domain(c.get("site")), "company": c, "deal": d,
                                 "from": f"{wd.name}/{p.name}"})
    merged = []
    for r in sorted(rows, key=lambda r: r["deal"]["date"]):
        m = next((m for m in merged if m["deal"]["type"] == r["deal"]["type"] and close(m["deal"]["date"], r["deal"]["date"]) and same_company(m, r)), None)
        if not m:
            merged.append({**r, "reports": [r["deal"].get("source")], "amounts": {r["deal"].get("amount")} - {None}})
            continue
        m["keys"] |= r["keys"]
        m["domain"] = m["domain"] or r["domain"]
        m["reports"].append(r["deal"].get("source"))
        if r["deal"].get("amount"):
            m["amounts"].add(r["deal"]["amount"])
        if r["company"].get("scope") == "in":
            m["company"] = {**m["company"], "scope": "in"}
        for k in ("region", "site"):
            m["company"][k] = m["company"].get(k) or r["company"].get(k)
        if r["deal"].get("level") == "official" and m["deal"].get("level") != "official":
            m["deal"] = r["deal"]
    data = json.loads(capital.read_text(encoding="utf-8"))
    cos = {c["id"]: c for c in data["companies"]}
    existing = [{"keys": {name_key(n) for n in cos[d["company"]]["name"] if n} - {""}, "domain": _domain(cos[d["company"]].get("site")),
                 "type": d["type"], "date": d["date"]} for d in data["deals"]]
    out = []
    for m in merged:
        old = any(e["type"] == m["deal"]["type"] and close(e["date"], m["deal"]["date"]) and same_company(e, m) for e in existing)
        out.append({"new": not old, "scope": m["company"].get("scope"), "company": m["company"], "deal": m["deal"],
                    "reports": len(m["reports"]), "sources": sorted({x for x in m["reports"] if x}),
                    "amount_conflict": sorted(m["amounts"]) if len(m["amounts"]) > 1 else None})
    (workdirs[0] / "merged.json").write_text(json.dumps(out, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    new = [o for o in out if o["new"]]
    print(json.dumps({"extracted": len(rows), "merged": len(out), "already_in_capital": len(out) - len(new),
                      "new": dict(Counter(o["scope"] for o in new)), "types": dict(Counter(o["deal"]["type"] for o in out)),
                      "no_region": sum(not o["company"].get("region") for o in new),
                      "official": sum(o["deal"].get("level") == "official" for o in out),
                      "amount_conflicts": sum(bool(o["amount_conflict"]) for o in out)}, ensure_ascii=False))


def recall(workdir: Path, gold_name: str = "gold.json", also: list[Path] | None = None) -> None:
    """对照名单里的每一笔，看候选和抽出的交易里有没有：按公司名（中英文、去后缀）和日期相差 30 天以内匹配。"""
    sys.path.insert(0, str(Path(__file__).parent))
    from backfill import name_key  # noqa: E402
    gold = json.loads((workdir / gold_name).read_text(encoding="utf-8"))
    cands, listed, verdicts, extracted = [], [], {}, []
    for wd in [workdir, *(also or [])]:
        for name, bucket in (("candidates.jsonl", cands), ("listed.jsonl", listed)):
            if (wd / name).exists():
                bucket += [json.loads(x) for x in (wd / name).read_text(encoding="utf-8").splitlines()]
        for p in sorted((wd / "search").glob("answer-*.json")):  # 按月搜索得到的文章，等同于已列出、已挑中
            for r in json.loads(p.read_text(encoding="utf-8")):
                r = {**r, "date": r.get("date") or "", "cid": "s:" + r["url"]}
                listed.append(r)
                cands.append(r)
                verdicts[r["cid"]] = {"verdict": "in"}
        for p in sorted((wd / "triage").glob("answer-*.json")):
            for v in json.loads(p.read_text(encoding="utf-8")):
                verdicts[v["cid"]] = v
        for p in sorted((wd / "extract").glob("answer-*.json")):
            for e in json.loads(p.read_text(encoding="utf-8")):
                for d in e.get("deals") or []:
                    extracted.append((e["company"], d))

    def near(a: str, b: str) -> bool:
        from datetime import date
        if not a or not b:
            return True  # 搜索结果没给日期的，只按公司名对
        return abs((date.fromisoformat(a) - date.fromisoformat(b)).days) <= 30

    def hit(text: str, g: dict) -> bool:
        keys = {name_key(g.get("company_en") or ""), name_key(g.get("company") or "")} - {""}
        flat = name_key(text)
        return any(k and len(k) >= 3 and k in flat for k in keys) or any(n and n in text for n in (g.get("company"), g.get("company_en")) if n and len(n) >= 2)

    rows, stages = [], Counter()
    for g in gold:
        in_listed = [r for r in listed if hit(r["title"] + " " + r.get("blurb", ""), g) and near(r["date"], g["date"])]
        in_cands = [r for r in cands if r in in_listed or (hit(r["title"] + " " + r.get("blurb", ""), g) and near(r["date"], g["date"]))]
        picked_ = [r for r in in_cands if verdicts.get(r["cid"], {}).get("verdict") in ("in", "unsure")]
        got = [d for c, d in extracted if (hit(f"{c.get('name', '')} {c.get('name_en', '')} {c.get('name_zh', '')}", g)) and near(d["date"], g["date"])]
        stage = "extracted" if got else "picked" if picked_ else "candidate" if in_cands else "listed" if in_listed else "not listed"
        stages[stage] += 1
        rows.append({"company": g.get("company_en") or g["company"], "date": g["date"], "type": g["type"], "stage": stage, "set": g.get("set"),
                     "sources": sorted({r["source"] for r in in_listed}), "gold_source": g.get("source")})
    found = stages["extracted"]
    by_set = {}
    for r in rows:
        b = by_set.setdefault(r["set"] or "-", [0, 0])
        b[0] += r["stage"] == "extracted"
        b[1] += 1
    report = {"gold": len(gold), "by_set": {k: f"{a}/{n}" for k, (a, n) in by_set.items()}, "extracted": found, "recall": round(found / max(len(gold), 1), 3), "stages": dict(stages), "rows": rows}
    (workdir / gold_name.replace("gold", "recall-report")).write_text(json.dumps(report, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(json.dumps({k: v for k, v in report.items() if k != "rows"}, ensure_ascii=False))
    for r in rows:
        if r["stage"] != "extracted":
            print(f"  missed at {r['stage']:>10}: [{r['set'] or '-'}] {r['date']} {r['company']} ({r['type']}) sources={r['sources']}")


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = p.add_subparsers(dest="cmd", required=True)
    a = sub.add_parser("list")
    a.add_argument("dir", type=Path)
    a.add_argument("--start", required=True)
    a.add_argument("--end", required=True)
    a.add_argument("--only", action="append", default=[], choices=list(SOURCES))
    a.add_argument("--prefix", default="c", help="候选编号前缀；同一时段分两次列时用不同前缀，编号不冲突")
    b = sub.add_parser("batches")
    b.add_argument("dir", type=Path)
    b.add_argument("--size", type=int, default=300)
    b.add_argument("--skip", action="append", type=Path, default=[], help="这些工作目录已挑过的文章跳过")
    f = sub.add_parser("prefetch")
    f.add_argument("dir", type=Path)
    k = sub.add_parser("pack")
    k.add_argument("dir", type=Path)
    k.add_argument("--size", type=int, default=30)
    k.add_argument("--known", action="append", type=Path, default=[], help="这些工作目录已抽过的交易，FF News 独家的同一笔不再送")
    gg = sub.add_parser("gather")
    gg.add_argument("dir", type=Path)
    gg.add_argument("parts", type=Path, nargs="+")
    gg.add_argument("--search", action="append", type=Path, default=[], help="按月搜索的工作目录（含 search/answer-*.json）")
    j = sub.add_parser("join")
    j.add_argument("dir", type=Path)
    j.add_argument("parts", type=Path, nargs="+")
    c = sub.add_parser("picked")
    c.add_argument("dir", type=Path)
    c.add_argument("--size", type=int, default=20)
    c.add_argument("--skip", action="append", type=Path, default=[], help="这些工作目录已抽过的文章跳过")
    g = sub.add_parser("merge")
    g.add_argument("dirs", type=Path, nargs="+")
    g.add_argument("--capital", type=Path, default=Path(__file__).resolve().parents[2] / "data" / "capital" / "capital.json")
    g.add_argument("--start", default="2024-01-01")
    g.add_argument("--end", default="9999-12-31")
    r = sub.add_parser("recall")
    r.add_argument("dir", type=Path)
    r.add_argument("--gold", default="gold.json", help="对照名单文件名（在 DIR 里）")
    r.add_argument("--also", action="append", type=Path, default=[], help="同一时段的其他工作目录（另列的来源、按月搜索）")
    args = p.parse_args(argv)
    if args.cmd == "list":
        listing(args.dir, args.start, args.end, args.only, args.prefix)
    elif args.cmd == "batches":
        batches(args.dir, args.size, args.skip)
    elif args.cmd == "prefetch":
        prefetch(args.dir)
    elif args.cmd == "pack":
        pack(args.dir, args.size, args.known)
    elif args.cmd == "gather":
        gather(args.dir, args.parts, args.search)
    elif args.cmd == "join":
        join(args.dir, args.parts)
    elif args.cmd == "merge":
        merge(args.dirs, args.capital, (args.start, args.end))
    elif args.cmd == "picked":
        picked(args.dir, args.size, args.skip)
    else:
        recall(args.dir, args.gold, args.also)


if __name__ == "__main__":
    main()
