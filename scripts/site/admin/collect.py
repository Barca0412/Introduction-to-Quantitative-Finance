#!/usr/bin/env python3
"""Collects everything the private admin dashboard of quant.hfthnu.com shows into one JSON snapshot.

Runs every minute on the web server from the qgh user's crontab (see README.md). It only reads:
- Umami, our self-hosted analytics (read-only SQL through `docker exec umami-db-1 psql`), for
  people: visits, pages, sources, devices, places, clicks, paths, returns. Sessions of the
  ExaSearchBot crawler are left out with the same rule as the home page counters.
- the nginx access log of the site, for AI agents and search engines (names only, no IP kept);
- the subscription database (SQLite, opened read-only);
- the report the agent endpoint's administrator exports (JSON from `agent/usage.mjs report`);
- a few logs and health checks for the operations page.

It writes `snapshot.json` (and its own `state.json`) into DATA_DIR with mode 600. The snapshot holds
readers' addresses, so it must never be put where nginx serves files; admin_server.py hands it out
only after login.

A source that cannot be read is reported as such ("error" in `sources`), never as zeros, and the
last good part is kept. Standard library only (the server has plain Python 3.12).
"""
from __future__ import annotations

import argparse
import csv
import gzip
import hashlib
import io
import json
import os
import re
import shlex
import shutil
import socket
import sqlite3
import ssl
import subprocess
import sys
import tempfile
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable, Dict, Iterable, List, Optional, Sequence, Tuple

HERE = Path(__file__).resolve().parent
BEIJING = timezone(timedelta(hours=8))
SNAPSHOT_VERSION = 1

# ---------------------------------------------------------------- configuration

HOME = Path.home()
DEFAULTS: Dict[str, str] = {
    "DATA_DIR": str(HOME / "admin-dash" / "data"),
    "SITE_URL": "https://quant.hfthnu.com",
    "UMAMI_URL": "https://analysis.hfthnu.com",
    "WEBSITE_ID": "ed0af5b9-1111-4553-a42e-54cc0ddaeeca",
    # How to run psql against the Umami database; it must print CSV (--csv). The default is the
    # container of ~/umami (docker compose); tests and local previews point it at another database.
    "UMAMI_PSQL": "docker exec -i umami-db-1 sh -c 'psql -U \"$POSTGRES_USER\" -d \"$POSTGRES_DB\" --csv -v ON_ERROR_STOP=1'",
    "UMAMI_EVERY_MINUTES": "10",
    "UMAMI_DAYS": "90",
    "NGINX_LOG": "/var/log/nginx/quant.hfthnu.com.access.log",
    "SUBSCRIBE_DB": str(HOME / "subscribe" / "subscribers.db"),
    "SUBSCRIBE_DIR": str(HOME / "subscribe"),  # subscribe_server.py and weekly_mail.py, for link names
    "WEEKLY_DIR": "/var/www/quant/weekly-mail",
    "SUBSCRIBE_HEALTH": "http://127.0.0.1:8731/api/subscribe/health",
    "SUBSCRIBE_UNIT": "iqf-subscribe",
    # Outside recipients a day the Feishu mailbox may send to: 200 at the tier the platform assumes (12-30; 50 when
    # the organisation is not verified). The digest's confirmations and the sign-in codes share it.
    "MAIL_DAILY_RECIPIENTS": "200",
    "SITE_STATS_JSON": "/var/lib/site-stats/site-stats.json",
    "SYNC_LOG": str(HOME / "iqf-library-sync" / "sync.log"),
    "AGENT_REPORT": "",  # e.g. /var/lib/finpaperradar/report/30d.json, exported by the admin (README)
    "AGENT_GAPS": "",  # e.g. /var/lib/finpaperradar/report/gaps.json, from agent/gaps.mjs (README); optional
    "AGENT_HEALTH": "http://127.0.0.1:8732/healthz",
    # the account service (agent/account.mjs, on the login server in Singapore) answers how many accounts
    # there are, publicly, through the site's nginx; it caches the number for 10 minutes itself
    "ACCOUNT_COUNT": "https://quant.hfthnu.com/account/api/count",
    "ACCOUNT_EVERY_MINUTES": "10",
    "GITHUB_REPO": "Barca0412/Introduction-to-Quantitative-Finance",
    "GITHUB_EVERY_MINUTES": "30",
    "CERT_HOSTS": "quant.hfthnu.com,analysis.hfthnu.com",
    "DISK_PATH": "/",
    # The server's load (12-30): read from /proc, the nginx settings and its error log, all readable by the
    # dashboard's user (the error log through the adm group).
    "PROC_DIR": "/proc",
    "NGINX_CONF": "/etc/nginx/nginx.conf",
    "NGINX_ERROR_LOG": "/var/log/nginx/error.log",
    # Outgoing bandwidth (12-31), from /proc/net/dev: the interface of the default route unless NET_IFACE names one.
    # BANDWIDTH_MBPS: the server's peak bandwidth as the cloud console shows it; empty, the page shows the numbers
    # without judging them and nothing is told to the group.
    "NET_IFACE": "",
    "BANDWIDTH_MBPS": "",
    # The account service's sign-in numbers and its server's load, and where alerts go to be passed on to the
    # Feishu group: asked with the dashboard key (the same file the dashboard's server reads).
    "ACCOUNT_STATS_URL": "https://account.hfthnu.com/account/api/admin/stats",
    "ACCOUNT_ALERT_URL": "https://account.hfthnu.com/account/api/admin/alert",
    "DASHBOARD_KEY_FILE": str(HOME / "admin-dash" / "dashboard.key"),
    "ALERTS": "1",  # 0: the operations page only, no Feishu alerts
    "KEEP_DAYS": "180",
}

EXA_FALLBACK = "s.region = 'US-FL' AND s.os = 'Linux' AND s.screen = '1920x1080' AND s.language = 'en-US'"


def load_config(path: Optional[str]) -> Dict[str, str]:
    """KEY=VALUE lines, # comments; missing keys take DEFAULTS."""
    cfg = dict(DEFAULTS)
    if path and Path(path).exists():
        for raw in Path(path).read_text(encoding="utf-8").splitlines():
            line = raw.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            value = value.strip()
            if len(value) >= 2 and value[0] == value[-1] and value[0] in "'\"":
                value = value[1:-1]
            cfg[key.strip()] = value
    return cfg


def _site_stats():
    """The home-page counter script: the AI agent list, the log reader and the Exa rule are shared."""
    for folder in (HERE, HERE.parent / "stats", HOME / "site-stats"):
        if (folder / "site_stats.py").exists():
            sys.path.insert(0, str(folder))
            try:
                import site_stats  # type: ignore
                return site_stats
            finally:
                sys.path.pop(0)
    raise ImportError("site_stats.py not found next to collect.py, in ../stats or ~/site-stats")


ss = _site_stats()
EXA_PATTERN = getattr(ss, "EXA_PATTERN", EXA_FALLBACK)


# The site name at the end of a page title. Views from before 2026-12-25 carry the old name.
SITE_SUFFIX = re.compile(r"\s*\|\s*AI\+金融(?:开放平台|与量化研究资源站).*$")


# ---------------------------------------------------------------- small helpers


def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).isoformat(timespec="seconds")


def parse_time(text: Optional[str]) -> Optional[datetime]:
    if not text:
        return None
    t = text.strip().replace(" ", "T", 1)
    if t.endswith("Z"):
        t = t[:-1] + "+00:00"
    # psql prints "+00" for a UTC offset; fromisoformat on 3.9 wants "+00:00"
    m = re.search(r"([+-]\d{2})$", t)
    if m:
        t = t + ":00"
    try:
        dt = datetime.fromisoformat(t)
    except ValueError:
        # fractions of a second with other than 3 or 6 digits (3.9 is strict)
        t2 = re.sub(r"\.(\d+)", lambda mm: "." + (mm.group(1) + "000000")[:6], t)
        try:
            dt = datetime.fromisoformat(t2)
        except ValueError:
            return None
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def bj_day(dt: datetime) -> str:
    return dt.astimezone(BEIJING).strftime("%Y-%m-%d")


def day_range(end: date, days: int) -> List[str]:
    return [(end - timedelta(days=i)).isoformat() for i in range(days - 1, -1, -1)]


def write_private(path: Path, data: Any) -> None:
    """Atomic write, readable by the owner only."""
    path.parent.mkdir(parents=True, exist_ok=True)
    try:
        os.chmod(path.parent, 0o700)
    except OSError:
        pass
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix="." + path.name + ".", suffix=".tmp")
    with os.fdopen(fd, "w", encoding="utf-8") as fh:
        json.dump(data, fh, ensure_ascii=False, separators=(",", ":"))
    os.chmod(tmp, 0o600)
    os.replace(tmp, path)


def read_json(path: Path, default: Any) -> Any:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return default


def top(counter: Counter, n: int = 20) -> List[List[Any]]:
    return [[k, v] for k, v in sorted(counter.items(), key=lambda kv: (-kv[1], str(kv[0])))[:n]]


def pct(part: float, whole: float) -> Optional[float]:
    return round(100.0 * part / whole, 1) if whole else None


# ---------------------------------------------------------------- page names


# The site's sections as its header shows them since 2026-12-22 (docs/.vitepress/theme/sections.mjs):
# 研究 · 资本与产业 · 资讯 · 全景图 | 开源与数据 · Agent 接入. Each top section lists its parts (the
# items of its menu, and the detail pages that belong to them) in the order the site shows them; the
# home page, subscribe/about/contact pages and unknown addresses get rows of their own.
#
# Nothing is stored by section: every Umami query sorts the raw page views again, so these rules also
# apply to visits from before the change (Umami keeps every view; the dashboard reads the last 90 days).
SITE_SECTIONS: List[Tuple[str, List[str]]] = [
    ("首页", ["首页"]),
    ("研究", ["研究总览", "论文雷达", "雷达论文页", "arXiv 阅读器",
             "期刊与工作论文", "期刊论文页", "期刊作者页",
             "会议论文", "会议场次页", "会议论文页", "学者名录",
             "卖方投研报告", "研报阅读页", "海外机构研究"]),
    ("资本与产业", ["融资与交易", "产业专题"]),
    ("资讯", ["每日资讯", "周报", "监管原文与时间线", "会议征稿与竞赛"]),
    ("全景图", ["全景图"]),
    ("开源与数据", ["开源与数据总览", "开源项目", "复现代码页", "教程与方法笔记"]),
    ("Agent 接入", ["Agent 接入页"]),
    # the sign-in (12-29) put the reader's personal page behind the header's account button; the
    # privacy policy and terms of use came with it, linked from the sign-in form and the footer
    ("账号、订阅与关于", ["个人主页", "订阅页面", "关于", "投稿与联系", "更新日志", "隐私政策与用户协议"]),
    ("其他页面", ["其他页面"]),
]
TOP_OF: Dict[str, str] = {sub: top for top, subs in SITE_SECTIONS for sub in subs}
SITES = ("all", "zh", "en")  # both sites together, the Chinese site, the English one (/en/...)
# pages of one paper, for the 热门论文页 list: on the radar, in the journals, at a conference
PAPER_PAGES = ("雷达论文页", "期刊论文页", "会议论文页")
# pages whose query string says what was opened (a report, a code folder, an arXiv paper)
QUERY_PAGES = ("研报阅读页", "arXiv 阅读器", "复现代码页")

# (address prefix, part). Longer prefixes first; addresses are taken without the /en prefix, so the
# English site (/en/...) uses the same rules. A prefix matches itself, itself + "/..." and itself + ".html".
SECTIONS: List[Tuple[str, str]] = [
    # 研究
    ("/research", "研究总览"),
    ("/arxiv/paper", "雷达论文页"),          # one radar paper: /arxiv/paper/<arXiv id>/
    ("/arxiv/read", "arXiv 阅读器"),         # the site's reader for arXiv PDFs: /arxiv/read?id=…
    ("/arxiv", "论文雷达"),                  # overview, papers, NBER, trends, authors, topics, archive, about
    ("/library/papers", "期刊与工作论文"),   # the list of new journal papers
    ("/library/paper", "期刊论文页"),        # one journal paper: /library/paper/<slug>/
    ("/library/author", "期刊作者页"),       # an author of the Chinese journals: /library/author/<id>/
    ("/library/conferences", "会议论文"),
    ("/library/session", "会议场次页"),      # one session of a meeting: /library/session?m=…&s=…
    ("/paper", "会议论文页"),                # one paper of a CS venue or a finance annual meeting: /paper/<slug>/
    ("/library/scholars", "学者名录"),
    ("/library/overseas", "海外机构研究"),
    ("/library/read", "研报阅读页"),         # the PDF reader: /library/read?f=…
    ("/library/reports", "卖方投研报告"),    # the old address of the report list, sends readers to /library/
    # 开源与数据 (the open-source list joined the library on 2026-12-18; the code page sits with it)
    ("/library/opensource", "开源项目"),
    ("/library/code", "复现代码页"),
    ("/open", "开源与数据总览"),
    ("/tutorials", "教程与方法笔记"),
    # the method notes moved from /wiki/... and older top-level addresses to /resources/method-...
    # (scripts/site/routes.mjs); the old addresses still redirect, and old visits count with the notes
    ("/resources", "教程与方法笔记"),
    ("/wiki", "教程与方法笔记"),
    ("/guide", "教程与方法笔记"),
    ("/data", "教程与方法笔记"),
    ("/factors", "教程与方法笔记"),
    ("/backtest", "教程与方法笔记"),
    ("/portfolio", "教程与方法笔记"),
    ("/sentiment", "教程与方法笔记"),
    ("/library", "卖方投研报告"),            # /library/ itself is the sell-side report list
    # 资本与产业
    ("/capital", "融资与交易"),
    ("/industry", "产业专题"),
    # 资讯 (the weekly digest is no longer in the news menu since 12-23, but it is still a news page)
    ("/news", "每日资讯"),                   # today's news and past issues /news/<week>/
    ("/weekly", "周报"),
    ("/regulation", "监管原文与时间线"),
    ("/events", "会议征稿与竞赛"),
    ("/atlas", "全景图"),
    ("/agent", "Agent 接入页"),
    ("/subscribe", "订阅页面"),
    ("/about", "关于"),
    ("/contact", "投稿与联系"),
    ("/changelog", "更新日志"),
    ("/account", "个人主页"),                # the signed-in reader's page: /account/ (sections as ?tab=…)
    ("/privacy", "隐私政策与用户协议"),
    ("/terms", "隐私政策与用户协议"),
]
# Old addresses whose whole page moved to another part than their prefix says (exact matches, checked
# first): /resources/ and /wiki/ were the open-source list before it joined the library (routes.mjs).
MOVED: Dict[str, str] = {
    "/resources": "开源项目",
    "/wiki": "开源项目",
    "/guide": "开源项目",
}


def split_lang(path: str) -> Tuple[str, str]:
    if path == "/en" or path.startswith("/en/"):
        return "en", path[3:] or "/"
    return "zh", path


def clean_path(path: str) -> str:
    path = (path or "/").split("?", 1)[0].split("#", 1)[0] or "/"
    if path.endswith("/index.html"):
        path = path[: -len("index.html")]
    elif path.endswith(".html"):
        path = path[:-5]
    return path[:200]


def section_of(path: str) -> str:
    """The part of the site a page belongs to (the second level of SITE_SECTIONS), either language."""
    _lang, p = split_lang(clean_path(path))
    if p in ("/", ""):
        return "首页"
    moved = MOVED.get(p.rstrip("/"))
    if moved:
        return moved
    for prefix, name in SECTIONS:
        if p == prefix or p.startswith(prefix + "/") or p.startswith(prefix + ".") or (prefix.endswith(("read", "code")) and p.startswith(prefix)):
            return name
    return "其他页面"


def top_section_of(path: str) -> str:
    """The section of the site's header a page belongs to (首页, 研究, 资讯, ..., 其他页面)."""
    return TOP_OF[section_of(path)]


