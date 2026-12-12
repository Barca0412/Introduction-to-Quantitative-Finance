import unittest

from scripts.arxiv_radar import nber

PAGE = """<html><head>
<meta name="citation_title" content="AI and Asset Prices &amp; Returns">
<meta name="citation_author" content="Ann Lee">
<meta name="citation_author" content="Bo Wu">
<meta name="citation_publication_date" content="2026/11/09">
<meta name="citation_doi" content="10.3386/W35990">
<meta name="citation_technical_report_number" content="w35990">
</head><body>
<nav><a href="/programs-projects/programs-working-groups/labor-studies">Labor Studies</a></nav>
<div class="page-header__intro-inner">
  <p>We use <em>machine learning</em> to predict
  stock returns.</p></div>
<a href="/programs-projects/programs-working-groups/asset-pricing" class="x">Asset Pricing</a>
</body></html>"""


class NberTest(unittest.TestCase):
    def test_parse_page(self):
        page = nber.parse_page(PAGE)
        self.assertEqual(page["title"], "AI and Asset Prices & Returns")
        self.assertEqual(page["authors"], ["Ann Lee", "Bo Wu"])
        self.assertEqual(page["date"], "2026-11-09")
        self.assertEqual(page["doi"], "10.3386/w35990")
        self.assertEqual(page["abstract"], "We use machine learning to predict stock returns.")
        self.assertEqual(page["programs"], ["Asset Pricing"])  # the menu above the abstract is ignored

    def test_record_and_month(self):
        self.assertEqual(nber._month_start("November 2026"), "2026-11-01")
        self.assertIsNone(nber._month_start("soon"))
        rec = nber.to_record("w35990", nber.parse_page(PAGE), "2026-11-01")
        self.assertEqual(rec["id"], "nber:w35990")
        self.assertEqual(rec["source"], "nber")
        self.assertEqual(rec["pdf_link"], "")
        self.assertEqual(rec["journal_ref"], "NBER Working Paper w35990")

    def test_journal_ref_gives_working_paper_venue(self):
        from scripts.arxiv_radar.venues import detect_venue
        venue = detect_venue("NBER Working Paper w35990", "journal-ref")
        self.assertEqual(venue["id"], "nber")
        self.assertEqual(venue["status"], "working-paper")
        self.assertEqual(venue["discipline"], "finance-econ")


if __name__ == "__main__":
    unittest.main()


class NberStopsEarlyTest(unittest.TestCase):
    """A slow or silent NBER site must not hold up the daily update (2026-12-12)."""

    def setUp(self):
        import tempfile
        from pathlib import Path
        from unittest import mock
        self.tmp = tempfile.TemporaryDirectory()
        listed = [{"number": f"w{36000 + i}", "month": "2026-12"} for i in range(20)]
        self.patches = [
            mock.patch.object(nber, "SEEN_FILE", Path(self.tmp.name) / "nber_seen.json"),
            mock.patch.object(nber, "DELAY", 0),
            mock.patch.object(nber, "load_papers", lambda: {"papers": []}),
            mock.patch.object(nber, "list_papers", lambda since: listed),
        ]
        for p in self.patches:
            p.start()

    def tearDown(self):
        for p in self.patches:
            p.stop()
        self.tmp.cleanup()

    def test_stops_after_pages_in_a_row_do_not_answer(self):
        from unittest import mock
        calls = []
        with mock.patch.object(nber.L, "_get", lambda url, attempts, timeout: calls.append((attempts, timeout))):
            records, summary = nber.collect("2026-11-01")
        self.assertEqual(len(calls), nber.MAX_FAILS_IN_ROW)
        self.assertEqual(calls[0], (nber.PAGE_ATTEMPTS, nber.PAGE_TIMEOUT))
        self.assertIn("in a row", summary["stopped"])
        self.assertEqual(records, [])

    def test_stops_at_the_time_budget_and_keeps_what_was_read(self):
        import json
        from unittest import mock
        clock = iter(range(0, 10_000, 10))  # every look at the clock is 10 s later
        with mock.patch.object(nber.time, "monotonic", lambda: next(clock)), \
             mock.patch.object(nber.L, "_get", lambda url, attempts, timeout: PAGE.replace("machine learning", "surveys").encode()):
            records, summary = nber.collect("2026-11-01", budget_s=35)
        self.assertEqual(summary["stopped"], "time budget")
        self.assertEqual(summary["read"], 3)
        self.assertEqual(len(json.loads(nber.SEEN_FILE.read_text())), 3)  # read pages are remembered
