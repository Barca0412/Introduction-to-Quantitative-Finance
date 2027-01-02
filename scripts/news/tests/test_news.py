"""AI x finance news: fetchers, gate, merge, enrichment checks, weekly draft, the news page data
and the release helpers (no network, no LLM).

    python3 -m unittest scripts.news.tests.test_news -v
"""

import json
import unittest
from datetime import datetime, timezone
from unittest import mock

import tempfile
from datetime import date
from pathlib import Path

from scripts.news import benchmark, collect, dedup, enrich, fetchers, picks, release, research, site_data, store, trial, weekly

SINCE = datetime(2026, 11, 15, tzinfo=timezone.utc)


def src(**kw):
    base = {"id": "s", "name": "来源", "group": "news_global", "lang": "en", "type": "rss", "gate": "ai", "config": {}}
    base.update(kw)
    return base


class FakeResponse:
    def __init__(self, content=b"", status=200, data=None, headers=None):
        self.content = content if isinstance(content, bytes) else content.encode("utf-8")
        self.status_code = status
        self._data = data
        self.headers = headers or {"content-type": "text/html; charset=utf-8"}
        self.encoding = "utf-8"

    @property
    def text(self):
        return self.content.decode("utf-8", "replace")

    def json(self):
        return self._data


def fake_http(pages):
    def http(url, delay=0, referer=""):
        if url not in pages:
            raise fetchers.FetchError(f"HTTP 404 for {url}")
        return pages[url]
    return http


RSS = """<?xml version="1.0"?><rss version="2.0"><channel><title>t</title>
<item><title>Bank rolls out AI agents</title><link>https://news.example.com/a?utm_source=rss</link>
<pubDate>Thu, 19 Nov 2026 10:00:00 GMT</pubDate><description>&lt;p&gt;A bank uses AI for 3 teams.&lt;/p&gt;</description></item>
<item><title>Old story</title><link>https://news.example.com/old</link><pubDate>Mon, 02 Nov 2026 10:00:00 GMT</pubDate></item>
</channel></rss>"""


