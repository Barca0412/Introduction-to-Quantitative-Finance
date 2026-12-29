#!/usr/bin/env python3
"""Synthetic data for trying the admin dashboard locally: nothing here is real.

Writes into one folder:
- umami.sql       an Umami-shaped schema (only the tables and columns collect.py reads) and made-up
                  visits, to load into a throwaway PostgreSQL;
- subscribers.db  a subscription database with made-up readers (example addresses);
- access.log      nginx lines from AI agents, search engines and people;
- sync.log, site-stats.json, config.env  for the operations page;
- agent-usage/, agent-state/, agent-report.json  made-up MCP calls under made-up accounts, turned
                  into the Agent report by agent/usage.mjs (needs node), for the Agent page.

    python3 demo_data.py /tmp/admin-demo --psql "psql -h /tmp -p 55432 -U postgres -d umami --csv -v ON_ERROR_STOP=1"

Then `python3 collect.py --config /tmp/admin-demo/config.env --check`. Pages built from this data say
"合成数据" (the snapshot carries `demo: true`).
"""
from __future__ import annotations

import argparse
import json
import random
import shutil
import sqlite3
import subprocess
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

SCHEMA = """
DROP TABLE IF EXISTS event_data, website_event, session CASCADE;
CREATE TABLE session (session_id uuid PRIMARY KEY, website_id uuid NOT NULL, browser varchar(20), os varchar(20),
  device varchar(20), screen varchar(11), language varchar(35), country char(2), region varchar(20),
  city varchar(50), distinct_id varchar(50), created_at timestamptz DEFAULT now());
CREATE TABLE website_event (event_id uuid PRIMARY KEY, website_id uuid NOT NULL, session_id uuid NOT NULL,
  visit_id uuid NOT NULL, created_at timestamptz DEFAULT now(), url_path varchar(500) NOT NULL,
  url_query varchar(500), utm_source varchar(255), utm_medium varchar(255), utm_campaign varchar(255),
  utm_content varchar(255), utm_term varchar(255), referrer_path varchar(500), referrer_query varchar(500),
  referrer_domain varchar(500), page_title varchar(500), event_type integer NOT NULL DEFAULT 1,
  event_name varchar(50), tag varchar(50), hostname varchar(100));
CREATE TABLE event_data (event_data_id uuid PRIMARY KEY, website_id uuid NOT NULL, website_event_id uuid NOT NULL,
  data_key varchar(500) NOT NULL, string_value varchar(500), number_value decimal(19,4), date_value timestamptz,
  data_type integer NOT NULL, created_at timestamptz DEFAULT now());
"""

WEBSITE = "ed0af5b9-1111-4553-a42e-54cc0ddaeeca"
PAGES = [
    ("/", "AI+金融开放平台", 30),
    ("/research/", "研究", 4),
    ("/arxiv/", "AI × 金融论文雷达", 18),
    ("/arxiv/papers", "全部论文 | 论文雷达", 8),
    ("/arxiv/paper/2412.01234", "用大模型做因子挖掘的新方法", 6),
    ("/arxiv/paper/2412.04567", "高频交易中的强化学习执行", 5),
    ("/arxiv/read", "arXiv 阅读器", 3),
    ("/arxiv/trends", "研究趋势", 3),
    ("/library/papers", "金融经济期刊与工作论文", 6),
    ("/library/paper/jf-2026-ai-analysts/", "AI 分析师的盈利预测", 3),
    ("/library/author/zhang-wei/", "张伟 | 期刊作者", 2),
    ("/library/conferences", "会议论文", 4),
    ("/paper/icaif-2025-llm-trading/", "大模型交易智能体评测", 2),
    ("/library/scholars", "学者名录", 2),
    ("/library/", "卖方投研报告", 14),
    ("/library/read", "华泰人工智能系列之10：宏观周期指标应用于随机森林选股", 7),
    ("/library/overseas", "海外机构研究", 2),
    ("/capital/", "融资与交易", 5),
    ("/industry/", "产业专题", 2),
    ("/news/", "每日资讯", 9),
    ("/weekly/", "周报", 3),
    ("/regulation/", "监管原文与时间线", 2),
    ("/events/", "会议征稿与竞赛", 2),
    ("/atlas/", "全景图", 3),
    ("/open/", "开源与数据", 2),
    ("/library/opensource", "开源项目", 3),
    ("/library/code", "基于鳄鱼线的指数择时及轮动策略 · 复现代码", 3),
    ("/tutorials/", "教程", 6),
    ("/resources/", "学习资源", 1),  # an old address: counts with 开源项目
    ("/agent/", "Agent 接入", 2),
    ("/about", "关于", 2),
    ("/en/", "AI + Finance Open Platform", 5),
    ("/en/arxiv/", "FinPaperRadar", 4),
    ("/en/arxiv/paper/2412.01234", "A new way to mine factors with LLMs", 2),
    ("/en/library/papers", "Finance & economics journals", 2),
    ("/en/capital/", "Deals & funding", 2),
    ("/en/news/", "Daily news", 1),
    ("/en/agent/", "Agents", 1),
    ("/old-campaign-page/", "一个看板还没归类的页面", 1),
]
REPORTS = ["资料/卖方金工研报/华泰人工智能/华泰证券-华泰人工智能系列之10：宏观周期指标应用于随机森林选股.pdf",
           "资料/卖方金工研报/券商研报合集/东兴证券/20180803-东兴证券-金融工程多因子系列：价值投资的逻辑~高质量+低估值.pdf",
           "资料/卖方金工研报/券商研报合集/海通证券/20130325-海通证券-因子模型的尾部相关性研究：选股因子研究系列（二）.pdf"]
