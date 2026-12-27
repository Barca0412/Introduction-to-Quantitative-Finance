"""python3 -m unittest scripts.journals.tests.test_journals -v"""

import re
import json
import os
import unittest
from unittest import mock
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

    def test_a_paper_the_issue_page_links_but_the_site_no_longer_has_is_skipped(self):
        import requests

        class Response:
            text, apparent_encoding = "", "utf-8"
        def http(url, ua):
            if url.endswith("abstract2.shtml"):
                error = requests.HTTPError("404 Client Error")
                error.response = type("Gone", (), {"status_code": 404})()
                raise error
            r = Response()
            if url.endswith("current.shtml"):
                r.text = '<a href="/CN/volumn/volumn_9.shtml">上一期</a><a href="/CN/abstract/abstract1.shtml">a</a><a href="/CN/abstract/abstract2.shtml">b</a>'
            elif "/abstract/" in url:
                r.text = self.PAGE
            return r
        old_delay, collect.DELAY = collect.DELAY, 0
        try:
            journal = {"id": "jryj", "config": {"base": "http://j.x", "current": "http://j.x/CN/current.shtml"}}
            found = collect.fetch_magtech(journal, date(2026, 6, 1), http)
            self.assertEqual([r["id"] for r in found], ["url:http://j.x/CN/abstract/abstract1.shtml"])
        finally:
            collect.DELAY = old_delay

    def test_an_article_without_a_publication_date_takes_its_issue_day_before_the_online_date(self):
        self.assertEqual(collect.magtech_issue_day("<b>2023年, 第10期, 总第520期</b>"), "2023-10-25")
        self.assertEqual(collect.magtech_issue_day("no heading"), "")
        bare = self.PAGE.replace("出版日期:&nbsp; 2026-09-25", "出版日期:&nbsp; ")
        self.assertEqual(collect.magtech_article(bare, "http://x/1.shtml", "jryj", "2026-09-25")["date"], "2026-09-25")
        self.assertEqual(collect.magtech_article(bare, "http://x/1.shtml", "jryj")["date"], "2026-10-19", "the online date is the last resort")
        self.assertEqual(collect.magtech_article(self.PAGE, "http://x/1.shtml", "jryj", "2020-01-25")["date"], "2026-09-25", "a printed date wins")

    def test_issue_pages_out_of_order_do_not_end_the_walk_back_early(self):
        class Response:
            text, apparent_encoding = "", "utf-8"
        # page 9 is an issue older than the window, page 8 one inside it, pages 7, 6 and 5 older: the walk ends at 5
        day = {1: "2026-09-25", 2: "2026-05-25", 3: "2026-07-25", 4: "2026-04-25", 5: "2026-03-25", 6: "2026-02-25", 7: "2026-08-25"}
        issue = {"current": 1, 9: 2, 8: 3, 7: 4, 6: 5, 5: 6, 4: 7}
        asked = []
        def http(url, ua):
            asked.append(url)
            r = Response()
            if "/abstract/" in url:
                r.text = self.PAGE.replace("2026-09-25", day[int(url.split("abstract")[-1].split(".")[0])])
            else:
                key = "current" if url.endswith("current.shtml") else int(url.split("volumn_")[1].split(".")[0])
                if key in issue:
                    r.text = '<a href="/CN/volumn/volumn_9.shtml">上一期</a>' * (key == "current") + f'<a href="/CN/abstract/abstract{issue[key]}.shtml">a</a>'
            return r
        old_delay, collect.DELAY = collect.DELAY, 0
        try:
            journal = {"id": "jryj", "config": {"base": "http://j.x", "current": "http://j.x/CN/current.shtml"}}
            found = collect.fetch_magtech(journal, date(2026, 6, 1), http)
            self.assertEqual(sorted(r["date"] for r in found), ["2026-07-25", "2026-09-25"], "the issue behind an older one is still read")
            self.assertNotIn("http://j.x/CN/volumn/volumn_4.shtml", asked, "three older issues in a row end the walk")
        finally:
            collect.DELAY = old_delay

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


