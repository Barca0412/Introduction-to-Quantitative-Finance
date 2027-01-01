"""Tests for asset_history.py.  python3 -m pytest scripts/site/test_asset_history.py"""

import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, os.path.dirname(__file__))
import asset_history as ah  # noqa: E402

NOW = 1_800_000_000
HOUR = 3600


class AssetHistoryTest(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp())
        self.site = self.dir / "site"
        for name in ("assets/app.NEW.js", "assets/chunks/page.md.NEW.js", "assets/style.css"):
            (self.site / name).parent.mkdir(parents=True, exist_ok=True)
            (self.site / name).write_text("x")
        self.previous = self.dir / "previous.txt"
        self.rules = self.dir / "rules"

    def tearDown(self):
        shutil.rmtree(self.dir)

    def run_main(self, previous_text):
        self.previous.write_text(previous_text, encoding="utf-8")
        self.assertEqual(ah.main([str(self.site), str(self.previous), str(self.rules), "--now", str(NOW)]), 0)
        return self.rules.read_text(), (self.site / "asset-history.txt").read_text()

    def test_keeps_files_of_recent_builds_only(self):
        rules, history = self.run_main("\n".join([
            ah.HEADER,
            f"{NOW - HOUR} assets/app.OLD.js",            # previous build: kept
            f"{NOW - 47 * HOUR} assets/chunks/a.OLD.js",  # two days ago, just inside: kept
            f"{NOW - 49 * HOUR} assets/chunks/b.OLD.js",  # older: removed by the release
            f"{NOW - HOUR} assets/style.css",             # still in the build: no rule needed
        ]) + "\n")
        self.assertEqual(rules, "P /assets/app.OLD.js\nP /assets/chunks/a.OLD.js\n")
        lines = history.splitlines()
        self.assertEqual(lines[0], ah.HEADER)
        self.assertIn(f"{NOW} assets/style.css", lines)            # refreshed to this build
        self.assertIn(f"{NOW - HOUR} assets/app.OLD.js", lines)    # keeps its last-seen time
        self.assertNotIn("b.OLD", history)

    def test_the_list_is_readable_by_the_web_server_under_a_strict_umask(self):
        site = self.dir / "site"
        (site / "assets").mkdir(parents=True, exist_ok=True)
        (site / "assets" / "app.1.js").write_text("x")
        old = os.umask(0o077)   # what deploy_server.sh sets
        try:
            self.assertEqual(ah.main([str(site), str(self.dir / "none.txt"), str(self.dir / "rules"), "--now", str(NOW)]), 0)
        finally:
            os.umask(old)
        self.assertEqual((site / "asset-history.txt").stat().st_mode & 0o777, 0o644)

    def test_damaged_or_missing_history_keeps_nothing(self):
        for text in ("", "<html>not found</html>\n", "1 assets/x.js\n"):
            rules, history = self.run_main(text)
            self.assertEqual(rules, "")
            self.assertEqual(len(history.splitlines()), 1 + 3)
        self.previous.unlink()
        ah.main([str(self.site), str(self.previous), str(self.rules), "--now", str(NOW)])
        self.assertEqual(self.rules.read_text(), "")

    def test_unsafe_names_are_never_kept(self):
        rules, _ = self.run_main("\n".join([
            ah.HEADER,
            f"{NOW} assets/../index.html",
            f"{NOW} index.html",
            f"{NOW} assets/a*.js",
            f"{NOW} assets/[x].js",
            f"{NOW} files/report.pdf",
            f"{NOW} assets/good.js",
            "garbage line",
        ]) + "\n")
        self.assertEqual(rules, "P /assets/good.js\n")

    @unittest.skipUnless(shutil.which("rsync"), "rsync not installed")
    def test_rsync_keeps_protected_files_and_removes_the_rest(self):
        server = self.dir / "server"
        for name in ("assets/app.OLD.js", "assets/chunks/b.OLD.js", "files/report.pdf", "index.html"):
            (server / name).parent.mkdir(parents=True, exist_ok=True)
            (server / name).write_text("old")
        (self.site / "index.html").write_text("new")
        rules, _ = self.run_main(f"{ah.HEADER}\n{NOW - HOUR} assets/app.OLD.js\n{NOW - 49 * HOUR} assets/chunks/b.OLD.js\n")
        subprocess.run(["rsync", "-a", "--checksum", "--delete-delay", "--delay-updates", "--exclude=/files/",
                        f"--filter=merge {self.rules}", f"{self.site}/", f"{server}/"], check=True)
        self.assertTrue((server / "assets/app.OLD.js").exists())
        self.assertFalse((server / "assets/chunks/b.OLD.js").exists())
        self.assertTrue((server / "files/report.pdf").exists())
        self.assertTrue((server / "assets/chunks/page.md.NEW.js").exists())
        self.assertTrue((server / "asset-history.txt").exists())
        self.assertEqual((server / "index.html").read_text(), "new")


if __name__ == "__main__":
    unittest.main()
