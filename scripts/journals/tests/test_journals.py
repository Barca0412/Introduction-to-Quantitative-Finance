"""python3 -m unittest scripts.journals.tests.test_journals -v"""

import json
import os
import unittest
from datetime import date

from scripts.journals import collect, describe, site_data

OVERSEAS = {"id": "rfs", "name": "Review of Financial Studies", "name_en": "Review of Financial Studies", "group": "overseas", "kind": "crossref", "issn": "x"}
MS = dict(OVERSEAS, id="ms", name="Management Science", name_en="Management Science", finance=True)
JRYJ = {"id": "jryj", "name": "金融研究", "name_en": "Journal of Financial Research (China)", "group": "domestic", "kind": "magtech"}


class Crossref(unittest.TestCase):
    def test_record_and_dates(self):
        item = {"DOI": "10.1093/RFS/HHAG001", "title": ["<i>Phantom</i> Riches"], "author": [{"given": "A", "family": "B"}],
                "published-online": {"date-parts": [[2026, 12, 11]]}, "abstract": "<jats:p>Abstract We study fraud.</jats:p>"}
        r = collect.crossref_record(item, "rfs")
        self.assertEqual((r["id"], r["title"], r["date"], r["url"], r["authors"]), ("doi:10.1093/rfs/hhag001", "Phantom Riches", "2026-12-11",
                                                                                   "https://doi.org/10.1093/rfs/hhag001", ["A B"]))
        self.assertEqual(r["abstract"], "We study fraud.")
        # An issue date in the future: the day the DOI was registered (the online version).
        future = {"published-print": {"date-parts": [[2027, 1]]}, "created": {"date-parts": [[2026, 12, 2]]}}
        self.assertEqual(collect.crossref_date(future, date(2026, 12, 13)), "2026-12-02")
        self.assertEqual(collect.crossref_date({"issued": {"date-parts": [[2026, 6]]}}, date(2026, 12, 13)), "2026-06-01")

    def test_front_matter_is_not_a_paper(self):
        for title in ("Front Matter", "Issue Information", "Corrigendum to X", "Editorial Board", "Political Affiliation and Media Distrust — CORRIGENDUM"):
            self.assertIsNone(collect.crossref_record({"DOI": "10.1/x", "title": [title], "issued": {"date-parts": [[2026, 1, 1]]}}, "jf"))


