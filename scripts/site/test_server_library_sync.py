"""python3 -m unittest scripts.site.test_server_library_sync -v"""

import tempfile
import unittest
from pathlib import Path

from scripts.site import server_library_sync as sls


class SyncTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = Path(self.tmp.name)
        self.src, self.target = root / "src", root / "files"
        (self.src / "论文").mkdir(parents=True)
        (self.src / "论文" / "a.pdf").write_bytes(b"paper")
        for rel in ("论文/old.pdf", "journals/sj/2026-12/21-replication.zip", "journals/index.json", "journals/empty/.keep"):
            path = self.target / rel
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(b"x")
        (self.target / "journals" / "cie" / "2026-11").mkdir(parents=True)  # an empty folder a download is about to fill

    def tearDown(self):
        self.tmp.cleanup()

    def run_sync(self, dry_run=False):
        return sls.sync({"论文/a.pdf": self.src / "论文" / "a.pdf"}, self.target, dry_run)

    def test_unlisted_library_files_go_but_the_journal_folder_stays(self):
        counts = self.run_sync()
        self.assertEqual(counts, {"copied": 1, "unchanged": 0, "removed": 1})
        self.assertTrue((self.target / "论文" / "a.pdf").exists())
        self.assertFalse((self.target / "论文" / "old.pdf").exists())
        for rel in ("journals/sj/2026-12/21-replication.zip", "journals/index.json", "journals/empty/.keep"):
            self.assertTrue((self.target / rel).exists(), rel)
        self.assertTrue((self.target / "journals" / "cie" / "2026-11").is_dir())

    def test_dry_run_counts_only_what_it_would_remove(self):
        counts = self.run_sync(dry_run=True)
        self.assertEqual(counts["removed"], 1)
        self.assertTrue((self.target / "论文" / "old.pdf").exists())

    def test_a_library_folder_named_like_the_kept_one_deeper_down_is_not_kept(self):
        path = self.target / "论文" / "journals" / "x.pdf"
        path.parent.mkdir(parents=True)
        path.write_bytes(b"x")
        self.run_sync()
        self.assertFalse(path.exists())


if __name__ == "__main__":
    unittest.main()
