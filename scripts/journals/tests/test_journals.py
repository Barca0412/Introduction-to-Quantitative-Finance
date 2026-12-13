"""python3 -m unittest scripts.journals.tests.test_journals -v"""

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


class Conferences(unittest.TestCase):
    def test_aea_session(self):
        page = ("<article class='paper' id='1'><h3 class='paper-title'>The Real Cost of Benchmarking </h3>"
                "<section class='authors'><div class='author'><div class=\"name\">Christian Kontz</div></div></section>"
                "<a class=\"view-abstract\" href=\"#\">View Abstract</a> <a href=\"/conference/2027/preliminary/paper/tQYrYZKB\">Download Preview (PDF, 2.71 MB)</a>"
                "<div class='abstract'>Abstract Benchmark-linked flows raise betas.</div></article>")
        [r] = collect.aea_session(page, "https://www.aeaweb.org/conference/2027/preliminary/1", "afa", "2027-01-03")
        self.assertEqual((r["title"], r["authors"], r["date"], r["conf"]), ("The Real Cost of Benchmarking", ["Christian Kontz"], "2027-01-03", 1))
        self.assertEqual(r["url"], "https://www.aeaweb.org/conference/2027/preliminary/paper/tQYrYZKB")
        self.assertEqual(r["abstract"], "Benchmark-linked flows raise betas.")

    def test_conftool_session(self):
        page = ("<div id='paperID490'> <div class=\"paper\"><p class=\"paper_title\">Machine Learning Mutual Fund Flows</p>"
                "<p class=\"paper_author\"> <u>J&uuml;rg Fausch</u><sup>1</sup>, Moreno Frigg<sup>1,3</sup></p>"
                "<p class=\"paper_abstract\">We predict fund flows.</p></div></div>")
        [r] = collect.conftool_session(page, "https://x/index.php?form_session=559", "efa", "2026-08-19")
        self.assertEqual((r["id"], r["title"], r["authors"], r["abstract"]), ("conf:efa:490", "Machine Learning Mutual Fund Flows",
                                                                            ["Jürg Fausch", "Moreno Frigg"], "We predict fund flows."))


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
        self.assertGreaterEqual(len(journals), 17)
        self.assertFalse({"jfec", "qf", "mf"} & {j["id"] for j in journals})
        self.assertEqual({j["id"] for j in journals if j["group"] == "conference"}, {"afa", "efa"})
        self.assertTrue(any(j["group"] == "domestic" for j in journals))


if __name__ == "__main__":
    unittest.main()