class Magtech(unittest.TestCase):
    PAGE = ('<meta name="citation_title" content="银行资产负债结构与货币政策传导" />'
            '<meta name="citation_authors" content="战明华, 严匡穗, 卢垚" />'
            '<meta name="citation_publication_date" content="" />'
            '<meta name="citation_online_date" content="2026-10-19" />'
            '<td class="J_zhaiyao"> 摘要&nbsp; 政府债券增持改变银行资产配置结构。</td>'
            '<td class="J_zhaiyao"> 收稿日期:&nbsp; 2025-01-17 &nbsp; 出版日期:&nbsp; 2026-09-25 </td>')

    def test_article_page(self):
        r = collect.magtech_article(self.PAGE, "http://x/CN/abstract/abstract1.shtml", "jryj")
        self.assertEqual(r["title"], "银行资产负债结构与货币政策传导")
        self.assertEqual(r["authors"], ["战明华", "严匡穗", "卢垚"])
        self.assertEqual(r["date"], "2026-09-25")  # the printed date when the metadata leaves it empty
        self.assertEqual(r["abstract"], "政府债券增持改变银行资产配置结构。")
        self.assertIsNone(collect.magtech_article("<html></html>", "u", "jryj"))
        self.assertNotIn("orgs", r, "the page names no institution: nothing is kept")

    BIO = ('<span class="J_zhaiyao"> <STRONG>通讯作者:&nbsp;</STRONG> 白 鸽,管理学博士,讲师,贵州财经大学会计学院,E-mail:baige@mail. x.edu.cn.&nbsp; </span>'
           '<td><span class="J_zhaiyao"><STRONG>作者简介:&nbsp;</STRONG> 江轩宇,管理学博士,教授,中央财经大学会计学院,E-mail:j@163.com.<br/>'
           '许心缘,博士研究生,中央财经大学 会计学院,E-mail:x@email.cufe.edu.cn.<br/>王五,经济学博士,E-mail:w@x.cn.<br/>'
           '梁正一,经济学博士,中共临沂市委政策研究室,E-mail:l@x.cn.</span></td>')

    def test_the_authors_institutions_come_from_the_page_in_the_authors_order(self):
        authors = ["江轩宇", " 白鸽", "柯俊强", "许心缘", "王五", "梁正一"]
        orgs = collect.author_orgs(self.BIO, authors)
        self.assertEqual(orgs, ["中央财经大学会计学院", "贵州财经大学会计学院", "", "中央财经大学会计学院", "", "中共临沂市委政策研究室"],
                         "names matched without spaces; an author the page says nothing of, or gives no institution for, stays empty")
        self.assertNotIn("@", "".join(orgs), "e-mail addresses are never kept")
        page = self.PAGE + self.BIO.replace("江轩宇", "战明华")
        self.assertEqual(collect.magtech_article(page, "http://x/CN/abstract/abstract1.shtml", "jryj")["orgs"], ["中央财经大学会计学院", "", ""])

    def test_overseas_institutions_come_from_openalex_by_position_or_by_name(self):
        class Response:
            def __init__(self, data): self.data = data
            def json(self): return self.data
        ship = lambda name, *orgs: {"author": {"display_name": name}, "institutions": [{"display_name": o} for o in orgs]}
        asked = []
        def http(url):
            asked.append(url)
            return Response({"results": [
                {"doi": "https://doi.org/10.1/A", "authorships": [ship("Jose Olea", "Cornell University"), ship("Chen Qiu", "Cornell University", "NBER", "Cornell University")]},
                {"doi": "https://doi.org/10.1/b", "authorships": [ship("Jörg Stoye", "Yale University"), ship("Extra Person", "MIT")]},
                {"doi": "https://doi.org/10.1/c", "authorships": [ship("No One")]}]})
        items = [{"doi": "10.1/a", "authors": ["José Olea", "Chen Qiu"]},
                 {"doi": "10.1/b", "authors": ["Jorg Stoye"]},
                 {"doi": "10.1/c", "authors": ["No One"]},
                 {"doi": "10.1/d", "authors": ["Not There"]},
                 {"doi": "10.1/e", "authors": ["Done"], "orgs": ["X"]},
                 {"doi": "", "url": "http://x", "authors": ["国内"]}]
        old = os.environ.pop("OPENALEX_API_KEY", None)
        try:
            got = collect.openalex_orgs(items, http=http)
        finally:
            if old is not None:
                os.environ["OPENALEX_API_KEY"] = old
        self.assertEqual(got, {"asked": 4, "with_orgs": 2})
        self.assertEqual(items[0]["orgs"], ["Cornell University", "Cornell University / NBER"], "same number of authors: by position; a repeated institution once")
        self.assertEqual(items[1]["orgs"], ["Yale University"], "a different number: by name, accents aside")
        self.assertNotIn("orgs", items[2], "no institution: left to be asked again")
        self.assertNotIn("orgs", items[3])
        self.assertEqual(len(asked), 1)
        self.assertNotIn("api_key", asked[0])

    def test_institutions_are_filled_in_once_for_papers_collected_before(self):
        class Response:
            text, apparent_encoding = None, "utf-8"
        asked = []
        def http(url, ua):
            asked.append(url)
            r = Response()
            r.text = self.BIO if url.endswith("1.shtml") else "<html>no bio</html>"
            return r
        old_delay, collect.DELAY = collect.DELAY, 0
        try:
            items = [{"src": "jryj", "url": "http://x/1.shtml", "title": "有单位", "authors": ["江轩宇", "白鸽"]},
                     {"src": "jryj", "url": "http://x/2.shtml", "title": "没写单位", "authors": ["甲"]},
                     {"src": "jryj", "url": "http://x/3.shtml", "title": "读过了", "authors": ["乙"], "orgs": []},
                     {"src": "jf", "url": "https://doi.org/10.1/x", "title": "Overseas", "authors": ["A B"]}]
            journals = [{"id": "jryj", "kind": "magtech"}, {"id": "jf", "kind": "crossref"}]
            got = collect.fill_orgs(items, journals, http=http)
            self.assertEqual(got, {"read": 2, "with_orgs": 1, "failed": 0})
            self.assertEqual([it.get("orgs") for it in items], [["中央财经大学会计学院", "贵州财经大学会计学院"], [], [], None])
            self.assertEqual(asked, ["http://x/1.shtml", "http://x/2.shtml"], "a paper already read, or of a journal without such pages, is not asked")
            self.assertEqual(collect.fill_orgs(items, journals, http=http)["read"], 0)
        finally:
            collect.DELAY = old_delay