CODES = ["资料/研报复现代码/择时/基于鳄鱼线的指数择时及轮动策略", "资料/研报复现代码/因子构建/形态识别"]
REFERRERS = [("", 40), ("www.google.com", 12), ("www.baidu.com", 10), ("mp.weixin.qq.com", 9), ("github.com", 8),
             ("chatgpt.com", 4), ("www.zhihu.com", 3), ("www.perplexity.ai", 2), ("weekly-mail", 4)]
PLACES = [("CN", "CN-HN", "Changsha", 18), ("CN", "CN-SH", "Shanghai", 14), ("CN", "CN-BJ", "Beijing", 10),
          ("CN", "CN-GD", "Shenzhen", 7), ("SG", "SG-01", "Singapore", 6), ("HK", "HK-HCW", "Hong Kong", 4),
          ("US", "US-CA", "San Jose", 3)]
DEVICES = [("desktop", "Mac OS", "chrome", "1440x900", "zh-CN", 30), ("laptop", "Windows 10", "edge-chromium", "1366x768", "zh-CN", 18),
           ("mobile", "iOS", "ios", "390x844", "zh-CN", 22), ("mobile", "Android OS", "chrome", "412x915", "zh-CN", 12),
           ("desktop", "Windows 10", "chrome", "1920x1080", "en-US", 6), ("tablet", "iOS", "ios", "820x1180", "zh-CN", 3)]


def pick(rng: random.Random, items):
    return rng.choices(items, weights=[x[-1] for x in items])[0]


def q(v) -> str:
    return "NULL" if v is None else "'" + str(v).replace("'", "''") + "'"


