"""python3 -m unittest scripts.site.test_server_journal_sync -v

The page pieces below follow what the three journal sites served on 2026-12-21, cut down to the
tags the parsers read; titles and names are made up.
"""

import io
import tempfile
import unittest
import zipfile
from pathlib import Path

from scripts.site import server_journal_sync as sjs

SJ_ARTICLE = """<head>
<meta name="authors" content="甲某, 乙某某"/>
<meta name="dc.title" content="涉税信息共享与对外投资"/>
<meta name="dc.date" content="2026-12-10"/>
<meta name="dc.citation.spage" content="21"/><meta name="dc.citation.epage" content="59"/>
<meta name="dc.description" content="促进企业&amp;amp;#x0201c;走出去&amp;amp;#x0201d;行稳致远"/>
<meta name="dc.subject" content="跨境监管"/><meta name="dc.subject" content="信息共享"/>
<meta name="citation_pdf_url" content="https://sjjj.magtech.com.cn/CN/PDF/1261"/>
</head>"""
SJ_SUPPL = """<div><p><b>复现包和附加材料</b></p>
<p><a href="https://sjjj.magtech.com.cn/fileup/1002-9621/SUPPL/supplFile_art_1.pdf">附录 涉税信息共享</a><span>(255 KB)</span></p>
<p><a href="/fileup/1002-9621/SUPPL/supplFile_art_2.zip">复现包 涉税信息共享</a><span>(94227 KB)</span></p></div>"""
CIE_ISSUE = '<a href="/Magazine/show/?id=124076">一</a> <a href="/Magazine/show/?id=124078">二</a> <a href="/Magazine/Show?id=124076">一</a>'
CIE_ARTICLE = """<a href="/UploadFile/Issue/2016/2026/12//1_FILE_0.pdf" target="_blank"> <img src="/ckqw.png" alt="查看全文" /></a>
<a href="javascript:;" onclick="DownLoadFile(124080,'x')"> <img src="/xzqw.png" alt="下载全文" /></a>
<a href="/UploadFile/Issue/2016/2026/12/2_FILE_0.zip" target="_blank"> <img src="/xzfj.jpg" alt="查看附件" /></a>
<span style="color: #044693; font-size: 16px; font-weight: bold;">大气跨区治理与协同发展</span>
<table><tr><td style="font-weight: bold;"> 摘要： </td> <td style="font-size: 12px;">环境规制由“约束排放”转向“激励升级”。</td></tr>
<tr><td valign="top" style="font-weight: bold;"> 作者： </td> <td style="font-size: 12px;">王某某，李某某，靳 玮 </td></tr>
<tr><td valign="top" style="font-weight: bold;"> 年.期:页码 </td> <td style="font-size: 12px;"> 2026.11:54-77 </td></tr>
<tr><td valign="top" style="font-weight: bold;"> 关键词： </td> <td style="font-size: 12px;"> 大气跨区治理；城乡协同发展 </td></tr></table>"""
ERJ_TREE = {"data": [{"year": "2026", "issueLists": [{"issue": 2}, {"issue": 1}]}, {"year": "2025", "issueLists": "[{'issue': 1}]"},
                     {"year": "2024", "issueLists": [{"issue": 12}]}]}
ERJ_ROW = {"id": "118046", "title": "推动中低收入群体增收减负", "enTitle": "Increasing the Incomes&nbsp;<br />", "authors": "田某某，金某",
           "yearVolumeIssue": "2025,Vol.60(1):5-0", "filePath": "", "filePath2": "/UploadFile/Issue/2018/2025/2//1_FILE_1.docx"}


