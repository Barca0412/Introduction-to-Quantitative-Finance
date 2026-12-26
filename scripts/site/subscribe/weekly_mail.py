"""The weekly e-mail: which stories and papers a reader gets, and what the mail looks like.

Standard library only; used by subscribe_server.py (preview-weekly, send-test --week, send-weekly).

Input is one week's file written by the site build (scripts/site/weekly_mail.mjs, served at
/weekly-mail/<week>.json): the issue's top stories, more stories by score, and all the week's papers.

Every reader gets a mail of the same length: 5 top stories, 6 more stories, 10 papers.
  - A reader who chose no interests gets papers spread evenly over the finance fields.
  - A reader with interests gets up to 6 papers that match them first ("您关注的方向"), then papers
    from the other fields, spread evenly; and up to 3 of the 6 further stories from their fields.
An interest is a whole row 'd:<field>', a whole column 't:<task>' or one cell 'd:<field>|t:<task>'
of the sign-up grid; papers carry both labels (fd, tt), news stories only the field.

Mails are laid out with tables and inline styles so they survive mail clients (the 简报清单式 design;
the 报纸头版式 one was tried in real mailboxes on 2026-12-16 and not chosen). The per-reader links are the
placeholders {{UNSUB_URL}} and {{TOPICS_URL}}: one rendering serves all readers with the same interests,
`personalize` fills them in.

Which links a reader follows is noted, to learn what readers care about: when `render` is given a
signer, every link to a story, a paper or the two site pages goes through /api/subscribe/go on the site,
which notes it and sends the reader on (see subscribe_server.py). The address it leads to is signed, so the
service forwards only to addresses a mail really held. The mail says so in its last lines. Not noted: the
links of the plain-text part, the reader's own links (topics, suggestions, unsubscribe), and whether a mail
was opened at all (it fetches nothing).
"""
from __future__ import annotations

import base64
import datetime
import html
import re
from pathlib import Path
from typing import Callable, Dict, List, Optional, Tuple
from urllib.parse import quote, urlencode

N_PAPERS = 10      # papers per mail (the WeChat edition has 5)
N_FOCUS = 6        # at most this many of them from the reader's interests
N_OTHERS = 6       # "其他值得一看"
N_FOCUS_NEWS = 3   # at most this many of those from the reader's fields
N_SITE = 4         # at most this many items of "本站新内容"
MAX_LABELS = 2     # field labels per story or paper
UNSUB, TOPICS, FEEDBACK = "{{UNSUB_URL}}", "{{TOPICS_URL}}", "{{FEEDBACK_URL}}"
READER = "{{READER}}"  # in the links that note a click: stands for the reader, and can do nothing else

ID_RE = r"[a-z0-9][a-z0-9\-]{0,40}"
PICK_RE = re.compile(rf"^(?:d:(?P<d>{ID_RE})(?:\|t:(?P<t>{ID_RE}))?|t:(?P<t2>{ID_RE}))$")
# Short names, as on the sign-up grid (docs/.vitepress/theme/i18n/messages/subscribe.mjs).
DOMAIN = {
    "asset-pricing": "资产定价", "trading": "交易执行", "portfolio-risk": "组合风险", "derivatives": "衍生品",
    "credit-banking": "信用银行", "corporate-finance": "公司金融", "fin-nlp": "文本舆情", "crypto-defi": "加密资产",
    "macro-policy": "宏观政策", "insurance-household": "保险个人", "market-structure": "市场结构", "general": "通用金融",
}
TASK = {
    "forecasting": "预测", "pricing": "定价", "decision": "交易决策", "signal-mining": "因子挖掘",
    "understanding": "理解问答", "risk-assessment": "风险评估", "generation": "生成", "simulation": "市场模拟",
    "multi-task": "多任务",
}
WEEKDAYS = "一二三四五六日"

# The site's colours (tokens.css), written out: mail clients know no CSS variables.
BG, PAPER, SURFACE, INK, MUTED, ACCENT, RULE = "#f7f7f7", "#ffffff", "#ebebeb", "#0d2a1c", "#5f6b64", "#f6e016", "#dfdfdf"
SANS = "-apple-system,BlinkMacSystemFont,'PingFang SC','Hiragino Sans GB','Microsoft YaHei','Helvetica Neue',Arial,sans-serif"
SERIF = "Georgia,'Times New Roman','Songti SC',SimSun,serif"
FOOT_TEXT = "资讯和论文总结由大模型整理，引用请以原文为准。"
NOTED_TEXT = "为改进选题，本站会记录您点击了信中的哪些链接。"
SITE_NAME = "AI+金融开放平台"
# The two lines under the date: what this mail gives its reader, then who sends it, with the first half of the
# home page's tagline (docs/.vitepress/theme/i18n/messages/home.mjs): keep that half the same. 您, never 你.
TAGLINE = "一周一封，看懂全球 AI × 金融，从学术前沿到业界动态。\n来自 AI+金融开放平台，Agent 时代的金融数据基础设施。"
TAGLINE_EN = ("One email a week on global AI × finance, from academic research to industry.\n"
              "From AI + Finance Open Platform, the financial data infrastructure for the agent era.")