class FetcherTest(unittest.TestCase):
    def test_normalize_url_and_id(self):
        a = fetchers.normalize_url("https://Example.com/x/?utm_source=a&id=2#top")
        self.assertEqual(a, "https://example.com/x?id=2")
        self.assertEqual(fetchers.item_id("https://example.com/x/"), fetchers.item_id("https://example.com/x?utm_medium=b"))

    def test_rss_keeps_recent_entries_as_plain_text(self):
        source = src(config={"url": "https://feed"})
        items = fetchers.fetch_rss(source, SINCE, fake_http({"https://feed": FakeResponse(RSS)}))
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["summary"], "A bank uses AI for 3 teams.")
        self.assertEqual(items[0]["published"], "2026-11-19T10:00:00Z")
        self.assertEqual(items[0]["date_kind"], "published")

    def test_rss_empty_feed_is_an_error(self):
        with self.assertRaises(fetchers.FetchError):
            fetchers.fetch_rss(src(config={"url": "https://feed"}), SINCE, fake_http({"https://feed": FakeResponse("<html></html>")}))

    def sitemap(self, urls, encoding="utf-8"):
        body = "".join(f"<url><loc>{u}</loc><lastmod>{m}</lastmod></url>" for u, m in urls)
        xml = f'<?xml version="1.0" encoding="{encoding.upper()}"?><urlset>{body}</urlset>'
        return FakeResponse(xml.encode(encoding))

    def test_sitemap_utf16_and_page_meta(self):
        page = ('<html><head><meta property="og:title" content="HSBC adds AI to payments">'
                '<meta name="description" content="Short text."></head></html>')
        pages = {"https://bank/sitemap.xml": self.sitemap([("https://bank/news/ai-payments", "2026-11-18"),
                                                            ("https://bank/careers/x", "2026-11-18")], "utf-16"),
                 "https://bank/news/ai-payments": FakeResponse(page)}
        source = src(type="sitemap", config={"url": "https://bank/sitemap.xml", "path": "/news/", "page_meta": True})
        items = fetchers.fetch_sitemap(source, SINCE, fake_http(pages))
        self.assertEqual([i["title"] for i in items], ["HSBC adds AI to payments"])
        self.assertEqual((items[0]["summary"], items[0]["date_kind"]), ("Short text.", "lastmod"))

    def test_sitemap_bulk_restamp_and_old_years_are_dropped(self):
        urls = [(f"https://am/newsroom/release-{n}", "2026-11-20") for n in range(20)]
        urls += [("https://am/newsroom/press-releases/2022/old-one", "2026-11-19"),
                 ("https://am/newsroom/real-new", "2026-11-19")]
        dated = '<meta property="article:published_time" content="2026-11-20T09:00:00Z">'
        pages = {"https://am/sitemap.xml": self.sitemap(urls),
                 "https://am/newsroom/release-3": FakeResponse(dated)}
        source = src(type="sitemap", config={"url": "https://am/sitemap.xml", "path": "/newsroom/", "page_meta": True})
        items = fetchers.fetch_sitemap(source, SINCE, fake_http(pages))
        urls_kept = sorted(i["url"] for i in items)
        # release-3 shows a real publish date; the other 19 re-stamped pages say nothing.
        self.assertEqual(urls_kept, ["https://am/newsroom/real-new", "https://am/newsroom/release-3"])

    def test_json_parsers(self):
        wscn = {"data": {"items": [{"resource_type": "article", "resource": {
            "title": "银行试用 AI 智能体", "uri": "https://wallstreetcn.com/articles/1", "display_time": 1795300000,
            "content_short": "摘要"}}, {"resource_type": "ad", "resource": {"title": "广告"}}]}}
        source = src(type="json", lang="zh", config={"url": "https://api", "parser": "wallstreetcn"})
        items = fetchers.fetch_json(source, SINCE, fake_http({"https://api": FakeResponse(data=wscn)}))
        self.assertEqual([i["title"] for i in items], ["银行试用 AI 智能体"])

        yicai = [{"NewsTitle": "人工智能重塑公募投研", "url": "/news/1.html", "CreateDate": "2026-11-21T21:07:00", "NewsNotes": "n"}]
        source = src(type="json", config={"url": "https://y", "parser": "yicai"})
        item = fetchers.fetch_json(source, SINCE, fake_http({"https://y": FakeResponse(data=yicai)}))[0]
        self.assertEqual(item["url"], "https://www.yicai.com/news/1.html")
        self.assertEqual(item["published"], "2026-11-21T13:07:00Z")  # Beijing time -> UTC

        sina = {"result": {"data": [{"title": "t", "url": "https://finance.sina.com.cn/1", "ctime": "1795300000", "intro": ""}]}}
        source = src(type="json", config={"url": "https://s", "parser": "sina"})
        self.assertEqual(len(fetchers.fetch_json(source, SINCE, fake_http({"https://s": FakeResponse(data=sina)}))), 1)

    def test_html_list_with_date_in_url(self):
        page = ('<a href="https://www.mpaypass.com.cn/news/202611/21152643.html" target="_blank">银行收反洗钱罚单，多人被罚</a>'
                '<a href="https://www.mpaypass.com.cn/news/202610/01100000.html">很早以前的一条新闻稿</a>')
        pattern = 'href="(https?://www\\.mpaypass\\.com\\.cn/news/(\\d{6})/(\\d{2})\\d+\\.html)"[^>]*>([^<]{6,120})<'
        source = src(type="html", config={"url": "https://m", "link_pattern": pattern})
        items = fetchers.fetch_html(source, SINCE, fake_http({"https://m": FakeResponse(page)}))
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["published"], "2026-11-21T04:00:00Z")

    def test_domestic_regulator_list_pages(self):
        """The patterns in sources.yaml against pieces of the real pages (2026-12-28)."""
        by_id = {s["id"]: s for s in store.load_sources()}
        pages = {
            "csrc": '<li class="li-height">\n  <a href="/csrc/c100028/c7680206/content.shtml" target="_blank"  >中国证监会就资本市场改革'
                    '发展稳定相关工作与中国人民银行等交流</a>\n  <span class="time">\n   12-25\n  </span>\n</li>'
                    '<li><a href="/csrc/c100121/c7678960/content.shtml">期货市场主要品种交易统计情况表</a><span class="time">12-21</span></li>',
            "sse": '<dd>\r\n <span>\r\n  2026-12-16\r\n </span>\r\n <a href="/aboutus/mediacenter/hotandd/c/c_20261216_10841002.shtml" '
                   'title="上交所党委传达学习贯彻中央经济工作会议精神" target="_blank">\r\n 上交所党委传达学习贯彻中央经济工作会议精神\r\n </a></dd>',
        }
        got = {}
        for sid, page in pages.items():
            source = by_id[sid]
            items = fetchers.fetch_html(source, SINCE, fake_http({source["config"]["url"]: FakeResponse(page)}))
            got[sid] = [(i["url"], i["published"][:10], i["title"][:6]) for i in items]
        self.assertEqual(got["csrc"], [("https://www.csrc.gov.cn/csrc/c100028/c7680206/content.shtml", "2026-12-25", "中国证监会就")])
        self.assertEqual(got["sse"], [("https://www.sse.com.cn/aboutus/mediacenter/hotandd/c/c_20261216_10841002.shtml", "2026-12-16", "上交所党委传")])

    def test_month_and_day_lists_get_the_year_on_or_before_today(self):
        pattern = '<a href="(?P<url>/n/\\d+)">(?P<title>[^<]+)</a><i>(?P<m>\\d{2})-(?P<d>\\d{2})</i>'
        page = '<a href="/n/1">年底发布的一条通知</a><i>12-30</i><a href="/n/2">新年发布的一条通知</a><i>01-02</i>'
        links = fetchers.html_links(pattern, page, datetime(2027, 1, 2, 9, tzinfo=fetchers.CST))
        self.assertEqual([(u, d.date().isoformat()) for u, _, d in links], [("/n/1", "2026-12-30"), ("/n/2", "2027-01-02")])

    def test_nfra_list(self):
        data = {"rptCode": 200, "data": {"total": 2, "rows": [
            {"docId": 1284111, "docTitle": "国家金融监督管理总局 最高人民法院 \n联合发布典型案例", "publishDate": "2026-12-25 16:57:38",
             "generaltype": "0", "docSummary": None}, {"docId": None, "docTitle": "x"}]}}
        source = src(type="json", lang="zh", config={"url": "https://nfra", "parser": "nfra"})
        items = fetchers.fetch_json(source, SINCE, fake_http({"https://nfra": FakeResponse(data=data)}))
        self.assertEqual([(i["title"], i["published"]) for i in items], [("国家金融监督管理总局 最高人民法院 联合发布典型案例", "2026-12-25T08:57:38Z")])
        self.assertEqual(items[0]["url"], "https://www.nfra.gov.cn/cn/view/pages/ItemDetail.html?docId=1284111&generaltype=0")

    def test_federal_register(self):
        data = {"count": 2, "results": [
            {"title": "Regulation Crypto Assets", "type": "Proposed Rule", "publication_date": "2026-08-21",
             "html_url": "https://www.federalregister.gov/documents/2026/08/21/2026-1/regulation-crypto-assets",
             "abstract": "The Commission is proposing rules.", "agencies": [{"name": "Securities and Exchange Commission"}]},
            {"title": "Whistleblower Incentives", "type": "Rule", "publication_date": "2026-12-23",
             "html_url": "https://www.federalregister.gov/documents/2026/12/23/2026-2/whistleblower", "abstract": None,
             "agencies": [{"name": "Treasury Department"}, {"raw_name": "no name"}, {"name": "Financial Crimes Enforcement Network"}]}]}
        source = src(type="json", config={"url": "https://fr", "parser": "federalregister"})
        items = fetchers.fetch_json(source, SINCE, fake_http({"https://fr": FakeResponse(data=data)}))
        self.assertEqual([(i["title"], i["published"][:10]) for i in items],
                         [("Whistleblower Incentives", "2026-12-23")])    # the August one is before SINCE
        self.assertTrue(items[-1]["summary"].startswith("Treasury Department、Financial Crimes Enforcement Network | Final rule"))

    def test_browser_items(self):
        source = src(type="browser", config={"url": "https://www.cls.cn/depth?id=1000", "base": "https://www.cls.cn"})
        items = fetchers.browser_items(source, [{"href": "/detail/1", "text": "Anthropic 创纪录 IPO"},
                                                {"href": "/detail/1", "text": "Anthropic 创纪录 IPO"},
                                                {"href": "/detail/2", "text": "短"}])
        self.assertEqual([(i["url"], i["date_kind"]) for i in items], [("https://www.cls.cn/detail/1", "first_seen")])


