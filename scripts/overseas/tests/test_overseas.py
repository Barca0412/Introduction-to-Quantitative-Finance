"""python3 -m unittest scripts.overseas.tests.test_overseas -v"""

import unittest
from datetime import date

from scripts.overseas import collect, describe, site_data

AQR_LIST = """
<h2><a href="/Insights/Research/Journal-Article/Deep-Learning" class="x">Deep Learning from Implied Volatility Surfaces</a> </h2>
<p class="article__date text-accent-v2"> November 1, 2026 </p>
<p class="article__summary text--small-v2">Using deep learning, this paper uncovers information.</p>
<h2><a href="/Insights/Research/Working-Paper/Tax" >The Tax Benefits of Pre-Tax Alpha</a></h2>
<p class="article-date text-accent-v2"> March 18, 2026 </p>
"""
AQR = {"id": "aqr", "name": "AQR", "name_en": "AQR", "home": "h", "kind": "list_dated",
       "config": {"url": "https://www.aqr.com/Insights/Research",
                  "pattern": collect.load_sources()[0]["config"]["pattern"]}}


class Response:
    def __init__(self, text, url="https://www.aqr.com/Insights/Research"):
        self.text, self.url, self.content = text, url, text.encode()


class Dates(unittest.TestCase):
    def test_formats(self):
        self.assertEqual(collect.parse_day(">2026-11-11T08:00:00.0000000Z"), date(2026, 11, 11))
        self.assertEqual(collect.parse_day("November 1, 2026"), date(2026, 11, 1))
        self.assertEqual(collect.parse_day("Sept. 3, 2026"), date(2026, 9, 3))
        self.assertEqual(collect.parse_day("11 Nov 2026"), date(2026, 11, 11))
        self.assertEqual(collect.parse_day("Mon, 24 Aug 2026 18:42:00 +0000"), date(2026, 8, 24))
        self.assertIsNone(collect.parse_day("May we help?"))
        self.assertIsNone(collect.parse_day(""))

    def test_page_info_prefers_the_sites_own_pattern_then_metadata(self):
        page = ('<meta property="og:title" content="Growth Holds | PIMCO"><meta name="description" content="A view.">'
                '<meta property="article:published_time" content="2026-10-06T00:00:00Z">'
                '<h4 class="author">By A</h4> <small class="date"> July 23, 2026</small>')
        self.assertEqual(collect.page_info(page), {"title": "Growth Holds", "summary": "A view.", "date": date(2026, 10, 6)})
        own = r'<h4 class="author">[^<]*</h4>\s*<small class="date">\s*([A-Z][a-z]+ \d{1,2}, 20\d\d)'
        self.assertEqual(collect.page_info(page, own)["date"], date(2026, 7, 23))
        self.assertIsNone(collect.page_info("<title>x</title>")["date"])


class Sources(unittest.TestCase):
    def test_every_source_is_complete(self):
        sources = collect.load_sources()
        self.assertGreaterEqual(len(sources), 10)
        for s in sources:
            self.assertIn(s["kind"], collect.FETCHERS)

    def test_aqr_list_carries_title_date_and_summary(self):
        rows = collect.list_dated(AQR, date(2026, 1, 1), lambda url, delay=0: Response(AQR_LIST))
        self.assertEqual(rows[0], ("https://www.aqr.com/Insights/Research/Journal-Article/Deep-Learning",
                                   "Deep Learning from Implied Volatility Surfaces", date(2026, 11, 1),
                                   "Using deep learning, this paper uncovers information."))
        self.assertEqual(rows[1][2], date(2026, 3, 18))