class NewerChineseSites(unittest.TestCase):
    SJ = ('<meta name="citation_title" content="政企协同与绿色创新：链长制的硬约束与强牵引"/><meta name="authors" content="杜青青, 谭小芬, 李 兴"/>'
          '<meta name="dc.date" content="2026-11-10"/><meta name="citation_pdf_url" content="https://sj.x/CN/PDF/1253"/>'
          '<meta name="citation_abstract" content="链长制是地方政策创新,厘清其效应:有助于政策协同。样本为2,000家企业"/>'
          '<script>window.metaData = {"hasPdf":"true"},"authorNotes_cn":["<sup>*</sup>杜青青：中央财经大学金融学院;谭小芬：北京航空航天大学经济管理学院 '
          '北京航空航天大学某实验室 电子信箱：d@163.com（杜青青）","李兴：首都经济贸易大学经济学院 北京市丰台区张家路口121号 100070 电子信箱：l@163.com"]};</script>')
    CIE = ('<div class="neirong"><a href="/UploadFile/Issue/2016/2026/12//20261215035615996WU_FILE_0.pdf" target="_blank"> <img src="/x/ckqw.png" alt="查看全文" /></a>'
           '<a href="/UploadFile/Issue/2016/2026/12//20261215082819582WU_FILE_0.zip"> <img src="/x/xzfj.jpg" alt="查看附件" /></a>'
           '<span style="color: #044693; font-size: 16px; font-weight: bold;">词元经济发展：形成逻辑与推进路径</span><table>'
           '<tr><td style="font-weight: bold;"> 摘要： </td> <td>智能时代，词元经济正在兴起。 </td></tr>'
           '<tr><td style="font-weight: bold;"> 作者： </td> <td>沈坤荣，金童谣 </td></tr></table></div>')

    def test_a_world_economy_article_page(self):
        r = collect.magtech2_article(self.SJ, "https://sj.x/CN/Y2026/V49/I11/3", "sj")
        self.assertEqual((r["id"], r["date"], r["pdf"]), ("url:https://sj.x/CN/Y2026/V49/I11/3", "2026-11-10", "https://sj.x/CN/PDF/1253"))
        self.assertEqual(r["authors"], ["杜青青", "谭小芬", "李兴"], "a name printed with a space inside is joined")
        self.assertEqual(r["orgs"], ["中央财经大学金融学院", "北京航空航天大学经济管理学院", "首都经济贸易大学经济学院"],
                         "the first institution of each author; no address, postcode or e-mail")
        self.assertNotIn("@", json.dumps(r, ensure_ascii=False))
        self.assertEqual(r["abstract"], "链长制是地方政策创新，厘清其效应：有助于政策协同。样本为2,000家企业", "Latin marks between Chinese characters; a number keeps its comma")
        self.assertIsNone(collect.magtech2_article(self.SJ.replace("政企协同与绿色创新：链长制的硬约束与强牵引", "本刊征稿启事"), "u", "sj"))
        self.assertIsNone(collect.magtech2_article("<html></html>", "u", "sj"))
        undated = self.SJ.replace('content="2026-11-10"', 'content=""') + '<script>{"shouCiFaBuRiQi":"2026-11-15"}</script>'
        self.assertEqual(collect.magtech2_article(undated, "u", "sj", "2026-11-10")["date"], "2026-11-10", "the date of the issue's other papers")
        self.assertEqual(collect.magtech2_article(undated, "u", "sj")["date"], "2026-11-15", "else the day it was first put online")

    def test_a_china_industrial_economics_article_page(self):
        r = collect.ajcass_article(self.CIE, "http://cie.x/Magazine/Show?id=7", "cie", "http://cie.x", 2026, 11)
        self.assertEqual((r["title"], r["authors"]), ("词元经济发展：形成逻辑与推进路径", ["沈坤荣", "金童谣"]))
        self.assertEqual(r["pdf"], "http://cie.x/UploadFile/Issue/2016/2026/12//20261215035615996WU_FILE_0.pdf", "the full text, not the attachment")
        self.assertEqual(r["date"], "2026-12-15", "the page prints no date: the day the full text went online")
        self.assertEqual(r["abstract"], "智能时代，词元经济正在兴起。")
        no_file = self.CIE.replace('alt="查看全文"', 'alt=""')
        self.assertEqual(collect.ajcass_article(no_file, "u", "cie", "http://cie.x", 2026, 11)["date"], "2026-11-28")
        self.assertIsNone(collect.ajcass_article(self.CIE.replace("沈坤荣，金童谣", ""), "u", "cie", "http://cie.x", 2026, 11))

    def _run(self, kind, pages, known=()):
        class Response:
            apparent_encoding = "utf-8"
        asked = []
        def http(url, ua):
            asked.append(url)
            r = Response()
            r.text = pages.get(url, "<html></html>")
            return r
        old_delay, collect.DELAY = collect.DELAY, 0
        try:
            journal = {"id": "x", "config": {"base": "http://j.x"}}
            return collect.FETCHERS[kind](journal, date(2026, 6, 20), http, set(known), today=date(2026, 12, 22)), asked
        finally:
            collect.DELAY = old_delay

    def test_only_the_issues_of_the_window_are_read_and_stored_papers_are_not_read_again(self):
        self.assertEqual(collect._months_back(date(2026, 1, 20), date(2026, 3, 2)), [(2026, 3), (2026, 2), (2026, 1), (2025, 12)])
        pages = {"http://j.x/CN/archive_by_years": '<a href="/CN/Y2026/V49/I11">11</a><a href="/CN/Y2026/V49/I5">5</a><a href="/CN/Y2025/V48/I12">old</a>',
                 "http://j.x/CN/Y2026/V49/I11": '<a href="/CN/Y2026/V49/I11/3">a</a><a href="/CN/Y2026/V49/I11/21">b</a>',
                 "http://j.x/CN/Y2026/V49/I11/3": self.SJ, "http://j.x/CN/Y2026/V49/I11/21": self.SJ,
                 "http://j.x/CN/Y2026/V49/I5": '<a href="/CN/Y2026/V49/I5/3">c</a>',
                 "http://j.x/CN/Y2026/V49/I5/3": self.SJ.replace("2026-11-10", "2026-05-10")}
        found, asked = self._run("magtech2", pages, known={"url:http://j.x/CN/Y2026/V49/I11/21"})
        self.assertEqual([r["id"] for r in found], ["url:http://j.x/CN/Y2026/V49/I11/3"], "issue 5 came out before the window opened")
        self.assertNotIn("http://j.x/CN/Y2026/V49/I11/21", asked)
        self.assertFalse([u for u in asked if "Y2025" in u], "an issue from before the window is not opened")

        listing = "http://j.x/Magazine/GetIssueContentList?Year=2026&Issue=11"
        pages = {listing: '<a href="/Magazine/Show?id=7">a</a><a href="/Magazine/show?id=7">again</a><a href="/Magazine/Show?id=8">b</a>',
                 "http://j.x/Magazine/Show?id=7": self.CIE, "http://j.x/Magazine/Show?id=8": self.CIE}
        found, asked = self._run("ajcass", pages, known={"url:http://j.x/Magazine/Show?id=8"})
        self.assertEqual([(r["id"], r["src"]) for r in found], [("url:http://j.x/Magazine/Show?id=7", "x")])
        self.assertEqual(asked.count("http://j.x/Magazine/Show?id=7"), 1)
        with self.assertRaises(RuntimeError):  # the site answers with pages that list nothing
            self._run("ajcass", {})


