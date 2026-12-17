"""Code links taken from the arXiv comment and abstract (code_links.py), their site field
``cu``, and the backfill of arXiv comments for papers stored without them.

    python3 -m unittest scripts.arxiv_radar.tests.test_code_links -v

No network: the arXiv client is a local fake.
"""

from __future__ import annotations

import unittest
from unittest import mock

from scripts.arxiv_radar import build_site_data as bsd
from scripts.arxiv_radar import fetch_papers as fp
from scripts.arxiv_radar.code_links import code_urls, extract_code_urls
from scripts.arxiv_radar.tests.test_site_fields import enriched


class ExtractTest(unittest.TestCase):
    def check(self, text, expected):
        self.assertEqual(extract_code_urls(text), expected, text)

    def test_trailing_punctuation_and_git_suffix(self):
        self.check("Code is available at https://github.com/foo/Bar.", ["https://github.com/foo/Bar"])
        self.check("see https://github.com/foo/bar, and more", ["https://github.com/foo/bar"])
        self.check("(https://github.com/foo/bar);", ["https://github.com/foo/bar"])
        self.check("https://github.com/foo/bar.git.", ["https://github.com/foo/bar"])
        self.check("https://github.com/LuoX/TEMG-TTA/.", ["https://github.com/LuoX/TEMG-TTA"])
        # A dot inside the name stays; only the sentence's full stop goes.
        self.check("Code: https://github.com/foo/socket.io.", ["https://github.com/foo/socket.io"])
        # Names may end in "-" or "_".
        self.check("https://github.com/foo/Whose-startup-", ["https://github.com/foo/Whose-startup-"])

    def test_several_links_in_order_without_repeats(self):
        text = ("Code: https://github.com/a/one and https://gitlab.com/group/sub/two. Data: "
                "https://huggingface.co/datasets/a/data; model https://hf.co/a/model. "
                "Releases: https://github.com/a/one/releases/tag/v1.0 https://github.com/A/One")
        self.check(text, [
            "https://github.com/a/one",
            "https://gitlab.com/group/sub/two",
            "https://huggingface.co/datasets/a/data",
            "https://huggingface.co/a/model",
        ])

    def test_non_code_links_are_left_out(self):
        for text in (
            "Project page: https://foo.github.io/bar/ and https://arxiv.org/abs/2501.00001",
            "Archived at https://doi.org/10.5281/zenodo.24670935.",
            "We release it on GitHub.",
            "https://github.com/ and https://github. and https://github.com/onlyanaccount/",
            "https://github.com/orgs/foo and https://github.com/topics/finance",
            "https://huggingface.co/papers/2501.00001 https://huggingface.co/collections/a/b "
            "https://huggingface.co/blog/post https://huggingface.co/datasets/onlyowner",
            "https://gist.github.com/foo/abc123 https://raw.githubusercontent.com/a/b/main/x.py",
        ):
            self.check(text, [])

    def test_latex_and_broken_spacing(self):
        self.check(r"Github~\footnote{https://github.com/DVampire/FinWorld}.", ["https://github.com/DVampire/FinWorld"])
        self.check(r"\href{https://github.com/f/Diffble-card-SR}{code}", ["https://github.com/f/Diffble-card-SR"])
        self.check("code at https://github. com/horizon-llm/AlphaQuanter.", ["https://github.com/horizon-llm/AlphaQuanter"])
        self.check("at https: //github.com/Tizzzzy/FinChart-Bench.", ["https://github.com/Tizzzzy/FinChart-Bench"])
        self.check("at https://github.com/justajustin/ FinHopper/.", ["https://github.com/justajustin/FinHopper"])
        self.check("at github.com/eunbyeol-cho/K-FinHallu.", ["https://github.com/eunbyeol-cho/K-FinHallu"])
        self.check("https://github.com/YHJ1223/T2ER.项目名称", ["https://github.com/YHJ1223/T2ER"])
        # Two sentences glued by a missing space after the link.
        self.check("are available at https://github.com/xnlp-lab/RealFin.A 5-year bond",
                   ["https://github.com/xnlp-lab/RealFin"])

    def test_comment_first_then_abstract_and_a_limit(self):
        paper = {
            "comment": "Accepted at KDD. Code: https://github.com/a/from-comment",
            "abstract": "We release https://github.com/a/from-abstract and https://github.com/a/from-comment "
                        "and https://github.com/a/third https://github.com/a/fourth",
        }
        self.assertEqual(code_urls(paper), [
            "https://github.com/a/from-comment", "https://github.com/a/from-abstract", "https://github.com/a/third",
        ])
        self.assertEqual(code_urls({"comment": None, "abstract": ""}), [])


