import gzip
import json
import tempfile
import unittest
from pathlib import Path

from scripts.research import coverage


def snapshot(directory: Path) -> None:
    parts = {
        "papers": [{"id": "2601.00001", "title": "LLM Alpha Mining", "date": "2026-01-02", "url": "https://arxiv.org/abs/2601.00001"},
                   {"id": "doi:10.1/kdd.7", "title": "Graph Fraud Detection", "date": "2025-08-01", "doi": "10.1/kdd.7",
                    "venue": {"name": "KDD"}, "url": "https://doi.org/10.1/kdd.7"}],
        "cs_conference_papers": [{"id": "cs:doi:10.1/kdd.7", "title": "Graph Fraud Detection", "year": 2025, "venue": {"id": "kdd", "name": "KDD"},
                                  "has_study": False, "url": "https://doi.org/10.1/kdd.7"},
                                 {"id": "cs:proceedings:abc", "title": "R&D Quant Agent", "year": 2025, "venue": {"id": "neurips", "name": "NeurIPS"},
                                  "has_study": True, "url": "https://openreview.net/forum?id=x"}],
        "library_papers": [],
        "journal_papers": [{"id": "journal:jf-a", "title": "Bond Risk Premia", "date": "2026-03-01", "doi": "10.2/jf.1",
                            "journal": {"id": "jf", "name": "JF", "name_en": "Journal of Finance"}, "url": "https://doi.org/10.2/jf.1"}],
        "scholar_papers": [{"id": "scholar-paper:nber:w1", "title": "Minimum Wages", "date": "2020-01", "url": "https://www.nber.org/papers/w1"}],
        "meetings": [{"id": "meeting:1", "conference": "afa", "name": "AFA Annual Meeting", "meeting_date": "2027-01-05",
                      "title": "Are Firms Sacrificing Flexibility for Diversity?", "url": "https://www.aeaweb.org/conference/2027/preliminary/1724"}],
    }
    datasets = {}
    for name, rows in parts.items():
        (directory / f"{name}-x.json").write_text(json.dumps(rows))
        datasets[name] = {"parts": [{"file": f"{name}-x.json"}]}
    (directory / "studies-x.json").write_text(json.dumps({"2601.00001": {"type": "method"}}))
    (directory / "catalog.json").write_text(json.dumps({"datasets": datasets, "studies": {"parts": [{"file": "studies-x.json"}]}}))


class CoverageTest(unittest.TestCase):
    def test_statuses_merge_and_scope(self):
        import pyarrow as pa
        import pyarrow.parquet as pq

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            snap, venues = root / "snap", root / "venues"
            snap.mkdir(), venues.mkdir()
            snapshot(snap)
            rows = [{"title": "Graph Fraud Detection", "year": 2025, "doi": "10.1/KDD.7", "url": "u", "arxiv_id": None},
                    {"title": "Image Segmentation at Scale", "year": 2025, "doi": "10.1/kdd.8", "url": "u", "arxiv_id": None}]
            pq.write_table(pa.Table.from_pylist(rows), venues / "kdd-2025.parquet")
            pq.write_table(pa.Table.from_pylist([{"title": "Bird song", "year": 2025, "doi": "", "url": "u", "arxiv_id": None}]),
                           venues / "naacl-2025.parquet")   # not a screened conference: left out
            radar = root / "papers.json"
            radar.write_text(json.dumps({"papers": [
                {"id": "2601.00001", "title": "LLM Alpha Mining", "published_date": "2026-01-02", "primary_category": "q-fin.ST"},
                {"id": "2601.00009", "title": "Speech Tokenizers", "published_date": "2026-01-05", "primary_category": "cs.CL"}]}))
            index = coverage.build(snap, venues, radar)
            by = {p["t"]: p for p in index["papers"]}

            self.assertEqual(by["LLM Alpha Mining"]["st"], "studied")
            self.assertEqual(by["R&D Quant Agent"]["st"], "studied")
            self.assertEqual(by["Bond Risk Premia"]["st"], "listed")
            self.assertEqual(by["Minimum Wages"]["ds"], "scholar_papers")
            # The KDD paper on the radar, in the conference list and in the proceedings is one entry, pointing at the radar.
            fraud = [p for p in index["papers"] if p["t"] == "Graph Fraud Detection"]
            self.assertEqual(len(fraud), 1)
            self.assertEqual((fraud[0]["ds"], fraud[0]["id"], fraud[0]["st"]), ("papers", "doi:10.1/kdd.7", "listed"))
            self.assertEqual(by["Image Segmentation at Scale"]["st"], "screened")
            self.assertNotIn("ds", by["Image Segmentation at Scale"])
            self.assertEqual(by["Speech Tokenizers"]["st"], "screened")
            self.assertNotIn("Bird song", by)
            self.assertEqual(index["scope"]["conferences"], {"KDD": "2025-2025"})
            self.assertEqual(index["scope"]["journals"], {"Journal of Finance": "2026-2026"})
            self.assertEqual(index["scope"]["arxiv"]["papers"], 2)
            self.assertEqual((by["Are Firms Sacrificing Flexibility for Diversity?"]["ds"], by["Are Firms Sacrificing Flexibility for Diversity?"]["st"]), ("meetings", "listed"))
            self.assertEqual(index["scope"]["meetings"], {"AFA Annual Meeting": "2027-2027"})
            self.assertEqual(index["counts"], {"papers": 8, "screened": 2, "listed": 4, "studied": 2})

            out = root / "index.json.gz"
            coverage.write(index, out)
            self.assertEqual(json.loads(gzip.decompress(out.read_bytes()))["counts"]["papers"], 8)

    def test_keys(self):
        self.assertEqual(coverage.norm("Ünïcode: A Test!"), "unicodeatest")
        self.assertEqual(coverage.clean_doi("https://doi.org/10.1145/ABC.1."), "10.1145/abc.1")
        self.assertEqual(coverage.arxiv_of("https://arxiv.org/abs/2601.00001v2"), "2601.00001")
        self.assertEqual(coverage.arxiv_of("arxiv:2601.00001"), "2601.00001")
        self.assertEqual(coverage.arxiv_of("https://doi.org/10.1/2601.00001"), "")


if __name__ == "__main__":
    unittest.main()