class ParseTest(unittest.TestCase):
    def test_world_economy(self):
        archive = '<a href="/CN/Y2023/V46/I9">9</a><a href="/CN/Y2023/V46/I10">10</a><a href="/CN/Y2026/V49/I7">7</a>'
        self.assertEqual(sjs.sj_issue_list(archive, '<a href="/CN/Y2026/V49/I12/21">x</a>'), [(2026, 49, 12), (2026, 49, 7), (2023, 46, 10)])
        record = sjs.sj_article(SJ_ARTICLE, "URL")
        self.assertEqual((record["title"], record["authors"], record["date"], record["pages"], record["article_id"]),
                         ("涉税信息共享与对外投资", ["甲某", "乙某某"], "2026-12-10", "21-59", "1261"))
        self.assertEqual(record["abstract"], "促进企业“走出去”行稳致远")  # escaped twice on the site
        self.assertEqual(record["keywords"], ["跨境监管", "信息共享"])
        files = sjs.sj_files(SJ_SUPPL)
        self.assertEqual([(f["kind"], f["ext"]) for f in files], [("appendix", "pdf"), ("replication", "zip")])
        self.assertEqual(files[1]["url"], "https://sjjj.magtech.com.cn/fileup/1002-9621/SUPPL/supplFile_art_2.zip")

    def test_china_industrial_economics(self):
        self.assertEqual(sjs.cie_ids(CIE_ISSUE), ["124076", "124078"])
        record = sjs.cie_article(CIE_ARTICLE, "URL")
        self.assertEqual((record["title"], record["authors"], record["pages"]), ("大气跨区治理与协同发展", ["王某某", "李某某", "靳玮"], "54-77"))
        self.assertEqual(record["keywords"], ["大气跨区治理", "城乡协同发展"])
        # the attachment only: the paper itself (查看全文) is not a file to fetch
        self.assertEqual([f["url"] for f in record["files"]], ["http://ciejournal.ajcass.com/UploadFile/Issue/2016/2026/12/2_FILE_0.zip"])

    def test_economic_research_journal(self):
        self.assertEqual(sjs.erj_issue_list(ERJ_TREE), [(2026, 2), (2026, 1), (2025, 1)])
        key, record = sjs.erj_paper(ERJ_ROW, 2025, 1)
        self.assertEqual((key, record["authors"], record["pages"], record["title_en"]), ("118046", ["田某某", "金某"], "", "Increasing the Incomes"))
        self.assertEqual(record["files"][0]["url"], "https://erj.ajcass.com/UploadFile/Issue/2018/2025/2//1_FILE_1.docx")
        self.assertEqual(sjs.erj_paper({**ERJ_ROW, "filePath2": "None"}, 2025, 1)[1]["files"], [])


class StoreTest(unittest.TestCase):
    def test_paths_do_not_collide(self):
        record, item, taken = {"journal": "sj", "year": 2026, "issue": 3, "key": "21"}, {"kind": "appendix", "ext": "pdf"}, set()
        first = sjs.target_path(record, item, taken)
        taken.add(first)
        self.assertEqual((first, sjs.target_path(record, item, taken)), ("sj/2026-03/21-appendix.pdf", "sj/2026-03/21-appendix-2.pdf"))

    def test_only_the_two_newest_issues_are_read_again(self):
        catalog = {"issues": {"sj:2026-10": {}, "sj:2026-11": {}, "sj:2026-12": {}}}
        self.assertEqual([sjs.skip_issue(catalog, "sj", 2026, i, n, False) for n, i in enumerate((12, 11, 10, 9))], [False, False, True, False])
        self.assertFalse(sjs.skip_issue(catalog, "sj", 2026, 10, 2, True))

    def test_the_public_index_has_no_abstract(self):
        record = {"journal": "sj", "year": 2026, "issue": 12, "key": "21", "title": "t", "authors": ["a"], "abstract": "secret", "files": [], "url": "u"}
        self.assertNotIn("abstract", sjs.public_paper(record))


class FakeResponse:
    def __init__(self, body, status=200, length=None):
        self.body, self.status_code = body, status
        self.headers = {"content-length": str(len(body) if length is None else length)}

    def iter_content(self, size):
        for i in range(0, len(self.body), size):
            yield self.body[i:i + size]

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


class FakeSession:
    def __init__(self, response):
        self.response = response

    def get(self, url, **kw):
        return self.response


class FetchTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dest = Path(self.tmp.name) / "sj" / "2026-12" / "21-replication.zip"
        self.min_free, sjs.MIN_FREE_GB = sjs.MIN_FREE_GB, 0

    def tearDown(self):
        sjs.MIN_FREE_GB = self.min_free
        self.tmp.cleanup()

    def test_a_zip_is_listed_not_unpacked(self):
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as z:
            z.writestr("code/run.do", "x")
            z.writestr("data/a.csv", "1")
        result = sjs.fetch_file(FakeSession(FakeResponse(buf.getvalue())), "URL", self.dest)
        self.assertEqual((result["size"], result["entries"]), (len(buf.getvalue()), 2))
        self.assertEqual(sorted(p.name for p in self.dest.parent.iterdir()), ["21-replication.zip"])

    def test_a_short_or_refused_download_leaves_nothing(self):
        for response in (FakeResponse(b"abc", length=10), FakeResponse(b"", status=404), FakeResponse(b"")):
            with self.assertRaises(IOError):
                sjs.fetch_file(FakeSession(response), "URL", self.dest)
            self.assertFalse(self.dest.exists())
            self.assertEqual([p for p in self.dest.parent.glob(".*.part")] if self.dest.parent.exists() else [], [])

    def test_it_stops_before_the_disk_runs_low(self):
        sjs.MIN_FREE_GB = 10 ** 9
        with self.assertRaises(sjs.DiskLow):
            sjs.fetch_file(FakeSession(FakeResponse(b"abc")), "URL", self.dest)
        self.assertFalse(self.dest.exists())


if __name__ == "__main__":
    unittest.main()
