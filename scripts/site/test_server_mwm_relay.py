"""python3 -m unittest scripts.site.test_server_mwm_relay -v

The page pieces below follow what www.mwm.net.cn served on 2026-12-23, cut down to the tags the
parser reads; titles and names are made up.
"""

import unittest

from scripts.site import server_mwm_relay as mwm

LIST_1 = """<ul>
<li><a href="/web/xq?leafId=226&amp;docId=901" target="_blank">平台集团化与债务风险</a><span class="auth fr">甲某 等</span></li>
<li><a href="/web/xq?leafId=226&amp;docId=901" class=" zh">摘要<i>（12）</i></a></li>
<li><a href="/web/xq?leafId=226&amp;docId=902" target="_blank">外需冲击与贸易信贷</a></li>
</ul>
<script>var pageCount = parseInt(2); var totalcount = parseInt(3);</script>"""
LIST_2 = """<ul><li><a href="/web/xq?leafId=226&amp;docId=903">一篇案例研究</a></li></ul>
<script>var pageCount = parseInt(2);</script>"""

ARTICLE = """<div class="box6">
 <p class="titletext">平台集团化与债务风险</p>
 <div class="boxfl"><span class="date">2026年12月04日</span><span class="date mrl20">作者：甲某 等</span></div>
 <div class=""><p class="text"></p></div>
 <div class="mrt20"><p class="text text2"><p style="text-indent: 2em;"><span><strong>摘要：</strong>本文手工筛选2010~2020年间2558家平台与其子公司名录，研究债务下沉路径。</span></p>
<p><span><strong>关键词：</strong>债务风险 企业集团 地方政府债务</span></p>
<p><strong><span>作者：</span></strong></p>
<p><span>甲某（西部大学经济与金融学院）</span></p>
<p><span>乙某某（南方大学国际金融学院、南方大学高等研究院）</span></p>
<p><strong><span>文章刊发:</span></strong></p>
<p><span>甲某、乙某某：《平台集团化与债务风险》，《管理世界》，2026年第12期，第57~72页。</span></p>
<p><span>JIA Mou, YI Moumou. Group Formation of Financing Vehicles and Debt Risks[J]. <em>Journal of Management World</em>, 2026, 42(12): 57-72.</span></p>
</p></div>
</div>
<div class="content6_bg"><p>版权所有：管理世界杂志社</p></div>"""

EMPTY = """<div class="box6"><p class="titletext"></p><div class="boxfl"><span class="date">1900年01月01日</span>
<span class="date mrl20">作者：</span></div></div><div class="content6_bg"><p>版权所有</p></div>"""


class Relay(unittest.TestCase):
    def test_a_list_page_gives_each_article_once_and_how_many_pages_there_are(self):
        self.assertEqual(mwm.list_links(LIST_1), [f"{mwm.BASE}/web/xq?leafId=226&docId=901", f"{mwm.BASE}/web/xq?leafId=226&docId=902"])
        self.assertEqual(mwm.list_pages(LIST_1), 2)
        self.assertEqual(mwm.list_pages("<p>no script</p>"), 1)

    def test_an_article_page_gives_the_record(self):
        r = mwm.parse_article(ARTICLE, "http://x/1")
        self.assertEqual(r["title"], "平台集团化与债务风险")
        self.assertEqual(r["date"], "2026-12-04")
        self.assertTrue(r["abstract"].startswith("本文手工筛选2010~2020年间2558家平台"))
        self.assertEqual(r["keywords"], ["债务风险", "企业集团", "地方政府债务"])
        self.assertEqual(r["authors"], ["甲某", "乙某某"])
        self.assertEqual(r["orgs"], ["西部大学经济与金融学院", "南方大学国际金融学院、南方大学高等研究院"])
        self.assertEqual((r["year"], r["issue"], r["pages"]), (2026, 12, "57-72"))
        self.assertEqual(r["title_en"], "Group Formation of Financing Vehicles and Debt Risks")

    def test_pages_that_run_on_to_a_later_page_are_kept_whole(self):
        r = mwm.parse_article(ARTICLE.replace("第57~72页", "第93~109、134页"), "http://x/1")
        self.assertEqual((r["year"], r["issue"], r["pages"]), (2026, 12, "93-109, 134"))

    def test_a_page_that_was_taken_down_gives_nothing(self):
        self.assertIsNone(mwm.parse_article(EMPTY, "http://x/2"))
        self.assertIsNone(mwm.parse_article("<html></html>", "http://x/3"))

    def test_only_papers_not_yet_kept_are_asked_for_and_every_list_page_is_read(self):
        asked = []

        def http(url):
            asked.append(url)
            if "bqym" in url:
                return LIST_2 if "curpage=2" in url else LIST_1
            return EMPTY if url.endswith("903") else ARTICLE

        known = {f"{mwm.BASE}/web/xq?leafId=226&docId=901": {}}
        new, links = mwm.collect(known, http, wait=lambda s: None)
        self.assertEqual([p["url"] for p in new], [f"{mwm.BASE}/web/xq?leafId=226&docId=902"], "901 is kept already, 903 is empty")
        self.assertNotIn(f"{mwm.BASE}/web/xq?leafId=226&docId=901", asked)
        self.assertTrue(new[0]["first_seen"])
        self.assertEqual(links, [f"{mwm.BASE}/web/xq?leafId=226&docId={n}" for n in (901, 902, 903)])

    def test_a_paper_the_list_no_longer_links_is_marked_as_gone_from_the_site(self):
        papers = [{"url": "http://x/1", "live": True}, {"url": "http://x/2"}, {"url": "http://x/3", "live": False}]
        self.assertEqual(mwm.mark_live(papers, ["http://x/2", "http://x/3"]), 3)
        self.assertEqual([p["live"] for p in papers], [False, True, True])
        self.assertEqual(mwm.mark_live(papers, ["http://x/2", "http://x/3"]), 0, "nothing changed: the file is not rewritten")

    def test_a_list_without_papers_is_an_error_so_the_file_is_left_alone(self):
        with self.assertRaises(RuntimeError):
            mwm.collect({}, lambda url: "<html>维护中</html>", wait=lambda s: None)


if __name__ == "__main__":
    unittest.main()