def section_tree(views: Counter, visitors: Dict[str, set]) -> List[Dict[str, Any]]:
    """Views and visitors of every section and its parts, in the site's order, zeros included (a part
    nobody opened is worth seeing too). A visitor who opened two parts of a section counts once for it."""
    rows = []
    for top, subs in SITE_SECTIONS:
        people: set = set()
        for sub in subs:
            people |= visitors.get(sub, set())
        rows.append({"name": top, "views": sum(views.get(s, 0) for s in subs), "visitors": len(people),
                     "children": [{"name": s, "views": views.get(s, 0), "visitors": len(visitors.get(s, ()))} for s in subs]})
    return rows


def query_value(query: Optional[str], key: str) -> str:
    if not query:
        return ""
    try:
        return urllib.parse.parse_qs(query.lstrip("?")).get(key, [""])[0]
    except ValueError:
        return ""


def report_name(file_path: str) -> str:
    """A library file path as a reader sees it: the file name without the folder and the extension."""
    name = file_path.rsplit("/", 1)[-1]
    return re.sub(r"\.(pdf|PDF)$", "", name)


def journey_label(path: str) -> str:
    """A page as one step of a path: its part of the site ("论文雷达", "研报阅读页"); a page outside the known
    sections keeps its own address."""
    sec = section_of(path)
    if sec == "其他页面":
        return split_lang(clean_path(path))[1]
    return sec


# ---------------------------------------------------------------- where visitors came from

SEARCH_HOSTS = ("google.", "bing.com", "baidu.com", "sogou.com", "so.com", "sm.cn", "duckduckgo.com",
                "yandex.", "search.yahoo", "naver.com", "ecosia.org", "brave.com", "toutiao.com")
AI_HOSTS = ("chatgpt.com", "chat.openai.com", "perplexity.ai", "claude.ai", "gemini.google.com",
            "copilot.microsoft.com", "kimi.moonshot.cn", "kimi.com", "deepseek.com", "doubao.com",
            "yuanbao.tencent.com", "tongyi.aliyun.com", "qianwen", "metaso.cn", "you.com", "phind.com",
            "poe.com", "mistral.ai", "grok.com", "x.ai", "felo.ai")
WECHAT_HOSTS = ("weixin.qq.com", "wx.qq.com", "mp.weixin", "servicewechat.com")
SOCIAL_HOSTS = ("zhihu.com", "weibo.com", "xiaohongshu.com", "bilibili.com", "douyin.com", "x.com",
                "twitter.com", "t.co", "linkedin.com", "facebook.com", "reddit.com", "news.ycombinator.com",
                "v2ex.com", "juejin.cn", "csdn.net", "jianshu.com")
CODE_HOSTS = ("github.com", "gitee.com", "atomgit.com", "huggingface.co", "hf-mirror.com", "gitcode.com")
OWN_HOSTS = ("quant.hfthnu.com", "hfthnu.com", "barca0412.github.io", "localhost", "127.0.0.1")


def channel(referrer: Optional[str], utm_source: Optional[str], utm_medium: Optional[str]) -> str:
    src = (utm_source or "").lower()
    med = (utm_medium or "").lower()
    if src == "weekly-mail" or med == "email" or "mail" in src:
        return "周报邮件"
    host = (referrer or "").lower()
    if not host:
        return "直接打开" if not src else "带 UTM 的链接"
    if host.startswith("www."):
        host = host[4:]
    if any(host == h or host.endswith("." + h) for h in OWN_HOSTS):
        return "站内"
    if any(h in host for h in AI_HOSTS):
        return "AI 助手"
    if any(h in host for h in WECHAT_HOSTS):
        return "微信"
    if any(h in host for h in SEARCH_HOSTS):
        return "搜索引擎"
    if any(host == h or host.endswith("." + h) for h in CODE_HOSTS):
        return "GitHub / 代码平台"
    if any(host == h or host.endswith("." + h) for h in SOCIAL_HOSTS):
        return "社交与社区"
    return "其他网站"


# ---------------------------------------------------------------- devices and places


def screen_bucket(screen: Optional[str]) -> str:
    m = re.match(r"(\d+)x(\d+)", screen or "")
    if not m:
        return "未知"
    w = int(m.group(1))
    if w < 768:
        return "手机（< 768）"
    if w < 1024:
        return "平板（768–1023）"
    if w < 1440:
        return "笔记本（1024–1439）"
    if w < 1920:
        return "大屏（1440–1919）"
    return "超宽（≥ 1920）"


DEVICE_NAMES = {"mobile": "手机", "desktop": "电脑", "laptop": "笔记本", "tablet": "平板"}

COUNTRY_NAMES = {
    "CN": "中国", "HK": "中国香港", "TW": "中国台湾", "MO": "中国澳门", "SG": "新加坡", "US": "美国",
    "JP": "日本", "KR": "韩国", "GB": "英国", "DE": "德国", "FR": "法国", "CA": "加拿大", "AU": "澳大利亚",
    "NL": "荷兰", "IN": "印度", "MY": "马来西亚", "TH": "泰国", "VN": "越南", "ID": "印度尼西亚",
    "RU": "俄罗斯", "CH": "瑞士", "SE": "瑞典", "IT": "意大利", "ES": "西班牙", "IE": "爱尔兰",
    "AE": "阿联酋", "NZ": "新西兰", "FI": "芬兰", "BR": "巴西",
}
CN_REGIONS = {
    "BJ": "北京", "SH": "上海", "TJ": "天津", "CQ": "重庆", "HE": "河北", "SX": "山西", "NM": "内蒙古",
    "LN": "辽宁", "JL": "吉林", "HL": "黑龙江", "JS": "江苏", "ZJ": "浙江", "AH": "安徽", "FJ": "福建",
    "JX": "江西", "SD": "山东", "HA": "河南", "HB": "湖北", "HN": "湖南", "GD": "广东", "GX": "广西",
    "HI": "海南", "SC": "四川", "GZ": "贵州", "YN": "云南", "XZ": "西藏", "SN": "陕西", "GS": "甘肃",
    "QH": "青海", "NX": "宁夏", "XJ": "新疆",
}


def country_name(code: Optional[str]) -> str:
    return COUNTRY_NAMES.get((code or "").upper(), code or "未知")


def region_name(region: Optional[str]) -> str:
    if not region:
        return "未知"
    if region.startswith("CN-"):
        return CN_REGIONS.get(region[3:], region)
    # outside mainland China Umami's region codes (ISO 3166-2, "SG-01") say little: the country it is
    return country_name(region.partition("-")[0])


# ---------------------------------------------------------------- schools from e-mail addresses

SCHOOLS: Dict[str, str] = {
    "sufe.edu.cn": "上海财经大学", "hnu.edu.cn": "湖南大学", "tsinghua.edu.cn": "清华大学",
    "pku.edu.cn": "北京大学", "fudan.edu.cn": "复旦大学", "sjtu.edu.cn": "上海交通大学",
    "zju.edu.cn": "浙江大学", "nju.edu.cn": "南京大学", "ruc.edu.cn": "中国人民大学",
    "cufe.edu.cn": "中央财经大学", "swufe.edu.cn": "西南财经大学", "zuel.edu.cn": "中南财经政法大学",
    "uibe.edu.cn": "对外经济贸易大学", "xmu.edu.cn": "厦门大学", "whu.edu.cn": "武汉大学",
    "sysu.edu.cn": "中山大学", "nankai.edu.cn": "南开大学", "ustc.edu.cn": "中国科学技术大学",
    "hust.edu.cn": "华中科技大学", "csu.edu.cn": "中南大学", "tongji.edu.cn": "同济大学",
    "ecnu.edu.cn": "华东师范大学", "buaa.edu.cn": "北京航空航天大学", "bit.edu.cn": "北京理工大学",
    "bnu.edu.cn": "北京师范大学", "sdu.edu.cn": "山东大学", "scu.edu.cn": "四川大学",
    "xjtu.edu.cn": "西安交通大学", "hit.edu.cn": "哈尔滨工业大学", "seu.edu.cn": "东南大学",
    "uestc.edu.cn": "电子科技大学", "jnu.edu.cn": "暨南大学", "szu.edu.cn": "深圳大学",
    "sustech.edu.cn": "南方科技大学", "dufe.edu.cn": "东北财经大学", "shufe.edu.cn": "上海财经大学",
    "cueb.edu.cn": "首都经济贸易大学", "hunnu.edu.cn": "湖南师范大学", "xtu.edu.cn": "湘潭大学",
    "cuhk.edu.cn": "香港中文大学（深圳）", "cuhk.edu.hk": "香港中文大学", "hku.hk": "香港大学",
    "connect.hku.hk": "香港大学", "ust.hk": "香港科技大学", "connect.ust.hk": "香港科技大学",
    "polyu.edu.hk": "香港理工大学", "cityu.edu.hk": "香港城市大学", "nus.edu.sg": "新加坡国立大学",
    "u.nus.edu": "新加坡国立大学", "ntu.edu.sg": "南洋理工大学", "e.ntu.edu.sg": "南洋理工大学",
    "smu.edu.sg": "新加坡管理大学", "mit.edu": "MIT", "stanford.edu": "斯坦福大学",
    "columbia.edu": "哥伦比亚大学", "nyu.edu": "纽约大学", "cmu.edu": "卡内基梅隆大学",
    "berkeley.edu": "加州大学伯克利分校", "uchicago.edu": "芝加哥大学", "harvard.edu": "哈佛大学",
    "ox.ac.uk": "牛津大学", "cam.ac.uk": "剑桥大学", "lse.ac.uk": "伦敦政治经济学院",
    "imperial.ac.uk": "帝国理工学院", "ucl.ac.uk": "伦敦大学学院",
}
PERSONAL_MAIL = ("qq.com", "163.com", "126.com", "gmail.com", "outlook.com", "hotmail.com", "foxmail.com",
                 "icloud.com", "me.com", "sina.com", "yeah.net", "aliyun.com", "139.com", "yahoo.com",
                 "proton.me", "protonmail.com", "live.com", "msn.com", "sohu.com")


def school_of(email: str) -> str:
    domain = email.rsplit("@", 1)[-1].lower()
    parts = domain.split(".")
    for i in range(len(parts) - 1):
        cand = ".".join(parts[i:])
        if cand in SCHOOLS:
            return SCHOOLS[cand]
    if domain in PERSONAL_MAIL:
        return "个人邮箱"
    return domain


# ---------------------------------------------------------------- Umami


def run_psql(cfg: Dict[str, str], sql: str, timeout: int = 60) -> List[Dict[str, str]]:
    cmd = shlex.split(cfg["UMAMI_PSQL"])
    out = subprocess.run(cmd, input=sql, capture_output=True, text=True, timeout=timeout, check=True).stdout
    return list(csv.DictReader(io.StringIO(out)))


def _sql_id(website_id: str) -> str:
    if not re.fullmatch(r"[0-9a-f-]{36}", website_id or ""):
        raise ValueError("bad website id")
    return website_id


def umami_sql(website_id: str, days: int) -> Dict[str, str]:
    wid = _sql_id(website_id)
    days = int(days)
    people = f"e.website_id = '{wid}' AND e.created_at > now() - interval '{days} days' AND NOT ({EXA_PATTERN})"
    return {
        "events": f"""SELECT e.event_id, e.session_id, e.visit_id,
  to_char(e.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS ts,
  e.event_type, coalesce(e.event_name, '') AS event_name, e.url_path, coalesce(e.url_query, '') AS url_query,
  coalesce(e.referrer_domain, '') AS referrer_domain, coalesce(e.utm_source, '') AS utm_source,
  coalesce(e.utm_medium, '') AS utm_medium, coalesce(e.utm_campaign, '') AS utm_campaign,
  coalesce(e.page_title, '') AS page_title
FROM website_event e JOIN session s ON s.session_id = e.session_id
WHERE {people}
ORDER BY e.created_at;""",
        "sessions": f"""SELECT s.session_id, coalesce(s.browser, '') AS browser, coalesce(s.os, '') AS os,
  coalesce(s.device, '') AS device, coalesce(s.screen, '') AS screen, coalesce(s.language, '') AS language,
  coalesce(s.country, '') AS country, coalesce(s.region, '') AS region, coalesce(s.city, '') AS city,
  to_char(s.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created
FROM session s
WHERE s.session_id IN (SELECT DISTINCT e.session_id FROM website_event e JOIN session s ON s.session_id = e.session_id WHERE {people});""",
        "event_data": f"""SELECT d.website_event_id AS event_id, d.data_key, coalesce(d.string_value, d.number_value::text, '') AS value
FROM event_data d JOIN website_event e ON e.event_id = d.website_event_id JOIN session s ON s.session_id = e.session_id
WHERE {people};""",
        # signed-in readers (12-30): the site calls umami.identify(account id), which Umami keeps as the session's
        # distinct_id. Asked on its own, so an Umami without that column only loses the accounts' trails.
        "identities": f"""SELECT s.session_id, s.distinct_id
FROM session s
WHERE s.distinct_id IS NOT NULL AND s.distinct_id <> ''
  AND s.session_id IN (SELECT DISTINCT e.session_id FROM website_event e JOIN session s ON s.session_id = e.session_id WHERE {people});""",
        "totals": f"""SELECT count(*) AS visitors,
  to_char(min(s.created_at) AT TIME ZONE 'Asia/Shanghai', 'YYYY-MM-DD') AS since
FROM session s WHERE s.website_id = '{wid}' AND NOT ({EXA_PATTERN});""",
    }


def realtime_sql(website_id: str) -> str:
    wid = _sql_id(website_id)
    return f"""SELECT e.session_id, to_char(e.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS ts,
  e.event_type, coalesce(e.event_name, '') AS event_name, e.url_path, coalesce(e.url_query, '') AS url_query,
  coalesce(e.page_title, '') AS page_title, coalesce(s.country, '') AS country, coalesce(s.region, '') AS region,
  coalesce(s.city, '') AS city, coalesce(s.device, '') AS device,
  coalesce(s.os, '') AS os, coalesce(s.screen, '') AS screen, coalesce(s.language, '') AS language
FROM website_event e JOIN session s ON s.session_id = e.session_id
WHERE e.website_id = '{wid}' AND e.created_at > now() - interval '30 minutes' AND NOT ({EXA_PATTERN})
ORDER BY e.created_at;"""


PERIODS = (1, 7, 30, 90)  # days; 1 = today (Beijing), the dashboard's 今天


# ---------------------------------------------------------------- real visitors
# The dashboard shows every figure twice: for all visitors, and for "real" ones, which leave out
# 1. automated browsers: setups that thousands of visitors share exactly and almost no person has
#    (checked on 2026-12-23 over 30 days: 6,200 such visitors, 1 of them read 45 seconds, when the
#    subscribe card shows, against 287 of the 3,300 others), and
# 2. visitors none of whose visits lasted more than 1 second. A visit lasts from its first event to
#    its last; a visit with a single page view and nothing else has no length we can see, so it
#    counts as 0 seconds and is left out too, even if the reader stayed on that page.
AUTOMATED_SETUPS: List[Tuple[str, Callable[[Dict], bool]]] = [
    ("Linux、屏幕 1920×1080 或 800×600、语言 en-US",
     lambda s: s.get("os") == "Linux" and s.get("screen") in ("1920x1080", "800x600") and s.get("language") == "en-US"),
    ("Windows 10、屏幕 1280×1200、语言 en-US",
     lambda s: s.get("os") == "Windows 10" and s.get("screen") == "1280x1200" and s.get("language") == "en-US"),
]
REAL_MIN_SECONDS = 1  # event times come in milliseconds (umami_sql), so 1.4 s counts as more than 1 s


def automated(session: Dict) -> bool:
    return any(rule(session) for _label, rule in AUTOMATED_SETUPS)


def real_visitors(events_rows: List[Dict], session_rows: List[Dict]) -> Tuple[set, Dict[str, Any]]:
    """Session ids of real visitors, and how many were left out for each reason."""
    bots = {s["session_id"] for s in session_rows if automated(s)}
    first: Dict[str, datetime] = {}
    last: Dict[str, datetime] = {}
    for e in events_rows:
        t = parse_time(e.get("ts"))
        if t is None:
            continue
        v = e["visit_id"]
        first[v] = min(first.get(v, t), t)
        last[v] = max(last.get(v, t), t)
    longest: Dict[str, float] = defaultdict(float)
    for e in events_rows:
        v = e["visit_id"]
        if v in first:
            longest[e["session_id"]] = max(longest[e["session_id"]], (last[v] - first[v]).total_seconds())
    everyone = set(longest)
    short = {sid for sid in everyone - bots if longest[sid] <= REAL_MIN_SECONDS}
    kept = everyone - bots - short
    return kept, {"all": len(everyone), "automated": len(everyone & bots), "short": len(short), "kept": len(kept),
                  "min_seconds": REAL_MIN_SECONDS, "setups": [label for label, _rule in AUTOMATED_SETUPS]}