def umami_sql(rng: random.Random, now: datetime, days: int = 75) -> str:
    rows = [SCHEMA]
    sessions, events, data = [], [], []
    people = []  # returning visitors keep their session id for a while
    ids = {}  # session -> account id, for the readers who signed in (the site's umami.identify)
    for d in range(days, -1, -1):
        day = now - timedelta(days=d)
        n = int(25 + 15 * (days - d) / days + rng.randint(-6, 8))
        for _ in range(max(n, 3)):
            if people and rng.random() < 0.18:
                sid, created = rng.choice(people)
            else:
                sid = str(uuid.uuid4())
                created = day.replace(hour=rng.randint(0, 23), minute=rng.randint(0, 59))
                dev = pick(rng, DEVICES)
                place = pick(rng, PLACES)
                sessions.append((sid, dev[2], dev[1], dev[0], dev[3], dev[4], place[0], place[1], place[2], created))
                people.append((sid, created))
            start = day.replace(hour=rng.randint(7, 23), minute=rng.randint(0, 59), second=rng.randint(0, 59))
            if start > now:
                start = now - timedelta(minutes=rng.randint(1, 600))
            vid = str(uuid.uuid4())
            ref = pick(rng, REFERRERS)[0]
            utm = ("weekly-mail", "email", "2026-w50") if ref == "weekly-mail" else (None, None, None)
            ref = None if ref in ("", "weekly-mail") else ref
            t = start
            for k in range(rng.choice([1, 1, 1, 2, 2, 3, 4, 5, 7])):
                path, title, _w = pick(rng, PAGES)
                query = None
                if path == "/library/read":
                    f = rng.choice(REPORTS)
                    query = "f=" + f
                    title = f.rsplit("/", 1)[-1][:-4]
                elif path == "/library/code":
                    query = "d=" + rng.choice(CODES)
                eid = str(uuid.uuid4())
                events.append((eid, sid, vid, t, path, query, utm if k == 0 else (None, None, None), ref if k == 0 else None, title, 1, None))
                if rng.random() < 0.55:
                    for depth in (50, 90):
                        if rng.random() < 0.7:
                            events.append((str(uuid.uuid4()), sid, vid, t + timedelta(seconds=depth), path, query, (None,) * 3, None, title, 2, f"read-{depth}"))
                        else:
                            break
                if path == "/library/read" and rng.random() < 0.4:
                    e2 = str(uuid.uuid4())
                    events.append((e2, sid, vid, t + timedelta(seconds=20), path, query, (None,) * 3, None, title, 2, "pdf-open"))
                    data.append((e2, "file", query.rsplit("/", 1)[-1]))
                if path.startswith("/arxiv/paper") and rng.random() < 0.5:
                    e2 = str(uuid.uuid4())
                    events.append((e2, sid, vid, t + timedelta(seconds=40), path, None, (None,) * 3, None, title, 2, "outbound"))
                    data.append((e2, "host", rng.choice(["arxiv.org", "ssrn.com", "doi.org"])))
                # the site's PDF reader (readerTracking.mjs): arXiv papers load slower than reports on the site's server
                reader = None
                if path.startswith("/arxiv/paper/") and rng.random() < 0.4:
                    aid = path.rstrip("/").rsplit("/", 1)[-1]
                    reader = ("/arxiv/read", "id=" + aid, aid + ".pdf", "arxiv")
                elif path == "/library/read" and query and rng.random() < 0.6:
                    reader = (path, query, query.rsplit("/", 1)[-1], "site")
                if reader:
                    rpath, rquery, rfile, src = reader
                    rt = t + timedelta(seconds=25)
                    if rpath != path:
                        events.append((str(uuid.uuid4()), sid, vid, rt, rpath, rquery, (None,) * 3, None, "阅读论文", 1, None))

                    def rev(name, at, **props):
                        e3 = str(uuid.uuid4())
                        events.append((e3, sid, vid, at, rpath, rquery, (None,) * 3, None, title, 2, name))
                        for k, v in {"file": rfile, "from": src, **props}.items():
                            data.append((e3, k, str(v)))
                    slow = src == "arxiv" and rng.random() < 0.45
                    if slow and rng.random() < 0.4:
                        rev("reader-abandon", rt + timedelta(seconds=20), waited=rng.choice(["5-15s", "15-60s", ">60s"]))
                    else:
                        load = rng.choice(["5-15s", "15-60s", ">60s"]) if slow else rng.choice(["<2s", "<2s", "2-5s"])
                        n_pages, tag = rng.choice([11, 18, 24, 32, 45]), "%06x" % rng.randrange(1 << 24)
                        rev("reader-ready", rt + timedelta(seconds=8), pages=n_pages, load=load, view=tag)
                        at, steps = 1, []
                        for _ in range(rng.randint(2, 30)):
                            steps.append(f"{at}:{rng.choice([0, 1, 6, 14, 25, 48, 90])}")
                            at = min(n_pages, max(1, at + rng.choice([1, 1, 1, 1, 2, -1, -3])))
                        rev("reader-pages", rt + timedelta(seconds=280), view=tag, seq=1, trail=" ".join(steps),
                            secs=sum(int(s.split(":")[1]) for s in steps))
                        for k, mark in enumerate((25, 50, 75, 100)):
                            if rng.random() > 0.62:
                                break
                            rev("reader-progress", rt + timedelta(seconds=40 * (k + 1)), pct=mark)
                        for k, mark in enumerate(("30s", "2m", "5m", "10m")):
                            if rng.random() > 0.6:
                                break
                            rev("reader-time", rt + timedelta(seconds=35 + 60 * k), t=mark)
                        if rng.random() < 0.5:
                            rev("reader-exit", rt + timedelta(seconds=290), via=rng.choice(["back", "back", "source"]))
                if rng.random() < 0.08:
                    e2 = str(uuid.uuid4())
                    events.append((e2, sid, vid, t + timedelta(seconds=45), path, None, (None,) * 3, None, title, 2, "subscribe-shown"))
                    if rng.random() < 0.3:
                        events.append((str(uuid.uuid4()), sid, vid, t + timedelta(seconds=70), path, None, (None,) * 3, None, title, 2, "subscribe-submit"))
                        if rng.random() < 0.4:
                            events.append((str(uuid.uuid4()), sid, vid, t + timedelta(seconds=200), path, None, (None,) * 3, None, title, 2, "subscribe-confirmed-live"))
                if rng.random() < 0.07:  # the site's sign-in (auth.js, 12-30)
                    def lev(name, sec, **props):
                        e3 = str(uuid.uuid4())
                        events.append((e3, sid, vid, t + timedelta(seconds=sec), path, None, (None,) * 3, None, title, 2, name))
                        data.extend((e3, k, v) for k, v in props.items())
                    reason = rng.choice(["reports", "reports", "agent", "scholar", "header", "weekly", "wall"])
                    if reason == "wall":
                        lev("login-wall", 20, page=path)
                    else:
                        lev("login-shown", 20, why=reason)
                    if rng.random() < 0.45:
                        lev("login-code", 40, why=reason)
                        if rng.random() < 0.15:
                            lev("login-error", 70, step="verify", error="wrongCode")
                        if rng.random() < 0.8:
                            new = rng.random() < 0.6
                            lev("login-verified", 90, who="new" if new else "returning", why=reason)
                            ids.setdefault(sid, f"user_demo_{len(ids) + 1}")
                            if new:
                                lev("signup-done", 92, why=reason)
                                if rng.random() < 0.7:
                                    lev("onboarding-done", 160, purposes=str(rng.randint(1, 3)), weekly="yes")
                    elif rng.random() < 0.5:
                        lev("login-close", 35, why=reason)
                if rng.random() < 0.12:  # the other features (analytics.js, 12-30)
                    def fev(name, sec, **props):
                        e4 = str(uuid.uuid4())
                        events.append((e4, sid, vid, t + timedelta(seconds=sec), path, None, (None,) * 3, None, title, 2, name))
                        data.extend((e4, k, v) for k, v in props.items())
                    kind = rng.choice(["search", "search", "search", "download", "paper", "filter", "change", "switch", "error", "request"])
                    if kind == "search":
                        area, words = rng.choice([("arxiv/papers", ["LLM 因子", "强化学习 组合", "transformer", "期权定价", "高频"]),
                                                  ("library/scholars", ["清华", "Bryan Kelly", "王", "机器学习"]),
                                                  ("library/reports", ["华泰 金工", "因子择时", "ChatGPT", "大模型 选股"]),
                                                  ("arxiv/semantic", ["用新闻文本预测收益", "量化交易中的强化学习"])])
                        word = rng.choice(words)
                        fev("search", 25, area=area, q=word, results="0" if word in ("高频", "王", "因子择时") else rng.choice(["1-9", "10+"]))
                    elif kind == "download":
                        fev("file-download", 40, **rng.choice([{"file": "data.zip", "ext": "zip"}, {"file": "replication.do", "ext": "do"},
                                                              {"file": "factors.csv", "ext": "csv"}, {"file": "events-zh.ics", "ext": "ics"}]))
                    elif kind == "paper":
                        fev("paper-open", 20, source=rng.choice(["radar", "radar", "journal"]), id="2412.0" + str(rng.randint(1000, 9999)))
                    elif kind == "filter":
                        fev("filter", 15, area=rng.choice(["arxiv/papers", "library/reports", "capital", "news", "library/scholars"]))
                    elif kind == "change":
                        fev("account-change", 30, what=rng.choice(["reading", "reading", "follows", "topics", "subscribed", "feeds"]))
                    elif kind == "switch":
                        name, to = rng.choice([("lang-switch", "en"), ("lang-switch", "zh"), ("theme-toggle", "dark"), ("theme-toggle", "light")])
                        fev(name, 5, to=to)
                    elif kind == "error":
                        if rng.random() < 0.5:
                            fev("load-error", 3, what=rng.choice(["radar-papers", "scholars", "radar-semantic"]), page=path)
                        else:
                            fev("js-error", 3, page=path, msg="TypeError: Cannot read properties of undefined (reading 'length')")
                    else:
                        fev("request-open", 10, **{"from": "skills"})
                        if rng.random() < 0.4:
                            fev("request-sent", 60, kind=rng.choice(["data", "method", "pack"]))
                if rng.random() < 0.1:
                    e2 = str(uuid.uuid4())
                    events.append((e2, sid, vid, t + timedelta(seconds=30), path, None, (None,) * 3, None, title, 2, "github-click"))
                    data.append((e2, "target", "repo"))
                t += timedelta(seconds=rng.randint(15, 300))
    # the crawler that renders pages in a browser: must not show up anywhere
    for d in range(days):
        sid = str(uuid.uuid4())
        sessions.append((sid, "chrome", "Linux", "desktop", "1920x1080", "en-US", "US", "US-FL", "Miami", now - timedelta(days=d)))
        for k in range(30):
            events.append((str(uuid.uuid4()), sid, str(uuid.uuid4()), now - timedelta(days=d, minutes=k), "/arxiv/papers", None, (None,) * 3, None, "x", 1, None))
    for s in sessions:
        rows.append("INSERT INTO session VALUES (" + ",".join([q(s[0]), q(WEBSITE), *[q(x) for x in s[1:9]], q(ids.get(s[0])), q(s[9].isoformat())]) + ");")
    for e in events:
        eid, sid, vid, t, path, query, utm, ref, title, et, name = e
        rows.append("INSERT INTO website_event (event_id, website_id, session_id, visit_id, created_at, url_path, url_query, utm_source, utm_medium, utm_campaign, referrer_domain, page_title, event_type, event_name) VALUES ("
                    + ",".join([q(eid), q(WEBSITE), q(sid), q(vid), q(t.isoformat()), q(path), q(query), q(utm[0]), q(utm[1]), q(utm[2]), q(ref), q(title), str(et), q(name)]) + ");")
    for eid, key, value in data:
        rows.append(f"INSERT INTO event_data VALUES ({q(str(uuid.uuid4()))},{q(WEBSITE)},{q(eid)},{q(key)},{q(value)},NULL,NULL,1,now());")
    return "\n".join(rows) + "\n"