class StoreTest(unittest.TestCase):
    def test_sources_file_is_valid(self):
        sources = store.load_sources()
        self.assertEqual(len(sources), 65)
        self.assertEqual(len(store.shown_sources(sources)), 60)            # the 2026-12-28 trial ended 2027-01-02: 9 kept, 6 dropped
        self.assertEqual({s["id"] for s in sources if "trial" in s},       # third batch, on trial since 2027-01-02
                         {"iosco", "eiopa", "bank-of-canada", "federal-register", "sec"})
        self.assertTrue(all(s["trial"] == "2027-01-02" for s in sources if "trial" in s))
        self.assertEqual(sum(s.get("added") == "2027-01-02" for s in sources), 9)
        self.assertFalse({"guardian-tech", "blackrock"} & {s["id"] for s in sources})   # stopped 2026-12-28
        self.assertFalse({"frbsf", "eba", "szse", "prn-financial", "banking-dive", "payments-dive"} & {s["id"] for s in sources})   # dropped 2027-01-02
        by_id = {s["id"]: s for s in sources}
        self.assertTrue(by_id["bloomberg-markets"]["paywall"])
        self.assertTrue(by_id["g-research"]["official"])
        self.assertEqual({s["group"] for s in sources}, set(store.GROUPS))
        self.assertTrue(all(s.get("name_en") for s in sources))          # the English pages need them
        self.assertIn("AI_Finance@hfthnu.com", fetchers.HOST_USER_AGENTS["www.sec.gov"])   # SEC wants a contact e-mail

    def test_trial_and_added_must_be_dates(self):
        def load(extra):
            with tempfile.TemporaryDirectory() as tmp:
                path = Path(tmp) / "sources.yaml"
                path.write_text("sources:\n  - {id: a, name: A, group: quant, type: rss, gate: ai, config: {url: x}, " + extra + "}\n",
                                encoding="utf-8")
                return store.load_sources(path)
        self.assertEqual(load("trial: 2026-12-28")[0]["trial"], "2026-12-28")    # YAML's date becomes text
        with self.assertRaises(ValueError):
            load("trial: soon")
        with self.assertRaises(ValueError):
            load("trial: 2026-12-28, added: 2027-01-04")

    def test_visible_items_leave_out_trial_sources_and_what_came_before_added(self):
        sources = [{"id": "old"}, {"id": "new", "trial": "2026-12-28"}, {"id": "kept", "added": "2027-01-04"}]
        items = [{"id": "1", "source_id": "old", "day": "2026-12-01"}, {"id": "2", "source_id": "new", "day": "2026-12-29"},
                 {"id": "3", "source_id": "kept", "day": "2027-01-03"}, {"id": "4", "source_id": "kept", "day": "2027-01-04"}]
        self.assertEqual([i["id"] for i in store.visible_items(items, sources, lambda i: i["day"])], ["1", "4"])
        self.assertEqual([s["id"] for s in store.shown_sources(sources)], ["old", "kept"])

    def test_gate(self):
        item = {"title": "Bank deploys AI agents", "summary": ""}
        self.assertTrue(store.gate_pass(item, "ai"))
        self.assertTrue(store.gate_pass(item, "both"))
        self.assertFalse(store.gate_pass({"title": "Gold falls", "summary": ""}, "ai"))
        self.assertTrue(store.gate_pass({"title": "银行上线大模型客服", "summary": ""}, "both"))

    def test_merge_keeps_enrichment_and_upgrades_slug_titles(self):
        old = {"id": "a", "title": "Slug", "summary": "", "published": "2026-11-20T00:00:00Z",
               "date_kind": "lastmod", "relevance": 3}
        new = dict(old, title="Real title", date_kind="published", published="2026-11-19T08:00:00Z")
        items, added = store.merge([old], [new, {"id": "b", "published": "2026-11-19T00:00:00Z"}])
        self.assertEqual(added, 1)
        a = next(i for i in items if i["id"] == "a")
        self.assertEqual((a["title"], a["relevance"], a["date_kind"]), ("Real title", 3, "published"))

    def test_one_failing_source_does_not_stop_the_run(self):
        def ok(source, since, **kw):
            return [fetchers.make_item(source, "AI bank news", "https://x/1", SINCE)]

        def broken(source, since, **kw):
            raise fetchers.FetchError("HTTP 403")

        sources = [src(id="bad", type="html"), src(id="good")]
        items, log = collect.collect(sources, [], SINCE, fetch={"rss": ok, "html": broken})
        self.assertEqual([r["ok"] for r in log], [False, True])
        self.assertEqual(len(items), 1)
        self.assertTrue(items[0]["gate"])


ITEM = {"id": "i1", "title": "Wells Fargo makes customers liable for AI agent trades", "source_name": "华尔街见闻",
        "summary": "New terms take effect on Nov 24 for 2 account types.", "published": "2026-11-20T03:00:00Z", "gate": True}


def answer(**kw):
    base = {"relevance": 3, "reason_zh": "银行与 AI 智能体", "kind": "regulation", "finance_domains": ["credit-banking"],
            "summary_zh": "富国银行新协议 11 月 24 日生效，客户交给 AI 智能体的越权交易或由客户担责。",
            "summary_en": "Wells Fargo's new terms, effective Nov 24, may make customers liable for unauthorised AI agent trades.",
            "importance": 3,
            "event_key": "Wells Fargo AI-agent terms"}
    base.update(kw)
    return base


class EnrichTest(unittest.TestCase):
    def test_valid_answer(self):
        result, warnings = enrich.validate(answer(finance_domains=["credit-banking", "nope"]), ITEM)
        self.assertEqual(result["finance_domains"], ["credit-banking"])
        self.assertEqual(result["event_key"], "wells-fargo-ai-agent-terms")
        self.assertTrue(warnings)
        self.assertEqual((result["kind"], result["section"]), ("regulation", "regulation"))
        self.assertEqual(enrich.validate(answer(kind="institution"), ITEM)[0]["section"], "industry")

    def test_english_summary(self):
        with self.assertRaisesRegex(enrich.EnrichError, "summary_en has numbers"):
            enrich.validate(answer(summary_en="3 million customers are affected."), ITEM)
        with self.assertRaisesRegex(enrich.EnrichError, "summary_en is required"):
            enrich.validate(answer(summary_en=""), ITEM)
        # 亿 / 万 in a Chinese source may become billion / million in English.
        cn = dict(ITEM, title="券商合计出资约95.20亿元参投 DeepSeek", summary="")
        result, _ = enrich.validate(answer(summary_zh="券商合计出资约95.20亿元参投 DeepSeek。",
                                           summary_en="Brokers put about 9.52 billion yuan into DeepSeek."), cn)
        self.assertIn("9.52", result["summary_en"])

    def test_invented_numbers_are_rejected(self):
        with self.assertRaisesRegex(enrich.EnrichError, "numbers not in"):
            enrich.validate(answer(summary_zh="富国银行 3 亿客户受影响。"), ITEM)

    def test_bad_fields_are_rejected(self):
        for bad in (answer(relevance=5), answer(kind="other"), answer(summary_en="x" * 300), answer(summary_zh=""), answer(summary_zh="长" * 100)):
            with self.assertRaises(enrich.EnrichError):
                enrich.validate(bad, ITEM)
        # Not relevant: no summary needed.
        enrich.validate(answer(relevance=0, summary_zh=""), ITEM)

    def test_needs_enrich_and_failures(self):
        item = dict(ITEM)
        self.assertTrue(enrich.needs_enrich(item))
        for _ in range(enrich.MAX_ATTEMPTS):
            enrich.record_failure(item, "bad json")
        self.assertFalse(enrich.needs_enrich(item))
        self.assertFalse(enrich.needs_enrich(dict(ITEM, gate=False)))

    def test_apply_answers(self):
        items = [dict(ITEM)]
        done, errors = enrich.apply_answers(items, {"i1": answer(), "zz": answer()}, by="reviewer")
        self.assertEqual((done, len(errors)), (1, 1))
        self.assertEqual(items[0]["enrich"]["by"], "reviewer")
        self.assertFalse(enrich.needs_enrich(items[0]))