class TwoMoreChineseSites(unittest.TestCase):
    """管理科学学报 (jmsc) and 经济学（季刊） on 北京大学期刊网 (ccj)."""
    JMSC = ('<meta name="DC.Title" content="技术封锁与创新质量:基于实体清单的证据?"/><meta name="DC.Contributor" content="游家兴，于明洋"/>'
            '<meta name="DC.Date" content="2026-12-13"/><meta name="citation_firstpage" content="37"/><meta name="citation_lastpage" content="52"/>'
            '<meta name="citation_pdf_url" content="http://j.x/jmsc/article/pdf/1"/><div class="title" id="EnTitleValue">Technology blockade and innovation quality</div>'
            '<p id="CnAbstractValue">本研究基于2004年—2021年数据,考察其影响.研究发现，提高10.5%.在(ALK)中，由t值判断.</p>'
            f'<p id="EnAbstractValue">{"Results show an effect. " * 12}</p>')
    ROW = {"articleId": "11", "title": "税负公平促进效率提升", "titleEn": "Tax Burden Equity", "author": "赵仁杰,钟世虎", "pageStr": "22-40"}
    CCJ = ('<ul class="AuthorUl" id="partAuthor_Ul"><li><a href="/s"><span> 赵仁杰 </span></a><a href="#authorNo_2">2</a></li>'
           '<li><a href="/s"><span>钟世虎</span></a><a href="#authorNo_1">1</a></li></ul>'
           '<ul id="partCompany_Ul"><li><a name="authorNo_1"><span>1</span></a> <span>上海国家会计学院</span></li>'
           '<li><a name="authorNo_2"><span>2</span></a> <span> 西北大学中国西部经济发展研究院; 西北大学经济管理学院</span></li></ul>'
           '<h3 class="cas_nav_daohang" id="0"><b>摘要</b></h3><div style="x" class="main_content_center_left_zhengwen">'
           '本文基于国地税合并前企业所得税征管机构差异,考察征纳联系变化对企业间税负公平和资源配置效率的影响;提高约10%,这一效应更明显。</div>'
           f'<h3 class="cas_nav_daohang" id="1"><b>Abstract</b></h3><div class="main_content_center_left_zhengwen">{"We study taxes. " * 20}</div>')

    def _run(self, kind, pages, since, known=()):
        class Response:
            apparent_encoding = "utf-8"
        asked = []
        def http(url, ua):
            asked.append(url)
            self.assertIn("FinPaperRadar", ua, "these sites are asked under the project's own name")
            r = Response()
            r.text = pages.get(url, "<html></html>")
            r.json = lambda: json.loads(r.text)
            return r
        old_delay, collect.DELAY = collect.DELAY, 0
        try:
            journal = {"id": "x", "config": {"base": "http://j.x", "jid": "9"}}
            return collect.FETCHERS[kind](journal, since, http, set(known), today=date(2026, 12, 27)), asked
        finally:
            collect.DELAY = old_delay

    def test_latin_marks_become_chinese_ones_but_numbers_and_english_keep_theirs(self):
        self.assertEqual(collect.chinese_marks("样本为2,000家,提高10.5%.结果稳健."), "样本为2,000家，提高10.5%。结果稳健。")
        self.assertEqual(collect.chinese_marks("Fama, French et al. (1993) model"), "Fama, French et al. (1993) model")

    def test_a_management_sciences_article_page(self):
        r = collect.jmsc_article(self.JMSC, "http://j.x/1", "jmsc", 2026, 10)
        self.assertEqual((r["title"], r["authors"]), ("技术封锁与创新质量：基于实体清单的证据？", ["游家兴", "于明洋"]))
        self.assertEqual(r["abstract"], "本研究基于2004年—2021年数据，考察其影响。研究发现，提高10.5%。在(ALK)中，由t值判断。")
        self.assertEqual((r["date"], r["cite"]), ("2026-12-13", {"year": 2026, "issue": 10, "pages": "37-52"}))
        self.assertNotIn("month_only", r)
        self.assertEqual(r["pdf"], "http://j.x/jmsc/article/pdf/1")
        self.assertEqual(r["title_en_journal"], "Technology blockade and innovation quality")
        self.assertTrue(r["abstract_en"].startswith("Results show"))
        late = collect.jmsc_article(self.JMSC, "http://j.x/1", "jmsc", 2025, 10)
        self.assertEqual((late["date"], late["month_only"]), ("2025-10-28", True), "put online long after its issue: the issue's month")
        self.assertIsNone(collect.jmsc_article(self.JMSC.replace("游家兴，于明洋", ""), "u", "jmsc", 2026, 10))

    def test_an_economic_quarterly_article_page(self):
        r = collect.ccj_article(self.CCJ, self.ROW, "http://j.x/a", "ceq", 2026, 4)
        self.assertEqual((r["date"], r["month_only"]), ("2026-07-28", True), "six issues a year: no. 4 is July")
        self.assertEqual(r["orgs"], ["西北大学中国西部经济发展研究院", "上海国家会计学院"], "by the number beside the name; the first institution only")
        self.assertTrue(r["abstract"].startswith("本文基于") and "差异，考察" in r["abstract"] and "10%，这一" in r["abstract"])
        self.assertTrue(r["abstract_en"].startswith("We study"))
        self.assertIsNone(collect.ccj_article(self.CCJ, {**self.ROW, "title": "《经济学》(季刊)投稿体例"}, "u", "ceq", 2026, 1))
        # Without an abstract the site shows the opening of the paper there, marked ＜正＞: that is not an abstract.
        opening = re.sub(r'(main_content_center_left_zhengwen"[^>]*>)', r"\1＜正＞一、引 言", self.CCJ)
        self.assertNotEqual(opening, self.CCJ)
        self.assertEqual(collect.ccj_article(opening, self.ROW, "u", "ceq", 2026, 4)["abstract"], "")

    def test_thousands_with_a_gap(self):
        self.assertEqual(collect.joined_thousands("90 816个样本，14 305 笔，2006—2016 年，S&P 500 指数"), "90816个样本，14305 笔，2006—2016 年，S&P 500 指数")
        self.assertIsNone(collect.ccj_article(self.CCJ, {**self.ROW, "title": "CHINA ECONOMIC QUARTERLY"}, "u", "ceq", 2026, 1))

    def test_only_the_issues_of_the_window_are_read_and_stored_papers_are_not_read_again(self):
        pages = {"http://j.x/jmsc/issue/browser": "<a href='jmsc/article/issue/2026_10'>10</a><a href='jmsc/article/issue/2026_9'>9</a><a href='jmsc/article/issue/2025_1'>1</a>",
                 "http://j.x/jmsc/article/issue/2026_10": "<a href='jmsc/article/abstract/1'>a</a><a class='b' href='jmsc/article/abstract/1'>again</a><a href='jmsc/article/abstract/2'>b</a>",
                 "http://j.x/jmsc/article/abstract/1": self.JMSC, "http://j.x/jmsc/article/abstract/2": self.JMSC}
        found, asked = self._run("jmsc", pages, date(2026, 10, 1), known={"url:http://j.x/jmsc/article/abstract/2"})
        self.assertEqual([r["id"] for r in found], ["url:http://j.x/jmsc/article/abstract/1"])
        self.assertEqual(len(asked), 3, "the archive, one issue, one paper")

        listing = "http://j.x/Journal/GetJournalArticle?page=1&limit=60&JournalId=9&volumeNo=&issueNo=04&viid=44"
        pages = {"http://j.x/journal/HistoryBrowsing?jid=9": '<b>2026 </b><a href="/journal/info?jid=9&volumeNo=&issueNo=04&viid=44">4</a>'
                                                             '<b>2025 </b><a href="/journal/info?jid=9&volumeNo=&issueNo=04&viid=33">4</a>',
                 listing: json.dumps({"data": {"data": [self.ROW, {**self.ROW, "articleId": "12"}, {**self.ROW, "articleId": "13", "author": None}]}}),
                 "http://j.x/article/info?aid=11": self.CCJ, "http://j.x/article/info?aid=12": self.CCJ}
        found, asked = self._run("ccj", pages, date(2026, 1, 1), known={"url:http://j.x/article/info?aid=12"})
        self.assertEqual([(r["id"], r["cite"]["issue"]) for r in found], [("url:http://j.x/article/info?aid=11", 4)])
        self.assertEqual(len(asked), 3)
        for kind in ("jmsc", "ccj"):
            with self.assertRaises(RuntimeError):  # the site answers with pages that list nothing
                self._run(kind, {}, date(2026, 1, 1))

    def test_a_paper_filled_in_from_elsewhere_is_not_taken_twice(self):
        store = {"items": [{"id": "doi:1", "src": "x", "title": "税负公平，促进效率提升", "date": "2026-09-28", "via": "search.napstic.cn"},
                           {"id": "doi:2", "src": "y", "title": "另一篇", "date": "2026-09-28", "via": "search.napstic.cn"}]}
        found = [{"id": "url:1", "src": "x", "title": "税负公平促进效率提升", "date": "2026-09-28"}, {"id": "url:2", "src": "x", "title": "另一篇", "date": "2026-09-28"}]
        old = collect.FETCHERS["ccj"]
        collect.FETCHERS["ccj"] = lambda *a, **k: found
        try:
            log = collect.collect_journal({"id": "x", "kind": "ccj"}, store, date(2026, 1, 1))
        finally:
            collect.FETCHERS["ccj"] = old
        self.assertEqual((log["new"], [it["id"] for it in store["items"]]), (1, ["doi:1", "doi:2", "url:2"]), "the same title in another journal is another paper")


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

    def test_a_stock_is_exported_in_batches_and_answers_pass_the_same_checks(self):
        import json, tempfile
        from pathlib import Path
        sj = dict(JRYJ, id="sj", finance="strict")
        store = {"items": [{"id": "a", "src": "sj", "title": "银行信贷与企业投资", "abstract": "样本为 2010 年的银行。", "date": "2024-01-10"},
                           {"id": "b", "src": "sj", "title": "关税与出口", "abstract": "研究关税。", "date": "2024-02-10"},
                           {"id": "c", "src": "sj", "title": "汇率", "abstract": "研究汇率。", "date": "2024-03-10"},
                           {"id": "d", "src": "sj", "title": "已有", "date": "2024-03-10", "keep": True, "zh": "旧", "by": "weekly"}]}
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            todo = [it for it in store["items"] if "keep" not in it]
            self.assertEqual(describe.export_batches(todo, {"sj": sj}, folder, 2), 2)
            batch = json.loads((folder / "batch_d_001.json").read_text(encoding="utf-8"))
            self.assertEqual([p["id"] for p in batch["papers"]], ["a", "b"])
            self.assertIn("finance question", batch["papers"][0]["question"])
            answers = [{"id": "a", "title": "银行信贷与企业投资", "keep": True, "ai": False, "zh": "研究 2010 年银行信贷。", "title_en": "Bank Credit", "en": "Studies bank credit."},
                       {"id": "b", "title": "关税与出口", "keep": False},
                       {"id": "c", "title": "汇率", "keep": True, "ai": False, "zh": "汇率上升 30%。", "title_en": "FX", "en": "FX."},  # a number not in the abstract
                       {"id": "d", "title": "已有", "keep": False}, {"id": "zz", "title": "?"}]
            (folder / "answer_d_001.json").write_text(json.dumps({"answers": answers}, ensure_ascii=False), encoding="utf-8")
            got = describe.import_answers(store, {"sj": sj}, folder, "agent")
            self.assertEqual(got, {"kept": 1, "dropped": 1, "unknown": 1, "rejected": 1})
            a, b, c, d = store["items"]
            self.assertEqual((a["keep"], a["by"], a["title_en"], "abstract" in a), (True, "agent", "Bank Credit", True))
            self.assertEqual((b["keep"], "abstract" in b), (False, False), "a dropped paper loses its abstract")
            self.assertNotIn("keep", c)
            self.assertEqual((d["keep"], d["by"]), (True, "weekly"), "a paper settled before is left alone")
            self.assertEqual(json.loads((folder / "rejected_d.json").read_text(encoding="utf-8"))[0]["id"], "c")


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

    def test_a_stored_paper_crossref_no_longer_returns_is_kept(self):
        store = {"items": [{"id": "doi:10.1/old", "src": "rfs", "title": "Old", "url": "u", "date": "2025-06-01", "keep": True}]}
        new = {"id": "doi:10.1/new", "src": "rfs", "title": "New", "url": "u2", "date": "2026-12-01"}
        with mock.patch.dict(collect.FETCHERS, {"crossref": lambda journal, since, http: [dict(new)]}):
            log = collect.collect_journal(OVERSEAS, store, date(2025, 12, 13))
        self.assertEqual([it["id"] for it in store["items"]], ["doi:10.1/old", "doi:10.1/new"], "out of the window, still stored")
        self.assertEqual(log["new"], 1)
        self.assertNotIn("dropped", log)

    def test_every_stored_paper_is_shown_however_old(self):
        mine = dict(OVERSEAS, id="jryj", since=date(2023, 10, 1))
        store = {"items": [{"id": "old", "src": "jryj", "title": "Old", "url": "u", "date": "2023-10-25", "keep": True},
                           {"id": "older", "src": "jryj", "title": "Older", "url": "u", "date": "2023-09-25", "keep": True},
                           {"id": "x", "src": "rfs", "title": "X", "url": "u", "date": "2023-10-25", "keep": True}]}
        self.assertEqual([it["t"] for it in site_data.build(store, [OVERSEAS, mine], date(2026, 12, 13))["items"]], ["X", "Old", "Older"],
                         "no window on the page: a paper once stored stays listed")
        window = date(2025, 12, 13)
        self.assertEqual(collect.window_start(mine, window), date(2023, 10, 1))
        self.assertEqual(collect.window_start(dict(mine, since="2023-10-01"), window), date(2023, 10, 1), "written as text")
        self.assertEqual(collect.window_start(dict(mine, since=date(2026, 6, 1)), window), window, "never later than the rolling window")
        self.assertEqual(collect.window_start(OVERSEAS, window), window)
        # every monthly issue from the start day to today can be read, not only the last fourteen
        self.assertEqual(len(collect._months_back(date(2023, 10, 1), date(2026, 12, 23))), 40)
        self.assertEqual(collect._months_back(date(2023, 10, 1), date(2026, 12, 23))[-1], (2023, 9))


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
        self.assertEqual([by_id[k]["kind"] for k in ("tjyj", "jmsc", "ceq")], ["stored", "jmsc", "ccj"])
        self.assertEqual({by_id[k].get("finance") for k in ("tjyj", "jmsc", "ceq")}, {"strict"})


