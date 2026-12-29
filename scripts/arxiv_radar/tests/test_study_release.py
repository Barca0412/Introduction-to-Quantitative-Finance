import gzip
import tempfile
import unittest
from pathlib import Path

from scripts.arxiv_radar import study_release


class StudyReleaseTest(unittest.TestCase):
    def test_stage_then_restore_gives_the_same_files(self):
        with tempfile.TemporaryDirectory() as tmp:
            src, up, out = Path(tmp, "src"), Path(tmp, "up"), Path(tmp, "out")
            src.mkdir()
            (src / "study.json").write_text('{"2601.00001": {"v": 2}}', encoding="utf-8")
            (src / "study_doi.json").write_text('{"doi_10.1_x": {"v": 2}}', encoding="utf-8")
            (src / "study_cs.json").write_text('{"cs_doi_10.1_y": {"v": 2}}', encoding="utf-8")
            staged = study_release.stage(src, up)
            self.assertEqual(sorted(staged), ["arxiv-study-cs.json.gz", "arxiv-study-doi.json.gz", "arxiv-study.json.gz"])
            got = study_release.restore(out, get=lambda url: (up / url.rsplit("/", 1)[1]).read_bytes())
            self.assertEqual(got, {"study.json": "restored", "study_doi.json": "restored", "study_cs.json": "restored"})
            for name in ("study.json", "study_doi.json", "study_cs.json"):
                self.assertEqual((out / name).read_bytes(), (src / name).read_bytes())

    def test_missing_asset_is_not_an_error(self):
        with tempfile.TemporaryDirectory() as tmp:
            got = study_release.restore(Path(tmp), get=lambda url: None)
            self.assertEqual(set(got.values()), {"missing"})
            self.assertEqual(list(Path(tmp).iterdir()), [])

    def test_a_linked_working_copy_is_never_overwritten(self):
        with tempfile.TemporaryDirectory() as tmp:
            real = Path(tmp, "real.json")
            real.write_text("mine", encoding="utf-8")
            data = Path(tmp, "data")
            data.mkdir()
            (data / "study.json").symlink_to(real)
            body = gzip.compress(b"theirs")
            got = study_release.restore(data, get=lambda url: body)
            self.assertEqual(got["study.json"], "kept (link)")
            self.assertEqual(real.read_text(encoding="utf-8"), "mine")
            self.assertEqual((data / "study_doi.json").read_bytes(), b"theirs")


if __name__ == "__main__":
    unittest.main()