TRAIL_PAGES = 30


def account_trails(events_rows: List[Dict], identities: List[Dict], now: datetime) -> Dict[str, Any]:
    """Pages each signed-in account read (12-30), keyed by the account id the site gave Umami; never an address.
    The admin page puts the id next to the reader it fetched from the account service."""
    who = {r["session_id"]: r["distinct_id"] for r in identities if r.get("distinct_id")}
    by_id: Dict[str, List[Dict]] = defaultdict(list)
    for e in events_rows:
        account = who.get(e["session_id"])
        if account and str(e.get("event_type") or "1") == "1":
            t = parse_time(e.get("ts"))
            if t:
                by_id[account].append({"t": t, "path": clean_path(e["url_path"]), "title": e.get("page_title") or ""})
    week = now - timedelta(days=7)
    out = {}
    for account, pages in by_id.items():
        pages.sort(key=lambda p: p["t"])
        out[account] = {"pageviews": len(pages), "days": len({bj_day(p["t"]) for p in pages}), "last": iso(pages[-1]["t"]),
                        "pages": [{"t": iso(p["t"]), "path": p["path"], "title": p["title"]} for p in reversed(pages[-TRAIL_PAGES:])]}
    return {"accounts": out, "active_7d": sum(1 for v in out.values() if parse_time(v["last"]) >= week),
            "tied": bool(identities)}


def analyse_real(events_rows: List[Dict], session_rows: List[Dict], data_rows: List[Dict],
                 now: datetime, days: int = 90) -> Dict[str, Any]:
    """analyse_umami on real visitors only (see real_visitors), with what was left out."""
    kept, counts = real_visitors(events_rows, session_rows)
    evs = [e for e in events_rows if e["session_id"] in kept]
    ids = {e["event_id"] for e in evs}
    result = analyse_umami(evs, [s for s in session_rows if s["session_id"] in kept],
                           [d for d in data_rows if d["event_id"] in ids], now, days)
    days_seen = sorted(bj_day(t) for t in (parse_time(e.get("ts")) for e in evs) if t)
    # all time = the query window here: Umami keeps no list of which past visitors were real
    result["all_time"] = {"visitors": len(kept), "since": days_seen[0] if days_seen else None, "window_days": days}
    result["filter"] = counts
    return result


def _visits(events: List[Dict]) -> Dict[str, List[Dict]]:
    by: Dict[str, List[Dict]] = defaultdict(list)
    for e in events:
        by[e["visit_id"]].append(e)
    for evs in by.values():
        evs.sort(key=lambda e: e["_t"])
    return by