SITE_NAME_EN = "AI + Finance Open Platform"
LANGS = ("zh", "en")  # a reader chooses the language of the mail when signing up
DOMAIN_EN = {
    "asset-pricing": "Asset Pricing", "trading": "Trading", "portfolio-risk": "Portfolio & Risk", "derivatives": "Derivatives",
    "credit-banking": "Credit & Banking", "corporate-finance": "Corporate Finance", "fin-nlp": "Text & Sentiment",
    "crypto-defi": "Crypto & DeFi", "macro-policy": "Macro & Policy", "insurance-household": "Insurance & Personal",
    "market-structure": "Market Structure", "general": "General Finance",
}
TASK_EN = {
    "forecasting": "Forecasting", "pricing": "Pricing", "decision": "Trading Decisions", "signal-mining": "Factor Mining",
    "understanding": "Understanding & QA", "risk-assessment": "Risk Assessment", "generation": "Generation",
    "simulation": "Market Simulation", "multi-task": "Multi-Task",
}
# Every word a mail says, in both languages. The Chinese mail is formal ("您"); the English one plain and polite.
WORDS = {
    "zh": {
        "html": "zh-CN", "title": "AI × 金融周报 第 {n} 周", "default_title": "AI × 金融周报", "tagline": TAGLINE, "site_name": SITE_NAME,
        "preheader": "本周要闻：", "join": "；", "list": "、", "more": " 等", "authors": "作者：",
        "site_news": "本站新内容", "top": "本周要闻", "others": "其他值得一看", "papers": "本周论文",
        "focus": "您关注的方向", "rest": "其他方向", "count": "{n} 篇",
        "sorted": "按您选择的方向排序：{names}。", "sorted_more": " 等 {n} 个", "edit": "修改",
        "none_match": "本周您选择的方向暂无新论文，以下论文为各方向均衡选取。", "edit_topics": "修改方向",
        "full": "看完整一期（{n} 件事）", "full_name": "看完整一期", "radar": "更多论文", "feedback": "反馈与建议",
        "foot": FOOT_TEXT, "noted": NOTED_TEXT, "why": "您收到此邮件，是因为订阅了 AI × 金融周报。",
        "change": "修改关注方向", "unsub": "退订", "sep": "　·　", "colon": "：", "bracket": "【{x}】", "group": "〔{x}〕",
        "qr": {"wechat-qr": ("公众号", "微信扫码关注", "公众号二维码"), "site-qr": ("网站", "扫码用手机打开", "网站二维码")},
        "kind_story": "要闻", "kind_paper": "论文", "kind_button": "按钮", "kind_site": "本站新内容",
    },
    "en": {
        "html": "en", "title": "AI × Finance Weekly · Week {n}", "default_title": "AI × Finance Weekly", "tagline": TAGLINE_EN,
        "site_name": SITE_NAME_EN, "preheader": "This week: ", "join": "; ", "list": ", ", "more": " et al.", "authors": "Authors: ",
        "site_news": "New on the site", "top": "Top stories", "others": "Also worth reading", "papers": "Papers this week",
        "focus": "Your topics", "rest": "Other topics", "count": "{n} papers",
        "sorted": "Sorted by the topics you chose: {names}.", "sorted_more": " and {n} more", "edit": "Change",
        "none_match": "There are no new papers in your topics this week, so these papers are spread across all topics.",
        "edit_topics": "Change topics",
        "full": "Read the full issue ({n} stories)", "full_name": "Read the full issue", "radar": "More papers", "feedback": "Feedback",
        "foot": "News and paper summaries are written with the help of large language models; please cite the original sources.",
        "noted": "To improve our selection, we record which links in this email you click. ",
        "why": "You are receiving this email because you subscribed to AI × Finance Weekly. ",
        "change": "Change topics", "unsub": "Unsubscribe", "sep": " · ", "colon": ": ", "bracket": "[{x}]", "group": "({x})",
        "qr": {"site-qr-en": ("Website", "Scan to open on your phone", "QR code of the website")},  # no WeChat code in English
        "kind_story": "要闻", "kind_paper": "论文", "kind_button": "按钮", "kind_site": "本站新内容",
    },
}


def lang_of(lang: Optional[str]) -> str:
    return lang if lang in LANGS else "zh"


# The two QR codes at the end of a mail travel inside it (as inline parts, "cid:" in the page), so they show
# without the reader allowing remote pictures and nothing is fetched when a mail is opened. A file that is
# missing is simply left out: mail-assets/wechat-qr.png (the WeChat account) and mail-assets/site-qr.png.
# English mails carry only the English site's code (site-qr-en.png): WORDS[lang]["qr"] lists the ones a language shows.
ASSETS = Path(__file__).resolve().parent / "mail-assets"
QR = (("wechat-qr", "wechat-qr.png", "公众号", "微信扫码关注", "公众号二维码"),
      ("site-qr", "site-qr.png", "网站", "扫码用手机打开", "网站二维码"),
      ("site-qr-en", "site-qr-en.png", "Website", "Scan to open on your phone", "QR code of the website"))
