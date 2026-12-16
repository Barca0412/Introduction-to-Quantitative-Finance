import json
import tempfile
import unittest
from datetime import date
from pathlib import Path
from unittest import mock

from scripts.arxiv_radar import ssrn

ABSTRACT = ("<jats:title>Abstract</jats:title><jats:p>We use <jats:italic>machine learning</jats:italic> to predict "
            "stock returns from earnings calls &amp; news, and show the signal survives trading costs.</jats:p>")


def item(number="7808219", title="Machine Learning and Stock Returns", abstract=ABSTRACT, **extra):
    return {
        "DOI": f"10.2139/ssrn.{number}",
        "title": [title],
        "author": [{"given": "Ann", "family": "Lee"}, {"given": "Bo", "family": "Wu"}, {"name": "Some Lab"}],
        "created": {"date-parts": [[2026, 12, 11]]},
        "posted": {"date-parts": [[2026]]},
        "abstract": abstract,
        **extra,
    }


class SsrnParseTest(unittest.TestCase):
    def test_number_from_doi(self):
        self.assertEqual(ssrn.ssrn_number("10.2139/ssrn.7808219"), "7808219")
        self.assertEqual(ssrn.ssrn_number("10.2139/SSRN.12"), "12")
        self.assertEqual(ssrn.ssrn_number("10.3386/w35990"), "")
        self.assertIsNone(ssrn.parse_item({"DOI": "10.1016/j.jfineco.2026.1"}))

    def test_parse_item_strips_jats(self):
        paper = ssrn.parse_item(item())
        self.assertEqual(paper["number"], "7808219")
        self.assertEqual(paper["authors"], ["Ann Lee", "Bo Wu", "Some Lab"])
        self.assertEqual(paper["date"], "2026-12-11")  # created, not the year-only posted date
        self.assertTrue(paper["abstract"].startswith("We use machine learning to predict"))
        self.assertIn("earnings calls & news", paper["abstract"])
        self.assertNotIn("<", paper["abstract"])
        self.assertNotIn("Abstract", paper["abstract"])

    def test_double_escaped_text(self):
        paper = ssrn.parse_item(item(title="Correct.&amp;nbsp;Wrong &amp;amp; Right <i>AI</i>"))
        self.assertEqual(paper["title"], "Correct. Wrong & Right AI")

    def test_record_id_doi_and_links(self):
        rec = ssrn.to_record(ssrn.parse_item(item()))
        self.assertEqual(rec["id"], "ssrn:7808219")
        self.assertEqual(rec["doi"], "10.2139/ssrn.7808219")
        self.assertEqual(rec["abs_link"], "https://papers.ssrn.com/sol3/papers.cfm?abstract_id=7808219")
        self.assertEqual(rec["pdf_link"], "")
        self.assertEqual(rec["journal_ref"], "SSRN Working Paper 7808219")
        self.assertEqual(rec["source"], "ssrn")
        self.assertEqual(rec["published_date"], "2026-12-11")
        self.assertEqual(rec["authors"][0], {"name": "Ann Lee"})

    def test_journal_ref_gives_working_paper_venue(self):
        from scripts.arxiv_radar.venues import detect_venue
        venue = detect_venue("SSRN Working Paper 7808219", "journal-ref")
        self.assertEqual(venue["id"], "ssrn")
        self.assertEqual(venue["kind"], "working-paper")
        self.assertEqual(venue["status"], "working-paper")
        self.assertEqual(venue["discipline"], "finance-econ")


