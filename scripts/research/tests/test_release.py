import json
import tempfile
import unittest
from pathlib import Path

from scripts.research import release


def person(pid, field="econ", programs=(), groups=None, cross=0):
    return {"id": pid, "name": pid.title(), "field": field, "programs": list(programs), "groups": groups or {}, "cross": cross, "org": "U"}


CATALOG = {
    "date": "2026-12-20",
    "people": [
        person("pricer", programs=["asset-pricing", "labor-studies"]),
        person("labour", programs=["labor-studies"], groups={"Behavioral Finance": "w1"}),
        person("cs_cross", field="cs", cross=3),
        person("cs_none", field="cs", cross=0),
        person("health_ai", programs=["economics-health"], cross=1),
    ],
    "works": [
        {"id": "nber:w1", "title": "Bond risk premia", "date": "2026-10", "kind": "nber", "people": ["pricer"], "topics": ["asset-pricing"], "cross": False,
         "versions": [{"name": "Manuscript", "url": "https://x/1.pdf"}], "meetings": [{"meeting": "afa-2027", "url": "https://afa/1", "date": "2027-01-05"}]},
        {"id": "nber:w2", "title": "Minimum wages", "date": "2026-09", "kind": "nber", "people": ["pricer", "labour"], "topics": ["labor"], "cross": False},
        {"id": "arxiv:1", "title": "LLM trading", "date": "2026-11", "kind": "arxiv", "people": ["cs_cross", "health_ai"], "topics": ["trading", "other"], "cross": True},
    ],
    "labels": {"trading": ["交易与执行", "Trading & execution"]},
    "coverage": {"programs": [{"id": p, "zh": p, "en": p} for p in (*release.FINANCE_PROGRAMMES, "labor-studies")],
                 "groups": [{"id": "Behavioral Finance", "zh": "行为金融", "en": "Behavioral Finance"}], "roster": 1901},
    "conferences": {"venues": {"aaai": "AAAI"}, "coverage": [{"venue": "aaai", "year": 2026, "scanned": 10, "selected": 2, "yes": 1, "pending": 1}],
                    "rows": [{"id": "c1", "venue": "aaai", "year": 2026, "title": "T", "authors": ["A"], "track": "main", "url": "u", "ai": "pending", "radar": "", "checked": "2026-12-01"}]},
}


class NarrowTest(unittest.TestCase):
    def setUp(self):
        self.files = release.narrow(CATALOG)

    def test_scholars_are_finance_programme_members_and_anyone_with_ai_finance_papers(self):
        people = {p["id"]: p for p in self.files["scholars.json"]["people"]}
        self.assertEqual(sorted(people), ["cs_cross", "health_ai", "pricer"])  # a working-group member alone is not enough
        self.assertEqual([(people[x]["fin"], people[x]["ai"]) for x in ("pricer", "health_ai", "cs_cross")],
                         [(True, False), (False, True), (False, True)])

    def test_a_scholar_keeps_every_programme_and_the_page_knows_which_are_in(self):
        s = self.files["scholars.json"]
        pricer = next(p for p in s["people"] if p["id"] == "pricer")
        self.assertEqual(pricer["programs"], ["asset-pricing", "labor-studies"])
        self.assertEqual((pricer["n"], pricer["nf"]), (2, 1))
        progs = {x["id"]: x for x in s["programmes"]}
        self.assertEqual((progs["asset-pricing"]["in"], progs["asset-pricing"]["count"]), (True, 1))
        # pricer is also in labour studies: counted, though the programme itself is not in the directory
        self.assertEqual((progs["labor-studies"]["in"], progs["labor-studies"]["count"]), (False, 1))
        self.assertEqual((s["roster"], len(s["groups"])), (1901, 1))

    def test_topics_count_scholars_and_leave_out_the_broad_ones(self):
        s = self.files["scholars.json"]
        self.assertEqual(s["topics"], [{"id": "trading", "zh": "交易与执行", "en": "Trading & execution", "count": 2}])
        self.assertEqual(next(p for p in s["people"] if p["id"] == "cs_cross")["xt"], ["trading"])

    def test_every_working_paper_is_kept_and_marked(self):
        works = {w["id"]: w for w in self.files["scholar-works.json"]["works"]}
        self.assertEqual(set(works), {"nber:w1", "nber:w2", "arxiv:1"})
        self.assertEqual(works["arxiv:1"]["p"], ["cs_cross", "health_ai"])
        self.assertEqual((works["nber:w1"]["f"], works["nber:w2"]["f"], works["arxiv:1"]["x"]), (1, 0, 1))
        self.assertEqual(works["nber:w2"]["p"], ["pricer"])  # people outside the directory are dropped
        self.assertEqual(works["nber:w1"]["m"][0]["m"], "afa-2027")
        self.assertEqual(works["nber:w1"]["v"][0]["u"], "https://x/1.pdf")

    def test_an_aggregator_profile_is_not_a_homepage(self):
        self.assertEqual(release.homepage({"home": "https://research.com/u/x", "index": "https://sites.google.com/site/x/"}), "https://sites.google.com/site/x/")
        self.assertEqual(release.homepage({"home": "https://www.stern.nyu.edu/x", "index": "https://x/papers"}), "https://www.stern.nyu.edu/x")

    def test_conference_rows_keep_the_ai_judgement(self):
        row = self.files["cs-conferences.json"]["rows"][0]
        self.assertEqual((row["venue"], row["ai"], row["track"]), ("aaai", "pending", "main"))


class RestoreTest(unittest.TestCase):
    def built(self, tmp):
        src = Path(tmp) / "catalog.json"
        src.write_text(json.dumps(CATALOG), encoding="utf-8")
        out = Path(tmp) / "built"
        release.build(src, out)
        stage = Path(tmp) / "stage"
        release.stage(out, stage)
        return stage

    def test_restore_writes_files_that_match_the_manifest(self):
        with tempfile.TemporaryDirectory() as tmp:
            stage = self.built(tmp)
            get = lambda url: (stage / url.rsplit("/", 1)[1]).read_bytes()
            target = Path(tmp) / "site"
            self.assertTrue(release.restore(directory=target, get=get))
            self.assertEqual(len(json.loads((target / "scholars.json").read_text())["people"]), 3)

    def test_restore_writes_nothing_when_a_file_does_not_match(self):
        with tempfile.TemporaryDirectory() as tmp:
            stage = self.built(tmp)
            (stage / "research-scholars.json").write_text("{}", encoding="utf-8")
            get = lambda url: (stage / url.rsplit("/", 1)[1]).read_bytes()
            target = Path(tmp) / "site"
            with self.assertRaises(ValueError):
                release.restore(directory=target, get=get)
            self.assertFalse(target.exists())

    def test_no_release_yet(self):
        with tempfile.TemporaryDirectory() as tmp:
            self.assertFalse(release.restore(directory=Path(tmp) / "site", get=lambda url: None))


if __name__ == "__main__":
    unittest.main()