def enriched(n, key, group="news_global", section="industry", importance=1, published="2026-11-18T02:00:00Z", **kw):
    item = {"id": f"id{n}", "source_name": f"源{n}", "group": group, "url": f"https://s{n}.example.com/a",
            "published": published, "title": "t", "summary": "", "relevance": 3, "section": section,
            "finance_domains": ["trading"], "summary_zh": f"事件{key}。", "importance": importance,
            "event_key": key, "enrich": {"version": enrich.ENRICH_VERSION, "by": "test"}}
    item.update(kw)
    return item


class WeeklyTest(unittest.TestCase):
    week = "2026-11-16"

    def test_week_uses_beijing_time(self):
        late_sunday_utc = enriched(1, "a", published="2026-11-22T17:00:00Z")   # Monday 01:00 in Beijing
        sunday = enriched(2, "b", published="2026-11-22T15:00:00Z")            # Sunday 23:00 in Beijing
        self.assertEqual([i["id"] for i in weekly.week_items([late_sunday_utc, sunday], self.week)], ["id2"])

    def test_events_merge_reports_and_lead_with_official_source(self):
        items = [enriched(1, "ipo", importance=3), enriched(2, "ipo", group="ai", importance=2),
                 enriched(3, "rule", section="regulation", importance=2), enriched(4, "small"),
                 enriched(5, "weak", relevance=1)]
        evts = weekly.events(weekly.week_items(items, self.week))
        self.assertEqual([e["key"] for e in evts], ["ipo", "rule", "small"])
        self.assertEqual(evts[0]["lead"]["group"], "ai")
        self.assertEqual(len(evts[0]["reports"]), 2)

    def test_draft(self):
        items = [enriched(n, f"e{n}", importance=3 if n < 5 else 1, section="regulation" if n == 5 else "industry")
                 for n in range(1, 7)]
        with mock.patch("scripts.arxiv_radar.config.LLM_API_KEY", ""):
            text = weekly.build(items, self.week, "### 本周必读\n\n- 论文", ["研究部分取自 x"], 23)
        self.assertIn("机器起草，待人工审核", text)
        self.assertIn("status: draft", text)
        self.assertNotIn("三件大事", text)
        top, rest = text.split("## 产业资讯")
        # Without the LLM: the importance-3 events lead (here 4 of them, never more than 5).
        self.assertEqual(sum(1 for l in top.splitlines() if l.startswith("**")), 4)
        self.assertIn("「交易与执行」", top)
        self.assertIn("- 「交易与执行」 事件e6。来源：[源6](https://s6.example.com/a)", rest)
        self.assertIn("[源5](https://s5.example.com/a)", rest.split("## 监管与政策")[1])
        self.assertIn("本周要闻：没有调用大模型，按固定规则选出 4 条", text)
        self.assertIn("## 研究", text)

    def test_pick_top_uses_the_llm_ids_only(self):
        evts = weekly.events(weekly.week_items([enriched(n, f"e{n}") for n in range(1, 4)], self.week))
        with mock.patch.object(picks, "_ask", new=mock.Mock(return_value=None)), \
                mock.patch("scripts.arxiv_radar.config.LLM_API_KEY", "k"), \
                mock.patch.object(picks.asyncio, "run", return_value=(["e2"], "最重要")):
            top, how = weekly.pick_top(evts, use_llm=True)
        self.assertEqual([e["key"] for e in top], ["e2"])
        self.assertIn("大模型选出 1 条", how)

    def test_check_picks(self):
        valid = ["a", "b", "c", "d", "e", "f"]
        self.assertEqual(picks.check_picks({"ids": ["b", "a", "b"]}, valid), ["b", "a"])
        for bad in ({"ids": []}, {"ids": ["x"]}, {"ids": valid}, {"pick": ["a"]}):
            with self.assertRaises(ValueError):
                picks.check_picks(bad, valid)

    def test_paper_sections(self):
        body = "## 本周概况\n\n收录 3 篇。\n\n## 值得关注的方向\n\n段落\n\n## 谁在做\n\n图\n\n## 本周必读\n\n### [A](https://arxiv.org/abs/1)\n"
        out = weekly.paper_sections(body)
        self.assertNotIn("本周概况", out)
        self.assertNotIn("谁在做", out)
        self.assertIn("### 值得关注的方向", out)
        self.assertIn("#### [A](https://arxiv.org/abs/1)", out)


def paper(pid, methods, domains=("asset-pricing",), rel=3, day="2026-11-17"):
    return {"id": pid, "title": f"P{pid}: a long title about something", "published_date": day, "relevance": rel,
            "methods": list(methods), "finance_domains": list(domains), "tldr_zh": f"论文{pid}一句话。",
            "points_zh": {"result": "结果。"}, "abs_link": f"https://arxiv.org/abs/{pid}", "authors": [{"name": "A"}],
            "institutions": [{"name": "Yale University", "type": "education"}] if pid == "2" else []}


class ResearchTest(unittest.TestCase):
    def test_groups_by_ai_method_with_finance_tags(self):
        papers = [paper("1", ["llm-agent", "llm"]), paper("2", ["deep-ts"], ["trading"]),
                  paper("3", ["econometrics", "llm"], rel=2), paper("4", ["rl"], [], rel=2),
                  paper("9", ["llm"], day="2026-11-25")]                    # next week
        with mock.patch("scripts.arxiv_radar.config.LLM_API_KEY", ""):
            text, how = research.build(papers, "2026-11-16", use_llm=False)
        self.assertIn("本周论文雷达收录 4 篇", text)
        self.assertIn("### 本周必读", text)
        self.assertIn("「资产定价与因子」「大模型与智能体」", text)           # must-read: area + method
        self.assertIn("### 强化学习", text)
        self.assertIn("- [P4](https://quant.hfthnu.com/arxiv/papers#paper=4)：论文4一句话。", text)  # no area: no tag
        self.assertNotIn("arxiv.org/abs", text)                           # papers open on our site
        self.assertNotIn("{", text)
        self.assertIn("### 机器学习与计量方法", text)                     # first listed method decides
        self.assertNotIn("abs/9", text)
        self.assertNotIn("候选论文", text)
        self.assertIn("固定规则", how)

    def test_paper_line_ends_with_institutions(self):
        line = research.paper_line(paper("2", ["deep-ts"], ["trading"]))
        self.assertTrue(line.startswith("- 「交易与执行」 [P2](https://quant.hfthnu.com/arxiv/papers#paper=2)：论文2一句话。（机构："))
        self.assertTrue(line.endswith("）"))

    def test_method_group(self):
        self.assertEqual(research.method_group({"methods": ["graph"]}), "深度学习与时序模型")
        self.assertEqual(research.method_group({"methods": []}), "机器学习与计量方法")