class SsrnGateTest(unittest.TestCase):
    def test_gate_needs_ai_finance_and_abstract(self):
        self.assertEqual(ssrn.gate(ssrn.parse_item(item())), {"ai": True, "fin": True, "abstract": True})
        no_ai = ssrn.parse_item(item(title="Dividends and Stock Returns",
                                     abstract="<jats:p>We study dividend policy and stock returns across " + "many firms " * 10 + "</jats:p>"))
        self.assertFalse(ssrn.gate(no_ai)["ai"])
        no_fin = ssrn.parse_item(item(title="Deep Learning for Crop Yields",
                                      abstract="<jats:p>A deep learning model predicts crop yields from satellite data " + "in many regions " * 5 + "</jats:p>"))
        self.assertEqual(ssrn.gate(no_fin)["fin"], False)
        short = ssrn.parse_item(item(abstract="<jats:p>Machine learning for stocks.</jats:p>"))
        self.assertFalse(ssrn.gate(short)["abstract"])

    def test_select_keeps_candidates_and_remembers_the_rest(self):
        items = [
            item("1"),                                                   # candidate
            item("1"),                                                   # listed twice
            item("2", title="Dividends", abstract="<jats:p>" + "Dividend policy and stock returns. " * 5 + "</jats:p>"),
            item("3", title="Already Here: Machine Learning and Stock Returns"),
            item("4"),                                                   # in the radar by id
            item("5"),                                                   # seen before
            {"DOI": "10.1016/x"},                                        # not SSRN
        ]
        radar = [{"id": "2512.00001", "title": "Already Here: Machine Learning and Stock Returns"}, {"id": "ssrn:4"}]
        seen = {"5": {"date": "2026-12-01"}}
        records, counts = ssrn.select(items, radar, seen)
        self.assertEqual([r["id"] for r in records], ["ssrn:1"])
        self.assertEqual(counts["listed"], 6)
        self.assertEqual(counts["candidates"], 1)
        self.assertEqual(counts["already_in_radar_by_title"], 1)
        self.assertEqual(set(seen), {"2", "3", "5"})  # candidates are not remembered: a failed LLM run retries them
        self.assertTrue(seen["3"]["dup"])
        self.assertFalse(seen["2"]["ai"])


class SsrnCollectTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.patches = [
            mock.patch.object(ssrn, "SEEN_FILE", Path(self.tmp.name) / "ssrn_seen.json"),
            mock.patch.object(ssrn, "DELAY", 0),
            mock.patch.object(ssrn, "load_papers", lambda: {"papers": []}),
        ]
        for p in self.patches:
            p.start()

    def tearDown(self):
        for p in self.patches:
            p.stop()
        self.tmp.cleanup()

    def test_pages_through_the_cursor_and_keeps_the_seen_list(self):
        pages = {
            "*": {"message": {"items": [item("1"), item("2", title="Dividends", abstract="<jats:p>" + "Dividends. " * 12 + "</jats:p>")],
                              "next-cursor": "c2", "total-results": 3}},
            "c2": {"message": {"items": [item("3")], "next-cursor": "c3"}},
            "c3": {"message": {"items": [], "next-cursor": "c4"}},
        }
        urls = []

        def fake_json(url):
            urls.append(url)
            from urllib.parse import parse_qs, urlparse
            return pages[parse_qs(urlparse(url).query)["cursor"][0]]

        with mock.patch.object(ssrn.L, "_json", fake_json):
            records, summary = ssrn.collect("2026-12-10")
        self.assertEqual([r["id"] for r in records], ["ssrn:1", "ssrn:3"])
        self.assertEqual(len(urls), 3)
        self.assertIn("prefix%3A10.2139", urls[0])
        self.assertIn("from-created-date%3A2026-12-10", urls[0])
        self.assertNotIn("mailto", urls[0])  # never an e-mail address in the request
        self.assertEqual(summary["stopped"], "")
        self.assertEqual(list(json.loads(ssrn.SEEN_FILE.read_text())), ["2"])

    def test_a_silent_crossref_keeps_what_was_listed(self):
        answers = iter([{"message": {"items": [item("1")], "next-cursor": "c2"}}, None])
        with mock.patch.object(ssrn.L, "_json", lambda url: next(answers)):
            records, summary = ssrn.collect("2026-12-10")
        self.assertEqual([r["id"] for r in records], ["ssrn:1"])
        self.assertEqual(summary["stopped"], "Crossref did not answer")

    def test_old_seen_entries_are_dropped(self):
        ssrn.save_seen({"1": {"date": "2026-01-02"}, "2": {"date": "2026-12-01"}}, today=date(2026, 12, 13))
        self.assertEqual(list(json.loads(ssrn.SEEN_FILE.read_text())), ["2"])


if __name__ == "__main__":
    unittest.main()
