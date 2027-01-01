"""Tests for collect.py: python3 -m unittest scripts/site/admin/test_collect.py"""
from __future__ import annotations

import json
import os
import sqlite3
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent / "subscribe"))
import collect as c  # noqa: E402
import subscribe_server as sm  # noqa: E402

NOW = datetime(2026, 12, 18, 6, 0, tzinfo=timezone.utc)  # 14:00 in Beijing


def ev(sid, vid, minutes_ago, path, *, et=1, name="", query="", ref="", utm="", eid=None, title=""):
    t = NOW - timedelta(minutes=minutes_ago)
    return {"event_id": eid or f"e{sid}{vid}{minutes_ago}{name}", "session_id": sid, "visit_id": vid,
            "ts": t.strftime("%Y-%m-%dT%H:%M:%SZ"), "event_type": str(et), "event_name": name, "url_path": path,
            "url_query": query, "referrer_domain": ref, "utm_source": utm, "utm_medium": "", "utm_campaign": "",
            "page_title": title}


def sess(sid, created_days_ago=0, **kw):
    base = {"session_id": sid, "browser": "chrome", "os": "Mac OS", "device": "desktop", "screen": "1440x900",
            "language": "zh-CN", "country": "CN", "region": "CN-HN", "city": "Changsha",
            "created": (NOW - timedelta(days=created_days_ago)).strftime("%Y-%m-%dT%H:%M:%SZ")}
    base.update(kw)
    return base


class PageNames(unittest.TestCase):
    def test_the_site_name_is_cut_from_page_titles_old_and_new(self):
        for name in ("AI+金融开放平台", "AI+金融与量化研究资源站"):  # renamed 2026-12-25; older views keep the old name
            self.assertEqual(c.SITE_SUFFIX.sub("", f"关于与引用 | {name}"), "关于与引用")
        self.assertEqual(c.SITE_SUFFIX.sub("", "AI+金融开放平台 · AI × 金融论文"), "AI+金融开放平台 · AI × 金融论文")

    def test_sections(self):
        self.assertEqual(c.section_of("/"), "首页")
        self.assertEqual(c.section_of("/en/"), "首页")
        self.assertEqual(c.section_of("/library/read"), "研报阅读页")
        self.assertEqual(c.section_of("/library/code"), "复现代码页")
        self.assertEqual(c.section_of("/library/"), "卖方投研报告")
        self.assertEqual(c.section_of("/arxiv/paper/2412.01234"), "雷达论文页")
        self.assertEqual(c.section_of("/en/arxiv/trends"), "论文雷达")
        self.assertEqual(c.section_of("/news/2026-w50/index.html"), "每日资讯")
        self.assertEqual(c.section_of("/nothing-like-this"), "其他页面")

    def test_every_page_of_the_new_structure_has_a_part(self):
        # the site's header since 12-22 (docs/.vitepress/theme/sections.mjs) and the pages added 12-22..12-24
        cases = {
            "/research/": ("研究", "研究总览"),
            "/arxiv/": ("研究", "论文雷达"),
            "/arxiv/papers": ("研究", "论文雷达"),
            "/arxiv/topic/llm-factors/": ("研究", "论文雷达"),
            "/arxiv/archive/2026-11/": ("研究", "论文雷达"),
            "/arxiv/paper/2612.16415/": ("研究", "雷达论文页"),
            "/arxiv/read": ("研究", "arXiv 阅读器"),
            "/library/papers": ("研究", "期刊与工作论文"),
            "/library/paper/jf-2026-some-paper/": ("研究", "期刊论文页"),
            "/library/author/zhang-san/": ("研究", "期刊作者页"),
            "/library/conferences": ("研究", "会议论文"),
            "/library/session": ("研究", "会议场次页"),
            "/paper/icaif-2025-some-paper/": ("研究", "会议论文页"),
            "/library/scholars": ("研究", "学者名录"),
            "/library/": ("研究", "卖方投研报告"),
            "/library/overseas": ("研究", "海外机构研究"),
            "/capital/": ("资本与产业", "融资与交易"),
            "/industry/": ("资本与产业", "产业专题"),
            "/industry/labs/": ("资本与产业", "产业专题"),
            "/news/": ("资讯", "每日资讯"),
            "/weekly/2026-w51/": ("资讯", "周报"),
            "/regulation/": ("资讯", "监管原文与时间线"),
            "/events/": ("资讯", "会议征稿与竞赛"),
            "/atlas/": ("全景图", "全景图"),
            "/open/": ("开源与数据", "开源与数据总览"),
            "/library/opensource": ("开源与数据", "开源项目"),
            "/library/code": ("开源与数据", "复现代码页"),
            "/tutorials/lecture-01/": ("开源与数据", "教程与方法笔记"),
            "/resources/method-factors": ("开源与数据", "教程与方法笔记"),
            "/agent/": ("Agent 接入", "Agent 接入页"),
            "/subscribe/confirmed": ("账号、订阅与关于", "订阅页面"),
            "/about": ("账号、订阅与关于", "关于"),
            "/contact": ("账号、订阅与关于", "投稿与联系"),
            "/account/": ("账号、订阅与关于", "个人主页"),
            "/privacy": ("账号、订阅与关于", "隐私政策与用户协议"),
            "/terms": ("账号、订阅与关于", "隐私政策与用户协议"),
        }
        for path, (top, part) in cases.items():
            for p in (path, "/en" + path):  # the English site has the same structure under /en/
                with self.subTest(path=p):
                    self.assertEqual((c.top_section_of(p), c.section_of(p)), (top, part))

    def test_old_addresses_count_with_their_new_part(self):
        # addresses visitors used before the 12-18 and 12-22 changes; they redirect now (scripts/site/routes.mjs)
        cases = {
            "/library/reports": "卖方投研报告",     # the old report index
            "/resources/": "开源项目",              # the open-source list until 12-18
            "/en/resources/": "开源项目",
            "/wiki/": "开源项目",
            "/guide/": "开源项目",
            "/wiki/factors/llm-factors": "教程与方法笔记",
            "/guide/framework": "教程与方法笔记",
            "/factors/technical": "教程与方法笔记",
            "/backtest/": "教程与方法笔记",
            "/arxiv/paper.html": "雷达论文页",
        }
        for path, part in cases.items():
            with self.subTest(path=path):
                self.assertEqual(c.section_of(path), part)

    def test_parts_are_listed_once_and_all_reachable(self):
        parts = [s for _top, subs in c.SITE_SECTIONS for s in subs]
        self.assertEqual(len(parts), len(set(parts)))
        used = {name for _prefix, name in c.SECTIONS} | set(c.MOVED.values()) | {"首页", "其他页面"}
        self.assertEqual(used - set(parts), set())  # every rule points at a listed part
        self.assertEqual(set(parts) - used, set())  # and every listed part has a rule

    def test_journey_labels_use_sections(self):
        self.assertEqual(c.journey_label("/arxiv/"), "论文雷达")
        self.assertEqual(c.journey_label("/library/read"), "研报阅读页")
        self.assertEqual(c.journey_label("/odd"), "/odd")

    def test_report_name_from_query(self):
        f = c.query_value("f=%E8%B5%84%E6%96%99/a/%E5%8D%8E%E6%B3%B0.pdf", "f")
        self.assertEqual(c.report_name(f), "华泰")


class Sources(unittest.TestCase):
    def test_channels(self):
        self.assertEqual(c.channel("", "weekly-mail", "email"), "周报邮件")
        self.assertEqual(c.channel("", "", ""), "直接打开")
        self.assertEqual(c.channel("www.google.com", "", ""), "搜索引擎")
        self.assertEqual(c.channel("www.baidu.com", "", ""), "搜索引擎")
        self.assertEqual(c.channel("mp.weixin.qq.com", "", ""), "微信")
        self.assertEqual(c.channel("chatgpt.com", "", ""), "AI 助手")
        self.assertEqual(c.channel("github.com", "", ""), "GitHub / 代码平台")
        self.assertEqual(c.channel("quant.hfthnu.com", "", ""), "站内")
        self.assertEqual(c.channel("example.org", "", ""), "其他网站")

    def test_schools(self):
        self.assertEqual(c.school_of("a@sufe.edu.cn"), "上海财经大学")
        self.assertEqual(c.school_of("a@stu.sufe.edu.cn"), "上海财经大学")
        self.assertEqual(c.school_of("a@u.nus.edu"), "新加坡国立大学")
        self.assertEqual(c.school_of("a@qq.com"), "个人邮箱")
        self.assertEqual(c.school_of("a@unknown-school.org"), "unknown-school.org")

    def test_screens_and_places(self):
        self.assertEqual(c.screen_bucket("390x844"), "手机（< 768）")
        self.assertEqual(c.screen_bucket("1366x768"), "笔记本（1024–1439）")
        self.assertEqual(c.screen_bucket(""), "未知")
        self.assertEqual(c.region_name("CN-HN"), "湖南")
        self.assertEqual(c.region_name("SG-01"), "新加坡")