def scored(n, key, day, kind="institution", importance=1, group="news_global", source_id="cnbc-tech", **kw):
    item = {"id": f"n{n}", "source_id": source_id, "source_name": f"来源{n}", "group": group, "lang": "en",
            "title": f"title {n}", "url": f"https://example.com/{n}", "summary": "", "gate": True,
            "published": f"{day}T02:00:00Z", "relevance": 3, "kind": kind,
            "section": "regulation" if kind == "regulation" else "industry", "finance_domains": [],
            "summary_zh": f"第{n}件事。", "summary_en": f"Story {n}.", "importance": importance, "event_key": key,
            "enrich": {"version": enrich.ENRICH_VERSION, "by": "test"}}
    item.update(kw)
    return item


class SiteDataTest(unittest.TestCase):
    def setUp(self):
        patcher = mock.patch.object(site_data, "source_info", return_value={
            "cnbc-tech": {"name_en": "CNBC", "official": False, "paywall": False},
            "fed-press": {"name_en": "Federal Reserve", "official": True, "paywall": False},
            "bloomberg-markets": {"name_en": "Bloomberg", "official": False, "paywall": True}})
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_events_weeks_and_links(self):
        items = [scored(1, "fed-ai", "2026-12-01", kind="regulation", importance=3, group="regulator", source_id="fed-press"),
                 scored(2, "fed-ai", "2026-12-02"),                       # same event, a newspaper
                 scored(3, "bank-ai", "2026-12-03"),
                 scored(4, "old", "2026-11-20"),                          # before NEWS_SINCE: not published
                 scored(5, "noise", "2026-12-03", relevance=1),           # not relevant enough
                 dict(scored(6, "unscored", "2026-12-03"), enrich={})]    # not scored yet
        picks_store = {}
        data = site_data.build(items, picks_store, date(2026, 12, 4), use_llm=False, n_sources=38)
        self.assertEqual([w["id"] for w in data["weeks"]], ["2026-w49"])
        week = data["weeks"][0]
        self.assertEqual((week["issue"], week["events"], week["relevant"], week["current"]), (1, 2, 3, True))
        fed = next(e for e in data["events"] if e["key"] == "fed-ai")
        self.assertEqual(fed["kind"], "regulation")
        self.assertEqual([l["name_en"] for l in fed["links"]], ["Federal Reserve", "CNBC"])   # official first
        self.assertTrue(fed["links"][0]["official"])
        self.assertFalse(fed["links"][1]["official"])
        self.assertEqual(fed["day"], "2026-12-01")
        self.assertEqual(week["picks"], ["fed-ai"])                    # fixed rule: importance 3
        self.assertFalse(picks_store["2026-w49"]["final"])

    def test_sources_on_trial_are_left_out_of_the_site(self):
        sources = [{"id": "cnbc-tech", "group": "news_global"}, {"id": "boj", "group": "regulator", "trial": "2026-12-01"}]
        items = [scored(1, "bank-ai", "2026-12-02"),
                 scored(2, "bank-ai", "2026-12-02", source_id="boj", group="regulator"),   # same story: no extra link
                 scored(3, "boj-speech", "2026-12-03", source_id="boj", group="regulator")]  # only on trial: no story
        data = site_data.build(items, {}, date(2026, 12, 4), use_llm=False, source_list=sources)
        self.assertEqual([e["key"] for e in data["events"]], ["bank-ai"])
        self.assertEqual(len(data["events"][0]["links"]), 1)
        self.assertEqual((data["weeks"][0]["collected"], data["weeks"][0]["sources"]), (1, 1))

    def test_picks_of_a_finished_week_are_kept(self):
        items = [scored(1, "a", "2026-12-01", importance=3), scored(2, "b", "2026-12-02")]
        stored = {"2026-w49": {"ids": ["b"], "how": "大模型选出 1 条", "final": True}}
        data = site_data.build(items, stored, date(2026, 12, 8), use_llm=False)
        self.assertEqual([w["id"] for w in data["weeks"]], ["2026-w50", "2026-w49"])   # newest first
        self.assertEqual(data["weeks"][1]["picks"], ["b"])
        self.assertFalse(data["weeks"][1]["current"])
        self.assertEqual(data["weeks"][0]["issue"], 2)

    def test_links_put_the_official_release_then_the_earliest_report_first(self):
        items = [scored(1, "a", "2026-12-02"),
                 scored(2, "a", "2026-12-01", source_id="bloomberg-markets", published="2026-12-01T09:00:00Z"),
                 scored(3, "b", "2026-12-02"),
                 scored(4, "b", "2026-12-03", group="regulator", source_id="fed-press", date_kind="first_seen")]
        data = site_data.build(items, {}, date(2026, 12, 4), use_llm=False)
        a = next(e for e in data["events"] if e["key"] == "a")
        self.assertEqual([l["name_en"] for l in a["links"]], ["Bloomberg", "CNBC"])
        self.assertEqual((a["origin"], a["links"][0]["published"]), ("earliest", "2026-12-01T09:00:00Z"))
        b = next(e for e in data["events"] if e["key"] == "b")
        self.assertEqual((b["origin"], b["links"][0]["name_en"], b["links"][0]["approx"]), ("official", "Federal Reserve", True))
        self.assertNotIn("approx", b["links"][1])
        self.assertNotIn("_items", b)

    def test_page_ids_are_kept_across_runs_and_merges(self):
        ids = {}
        items = [scored(1, "fed-ai", "2026-12-02"), scored(2, "fed-speech", "2026-12-01"), scored(3, "Bank AI!", "2026-12-03")]
        data = site_data.build(items, {}, date(2026, 12, 3), use_llm=False, ids=ids)
        self.assertEqual(sorted(e["id"] for e in data["events"]),
                         ["2026-12-01-fed-speech", "2026-12-02-fed-ai", "2026-12-03-bank-ai"])
        self.assertEqual(data["redirects"], {})
        # the next day both Fed stories are one event (a report merged them) and an earlier report joins
        merged = [dict(i, event_key="fed-ai") if i["id"] in ("n1", "n2") else i for i in items] + [scored(4, "fed-ai", "2026-11-30")]
        data = site_data.build(merged, {}, date(2026, 12, 4), use_llm=False, ids=ids)
        fed = next(e for e in data["events"] if e["key"] == "fed-ai")
        self.assertEqual(fed["day"], "2026-11-30")
        # both old ids were first given on 12-03; the alphabetically first one is kept, the other redirects
        self.assertEqual(fed["id"], "2026-12-01-fed-speech")
        self.assertEqual(data["redirects"], {"2026-12-02-fed-ai": "2026-12-01-fed-speech"})
        # split again: the part without a free id gets its old id back from the redirect list
        data = site_data.build(items, {}, date(2026, 12, 5), use_llm=False, ids=ids)
        self.assertEqual(sorted(e["id"] for e in data["events"]),
                         ["2026-12-01-fed-speech", "2026-12-02-fed-ai", "2026-12-03-bank-ai"])
        self.assertEqual(data["redirects"], {})

    def test_page_ids_never_collide(self):
        # the same event key in two weeks, and a new id that is already taken by another page
        items = [scored(1, "openai-ipo", "2026-12-01"), scored(2, "openai-ipo", "2026-12-08")]
        ids = {"ids": {"2026-12-08-openai-ipo": "2026-12-08"}, "items": {}}
        data = site_data.build(items, {}, date(2026, 12, 9), use_llm=False, ids=ids)
        self.assertEqual(sorted(e["id"] for e in data["events"]), ["2026-12-01-openai-ipo", "2026-12-08-openai-ipo-2"])
        self.assertEqual(site_data.page_id("2026-12-01", "x" * 80), "2026-12-01-" + "x" * 60)
        self.assertEqual(site_data.page_id("2026-12-01", "--"), "2026-12-01-story")

    def test_old_items_without_kind(self):
        self.assertEqual(site_data.kind_of({"section": "regulation"}), "regulation")
        self.assertEqual(site_data.kind_of({"section": "industry"}), "institution")
        self.assertEqual(site_data.week_id("2026-12-28"), "2026-w53")