def _period_stats(events: List[Dict], visits: Dict[str, List[Dict]]) -> Dict[str, Any]:
    pages = [e for e in events if e["event_type"] == "1"]
    vids = {e["visit_id"] for e in events}
    bounces = 0
    durations: List[float] = []
    page_counts: List[int] = []
    for vid in vids:
        evs = visits[vid]
        n_pages = sum(1 for e in evs if e["event_type"] == "1")
        page_counts.append(n_pages)
        if n_pages <= 1:
            bounces += 1
        if len(evs) >= 2:
            durations.append((evs[-1]["_t"] - evs[0]["_t"]).total_seconds())
    durations.sort()
    return {
        "visitors": len({e["session_id"] for e in events}),
        "visits": len(vids),
        "pageviews": len(pages),
        "bounce_rate": pct(bounces, len(vids)),
        "avg_duration": round(sum(durations) / len(durations)) if durations else None,
        "median_duration": round(durations[len(durations) // 2]) if durations else None,
        "timed_visits": len(durations),
        "pages_per_visit": round(sum(page_counts) / len(page_counts), 2) if page_counts else None,
    }


def _per_visitor(counter_key: Callable[[Dict], str], sids: Iterable[str], sessions: Dict[str, Dict]) -> Counter:
    c: Counter = Counter()
    for sid in sids:
        s = sessions.get(sid)
        if s is not None:
            c[counter_key(s)] += 1
    return c


def _funnel(visits_by_session: Dict[str, List[Dict]], steps: List[Tuple[str, Callable[[Dict], bool]]]) -> List[Dict]:
    """Sessions that did step 1, then step 2 after it, and so on (Umami's funnel, within the period)."""
    reached = [0] * len(steps)
    for evs in visits_by_session.values():
        i = 0
        for e in evs:
            if i < len(steps) and steps[i][1](e):
                reached[i] += 1
                i += 1
    out = []
    for k, (label, _f) in enumerate(steps):
        out.append({"step": label, "n": reached[k], "of_first": pct(reached[k], reached[0]),
                    "of_prev": pct(reached[k], reached[k - 1]) if k else None})
    return out


LOAD_BANDS = ("<2s", "2-5s", "5-15s", "15-60s", ">60s")
READ_MARKS = ("25", "50", "75", "100")
TIME_MARKS = ("30s", "2m", "5m", "10m")


def _num(text: str) -> Optional[float]:
    try:
        return float(text)
    except (TypeError, ValueError):
        return None


def _read_mark(value: Any) -> str:
    """Umami stores numeric milestones as e.g. 50.0000. Reject fractional or unknown marks."""
    match = re.fullmatch(r"(25|50|75|100)(?:[.]0+)?", str(value).strip())
    return match[1] if match else ""


def reading_stats(custom: List[Dict], data_by_event: Dict[str, List[Tuple[str, str]]],
                  titles: Optional[Dict[str, str]] = None) -> Dict[str, Any]:
    """The site's PDF reader (PdfReader.vue, readerTracking.mjs): how PDFs loaded and how far people read.

    Every reader-* event is one view of one file and carries `file` and `from` (arxiv | site). Progress
    and time marks are sent once per view, so counting events counts views that got that far."""
    titles = titles or {}
    by_source: Dict[str, Dict[str, Any]] = {}
    files: Dict[str, Dict[str, Any]] = {}
    total: Counter = Counter()
    marks: Counter = Counter()
    times: Counter = Counter()
    exits: Counter = Counter()
    pages: List[float] = []

    def src_row(name: str) -> Dict[str, Any]:
        return by_source.setdefault(name, {"ready": 0, "error": 0, "abandon": 0,
                                           "load": Counter(), "waited": Counter()})

    for e in custom:
        name = e.get("event_name") or ""
        if not name.startswith("reader-"):
            continue
        props = dict(data_by_event.get(e["event_id"], []))
        f = props.get("file") or "（未知）"
        src = props.get("from") or "arxiv"
        fr = files.setdefault(f, {"file": f, "from": src, "ready": 0, "abandon": 0, "error": 0,
                                  "p50": 0, "p100": 0, "t2m": 0, "readers": set()})
        sr = src_row(src)
        kind = name[len("reader-"):]
        if kind in ("ready", "error", "abandon"):
            total[kind] += 1
            sr[kind] += 1
            fr[kind] += 1
            if kind == "ready":
                sr["load"][props.get("load") or "?"] += 1
                fr["readers"].add(e["session_id"])
                n = _num(props.get("pages", ""))
                if n:
                    pages.append(n)
            elif kind == "abandon":
                sr["waited"][props.get("waited") or "?"] += 1
        elif kind == "progress":
            mark = _read_mark(props.get("pct"))
            if not mark:
                continue
            marks[mark] += 1
            if mark == "50":
                fr["p50"] += 1
            if mark == "100":
                fr["p100"] += 1
        elif kind == "time":
            t = props.get("t") or ""
            times[t] += 1
            if t == "2m":
                fr["t2m"] += 1
        elif kind == "exit":
            exits[props.get("via") or "?"] += 1

    tried = total["ready"] + total["error"] + total["abandon"]

    file_rows = sorted(files.values(), key=lambda r: (-r["ready"], -r["abandon"], r["file"]))[:40]
    return {
        "tried": tried,
        "ready": total["ready"], "error": total["error"], "abandon": total["abandon"],
        "abandon_rate": pct(total["abandon"], tried),
        "progress": [[m, marks[m]] for m in READ_MARKS],
        "time": [[t, times[t]] for t in TIME_MARKS],
        "exits": [[k, v] for k, v in exits.most_common()],
        "median_pages": sorted(pages)[len(pages) // 2] if pages else None,
        "sources": {k: {"ready": v["ready"], "error": v["error"], "abandon": v["abandon"],
                        "abandon_rate": pct(v["abandon"], v["ready"] + v["error"] + v["abandon"]),
                        "load": [[b, v["load"][b]] for b in LOAD_BANDS],
                        "waited": [[b, v["waited"][b]] for b in LOAD_BANDS]}
                    for k, v in sorted(by_source.items())},
        "files": [{"file": r["file"], "title": _file_title(r["file"], titles), "from": r["from"], "ready": r["ready"],
                   "readers": len(r["readers"]), "abandon": r["abandon"], "error": r["error"],
                   "p50": r["p50"], "p100": r["p100"], "t2m": r["t2m"]} for r in file_rows],
    }


TRAIL_READERS = 100  # newest readers shown (with_content); the events themselves stay in Umami
TRAIL_SECONDS = {"30s": 30, "2m": 120, "5m": 300, "10m": 600}


def _file_title(f: str, titles: Dict[str, str]) -> str:
    """A PDF's title: an arXiv paper's from its page on the site, else the file name."""
    stem = re.sub(r"\.pdf$", "", f, flags=re.I)
    if re.fullmatch(r"\d{4}\.\d{4,5}(v\d+)?", stem):
        base = re.sub(r"v\d+$", "", stem)
        for path in (f"/arxiv/paper/{base}/", f"/arxiv/paper/{base}", f"/en/arxiv/paper/{base}/", f"/en/arxiv/paper/{base}"):
            if titles.get(path):
                return titles[path].split(" | ")[0]
        return f"arXiv {stem}"
    return stem


def parse_trail(parts: List[Tuple[float, str]]) -> List[List[int]]:
    """The `trail` of a view's reader-pages events, [(seq, '1:32 2:45')], joined: [[page, seconds], ...]."""
    out: List[List[int]] = []
    for _seq, text in sorted(parts, key=lambda p: p[0]):
        for step in text.split():
            m = re.fullmatch(r"(\d{1,5}):(\d{1,6})", step)
            if not m:
                continue
            page, secs = int(m[1]), int(m[2])
            if out and out[-1][0] == page:
                out[-1][1] += secs
            else:
                out.append([page, secs])
    return out


def reader_trails(custom: List[Dict], data_by_event: Dict[str, List[Tuple[str, str]]],
                  sessions: Dict[str, Dict], titles: Dict[str, str]) -> List[Dict[str, Any]]:
    """Who read what in the PDF reader, newest first: each reader's openings of a file, in order, with
    every page turned to and the seconds on it (reader-pages, readerTracking.mjs). Openings before
    reader-pages existed have only the marks reached. A reader is an Umami session: one browser within
    a calendar month, nobody's name. Openings with no reading at all are left out."""
    by_reader: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    open_views: Dict[Tuple[str, str], Dict[str, Any]] = {}
    by_tag: Dict[Tuple[str, str], Dict[str, Any]] = {}
    for e in sorted(custom, key=lambda e: e["_t"]):
        name = e.get("event_name") or ""
        if name not in ("reader-ready", "reader-progress", "reader-time", "reader-pages"):
            continue
        props = dict(data_by_event.get(e["event_id"], []))
        sid, f, tag = e["session_id"], props.get("file") or "（未知）", props.get("view")
        view = by_tag.get((sid, tag)) if tag else open_views.get((sid, f))
        if name == "reader-ready" or view is None:
            view = {"t": e["_t"], "last": e["_t"], "file": f, "from": props.get("from") or "arxiv",
                    "pages": None, "pct": 0, "at_least": 0, "parts": []}
            by_reader[sid].append(view)
            open_views[(sid, f)] = view
            if tag:
                by_tag[(sid, tag)] = view
        view["last"] = max(view["last"], e["_t"])
        if name == "reader-ready":
            view["pages"] = int(_num(props.get("pages", "")) or 0) or None
        elif name == "reader-progress":
            view["pct"] = max(view["pct"], int(_read_mark(props.get("pct")) or 0))
        elif name == "reader-time":
            view["at_least"] = max(view["at_least"], TRAIL_SECONDS.get(props.get("t") or "", 0))
        else:
            view["parts"].append((_num(props.get("seq", "")) or 0, props.get("trail") or ""))
    readers = []
    for sid, views in by_reader.items():
        rows = []
        for v in views:
            trail = parse_trail(v["parts"])
            if not (trail or v["pct"] or v["at_least"]):
                continue
            rows.append({"t": iso(v["t"]), "file": v["file"], "title": _file_title(v["file"], titles), "from": v["from"],
                         "pages": v["pages"], "pct": v["pct"], "at_least": v["at_least"],
                         "trail": trail, "seconds": sum(s for _p, s in trail) if trail else None,
                         "furthest": max((p for p, _s in trail), default=None),
                         "back": sum(1 for a, b in zip(trail, trail[1:]) if b[0] < a[0])})
        if not rows:
            continue
        s = sessions.get(sid, {})
        readers.append({
            "id": hashlib.sha256(sid.encode()).hexdigest()[:6], "last": iso(max(v["last"] for v in views)),
            "place": _place(s), "device": DEVICE_NAMES.get(s.get("device") or "", s.get("device") or ""),
            "os": s.get("os") or "", "browser": s.get("browser") or "",
            "files": len({r["file"] for r in rows}), "views": rows})
    readers.sort(key=lambda r: r["last"], reverse=True)
    return readers


def with_content(result: Dict[str, Any], content: Dict[str, Any]) -> Dict[str, Any]:
    """Join reader_trails to what is on each page (reading_content.py, page-content.json): topics and
    sections on every opening, and over all readers, where reading time went: `reading_topics` and
    `reading_sections`. Then keeps the newest TRAIL_READERS readers."""
    from reading_content import NOT_CONTENT, section_of_page
    topics: Dict[str, Dict[str, Any]] = {}
    sections: Dict[Tuple[str, str], Dict[str, Any]] = {}
    trails = result.get("reader_trails") or []
    for r in trails:
        for v in r["views"]:
            entry = content.get(v["file"]) or {}
            pages = entry.get("pages") or []
            v["topics"] = entry.get("topics") or []
            v["sections"] = []  # one per page turn in the trail: an index into section_names
            v["section_names"] = []
            v["figures"] = {}
            for t in v["topics"]:
                row = topics.setdefault(t, {"topic": t, "seconds": 0, "readers": set(), "files": set()})
                row["seconds"] += v["seconds"] if v["seconds"] is not None else v["at_least"]
                row["readers"].add(r["id"])
                row["files"].add(v["file"])
            if not pages:
                continue
            for page, secs in v["trail"]:
                about = pages[page - 1] if 0 < page <= len(pages) else {}
                name = section_of_page(about)
                if name not in v["section_names"]:
                    v["section_names"].append(name)
                v["sections"].append(v["section_names"].index(name))
                if about.get("f"):
                    v["figures"][str(page)] = about["f"][:4]
                if name and secs and not NOT_CONTENT.match(name):
                    row = sections.setdefault((v["file"], name), {"file": v["file"], "title": v["title"], "section": name,
                                                                  "seconds": 0, "readers": set()})
                    row["seconds"] += secs
                    row["readers"].add(r["id"])

    def rows(table: Dict[Any, Dict[str, Any]], n: int) -> List[Dict[str, Any]]:
        out = [dict(x, readers=len(x["readers"]), **({"files": len(x["files"])} if "files" in x else {})) for x in table.values()]
        return sorted((x for x in out if x["seconds"]), key=lambda x: (-x["seconds"], -x["readers"]))[:n]
    result["reading_topics"] = rows(topics, 30)
    result["reading_sections"] = rows(sections, 40)
    result["reader_trails"] = trails[:TRAIL_READERS]
    return result


def all_trails(cfg: Dict[str, str]) -> List[Dict[str, Any]]:
    """Every real visitor's trails since the counting began, for reading_content.py."""
    q = umami_sql(cfg["WEBSITE_ID"], 3650)
    rows = (run_psql(cfg, q["events"], 300), run_psql(cfg, q["sessions"], 300), run_psql(cfg, q["event_data"], 300))
    return analyse_real(*rows, datetime.now(timezone.utc), int(cfg["UMAMI_DAYS"]))["reader_trails"]


def _place(s: Dict) -> str:
    region = region_name(s.get("region")) if (s.get("region") or "").startswith("CN-") else ""
    return " ".join(x for x in (country_name(s.get("country")), region, s.get("city") or "") if x and x != "未知")


def _on_english(e: Dict) -> bool:
    path = e.get("url_path") or ""
    return path == "/en" or path.startswith("/en/")


def _is_page(e: Dict, *sections: str) -> bool:
    return e["event_type"] == "1" and section_of(e["url_path"]) in sections


def _retention(events: List[Dict], today: date) -> Dict[str, Any]:
    """Weekly cohorts by the week a visitor was first seen (Beijing weeks, Monday first)."""
    first: Dict[str, date] = {}
    active: Dict[str, set] = defaultdict(set)
    for e in events:
        d = e["_t"].astimezone(BEIJING).date()
        wk = d - timedelta(days=d.weekday())
        sid = e["session_id"]
        if sid not in first or wk < first[sid]:
            first[sid] = wk
        active[sid].add(wk)
    this_week = today - timedelta(days=today.weekday())
    cohorts: Dict[date, List[str]] = defaultdict(list)
    for sid, wk in first.items():
        cohorts[wk].append(sid)
    rows = []
    for wk in sorted(cohorts)[-10:]:
        members = cohorts[wk]
        row: Dict[str, Any] = {"week": wk.isoformat(), "visitors": len(members)}
        for k in (1, 2, 4):
            target = wk + timedelta(weeks=k)
            if target > this_week:
                row[f"w{k}"] = None  # that week has not come yet (or is still running)
            else:
                row[f"w{k}"] = pct(sum(1 for sid in members if target in active[sid]), len(members))
        rows.append(row)
    return {"cohorts": rows,
            "note": "Umami 的访客编号每月换一次，所以跨月回来的人会被算成新访客，回访比例偏低。"}


def _hourly(events: List[Dict], now: datetime) -> List[Dict[str, Any]]:
    """Today by the Beijing hour, up to the current one, with yesterday's same hour beside it."""
    bj_now = now.astimezone(BEIJING)
    today = bj_now.date().isoformat()
    yesterday = (bj_now.date() - timedelta(days=1)).isoformat()
    people: Dict[Tuple[str, int], set] = defaultdict(set)
    visits: Dict[Tuple[str, int], set] = defaultdict(set)
    views: Counter = Counter()
    for e in events:
        if e["_day"] not in (today, yesterday):
            continue
        key = (e["_day"], e["_t"].astimezone(BEIJING).hour)
        people[key].add(e["session_id"])
        visits[key].add(e["visit_id"])
        if e["event_type"] == "1":
            views[key] += 1
    return [{"hour": hr, "visitors": len(people[(today, hr)]), "visits": len(visits[(today, hr)]),
             "pageviews": views[(today, hr)], "y_visitors": len(people[(yesterday, hr)]),
             "y_visits": len(visits[(yesterday, hr)]), "y_pageviews": views[(yesterday, hr)]}
            for hr in range(bj_now.hour + 1)]


def analyse_umami(events_rows: List[Dict], session_rows: List[Dict], data_rows: List[Dict],
                  now: datetime, days: int = 90) -> Dict[str, Any]:
    today = now.astimezone(BEIJING).date()
    sessions = {s["session_id"]: s for s in session_rows}
    data_by_event: Dict[str, List[Tuple[str, str]]] = defaultdict(list)
    for d in data_rows:
        data_by_event[d["event_id"]].append((d["data_key"], d["value"]))
    events: List[Dict] = []
    for e in events_rows:
        t = parse_time(e.get("ts"))
        if t is None:
            continue
        e = dict(e)
        e["_t"] = t
        e["_day"] = bj_day(t)
        e["event_type"] = str(e.get("event_type") or "1")
        events.append(e)
    events.sort(key=lambda e: e["_t"])
    visits = _visits(events)

    # ----- daily series over the whole window
    series_days = day_range(today, days)
    per_day_v: Dict[str, set] = defaultdict(set)
    per_day_visits: Dict[str, set] = defaultdict(set)
    per_day_pv: Counter = Counter()
    for e in events:
        per_day_v[e["_day"]].add(e["session_id"])
        per_day_visits[e["_day"]].add(e["visit_id"])
        if e["event_type"] == "1":
            per_day_pv[e["_day"]] += 1
    daily = [{"day": d, "visitors": len(per_day_v[d]), "visits": len(per_day_visits[d]), "pageviews": per_day_pv[d]}
             for d in series_days]
    hourly = _hourly(events, now)

    # ----- cards: today, 7 and 30 days, each with the period before
    def window(start_day: date, end_day: date) -> List[Dict]:
        a, b = start_day.isoformat(), end_day.isoformat()
        return [e for e in events if a <= e["_day"] <= b]

    cards: Dict[str, Any] = {}
    for key, n in (("today", 1), ("7d", 7), ("30d", 30)):
        cur = window(today - timedelta(days=n - 1), today)
        prev = window(today - timedelta(days=2 * n - 1), today - timedelta(days=n))
        if n == 1:  # today so far against yesterday up to the same time, not all of yesterday
            prev = [e for e in prev if e["_t"] <= now - timedelta(days=1)]
        cards[key] = {"now": _period_stats(cur, visits), "before": _period_stats(prev, visits) if 2 * n <= days else None}

    # ----- tables for 7, 30 and 90 days
    tables: Dict[str, Any] = {}
    for n in PERIODS:
        if n > days:
            continue
        evs = window(today - timedelta(days=n - 1), today)
        pages = [e for e in evs if e["event_type"] == "1"]
        sids = {e["session_id"] for e in evs}
        vids = {e["visit_id"] for e in evs}

        # by part of the site, for both sites together and for each (zh: Chinese, en: English, /en/...)
        sec_views: Dict[str, Counter] = {k: Counter() for k in SITES}
        sec_visitors: Dict[str, Dict[str, set]] = {k: defaultdict(set) for k in SITES}
        site_visitors: Dict[str, set] = {k: set() for k in SITES}
        unsorted: Counter = Counter()
        page_views: Counter = Counter()
        page_visitors: Dict[str, set] = defaultdict(set)
        titles: Dict[str, str] = {}
        reports: Counter = Counter()
        report_readers: Dict[str, set] = defaultdict(set)
        codes: Counter = Counter()
        papers: Counter = Counter()
        lang: Counter = Counter()
        for e in pages:
            p = clean_path(e["url_path"])
            sec = section_of(p)
            site = split_lang(p)[0]
            for k in ("all", site):
                sec_views[k][sec] += 1
                sec_visitors[k][sec].add(e["session_id"])
                site_visitors[k].add(e["session_id"])
            if sec == "其他页面":
                unsorted[p] += 1
            page_views[p] += 1
            page_visitors[p].add(e["session_id"])
            if e.get("page_title") and p not in titles:
                titles[p] = SITE_SUFFIX.sub("", e["page_title"])
            lang[site] += 1
            if sec == "研报阅读页":
                f = query_value(e.get("url_query"), "f")
                if f:
                    reports[f] += 1
                    report_readers[f].add(e["session_id"])
            elif sec == "复现代码页":
                d = query_value(e.get("url_query"), "d")
                if d:
                    codes[d.rstrip("/").rsplit("/", 1)[-1]] += 1
            elif sec in PAPER_PAGES:
                papers[p] += 1
        trees = {k: section_tree(sec_views[k], sec_visitors[k]) for k in SITES}

        def page_rows(paths: Counter, n: int) -> List[Dict[str, Any]]:
            return [{"path": p, "title": titles.get(p, ""), "views": v, "visitors": len(page_visitors[p])}
                    for p, v in top(paths, n)]

        # entry, exit and channel of each visit
        entries: Counter = Counter()
        exits: Counter = Counter()
        channels: Counter = Counter()
        referrers: Counter = Counter()
        utm: Counter = Counter()
        # visits that came from a link in the weekly mail (utm_source=weekly-mail): by issue and landing page
        mail_visits = mail_pages = 0
        mail_visitors: set = set()
        mail_issues: Counter = Counter()
        mail_landing: Counter = Counter()
        for vid in vids:
            vpages = [e for e in visits[vid] if e["event_type"] == "1"]
            if not vpages:
                continue
            entries[clean_path(vpages[0]["url_path"])] += 1
            exits[clean_path(vpages[-1]["url_path"])] += 1
            first = vpages[0]
            ch = channel(first.get("referrer_domain"), first.get("utm_source"), first.get("utm_medium"))
            channels[ch] += 1
            if first.get("referrer_domain") and ch != "站内":
                referrers[first["referrer_domain"].lower().removeprefix("www.")] += 1
            if first.get("utm_source"):
                utm[" / ".join(x for x in (first.get("utm_source"), first.get("utm_medium"), first.get("utm_campaign")) if x)] += 1
            if ch == "周报邮件":
                mail_visits += 1
                mail_pages += len(vpages)
                mail_visitors.add(first["session_id"])
                mail_issues[first.get("utm_campaign") or "（没标期号）"] += 1
                mail_landing[clean_path(first["url_path"])] += 1

        # what readers did: custom events and their properties
        custom = [e for e in evs if e["event_type"] == "2" and e.get("event_name")]
        ev_counts: Counter = Counter(e["event_name"] for e in custom)
        ev_people: Dict[str, set] = defaultdict(set)
        props: Dict[str, Counter] = defaultdict(Counter)
        for e in custom:
            ev_people[e["event_name"]].add(e["session_id"])
            for key, value in data_by_event.get(e["event_id"], []):
                if value != "":
                    props[f"{e['event_name']}|{key}"][value] += 1
        events_table = [{"name": k, "n": v, "visitors": len(ev_people[k])} for k, v in top(ev_counts, 60)]
        # what readers typed into the site's search boxes (12-30), by part of the site; results 0 = found nothing
        search_by: Dict[str, Dict[str, Any]] = {}
        for e in custom:
            if e["event_name"] != "search":
                continue
            d = dict(data_by_event.get(e["event_id"], []))
            q = re.sub(r"\s+", " ", d.get("q", "")).strip().lower()
            if not q:
                continue
            slot = search_by.setdefault(d.get("area") or "其他", {"n": 0, "people": set(), "top": Counter(), "empty": Counter()})
            slot["n"] += 1
            slot["people"].add(e["session_id"])
            slot["top"][q] += 1
            if d.get("results") == "0":
                slot["empty"][q] += 1
        searches = {area: {"n": v["n"], "visitors": len(v["people"]), "top": top(v["top"], 20), "empty": top(v["empty"], 20)}
                    for area, v in sorted(search_by.items(), key=lambda kv: -kv[1]["n"])}
        # the site sends read-50 and read-90, and only on lecture and knowledge-base pages (analytics.js, DEPTHS)
        depth = {k: ev_counts.get(f"read-{k}", 0) for k in (50, 90)}

        # returning visitors: came on two or more different days in the period. Umami gives a
        # visitor a new id every month, so "first seen before the period" would count almost no one.
        days_seen: Dict[str, set] = defaultdict(set)
        for e in evs:
            days_seen[e["session_id"]].add(e["_day"])
        returning = sum(1 for sid in sids if len(days_seen.get(sid, ())) >= 2)

        by_session: Dict[str, List[Dict]] = defaultdict(list)
        for e in evs:
            by_session[e["session_id"]].append(e)
        funnels = [
            {"name": "订阅框", "steps": _funnel(by_session, [
                ("看到订阅框", lambda e: e.get("event_name") == "subscribe-shown"),
                ("提交邮箱", lambda e: e.get("event_name") == "subscribe-submit"),
                ("在页面上看到已确认", lambda e: e.get("event_name") == "subscribe-confirmed-live"),
            ])},
            # the same, split by the site the subscribe box was on (English pages are under /en/)
            *({"name": f"订阅框（{site}）", "steps": _funnel(by_session, [
                ("看到订阅框", lambda e, en=en: e.get("event_name") == "subscribe-shown" and _on_english(e) == en),
                ("提交邮箱", lambda e, en=en: e.get("event_name") == "subscribe-submit" and _on_english(e) == en),
                ("在页面上看到已确认", lambda e, en=en: e.get("event_name") == "subscribe-confirmed-live" and _on_english(e) == en),
            ])} for site, en in (("中文站", False), ("英文站", True))),
            # the site's own sign-in (auth.js, 12-30): a new reader from the form to the end of the two onboarding pages
            {"name": "网站注册", "steps": _funnel(by_session, [
                ("看到登录框", lambda e: e.get("event_name") in ("login-shown", "login-wall")),
                ("发出验证码", lambda e: e.get("event_name") == "login-code"),
                ("验证码通过（新读者）", lambda e: e.get("event_name") == "login-verified"
                 and ("who", "new") in data_by_event.get(e["event_id"], [])),
                ("建好账号", lambda e: e.get("event_name") == "signup-done"),
                ("填完引导", lambda e: e.get("event_name") == "onboarding-done"),
            ])},
            {"name": "需求表单", "steps": _funnel(by_session, [
                ("打开表单", lambda e: e.get("event_name") == "request-open"),
                ("提交成功", lambda e: e.get("event_name") == "request-sent"),
            ])},
            {"name": "卖方投研报告", "steps": _funnel(by_session, [
                ("首页", lambda e: _is_page(e, "首页")),
                ("卖方投研报告", lambda e: _is_page(e, "卖方投研报告")),
                ("打开一份研报", lambda e: _is_page(e, "研报阅读页") or e.get("event_name") == "pdf-open"),
            ])},
            {"name": "论文雷达", "steps": _funnel(by_session, [
                ("论文雷达", lambda e: _is_page(e, "论文雷达")),
                ("雷达论文页", lambda e: _is_page(e, "雷达论文页")),
                ("去看原文", lambda e: e.get("event_name") in ("outbound", "pdf-open")),
                ("在站内读到一半", lambda e: e.get("event_name") == "reader-progress"
                 and any(k == "pct" and _read_mark(v) in ("50", "75", "100") for k, v in data_by_event.get(e["event_id"], []))),
            ])},
        ]

        # common paths: the first three steps of visits with two or more pages
        journeys: Counter = Counter()
        steps_count: Counter = Counter()
        for vid in vids:
            seq: List[str] = []
            n_views = 0
            for e in visits[vid]:
                if e["event_type"] != "1":
                    continue
                n_views += 1
                label = journey_label(e["url_path"])
                if not seq or seq[-1] != label:
                    seq.append(label)
            steps_count[min(n_views, 6)] += 1
            if len(seq) >= 2:
                journeys[" → ".join(seq[:3])] += 1

        tables[str(n)] = {
            "summary": _period_stats(evs, visits),
            "returning": {"returning": returning, "new": len(sids) - returning},
            # the header's sections, busiest first (the shape dashboards before 12-24 read)
            "sections": sorted(({"name": r["name"], "views": r["views"], "visitors": r["visitors"]}
                                for r in trees["all"] if r["views"]), key=lambda r: -r["views"]),
            # every section and its parts in the site's order: both sites, the Chinese one, the English one
            "section_tree": trees,
            "sites": {k: {"views": sum(sec_views[k].values()), "visitors": len(site_visitors[k])} for k in ("zh", "en")},
            "unsorted_pages": page_rows(unsorted, 15),
            "pages": page_rows(page_views, 40),
            "pages_by_site": {k: page_rows(Counter({p: v for p, v in page_views.items() if split_lang(p)[0] == k}), 40)
                              for k in ("zh", "en")},
            "reports": [{"file": f, "name": report_name(f), "views": v, "readers": len(report_readers[f])}
                        for f, v in top(reports, 30)],
            "codes": [{"name": k, "views": v} for k, v in top(codes, 20)],
            "papers": [{"path": k, "title": titles.get(k, ""), "views": v} for k, v in top(papers, 20)],
            "languages_of_pages": dict(lang),
            "entries": top(entries, 20),
            "exits": top(exits, 20),
            "channels": top(channels, 20),
            "referrers": top(referrers, 30),
            "utm": top(utm, 20),
            "from_mail": {"visits": mail_visits, "visitors": len(mail_visitors),
                          "pages_per_visit": round(mail_pages / mail_visits, 1) if mail_visits else None,
                          "issues": [list(x) for x in sorted(mail_issues.items(), reverse=True)[:12]], "landing": top(mail_landing, 15)},
            "browsers": top(_per_visitor(lambda s: s.get("browser") or "未知", sids, sessions), 15),
            "os": top(_per_visitor(lambda s: s.get("os") or "未知", sids, sessions), 15),
            "devices": top(_per_visitor(lambda s: DEVICE_NAMES.get(s.get("device") or "", s.get("device") or "未知"), sids, sessions), 10),
            "screens": top(_per_visitor(lambda s: screen_bucket(s.get("screen")), sids, sessions), 10),
            "screen_sizes": top(_per_visitor(lambda s: s.get("screen") or "未知", sids, sessions), 15),
            "languages": top(_per_visitor(lambda s: (s.get("language") or "未知").split("-")[0], sids, sessions), 15),
            "countries": top(_per_visitor(lambda s: country_name(s.get("country")), sids, sessions), 25),
            "regions": top(_per_visitor(lambda s: region_name(s.get("region")), sids, sessions), 30),
            "cities": top(_per_visitor(lambda s: s.get("city") or "未知", sids, sessions), 30),
            "events": events_table,
            "searches": searches,
            "event_props": {k: top(v, 15) for k, v in props.items()},
            "read_depth": depth,
            "reading": reading_stats(custom, data_by_event, titles),
            "funnels": funnels,
            "journeys": top(journeys, 20),
            "pages_per_visit": {str(k): v for k, v in sorted(steps_count.items())},
        }

    # ----- the 50 latest visits, page by page
    recent = []
    for vid, evs in sorted(visits.items(), key=lambda kv: kv[1][-1]["_t"], reverse=True)[:50]:
        s = sessions.get(evs[0]["session_id"], {})
        first_page = next((e for e in evs if e["event_type"] == "1"), evs[0])
        recent.append({
            "start": iso(evs[0]["_t"]),
            "seconds": round((evs[-1]["_t"] - evs[0]["_t"]).total_seconds()),
            "place": _place(s),
            "device": DEVICE_NAMES.get(s.get("device") or "", s.get("device") or ""),
            "os": s.get("os") or "", "browser": s.get("browser") or "", "screen": s.get("screen") or "",
            "language": s.get("language") or "",
            "channel": channel(first_page.get("referrer_domain"), first_page.get("utm_source"), first_page.get("utm_medium")),
            "referrer": first_page.get("referrer_domain") or "",
            "steps": [{"t": iso(e["_t"]), "kind": "page" if e["event_type"] == "1" else "event",
                       "what": (clean_path(e["url_path"]) + (("?" + e["url_query"].lstrip("?")) if e.get("url_query") and section_of(e["url_path"]) in QUERY_PAGES else ""))
                       if e["event_type"] == "1" else e.get("event_name", ""),
                       "title": e.get("page_title", "") if e["event_type"] == "1" else
                       "，".join(f"{k}={v}" for k, v in data_by_event.get(e["event_id"], []))}
                      for e in evs[:60]],
        })

    all_titles = {clean_path(e["url_path"]): SITE_SUFFIX.sub("", e["page_title"])
                  for e in events if e["event_type"] == "1" and e.get("page_title")}
    trails = reader_trails([e for e in events if e["event_type"] != "1"], data_by_event, sessions, all_titles)
    return {"daily": daily, "hourly": hourly, "cards": cards, "tables": tables, "retention": _retention(events, today),
            "recent_visits": recent, "reader_trails": trails, "events_in_window": len(events), "days": days}


def analyse_realtime(rows: List[Dict], now: datetime) -> Dict[str, Any]:
    cutoff = now - timedelta(minutes=5)
    latest: Dict[str, Dict] = {}
    for r in rows:
        t = parse_time(r.get("ts"))
        if t is None:
            continue
        if r["session_id"] not in latest or t >= latest[r["session_id"]]["_t"]:
            if str(r.get("event_type")) == "1" or r["session_id"] not in latest:
                latest[r["session_id"]] = dict(r, _t=t)
    online = [r for r in latest.values() if r["_t"] >= cutoff]
    pages: Counter = Counter(clean_path(r["url_path"]) for r in online)
    return {
        "online": len(online),
        "last_30_min": len(latest),
        "pages": top(pages, 10),
        "people": [{"page": clean_path(r["url_path"]) + (("?" + r["url_query"]) if r.get("url_query") and section_of(r["url_path"]) in QUERY_PAGES else ""),
                    "title": r.get("page_title", ""), "at": iso(r["_t"]),
                    "place": " ".join(x for x in (country_name(r.get("country")), region_name(r.get("region")) if (r.get("region") or "").startswith("CN-") else "") if x and x != "未知"),
                    "device": DEVICE_NAMES.get(r.get("device") or "", r.get("device") or "")}
                   for r in sorted(latest.values(), key=lambda r: r["_t"], reverse=True)[:20]],
    }


def realtime_both(rows: List[Dict], now: datetime) -> Dict[str, Any]:
    """Who is on the site now, for everyone and without automated browsers (the 1-second rule
    does not apply to someone who may still be reading)."""
    out = analyse_realtime(rows, now)
    out["real"] = analyse_realtime([r for r in rows if not automated(r)], now)
    return out


# ---------------------------------------------------------------- nginx log: AI agents and search engines

SEARCH_ENGINES: List[Tuple[str, str]] = [
    ("Google", r"Googlebot|Google-InspectionTool|GoogleOther|Storebot-Google|AdsBot-Google"),
    ("Bing", r"bingbot|BingPreview|msnbot"),
    ("百度", r"Baiduspider"),
    ("搜狗", r"Sogou"),
    ("360 搜索", r"360Spider|HaoSouSpider"),
    ("神马（夸克）", r"YisouSpider"),
    ("头条搜索", r"Bytespider.*toutiao|ToutiaoSpider"),
    ("Yandex", r"YandexBot"),
    ("DuckDuckGo", r"DuckDuckBot"),
    ("Naver", r"Yeti/"),
]
_SE_RE = [(name, re.compile(p, re.I)) for name, p in SEARCH_ENGINES]


def classify_crawler(ua: str) -> Optional[Tuple[str, str, str]]:
    """('ai'|'search', name, kind) for a known agent; None for everybody else."""
    hit = ss.classify(ua)
    if hit:
        return "ai", hit[0], hit[1]
    for name, pattern in _SE_RE:
        if pattern.search(ua):
            return "search", name, "search"
    return None


def bj_hour(dt: datetime) -> str:
    """'2026-12-29 09': the Beijing hour, the key of the hourly AI counts."""
    return dt.astimezone(BEIJING).strftime("%Y-%m-%d %H")


def count_log_lines(state: Dict, lines: Iterable[str], keep_days: int, today: date, *,
                    days: bool = True, seen: Optional[List[datetime]] = None) -> int:
    """Adds AI and search-engine page requests of new log lines to per-day and per-hour counts in `state`.

    The hours (state["ai_hours"], Beijing "YYYY-MM-DD HH" -> crawler / user / search) are kept for today
    and yesterday only. days=False counts the hours alone (used once, to fill in today's earlier hours from
    lines the day counts already have). `seen` collects the time of the first line counted.
    """
    ai = state.setdefault("ai_days", {})          # day -> {name: n}
    ai_user = state.setdefault("ai_user_days", {})  # day -> n
    se = state.setdefault("search_days", {})      # day -> {name: n}
    kinds = state.setdefault("ai_kinds", {})
    hours = state.setdefault("ai_hours", {})
    first: Optional[datetime] = None
    n = 0
    for line in lines:
        parsed = ss.parse_line(line)
        if not parsed:
            continue
        when, _ip, _path, ua = parsed
        if first is None or when < first:
            first = when
        hit = classify_crawler(ua)
        if not hit:
            continue
        group, name, kind = hit
        hr = hours.setdefault(bj_hour(when), {"crawler": 0, "user": 0, "search": 0})
        hr["search" if group != "ai" else "user" if kind == "user" else "crawler"] += 1
        n += 1
        if not days:
            continue
        d = bj_day(when)
        if group == "ai":
            ai.setdefault(d, {})
            ai[d][name] = ai[d].get(name, 0) + 1
            kinds[name] = kind
            if kind == "user":
                ai_user[d] = ai_user.get(d, 0) + 1
        else:
            se.setdefault(d, {})
            se[d][name] = se[d].get(name, 0) + 1
    if seen is not None and first is not None:
        seen.append(first)
    oldest = (today - timedelta(days=keep_days)).isoformat()
    for table in (ai, ai_user, se):
        for d in [d for d in table if d < oldest]:
            del table[d]
    yesterday = (today - timedelta(days=1)).isoformat()
    for k in [k for k in hours if k[:10] < yesterday]:
        del hours[k]
    return n


def rotated_logs(log: Path) -> List[Path]:
    """access.log.N.gz ... access.log.2.gz, access.log.1: oldest first (logrotate's numbering)."""
    found = []
    for p in log.parent.glob(log.name + ".*"):
        m = re.fullmatch(re.escape(log.name) + r"\.(\d+)(\.gz)?", p.name)
        if m:
            found.append((int(m.group(1)), p))
    return [p for _n, p in sorted(found, reverse=True)]


def read_log_file(path: Path) -> List[str]:
    opener = gzip.open if path.suffix == ".gz" else open
    with opener(path, "rb") as fh:  # type: ignore[operator]
        return fh.read().decode("utf-8", "replace").splitlines(keepends=True)


def logged_before(log: Path, cursor: Dict) -> List[List[str]]:
    """The lines the day counts already have that the newest logs still hold: all of access.log.1, then
    the file the cursor points into up to the cursor. [] if that file is gone."""
    inode, offset = cursor.get("inode"), int(cursor.get("offset") or 0)
    out: List[List[str]] = []
    for p in (Path(str(log) + ".1"), log):
        try:
            st = p.stat()
        except FileNotFoundError:
            continue
        with open(p, "rb") as fh:
            data = fh.read(offset) if st.st_ino == inode else fh.read()
        out.append(data.decode("utf-8", "replace").splitlines(keepends=True))
        if st.st_ino == inode:
            return out
    return []


def _hour_after(dt: datetime) -> str:
    """The first whole Beijing hour from `dt` on: an hour that starts before the oldest log line is partial."""
    bj = dt.astimezone(BEIJING)
    start = bj.replace(minute=0, second=0, microsecond=0)
    return bj_hour(start if start == bj else start + timedelta(hours=1))


def update_crawlers(cfg: Dict[str, str], state: Dict, now: datetime) -> Dict[str, Any]:
    log = Path(cfg["NGINX_LOG"])
    keep = int(cfg["KEEP_DAYS"])
    today = now.astimezone(BEIJING).date()
    first_run = "log_cursor" not in state
    # the first run of the version that counts by the hour: fill in today's and yesterday's hours from the logs
    new_hours = "ai_hours" not in state
    seen: Optional[List[datetime]] = [] if new_hours else None
    if first_run:  # count what the rotated logs still hold
        for old in rotated_logs(log):
            count_log_lines(state, read_log_file(old), keep, today, seen=seen)
    elif new_hours:
        for old_lines in logged_before(log, state["log_cursor"]):
            count_log_lines(state, old_lines, keep, today, days=False, seen=seen)
    lines, state["log_cursor"] = ss.read_new_lines(log, state.get("log_cursor", {}))
    count_log_lines(state, lines, keep, today, seen=seen)
    count_status_minutes(state, lines, now)
    if first_run:
        days_seen = list(state.get("ai_days", {})) + list(state.get("search_days", {}))
        state["log_backfilled_from"] = min(days_seen) if days_seen else today.isoformat()
    if new_hours:
        state["ai_hours_since"] = _hour_after(min(seen)) if seen else bj_hour(now)
    if not log.exists():
        raise FileNotFoundError(str(log))
    return ai_section(state, today, now)


def ai_section(state: Dict, today: date, now: Optional[datetime] = None) -> Dict[str, Any]:
    ai = state.get("ai_days", {})
    se = state.get("search_days", {})
    kinds = state.get("ai_kinds", {})
    days = day_range(today, 90)

    def total(table: Dict, ds: Sequence[str]) -> Counter:
        c: Counter = Counter()
        for d in ds:
            c.update(table.get(d, {}))
        return c

    def period(n: int) -> Dict[str, Any]:
        ds = day_range(today, n)
        prev = day_range(today - timedelta(days=n), n)
        agents = total(ai, ds)
        known = bool(prev) and min(prev) >= (state.get("log_backfilled_from") or "")
        return {
            "requests": sum(agents.values()),
            "user_requests": sum(state.get("ai_user_days", {}).get(d, 0) for d in ds),
            "before": sum(total(ai, prev).values()) if known else None,
            "before_user": sum(state.get("ai_user_days", {}).get(d, 0) for d in prev) if known else None,
            "agents": [{"name": k, "n": v, "kind": kinds.get(k, "crawler")} for k, v in top(agents, 40)],
            "search": [{"name": k, "n": v} for k, v in top(total(se, ds), 20)],
            "search_requests": sum(total(se, ds).values()),
        }

    since = state.get("log_backfilled_from") or ""

    def day_row(d: str) -> Dict[str, Any]:
        if d < since:  # before the oldest log we could read: unknown, not zero
            return {"day": d, "crawler": None, "user": None, "search": None}
        return {"day": d, "crawler": sum(v for k, v in ai.get(d, {}).items() if kinds.get(k) != "user"),
                "user": sum(v for k, v in ai.get(d, {}).items() if kinds.get(k) == "user"),
                "search": sum(se.get(d, {}).values())}

    # today by the hour, up to the current one, with yesterday's same hour beside it
    hours = state.get("ai_hours", {})
    hours_since = state.get("ai_hours_since")
    last = now.astimezone(BEIJING).hour if now else 23
    yesterday = (today - timedelta(days=1)).isoformat()

    def hour_counts(day: str, hr: int) -> Dict[str, Optional[int]]:
        key = f"{day} {hr:02d}"
        if not hours_since or key < hours_since:  # before hours were counted: unknown, not zero
            return {"crawler": None, "user": None, "search": None}
        c = hours.get(key, {})
        return {k: c.get(k, 0) for k in ("crawler", "user", "search")}

    hourly = []
    for hr in range(last + 1):
        row: Dict[str, Any] = {"hour": hr, **hour_counts(today.isoformat(), hr)}
        row.update({"y_" + k: v for k, v in hour_counts(yesterday, hr).items()})
        hourly.append(row)

    periods = {"today": period(1), "7": period(7), "30": period(30), "90": period(90)}
    # today so far against yesterday up to the same time, not all of yesterday: whole hours, and the share of
    # the current hour that has gone by. Unknown when yesterday's hours were not counted from 0:00.
    t = periods["today"]
    t["before"] = t["before_user"] = None
    if now and hours_since and hours_since <= f"{yesterday} 00":
        part = now.astimezone(BEIJING).minute / 60
        def same_time(*kinds: str) -> int:
            c = 0.0
            for hr in range(last + 1):
                got = hours.get(f"{yesterday} {hr:02d}", {})
                c += sum(got.get(k, 0) for k in kinds) * (part if hr == last else 1)
            return round(c)
        t["before"], t["before_user"] = same_time("crawler", "user"), same_time("user")
    t["before_is"] = "same_time_yesterday"
    return {
        "daily": [day_row(d) for d in days],
        "hourly": hourly,
        "hours_since": hours_since,
        "periods": periods,
        "counted_since": state.get("log_backfilled_from"),
    }


# ---------------------------------------------------------------- subscriptions


def _subscribe_module(cfg: Dict[str, str]):
    """subscribe_server.py of the running service, for the click rule and the names of topics and links."""
    folder = Path(cfg["SUBSCRIBE_DIR"])
    for cand in (folder, HERE.parent / "subscribe"):
        if (cand / "subscribe_server.py").exists():
            sys.path.insert(0, str(cand))
            try:
                import subscribe_server  # type: ignore
                return subscribe_server
            except Exception:
                return None
            finally:
                sys.path.pop(0)
    return None


def _picks(raw: str) -> List[str]:
    try:
        v = json.loads(raw or "[]")
        return [str(x) for x in v] if isinstance(v, list) else []
    except ValueError:
        return []


LANG_NAMES = {"zh": "中文", "en": "英文"}
SOURCE_NAMES = {"header": "页头按钮", "menu": "手机菜单", "auto": "自动弹出", "news": "资讯页", "rss": "RSS 旁",
                "tabbar": "手机底栏", "weekly": "周报页", "": "没记录"}
LEAVING_NAMES = {"too-often": "太频繁", "not-relevant": "内容不相关", "language": "语言不合适", "other": "其他"}
PROXY_NAMES = {"gmail": "Gmail 代取", "apple": "苹果邮件预取", "yahoo": "Yahoo 代取", "outlook": "Outlook 代取",
               "qq": "QQ 邮箱代取", "netease": "网易邮箱代取", "feishu": "飞书邮箱代取"}
PAGE_NAMES = {"zh": "中文站", "en": "英文站"}


def collect_subscribe(cfg: Dict[str, str], now: datetime) -> Dict[str, Any]:
    path = Path(cfg["SUBSCRIBE_DB"])
    if not path.exists():
        raise FileNotFoundError(str(path))
    db = sqlite3.connect(f"file:{path}?mode=ro", uri=True, timeout=10)
    db.row_factory = sqlite3.Row
    try:
        subs = [dict(r) for r in db.execute("SELECT * FROM subscribers ORDER BY created_at DESC")]
        sends = [dict(r) for r in db.execute("SELECT week, email, status, at FROM sends")]
        feedback = [dict(r) for r in db.execute("SELECT email, text, at FROM feedback ORDER BY at DESC LIMIT 100")]
        clicks = [dict(r) for r in db.execute("SELECT week, email, url, first_at, last_at, n FROM clicks")]
        # tables a service from before 2026-12-23 did not make yet
        tables = {name for (name,) in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        opens = [dict(r) for r in db.execute("SELECT week, email, first_at, last_at, n FROM opens")] if "opens" in tables else []
        open_hits = ([dict(r) for r in db.execute("SELECT week, email, proxy FROM hits WHERE kind='open'")] if "hits" in tables else [])
        leaving = ([dict(r) for r in db.execute("SELECT email, reason, text, at FROM leaving ORDER BY at DESC")]
                   if "leaving" in tables else [])
    finally:
        db.close()

    sm = _subscribe_module(cfg)
    label = (lambda picks: sm.domain_label(picks)) if sm else (lambda picks: "、".join(picks) or "全部")
    remind_days = getattr(sm, "REMIND_AFTER_DAYS", 3) if sm else 3
    today = now.astimezone(BEIJING).date()
    today_s = today.isoformat()

    readers = []
    for s in subs:
        created = parse_time(s.get("created_at"))
        sent = parse_time(s.get("confirm_sent_at"))
        status = s["status"]
        pending_days = (now - (sent or created)).days if status == "pending" and (sent or created) else None
        can_remind = bool(status == "pending" and sent and not s.get("reminded_at")
                          and now - sent >= timedelta(days=remind_days))
        readers.append({
            "email": s["email"], "school": school_of(s["email"]), "status": status,
            "topics": label(_picks(s.get("domains"))), "picks": _picks(s.get("domains")),
            "created_at": s.get("created_at"), "confirm_sent_at": s.get("confirm_sent_at"),
            "confirmed_at": s.get("confirmed_at"), "reminded_at": s.get("reminded_at"),
            "unsubscribed_at": s.get("unsubscribed_at"), "pending_days": pending_days,
            "waiting_for_mail": status == "pending" and not s.get("confirm_sent_at"),
            "can_remind": can_remind,
            # the language of the reader's mails, and of the page they signed up on (not recorded before 2026-12-22)
            "lang": s.get("lang") or "zh", "page_lang": s.get("page_lang"),
            # the page whose subscribe box took the sign-up and the button that opened it (not recorded before 2026-12-23)
            "source_page": s.get("source_page"), "source": s.get("source"),
        })

    counts = Counter(r["status"] for r in readers)

    # how many were in each state at the end of each day
    first_day = min((bj_day(parse_time(r["created_at"])) for r in readers if parse_time(r["created_at"])), default=today_s)
    span = max(1, (today - date.fromisoformat(first_day)).days + 1)
    growth = []
    for d in day_range(today, min(span, 365)):
        sub = pend = gone = 0
        for r in readers:
            c = parse_time(r["created_at"])
            if not c or bj_day(c) > d:
                continue
            u = parse_time(r["unsubscribed_at"])
            k = parse_time(r["confirmed_at"])
            if u and bj_day(u) <= d:
                gone += 1
            elif k and bj_day(k) <= d:
                sub += 1
            else:
                pend += 1
        growth.append({"day": d, "subscribed": sub, "pending": pend, "unsubscribed": gone})

    def in_period(field: str, n: int, prev: bool = False) -> int:
        lo = today - timedelta(days=(2 * n - 1) if prev else (n - 1))
        hi = today - timedelta(days=n) if prev else today
        out = 0
        for r in readers:
            t = parse_time(r.get(field))
            if t and lo.isoformat() <= bj_day(t) <= hi.isoformat():
                # today so far against yesterday up to the same time
                if prev and n == 1 and t > now - timedelta(days=1):
                    continue
                out += 1
        return out

    periods = {key: {"signups": in_period("created_at", n), "confirmed": in_period("confirmed_at", n),
                     "unsubscribed": in_period("unsubscribed_at", n),
                     "before": {"signups": in_period("created_at", n, True), "confirmed": in_period("confirmed_at", n, True),
                                "unsubscribed": in_period("unsubscribed_at", n, True)}}
               for key, n in (("today", 1), ("7d", 7), ("30d", 30))}

    # the topics readers chose (those still in or still to confirm)
    topic_counts: Counter = Counter()
    for r in readers:
        if r["status"] in ("pending", "subscribed"):
            for p in r["picks"] or ["(没选，各方向都要)"]:
                topic_counts[label([p]) if p.startswith(("d:", "t:")) or ":" not in p else p] += 1

    # languages: of the mails (what readers chose) and of the page they signed up on
    by_lang: Dict[str, Dict[str, int]] = {}
    for r in readers:
        row = by_lang.setdefault(LANG_NAMES.get(r["lang"], r["lang"]), {"subscribed": 0, "pending": 0, "unsubscribed": 0})
        row[r["status"]] = row.get(r["status"], 0) + 1
    page_langs = Counter(PAGE_NAMES.get(r["page_lang"], "没记录（12-22 前订阅）") for r in readers if r["status"] != "unsubscribed")

    # where sign-ups came from: the page of the subscribe box, and the button that opened it
    live = [r for r in readers if r["status"] != "unsubscribed"]
    source_pages = top(Counter(r["source_page"] or "没记录（12-23 前订阅）" for r in live), 20)
    sources = top(Counter(SOURCE_NAMES.get(r["source"] or "", r["source"] or "没记录") for r in live), 10)

    # the sign-up funnel from the database: signed up, confirm mail sent, confirmed (the steps before, box
    # seen and email submitted, are Umami events: the dashboard puts them in front)
    def between(field: str, n: int) -> int:
        lo = (today - timedelta(days=n - 1)).isoformat()
        return sum(1 for r in readers if (t := parse_time(r.get(field))) and lo <= bj_day(t) <= today_s)
    signup_funnel = {str(n): {"signups": between("created_at", n), "confirm_sent": between("confirm_sent_at", n),
                              "confirmed": between("confirmed_at", n)} for n in (1, 7, 30, 90)}

    # why readers left
    leaving_reasons = top(Counter(LEAVING_NAMES.get(x["reason"], x["reason"]) for x in leaving), 10)

    # mails sent today by the Feishu mailbox (Beijing day)
    mails_today = 0
    recipients_today = set()
    for r in readers:
        for field in ("confirm_sent_at", "reminded_at"):
            t = parse_time(r.get(field))
            if t and bj_day(t) == today_s:
                mails_today += 1
                recipients_today.add(r["email"])
    for s in sends:
        t = parse_time(s.get("at"))
        if s["status"] == "sent" and t and bj_day(t) == today_s:
            mails_today += 1
            recipients_today.add(s["email"])

    # each weekly issue: how it went out, who followed which links
    issues = []
    by_week: Dict[str, List[Dict]] = defaultdict(list)
    for s in sends:
        by_week[s["week"]].append(s)
    clicks_by_week: Dict[str, List[Dict]] = defaultdict(list)
    for c in clicks:
        clicks_by_week[c["week"]].append(c)
    opens_by_week: Dict[str, List[Dict]] = defaultdict(list)
    for o in opens:
        opens_by_week[o["week"]].append(o)
    proxies_by_week: Dict[str, Dict[str, set]] = defaultdict(lambda: defaultdict(set))
    for h in open_hits:
        proxies_by_week[h["week"]][h["proxy"] or ""].add(h["email"])
    for week in sorted(set(by_week) | set(clicks_by_week) | set(opens_by_week), reverse=True)[:20]:
        st = Counter(s["status"] for s in by_week.get(week, []))
        firsts = sorted(s["at"] for s in by_week.get(week, []) if s["status"] == "sent")
        read: Dict[str, List[Tuple[str, str]]] = {}
        checked: Dict[str, int] = {}
        if sm and clicks_by_week.get(week):
            read, checked = sm.read_clicks(clicks_by_week[week])
        elif clicks_by_week.get(week):
            for c in clicks_by_week[week]:
                read.setdefault(c["email"], []).append((c["first_at"], c["url"]))
        names = _link_names(cfg, sm, week)
        links: Counter = Counter(url for own in read.values() for _t, url in own)
        # opens: whose mail was loaded; "by the reader" leaves out loads only a mail service's proxy made
        # (Apple Mail loads every picture in advance; Gmail through its own server), which say less
        loaded = {o["email"]: o for o in opens_by_week.get(week, [])}
        by_proxy = proxies_by_week.get(week, {})
        own = by_proxy.get("", set())
        issues.append({
            "week": week, "sent": st.get("sent", 0), "failed": st.get("failed", 0),
            "unknown": st.get("unknown", 0) + st.get("sending", 0), "first_sent_at": firsts[0] if firsts else None,
            "readers_clicked": len(read), "clicks": sum(links.values()), "gateway_checks": sum(checked.values()),
            "readers_opened": len(loaded), "opens": sum(o["n"] for o in loaded.values()),
            "readers_opened_own": len(own & set(loaded)),
            "open_proxies": top(Counter({PROXY_NAMES.get(k, k): len(v) for k, v in by_proxy.items() if k}), 10),
            "links": [{"url": u, "kind": names.get(u, ("链接", u))[0], "text": names.get(u, ("链接", u))[1], "readers": n}
                      for u, n in top(links, 15)],
            "by_reader": [{"email": e, "links": [{"at": t, "text": names.get(u, ("链接", u))[1]} for t, u in mine]}
                          for e, mine in sorted(read.items(), key=lambda kv: kv[1][0][0])],
            "opened_by": [{"email": e, "first_at": o["first_at"], "last_at": o["last_at"], "n": o["n"]}
                          for e, o in sorted(loaded.items(), key=lambda kv: kv[1]["first_at"])],
        })

    return {
        "counts": {"pending": counts.get("pending", 0), "subscribed": counts.get("subscribed", 0),
                   "unsubscribed": counts.get("unsubscribed", 0)},
        "waiting_for_mail": sum(1 for r in readers if r["waiting_for_mail"]),
        "can_remind": sum(1 for r in readers if r["can_remind"]),
        "remind_after_days": remind_days,
        "readers": readers,
        "growth": growth,
        "periods": periods,
        "topics": top(topic_counts, 40),
        "schools": top(Counter(r["school"] for r in readers if r["status"] != "unsubscribed"), 30),
        "source_pages": source_pages,
        "sources": sources,
        "signup_funnel": signup_funnel,
        "leaving": {"reasons": leaving_reasons, "recent": leaving[:30]},
        "langs": [{"lang": k, **v} for k, v in sorted(by_lang.items(), key=lambda kv: (-sum(kv[1].values()), kv[0] != "中文"))],
        "page_langs": top(page_langs),
        "feedback": feedback,
        "issues": issues,
        "mail_today": {"mails": mails_today, "recipients": len(recipients_today),
                       "limit": int(cfg["MAIL_DAILY_RECIPIENTS"])},
    }


def _link_names(cfg: Dict[str, str], sm, week: str) -> Dict[str, Tuple[str, str]]:
    if not sm:
        return {}
    try:
        sys.path.insert(0, str(Path(cfg["SUBSCRIBE_DIR"])))
        import weekly_mail as wm  # type: ignore
        data = json.loads((Path(cfg["WEEKLY_DIR"]) / f"{week}.json").read_text(encoding="utf-8"))
        return wm.link_names(data, cfg["SITE_URL"])
    except Exception:
        return {}
    finally:
        if sys.path and sys.path[0] == str(Path(cfg["SUBSCRIBE_DIR"])):
            sys.path.pop(0)


# ---------------------------------------------------------------- agent endpoint report


def collect_agent(cfg: Dict[str, str], now: datetime) -> Dict[str, Any]:
    path = cfg.get("AGENT_REPORT", "").strip()
    if not path:
        raise LookupError("还没配置：管理员导出 Agent 调用报告后，在 config.env 里填 AGENT_REPORT")
    p = Path(path)
    data = json.loads(p.read_text(encoding="utf-8"))
    data["file_age_minutes"] = round((now.timestamp() - p.stat().st_mtime) / 60)
    # Papers researchers wanted that the site lacks (agent/gaps.mjs). Optional: the report stands without it.
    gaps = cfg.get("AGENT_GAPS", "").strip()
    if gaps and Path(gaps).exists():
        g = json.loads(Path(gaps).read_text(encoding="utf-8"))
        data["paper_gaps"] = {"total": g.get("total", 0), "checks": g.get("checks", 0), "reports": g.get("reports", 0),
                              "index_loaded": g.get("index_loaded", False), "period": g.get("period"), "rows": g.get("gaps", [])[:100]}
    # signed-in accounts (newer Agent): name the institution behind each e-mail domain, the same
    # way the subscription page does; an affiliation the user typed in wins over the guess
    for org in data.get("orgs") or []:
        org["name"] = school_of("x@" + org["domain"]) if "@" not in org["domain"] and not org["domain"].startswith("（") else org["domain"]
    for row in data.get("accounts_list") or []:
        if not row.get("affiliation") and row.get("email"):
            guess = school_of(row["email"])
            row["affiliation_guess"] = None if guess == "个人邮箱" or "." in guess else guess
    return data


# ---------------------------------------------------------------- operations


def http_get(url: str, timeout: int = 10, headers: Optional[Dict[str, str]] = None) -> Tuple[int, bytes]:
    req = urllib.request.Request(url, headers={"User-Agent": "quant-hfthnu-admin/1.0", **(headers or {})})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, r.read()
    except urllib.error.HTTPError as exc:
        return exc.code, exc.read() if hasattr(exc, "read") else b""


def cert_days_left(host: str, now: datetime, timeout: int = 10) -> int:
    ctx = ssl.create_default_context()
    with socket.create_connection((host, 443), timeout=timeout) as sock:
        with ctx.wrap_socket(sock, server_hostname=host) as tls:
            cert = tls.getpeercert()
    end = datetime.strptime(cert["notAfter"], "%b %d %H:%M:%S %Y %Z").replace(tzinfo=timezone.utc)
    return (end - now).days


def last_lines(path: Path, n: int = 40) -> List[str]:
    with open(path, "rb") as fh:
        fh.seek(0, os.SEEK_END)
        size = fh.tell()
        fh.seek(max(0, size - 64 * 1024))
        text = fh.read().decode("utf-8", "replace").replace("\r", "\n")
    return [l for l in text.splitlines() if l.strip()][-n:]


def library_sync(path: Path, now: datetime) -> Dict[str, Any]:
    lines = last_lines(path)
    summary = next((l for l in reversed(lines) if "library files:" in l), None)
    errors = [l for l in lines if re.search(r"Traceback|Error|error:|missing or different|refus", l)]
    age_h = (now.timestamp() - path.stat().st_mtime) / 3600
    after_summary = errors and (not summary or lines.index(errors[-1]) > lines.index(summary))
    return {"summary": summary, "age_hours": round(age_h, 1), "error": errors[-1] if after_summary else None}


def confirm_failures(cfg: Dict[str, str]) -> int:
    out = subprocess.run(["journalctl", "-u", cfg["SUBSCRIBE_UNIT"], "--since", "24 hours ago", "--no-pager", "-o", "cat"],
                         capture_output=True, text=True, timeout=30)
    if out.returncode != 0 or "No journal files" in out.stderr or "insufficient permissions" in out.stderr:
        raise PermissionError("journalctl: " + (out.stderr.strip().splitlines() or ["没有权限"])[-1])
    return sum(1 for l in out.stdout.splitlines() if "confirm mail failed" in l)


def github_info(cfg: Dict[str, str]) -> Dict[str, Any]:
    repo = cfg["GITHUB_REPO"]
    code, body = http_get(f"https://api.github.com/repos/{repo}", timeout=15, headers={"Accept": "application/vnd.github+json"})
    if code != 200:
        raise RuntimeError(f"GitHub API {code}")
    info = json.loads(body)
    code, body = http_get(f"https://api.github.com/repos/{repo}/actions/runs?per_page=40", timeout=15,
                          headers={"Accept": "application/vnd.github+json"})
    runs = json.loads(body).get("workflow_runs", []) if code == 200 else []
    latest: Dict[str, Dict] = {}
    for r in runs:
        name = r.get("name") or r.get("path", "")
        if name not in latest:
            latest[name] = {"name": name, "status": r.get("status"), "conclusion": r.get("conclusion"),
                            "at": r.get("updated_at") or r.get("created_at"), "url": r.get("html_url"),
                            "event": r.get("event")}
    return {"stars": info.get("stargazers_count"), "forks": info.get("forks_count"),
            "watchers": info.get("subscribers_count"), "open_issues": info.get("open_issues_count"),
            "workflows": sorted(latest.values(), key=lambda r: r["at"] or "", reverse=True)}


def collect_ops(cfg: Dict[str, str], state: Dict, now: datetime) -> Dict[str, Any]:
    ops: Dict[str, Any] = {}
    errors: Dict[str, str] = {}

    def attempt(key: str, fn: Callable[[], Any]) -> None:
        try:
            ops[key] = fn()
        except Exception as exc:
            errors[key] = f"{type(exc).__name__}: {exc}"[:300]

    def site_stats():
        data = read_json(Path(cfg["SITE_STATS_JSON"]), None)
        if data is None:
            raise FileNotFoundError(cfg["SITE_STATS_JSON"])
        t = parse_time(data.get("updated_at"))
        return {"age_minutes": round((now - t).total_seconds() / 60) if t else None, "total": data.get("total"),
                "since": data.get("since"), "agents_top": data.get("agents_top")}

    def disk():
        u = shutil.disk_usage(cfg["DISK_PATH"])
        return {"total_gb": round(u.total / 2**30, 1), "free_gb": round(u.free / 2**30, 1), "used_pct": pct(u.used, u.total)}

    def certs():
        return {h: cert_days_left(h, now) for h in cfg["CERT_HOSTS"].split(",") if h.strip()}

    def subscribe_health():
        code, _ = http_get(cfg["SUBSCRIBE_HEALTH"], timeout=5)
        return {"http": code}

    def agent_health():
        code, body = http_get(cfg["AGENT_HEALTH"], timeout=5)
        try:
            return {"http": code, **json.loads(body)}
        except ValueError:
            return {"http": code}

    attempt("site_stats", site_stats)
    attempt("disk", disk)
    attempt("certs", certs)
    attempt("library_sync", lambda: library_sync(Path(cfg["SYNC_LOG"]), now))
    attempt("subscribe_service", subscribe_health)
    attempt("confirm_failures_24h", lambda: confirm_failures(cfg))
    attempt("agent_service", agent_health)
    attempt("accounts", lambda: update_accounts(cfg, state, now))
    attempt("load", lambda: update_load(cfg, state, now))
    attempt("singapore", lambda: account_call(cfg, cfg["ACCOUNT_STATS_URL"]))
    if ops.get("load"):
        attempt("alerts", lambda: send_alerts(cfg, state, ops["load"], now))

    gh_at = parse_time(state.get("github_at"))
    if not gh_at or now - gh_at >= timedelta(minutes=int(cfg["GITHUB_EVERY_MINUTES"])) or "github" not in state:
        try:
            state["github"] = github_info(cfg)
            state["github_at"] = iso(now)
            state.pop("github_error", None)
        except Exception as exc:
            state["github_error"] = f"{type(exc).__name__}: {exc}"[:300]
            state["github_at"] = iso(now)  # do not hammer the API: try again next period
    if state.get("github"):
        ops["github"] = dict(state["github"], at=state.get("github_at"))
    if state.get("github_error"):
        errors["github"] = state["github_error"]
    ops["errors"] = errors
    return ops


# ---------------------------------------------------------------- server load (12-30)

LOAD_KEEP_MINUTES = 24 * 60
NOT_ENOUGH = "worker_connections are not enough"
WEB_PORTS = (80, 443)
ERROR_LOG_TIME = re.compile(r"^(\d{4}/\d{2}/\d{2} \d{2}:\d{2}:\d{2}) ")


def minute_key(dt: datetime) -> str:
    """'2026-12-30T05:18Z': the UTC minute, the key of state["load_minutes"]."""
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%MZ")


def _minute(state: Dict, key: str) -> Dict[str, Any]:
    return state.setdefault("load_minutes", {}).setdefault(key, {})


def count_status_minutes(state: Dict, lines: Iterable[str], now: datetime) -> None:
    """Every request of the new access-log lines, by the minute: all, 5xx, 504 (an upstream too slow) and 499
    (the reader gave up waiting). Only the last 24 hours are kept."""
    oldest = minute_key(now - timedelta(minutes=LOAD_KEEP_MINUTES))
    for line in lines:
        m = ss.LOG_RE.match(line)
        if not m:
            continue
        try:
            when = datetime.strptime(m.group(2), "%d/%b/%Y:%H:%M:%S %z")
        except ValueError:
            continue
        key = minute_key(when)
        if key < oldest:
            continue
        row, status = _minute(state, key), int(m.group(4))
        row["requests"] = row.get("requests", 0) + 1
        for name, hit in (("s5xx", status >= 500), ("s504", status == 504), ("s499", status == 499),
                          ("probe", is_probe(m.group(3), m.group(5)))):
            if hit:
                row[name] = row.get(name, 0) + 1


# Requests that only someone testing the site's defences sends (2027-01-01: an outside permission probe).
# Counted whatever the answer was: every one of that day's was refused, and the platform still wants to know.
PROBE_PATH = re.compile(r"\.\./|%2e%2e|%252e|/etc/passwd|/\.git/|/\.env\b|/\.ssh/|/wp-login|/phpmyadmin", re.I)
PROBE_ADMIN = re.compile(r"^\S+ /account/api/admin/")
PROBE_ALERT_PER_HOUR = 10   # the internet's everyday scanners ask for /.git/config a few times a day


def is_probe(request: str, user_agent: str) -> bool:
    """request is the log's "GET /path HTTP/2.0". A browser opening the admin page is the platform itself."""
    if PROBE_PATH.search(request):
        return True
    return bool(PROBE_ADMIN.match(request)) and not user_agent.startswith("Mozilla/")


def read_loadavg(proc: Path) -> List[float]:
    return [float(x) for x in (proc / "loadavg").read_text().split()[:3]]


def read_meminfo(proc: Path) -> Dict[str, int]:
    values = {}
    for line in (proc / "meminfo").read_text().splitlines():
        name, _, rest = line.partition(":")
        if name in ("MemTotal", "MemAvailable"):
            values[name] = int(rest.split()[0]) // 1024
    return {"total_mb": values.get("MemTotal", 0), "available_mb": values.get("MemAvailable", 0)}


def count_web_connections(proc: Path) -> int:
    """Open connections on the site's ports (80, 443), from /proc/net/tcp and tcp6: the readers' side of what
    nginx holds. Its connections on to other servers are not counted, so nginx's own count is somewhat higher."""
    n = 0
    for name in ("tcp", "tcp6"):
        try:
            rows = (proc / "net" / name).read_text().splitlines()[1:]
        except FileNotFoundError:
            continue
        for row in rows:
            f = row.split()
            if len(f) > 3 and f[3] == "01" and int(f[1].rsplit(":", 1)[1], 16) in WEB_PORTS:
                n += 1
    return n


def default_iface(proc: Path) -> Optional[str]:
    """The interface of the default route (destination 00000000 in /proc/net/route)."""
    try:
        for row in (proc / "net" / "route").read_text().splitlines()[1:]:
            f = row.split()
            if len(f) > 1 and f[1] == "00000000":
                return f[0]
    except OSError:
        return None
    return None


def read_tx_bytes(proc: Path, iface: str) -> Optional[int]:
    """Bytes sent so far on the interface, from /proc/net/dev; None when it is not there."""
    for row in (proc / "net" / "dev").read_text().splitlines()[2:]:
        name, _, rest = row.partition(":")
        if name.strip() == iface:
            f = rest.split()
            return int(f[8]) if len(f) > 8 else None
    return None


def bandwidth_limit(cfg: Dict[str, str]) -> Optional[float]:
    try:
        n = float(str(cfg.get("BANDWIDTH_MBPS") or "").strip())
    except ValueError:
        return None
    return n if n > 0 else None


def sample_bandwidth(cfg: Dict[str, str], state: Dict, now: datetime) -> Optional[float]:
    """Outgoing Mbit/s since the last run (a minute ago), written into this minute's row; None for the first
    run, after a gap of more than 5 minutes, or when the counter went back (a restart)."""
    proc = Path(cfg["PROC_DIR"])
    iface = cfg.get("NET_IFACE") or default_iface(proc)
    if not iface:
        raise LookupError("找不到默认网卡")
    tx = read_tx_bytes(proc, iface)
    if tx is None:
        raise LookupError("/proc/net/dev 里没有 " + iface)
    last = state.get("net_last") or {}
    state["net_last"] = {"at": iso(now), "tx": tx, "iface": iface}
    then = parse_time(last.get("at"))
    if not then or last.get("iface") != iface or tx < last.get("tx", 0):
        return None
    seconds = (now - then).total_seconds()
    if seconds <= 0 or seconds > 300:
        return None
    mbps = round((tx - last["tx"]) * 8 / seconds / 1e6, 2)
    _minute(state, minute_key(now))["mbps"] = mbps
    return mbps


def nginx_capacity(conf: Path, cpus: int) -> Optional[Dict[str, int]]:
    """worker_processes x worker_connections from nginx.conf; None when it cannot be read."""
    try:
        text = re.sub(r"#.*", "", conf.read_text(encoding="utf-8", errors="replace"))
    except OSError:
        return None
    wc = re.search(r"\bworker_connections\s+(\d+)\s*;", text)
    wp = re.search(r"\bworker_processes\s+(\w+)\s*;", text)
    per = int(wc.group(1)) if wc else 512  # nginx's own default
    workers = cpus if not wp or wp.group(1) == "auto" else int(wp.group(1)) if wp.group(1).isdigit() else 1
    return {"worker_connections": per, "workers": workers, "limit": per * workers}


def count_error_log(state: Dict, cfg: Dict[str, str], now: datetime) -> None:
    """The "worker_connections are not enough" alerts of the new error-log lines, by the minute. The log's times
    are the server's local time."""
    path = Path(cfg["NGINX_ERROR_LOG"])
    lines, state["error_log_cursor"] = ss.read_new_lines(path, state.get("error_log_cursor", {}))
    if not path.exists():
        raise FileNotFoundError(str(path))
    oldest = minute_key(now - timedelta(minutes=LOAD_KEEP_MINUTES))
    for line in lines:
        if NOT_ENOUGH not in line:
            continue
        m = ERROR_LOG_TIME.match(line)
        if not m:
            continue
        key = minute_key(datetime.strptime(m.group(1), "%Y/%m/%d %H:%M:%S").astimezone())
        if key >= oldest:
            row = _minute(state, key)
            row["not_enough"] = row.get("not_enough", 0) + 1


def update_load(cfg: Dict[str, str], state: Dict, now: datetime) -> Dict[str, Any]:
    """This server's load now, and its last 24 hours in five-minute steps."""
    proc = Path(cfg["PROC_DIR"])
    cpus = os.cpu_count() or 1
    load, mem, conn = read_loadavg(proc), read_meminfo(proc), count_web_connections(proc)
    row = _minute(state, minute_key(now))
    row.update(conn=conn, load1=load[0])
    errors: Dict[str, str] = {}
    try:
        count_error_log(state, cfg, now)
    except Exception as exc:
        errors["error_log"] = f"{type(exc).__name__}: {exc}"[:200]
    mbps = None
    try:
        mbps = sample_bandwidth(cfg, state, now)
    except Exception as exc:
        errors["bandwidth"] = f"{type(exc).__name__}: {exc}"[:200]
    minutes = state.get("load_minutes", {})
    oldest = minute_key(now - timedelta(minutes=LOAD_KEEP_MINUTES))
    for k in [k for k in minutes if k < oldest]:
        del minutes[k]

    def total(since: timedelta, name: str) -> int:
        start = minute_key(now - since)
        return sum(v.get(name, 0) for k, v in minutes.items() if k > start)

    series = []
    end = now.astimezone(timezone.utc).replace(second=0, microsecond=0)
    for i in range(LOAD_KEEP_MINUTES // 5 - 1, -1, -1):
        stop = end - timedelta(minutes=5 * i)
        keys = [minute_key(stop - timedelta(minutes=j)) for j in range(5)]
        rows = [minutes[k] for k in keys if k in minutes]
        conns = [r["conn"] for r in rows if "conn" in r]
        series.append({"at": iso(stop), "conn": max(conns) if conns else None,
                       "load": max((r["load1"] for r in rows if "load1" in r), default=None),
                       "mbps": max((r["mbps"] for r in rows if "mbps" in r), default=None),
                       **{name: sum(r.get(name, 0) for r in rows) for name in ("requests", "s5xx", "s504", "s499", "not_enough")}})
    out = {"cpus": cpus, "load": load, "mem": mem, "connections": conn, "capacity": nginx_capacity(Path(cfg["NGINX_CONF"]), cpus),
           "last5": {name: total(timedelta(minutes=5), name) for name in ("requests", "s5xx", "s504", "s499", "not_enough", "probe")},
           "last60": {name: total(timedelta(minutes=60), name) for name in ("requests", "s5xx", "s504", "s499", "not_enough", "probe")},
           "series": series,
           "bandwidth": {"iface": (state.get("net_last") or {}).get("iface"), "mbps": mbps, "limit": bandwidth_limit(cfg),
                         "peak60": max((v["mbps"] for k, v in minutes.items() if "mbps" in v and k > minute_key(now - timedelta(minutes=60))), default=None)}}
    if errors:
        out["errors"] = errors
    return out


def dashboard_key(cfg: Dict[str, str]) -> str:
    try:
        return Path(cfg.get("DASHBOARD_KEY_FILE", "")).read_text(encoding="utf-8").strip()
    except OSError:
        return ""


def account_call(cfg: Dict[str, str], url: str, body: Optional[Dict] = None, timeout: int = 10) -> Dict[str, Any]:
    """A call to the account service with the dashboard key; LookupError without one."""
    key = dashboard_key(cfg)
    if len(key) < 32:
        raise LookupError("没有看板钥匙（" + cfg.get("DASHBOARD_KEY_FILE", "") + "）")
    headers = {"X-Dashboard-Key": key, "Accept": "application/json", "User-Agent": "iqf-admin"}
    data = None
    if body is not None:
        data, headers["Content-Type"] = json.dumps(body).encode(), "application/json"
    req = urllib.request.Request(url, data=data, headers=headers, method="POST" if data else "GET")
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read(2 * 1024 * 1024) or b"{}")


# Each kind is told at most once an hour (the account service checks too).
GZ_ALERTS_EVERY = timedelta(hours=1)


def gz_alerts(load: Dict[str, Any]) -> List[Dict[str, Any]]:
    """What is wrong enough with this server to tell the Feishu group."""
    out = []
    cap = (load.get("capacity") or {}).get("limit")
    if cap and load["connections"] >= 0.7 * cap:
        out.append({"kind": "gz_connections", "value": load["connections"], "limit": cap})
    if load["last5"]["not_enough"]:
        out.append({"kind": "gz_not_enough", "value": load["last5"]["not_enough"], "window": 5})
    if load["last5"]["s5xx"] > 30:
        out.append({"kind": "gz_5xx", "value": load["last5"]["s5xx"], "window": 5})
    if load["load"][0] > 2 * load["cpus"]:
        out.append({"kind": "gz_load", "value": load["load"][0], "limit": load["cpus"]})
    if load["last60"].get("probe", 0) >= PROBE_ALERT_PER_HOUR:
        out.append({"kind": "gz_probe", "value": load["last60"]["probe"], "window": 60})
    bw = load.get("bandwidth") or {}
    if bw.get("limit") and bw.get("mbps") is not None and bw["mbps"] >= 0.9 * bw["limit"]:
        out.append({"kind": "gz_bandwidth", "value": bw["mbps"], "limit": bw["limit"]})
    return out


def send_alerts(cfg: Dict[str, str], state: Dict, load: Dict[str, Any], now: datetime) -> List[str]:
    """Passes this server's alerts to the account service, which tells the group. The kinds sent."""
    if cfg.get("ALERTS", "1") == "0" or len(dashboard_key(cfg)) < 32:
        return []
    sent_at = state.setdefault("alerts_at", {})
    out = []
    for alert in gz_alerts(load):
        last = parse_time(sent_at.get(alert["kind"]))
        if last and now - last < GZ_ALERTS_EVERY:
            continue
        account_call(cfg, cfg["ACCOUNT_ALERT_URL"], alert)
        sent_at[alert["kind"]] = iso(now)
        out.append(alert["kind"])
    return out


# ---------------------------------------------------------------- accounts


def update_accounts(cfg: Dict[str, str], state: Dict, now: datetime) -> Dict[str, Any]:
    """The number of accounts (site sign-in, 12-29), asked every ACCOUNT_EVERY_MINUTES, and the new ones
    today and in the last 7 and 30 days. The number of each Beijing day is kept in state["accounts_days"]
    (day -> the last count seen that day): new accounts = now minus the count at the end of the day before
    the period, unknown (None) until the dashboard has a count from that day."""
    today = now.astimezone(BEIJING).date()
    days = state.setdefault("accounts_days", {})
    last = state.get("accounts_last") or {}
    at = parse_time(last.get("at"))
    if not at or now - at >= timedelta(minutes=int(cfg["ACCOUNT_EVERY_MINUTES"])):
        code, body = http_get(cfg["ACCOUNT_COUNT"], timeout=8)
        n = None
        if code == 200:
            try:
                n = int(json.loads(body)["accounts"])
            except (ValueError, KeyError, TypeError):
                pass
        last = {"at": iso(now), "http": code, "accounts": n}
        state["accounts_last"] = last
        if n is not None:
            days[today.isoformat()] = n
            state.setdefault("accounts_since", today.isoformat())
    oldest = (today - timedelta(days=int(cfg["KEEP_DAYS"]))).isoformat()
    for d in [d for d in days if d < oldest]:
        del days[d]
    current = last.get("accounts")
    if current is None and days:  # the service did not answer this time: the last count we have
        current = days[max(days)]

    def new_since(n: int) -> Optional[int]:
        base = days.get((today - timedelta(days=n)).isoformat())
        return None if current is None or base is None else current - base

    return {"http": last.get("http"), "at": last.get("at"), "accounts": current,
            "new": {"today": new_since(1), "7d": new_since(7), "30d": new_since(30)},
            "since": state.get("accounts_since")}


# ---------------------------------------------------------------- status lights


def lights(snap: Dict[str, Any], now: datetime) -> List[Dict[str, str]]:
    out: List[Dict[str, str]] = []
    ops = snap.get("ops", {}) or {}
    errs = ops.get("errors", {})

    def add(key: str, label: str, level: str, text: str) -> None:
        out.append({"key": key, "label": label, "level": level, "text": text})

    sub = ops.get("subscribe_service")
    fails = ops.get("confirm_failures_24h")
    if sub is None:
        add("subscribe", "订阅服务", "unknown", "查不到：" + errs.get("subscribe_service", ""))
    elif sub.get("http") != 200:
        add("subscribe", "订阅服务", "bad", f"服务没有正常回应（HTTP {sub.get('http')}），订阅和周报链接可能打不开")
    elif fails:
        add("subscribe", "订阅服务", "bad", f"近 24 小时有 {fails} 封确认信没发出去")
    else:
        add("subscribe", "订阅服务", "ok", "在线；近 24 小时确认信没有发送失败" if fails is not None else "在线（发信失败记录查不到）")

    ls = ops.get("library_sync")
    if ls is None:
        add("library", "研报库同步", "unknown", "查不到：" + errs.get("library_sync", ""))
    elif ls.get("error"):
        add("library", "研报库同步", "bad", ls["error"][:120])
    elif ls.get("age_hours", 0) > 26:
        add("library", "研报库同步", "warn", f"{ls['age_hours']:.0f} 小时没有同步了（每天 4:30 跑一次）")
    else:
        add("library", "研报库同步", "ok", (ls.get("summary") or "").split(" -> ")[0][-60:] or "正常")

    wf = (ops.get("github") or {}).get("workflows") or []
    failed = [w for w in wf if w.get("conclusion") in ("failure", "timed_out", "startup_failure")]
    if not wf:
        add("updates", "数据更新与部署", "unknown", "查不到 GitHub Actions：" + errs.get("github", ""))
    elif failed:
        add("updates", "数据更新与部署", "bad", "最近一次失败：" + "、".join(w["name"] for w in failed[:3]))
    else:
        add("updates", "数据更新与部署", "ok", "最近几次都成功")

    acc = ops.get("accounts")
    if acc is None:
        add("accounts", "登录与注册", "unknown", "查不到：" + errs.get("accounts", ""))
    elif acc.get("http") != 200:
        add("accounts", "登录与注册", "bad", f"账号服务没有正常回应（HTTP {acc.get('http')}），读者可能登录不了、注册不了")
    else:
        add("accounts", "登录与注册", "ok", f"账号服务在线；共 {acc['accounts']} 个账号")

    certs = ops.get("certs")
    if not certs:
        add("cert", "网站证书", "unknown", "查不到：" + (errs.get("certs") or "没有配置 CERT_HOSTS"))
    else:
        worst = min(certs.items(), key=lambda kv: kv[1])
        level = "bad" if worst[1] < 7 else "warn" if worst[1] < 14 else "ok"
        add("cert", "网站证书", level, f"{worst[0]} 还有 {worst[1]} 天到期")

    disk = ops.get("disk")
    if disk is None:
        add("disk", "磁盘", "unknown", "查不到")
    else:
        level = "bad" if disk["used_pct"] >= 95 else "warn" if disk["used_pct"] >= 85 else "ok"
        add("disk", "磁盘", level, f"剩 {disk['free_gb']} GB（已用 {disk['used_pct']}%）")

    sg = ops.get("singapore")
    codes = (sg or {}).get("mail")
    mail = (snap.get("subscribe") or {}).get("mail_today")
    if mail:
        # one Feishu mailbox sends the digest's confirmations and the sign-in codes: their recipients add up
        both = mail["recipients"] + (codes["recipients"] if codes else 0)
        level = "bad" if both >= mail["limit"] else "warn" if both >= 0.8 * mail["limit"] else "ok"
        parts = f"订阅确认信 {mail['recipients']} 个" + (f"、验证码 {codes['recipients']} 个" if codes else "（验证码的查不到）")
        add("mail", "今天的发信量", level, f"已发给 {both} 个收件人（{parts}），飞书每天上限 {mail['limit']} 个外部收件人")

    if codes is None:
        add("codes", "验证码额度", "unknown", "查不到：" + errs.get("singapore", ""))
    else:
        hours = codes.get("hours") or []
        limited = sum(n for h in hours[-1:] for k, n in (h.get("limited") or {}).items() if k != "mail_busy")
        resets = parse_time(codes.get("resets_at"))
        when = f"，北京时间 {resets.astimezone(BEIJING):%H:%M} 清零" if resets else ""
        page = (codes.get("logto_page") or {}).get("n") or 0
        text = f"今天已发给 {codes['recipients']} 个邮箱" + (f"（其中 Logto 登录页 {page} 个）" if page else "") + f"，上限 {codes['limit']}{when}"
        if codes.get("mailer", {}).get("suspect"):
            add("codes", "验证码额度", "bad", "验证码邮件疑似发不出去（接连几个邮箱都没发成）；" + text)
        elif codes["recipients"] >= codes["limit"]:
            add("codes", "验证码额度", "bad", "今天发满了，新读者要等清零后才能注册；" + text)
        elif codes["recipients"] >= 0.8 * codes["limit"] or limited >= 50:
            add("codes", "验证码额度", "warn", text + (f"；这一小时 {limited} 次被限额挡住" if limited else ""))
        else:
            add("codes", "验证码额度", "ok", text + (f"；这一小时 {limited} 次被限额挡住" if limited else ""))

    load = ops.get("load")
    if load is None:
        add("load", "服务器负载", "unknown", "查不到：" + errs.get("load", ""))
    else:
        cap = (load.get("capacity") or {}).get("limit")
        share = load["connections"] / cap if cap else 0
        cpus = load["cpus"]
        bw = load.get("bandwidth") or {}
        bw_share = bw["mbps"] / bw["limit"] if bw.get("limit") and bw.get("mbps") is not None else 0
        probes = load["last60"].get("probe", 0)
        bad = load["last5"]["not_enough"] or share >= 0.9 or load["last5"]["s5xx"] > 30 or bw_share >= 0.9 or probes >= PROBE_ALERT_PER_HOUR
        warn = share >= 0.7 or load["load"][0] > 2 * cpus or load["last60"]["not_enough"] or load["last5"]["s5xx"] > 5 or bw_share >= 0.7
        text = f"广州：连接 {load['connections']}" + (f"/{cap}" if cap else "") + f"，负载 {load['load'][0]:g}（{cpus} 核）"
        if bw.get("mbps") is not None:
            text += f"，出网 {bw['mbps']:g} Mbit/s" + (f"/{bw['limit']:g}" if bw.get("limit") else "")
        if load["last60"]["not_enough"]:
            text += f"，近 1 小时「连接数不够」{load['last60']['not_enough']} 次"
        if load["last5"]["s5xx"]:
            text += f"，近 5 分钟服务器错误 {load['last5']['s5xx']} 次"
        if probes:
            text += f"，近 1 小时可疑试探 {probes} 次"
        server = (sg or {}).get("server")
        if server:
            text += f"；新加坡：负载 {server['load'][0]:g}（{server['cpus']} 核）"
        add("load", "服务器负载", "bad" if bad else "warn" if warn else "ok", text)

    src = snap.get("sources", {})
    um = src.get("umami", {})
    if um.get("error"):
        add("umami", "访问统计", "bad" if not um.get("at") else "warn", "Umami 查询失败：" + um["error"][:100])
    st = ops.get("site_stats")
    if st and st.get("age_minutes") is not None and st["age_minutes"] > 10:
        add("site_stats", "首页统计", "warn", f"首页的在线数 {st['age_minutes']} 分钟没更新了")
    return out


# ---------------------------------------------------------------- one run


def run(cfg: Dict[str, str], now: Optional[datetime] = None, force_umami: bool = False) -> Dict[str, Any]:
    now = now or now_utc()
    data_dir = Path(cfg["DATA_DIR"])
    state_path, snap_path, umami_path = data_dir / "state.json", data_dir / "snapshot.json", data_dir / "umami.json"
    state = read_json(state_path, {})
    previous = read_json(snap_path, {})
    sources: Dict[str, Dict[str, Any]] = dict(previous.get("sources", {}))
    snap: Dict[str, Any] = {"version": SNAPSHOT_VERSION, "generated_at": iso(now),
                            "site_url": cfg["SITE_URL"], "umami_url": cfg["UMAMI_URL"], "website_id": cfg["WEBSITE_ID"],
                            "demo": cfg.get("DEMO") == "1"}

    def source(name: str, fn: Callable[[], Any], keep: bool = True) -> Any:
        try:
            value = fn()
            sources[name] = {"at": iso(now), "error": None}
            return value
        except Exception as exc:
            msg = (str(exc) if isinstance(exc, LookupError) else f"{type(exc).__name__}: {exc}")[:400]
            sources[name] = {"at": (sources.get(name) or {}).get("at"), "error": msg, "failed_at": iso(now)}
            return previous.get(name) if keep else None

    # Umami: the heavy part every UMAMI_EVERY_MINUTES, the last 30 minutes every run
    umami = read_json(umami_path, None)
    um_at = parse_time((sources.get("umami") or {}).get("at"))
    due = force_umami or umami is None or not um_at or now - um_at >= timedelta(minutes=int(cfg["UMAMI_EVERY_MINUTES"]))
    if due:
        def fetch():
            q = umami_sql(cfg["WEBSITE_ID"], int(cfg["UMAMI_DAYS"]))
            rows = (run_psql(cfg, q["events"], 120), run_psql(cfg, q["sessions"]), run_psql(cfg, q["event_data"]))
            result = analyse_umami(*rows, now, int(cfg["UMAMI_DAYS"]))
            result["real"] = analyse_real(*rows, now, int(cfg["UMAMI_DAYS"]))
            try:
                identities = run_psql(cfg, q["identities"])
            except Exception:
                identities = []  # an older Umami without session.distinct_id
            result["account_trails"] = account_trails(rows[0], identities, now)
            content = read_json(data_dir / "page-content.json", {}) or {}
            with_content(result, content)
            with_content(result["real"], content)
            totals = run_psql(cfg, q["totals"])
            result["all_time"] = {"visitors": int(totals[0]["visitors"]), "since": totals[0]["since"]} if totals else None
            write_private(umami_path, result)
            return result
        fresh = source("umami", fetch, keep=False)
        umami = fresh if fresh is not None else umami
    snap["visitors"] = umami
    snap["realtime"] = source("realtime", lambda: realtime_both(run_psql(cfg, realtime_sql(cfg["WEBSITE_ID"])), now))
    snap["ai"] = source("ai", lambda: update_crawlers(cfg, state, now))
    snap["subscribe"] = source("subscribe", lambda: collect_subscribe(cfg, now))
    snap["agent"] = source("agent", lambda: collect_agent(cfg, now))
    snap["ops"] = collect_ops(cfg, state, now)
    snap["sources"] = sources
    snap["lights"] = lights(snap, now)

    write_private(state_path, state)
    write_private(snap_path, snap)
    return snap


def main(argv: Optional[List[str]] = None) -> int:
    p = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    p.add_argument("--config", default=str(HOME / "admin-dash" / "config.env"))
    p.add_argument("--full", action="store_true", help="query Umami now, whatever the time since the last query")
    p.add_argument("--check", action="store_true", help="run once and print which sources worked")
    args = p.parse_args(argv)
    cfg = load_config(args.config)
    snap = run(cfg, force_umami=args.full or args.check)
    if args.check:
        for name, s in sorted(snap["sources"].items()):
            print(f"{name:10s} {'OK' if not s.get('error') else '失败'}  {s.get('error') or ''}")
        for k, v in (snap["ops"].get("errors") or {}).items():
            print(f"ops.{k:16s} 失败  {v}")
        for light in snap["lights"]:
            print(f"[{light['level']:7s}] {light['label']}：{light['text']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