class Describe(unittest.TestCase):
    ITEM = {"title": "Phantom Riches", "abstract": "Fraud victims cut stock holdings by 12%."}

    def test_overseas_needs_a_chinese_title(self):
        ok = describe.validate({"ai": False, "title_zh": "虚幻财富", "zh": "受骗投资者把持股减少 12%。", "en": "Victims cut holdings by 12%."}, self.ITEM, OVERSEAS)
        self.assertEqual((ok["title_zh"], ok["ai"]), ("虚幻财富", False))
        with self.assertRaises(describe.DescribeError):  # ai is required
            describe.validate({"title_zh": "虚幻财富", "zh": "z", "en": "e"}, self.ITEM, OVERSEAS)
        with self.assertRaises(describe.DescribeError):
            describe.validate({"zh": "x", "en": "y"}, self.ITEM, OVERSEAS)
        with self.assertRaises(describe.DescribeError):
            describe.validate({"ai": False, "title_zh": "虚幻财富", "zh": "减少 30%。", "en": "y"}, self.ITEM, OVERSEAS)

    def test_domestic_needs_an_english_title_and_only_finance_journals_drop(self):
        ok = describe.validate({"ai": True, "zh": "研究政府债券。", "title_en": "Bank balance sheets", "en": "Studies bonds."}, {"title": "银行", "abstract": ""}, JRYJ)
        self.assertEqual(ok["title_en"], "Bank balance sheets")
        self.assertEqual(describe.validate({"keep": False}, self.ITEM, MS), {"keep": False})
        aer = dict(OVERSEAS, id="aer", finance="strict")
        self.assertEqual(describe.validate({"keep": False}, self.ITEM, aer), {"keep": False})
        self.assertIn("finance question", describe.prompt(self.ITEM, aer))
        sj = dict(JRYJ, id="sj", finance="strict")  # a Chinese economics journal: the model may drop a paper
        self.assertIn('"keep": true or false', describe.prompt(self.ITEM, sj))
        self.assertIn('"keep": true,', describe.prompt(self.ITEM, JRYJ))
        self.assertEqual(describe.validate({"keep": False}, self.ITEM, sj), {"keep": False})
        with self.assertRaises(describe.DescribeError):  # keep false is not allowed for a finance journal
            describe.validate({"keep": False}, self.ITEM, OVERSEAS)


