"""Tests for file_previews.py: python3 -m unittest scripts/site/account/test_file_previews.py"""
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import file_previews as fp  # noqa: E402


class PreviewTests(unittest.TestCase):
    def test_previews_hold_what_a_guest_sees_and_how_long_the_file_is(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "files" / fp.CODE_ROOT / "择时" / "策略A"
            root.mkdir(parents=True)
            cells = [{"cell_type": "markdown", "source": ["# 说明"]}]
            for i in range(7):
                cells.append({"cell_type": "code", "source": [f"x = {i}"], "outputs": []})
            cells.insert(3, {"cell_type": "code", "source": [""], "outputs": []})  # empty: not counted
            (root / "a.ipynb").write_text(json.dumps({"cells": cells, "metadata": {}, "nbformat": 4}), encoding="utf-8")
            (root / "b.py").write_text("".join(f"line {i}\n" for i in range(100)), encoding="utf-8")
            (root / "README.md").write_text("# 公开", encoding="utf-8")
            out = Path(tmp) / "previews"
            self.assertEqual(fp.main(["--files", str(Path(tmp) / "files"), "--out", str(out)]), 0)
            nb = json.loads((out / fp.CODE_ROOT / "择时/策略A/a.ipynb.json").read_text(encoding="utf-8"))
            self.assertEqual((nb["kind"], nb["total"]), ("notebook", 7))
            kept = json.loads(nb["text"])["cells"]
            self.assertEqual(sum(c["cell_type"] == "code" and bool("".join(c["source"])) for c in kept), 4)
            py = json.loads((out / fp.CODE_ROOT / "择时/策略A/b.py.json").read_text(encoding="utf-8"))
            self.assertEqual((py["total"], len(py["text"].split("\n"))), (100, 70))
            self.assertFalse((out / fp.CODE_ROOT / "择时/策略A/README.md.json").exists())
            with self.assertRaises(SystemExit):
                fp.main(["--files", str(Path(tmp) / "files"), "--out", str(Path(tmp) / "files" / "previews")])


if __name__ == "__main__":
    unittest.main()