class Collect(unittest.TestCase):
    def test_window_known_items_and_undated_pages(self):
        source = {"id": "x", "name": "X", "name_en": "X", "home": "h", "kind": "list", "limit": 5,
                  "config": {"url": "https://x.com/list", "pattern": "^/r/"}}
        pages = {
            "https://x.com/list": '<a href="/r/new">n</a><a href="/r/old">o</a><a href="/r/nodate">d</a><a href="/r/known">k</a><a href="/about">a</a>',
            "https://x.com/r/new": '<title>New one</title><meta property="article:published_time" content="2026-12-01">',
            "https://x.com/r/old": '<title>Old</title><meta property="article:published_time" content="2024-01-01">',
            "https://x.com/r/nodate": '<title>No date</title>',
        }
        store = {"items": [{"id": collect.fetchers.item_id("https://x.com/r/known"), "src": "x", "date": "2026-11-01"}], "seen": {}}
        log = collect.collect_source(source, store, date(2025, 12, 12),
                                     lambda url, delay=0: Response(pages[url], url), today=date(2026, 12, 12))
        self.assertEqual(log["new"], 1)
        self.assertEqual(log["pages"], 3)
        self.assertEqual(store["items"][-1]["title"], "New one")
        self.assertEqual(sorted(store["seen"].values()), ["before the window", "no date"])

    def test_a_failing_site_is_logged_not_raised(self):
        def broken(url, delay=0):
            raise collect.fetchers.FetchError("HTTP 403")
        log = collect.collect_source(AQR, {"items": [], "seen": {}}, date(2026, 1, 1), broken)
        self.assertIn("403", log["error"])


class Describe(unittest.TestCase):
    ITEM = {"title": "Growth Holds, Risks Widen", "summary": "We expect 2% growth in 2027."}

    def test_valid_answer(self):
        out = describe.validate({"keep": True, "kind": "outlook", "title_zh": "增长延续，风险扩大",
                                 "zh": "我们预计 2027 年经济增长 2%。", "en": "Expects 2% growth in 2027 with wider risks."}, self.ITEM)
        self.assertEqual((out["kind"], out["title_zh"]), ("outlook", "增长延续，风险扩大"))
        self.assertEqual(describe.validate({"keep": False}, self.ITEM), {"keep": False})

    def test_rejected_answers(self):
        with self.assertRaises(describe.DescribeError):
            describe.validate({"keep": True, "kind": "news", "title_zh": "x", "zh": "x", "en": "x"}, self.ITEM)
        with self.assertRaises(describe.DescribeError):
            describe.validate({"keep": True, "kind": "memo", "zh": "x", "en": "x"}, self.ITEM)  # no title_zh
        with self.assertRaises(describe.DescribeError):
            describe.validate({"keep": True, "kind": "memo", "title_zh": "增长 3%", "zh": "增长", "en": "growth"}, self.ITEM)
        with self.assertRaises(describe.DescribeError):
            describe.validate({"keep": "yes"}, self.ITEM)


class SiteData(unittest.TestCase):
    def test_only_kept_items_however_old_newest_first(self):
        store = {"items": [
            {"id": "a", "src": "aqr", "title": "A", "url": "u1", "date": "2026-12-01", "keep": True, "kind": "paper", "zh": "甲", "en": "a"},
            {"id": "b", "src": "aqr", "title": "B", "url": "u2", "date": "2026-12-05", "keep": False},
            {"id": "c", "src": "aqr", "title": "C", "url": "u3", "date": "2024-01-01", "keep": True, "kind": "memo", "zh": "丙", "en": "c"},
            {"id": "d", "src": "aqr", "title": "D", "url": "u4", "date": "2026-12-09"},
        ], "seen": {}}
        sources = [{"id": "aqr", "name": "AQR", "name_en": "AQR", "home": "h"}]
        data = site_data.build(store, sources, date(2026, 12, 12))
        self.assertEqual([it["t"] for it in data["items"]], ["A", "C"], "no window: an article from 2024 stays listed")
        self.assertEqual(data["sources"][0]["count"], 2)
        preview = site_data.build(store, sources, date(2026, 12, 12), everything=True)
        self.assertEqual([it["t"] for it in preview["items"]], ["D", "A", "C"])


if __name__ == "__main__":
    unittest.main()