class TrialTest(unittest.TestCase):
    def test_report_counts_what_each_source_on_trial_would_add(self):
        sources = [{"id": "cnbc-tech", "name": "CNBC", "group": "news_global"},
                   {"id": "boj", "name": "日本央行", "group": "regulator", "trial": "2026-12-28"},
                   {"id": "scmp", "name": "南华早报", "group": "news_global", "trial": "2026-12-28"}]
        at = {"fetched_at": "2026-12-28T03:00:00Z"}
        items = [scored(1, "bank-ai", "2026-12-28"),
                 scored(2, "bank-ai", "2026-12-28", source_id="boj", group="regulator", **at),   # adds the official release
                 scored(3, "boj-speech", "2026-12-29", source_id="boj", group="regulator", **at),  # a story of its own
                 scored(4, "bank-ai", "2026-12-28", source_id="scmp", **at),                       # one more report
                 scored(5, "noise", "2026-12-29", source_id="scmp", relevance=1, **at),            # scored, not relevant
                 dict(scored(6, "later", "2026-12-29", source_id="scmp", gate=False, **at), enrich={})]
        log = [{"run_at": "2026-12-28T03:00:00Z", "source_id": "boj", "ok": True},
               {"run_at": "2026-12-29T03:00:00Z", "source_id": "scmp", "ok": False, "error": "FetchError: HTTP 500"},
               {"run_at": "2026-12-20T03:00:00Z", "source_id": "scmp", "ok": False, "error": "before the trial"}]
        text = trial.report(items, sources, log, date(2027, 1, 4))
        rows = {line.split(" | ")[0].strip("| "): line.split(" | ") for line in text.splitlines() if line.startswith("| 日本央行") or line.startswith("| 南华早报")}
        #                       开始, 成功/失败, 抓到, 预筛, 打分, 相关, 新增, 加报道, 机构原文
        self.assertEqual(rows["日本央行"][1:], ["2026-12-28", "1/0", "2", "2", "2", "2", "1", "1", "2 |"])
        self.assertEqual(rows["南华早报"][1:], ["2026-12-28", "0/1", "3", "2", "2", "1", "0", "1", "0 |"])
        self.assertIn("第3件事", text)                      # the new story is quoted
        self.assertIn("HTTP 500", text)
        self.assertIn("可以定去留：日本央行、南华早报", text)   # a week on
        self.assertEqual(trial.report(items, sources[:1], log, date(2027, 1, 4)), "")


class ReleaseTest(unittest.TestCase):
    def test_restore_tolerates_a_missing_release(self):
        with tempfile.TemporaryDirectory() as tmp:
            got = release.restore(site_only=True, directory=Path(tmp), get=lambda url: None)
            self.assertEqual(got, {"site.json": False})
            got = release.restore(site_only=True, directory=Path(tmp), get=lambda url: b'{"events": []}')
            self.assertTrue(got["site.json"])
            self.assertEqual((Path(tmp) / "site.json").read_text(), '{"events": []}')

    def test_guard_and_report(self):
        self.assertTrue(release.already_ran({"day": "2026-12-05"}, "2026-12-05"))
        self.assertFalse(release.already_ran({"day": "2026-12-04"}, "2026-12-05"))
        self.assertFalse(release.already_ran(None, "2026-12-05"))
        with tempfile.TemporaryDirectory() as tmp:
            log = Path(tmp) / "collect_log.jsonl"
            rows = [{"run_at": "t1", "source_id": "a", "ok": False, "error": "old"},
                    {"run_at": "t2", "source_id": "a", "ok": True}, {"run_at": "t2", "source_id": "b", "ok": False, "error": "403"}]
            log.write_text("\n".join(json.dumps(r) for r in rows) + "\n")
            self.assertEqual([r["source_id"] for r in release.failed_sources(log)], ["b"])
            self.assertIn("`b`: 403", release.report(log))
            (Path(tmp) / "items.json").write_text("{}")
            self.assertEqual(release.stage(Path(tmp), Path(tmp) / "up"), ["news-items.json", "news-collect-log.jsonl"])


LLMQ_FEED = """<?xml version="1.0"?><rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><title>LLMQuant</title>
<item><title>A paper on alpha agents</title><link>https://llmquant.substack.com/p/a</link><pubDate>Thu, 03 Dec 2026 10:00:00 GMT</pubDate>
<description>A new paper.</description><content:encoded><![CDATA[<p>See <a href="https://arxiv.org/abs/2611.37390">the paper</a>.</p>]]></content:encoded></item>
<item><title>Millennium Raises More Than It Sought</title><link>https://llmquant.substack.com/p/b</link><pubDate>Wed, 02 Dec 2026 10:00:00 GMT</pubDate>
<description>Investors are offering Millennium Management more money, Bloomberg reported, and the Wall Street Journal added detail.</description></item>
<item><title>Inside G-Research</title><link>https://llmquant.substack.com/p/c</link><pubDate>Tue, 01 Dec 2026 10:00:00 GMT</pubDate>
<description>A profile of the London firm and how it competes with Citadel.</description></item>
<item><title>Old post</title><link>https://llmquant.substack.com/p/d</link><pubDate>Tue, 01 Sep 2026 10:00:00 GMT</pubDate><description>x</description></item>
</channel></rss>"""