class Umami(unittest.TestCase):
    def test_sql_leaves_out_exa_and_checks_the_id(self):
        q = c.umami_sql("ed0af5b9-1111-4553-a42e-54cc0ddaeeca", 90)
        for sql in q.values():
            self.assertIn(c.EXA_PATTERN, sql)
        self.assertIn(c.EXA_PATTERN, c.realtime_sql("ed0af5b9-1111-4553-a42e-54cc0ddaeeca"))
        with self.assertRaises(ValueError):
            c.umami_sql("x'; drop table session; --", 90)

    def test_parse_time_accepts_psql_offsets(self):
        self.assertEqual(c.parse_time("2026-12-18 06:00:00.12+00"), datetime(2026, 12, 18, 6, 0, 0, 120000, tzinfo=timezone.utc))
        self.assertEqual(c.parse_time("2026-12-18T06:00:00Z"), NOW)
        self.assertIsNone(c.parse_time("nonsense"))

    def test_analysis(self):
        events = [
            # visit 1: home -> library -> a report, from Google
            ev("s1", "v1", 50, "/", ref="www.google.com", title="首页"),
            ev("s1", "v1", 49, "/library/", title="研报库"),
            ev("s1", "v1", 47, "/library/read", query="f=%E8%B5%84%E6%96%99/x/%E6%8A%A5%E5%91%8A.pdf", title="报告"),
            ev("s1", "v1", 46, "/library/read", et=2, name="pdf-open", eid="pdf1"),
            # visit 2: one page only, from the weekly mail
            ev("s2", "v2", 30, "/arxiv/", utm="weekly-mail"),
            # visit 3: a returning visitor, subscribe box
            ev("s3", "v3", 20, "/news/"),
            ev("s3", "v3", 19, "/news/", et=2, name="subscribe-shown"),
            ev("s3", "v3", 18, "/news/", et=2, name="subscribe-submit"),
            # visit 2 also saw the subscribe box, on the English site
            ev("s2", "v2", 29, "/en/arxiv/", et=2, name="subscribe-shown"),
        ]
        sessions = [sess("s1"), sess("s2", device="mobile", screen="390x844", region="CN-SH"), sess("s3", created_days_ago=40)]
        data = [{"event_id": "pdf1", "data_key": "file", "value": "报告.pdf"}]
        out = c.analyse_umami(events, sessions, data, NOW, days=90)
        t = out["tables"]["7"]
        self.assertEqual(t["summary"]["visitors"], 3)
        self.assertEqual(t["summary"]["visits"], 3)
        self.assertEqual(t["summary"]["pageviews"], 5)
        self.assertEqual(t["summary"]["bounce_rate"], 66.7)  # v2 and v3 saw one page each
        self.assertEqual(t["returning"], {"returning": 0, "new": 3})
        self.assertEqual(t["reports"][0]["name"], "报告")
        self.assertIn(["首页 → 卖方投研报告 → 研报阅读页", 1], t["journeys"])
        self.assertEqual(dict(t["channels"]), {"搜索引擎": 1, "周报邮件": 1, "直接打开": 1})
        self.assertEqual(t["entries"][0][1], 1)
        self.assertEqual(t["event_props"]["pdf-open|file"], [["报告.pdf", 1]])
        self.assertEqual(t["from_mail"], {"visits": 1, "visitors": 1, "pages_per_visit": 1.0, "issues": [["（没标期号）", 1]],
                                          "landing": [["/arxiv/", 1]]})
        sub = next(f for f in t["funnels"] if f["name"] == "订阅框")["steps"]
        self.assertEqual([s["n"] for s in sub], [2, 1, 0])
        zh = next(f for f in t["funnels"] if f["name"] == "订阅框（中文站）")["steps"]
        en = next(f for f in t["funnels"] if f["name"] == "订阅框（英文站）")["steps"]
        self.assertEqual(([s["n"] for s in zh], [s["n"] for s in en]), ([1, 1, 0], [1, 0, 0]))
        lib = next(f for f in t["funnels"] if f["name"] == "卖方投研报告")["steps"]
        self.assertEqual([s["n"] for s in lib], [1, 1, 1])

        self.assertEqual(dict(t["screens"])["手机（< 768）"], 1)
        self.assertEqual(out["daily"][-1]["visitors"], 3)
        self.assertEqual(len(out["recent_visits"]), 3)
        self.assertEqual(out["recent_visits"][0]["steps"][0]["what"], "/news/")


    def test_searches_by_area_with_the_ones_that_found_nothing(self):
        events = [
            ev("s1", "v1", 50, "/library/scholars"),
            ev("s1", "v1", 49, "/library/scholars", et=2, name="search", eid="q1"),
            ev("s2", "v2", 40, "/library/scholars"),
            ev("s2", "v2", 39, "/library/scholars", et=2, name="search", eid="q2"),
            ev("s2", "v2", 38, "/library/scholars", et=2, name="search", eid="q3"),
            ev("s2", "v2", 37, "/library/scholars", et=2, name="request-open"),
            ev("s2", "v2", 36, "/library/scholars", et=2, name="request-sent"),
        ]
        data = [{"event_id": "q1", "data_key": "area", "value": "library/scholars"}, {"event_id": "q1", "data_key": "q", "value": "Bryan  Kelly"},
                {"event_id": "q1", "data_key": "results", "value": "1-9"},
                {"event_id": "q2", "data_key": "area", "value": "library/scholars"}, {"event_id": "q2", "data_key": "q", "value": "bryan kelly"},
                {"event_id": "q2", "data_key": "results", "value": "1-9"},
                {"event_id": "q3", "data_key": "area", "value": "library/scholars"}, {"event_id": "q3", "data_key": "q", "value": "某某"},
                {"event_id": "q3", "data_key": "results", "value": "0"}]
        t = c.analyse_umami(events, [sess("s1"), sess("s2")], data, NOW, days=90)["tables"]["7"]
        sch = t["searches"]["library/scholars"]
        self.assertEqual((sch["n"], sch["visitors"]), (3, 2))
        self.assertEqual(sch["top"][0], ["bryan kelly", 2])
        self.assertEqual(sch["empty"], [["某某", 1]])
        req = next(f for f in t["funnels"] if f["name"] == "需求表单")["steps"]
        self.assertEqual([s["n"] for s in req], [1, 1])

    def test_account_trails_are_keyed_by_account_id(self):
        events = [ev("s1", "v1", 50, "/arxiv/", title="论文雷达"), ev("s1", "v1", 49, "/arxiv/papers", title="论文列表"),
                  ev("s1", "v1", 48, "/arxiv/papers", et=2, name="search"), ev("s2", "v2", 30, "/news/")]
        out = c.account_trails(events, [{"session_id": "s1", "distinct_id": "user_1"}], NOW)
        self.assertEqual(list(out["accounts"]), ["user_1"])
        a = out["accounts"]["user_1"]
        self.assertEqual((a["pageviews"], a["days"]), (2, 1))
        self.assertEqual(a["pages"][0]["title"], "论文列表")  # newest first, events left out
        self.assertEqual(out["active_7d"], 1)
        self.assertEqual(c.account_trails(events, [], NOW), {"accounts": {}, "active_7d": 0, "tied": False})

    def test_site_sign_up_funnel_counts_new_readers_only(self):
        events = [
            # a new reader: the wall, a code, verified as new, the account, the two onboarding pages
            ev("s1", "v1", 50, "/library/reports"),
            ev("s1", "v1", 49, "/library/reports", et=2, name="login-wall"),
            ev("s1", "v1", 48, "/library/reports", et=2, name="login-code"),
            ev("s1", "v1", 47, "/library/reports", et=2, name="login-verified", eid="v1"),
            ev("s1", "v1", 46, "/library/reports", et=2, name="signup-done"),
            ev("s1", "v1", 45, "/library/reports", et=2, name="onboarding-done"),
            # a returning reader: does not count past the second step
            ev("s2", "v2", 30, "/agent/"),
            ev("s2", "v2", 29, "/agent/", et=2, name="login-shown", eid="w2"),
            ev("s2", "v2", 28, "/agent/", et=2, name="login-code"),
            ev("s2", "v2", 27, "/agent/", et=2, name="login-verified", eid="v2"),
        ]
        data = [{"event_id": "v1", "data_key": "who", "value": "new"}, {"event_id": "v2", "data_key": "who", "value": "returning"},
                {"event_id": "w2", "data_key": "why", "value": "agent"}]
        out = c.analyse_umami(events, [sess("s1"), sess("s2")], data, NOW, days=90)
        t = out["tables"]["7"]
        steps = next(f for f in t["funnels"] if f["name"] == "网站注册")["steps"]
        self.assertEqual([s["n"] for s in steps], [2, 2, 1, 1, 1])
        self.assertEqual(t["event_props"]["login-shown|why"], [["agent", 1]])

    def test_today_table_and_hours(self):
        # NOW is 14:00 in Beijing: 13:10, 13:50 and 09:00 today, 13:30 yesterday, 02:00 two days ago
        events = [
            ev("s1", "v1", 50, "/"), ev("s1", "v1", 49, "/arxiv/"),
            ev("s2", "v2", 10, "/news/"), ev("s2", "v2", 9, "/news/", et=2, name="subscribe-shown"),
            ev("s3", "v3", 5 * 60, "/"),
            ev("s4", "v4", 24 * 60 + 30, "/"),
            ev("s5", "v5", 2 * 24 * 60 + 12 * 60, "/"),
            ev("s6", "v6", 23 * 60, "/"),  # yesterday at 15:00, later in the day than now
        ]
        out = c.analyse_umami(events, [sess(x) for x in ("s1", "s2", "s3", "s4", "s5", "s6")], [], NOW, days=90)
        today = out["tables"]["1"]["summary"]
        self.assertEqual((today["visitors"], today["visits"], today["pageviews"]), (3, 3, 4))
        self.assertEqual(out["tables"]["7"]["summary"]["visitors"], 6)
        # today so far is compared with yesterday up to 14:00: s4, not s6
        self.assertEqual(out["cards"]["today"]["before"]["visitors"], 1)
        hours = out["hourly"]
        self.assertEqual([r["hour"] for r in hours], list(range(15)))  # 0:00 to 14:00, nothing later
        by = {r["hour"]: r for r in hours}
        self.assertEqual((by[13]["visitors"], by[13]["pageviews"]), (2, 3))  # s1 at 13:10, s2 at 13:50
        self.assertEqual((by[9]["visitors"], by[9]["pageviews"]), (1, 1))
        self.assertEqual(by[13]["y_visitors"], 1)  # s4 yesterday at 13:30
        self.assertEqual(sum(r["visitors"] for r in hours), 3)
        self.assertEqual(sum(r["y_visitors"] for r in hours), 1)  # two days ago is not in

    def test_sections_for_each_site(self):
        events = [
            ev("s1", "v1", 50, "/capital/"),
            ev("s1", "v1", 49, "/library/paper/jf-x/", title="一篇期刊论文"),
            ev("s1", "v1", 48, "/library/author/zhang-san/"),
            ev("s2", "v2", 40, "/en/capital/"),
            ev("s2", "v2", 39, "/en/paper/icaif-x/", title="A conference paper"),
            ev("s2", "v2", 38, "/en/arxiv/paper/2612.16415/"),
            ev("s3", "v3", 30, "/brand-new-page/"),
            ev("s3", "v3", 29, "/brand-new-page/", et=2, name="engaged"),  # not a page view
        ]
        out = c.analyse_umami(events, [sess("s1"), sess("s2"), sess("s3")], [], NOW, days=90)
        t = out["tables"]["7"]

        def row(site, top):
            return next(r for r in t["section_tree"][site] if r["name"] == top)

        def part(site, top, name):
            return next(x for x in row(site, top)["children"] if x["name"] == name)

        # the header's order, every section listed even with no views
        self.assertEqual([r["name"] for r in t["section_tree"]["all"]], [top for top, _subs in c.SITE_SECTIONS])
        self.assertEqual((row("all", "资本与产业")["views"], row("all", "资本与产业")["visitors"]), (2, 2))
        self.assertEqual((row("zh", "资本与产业")["views"], row("en", "资本与产业")["views"]), (1, 1))
        # s1 opened two parts of 研究 and counts once for it
        self.assertEqual((row("zh", "研究")["views"], row("zh", "研究")["visitors"]), (2, 1))
        self.assertEqual(part("zh", "研究", "期刊作者页")["views"], 1)
        self.assertEqual(part("en", "研究", "期刊作者页")["views"], 0)
        self.assertEqual(part("en", "研究", "会议论文页")["views"], 1)
        self.assertEqual(t["sites"], {"zh": {"views": 4, "visitors": 2}, "en": {"views": 3, "visitors": 1}})
        # the flat list dashboards before 12-24 read: sections with views, busiest first
        self.assertEqual(t["sections"][0], {"name": "研究", "views": 4, "visitors": 2})
        self.assertNotIn("全景图", [r["name"] for r in t["sections"]])
        # a page the rules do not know is listed, so it can be given a section
        self.assertEqual([r["path"] for r in t["unsorted_pages"]], ["/brand-new-page/"])
        self.assertEqual({r["path"] for r in t["pages_by_site"]["en"]}, {"/en/capital/", "/en/paper/icaif-x/", "/en/arxiv/paper/2612.16415/"})
        self.assertNotIn("/en/capital/", [r["path"] for r in t["pages_by_site"]["zh"]])
        # paper pages of all three kinds
        self.assertEqual({p["path"] for p in t["papers"]}, {"/library/paper/jf-x/", "/en/paper/icaif-x/", "/en/arxiv/paper/2612.16415/"})

    def test_reading_in_the_pdf_reader(self):
        def rd(sid, vid, minutes_ago, name, eid, **props):
            return ev(sid, vid, minutes_ago, "/en/arxiv/read", et=2, name=name, eid=eid), \
                [{"event_id": eid, "data_key": k, "value": str(v)} for k, v in props.items()]
        A = {"file": "2612.16415.pdf", "from": "arxiv"}
        rows = [
            ev("s1", "v1", 60, "/en/arxiv/paper/2612.16415/", title="Multi-Scale Frequency Domain Learning | FinPaperRadar"),
            ev("s1", "v1", 59, "/en/arxiv/read", query="id=2612.16415"),
            rd("s1", "v1", 58, "reader-ready", "r1", pages=11, load="5-15s", **A),
            rd("s1", "v1", 57, "reader-progress", "r2", pct=25, **A),
            rd("s1", "v1", 56, "reader-progress", "r3", pct=50, **A),
            rd("s1", "v1", 55, "reader-time", "r4", t="30s", **A),
            rd("s1", "v1", 53, "reader-time", "r5", t="2m", **A),
            rd("s1", "v1", 52, "reader-exit", "r6", via="back", **A),
            # someone who gave up while arXiv was still downloading
            ev("s2", "v2", 40, "/arxiv/read", query="id=2612.16415"),
            rd("s2", "v2", 39, "reader-abandon", "r7", waited="15-60s", **A),
            # a report on the site's own server
            ev("s3", "v3", 30, "/library/read", query="f=x.pdf"),
            rd("s3", "v3", 29, "reader-ready", "r8", pages=20, load="<2s", file="华泰-因子.pdf", **{"from": "site"}),
            rd("s3", "v3", 20, "reader-progress", "r9", pct=100, file="华泰-因子.pdf", **{"from": "site"}),
        ]
        events = [r[0] if isinstance(r, tuple) else r for r in rows]
        data = [d for r in rows if isinstance(r, tuple) for d in r[1]]
        out = c.analyse_umami(events, [sess("s1"), sess("s2"), sess("s3")], data, NOW, days=90)
        r = out["tables"]["7"]["reading"]
        self.assertEqual((r["tried"], r["ready"], r["abandon"], r["error"], r["abandon_rate"]), (3, 2, 1, 0, 33.3))
        self.assertEqual(dict(r["progress"]), {"25": 1, "50": 1, "75": 0, "100": 1})
        self.assertEqual(dict(r["time"])["2m"], 1)
        self.assertEqual(r["exits"], [["back", 1]])
        self.assertEqual(r["median_pages"], 20)
        self.assertEqual(dict(r["sources"]["arxiv"]["load"])["5-15s"], 1)
        self.assertEqual(r["sources"]["arxiv"]["abandon_rate"], 50.0)
        self.assertEqual(dict(r["sources"]["arxiv"]["waited"])["15-60s"], 1)
        self.assertEqual(dict(r["sources"]["site"]["load"])["<2s"], 1)
        paper = next(f for f in r["files"] if f["file"] == "2612.16415.pdf")
        self.assertEqual(paper["title"], "Multi-Scale Frequency Domain Learning")
        self.assertEqual((paper["ready"], paper["readers"], paper["abandon"], paper["p50"], paper["t2m"]), (1, 1, 1, 1, 1))
        self.assertEqual(next(f for f in r["files"] if f["from"] == "site")["title"], "华泰-因子")
        self.assertEqual(c.section_of("/en/arxiv/read"), "arXiv 阅读器")
        papers = next(f for f in out["tables"]["7"]["funnels"] if f["name"] == "论文雷达")["steps"]
        self.assertEqual(papers[-1]["step"], "在站内读到一半")
        reader_step = next(st for v in out["recent_visits"] for st in v["steps"] if st["kind"] == "page" and "read" in st["what"] and "id=" in st["what"])
        self.assertIn("id=2612.16415", reader_step["what"])

    def test_umami_decimal_progress_in_all_windows(self):
        events, data, sessions = [], [], []
        for i, value in enumerate(("25.0000", "50.0000", "75.0", "100.0000", "50", "50.0100", "100%", "nan")):
            sid, vid, eid = f"s{i}", f"v{i}", f"mark{i}"
            sessions.append(sess(sid))
            events.extend([ev(sid, vid, 9, "/arxiv/"), ev(sid, vid, 8, "/arxiv/paper/2612.16415/"),
                           ev(sid, vid, 7, "/arxiv/read", et=2, name="pdf-open"),
                           ev(sid, vid, 6, "/arxiv/read", et=2, name="reader-progress", eid=eid)])
            data.extend([{"event_id": eid, "data_key": "pct", "value": value},
                         {"event_id": eid, "data_key": "file", "value": "2612.16415.pdf"}])
        for analyse in (c.analyse_umami, c.analyse_real):
            out = analyse(events, sessions, data, NOW, 90)
            for window in ("7", "30", "90"):
                table = out["tables"][window]
                reading = table["reading"]
                self.assertEqual(dict(reading["progress"]), {"25": 1, "50": 2, "75": 1, "100": 1})
                file = reading["files"][0]
                self.assertEqual((file["p50"], file["p100"]), (2, 1))
                funnel = next(f for f in table["funnels"] if f["name"] == "论文雷达")
                self.assertEqual([step["n"] for step in funnel["steps"]], [8, 8, 8, 4])
            self.assertEqual(sorted(v["pct"] for t in out["reader_trails"] for v in t["views"]),
                             [25, 50, 50, 75, 100])
        self.assertEqual(c._read_mark(50), "50")
        for bad in (None, "", "25.5", "50e0", 99, "inf", "50.000000000000001"):
            self.assertEqual(c._read_mark(bad), "")

    def test_reader_trails_page_by_page(self):
        events, data = [], []

        def rd(sid, vid, minutes_ago, name, **props):
            eid = f"t{len(events)}"
            events.append(ev(sid, vid, minutes_ago, "/arxiv/read", et=2, name=name, eid=eid))
            data.extend({"event_id": eid, "data_key": k, "value": str(v)} for k, v in props.items())
        A = {"file": "2612.16415.pdf", "from": "arxiv"}
        events.append(ev("s1", "v1", 90, "/arxiv/paper/2612.16415/", title="Multi-Scale Learning | FinPaperRadar"))
        rd("s1", "v1", 60, "reader-ready", pages="11.0000", view="aa", **A)
        rd("s1", "v1", 50, "reader-pages", view="aa", seq="2.0000", trail="2:5 4:3", secs=8, **A)  # arrived first
        rd("s1", "v1", 49, "reader-pages", view="aa", seq="1.0000", trail="1:10 2:0 3:20 2:5", secs=35, **A)
        rd("s1", "v2", 30, "reader-ready", pages=11, view="bb", **A)  # the same paper again
        rd("s1", "v2", 29, "reader-pages", view="bb", seq=1, trail="1:7 x:y", secs=7, **A)
        rd("s2", "v3", 20, "reader-ready", pages=20, file="华泰-因子.pdf", **{"from": "site"})  # before page records
        rd("s2", "v3", 15, "reader-progress", pct="75.0000", file="华泰-因子.pdf", **{"from": "site"})
        rd("s2", "v3", 14, "reader-time", t="2m", file="华泰-因子.pdf", **{"from": "site"})
        rd("s3", "v4", 10, "reader-ready", pages=9, view="cc", **A)  # opened, nothing read
        rows = c.analyse_umami(events, [sess("s1"), sess("s2"), sess("s3")], data, NOW, days=90)["reader_trails"]
        self.assertEqual(len(rows), 2)
        old, new = rows  # newest reader first
        self.assertEqual((old["views"][0]["trail"], old["views"][0]["pct"], old["views"][0]["at_least"]), ([], 75, 120))
        self.assertEqual((new["files"], len(new["views"])), (1, 2))
        first = new["views"][0]
        self.assertEqual(first["trail"], [[1, 10], [2, 0], [3, 20], [2, 10], [4, 3]])
        self.assertEqual((first["seconds"], first["furthest"], first["back"], first["pages"]), (43, 4, 1, 11))
        self.assertEqual(first["title"], "Multi-Scale Learning")
        self.assertEqual(new["views"][1]["trail"], [[1, 7]])
        self.assertNotIn("s1", new["id"])

    def test_trails_joined_to_what_is_on_the_pages(self):
        view = {"t": "2026-12-27T00:00:00Z", "file": "a.pdf", "title": "A", "from": "site", "pages": 3, "pct": 0, "at_least": 0,
                "trail": [[1, 5], [2, 30], [1, 10], [9, 4]], "seconds": 49, "furthest": 9, "back": 1}
        old = dict(view, file="b.pdf", trail=[], seconds=None, at_least=120, pct=50)
        result = {"reader_trails": [{"id": "r1", "place": "", "device": "", "last": "", "views": [view, old]}]}
        content = {"a.pdf": {"topics": ["多因子"], "pages": [{"s": "", "h": ["1 引言"]}, {"s": "1 引言", "h": ["2 方法"], "f": ["图 1：结构"]}, {"s": "2 方法"}]},
                   "b.pdf": {"topics": ["多因子"]}}
        out = c.with_content(result, content)
        self.assertEqual(out["reading_topics"], [{"topic": "多因子", "seconds": 169, "readers": 1, "files": 2}])
        self.assertEqual([(x["section"], x["seconds"]) for x in out["reading_sections"]], [("1 引言", 45)])
        self.assertEqual((view["section_names"], view["sections"], view["figures"]), (["1 引言", ""], [0, 0, 0, 1], {"2": ["图 1：结构"]}))
        self.assertEqual(c.with_content({"reader_trails": []}, {})["reading_sections"], [])

    def test_returning_means_another_day_and_places_do_not_repeat(self):
        events = [ev("s1", "v1", 3 * 1440, "/"), ev("s1", "v9", 10, "/arxiv/"), ev("s2", "v2", 10, "/")]
        sessions = [sess("s1", country="KR", region="KR-11", city="Seoul"), sess("s2")]
        out = c.analyse_umami(events, sessions, [], NOW, days=90)
        self.assertEqual(out["tables"]["7"]["returning"], {"returning": 1, "new": 1})
        places = {v["place"] for v in out["recent_visits"]}
        self.assertIn("韩国 Seoul", places)
        self.assertIn("中国 湖南 Changsha", places)
        self.assertEqual(out["tables"]["7"]["pages_per_visit"], {"1": 3})

    def test_realtime(self):
        rows = [ev("a", "v", 2, "/arxiv/"), ev("b", "w", 20, "/news/")]
        rt = c.analyse_realtime(rows, NOW)
        self.assertEqual(rt["online"], 1)
        self.assertEqual(rt["last_30_min"], 2)