QR_SIZE = 92

e = html.escape


# ---------------------------------------------------------------- who gets what

def parse_picks(picks: Optional[List[str]]) -> List[Tuple[Optional[str], Optional[str]]]:
    """[(field or None, task or None)] for well-formed interests; a bare field id is a whole row."""
    out = []
    for key in picks or []:
        m = PICK_RE.match(key if ":" in key else f"d:{key}")
        if m:
            out.append((m.group("d"), m.group("t") or m.group("t2")))
    return out


def pick_names(picks: Optional[List[str]], lang: str = "zh") -> List[str]:
    """'交易执行 × 预测', '衍生品（全部任务）', '预测（全部领域）'; in English 'Trading × Forecasting',
    'Derivatives (all tasks)', 'Forecasting (all domains)'."""
    if lang_of(lang) == "en":
        return [f"{DOMAIN_EN.get(d, d)} × {TASK_EN.get(t, t)}" if d and t
                else (f"{DOMAIN_EN.get(d, d)} (all tasks)" if d else f"{TASK_EN.get(t, t)} (all domains)")
                for d, t in parse_picks(picks)]
    return [f"{DOMAIN.get(d, d)} × {TASK.get(t, t)}" if d and t else (f"{DOMAIN.get(d, d)}（全部任务）" if d else f"{TASK.get(t, t)}（全部领域）")
            for d, t in parse_picks(picks)]


def matches(paper: Dict, parsed: List[Tuple[Optional[str], Optional[str]]]) -> bool:
    """A cell needs field and task, a row only the field, a column only the task."""
    fd, tt = paper.get("fd") or [], paper.get("tt") or []
    return any((d is None or d in fd) and (t is None or t in tt) for d, t in parsed)


def spread(papers: List[Dict], n: int) -> List[Dict]:
    """Up to n papers, taken in turns from the finance fields so that no field crowds out the rest.

    `papers` is in rank order (core first, then focus score). Each round every field gives its best
    paper not yet taken; fields go in the order of their best paper. A paper counts for its first field.
    The result is back in rank order.
    """
    rank = {id(p): i for i, p in enumerate(papers)}
    groups: Dict[str, List[Dict]] = {}
    for p in papers:
        groups.setdefault((p.get("fd") or ["general"])[0], []).append(p)
    out: List[Dict] = []
    while len(out) < n and any(groups.values()):
        for queue in groups.values():
            if queue and len(out) < n:
                out.append(queue.pop(0))
    return sorted(out, key=lambda p: rank[id(p)])


def select(data: Dict, picks: Optional[List[str]] = None, lang: str = "zh") -> Dict:
    """One reader's mail content: the same number of stories and papers whatever the interests."""
    parsed = parse_picks(picks)
    papers = data.get("papers") or []
    total = min(N_PAPERS, len(papers))
    hits = [p for p in papers if matches(p, parsed)] if parsed else []
    focus = spread(hits, N_FOCUS)
    taken = {id(p) for p in focus}
    rest = spread([p for p in papers if id(p) not in taken and not matches(p, parsed)], total - len(focus)) if parsed \
        else spread(papers, total)
    if len(focus) + len(rest) < total:
        # the other fields ran out: more of the reader's own, so the mail keeps its length
        more = [p for p in hits if id(p) not in taken][: total - len(focus) - len(rest)]
        focus = sorted(focus + more, key=papers.index)

    stories = data.get("others") or []
    fields = {d for d, _ in parsed if d}
    near = [s for s in stories if fields & set(s.get("domains") or [])][:N_FOCUS_NEWS] if fields else []
    others = near + [s for s in stories if not any(s is x for x in near)][: N_OTHERS - len(near)]
    return {
        "top": data.get("top") or [], "others": others, "focus": focus, "rest": rest,
        "picked": bool(parsed), "names": pick_names(picks, lang),
    }


def variant_key(picks: Optional[List[str]]) -> Tuple[str, ...]:
    """Readers with the same interests get the same content: one rendering for all of them."""
    return tuple(sorted(set(k if ":" in k else f"d:{k}" for k in picks or [] if PICK_RE.match(k if ":" in k else f"d:{k}"))))


# ---------------------------------------------------------------- shared pieces of the two designs

def headline(text: str, limit: int = 26) -> str:
    """The start of a story, short enough for a subject line: whole clauses while they fit, never half a clause
    unless the first one alone is far too long (phones show about 30 characters of a subject)."""
    clauses = [c for c in re.split(r"[，；,;]", text.strip().rstrip("。.")) if c.strip()]
    if not clauses:
        return ""
    out = clauses[0].strip()
    for clause in clauses[1:]:
        if len(out) + 1 + len(clause.strip()) > limit:
            break
        out = f"{out}，{clause.strip()}"
    return out if len(out) <= limit + 10 else out[:limit + 9] + "…"


