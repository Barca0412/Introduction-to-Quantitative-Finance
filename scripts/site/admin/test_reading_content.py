import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import reading_content as r


class PageContent(unittest.TestCase):
    def test_numbered_sections_follow_each_other(self):
        pages = ["1 Some University\n2 Other Lab, Tencent\nAbstract\nWe do things.\n1\n\nIntroduction\n3 of the 9 stocks fell",
                 "2 Related Work\n2.1 Agents\n5 Not The Next Section\nTable 1: Results of all models",
                 "2024; Li et al., 2025\n3. Method\n1. What do we gain from it, and when?",
                 "References\n4 A Cited Title"]
        out = r.page_content(pages)
        self.assertEqual(out[0]["h"], ["Abstract", "1 Introduction"])
        self.assertEqual(out[1], {"s": "1 Introduction", "h": ["2 Related Work", "2.1 Agents"], "f": ["Table 1: Results of all models"]})
        self.assertEqual((out[2]["s"], out[2]["h"]), ("2.1 Agents", ["3. Method"]))
        self.assertEqual(r.section_of_page(out[3]), "3. Method")

    def test_report_sections_come_from_its_table_of_contents(self):
        toc = "正文目录\n研究导读 ........ 2\n安装与配置 ........ 3\n风险提示 ........ 4\n图表 1：工具下载 ........ 3"
        out = r.page_content(["封面", toc, "研究导读\n如图表 1 所示", "安装与配置\n图表 1：工具下载\n图 1 展示了结果", "风险提示"])
        self.assertEqual([r.section_of_page(p) for p in out], ["开头", "目录", "研究导读", "研究导读", "安装与配置"])
        self.assertEqual(out[3], {"s": "研究导读", "h": ["安装与配置"], "f": ["图表 1：工具下载"]})

    def test_bookmarks_win_over_the_text(self):
        out = r.page_content(["1 Intro", "2 Next"], [(1, "Opening"), (2, "Data")])
        self.assertEqual([p.get("h") for p in out], [["Opening"], ["Data"]])

    def test_running_headers_are_not_sections(self):
        out = r.page_content(["1 Daily Report\n一、策略思想", "1 Daily Report", "1 Daily Report\n二、策略模型"])
        self.assertEqual([p.get("h") for p in out], [["一、策略思想"], None, ["二、策略模型"]])


class Index(unittest.TestCase):
    def test_failures_are_kept_and_not_tried_forever(self):
        with tempfile.TemporaryDirectory() as tmp:
            store, files = Path(tmp) / "c.json", Path(tmp) / "files"
            files.mkdir()
            for _ in range(5):
                r.index(["没有这个文件.pdf"], store, files, Path(tmp) / "none")
            self.assertEqual(json.loads(store.read_text("utf-8"))["没有这个文件.pdf"]["tries"], r.MAX_TRIES)

    def test_papers_the_site_may_not_republish_are_read_from_the_private_folder(self):
        with tempfile.TemporaryDirectory() as tmp:
            store, files, private = Path(tmp) / "c.json", Path(tmp) / "files", Path(tmp) / "private"
            files.mkdir()
            private.mkdir()
            (private / "2612.00001.pdf").write_bytes(b"%PDF")
            used = []
            with mock.patch.object(r, "read_file", lambda p: used.append(p) or {"v": r.VERSION, "pages": []}), \
                    mock.patch.object(r, "download", side_effect=AssertionError("no download needed")):
                r.index(["2612.00001.pdf"], store, files, Path(tmp) / "none", private=private)
            self.assertEqual(used, [private / "2612.00001.pdf"])

    def test_topics_use_the_sites_labels(self):
        with tempfile.TemporaryDirectory() as tmp:
            d = Path(tmp)
            (d / "recent").mkdir()
            (d / "taxonomy.json").write_text(json.dumps({"finance_domains": [{"id": "trading", "zh": "交易与执行"}]}), "utf-8")
            (d / "recent" / "papers-0.json").write_text(json.dumps([{"id": "2612.00001", "fd": ["trading"], "m": ["llm"]}]), "utf-8")
            self.assertEqual(r.paper_topics(d, ["2612.00001"]), {"2612.00001": ["交易与执行", "llm"]})

    def test_report_topics_from_the_name(self):
        self.assertEqual(r.report_topics("华泰人工智能系列之10：随机森林选股.pdf", "x"), ["人工智能选股"])
        self.assertEqual(r.report_topics("多因子系列报告：财务数据.pdf", "x"), ["因子研究", "基本面量化"])
        self.assertEqual(r.report_topics("年度策略.pdf", "量化前景"), ["量化前景"])

    def test_export_has_one_row_per_page_turn(self):
        view = {"t": "T", "file": "a.pdf", "title": "A", "pages": 2, "pct": 0, "at_least": 0, "trail": [[2, 5], [1, 3]]}
        old = dict(view, trail=[], pct=75, at_least=120)
        out = io.StringIO()
        n = r.export([{"id": "x", "place": "", "device": "", "views": [view, old]}],
                     {"a.pdf": {"topics": ["多因子"], "pages": [{"s": "一"}, {"s": "一", "h": ["二"], "f": ["图 1"]}]}}, out)
        lines = out.getvalue().splitlines()
        self.assertEqual((n, len(lines)), (3, 4))
        self.assertIn("2,5,,一,二,图 1", lines[1])
        self.assertIn("1,3,是,一", lines[2])
        self.assertIn("75%", lines[3])


if __name__ == "__main__":
    unittest.main()