def at(e, seconds_later):
    """The same event, `seconds_later` after the original time."""
    t = c.parse_time(e["ts"]) + timedelta(seconds=seconds_later)
    return dict(e, ts=t.strftime("%Y-%m-%dT%H:%M:%SZ"), event_id=e["event_id"] + f"+{seconds_later}")


class RealVisitors(unittest.TestCase):
    HEADLESS = dict(os="Linux", screen="1920x1080", language="en-US", country="US")

    def setUp(self):
        start = ev("person", "v1", 30, "/arxiv/")
        self.events = [
            start, at(start, 40),                                                    # a person: 40 s on the radar
            ev("glance", "g1", 20, "/"),                                             # one page view, nothing else
            ev("quick", "q1", 20, "/library/"), at(ev("quick", "q1", 20, "/en/library/"), 1),  # two pages within 1 s
            ev("bot", "b1", 25, "/library/session"), at(ev("bot", "b1", 25, "/arxiv/"), 30),  # automated browser, 30 s
            ev("bot2", "b2", 25, "/"), at(ev("bot2", "b2", 25, "/news/"), 5),
        ]
        self.sessions = [sess("person"), sess("glance"), sess("quick"), sess("bot", **self.HEADLESS),
                         sess("bot2", os="Windows 10", screen="1280x1200", language="en-US", country="SG")]

    def test_automated_setups(self):
        self.assertTrue(c.automated(self.HEADLESS))
        self.assertTrue(c.automated({"os": "Linux", "screen": "800x600", "language": "en-US"}))
        self.assertFalse(c.automated({"os": "Linux", "screen": "2560x1440", "language": "en-US"}))
        self.assertFalse(c.automated({"os": "Linux", "screen": "1920x1080", "language": "zh-CN"}))
        self.assertFalse(c.automated({"os": "Mac OS", "screen": "1920x1080", "language": "en-US"}))

    def test_who_is_left_out_and_why(self):
        kept, counts = c.real_visitors(self.events, self.sessions)
        self.assertEqual(kept, {"person"})
        self.assertEqual({k: counts[k] for k in ("all", "automated", "short", "kept")},
                         {"all": 5, "automated": 2, "short": 2, "kept": 1})

    def test_the_longest_visit_counts(self):
        events = self.events + [ev("glance", "g2", 10, "/"), at(ev("glance", "g2", 10, "/news/"), 15)]
        kept, _ = c.real_visitors(events, self.sessions)
        self.assertEqual(kept, {"person", "glance"})

    def test_all_figures_exist_for_real_visitors_too(self):
        out = c.analyse_real(self.events, self.sessions, [], NOW, days=90)
        self.assertEqual(out["cards"]["7d"]["now"]["visitors"], 1)
        self.assertEqual(out["tables"]["30"]["summary"]["visitors"], 1)
        self.assertEqual(out["all_time"]["visitors"], 1)
        self.assertEqual(out["filter"]["kept"], 1)
        self.assertEqual(c.analyse_umami(self.events, self.sessions, [], NOW, days=90)["cards"]["7d"]["now"]["visitors"], 5)

    def test_the_home_page_counter_uses_the_same_rule(self):
        # site_stats.py writes the rule as SQL for the public counter; run it on the same setups
        setups = [self.HEADLESS, {"os": "Linux", "screen": "800x600", "language": "en-US"},
                  {"os": "Windows 10", "screen": "1280x1200", "language": "en-US"},
                  {"os": "Linux", "screen": "2560x1440", "language": "en-US"}, {"os": "Mac OS", "screen": "1920x1080", "language": "en-US"},
                  {"os": "Windows 10", "screen": "1280x1200", "language": "zh-CN"}, {"os": "Linux", "screen": "1920x1080", "language": "zh-CN"}]
        db = sqlite3.connect(":memory:")
        db.execute("CREATE TABLE session (id INTEGER, os TEXT, screen TEXT, language TEXT)")
        db.executemany("INSERT INTO session VALUES (?, ?, ?, ?)", [(i, x["os"], x["screen"], x["language"]) for i, x in enumerate(setups)])
        by_sql = {i for (i,) in db.execute(f"SELECT id FROM session s WHERE {c.ss.AUTOMATED_PATTERN}")}
        self.assertEqual(by_sql, {i for i, x in enumerate(setups) if c.automated(x)})
        self.assertEqual(by_sql, {0, 1, 2})
        self.assertIn(c.ss.EXA_PATTERN, c.ss.NOT_PEOPLE)

    def test_realtime_leaves_out_automated_browsers_only(self):
        rows = [dict(e, **{k: v for k, v in s.items() if k in ("os", "screen", "language", "country", "device")})
                for e in self.events for s in self.sessions if s["session_id"] == e["session_id"]]
        rt = c.realtime_both(rows, NOW)
        self.assertEqual(rt["last_30_min"], 5)
        self.assertEqual(rt["real"]["last_30_min"], 3)  # the glance and the quick one may still be reading