def headline_en(text: str, limit: int = 80) -> str:
    """The start of an English story for a subject line: whole words, about as long as a phone shows."""
    text = text.strip().rstrip(".")
    if len(text) <= limit:
        return text
    cut = text[:limit].rsplit(" ", 1)[0].rstrip(",;:")
    return cut + "…"


def english_story(x: Dict) -> Dict:
    return {**x, "text": x.get("en") or x["text"],
            "links": [{**l, "name": l.get("nameEn") or l["name"]} for l in x.get("links") or []]}


def english_paper(p: Dict) -> Dict:
    """A paper as the English mail shows it: the English one-line summary (none when it is not written yet),
    the institutions under their English names, the paper's page on the English site."""
    out = {**p, "summary": p.get("summaryEn") or "", "url": english_path(p["url"])}
    if "orgsEn" in p:
        out["orgs"], out["moreOrgs"] = p.get("orgsEn") or [], p.get("moreOrgsEn")
    return out


def english_path(path: str) -> str:
    return path if path.startswith("/en/") or not path.startswith("/") else "/en" + path


def site_items(data: Dict, lang: str) -> List[Dict]:
    """"本站新内容" in the reader's language: [{title, text, url}], at most N_SITE."""
    out = []
    for x in data.get("site") or []:
        if not (x.get("title") and x.get("url")):
            continue
        if lang == "en":
            if x.get("titleEn") and x.get("textEn"):
                out.append({"title": x["titleEn"], "text": x["textEn"], "url": x.get("urlEn") or english_path(x["url"])})
        else:
            out.append({"title": x["title"], "text": x.get("text") or "", "url": x["url"]})
    return out[:N_SITE]


class Mail:
    """One week's mail for one set of interests: the words both designs and the text version share."""

    def __init__(self, data: Dict, view: Dict, site: str, images: Optional[Dict[str, bytes]] = None,
                 sign: Optional[Callable[[str, str], str]] = None, lang: str = "zh"):
        self.lang = lang = lang_of(lang)
        self.w = w = WORDS[lang]
        if lang == "en":
            view = {**view, "top": [english_story(x) for x in view["top"]], "others": [english_story(x) for x in view["others"]],
                    "focus": [english_paper(p) for p in view["focus"]], "rest": [english_paper(p) for p in view["rest"]]}
        self.data, self.view, self.site = data, view, site.rstrip("/")
        self.images = images or {}
        self.sign = sign  # (week, address) -> signature; None: plain links, nothing is noted
        self.week = data["id"]
        no = data.get("weekNo")
        self.title = (w["title"].format(n=no) if no else w["default_title"]) if lang == "en" else (data.get("title") or w["default_title"])
        top = view["top"]
        lead = (headline_en if lang == "en" else headline)(top[0]["text"]) if top else ""
        self.subject = f"{self.title}{' | ' if lang == 'en' else '｜'}{lead}" if lead else self.title
        self.preheader = (w["preheader"] + w["join"].join(s["text"].rstrip("。.") for s in top[1:3])) if len(top) > 1 else self.title
        a, b = data["from"], data["to"]
        self.dates = f"{a[:4]}.{a[5:7]}.{a[8:10]} – {b[5:7]}.{b[8:10]}"
        st = data.get("stats") or {}
        so_far = data.get("current") and data.get("today")
        if lang == "en":
            when = f"This week (to {int(data['today'][5:7])}/{int(data['today'][8:10])})" if so_far else "This week"
            self.summary = (f"{when} we collected {st.get('collected', 0):,} news items from {st.get('sources', 0)} sources, kept "
                            f"{st.get('relevant', 0)} relevant ones and merged them into {st.get('events', 0)} stories; the Paper Radar "
                            f"added {st.get('papers', 0)} new papers, {st.get('core', 0)} of them core.")
        else:
            when = f"本周（截至 {int(data['today'][5:7])}/{int(data['today'][8:10])}）" if so_far else "这一周"
            self.summary = (f"{when}从 {st.get('sources', 0)} 个信源收集 {st.get('collected', 0):,} 条新闻，筛出 {st.get('relevant', 0)} 条相关、"
                            f"合并成 {st.get('events', 0)} 件事；论文雷达收录 {st.get('papers', 0)} 篇新论文，其中核心 {st.get('core', 0)} 篇。")
        self.stats = f"{st.get('sources', 0)} 个信源 · {st.get('events', 0)} 件事 · {st.get('papers', 0)} 篇论文"
        self.events = st.get("events", 0)
        links = data.get("links") or {}
        if lang == "en":
            self.full = self.url(links.get("issueEn") or f"/en/news/{self.week}/")
            self.radar = self.url(links.get("radarEn") or "/en/arxiv/")
        else:
            self.full = self.url(links.get("issue") or f"/news/{self.week}/")
            self.radar = self.url(links.get("radar") or "/arxiv/")
        self.papers = view["focus"] + view["rest"]
        # "本站新内容": what the site itself gained that week, written by the editors, the same for every reader
        self.site_news = site_items(data, lang)
        names = view["names"]
        if not view["picked"]:
            self.note, self.note_link = "", ""  # nothing to say: the footer has the link for choosing topics
        elif view["focus"]:
            shown = w["list"].join(names[:2]) + (w["sorted_more"].format(n=len(names) - 2 if lang == "en" else len(names)) if len(names) > 2 else "")
            self.note, self.note_link = w["sorted"].format(names=shown), w["edit"]
        else:
            self.note, self.note_link = w["none_match"], w["edit_topics"]
        # two groups only when the reader's interests found something
        self.groups = ([(w["focus"], view["focus"]), (w["rest"], view["rest"])] if view["focus"] and view["rest"]
                       else [(w["focus"] if view["focus"] else "", self.papers)])

    def url(self, path: str) -> str:
        return site_url(self.site, self.week, path)

    def go(self, url: str) -> str:
        """The address a link in the page gets. In a signed mail it goes through the site, which notes that
        this reader followed it and sends the reader on to `url`; otherwise it is `url` itself."""
        if not self.sign:
            return url
        return f"{self.site}/api/subscribe/go?{urlencode({'w': self.week, 's': self.sign(self.week, url), 'u': url})}&r={READER}"