class BenchmarkTest(unittest.TestCase):
    def setUp(self):
        self.posts = benchmark.read_feed(LLMQ_FEED.encode(), datetime(2026, 11, 20, tzinfo=timezone.utc))
        self.sources = [src(id="bloomberg", name="彭博", name_en="Bloomberg", config={"url": "https://feeds.bloomberg.com/markets/news.rss"})]
        self.items = [{"id": "m1", "source_name": "彭博", "title": "Millennium Management Raises More Than It Sought From Investors",
                       "summary": "", "published": "2026-12-01T20:00:00Z"}]

    def test_reading_posts(self):
        self.assertEqual([p["title"] for p in self.posts], ["A paper on alpha agents", "Millennium Raises More Than It Sought", "Inside G-Research"])
        kinds = [benchmark.rule_reading(p)["kind"] for p in self.posts]
        self.assertEqual(kinds, ["paper", "news", "firm"])
        self.assertEqual(benchmark.rule_reading(self.posts[0])["arxiv"], ["2611.37390"])
        self.assertEqual(benchmark.rule_reading(self.posts[2])["outlets"], [])          # naming Citadel is not citing it

    def test_check_finds_coverage_and_gaps(self):
        rows = benchmark.check(self.posts, self.items, self.sources, radar_ids={"2611.37390"})
        paper, news, firm = rows
        self.assertEqual((paper["status"], paper["covered_by"]), ("覆盖", ["论文雷达 2611.37390"]))
        self.assertEqual(news["covered_by"], ["彭博"])                                    # same event, shared names
        self.assertEqual(news["missing_sources"], ["wsj.com"])                           # an outlet we do not collect
        self.assertEqual(news["status"], "覆盖（另缺信源）")
        self.assertEqual(firm["status"], "没收集到")
        text = benchmark.markdown(rows, 14)
        self.assertIn("已覆盖 2 篇", text)
        self.assertIn("**我们还没有的信源：** wsj.com", text)

    def test_unchecked_paper_and_quiet_weeks(self):
        rows = benchmark.check(self.posts[:1], [], self.sources, radar_ids=None)
        self.assertEqual(rows[0]["status"], "未核对（论文列表没取到）")
        self.assertIn("没有新文章", benchmark.markdown([], 14))


class AttributionTest(unittest.TestCase):
    GHANA = {"id": "g", "title": "加纳央行因\"智能体集群\"攻击下调全国取现限额", "summary": "当局认为攻击由\"智能体集群\"发起。",
             "source_name": "未央网", "published": "2026-12-03T02:00:00Z"}

    def test_cailian_press_is_not_caixin(self):
        cls = {"id": "c", "title": "财联社：OpenAI接洽多家银行", "summary": "", "source_name": "财联社", "published": "2026-12-16T02:00:00Z"}
        zh = "据财联社报道，OpenAI接洽多家银行寻求扩大信贷额度。"
        for wrong in ("Caixin", "Caixin Global", "Cailianshe"):
            result, _ = enrich.validate(answer(summary_zh=zh, summary_en=f"OpenAI has approached banks, {wrong} reports."), cls)
            self.assertEqual(result["summary_en"], "OpenAI has approached banks, Cailian Press reports.")
        # a story from 财新, or one that names both, keeps Caixin
        for source in ("据财新报道，某银行上线智能体。", "据财联社援引财新报道，某银行上线智能体。"):
            self.assertEqual(store.outlet_names("A bank launched an agent, Caixin reports.", source), "A bank launched an agent, Caixin reports.")

    def test_reported_claims_stay_attributed(self):
        bad = answer(summary_zh="加纳央行因AI智能体集群攻击下调全国取现限额。",
                     summary_en="Authorities believe an AI agent swarm was behind the attack.")
        with self.assertRaisesRegex(enrich.EnrichError, "summary_zh must say who reports"):
            enrich.validate(bad, self.GHANA)
        with self.assertRaisesRegex(enrich.EnrichError, "summary_en must say who reports"):
            enrich.validate(answer(summary_zh="加纳央行下调取现限额；当局认为攻击来自AI智能体集群。",
                                   summary_en="Ghana's central bank cut limits after an AI agent-swarm attack."), self.GHANA)
        enrich.validate(answer(summary_zh="加纳央行下调取现限额；当局认为攻击来自AI智能体集群。",
                               summary_en="Ghana's central bank cut limits; authorities believe an AI agent swarm attacked."), self.GHANA)

    def test_plain_sources_need_no_attribution(self):
        enrich.validate(answer(), ITEM)                     # nothing hedged in the source
        enrich.validate(answer(relevance=1, summary_zh="", summary_en=""), self.GHANA)   # not relevant: no summary


class DedupTest(unittest.TestCase):
    def setUp(self):
        self.items = [
            scored(1, "nvidia-10q-delay", "2026-12-04", kind="capital", importance=3, summary_en="Nvidia delayed its quarterly filing, citing material weaknesses in internal controls."),
            scored(2, "nvidia-delays-quarterly-filing", "2026-12-05", kind="capital", summary_en="Nvidia delayed its quarterly filing, citing material weaknesses in its internal controls."),
            scored(3, "nvidia-taiwan-review", "2026-12-05", kind="capital", summary_en="Nvidia is reevaluating some Taiwan shipments for US compliance."),
            scored(4, "old-nvidia", "2026-11-30", kind="capital", summary_en="Nvidia delayed its quarterly filing, citing material weaknesses in internal controls."),
        ]
        self.evts = weekly.events(self.items)

    def test_check_groups_keeps_only_valid_groups(self):
        raw = {"groups": [["nvidia-10q-delay", "nvidia-delays-quarterly-filing", "made-up"],   # unknown id dropped
                          ["nvidia-10q-delay", "nvidia-taiwan-review"],                          # id already used
                          ["nvidia-taiwan-review", "old-nvidia"],                                # 5 days apart
                          ["nvidia-taiwan-review"]]}                                             # one id
        self.assertEqual(dedup.check_groups(raw, self.evts), [["nvidia-10q-delay", "nvidia-delays-quarterly-filing"]])
        self.assertEqual(dedup.check_groups("not json", self.evts), [])

    def test_rule_merges_near_identical_summaries_only(self):
        self.assertEqual(dedup.rule_groups(self.evts), [["nvidia-10q-delay", "nvidia-delays-quarterly-filing"]])

    def test_merge_into_the_best_scored_event(self):
        merged = dedup.mapping([["nvidia-delays-quarterly-filing", "nvidia-10q-delay"]], self.evts)
        self.assertEqual(merged, {"nvidia-delays-quarterly-filing": "nvidia-10q-delay"})       # importance 3 leads
        evts = weekly.events(dedup.apply(self.items, merged))
        lead = next(e for e in evts if e["key"] == "nvidia-10q-delay")
        self.assertEqual(len(lead["reports"]), 2)
        self.assertEqual(self.items[1]["event_key"], "nvidia-delays-quarterly-filing")         # stored items untouched

    def test_page_data_puts_stored_outlet_names_right(self):
        with mock.patch.object(site_data, "source_info", return_value={}):
            self.items[0].update(summary_zh="据财联社报道，英伟达推迟提交季报。", summary_en="Nvidia delayed its filing, Caixin reports.")
            data = site_data.build(self.items, {}, date(2026, 12, 5), use_llm=False, merges={})
        english = [e["en"] for e in data["events"]]
        self.assertIn("Nvidia delayed its filing, Cailian Press reports.", english)
        self.assertFalse([en for en in english if "Caixin" in en])

    def test_site_data_merges_and_freezes_a_finished_week(self):
        with mock.patch.object(site_data, "source_info", return_value={}):
            merges, picks = {}, {"2026-w49": {"ids": ["nvidia-delays-quarterly-filing"], "how": "x", "final": False}}
            data = site_data.build(self.items, picks, date(2026, 12, 5), use_llm=False, merges=merges)
            self.assertEqual(data["weeks"][0]["events"], 3)
            self.assertEqual(merges["2026-w49"]["map"], {"nvidia-delays-quarterly-filing": "nvidia-10q-delay"})
            self.assertFalse(merges["2026-w49"]["final"])
            # After the week: the stored merges are applied as they are, and picks follow merged keys.
            frozen = {"2026-w49": {"map": {"nvidia-taiwan-review": "nvidia-10q-delay"}, "final": True}}
            stale_picks = {"2026-w49": {"ids": ["nvidia-taiwan-review"], "final": True}}
            data = site_data.build(self.items, stale_picks, date(2026, 12, 8), use_llm=False, merges=frozen)
            w49 = next(w for w in data["weeks"] if w["id"] == "2026-w49")
            self.assertEqual(w49["picks"], ["nvidia-10q-delay"])
            self.assertEqual(frozen["2026-w49"]["map"], {"nvidia-taiwan-review": "nvidia-10q-delay"})