class Crawlers(unittest.TestCase):
    def line(self, ua, path="/", when=NOW):
        stamp = when.astimezone(c.BEIJING).strftime("%d/%b/%Y:%H:%M:%S %z")
        return f'1.2.3.4 - - [{stamp}] "GET {path} HTTP/1.1" 200 10 "-" "{ua}"\n'

    def test_counts_ai_and_search_engines_by_day(self):
        state = {}
        lines = [self.line("GPTBot/1.2"), self.line("ChatGPT-User/1.0"), self.line("Googlebot/2.1"),
                 self.line("Mozilla/5.0 Chrome/131"), self.line("GPTBot/1.2", "/assets/app.js")]
        n = c.count_log_lines(state, lines, 180, NOW.astimezone(c.BEIJING).date())
        self.assertEqual(n, 3)
        day = "2026-12-18"
        self.assertEqual(state["ai_days"][day], {"GPTBot": 1, "ChatGPT-User": 1})
        self.assertEqual(state["ai_user_days"][day], 1)
        self.assertEqual(state["search_days"][day], {"Google": 1})

    def test_first_run_reads_rotated_logs_and_unknown_days_are_not_zero(self):
        with tempfile.TemporaryDirectory() as d:
            log = Path(d) / "access.log"
            import gzip
            with gzip.open(Path(d) / "access.log.2.gz", "wt") as fh:
                fh.write(self.line("ClaudeBot/1.0", when=NOW - timedelta(days=2)))
            (Path(d) / "access.log.1").write_text(self.line("GPTBot/1.2", when=NOW - timedelta(days=1)))
            log.write_text(self.line("PerplexityBot/1.0"))
            state = {}
            out = c.update_crawlers({"NGINX_LOG": str(log), "KEEP_DAYS": "180"}, state, NOW)
            self.assertEqual(out["periods"]["7"]["requests"], 3)
            self.assertEqual(out["counted_since"], "2026-12-16")
            before = [r for r in out["daily"] if r["day"] < "2026-12-16"]
            self.assertTrue(before and all(r["crawler"] is None for r in before))
            # the next run reads only new lines
            with open(log, "a") as fh:
                fh.write(self.line("GPTBot/1.2"))
            out = c.update_crawlers({"NGINX_LOG": str(log), "KEEP_DAYS": "180"}, state, NOW)
            self.assertEqual(out["periods"]["today"]["requests"], 2)


    def test_counts_by_the_hour_for_today_and_yesterday(self):
        state = {}
        today = NOW.astimezone(c.BEIJING).date()
        lines = [self.line("GPTBot/1.2"), self.line("ChatGPT-User/1.0", when=NOW - timedelta(minutes=5)),
                 self.line("Googlebot/2.1", when=NOW - timedelta(hours=1)),
                 self.line("GPTBot/1.2", when=NOW - timedelta(days=1)), self.line("GPTBot/1.2", when=NOW - timedelta(days=3))]
        c.count_log_lines(state, lines, 180, today)
        self.assertEqual(state["ai_hours"], {
            "2026-12-18 14": {"crawler": 1, "user": 0, "search": 0},
            "2026-12-18 13": {"crawler": 0, "user": 1, "search": 1},
            "2026-12-17 14": {"crawler": 1, "user": 0, "search": 0},
        })  # three days ago is dropped; the day counts keep it
        self.assertIn("2026-12-15", state["ai_days"])
        # hours alone: the day counts stay as they were
        days = json.loads(json.dumps(state["ai_days"]))
        c.count_log_lines(state, [self.line("GPTBot/1.2")], 180, today, days=False)
        self.assertEqual(state["ai_days"], days)
        self.assertEqual(state["ai_hours"]["2026-12-18 14"]["crawler"], 2)

    def test_today_is_compared_with_yesterday_up_to_the_same_time(self):
        today = NOW.astimezone(c.BEIJING).date()
        hours = {f"2026-12-17 {h:02d}": {"crawler": 10, "user": 2, "search": 1} for h in range(24)}
        state = {"ai_hours": hours, "ai_hours_since": "2026-12-17 00", "ai_days": {"2026-12-17": {"GPTBot": 240}}}
        now = NOW + timedelta(minutes=30)  # 14:30: 0:00-13:00 whole, half of 14:00
        t = c.ai_section(state, today, now)["periods"]["today"]
        self.assertEqual((t["before"], t["before_user"]), (14 * 12 + 6, 14 * 2 + 1))
        self.assertEqual(c.ai_section(state, today, now)["periods"]["7"]["before"], 0)  # other periods unchanged
        # hours counted only from yesterday afternoon: no comparison rather than a wrong one
        state["ai_hours_since"] = "2026-12-17 18"
        self.assertIsNone(c.ai_section(state, today, now)["periods"]["today"]["before"])

    def test_the_first_run_of_hours_fills_in_what_the_logs_hold_once(self):
        with tempfile.TemporaryDirectory() as d:
            log = Path(d) / "access.log"
            cfg = {"NGINX_LOG": str(log), "KEEP_DAYS": "180"}
            (Path(d) / "access.log.1").write_text(self.line("GPTBot/1.2", when=NOW - timedelta(hours=20, minutes=30)))
            log.write_text(self.line("GPTBot/1.2", when=NOW - timedelta(hours=3)) + self.line("ClaudeBot/1.0", when=NOW - timedelta(hours=1)))
            state = {}
            c.update_crawlers(cfg, state, NOW)
            # a dashboard from before hours were counted: same state, without them
            for k in ("ai_hours", "ai_hours_since"):
                state.pop(k)
            day_counts = json.loads(json.dumps(state["ai_days"]))
            with open(log, "a") as fh:
                fh.write(self.line("PerplexityBot/1.0"))
            out = c.update_crawlers(cfg, state, NOW)
            self.assertEqual(out["periods"]["today"]["requests"], 3)  # the old lines are not counted twice by day
            self.assertEqual(sum(day_counts["2026-12-18"].values()) + 1, sum(state["ai_days"]["2026-12-18"].values()))
            by = {r["hour"]: r for r in out["hourly"]}
            self.assertEqual([by[h]["crawler"] for h in (11, 13, 14)], [1, 1, 1])
            # yesterday's oldest line was at 17:30, so 17:00 is partial: it and the hours before are unknown, not zero
            self.assertEqual(out["hours_since"], "2026-12-17 18")
            self.assertTrue(all(r["y_crawler"] is None for r in out["hourly"]))  # today 0:00-14:00 vs yesterday's same hours
            self.assertEqual(by[0]["crawler"], 0)
            # later runs count each new line once
            with open(log, "a") as fh:
                fh.write(self.line("GPTBot/1.2"))
            out = c.update_crawlers(cfg, state, NOW)
            self.assertEqual({r["hour"]: r for r in out["hourly"]}[14]["crawler"], 2)
            self.assertEqual(out["hours_since"], "2026-12-17 18")