def site_url(site: str, week: str, path: str) -> str:
    """A link into the site, marked for the visit statistics as coming from this week's mail."""
    query = urlencode({"utm_source": "weekly-mail", "utm_medium": "email", "utm_campaign": week})
    return f"{site.rstrip('/')}{path}{'&' if '?' in path else '?'}{query}"


def link_names(data: Dict, site: str) -> Dict[str, Tuple[str, str]]:
    """What every link of an issue's mails leads to: {address: (kind, name)}, for the summary of what was followed."""
    names: Dict[str, Tuple[str, str]] = {}
    for story in (data.get("top") or []) + (data.get("others") or []):
        for source in story.get("links") or []:
            names[source["url"]] = ("要闻", f"{headline(story['text'])}（{source['name']}）")
    for p in data.get("papers") or []:
        names[site_url(site, data["id"], p["url"])] = ("论文", p["title"])
    links = data.get("links") or {}
    names[site_url(site, data["id"], links.get("issue") or f"/news/{data['id']}/")] = ("按钮", "看完整一期")
    names[site_url(site, data["id"], links.get("radar") or "/arxiv/")] = ("按钮", "更多论文")
    for x in site_items(data, "zh"):
        names[site_url(site, data["id"], x["url"])] = ("本站新内容", x["title"])
    # the English mail's links to the site's own pages: named in Chinese too, for the editors' summary
    for p in data.get("papers") or []:
        names[site_url(site, data["id"], english_path(p["url"]))] = ("论文", p["title"])
    names[site_url(site, data["id"], links.get("issueEn") or f"/en/news/{data['id']}/")] = ("按钮", "看完整一期（英文）")
    names[site_url(site, data["id"], links.get("radarEn") or "/en/arxiv/")] = ("按钮", "更多论文（英文）")
    zh_titles = {x.get("titleEn"): x["title"] for x in data.get("site") or [] if x.get("titleEn")}
    for x in site_items(data, "en"):
        names[site_url(site, data["id"], x["url"])] = ("本站新内容", f"{zh_titles.get(x['title'], x['title'])}（英文）")
    return names


def labels(ids: List[str], lang: str = "zh") -> str:
    names = DOMAIN_EN if lang == "en" else DOMAIN
    return " · ".join(names.get(d, d) for d in (ids or [])[:MAX_LABELS])


def who(p: Dict, lang: str = "zh") -> str:
    """Institutions (the school or company, not the department), or the authors when none is known."""
    w = WORDS[lang_of(lang)]
    if p.get("orgs"):
        return w["list"].join(p["orgs"]) + (w["more"] if p.get("moreOrgs") else "")
    if p.get("authors"):
        return w["authors"] + w["list"].join(p["authors"]) + (w["more"] if p.get("moreAuthors") else "")
    return ""


def day_label(day: str) -> str:
    y, m, d = (int(x) for x in day.split("-"))
    return f"{m}/{d} 周{WEEKDAYS[datetime.date(y, m, d).weekday()]}"


def dot(*parts: str, sep: str = "　·　") -> str:
    return sep.join(p for p in parts if p)


def link(url: str, text: str, color: str = MUTED, size: float = 13) -> str:
    return f'<a href="{e(url)}" style="color:{color};text-decoration:underline;font-size:{size}px;">{e(text)}</a>'


def sources(mail: "Mail", story: Dict, n: int = 2, size: float = 13) -> str:
    return mail.w["list"].join(link(mail.go(s["url"]), s["name"], size=size) for s in (story.get("links") or [])[:n])


def button(url: str, text: str, bg: str = ACCENT, color: str = INK) -> str:
    return (f'<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="display:inline-table;margin:0 10px 10px 0;">'
            f'<tr><td bgcolor="{bg}" style="background:{bg};border-radius:999px;">'
            f'<a href="{e(url)}" style="display:inline-block;padding:11px 22px;font-family:{SANS};font-size:15px;font-weight:600;'
            f'color:{color};text-decoration:none;border-radius:999px;">{e(text)}</a></td></tr></table>')