def subscribers_db(path: Path, rng: random.Random, now: datetime) -> None:
    import sys
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "subscribe"))
    import subscribe_server as sm  # type: ignore
    if path.exists():
        path.unlink()
    db = sqlite3.connect(path)
    db.executescript(sm.SCHEMA)
    domains = ["sufe.edu.cn", "hnu.edu.cn", "qq.com", "u.nus.edu", "163.com", "gmail.com", "ruc.edu.cn", "example.com", "cufe.edu.cn"]
    picks = [[], ["d:asset-pricing"], ["d:trading|t:forecasting"], ["d:fin-nlp", "t:signal-mining"], ["d:crypto-defi"], []]
    for i in range(27):
        created = now - timedelta(days=rng.randint(0, 25), hours=rng.randint(0, 23))
        sent = created + timedelta(seconds=3)
        status = rng.choices(["subscribed", "pending", "unsubscribed"], [12, 13, 2])[0]
        confirmed = sent + timedelta(minutes=rng.randint(1, 600)) if status != "pending" else None
        unsub = confirmed + timedelta(days=2) if status == "unsubscribed" else None
        reminded = sent + timedelta(days=3) if status == "pending" and now - sent > timedelta(days=5) and rng.random() < 0.5 else None
        email = f"reader{i:02d}@{rng.choice(domains)}"
        lang = "en" if rng.random() < 0.2 else "zh"
        page_lang = None if i < 18 else ("en" if lang == "en" or rng.random() < 0.1 else "zh")  # recorded only from 12-22
        db.execute("INSERT INTO subscribers (email, domains, status, confirm_token, unsub_token, created_at, confirm_sent_at, confirmed_at, unsubscribed_at, reminded_at, lang, page_lang) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
                   (email, json.dumps(rng.choice(picks)), status, None if status != "pending" else uuid.uuid4().hex,
                    uuid.uuid4().hex, created.isoformat(timespec="seconds"), sent.isoformat(timespec="seconds"),
                    confirmed and confirmed.isoformat(timespec="seconds"), unsub and unsub.isoformat(timespec="seconds"),
                    reminded and reminded.isoformat(timespec="seconds"), lang, page_lang))
    readers = [r[0] for r in db.execute("SELECT email FROM subscribers WHERE status='subscribed'")]
    for week, ago in (("2026-w50", 9), ("2026-w51", 2)):
        for r in readers:
            at = now - timedelta(days=ago, minutes=rng.randint(0, 30))
            db.execute("INSERT INTO sends VALUES (?,?,?,?)", (week, r, "sent" if rng.random() > 0.05 else "failed", at.isoformat(timespec="seconds")))
            if rng.random() < 0.45:
                for url in rng.sample(["https://quant.hfthnu.com/weekly/2026-w50", "https://arxiv.org/abs/2412.01234",
                                       "https://www.reuters.com/markets/x", "https://quant.hfthnu.com/arxiv/"], rng.randint(1, 3)):
                    t = (at + timedelta(hours=rng.randint(1, 30))).isoformat(timespec="seconds")
                    db.execute("INSERT OR IGNORE INTO clicks VALUES (?,?,?,?,?,1)", (week, r, url, t, t))
    # opens of the weekly mails (some only by Apple Mail's or Gmail's picture proxy), sign-up pages, reasons for leaving
    uas = [("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Thunderbird/128", ""), ("Mozilla/5.0", "apple"),
           ("Mozilla/5.0 (Windows NT 5.1; rv:11.0) Gecko Firefox/11.0 (via ggpht.com GoogleImageProxy)", "gmail")]
    for week, ago in (("2026-w50", 9), ("2026-w51", 2)):
        for r in readers:
            if rng.random() < 0.6:
                first = now - timedelta(days=ago, hours=-rng.randint(0, 20))
                n = rng.randint(1, 3)
                db.execute("INSERT INTO opens VALUES (?,?,?,?,?)", (week, r, first.isoformat(timespec="seconds"),
                                                                      (first + timedelta(hours=n)).isoformat(timespec="seconds"), n))
                ua, proxy = rng.choice(uas)
                db.execute("INSERT INTO hits (kind, week, email, url, at, ip, ua, proxy) VALUES ('open',?,?,NULL,?,?,?,?)",
                           (week, r, first.isoformat(timespec="seconds"), f"10.1.0.{rng.randint(1, 250)}", ua, proxy))
    for (email,) in db.execute("SELECT email FROM subscribers").fetchall():
        db.execute("UPDATE subscribers SET source_page=?, source=? WHERE email=?",
                   (rng.choice(["/", "/arxiv/", "/news/", "/en/arxiv/", "/weekly/2026-w50/"]), rng.choice(["header", "auto", "weekly", "menu"]), email))
    for (email,) in db.execute("SELECT email FROM subscribers WHERE status='unsubscribed'").fetchall():
        db.execute("INSERT INTO leaving VALUES (?,?,?,?)", (email, rng.choice(["too-often", "other"]), "想要更偏实务的内容。（合成数据）",
                                                             (now - timedelta(days=1)).isoformat(timespec="seconds")))
    db.execute("INSERT INTO feedback (email, text, at) VALUES (?,?,?)", (readers[0] if readers else "reader00@sufe.edu.cn",
               "希望多一些高频交易和做市方向的论文。（合成数据）", (now - timedelta(days=1)).isoformat(timespec="seconds")))
    db.commit()
    db.close()