class Relay(unittest.TestCase):
    """A journal read on the web server and passed on as one JSON file (管理世界)."""

    def test_the_relay_file_gives_records_inside_the_window_with_where_they_were_printed(self):
        class Response:
            def json(self):
                return {"papers": [
                    {"url": "http://j.x/web/xq?leafId=226&docId=2", "title": "平台集团化与债务风险", "title_en": "Group Formation and Debt Risks",
                     "authors": ["甲某", "乙某某"], "orgs": ["西部大学"], "date": "2026-12-04", "year": 2026, "issue": 12,
                     "pages": "57-72", "abstract": "<p>本文研究债务下沉路径。</p>", "keywords": ["债务风险"]},
                    {"url": "http://j.x/web/xq?leafId=226&docId=1", "title": "一篇旧文", "authors": ["丙某"], "date": "2023-01-04", "abstract": "旧"},
                    {"url": "http://j.x/web/xq?leafId=226&docId=3", "title": "本刊征稿启事", "authors": [], "date": "2026-12-04", "abstract": ""},
                    {"url": "", "title": "没有地址", "date": "2026-12-04"}]}
        journal = {"id": "mwm", "config": {"url": "https://site.x/files/journals/mwm/papers.json"}}
        found = collect.fetch_relay(journal, date(2026, 1, 1), lambda url, ua: Response())
        self.assertEqual(len(found), 1, "the old paper, the notice and the one without an address are left out")
        r = found[0]
        self.assertEqual(r["id"], "url:http://j.x/web/xq?leafId=226&docId=2")
        self.assertEqual((r["src"], r["title"], r["date"], r["abstract"]), ("mwm", "平台集团化与债务风险", "2026-12-04", "本文研究债务下沉路径。"))
        self.assertEqual(r["orgs"], ["西部大学", ""], "one entry per author")
        self.assertEqual(r["cite"], {"year": 2026, "issue": 12, "pages": "57-72"})
        self.assertEqual(r["title_en_journal"], "Group Formation and Debt Risks")
        self.assertIn("relay", collect.FETCHERS)

    def test_a_page_the_journal_took_down_is_no_longer_linked_and_the_paper_keeps_where_it_was_printed(self):
        paper = {"url": "http://j.x/web/xq?leafId=226&docId=2", "title": "平台集团化与债务风险", "title_en": "Group Formation and Debt Risks", "authors": ["甲某"], "date": "2026-12-04",
                 "year": 2026, "issue": 12, "pages": "57-72", "abstract": "本文研究债务下沉路径。", "live": True}

        def relay(live):
            class Response:
                def json(self):
                    return {"papers": [dict(paper, live=live)]}
            return lambda url, ua: Response()

        journal = {"id": "mwm", "name": "管理世界", "name_en": "Journal of Management World", "group": "domestic", "kind": "relay",
                   "since": "2026-12-01", "config": {"url": "https://site.x/files/journals/mwm/papers.json"}}
        store = {"items": []}
        collect.collect_journal(journal, store, date(2026, 12, 1), relay(True))
        item = store["items"][0]
        self.assertNotIn("offline", item)
        item.update(keep=True, zh="概括", title_en="A Title the Model Wrote")
        row = site_data.build(store, [journal], date(2026, 12, 23))["items"][0]
        self.assertEqual((row["u"], row["ci"]), (paper["url"], [2026, 12, "57-72"]))
        self.assertEqual(row["te"], "Group Formation and Debt Risks", "the journal's own English title is the one shown")

        log = collect.collect_journal(journal, store, date(2026, 12, 1), relay(False))  # the next issue is out
        self.assertEqual((log["new"], len(store["items"]), item.get("offline")), (0, 1, True))
        row = site_data.build(store, [journal], date(2027, 1, 20))["items"][0]
        self.assertEqual((row["u"], row["ci"]), ("", [2026, 12, "57-72"]))
        self.assertEqual(item["url"], paper["url"], "the address stays in the store: the paper's own page keeps its address")

        collect.collect_journal(journal, store, date(2026, 12, 1), relay(True))  # the list was read short one week
        self.assertNotIn("offline", item)


if __name__ == "__main__":
    unittest.main()
