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


class ExternalTest(unittest.TestCase):
    """Files kept outside Git: the arXiv copies are downloaded, the private library files are waited for."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = Path(self.tmp.name)
        self.store, self.target = root / "hf", root / "files"
        self.library = [self.entry("资料/卖方金工研报/a.pdf", b"report a"), self.entry("资料/卖方金工研报/b.pdf", b"report b, new")]
        self.arxiv = [self.entry("arxiv/2601.00001.pdf", b"paper")]
        self.put(self.store, "资料/卖方金工研报/a.pdf", b"report a")
        self.put(self.store, "资料/卖方金工研报/b.pdf", b"report b, old")     # an older copy than the list names
        for rel, body in (("资料/卖方金工研报/a.pdf", b"report a"), ("资料/卖方金工研报/b.pdf", b"report b, old")):
            self.put(self.target, rel, body)
        self.asked = []

    def tearDown(self):
        self.tmp.cleanup()

    @staticmethod
    def entry(path, body):
        import hashlib
        return {"path": path, "size": len(body), "sha256": hashlib.sha256(body).hexdigest(), "body": body}

    @staticmethod
    def put(root, rel, body):
        path = root / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(body)

    def fetch(self, repo, files, store, token):
        self.asked.append((repo, [e["path"] for e in files], token))
        for e in files:
            self.put(store, e["path"], e["body"])

    def test_arxiv_copies_come_from_the_public_dataset_without_a_token(self):
        files, waiting = sls.update_external(self.library, self.arxiv, self.store, True, fetch=self.fetch)
        self.assertEqual(self.asked, [(sls.HF_ARXIV_REPO, ["arxiv/2601.00001.pdf"], False)])
        self.assertEqual(files["arxiv/2601.00001.pdf"], self.store / "arxiv/2601.00001.pdf")

    def test_a_private_file_not_here_as_listed_is_waited_for_and_the_site_keeps_what_it_has(self):
        files, waiting = sls.update_external(self.library, self.arxiv, self.store, True, fetch=self.fetch)
        self.assertEqual(waiting, ["资料/卖方金工研报/b.pdf"])
        self.assertIsNone(files["资料/卖方金工研报/b.pdf"])
        self.assertNotIn("资料/卖方金工研报/b.pdf", [p for _, paths, _ in self.asked for p in paths])   # never downloaded
        counts = sls.sync(files, self.target, False)
        self.assertEqual(counts, {"copied": 1, "unchanged": 1, "removed": 0})                          # the arXiv copy; a.pdf
        self.assertEqual((self.target / "资料/卖方金工研报/b.pdf").read_bytes(), b"report b, old")      # neither removed nor replaced
        # Once the maintainer has put the new copy into the store, the next run copies it.
        self.put(self.store, "资料/卖方金工研报/b.pdf", b"report b, new")
        files, waiting = sls.update_external(self.library, self.arxiv, self.store, True, fetch=self.fetch)
        self.assertEqual(waiting, [])
        self.assertEqual(sls.sync(files, self.target, False), {"copied": 1, "unchanged": 2, "removed": 0})
        self.assertEqual((self.target / "资料/卖方金工研报/b.pdf").read_bytes(), b"report b, new")

    def test_a_missing_arxiv_copy_stops_the_run(self):
        with self.assertRaises(SystemExit):
            sls.update_external(self.library, self.arxiv, self.store, False, fetch=self.fetch)   # --skip-hf and not in the store
        with self.assertRaises(SystemExit):
            sls.update_external(self.library, self.arxiv, self.store, True, fetch=lambda *a: None)   # the download brought nothing