class SiteFieldTest(unittest.TestCase):
    def test_links_go_into_the_list_record(self):
        record, _ = bsd.slim_paper(enriched(comment="12 pages. Code: https://github.com/foo/bar.",
                                            abstract="Weights at https://huggingface.co/foo/bar-7b."))
        self.assertEqual(record["cu"], ["https://github.com/foo/bar", "https://huggingface.co/foo/bar-7b"])
        self.assertEqual(record["cd"], 1)
        self.assertIn("cu", bsd.SCHEMA)

    def test_no_links_no_field(self):
        record, _ = bsd.slim_paper(enriched(comment="12 pages", abstract="No links here."))
        self.assertNotIn("cu", record)

    def test_a_written_repository_means_code_even_when_the_llm_did_not_say(self):
        record, _ = bsd.slim_paper(enriched(reproducibility={"code": None, "data_public": None},
                                            abstract="Code: https://github.com/foo/bar"))
        self.assertEqual(record["cd"], 1)
        # A dataset alone is not code.
        record, _ = bsd.slim_paper(enriched(reproducibility={"code": None, "data_public": None},
                                            abstract="Data: https://huggingface.co/datasets/foo/bar"))
        self.assertEqual(record["cu"], ["https://huggingface.co/datasets/foo/bar"])
        self.assertNotIn("cd", record)


class FakeClient:
    def __init__(self, results, fail=False):
        self.results_list, self.fail, self.searches = results, fail, []

    def results(self, search):
        self.searches.append(list(search.id_list))
        if self.fail:
            raise RuntimeError("HTTP 429")
        yield from (r for r in self.results_list if r["id"] in search.id_list)


class MetadataBackfillTest(unittest.TestCase):
    def setUp(self):
        patcher = mock.patch.object(fp, "build_paper_record", side_effect=lambda r: r)
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_fills_comments_of_shown_papers_stored_without_them(self):
        old = enriched(1, comment="", primary_category="")
        hidden = enriched(2, comment="", primary_category="", relevance=1)  # not on the site
        current = enriched(3, comment="kept", primary_category="q-fin.ST")
        venue = enriched(4, id="doi:10.1145/1", comment="", primary_category="")
        papers = [old, hidden, current, venue]
        client = FakeClient([{"id": old["id"], "primary_category": "q-fin.TR", "comment": "Code: https://github.com/a/b",
                              "journal_ref": "", "doi": ""}])
        report = fp.backfill_arxiv_metadata(papers, limit=10, client=client)
        self.assertEqual(client.searches, [[old["id"]]])
        self.assertEqual(report, {"missing": 1, "requested": 1, "filled": 1, "error": None})
        self.assertEqual(old["comment"], "Code: https://github.com/a/b")
        self.assertEqual(old["primary_category"], "q-fin.TR")
        self.assertEqual(hidden["comment"], "")
        self.assertEqual(current["comment"], "kept")

    def test_limit_batches_and_failure_keep_the_run_going(self):
        papers = [enriched(i, comment="", primary_category="") for i in range(5)]
        client = FakeClient([], fail=True)
        report = fp.backfill_arxiv_metadata(papers, limit=4, client=client, batch=2)
        self.assertEqual(report["missing"], 5)
        self.assertEqual(report["requested"], 4)
        self.assertEqual(len(client.searches), 1)  # stopped after the first failure
        self.assertIn("429", report["error"])
        self.assertTrue(all(p["comment"] == "" for p in papers))


if __name__ == "__main__":
    unittest.main()