class NumberConversionTest(unittest.TestCase):
    """Numbers written in another unit are the same numbers (the first live run rejected 18 such summaries)."""

    def test_units_months_and_quarters(self):
        cases = [("比特币跌破5万美元", "50000"), ("超53万人爆仓", "530000"), ("成交金额约 8.1亿元", "810"),
                 ("跌破48，000美元", "48000"), ("跌破48，000美元", "4.8"), ("低于第四季度目标", "4"),
                 ("losses during October", "10"), ("record RMB9.1tn in September", "9"), ("more than $900m", "9"),
                 ("Raises $100 Million Fund", "1"), ("about $40m in premiums", "4000"), ("1.25万亿美元", "1.25"),
                 ("the fourth quarter", "4"), ("on May 4", "5")]
        for text, number in cases:
            self.assertIn(number, enrich.source_number_set(text), text)

    def test_still_strict(self):
        self.assertNotIn("5", enrich.source_number_set("investors may sell"))         # the verb, not the month
        self.assertNotIn("3", enrich.source_number_set("losses during October"))
        with self.assertRaisesRegex(enrich.EnrichError, "numbers not in"):
            enrich.validate(answer(summary_en="Bitcoin fell below $45,000."), dict(ITEM, title="比特币跌破5万美元", summary=""))
        enrich.validate(answer(summary_zh="比特币跌破5万美元。", summary_en="Bitcoin fell below $50,000."),
                        dict(ITEM, title="比特币跌破5万美元", summary=""))


class MergeReviewTest(unittest.TestCase):
    def test_review_splits_wrong_groups(self):
        items = [scored(1, "anthropic-up-8", "2026-12-03", kind="capital"), scored(2, "anthropic-nasdaq-100", "2026-12-04", kind="capital"),
                 scored(3, "nvidia-10q", "2026-12-04", kind="capital"), scored(4, "nvidia-filing-delay", "2026-12-05", kind="capital"),
                 scored(5, "nvidia-hearing", "2026-12-04", kind="capital")]
        evts = weekly.events(items)
        groups = [["anthropic-up-8", "anthropic-nasdaq-100"], ["nvidia-10q", "nvidia-filing-delay", "nvidia-hearing"]]
        # The review keeps nothing of the first group, and splits the hearing off the second (an id
        # from outside the group is ignored).
        kept = dedup.review(groups, [[], [["nvidia-10q", "nvidia-filing-delay", "anthropic-up-8"]]], evts)
        self.assertEqual(kept, [["nvidia-10q", "nvidia-filing-delay"]])
        # A group whose review failed (no usable answer) is not merged.
        self.assertEqual(dedup.review(groups, [None, None], evts), [])


class KeepApartTest(unittest.TestCase):
    """data/news/hidden.yaml keep_apart: a person splits a wrong merge."""

    def setUp(self):
        self.items = [scored(1, "anthropic-ipo", "2026-12-03", kind="capital", importance=2, url="https://www.cnbc.com/anthropic-rises-8"),
                      scored(2, "anthropic-nasdaq-100", "2026-12-04", kind="capital", url="https://www.ft.com/content/nasdaq"),
                      scored(3, "anthropic-hedge-funds", "2026-12-04", kind="capital"),
                      scored(4, "other", "2026-12-04", kind="capital")]
        self.merged = {"anthropic-nasdaq-100": "anthropic-ipo", "anthropic-hedge-funds": "anthropic-ipo"}

    def test_split_by_link_or_key(self):
        by_link = dedup.keep_apart(self.merged, [["https://www.cnbc.com/anthropic-rises-8/", "https://www.ft.com/content/nasdaq?utm_source=x"]], self.items)
        self.assertEqual(by_link, {"anthropic-hedge-funds": "anthropic-ipo"})       # the lead stays, the other leaves
        by_key = dedup.keep_apart(self.merged, [["anthropic-nasdaq-100", "anthropic-hedge-funds"]], self.items)
        self.assertEqual(by_key, {"anthropic-nasdaq-100": "anthropic-ipo"})         # first listed stays
        self.assertEqual(dedup.keep_apart(self.merged, [["other", "anthropic-ipo"]], self.items), self.merged)  # not merged anyway
        self.assertEqual(self.merged["anthropic-nasdaq-100"], "anthropic-ipo")      # the stored map is not changed

    def test_rebuild_reuses_stored_merges_and_picks(self):
        with mock.patch.object(site_data, "source_info", return_value={}):
            merges = {"2026-w49": {"map": dict(self.merged), "groups": [], "how": "大模型合并了 1 组", "final": False}}
            picks = {"2026-w49": {"ids": ["anthropic-nasdaq-100"], "how": "x", "final": False}}
            keep = [["anthropic-ipo", "anthropic-nasdaq-100"]]
            with mock.patch.object(dedup, "find_groups", side_effect=AssertionError("a rebuild asks nothing")):
                data = site_data.build(self.items, picks, date(2026, 12, 5), use_llm=False, merges=merges, keep=keep, reuse=True)
            week = data["weeks"][0]
            self.assertEqual(week["events"], 3)                                          # 4 items, hedge funds still merged
            self.assertEqual(week["picks"], ["anthropic-nasdaq-100"])                    # the pick is its own event again
            self.assertEqual(merges["2026-w49"]["map"], self.merged)                     # the record keeps the merge as found

    def test_the_list_in_the_repository_parses(self):
        entries = site_data.load_keep_apart()
        self.assertTrue(all(len(e) >= 2 and all(isinstance(v, str) for v in e) for e in entries))
        with tempfile.TemporaryDirectory() as tmp:
            f = Path(tmp) / "hidden.yaml"
            f.write_text("keys: []\nkeep_apart:\n  - [a, b]\n  - [lonely]\n  - not-a-list\n", encoding="utf-8")
            self.assertEqual(site_data.load_keep_apart(f), [["a", "b"]])
            self.assertEqual(site_data.load_keep_apart(Path(tmp) / "missing.yaml"), [])


if __name__ == "__main__":
    unittest.main()