def load_images(folder: Optional[Path] = None, lang: str = "zh") -> Dict[str, bytes]:
    """{content id: PNG bytes} for the QR codes that exist and that a mail in `lang` shows."""
    folder = Path(folder) if folder else ASSETS
    return {cid: (folder / name).read_bytes() for cid, name, *_ in QR
            if cid in WORDS[lang_of(lang)]["qr"] and (folder / name).is_file()}


def opened(mail: Mail) -> str:
    """The 1×1 transparent picture that tells the subscribe service the mail was loaded; only in a mail whose
    links note who follows them (see Mail.go), and only with the reader's mark, which can do nothing else."""
    if not mail.sign:
        return ""
    src = f"{mail.site}/api/subscribe/open?{urlencode({'w': mail.week})}&r={READER}"
    return (f'<img src="{e(src)}" width="1" height="1" alt="" border="0" '
            f'style="display:block;width:1px;height:1px;border:0;margin:0;padding:0;opacity:0;">')


def ending(mail: Mail, size: int = 12) -> str:
    """The close of a mail, short and centred: the QR codes side by side, the two-line sign-off, the small print."""
    host = mail.site.split("://", 1)[-1]
    home = "/en/" if mail.lang == "en" else "/"
    cells = "".join(
        f'<td align="center" valign="top" style="padding:0 16px;font-family:{SANS};text-align:center;">'
        f'<img src="cid:{cid}" width="{QR_SIZE}" height="{QR_SIZE}" alt="{e(alt)}" style="display:block;margin:0 auto;border:1px solid {RULE};border-radius:6px;">'
        f'<div style="padding-top:8px;font-size:13px;line-height:19px;font-weight:700;color:{INK};">{e(title)}</div>'
        f'<div style="font-size:12px;line-height:18px;color:{MUTED};">{e(hint)}</div></td>'
        for cid, (title, hint, alt) in ((cid, mail.w["qr"][cid]) for cid, *_ in QR if cid in mail.images))
    codes = (f'<table role="presentation" align="center" cellpadding="0" cellspacing="0" border="0" style="margin:0 auto 16px;"><tr>{cells}</tr></table>'
             if cells else "")
    return (f'<div style="text-align:center;">{codes}'
            f'<div style="font-size:13.5px;line-height:21px;font-weight:700;color:{INK};">{e(mail.w["site_name"])}</div>'
            f'<div style="font-size:13px;line-height:21px;">{link(mail.site + home, host + home.rstrip("/"), INK, 13)}</div>'
            f'<div style="padding-top:10px;font-size:{size}px;line-height:20px;color:{MUTED};">{e(mail.w["foot"])}<br>'
            f'{e(mail.w["why"])}{e(mail.w["noted"]) if mail.sign else ""}<span style="white-space:nowrap;">{link(TOPICS, mail.w["change"], MUTED, size)}{mail.w["sep"]}{link(UNSUB, mail.w["unsub"], MUTED, size)}</span></div></div>')


def shell(body: str, mail: Mail) -> str:
    """The page around a design: preheader, centred 600px column, phone tweaks."""
    return f"""<!doctype html>
<html lang="{mail.w['html']}" xmlns="http://www.w3.org/1999/xhtml">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>{e(mail.subject)}</title>
<style>
  body {{ margin:0; padding:0; }}
  a {{ color:{INK}; }}
  @media only screen and (max-width: 620px) {{
    .wrap {{ width:100% !important; }}
    .px {{ padding-left:18px !important; padding-right:18px !important; }}
    .stack {{ display:block !important; width:100% !important; max-width:100% !important; }}
    .gap {{ display:none !important; }}
    .h1 {{ font-size:22px !important; line-height:30px !important; }}
    .mast {{ font-size:34px !important; line-height:42px !important; }}
    .lead {{ font-size:23px !important; line-height:32px !important; }}
  }}
</style>
</head>
<body style="margin:0;padding:0;background:{BG};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:{BG};font-size:1px;line-height:1px;">{e(mail.preheader)}&#8199;&#847;&#8199;&#847;&#8199;&#847;&#8199;&#847;&#8199;&#847;&#8199;&#847;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="{BG}" style="background:{BG};">
<tr><td align="center" style="padding:20px 10px 32px;">
<!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<table role="presentation" class="wrap" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;margin:0 auto;">
{body}
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table>
{opened(mail)}
</body>
</html>"""


# ---------------------------------------------------------------- the page