def access_log(path: Path, rng: random.Random, now: datetime) -> None:
    agents = [("Mozilla/5.0 (compatible; PerplexityBot/1.0)", 20), ("Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2)", 14),
              ("Mozilla/5.0 (compatible; OAI-SearchBot/1.0)", 12), ("Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0", 6),
              ("meta-externalagent/1.1", 15), ("Mozilla/5.0 (compatible; ClaudeBot/1.0)", 8), ("Claude-User/1.0", 2),
              ("Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)", 16),
              ("Mozilla/5.0 (compatible; Baiduspider/2.0)", 9), ("Mozilla/5.0 (compatible; bingbot/2.0)", 7),
              ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131 Safari/537.36", 60)]
    paths = ["/", "/arxiv/", "/arxiv/paper/2412.01234", "/library/", "/llms.txt", "/news/", "/agent/", "/data/v1/papers.json"]
    lines = []
    for d in range(20, -1, -1):
        for _ in range(rng.randint(150, 260)):
            t = (now - timedelta(days=d, seconds=rng.randint(0, 86000))).astimezone(timezone(timedelta(hours=8)))
            ua = pick(rng, agents)[0]
            lines.append((t, f'10.0.0.{rng.randint(1, 250)} - - [{t.strftime("%d/%b/%Y:%H:%M:%S %z")}] "GET {rng.choice(paths)} HTTP/1.1" 200 512 "-" "{ua}"\n'))
    lines.sort()
    path.write_text("".join(l for _t, l in lines))


AGENT_TOOLS = [("search_papers", 30), ("discover_papers", 25), ("search_research", 15), ("get_paper", 12), ("whats_new", 8), ("list_topics", 4)]
AGENT_CLIENTS = [("claude-code/2.1.4", "https://claude.ai/oauth/claude-code-client-metadata", 40), ("codex/0.98.0", "https://chatgpt.com/oauth/codex/client.json", 25),
                 ("Cursor/2.3", "cursor-demo", 12), ("claude-ai", "claude-ai-demo", 8)]
AGENT_DOMAINS = [("hnu.edu.cn", "湖南大学", 30), ("stu.hnu.edu.cn", "湖南大学", 15), ("pku.edu.cn", "北京大学", 6), ("sjtu.edu.cn", "上海交通大学", 6),
                 ("u.nus.edu", "新加坡国立大学", 5), ("example-securities.com", "某券商研究所（虚构）", 4), ("gmail.com", None, 14), ("qq.com", None, 12)]
AGENT_QUESTIONS = ["LLM 因子挖掘", "大模型 舆情 A 股", "强化学习 做市", "图神经网络 供应链 风险", "alpha mining transformer", "ESG 文本 情绪",
                   "高频 订单簿 深度学习", "可转债 定价 机器学习", "量化 研报 生成", "crypto 链上 数据 预测"]


def agent_demo(out: Path, rng: random.Random, now: datetime) -> bool:
    """Made-up MCP calls for 30 days: some callers sign in through OAuth, some do not."""
    logs, state = out / "agent-usage", out / "agent-state"
    for d in (logs, state):
        shutil.rmtree(d, ignore_errors=True)
        d.mkdir(parents=True)
    accounts = {}
    for i in range(140):
        domain, school, _ = pick(rng, AGENT_DOMAINS)
        accounts[f"u_demo{i:03d}"] = {"email": f"demo{i:03d}@{domain}", "school": school,
                                      "role": rng.choice(["学生", "学生", "教师", "研究员", "从业者", None]),
                                      "start": rng.randint(0, 29), "keen": rng.random(),
                                      "ip": f"198.51.{rng.randint(0, 99)}.{rng.randint(1, 250)}", "client": pick(rng, AGENT_CLIENTS)}
    days: dict = {}
    def put(ts: datetime, row: dict) -> None:
        days.setdefault(ts.strftime("%Y-%m-%d"), []).append({"ts": ts.strftime("%Y-%m-%dT%H:%M:%S.000Z"), **row})
    for back in range(29, -1, -1):
        day = (now - timedelta(days=back)).replace(hour=0, minute=0, second=0, microsecond=0)
        # people who connect and are asked to sign in but never do; and callers who never sign in
        def knock(ip: str, client: str, ts: datetime) -> None:
            put(ts, {"tool": "(connect)", "via": "mcp", "client": client, "args": {}, "n": 0, "zero": False, "ms": 1, "ok": True, "ids": [], "ip": ip})
            put(ts + timedelta(seconds=1), {"tool": "(auth-required)", "via": "mcp", "client": client, "ok": False, "reason": "missing", "ip": ip})
        for _ in range(rng.randint(2, 6)):
            knock(f"203.0.113.{rng.randint(1, 250)}", pick(rng, AGENT_CLIENTS)[0], day + timedelta(minutes=rng.randint(0, 1439)))
        for _ in range(rng.randint(5, 25)):
            put(day + timedelta(minutes=rng.randint(0, 1439)), {"tool": "search_papers", "via": "api", "client": "python-httpx/0.28", "args": {"q": rng.choice(AGENT_QUESTIONS)},
                "n": rng.randint(0, 20), "zero": False, "ms": int(rng.lognormvariate(3.2, 0.6)), "ok": True, "ids": [], "ip": f"192.0.2.{rng.randint(1, 40)}"})
        for acc, a in accounts.items():
            age = 29 - back - a["start"]
            if age < 0 or rng.random() > (1 if age == 0 else a["keen"] * 0.5):
                continue
            client, client_id, _ = a["client"]
            cred = "oauth"
            ip = a["ip"]
            if age == 0:
                knock(ip, client, day + timedelta(minutes=1))
            for _ in range(rng.randint(1, 12)):
                ts = day + timedelta(minutes=rng.randint(0, 1439))
                tool = pick(rng, AGENT_TOOLS)[0]
                q = rng.choice(AGENT_QUESTIONS)
                zero = rng.random() < (0.35 if "crypto" in q or "可转债" in q else 0.08)
                ms = int(rng.lognormvariate(3.2 if tool != "search_research" else 4.0, 0.6))
                ts = max(ts, day + timedelta(minutes=10)) if age == 0 else ts
                put(ts, {"tool": tool, "via": "mcp", "client": client, "args": {"q": q} if tool != "get_paper" else {"id": "2612.00001"},
                         "n": 0 if zero else rng.randint(1, 20), "zero": zero, "ms": ms, "ok": rng.random() > 0.01, "ids": [],
                         "account": acc, "cred": cred, "client_id": client_id, "ip": ip})
            if a["keen"] > 0.93 and rng.random() < 0.3:
                put(day + timedelta(hours=12), {"tool": "(rate-limited)", "via": "mcp", "client": client, "ok": False, "account": acc, "cred": cred, "ip": ip})
    # two accounts worth a look: one pages through a whole collection in an afternoon, one account is
    # used from six addresses within a few minutes
    if accounts:
        ids = [f"2612.{i:05d}" for i in range(20)]
        names = list(accounts)
        bulk_acc, shared_acc = names[1], names[2 % len(names)]
        day = (now - timedelta(days=3)).replace(hour=6, minute=0, second=0, microsecond=0)
        for i in range(70):
            put(day + timedelta(minutes=i), {"tool": "search_papers", "via": "mcp", "client": "Cursor/2.3", "args": {"q": "factor", "offset": i * 20},
                     "n": 1600, "zero": False, "ms": 30, "ok": True, "ids": ids, **({"bulk": True} if i * 20 >= 100 else {}),
                     "account": bulk_acc, "cred": "oauth", "ip": accounts[bulk_acc]["ip"]})
        day = (now - timedelta(days=1)).replace(hour=2, minute=0, second=0, microsecond=0)
        for i in range(6):
            put(day + timedelta(minutes=i), {"tool": "discover_papers", "via": "mcp", "client": "codex/0.98.0", "args": {"q": "LLM"}, "n": 8, "zero": False,
                     "ms": 40, "ok": True, "ids": [], "account": shared_acc, "cred": "oauth", "ip": f"203.0.113.{60 + i * 7}"})
    for date, rows in days.items():
        rows.sort(key=lambda r: r["ts"])
        (logs / f"usage-{date}.jsonl").write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows))
    (state / "profiles.json").write_text(json.dumps({"accounts": {acc: {"email": a["email"], "role": a["role"], "affiliation": a["school"],
        "first_seen": (now - timedelta(days=29 - a["start"])).strftime("%Y-%m-%dT08:00:00.000Z")} for acc, a in accounts.items()}}, ensure_ascii=False))
    until = (now + timedelta(days=200)).strftime("%Y-%m-%d")
    (state / "entitlements.json").write_text(json.dumps({"accounts": {acc: {"plan": "lab" if a["email"].endswith("hnu.edu.cn") and i % 3 == 0 else "pro", "until": until}
        for i, (acc, a) in enumerate(accounts.items()) if i % 9 == 0}}))
    node = shutil.which("node")
    usage = Path(__file__).resolve().parents[3] / "agent" / "usage.mjs"
    if not node or not usage.exists():
        print("node or agent/usage.mjs not found: the Agent page stays empty")
        return False
    subprocess.run([node, str(usage), "report", "--log-dir", str(logs), "--state-dir", str(state), "--days", "30",
                    "--format", "json", "--out", str(out / "agent-report.json")], check=True)
    return True


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("out")
    p.add_argument("--psql", required=True, help="the UMAMI_PSQL command for the throwaway database")
    p.add_argument("--seed", type=int, default=7)
    args = p.parse_args()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    rng = random.Random(args.seed)
    now = datetime.now(timezone.utc)
    (out / "umami.sql").write_text(umami_sql(rng, now))
    subscribers_db(out / "subscribers.db", rng, now)
    access_log(out / "access.log", rng, now)
    has_agent = agent_demo(out, rng, now)
    (out / "sync.log").write_text("$ git reset --hard origin/main\nHEAD is now at 1634601 Merge pull request #95\n"
                                  "1705 library files: 0 copied, 1705 unchanged, 0 removed -> /var/www/quant/files\n")
    (out / "site-stats.json").write_text(json.dumps({"total": {"visitors": 3633, "agent_requests": 21277},
                                                     "updated_at": now.isoformat(timespec="seconds")}))
    (out / "config.env").write_text("\n".join([
        f"DATA_DIR={out / 'data'}", f"UMAMI_PSQL={args.psql}", f"NGINX_LOG={out / 'access.log'}",
        f"SUBSCRIBE_DB={out / 'subscribers.db'}", f"SUBSCRIBE_DIR={Path(__file__).resolve().parent.parent / 'subscribe'}",
        f"WEEKLY_DIR={out / 'weekly-mail'}", f"SITE_STATS_JSON={out / 'site-stats.json'}", f"SYNC_LOG={out / 'sync.log'}",
        "SUBSCRIBE_HEALTH=http://127.0.0.1:9/none", "AGENT_HEALTH=http://127.0.0.1:9/none", "ACCOUNT_COUNT=http://127.0.0.1:9/none", "SUBSCRIBE_UNIT=iqf-subscribe-demo",
        *([f"AGENT_REPORT={out / 'agent-report.json'}"] if has_agent else []),
        "DEMO=1", ""]))
    print(f"wrote {out}; load umami.sql with: psql ... -f {out / 'umami.sql'}")


if __name__ == "__main__":
    main()