class SiteData(unittest.TestCase):
    def test_kept_papers_in_the_window(self):
        store = {"items": [
            {"id": "a", "src": "rfs", "title": "A", "url": "u1", "date": "2026-12-01", "keep": True, "ai": True, "title_zh": "甲", "zh": "z", "en": "e", "authors": ["P", "Q", "R", "S", "T"]},
            {"id": "b", "src": "rfs", "title": "B", "url": "u2", "date": "2026-12-05", "keep": False},
            {"id": "c", "src": "rfs", "title": "C", "url": "u3", "date": "2027-01-01", "keep": True},
            {"id": "d", "src": "rfs", "title": "D", "url": "u4", "date": "2026-12-09"},
        ]}
        store["items"].append({"id": "e", "src": "rfs", "title": "E", "url": "u5", "date": "2027-01-03", "keep": True, "conf": 1})
        data = site_data.build(store, [OVERSEAS], date(2026, 12, 13))
        self.assertEqual([it["t"] for it in data["items"]], ["E", "A"])  # a meeting ahead is listed, a journal issue ahead is not
        self.assertEqual(data["items"][1]["a"], "P, Q, R, S 等")
        self.assertEqual(data["items"][1]["ai"], 1)
        self.assertEqual(data["sources"][0]["group"], "overseas")
        self.assertEqual([it["t"] for it in site_data.build(store, [OVERSEAS], date(2026, 12, 13), everything=True)["items"]], ["E", "D", "A"])


class Sources(unittest.TestCase):
    def test_list(self):
        journals = collect.load_sources()
        self.assertGreaterEqual(len(journals), 15)
        self.assertFalse({"jfec", "qf", "mf"} & {j["id"] for j in journals})
        self.assertFalse({"afa", "efa"} & {j["id"] for j in journals})  # in scripts/conferences/
        self.assertTrue(any(j["group"] == "domestic" for j in journals))
        by_id = {j["id"]: j for j in journals}
        self.assertEqual((by_id["sj"]["kind"], by_id["cie"]["kind"]), ("magtech2", "ajcass"))
        self.assertEqual({by_id[k].get("finance") for k in ("sj", "cie")}, {"strict"}, "economics journals: only papers with a finance question")


if __name__ == "__main__":
    unittest.main()