def build_page(mail: Mail) -> str:
    view = mail.view

    def section_title(text: str, count: Optional[int] = None) -> str:
        # A heading a reader finds at a glance: large, dark, with a short yellow rule under it (no coloured side bar).
        badge = (f'&nbsp;<span style="display:inline-block;vertical-align:3px;background:{ACCENT};color:{INK};border-radius:6px;padding:0 8px;'
                 f'font-size:14px;line-height:22px;font-weight:700;">{count}</span>') if count else ""
        return (f'<tr><td class="px" style="padding:30px 32px 6px;font-family:{SANS};">'
                f'<div style="font-size:20px;line-height:28px;font-weight:700;color:{INK};">{e(text)}{badge}</div>'
                f'<div style="width:32px;height:3px;line-height:3px;font-size:0;background:{ACCENT};margin-top:8px;">&nbsp;</div></td></tr>')

    top = ""
    for i, x in enumerate(view["top"], 1):
        border = "" if i == 1 else f"border-top:1px solid {RULE};"
        top += (f'<tr><td class="px" style="padding:0 32px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="{border}">'
                f'<tr><td width="26" valign="top" style="padding:12px 0;font-family:{SANS};font-size:16px;line-height:26px;font-weight:700;color:{INK};">{i}</td>'
                f'<td valign="top" style="padding:12px 0;font-family:{SANS};">'
                f'<div style="font-size:16px;line-height:26px;font-weight:600;color:{INK};">{e(x["text"])}</div>'
                f'<div style="font-size:13px;line-height:21px;color:{MUTED};padding-top:3px;">{dot(e(labels(x.get("domains"), mail.lang)), sources(mail, x), sep=mail.w["sep"])}</div>'
                f'</td></tr></table></td></tr>')

    more = ""
    for x in view["others"]:
        more += (f'<tr><td class="px" style="padding:0 32px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">'
                 f'<tr><td width="18" valign="top" style="padding:8px 0;font-family:{SANS};font-size:15px;line-height:24px;color:{INK};">•</td>'
                 f'<td valign="top" style="padding:8px 0;font-family:{SANS};font-size:15px;line-height:24px;color:{INK};">'
                 f'{e(x["text"])}&nbsp; {sources(mail, x, 1)}</td></tr></table></td></tr>')

    site = ""
    for i, x in enumerate(mail.site_news):
        border = "" if i == 0 else f"border-top:1px solid {RULE};"
        site += (f'<tr><td class="px" style="padding:0 32px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="{border}">'
                 f'<tr><td valign="top" style="padding:10px 0;font-family:{SANS};">'
                 f'<div style="font-size:15.5px;line-height:25px;font-weight:600;">'
                 f'<a href="{e(mail.go(mail.url(x["url"])))}" style="color:{INK};text-decoration:underline;">{e(x["title"])}</a></div>'
                 f'<div style="font-size:14.5px;line-height:24px;color:{INK};padding-top:2px;">{e(x.get("text") or "")}</div>'
                 f'</td></tr></table></td></tr>')
    if site:
        site = section_title(mail.w['site_news']) + site + f'<tr><td class="px" style="padding:14px 32px 0;"><div style="border-bottom:1px solid {RULE};"></div></td></tr>'

    note = (f'<tr><td class="px" style="padding:0 32px 4px;font-family:{SANS};font-size:13.5px;line-height:22px;color:{MUTED};">'
            f'{e(mail.note)} <span style="white-space:nowrap;">{link(TOPICS, mail.note_link, INK, 13.5)}</span></td></tr>') if mail.note else ""
    pp = ""
    for name, group in mail.groups:
        if name:
            pp += (f'<tr><td class="px" style="padding:16px 32px 0;font-family:{SANS};font-size:15.5px;line-height:24px;font-weight:700;color:{INK};">'
                   f'{e(name)} · {e(mail.w["count"].format(n=len(group)))}</td></tr>')
        for i, p in enumerate(group):
            border = "" if i == 0 else f"border-top:1px solid {RULE};"
            pp += (f'<tr><td class="px" style="padding:0 32px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="{border}">'
                   f'<tr><td style="padding:13px 0;">'
                   f'<a href="{e(mail.go(mail.url(p["url"])))}" style="font-family:{SERIF};font-size:16px;line-height:24px;font-weight:700;color:{INK};text-decoration:none;">{e(p["title"])}</a>'
                   + (f'<div style="font-family:{SANS};font-size:14.5px;line-height:23px;color:{INK};padding-top:5px;">{e(p["summary"])}</div>' if p.get("summary") else "")
                   + f'<div style="font-family:{SANS};font-size:13px;line-height:21px;color:{MUTED};padding-top:3px;">{dot(e(who(p, mail.lang)), e(labels(p.get("fd"), mail.lang)), sep=mail.w["sep"])}</div>'
                   f'</td></tr></table></td></tr>')

    body = f"""
<tr><td bgcolor="{INK}" class="px" style="background:{INK};border-radius:8px 8px 0 0;padding:24px 32px 22px;font-family:{SANS};">
  <div class="h1" style="font-size:26px;line-height:34px;font-weight:700;color:{BG};"><span style="color:{ACCENT};">●</span>&nbsp;{e(mail.title)}</div>
  <div style="font-size:14px;line-height:22px;color:#b9c3bd;padding-top:2px;">{mail.dates}</div>
  <div style="font-size:13px;line-height:21px;color:#b9c3bd;padding-top:12px;margin-top:12px;border-top:1px solid #2c4a3b;">{e(mail.w["tagline"]).replace(chr(10), "<br>")}</div>
</td></tr>
<tr><td bgcolor="{PAPER}" style="background:{PAPER};border-radius:0 0 8px 8px;padding:0 0 8px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td class="px" style="padding:18px 32px;font-family:{SANS};font-size:14.5px;line-height:24px;color:{MUTED};border-bottom:1px solid {RULE};">{e(mail.summary)}</td></tr>
{site}{section_title(mail.w['top'], len(view['top']))}{top}
{section_title(mail.w['others'])}{more}
{section_title(mail.w['papers'], len(mail.papers))}{note}{pp}
<tr><td class="px" style="padding:22px 32px 18px;">{button(mail.go(mail.full), mail.w["full"].format(n=mail.events))}{button(mail.go(mail.radar), mail.w["radar"], SURFACE)}{button(FEEDBACK, mail.w["feedback"], SURFACE)}</td></tr>
<tr><td class="px" align="center" style="padding:22px 32px 20px;border-top:1px solid {RULE};font-family:{SANS};text-align:center;">
  {ending(mail)}</td></tr>
</table></td></tr>"""
    return shell(body, mail)


