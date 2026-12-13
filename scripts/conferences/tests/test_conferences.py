"""python3 -m unittest scripts.conferences.tests.test_conferences -v"""

import unittest

from scripts.conferences import collect, describe, site_data
from scripts.conferences.schools import school

LIST_OLD = ('<article class="session-item" id="2033"> <span class="association-name">American Finance Association</span></article>'
            '<article class="session-item" id="9"> <span class="association-name">Econometric Society</span></article>')
LIST_NEW = "<article class='session-item' id=\"1767\"> <span class='association-name'>American Finance Association</span></article>"
SESSION_OLD = ('<h1>x</h1><h1 style="clear:both;">Asset Pricing: Factors</h1> <span class="date"> Friday, Jan. 5, 2018 </span>'
               '<article class="paper" id="14614"> <h3 class="paper-title"> An Anatomy of Arbitrageurs </h3>'
               '<section class="authors"> <div class="author"> <div class="name">Jie Li</div>, <div class="organization">INSEAD</div> </div>'
               '<div class="author"> <div class="name">Wei Xiong</div>, <div class="organization">Princeton University and NBER</div> </div></section>'
               '<a class="download-icon" href="/conference/2018/preliminary/paper/hnerD6Zi">Download Preview</a>'
               '<section class="abstract"> <h4 class="abstract-title">Abstract</h4> This paper studies<br> arbitrageurs. </section></article>')


class Program(unittest.TestCase):
    def test_sessions_on_old_and_new_list_pages(self):
        self.assertEqual(collect.aea_sessions(LIST_OLD, "American Finance Association"), ["2033"])
        self.assertEqual(collect.aea_sessions(LIST_NEW, "American Finance Association"), ["1767"])

    def test_session_page(self):
        [p] = collect.aea_session(SESSION_OLD, "https://www.aeaweb.org/conference/2018/preliminary/2033", "afa", 2018)
        self.assertEqual((p["id"], p["date"], p["session"], p["title"]), ("afa:2018:14614", "2018-01-05", "Asset Pricing: Factors", "An Anatomy of Arbitrageurs"))
        self.assertEqual(p["authors"], [{"name": "Jie Li", "org": "INSEAD"}, {"name": "Wei Xiong", "org": "Princeton University and NBER"}])
        self.assertEqual(p["abstract"], "This paper studies arbitrageurs.")
        self.assertEqual(p["url"], "https://www.aeaweb.org/conference/2018/preliminary/paper/hnerD6Zi")

    def test_conftool_session(self):
        page = ("<span class='font14'><b>AP 02: Machine Learning Methods</b></span>"
                "<div id='paperID490'> <p class=\"paper_title\">Machine Learning Mutual Fund Flows</p>"
                "<p class=\"paper_author\"> <u>J&uuml;rg Fausch</u><sup>1</sup>, Moreno Frigg<sup>2</sup></p>"
                "<p class=\"paper_organisation\">1:&nbsp;Lucerne University; 2:&nbsp;University of Neuch&acirc;tel</p>"
                "<p class=\"paper_abstract\">We predict fund flows.</p></div>")
        [p] = collect.conftool_session(page, "https://x/index.php?page=browseSessions&form_session=559", "efa", 2026, "2026-08-20")
        self.assertEqual((p["id"], p["session"], p["session_id"]), ("efa:2026:490", "AP 02: Machine Learning Methods", "559"))
        self.assertEqual(p["authors"], [{"name": "Jürg Fausch", "org": "Lucerne University"}, {"name": "Moreno Frigg", "org": "University of Neuchâtel"}])

    def test_finished_meetings_are_read_once(self):
        conf = {"id": "afa", "kind": "aea", "host": "AFA"}
        store = {"items": [{"id": "afa:2018:1", "src": "afa", "year": 2018, "date": "2018-01-05"}]}
        calls = []
        collect.FETCHERS["aea"], old = (lambda c, y, http=None: calls.append(y) or []), collect.FETCHERS["aea"]
        try:
            logs = collect.collect(conf, store, [2018, 2027], this_year=2026)
        finally:
            collect.FETCHERS["aea"] = old
        self.assertEqual(calls, [2027])
        self.assertEqual(logs[0]["skipped"], 1)


class Schools(unittest.TestCase):
    def test_names(self):
        self.assertEqual(school("University of Chicago Booth School of Business"), ("University of Chicago", False))
        self.assertEqual(school("Princeton University and NBER"), ("Princeton University", False))
        self.assertEqual(school("University of British Columbia"), ("University of British Columbia", False))
        self.assertEqual(school("Tsinghua University PBC School of Finance"), ("Tsinghua University", True))
        self.assertEqual(school("CUHK Business School"), ("Chinese University of Hong Kong", True))
        self.assertEqual(school("Southern University of Finance, Chengdu"), ("Southern University of Finance", True))
        self.assertEqual(school(""), ("", False))


class Describe(unittest.TestCase):
    ITEM = {"title": "Machine Learning Fund Flows", "abstract": "Flows rise 3%."}
    IDS = {"asset-pricing", "portfolio-risk", "general"}

    def test_valid_and_invalid(self):
        ok = describe.validate({"title_zh": "机器学习与基金流量", "zh": "流量上升 3%。", "en": "Flows rise 3%.",
                                "domains": ["portfolio-risk", "nope"], "methods": ["ml", "empirical", "magic"], "ai": True}, self.ITEM, self.IDS)
        self.assertEqual((ok["domains"], ok["methods"], ok["ai"]), (["portfolio-risk"], ["ml", "empirical"], True))
        with self.assertRaises(describe.DescribeError):
            describe.validate({"title_zh": "x", "zh": "y", "en": "z", "domains": [], "methods": ["ml"], "ai": True}, self.ITEM, self.IDS)
        with self.assertRaises(describe.DescribeError):
            describe.validate({"title_zh": "x", "zh": "增长 9%", "en": "z", "domains": ["general"], "methods": ["ml"], "ai": False}, self.ITEM, self.IDS)


class Dashboard(unittest.TestCase):
    def test_counts(self):
        def paper(pid, year, orgs, ai=False, doms=("asset-pricing",), keep=True, session="S1"):
            return {"id": pid, "src": "afa", "year": year, "date": f"{year}-01-05", "title": pid, "url": "u" + pid, "session": session,
                    "authors": [{"name": "A", "org": o} for o in orgs], **({"keep": True, "ai": ai, "domains": list(doms), "methods": ["empirical"]} if keep else {})}
        store = {"items": [
            paper("1", 2026, ["Harvard Business School", "Tsinghua University"], ai=True),
            paper("2", 2026, ["Harvard University and NBER"], doms=("corporate-finance",)),
            paper("3", 2026, ["Stanford University"], keep=False),
            paper("4", 2025, ["Stanford University"]),
        ]}
        dash = site_data.build_dashboard(store, {"id": "afa", "name": "AFA 年会", "name_en": "AFA"}, [{"id": "asset-pricing", "zh": "资产定价"}])
        b = dash["byYear"]["2026"]
        self.assertEqual((b["papers"], b["described"], b["ai"], b["sessions"]), (3, 2, 1, 1))
        self.assertEqual(b["top"][0], ["Harvard University", 2, False])
        self.assertIn(["Tsinghua University", 1, True], b["top"])
        self.assertEqual([c["t"] for c in b["china"]], ["1"])
        self.assertEqual(b["domains"], {"asset-pricing": 1, "corporate-finance": 1})
        self.assertEqual(dash["years"], [2025, 2026])


if __name__ == "__main__":
    unittest.main()