class Subscriptions(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.db = Path(self.dir.name) / "subscribers.db"
        db = sqlite3.connect(self.db)
        db.executescript(sm.SCHEMA)
        rows = [
            ("new@sufe.edu.cn", '["d:trading"]', "pending", "t1", "u1", (NOW - timedelta(hours=2)).isoformat(), (NOW - timedelta(hours=2)).isoformat(), None, None, None, "en", "en"),
            ("old@qq.com", "[]", "pending", "t2", "u2", (NOW - timedelta(days=5)).isoformat(), (NOW - timedelta(days=5)).isoformat(), None, None, None, "zh", None),
            ("queued@hnu.edu.cn", "[]", "pending", "t3", "u3", (NOW - timedelta(days=30)).isoformat(), None, None, None, None, "zh", None),
            ("in@ruc.edu.cn", "[]", "subscribed", None, "u4", (NOW - timedelta(days=10)).isoformat(), (NOW - timedelta(days=10)).isoformat(), (NOW - timedelta(days=9)).isoformat(), None, None, "en", "zh"),
        ]
        db.executemany("INSERT INTO subscribers (email, domains, status, confirm_token, unsub_token, created_at, confirm_sent_at, confirmed_at, unsubscribed_at, reminded_at, lang, page_lang) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)", rows)
        db.execute("INSERT INTO sends VALUES ('2026-w51','in@ruc.edu.cn','sent',?)", ((NOW - timedelta(days=2)).isoformat(),))
        db.execute("INSERT INTO clicks VALUES ('2026-w51','in@ruc.edu.cn','https://arxiv.org/abs/1',?,?,1)",
                   ((NOW - timedelta(days=1)).isoformat(), (NOW - timedelta(days=1)).isoformat()))
        db.execute("INSERT INTO feedback (email, text, at) VALUES ('in@ruc.edu.cn','多点做市',?)", (NOW.isoformat(),))
        db.commit()
        db.close()
        self.cfg = dict(c.DEFAULTS, SUBSCRIBE_DB=str(self.db), SUBSCRIBE_DIR=str(HERE.parent / "subscribe"),
                        WEEKLY_DIR=self.dir.name)

    def tearDown(self):
        self.dir.cleanup()

    def test_readers_and_counts(self):
        out = c.collect_subscribe(self.cfg, NOW)
        self.assertEqual(out["counts"], {"pending": 3, "subscribed": 1, "unsubscribed": 0})
        by = {r["email"]: r for r in out["readers"]}
        self.assertEqual(by["new@sufe.edu.cn"]["school"], "上海财经大学")
        self.assertEqual(by["new@sufe.edu.cn"]["topics"], "交易与执行（整行）")
        self.assertFalse(by["new@sufe.edu.cn"]["can_remind"])
        self.assertTrue(by["old@qq.com"]["can_remind"])
        self.assertTrue(by["queued@hnu.edu.cn"]["waiting_for_mail"])
        self.assertEqual(out["can_remind"], 1)
        self.assertEqual(out["waiting_for_mail"], 1)
        self.assertEqual(out["mail_today"]["recipients"], 1)  # the confirm mail to new@ went out today
        self.assertEqual(out["issues"][0]["readers_clicked"], 1)
        self.assertEqual(out["feedback"][0]["text"], "多点做市")
        self.assertEqual(out["growth"][-1], {"day": "2026-12-18", "subscribed": 1, "pending": 3, "unsubscribed": 0})

    def test_today_signups_are_compared_with_yesterday_up_to_the_same_time(self):
        db = sqlite3.connect(self.db)
        for email, ago in (("a@x.cn", timedelta(days=1, hours=1)), ("b@x.cn", timedelta(hours=23))):
            db.execute("INSERT INTO subscribers (email, domains, status, unsub_token, created_at, lang) VALUES (?, '[]', 'pending', ?, ?, 'zh')",
                       (email, "u" + email, (NOW - ago).isoformat()))
        db.commit()
        db.close()
        out = c.collect_subscribe(self.cfg, NOW)
        self.assertEqual(out["periods"]["today"]["before"]["signups"], 1)  # a@ at 13:00 yesterday, not b@ at 15:00
        self.assertEqual(out["periods"]["7d"]["signups"], 4)

    def test_readers_by_language(self):
        out = c.collect_subscribe(self.cfg, NOW)
        by = {r["email"]: r for r in out["readers"]}
        self.assertEqual((by["new@sufe.edu.cn"]["lang"], by["new@sufe.edu.cn"]["page_lang"]), ("en", "en"))
        self.assertEqual((by["old@qq.com"]["lang"], by["old@qq.com"]["page_lang"]), ("zh", None))
        self.assertEqual(out["langs"], [{"lang": "中文", "subscribed": 0, "pending": 2, "unsubscribed": 0},
                                        {"lang": "英文", "subscribed": 1, "pending": 1, "unsubscribed": 0}])
        self.assertEqual(dict(out["page_langs"]), {"没记录（12-22 前订阅）": 2, "英文站": 1, "中文站": 1})

    def test_opens_sources_funnel_and_reasons(self):
        db = sqlite3.connect(self.db)
        at = (NOW - timedelta(days=1)).isoformat()
        db.execute("UPDATE subscribers SET source_page='/en/arxiv/', source='header' WHERE email='new@sufe.edu.cn'")
        db.execute("UPDATE subscribers SET source_page='/news/', source='auto' WHERE email IN ('old@qq.com', 'in@ruc.edu.cn')")
        db.execute("INSERT INTO opens VALUES ('2026-w51','in@ruc.edu.cn',?,?,3)", (at, at))
        db.execute("INSERT INTO opens VALUES ('2026-w51','gone@x.com',?,?,1)", (at, at))
        for email, proxy in (("in@ruc.edu.cn", ""), ("in@ruc.edu.cn", "apple"), ("gone@x.com", "apple")):
            db.execute("INSERT INTO hits (kind, week, email, url, at, ip, ua, proxy) VALUES ('open','2026-w51',?,NULL,?,'1.2.3.4','ua',?)",
                       (email, at, proxy))
        db.execute("INSERT INTO leaving VALUES ('gone@x.com','too-often','',?)", (at,))
        db.commit()
        db.close()
        out = c.collect_subscribe(self.cfg, NOW)
        w51 = out["issues"][0]
        self.assertEqual((w51["week"], w51["readers_opened"], w51["opens"], w51["readers_opened_own"]), ("2026-w51", 2, 4, 1))
        self.assertEqual(w51["open_proxies"], [["苹果邮件预取", 2]])
        self.assertEqual(w51["opened_by"][0]["email"], "in@ruc.edu.cn")
        self.assertEqual(dict(out["source_pages"]), {"/news/": 2, "/en/arxiv/": 1, "没记录（12-23 前订阅）": 1})
        self.assertEqual(dict(out["sources"]), {"自动弹出": 2, "页头按钮": 1, "没记录": 1})
        self.assertEqual(out["signup_funnel"]["7"], {"signups": 2, "confirm_sent": 2, "confirmed": 0})
        self.assertEqual(out["signup_funnel"]["30"], {"signups": 3, "confirm_sent": 3, "confirmed": 1})  # queued@ is 30 days old: the day before
        self.assertEqual(out["leaving"]["reasons"], [["太频繁", 1]])

    def test_a_database_from_before_languages_reads_as_chinese(self):
        db = sqlite3.connect(self.db)
        db.executescript("CREATE TABLE old AS SELECT email, domains, status, confirm_token, unsub_token, created_at, confirm_sent_at,"
                         " confirmed_at, unsubscribed_at, reminded_at FROM subscribers; DROP TABLE subscribers;"
                         " ALTER TABLE old RENAME TO subscribers;")
        db.close()
        out = c.collect_subscribe(self.cfg, NOW)
        self.assertEqual({r["lang"] for r in out["readers"]}, {"zh"})
        self.assertEqual(out["langs"][0]["lang"], "中文")

    def test_database_is_opened_read_only(self):
        before = self.db.stat().st_mtime_ns
        c.collect_subscribe(self.cfg, NOW)
        self.assertEqual(self.db.stat().st_mtime_ns, before)


class AgentReport(unittest.TestCase):
    def test_signed_in_accounts_get_institution_names(self):
        with tempfile.TemporaryDirectory() as d:
            report = {"totals": {"calls": 3}, "period": {"days": 7},
                      "accounts": {"totals": {"accounts": 2}, "funnel": []},
                      "orgs": [{"domain": "stu.sufe.edu.cn", "accounts": 1, "calls": 2}, {"domain": "qq.com", "accounts": 1, "calls": 1},
                               {"domain": "（邮箱未知）", "accounts": 1, "calls": 1}],
                      "accounts_list": [{"account": "u1", "email": "a@u.nus.edu", "affiliation": None},
                                        {"account": "u2", "email": "b@qq.com", "affiliation": None},
                                        {"account": "u3", "email": "c@u.nus.edu", "affiliation": "NUS 金融系"}]}
            Path(d, "r.json").write_text(json.dumps(report, ensure_ascii=False))
            out = c.collect_agent({"AGENT_REPORT": str(Path(d, "r.json"))}, NOW)
            self.assertEqual([o["name"] for o in out["orgs"]], ["上海财经大学", "个人邮箱", "（邮箱未知）"])
            self.assertEqual([r.get("affiliation_guess") for r in out["accounts_list"]], ["新加坡国立大学", None, None])
            self.assertEqual(out["accounts"]["totals"]["accounts"], 2)

    def test_an_older_report_without_accounts_still_loads(self):
        with tempfile.TemporaryDirectory() as d:
            Path(d, "r.json").write_text(json.dumps({"totals": {"calls": 1}}))
            out = c.collect_agent({"AGENT_REPORT": str(Path(d, "r.json"))}, NOW)
            self.assertNotIn("accounts", out)


class Run(unittest.TestCase):
    def test_a_missing_source_is_reported_not_zero(self):
        with tempfile.TemporaryDirectory() as d:
            cfg = dict(c.DEFAULTS, DATA_DIR=d, UMAMI_PSQL="false", NGINX_LOG=str(Path(d) / "none.log"),
                       SUBSCRIBE_DB=str(Path(d) / "none.db"), SITE_STATS_JSON=str(Path(d) / "none.json"),
                       SYNC_LOG=str(Path(d) / "none.log"), SUBSCRIBE_HEALTH="http://127.0.0.1:9/", AGENT_HEALTH="http://127.0.0.1:9/", ACCOUNT_COUNT="http://127.0.0.1:9/",
                       CERT_HOSTS="", GITHUB_EVERY_MINUTES="100000")
            state = {"github_at": NOW.isoformat(), "github": {"stars": 1, "workflows": []}}
            Path(d, "state.json").write_text(json.dumps(state))
            snap = c.run(cfg, NOW)
            self.assertIsNone(snap["visitors"])
            self.assertIsNone(snap["subscribe"])
            for name in ("umami", "subscribe", "ai", "agent"):
                self.assertTrue(snap["sources"][name]["error"], name)
            levels = {l["key"]: l["level"] for l in snap["lights"]}
            self.assertEqual(levels["subscribe"], "unknown")
            self.assertEqual(levels["library"], "unknown")
            self.assertEqual(oct(os.stat(Path(d, "snapshot.json")).st_mode & 0o777), "0o600")

    def test_accounts_counted_every_10_minutes_and_new_ones_by_day(self):
        from unittest import mock
        cfg = dict(c.DEFAULTS)
        answers = iter([(200, b'{"accounts": 7}'), (200, b'{"accounts": 9}'), (502, b"")])
        state = {"accounts_days": {"2026-12-17": 5, "2026-12-11": 2}}
        with mock.patch.object(c, "http_get", side_effect=lambda *a, **k: next(answers)) as get:
            out = c.update_accounts(cfg, state, NOW)
            self.assertEqual((out["accounts"], out["new"]), (7, {"today": 2, "7d": 5, "30d": None}))
            c.update_accounts(cfg, state, NOW + timedelta(minutes=5))  # asked at most every 10 minutes
            self.assertEqual(get.call_count, 1)
            out = c.update_accounts(cfg, state, NOW + timedelta(minutes=10))
            self.assertEqual((out["accounts"], state["accounts_days"]["2026-12-18"]), (9, 9))
            out = c.update_accounts(cfg, state, NOW + timedelta(minutes=20))  # the service is down
        self.assertEqual((out["http"], out["accounts"]), (502, 9))  # the last count, and a red light
        self.assertEqual(state["accounts_since"], "2026-12-18")
        light = next(l for l in c.lights({"ops": {"accounts": out}}, NOW) if l["key"] == "accounts")
        self.assertEqual(light["level"], "bad")
        ok = next(l for l in c.lights({"ops": {"accounts": dict(out, http=200)}}, NOW) if l["key"] == "accounts")
        self.assertEqual(ok["level"], "ok")

    def test_last_good_part_is_kept_when_a_source_fails(self):
        with tempfile.TemporaryDirectory() as d:
            prev = {"subscribe": {"counts": {"pending": 1}}, "sources": {"subscribe": {"at": "2026-12-18T05:00:00+00:00", "error": None}}}
            Path(d, "snapshot.json").write_text(json.dumps(prev))
            cfg = dict(c.DEFAULTS, DATA_DIR=d, UMAMI_PSQL="false", NGINX_LOG=str(Path(d) / "x"), SUBSCRIBE_DB=str(Path(d) / "none.db"),
                       SUBSCRIBE_HEALTH="http://127.0.0.1:9/", AGENT_HEALTH="http://127.0.0.1:9/", ACCOUNT_COUNT="http://127.0.0.1:9/", CERT_HOSTS="",
                       GITHUB_EVERY_MINUTES="100000")
            Path(d, "state.json").write_text(json.dumps({"github_at": NOW.isoformat(), "github": {"workflows": []}}))
            snap = c.run(cfg, NOW)
            self.assertEqual(snap["subscribe"], {"counts": {"pending": 1}})
            self.assertEqual(snap["sources"]["subscribe"]["at"], "2026-12-18T05:00:00+00:00")
            self.assertTrue(snap["sources"]["subscribe"]["error"])


class ServerLoad(unittest.TestCase):
    """The server's load, connections and errors (12-30), from files like those on the Guangzhou server."""

    def fake_proc(self, d: Path, conns_443: int = 3, load: str = "0.52 0.40 0.31 1/300 999") -> Path:
        proc = d / "proc"
        (proc / "net").mkdir(parents=True)
        (proc / "loadavg").write_text(load + "\n")
        (proc / "meminfo").write_text("MemTotal:        7864320 kB\nMemFree:  100 kB\nMemAvailable:    4194304 kB\n")
        head = "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n"
        rows = [f"   {i}: 0100007F:01BB 0200007F:C350 01 00000000:00000000 00:00000000 00000000 0 0 1 1" for i in range(conns_443)]
        rows += ["   9: 00000000:01BB 00000000:0000 0A 00000000:00000000 00:00000000 00000000 0 0 1 1",   # listening, not counted
                 "  10: 0100007F:2229 0200007F:C351 01 00000000:00000000 00:00000000 00000000 0 0 1 1"]  # another port
        (proc / "net" / "tcp").write_text(head + "\n".join(rows) + "\n")
        (proc / "net" / "tcp6").write_text(head + "   0: 00000000000000000000000001000000:0050 00000000000000000000000001000000:C352 01 0 0 0 0 0 0 1 1\n")
        (proc / "net" / "route").write_text("Iface\tDestination\tGateway\nlo\t0000007F\t00000000\neth0\t00000000\t0100A8C0\n")
        self.write_dev(proc, 1_000_000)
        return proc

    @staticmethod
    def write_dev(proc: Path, tx: int) -> None:
        (proc / "net" / "dev").write_text(
            "Inter-|   Receive                                                |  Transmit\n"
            " face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed\n"
            "    lo: 500 5 0 0 0 0 0 0 999999999 5 0 0 0 0 0 0\n"
            f"  eth0: 2000 20 0 0 0 0 0 0 {tx} 30 0 0 0 0 0 0\n")

    def cfg(self, d: Path, **extra) -> dict:
        conf = d / "nginx.conf"
        conf.write_text("worker_processes auto;\n# worker_connections 99;\nevents {\n    worker_connections 768;\n}\n")
        err = d / "error.log"
        err.write_text("")
        return dict(c.DEFAULTS, PROC_DIR=str(self.fake_proc(d)), NGINX_CONF=str(conf), NGINX_ERROR_LOG=str(err),
                    DASHBOARD_KEY_FILE=str(d / "no.key"), **extra)

    @staticmethod
    def access(status: int, when: datetime) -> str:
        stamp = when.astimezone(c.BEIJING).strftime("%d/%b/%Y:%H:%M:%S %z")
        return f'1.2.3.4 - - [{stamp}] "GET / HTTP/1.1" {status} 10 "-" "TencentCdn"\n'

    def test_connections_load_memory_and_the_nginx_limit(self):
        with tempfile.TemporaryDirectory() as t:
            d = Path(t)
            out = c.update_load(self.cfg(d), {}, NOW)
            self.assertEqual(out["connections"], 4)  # three on 443, one on 80; the listening socket and port 8745 left out
            self.assertEqual(out["load"], [0.52, 0.40, 0.31])
            self.assertEqual(out["mem"], {"total_mb": 7680, "available_mb": 4096})
            cpus = os.cpu_count() or 1
            self.assertEqual(out["capacity"], {"worker_connections": 768, "workers": cpus, "limit": 768 * cpus})
            self.assertEqual(len(out["series"]), 288)
            self.assertEqual(out["series"][-1]["conn"], 4)
            self.assertIsNone(out["series"][0]["conn"])  # no reading 24 hours ago: unknown, not zero
            self.assertIsNone(c.nginx_capacity(d / "missing.conf", 2))
            (d / "n2.conf").write_text("worker_processes 3;\n")
            self.assertEqual(c.nginx_capacity(d / "n2.conf", 2)["limit"], 3 * 512)

    def test_server_errors_and_not_enough_connections_by_the_minute(self):
        with tempfile.TemporaryDirectory() as t:
            d = Path(t)
            cfg = self.cfg(d)
            state: dict = {}
            lines = [self.access(200, NOW - timedelta(minutes=2)), self.access(504, NOW - timedelta(minutes=2)),
                     self.access(502, NOW - timedelta(minutes=30)), self.access(499, NOW - timedelta(minutes=1)),
                     self.access(500, NOW - timedelta(days=2))]  # older than a day: dropped
            c.count_status_minutes(state, lines, NOW)
            local = lambda dt: dt.astimezone().strftime("%Y/%m/%d %H:%M:%S")  # the error log is in the server's own time
            Path(cfg["NGINX_ERROR_LOG"]).write_text(
                f"{local(NOW - timedelta(minutes=1))} [alert] 1#1: 768 worker_connections are not enough\n"
                f"{local(NOW - timedelta(minutes=1))} [alert] 1#1: 768 worker_connections are not enough\n"
                f"{local(NOW - timedelta(minutes=40))} [alert] 2#2: 768 worker_connections are not enough\n"
                f"{local(NOW - timedelta(minutes=1))} [error] 1#1: upstream timed out\n")
            out = c.update_load(cfg, state, NOW)
            self.assertEqual(out["last5"], {"requests": 3, "s5xx": 1, "s504": 1, "s499": 1, "not_enough": 2, "probe": 0})
            self.assertEqual(out["last60"]["s5xx"], 2)
            self.assertEqual(out["last60"]["not_enough"], 3)
            self.assertEqual(sum(p["not_enough"] for p in out["series"]), 3)
            again = c.update_load(cfg, state, NOW + timedelta(minutes=1))  # the log is read from where it stopped
            self.assertEqual(again["last60"]["not_enough"], 3)
            self.assertTrue(all(k >= c.minute_key(NOW - timedelta(days=1)) for k in state["load_minutes"]))

    def test_probes_are_told_from_ordinary_requests(self):
        ua = "round8-files-authz-probe/1.0"
        browser = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36"
        # The request lines of 2027-01-01's probe, as nginx logged them.
        for request in ("GET /files/arxiv/../journals/sj/2026-12/21-appendix.pdf HTTP/1.1",
                        "GET /files/arxiv/%2e%2e/journals/sj/2026-12/21-appendix.pdf HTTP/1.1",
                        "GET /files/arxiv/%252e%252e/journals/sj/2026-12/21-appendix.pdf HTTP/1.1",
                        "GET /code-previews//..//..//..//..//etc/passwd HTTP/1.1",
                        "GET /pdf-covers/%2E%2E/%2e%2e/etc/passwd HTTP/1.1",
                        "GET /.git/config HTTP/1.1", "GET /.env HTTP/1.1"):
            self.assertTrue(c.is_probe(request, browser), request)
        self.assertTrue(c.is_probe("GET /account/api/admin/readers HTTP/2.0", "r8-account-authz/1.0"))
        self.assertTrue(c.is_probe("GET /account/api/admin/stats HTTP/2.0", "curl/8.21.0"))
        # The platform's own browser on the admin page, and what readers ask for every day.
        self.assertFalse(c.is_probe("GET /account/api/admin/readers HTTP/2.0", browser))
        for request in ("GET /files/journals/sj/2026-12/21-appendix.pdf HTTP/2.0", "GET /account/api/me HTTP/2.0",
                        "GET /library/paper/mwm-f92ed5f6/ HTTP/2.0", "GET /assets/chunks/a..b.js HTTP/2.0",
                        "GET /arxiv/paper/2611.15646/ HTTP/1.1", "GET /.well-known/security.txt HTTP/1.1",
                        "GET /files/%E8%B5%84%E6%96%99/a.pdf HTTP/2.0", "POST /account/api/password-login HTTP/2.0"):
            self.assertFalse(c.is_probe(request, ua), request)
        # By the minute, and into the alert once there are ten in an hour.
        state: dict = {}
        line = '203.0.113.9 - - [{}] "{}" 404 0 "-" "{}"'
        stamp = NOW.astimezone(c.BJ).strftime("%d/%b/%Y:%H:%M:%S %z") if hasattr(c, "BJ") else NOW.strftime("%d/%b/%Y:%H:%M:%S %z")
        lines = [line.format(stamp, "GET /files/arxiv/../x.pdf HTTP/1.1", ua)] * 9 + [line.format(stamp, "GET /about HTTP/1.1", browser)]
        c.count_status_minutes(state, lines, NOW)
        rows = list(state["load_minutes"].values())
        self.assertEqual([sum(r.get(k, 0) for r in rows) for k in ("requests", "probe")], [10, 9])
        base = {"connections": 1, "capacity": None, "load": [0.1, 0, 0], "cpus": 2, "last5": {"not_enough": 0, "s5xx": 0}}
        self.assertEqual(c.gz_alerts(dict(base, last60={"probe": 9})), [])
        self.assertEqual(c.gz_alerts(dict(base, last60={"probe": 10})), [{"kind": "gz_probe", "value": 10, "window": 60}])
        self.assertEqual(c.gz_alerts(dict(base, last60={})), [])   # a state written before this count existed

    def test_alerts_go_to_the_account_service_once_an_hour_and_only_with_the_key(self):
        from unittest import mock
        with tempfile.TemporaryDirectory() as t:
            d = Path(t)
            cfg = self.cfg(d)
            load = c.update_load(cfg, {}, NOW)
            load = dict(load, connections=load["capacity"]["limit"], last5=dict(load["last5"], not_enough=4, s5xx=31), load=[99.0, 1, 1])
            kinds = [a["kind"] for a in c.gz_alerts(load)]
            self.assertEqual(kinds, ["gz_connections", "gz_not_enough", "gz_5xx", "gz_load"])
            state: dict = {}
            with mock.patch.object(c, "account_call") as call:
                self.assertEqual(c.send_alerts(cfg, state, load, NOW), [])  # no key: nothing sent
                (d / "no.key").write_text("k" * 40)
                self.assertEqual(c.send_alerts(cfg, state, load, NOW), kinds)
                self.assertEqual(call.call_args_list[0].args[2], {"kind": "gz_connections", "value": load["connections"], "limit": load["capacity"]["limit"]})
                self.assertEqual(c.send_alerts(cfg, state, load, NOW + timedelta(minutes=30)), [])
                self.assertEqual(c.send_alerts(cfg, state, load, NOW + timedelta(minutes=61)), kinds)
                self.assertEqual(c.send_alerts(dict(cfg, ALERTS="0"), {}, load, NOW), [])
            calm = c.update_load(cfg, {}, NOW)
            self.assertEqual(c.gz_alerts(calm), [])

    def test_the_key_is_sent_to_the_account_service_and_a_missing_one_says_so(self):
        from unittest import mock
        with tempfile.TemporaryDirectory() as t:
            d = Path(t)
            cfg = self.cfg(d)
            with self.assertRaises(LookupError):
                c.account_call(cfg, cfg["ACCOUNT_STATS_URL"])
            (d / "no.key").write_text("k" * 40 + "\n")
            seen = []

            class Answer:
                status = 200
                def __enter__(self): return self
                def __exit__(self, *a): return False
                def read(self, n): return b'{"mail": {"recipients": 3}}'
            with mock.patch.object(c.urllib.request, "urlopen", side_effect=lambda req, timeout: seen.append(req) or Answer()):
                self.assertEqual(c.account_call(cfg, cfg["ACCOUNT_STATS_URL"]), {"mail": {"recipients": 3}})
                c.account_call(cfg, cfg["ACCOUNT_ALERT_URL"], {"kind": "gz_5xx", "value": 40})
            self.assertEqual(seen[0].get_header("X-dashboard-key"), "k" * 40)
            self.assertEqual((seen[0].get_method(), seen[1].get_method()), ("GET", "POST"))
            self.assertEqual(json.loads(seen[1].data), {"kind": "gz_5xx", "value": 40})

    def test_lights_for_the_load_and_the_codes(self):
        load = {"cpus": 2, "load": [0.5, 0.4, 0.3], "connections": 300, "capacity": {"limit": 1536},
                "last5": {"s5xx": 0, "not_enough": 0}, "last60": {"s5xx": 0, "not_enough": 0}}
        def light(key, ops, subscribe=None):
            return next(l for l in c.lights({"ops": ops, "subscribe": subscribe}, NOW) if l["key"] == key)
        self.assertEqual(light("load", {"load": load})["level"], "ok")
        self.assertEqual(light("load", {"load": dict(load, connections=1200)})["level"], "warn")
        self.assertEqual(light("load", {"load": dict(load, last5={"s5xx": 0, "not_enough": 3}, last60={"s5xx": 0, "not_enough": 3})})["level"], "bad")
        self.assertIn("「连接数不够」3 次", light("load", {"load": dict(load, last60={"s5xx": 0, "not_enough": 3})})["text"])
        self.assertEqual(light("load", {"errors": {"load": "FileNotFoundError"}})["level"], "unknown")
        mail = {"recipients": 10, "limit": 150, "resets_at": "2026-12-19T00:00:00.000Z", "mailer": {"suspect": False},
                "hours": [{"limited": {"address_hour": 2}}]}
        ok = light("codes", {"singapore": {"mail": mail}})
        self.assertEqual(ok["level"], "ok")
        self.assertIn("北京时间 08:00 清零", ok["text"])
        self.assertEqual(light("codes", {"singapore": {"mail": dict(mail, recipients=120)}})["level"], "warn")
        self.assertEqual(light("codes", {"singapore": {"mail": dict(mail, recipients=150)}})["level"], "bad")
        self.assertEqual(light("codes", {"singapore": {"mail": dict(mail, mailer={"suspect": True})}})["level"], "bad")
        self.assertEqual(light("codes", {"errors": {"singapore": "LookupError: 没有看板钥匙"}})["level"], "unknown")
        # one mailbox: the digest's confirmations and the codes add up against Feishu's limit
        both = light("mail", {"singapore": {"mail": dict(mail, recipients=150)}}, {"mail_today": {"recipients": 40, "limit": 200}})
        self.assertEqual(both["level"], "warn")
        self.assertIn("已发给 190 个收件人", both["text"])

    def test_an_old_state_file_and_a_server_without_proc_still_give_a_snapshot(self):
        with tempfile.TemporaryDirectory() as t:
            d = Path(t)
            cfg = dict(c.DEFAULTS, DATA_DIR=t, UMAMI_PSQL="false", NGINX_LOG=str(d / "none.log"), SUBSCRIBE_DB=str(d / "none.db"),
                       SITE_STATS_JSON=str(d / "none.json"), SYNC_LOG=str(d / "none.log"), SUBSCRIBE_HEALTH="http://127.0.0.1:9/",
                       AGENT_HEALTH="http://127.0.0.1:9/", ACCOUNT_COUNT="http://127.0.0.1:9/", CERT_HOSTS="", GITHUB_EVERY_MINUTES="100000",
                       PROC_DIR=str(d / "no-proc"), DASHBOARD_KEY_FILE=str(d / "no.key"))
            Path(t, "state.json").write_text(json.dumps({"github_at": NOW.isoformat(), "github": {"workflows": []}, "log_cursor": {}}))
            snap = c.run(cfg, NOW)
            self.assertIn("load", snap["ops"]["errors"])
            self.assertIn("没有看板钥匙", snap["ops"]["errors"]["singapore"])
            levels = {l["key"]: l["level"] for l in snap["lights"]}
            self.assertEqual((levels["load"], levels["codes"]), ("unknown", "unknown"))

    def test_outgoing_bandwidth_by_the_minute_judged_only_once_the_limit_is_set(self):
        with tempfile.TemporaryDirectory() as t:
            d = Path(t)
            cfg = self.cfg(d)
            state: dict = {}
            first = c.update_load(cfg, state, NOW)
            self.assertIsNone(first["bandwidth"]["mbps"])  # nothing to compare with yet
            self.assertEqual(first["bandwidth"]["iface"], "eth0")  # the default route's, not lo
            self.assertNotIn("errors", first)
            self.write_dev(Path(cfg["PROC_DIR"]), 1_000_000 + 150_000_000)  # 150 MB in a minute: 20 Mbit/s
            out = c.update_load(cfg, state, NOW + timedelta(minutes=1))
            self.assertEqual(out["bandwidth"]["mbps"], 20.0)
            self.assertEqual(out["bandwidth"]["peak60"], 20.0)
            self.assertIsNone(out["bandwidth"]["limit"])
            self.assertEqual(out["series"][-1]["mbps"], 20.0)
            self.assertFalse([a for a in c.gz_alerts(out) if a["kind"] == "gz_bandwidth"])
            capped = c.update_load(dict(cfg, BANDWIDTH_MBPS="20"), state, NOW + timedelta(minutes=2))
            self.assertEqual(capped["bandwidth"]["mbps"], 0.0)  # the counter did not move: nothing sent
            self.assertEqual(capped["bandwidth"]["limit"], 20.0)
            self.write_dev(Path(cfg["PROC_DIR"]), 1_000_000 + 300_000_000)
            capped = c.update_load(dict(cfg, BANDWIDTH_MBPS="20"), state, NOW + timedelta(minutes=3))
            self.assertEqual([a["kind"] for a in c.gz_alerts(capped) if a["kind"] == "gz_bandwidth"], ["gz_bandwidth"])
            self.write_dev(Path(cfg["PROC_DIR"]), 5)  # the counter went back (a restart): no number, no error
            self.assertIsNone(c.update_load(cfg, state, NOW + timedelta(minutes=4))["bandwidth"]["mbps"])
            self.assertIsNone(c.bandwidth_limit({"BANDWIDTH_MBPS": "abc"}))


class AgentGaps(unittest.TestCase):
    def test_the_gap_report_joins_the_agent_report_and_is_optional(self):
        with tempfile.TemporaryDirectory() as tmp:
            report, gaps = Path(tmp) / "30d.json", Path(tmp) / "gaps.json"
            report.write_text(json.dumps({"totals": {"calls": 3}}), encoding="utf-8")
            data = c.collect_agent({"AGENT_REPORT": str(report)}, NOW)
            self.assertNotIn("paper_gaps", data)
            gaps.write_text(json.dumps({"total": 1, "checks": 2, "reports": 1, "index_loaded": True, "period": {"days": 30},
                                        "gaps": [{"title": "A New SSRN Paper", "times": 1}]}), encoding="utf-8")
            data = c.collect_agent({"AGENT_REPORT": str(report), "AGENT_GAPS": str(gaps)}, NOW)
            self.assertEqual(data["paper_gaps"]["total"], 1)
            self.assertEqual(data["paper_gaps"]["rows"][0]["title"], "A New SSRN Paper")


if __name__ == "__main__":
    unittest.main()