# ---------------------------------------------------------------- plain text

def build_text(mail: Mail) -> str:
    view, w = mail.view, mail.w
    b = lambda x: w["bracket"].format(x=x)  # noqa: E731
    head = f"{mail.title} ({mail.dates})" if mail.lang == "en" else f"{mail.title}（{mail.dates}）"
    lines = [head, w["tagline"], "", mail.summary, ""]
    if mail.site_news:
        lines.append(b(w["site_news"]))
        for x in mail.site_news:
            lines += [f"· {x['title']}{w['colon']}{x.get('text') or ''}", f"  {mail.url(x['url'])}"]
        lines.append("")
    lines.append(b(w["top"]))
    for i, x in enumerate(view["top"], 1):
        lines.append(f"{i}. {x['text']}")
        if x.get("links"):
            lines.append(f"   {x['links'][0]['name']}{w['colon']}{x['links'][0]['url']}")
    lines += ["", b(w["others"])] + [f"· {x['text']}" for x in view["others"]]
    lines += ["", b(f"{w['papers']} · {w['count'].format(n=len(mail.papers))}")] + (
        [f"{mail.note} {mail.note_link}{w['colon']}{TOPICS}" if mail.lang == "en" else f"{mail.note}{mail.note_link}：{TOPICS}"] if mail.note else [])
    for name, group in mail.groups:
        if name:
            lines += ["", w["group"].format(x=f"{name} · {w['count'].format(n=len(group))}")]
        for p in group:
            lines += [p["title"]] + ([f"  {p['summary']}"] if p.get("summary") else []) + [
                f"  {dot(who(p, mail.lang), labels(p.get('fd'), mail.lang), sep=w['sep'])}", f"  {mail.url(p['url'])}"]
    lines += ["", f"{w['full_name']}{w['colon']}{mail.full}", f"{w['radar']}{w['colon']}{mail.radar}", f"{w['feedback']}{w['colon']}{FEEDBACK}",
              "", w["site_name"], f"{mail.site}/" if mail.lang == "zh" else f"{mail.site}/en/",
              "", w["foot"], f"{w['change']}{w['colon']}{TOPICS}", f"{w['unsub']}{w['colon']}{UNSUB}"]
    return "\n".join(lines) + "\n"


# ---------------------------------------------------------------- one mail

def render(data: Dict, picks: Optional[List[str]], site: str, assets: Optional[Path] = None,
           sign: Optional[Callable[[str, str], str]] = None, lang: str = "zh") -> Dict:
    """{"subject", "text", "html", "images", "focus", "papers"} for one set of interests; links are still
    placeholders. `images` are the QR codes the page shows ({content id: PNG bytes}), to send along with it.
    With `sign` the page's links note who follows them (see Mail.go). `lang`: "zh" or "en", the reader's choice."""
    images = load_images(assets, lang)
    mail = Mail(data, select(data, picks, lang), site, images, sign, lang)
    return {"subject": mail.subject, "text": build_text(mail), "html": build_page(mail), "images": images,
            "focus": len(mail.view["focus"]), "papers": len(mail.papers)}


def standalone(mail: Dict) -> str:
    """The page with its pictures written into it, for looking at it as a file in a browser."""
    page = mail["html"]
    for cid, data in mail.get("images", {}).items():
        page = page.replace(f"cid:{cid}", "data:image/png;base64," + base64.b64encode(data).decode("ascii"))
    return page


def personalize(mail: Dict, links: Dict[str, str]) -> Dict:
    """The reader's own links in a rendered mail: {"unsub", "topics", "feedback"}, and "reader": what
    stands for the reader in the links that note a click."""
    text, page = mail["text"], mail["html"]
    for mark, key in ((UNSUB, "unsub"), (TOPICS, "topics"), (FEEDBACK, "feedback")):
        text, page = text.replace(mark, links[key]), page.replace(mark, e(links[key]))
    page = page.replace(READER, e(quote(links.get("reader") or "", safe="")))
    return {**mail, "text": text, "html": page}
