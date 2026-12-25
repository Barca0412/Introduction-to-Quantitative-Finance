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


JRYJ_ARTICLE = """<meta name="citation_title" xml:lang="cn" content="量化交易与基金能力" /><meta name="citation_authors" content="甲某, 乙某某" />
<meta name="citation_publication_date" content="2026-11-25" /><meta name="citation_firstpage" content="187" /><meta name="citation_lastpage" content="206" />
<div id="MaterialTab"><table><tr > <td width="5%">[1]</td><td width="85%" > 甲某附录 </td><td><A class="txt_zhaiyao" href="../../fileup/1002-7246/SUPPL/20261214131119.pdf" >Download</A></td></tr>
<tr > <td>[2]</td><td> 甲某内容精粹 </td><td><A href="../../fileup/1002-7246/SUPPL/20261221132344.pdf" >Download</A></td></tr></table></div>
<div id="RelatedCitationTab"><table><tr><td><a href="/fileup/1002-7246/PDF/other.pdf">x</a></td></tr></table></div>"""
KJYJ_ISSUE = """<div class="yjqk-01-cemter"> <div class="yjqk-01-cemter-left"> <a href='BrowseDetail.aspx?k=8411FE1C-6B2F-497C-9D02-03ECBC0105FC&ID=E5' >评级重述能提升定价效率吗——基于评级重述...</a> </div>
<div class="yjqk-01-cemter-center"> 甲某，...</div> <div class="yjqk-01-cemter-center"> <a href="javascript:downLoadFile('B0AD596F-76EB-4CFF-9FA0-B1BB0901DE13');" title="附件下载">附件下载</a> </div> </div>
<div class="yjqk-01-cemter"> <div class="yjqk-01-cemter-left"> <a href='BrowseDetail.aspx?k=CBF23884-69F1-47C7-9592-142E2B912E96&ID=E5' >债务集中度研究</a> </div> <div class="yjqk-01-cemter-center"> 乙某，丙某</div> </div>"""


class NewJournalsTest(unittest.TestCase):
    def test_financial_research(self):
        self.assertEqual(sjs.jryj_issue("<td>2026年, 第11期, 总第557期</td>"), (2026, 11))
        record = sjs.jryj_article(JRYJ_ARTICLE, "URL")
        self.assertEqual((record["title"], record["authors"], record["pages"], record["date"]), ("量化交易与基金能力", ["甲某", "乙某某"], "187-206", "2026-11-25"))
        # the two files of the 补充材料 tab, nothing from the tab after it
        self.assertEqual([(f["url"], f["label"], f["kind"], f["ext"]) for f in record["files"]],
                         [("http://www.jryj.org.cn/fileup/1002-7246/SUPPL/20261214131119.pdf", "甲某附录", "appendix", "pdf"),
                          ("http://www.jryj.org.cn/fileup/1002-7246/SUPPL/20261221132344.pdf", "甲某内容精粹", "digest", "pdf")])
        self.assertEqual(sjs.jryj_files("<div>no tab</div>"), [])

    def test_accounting_research(self):
        (key, cut), (_, whole) = sjs.kjyj_papers(KJYJ_ISSUE, 2026, 3)
        self.assertEqual((key, cut["title"], cut["authors"], cut["cut"]), ("8411FE1C-6B2F-497C-9D02-03ECBC0105FC", "评级重述能提升定价效率吗——基于评级重述", ["甲某"], True))
        self.assertEqual([f["url"] for f in cut["files"]], ["https://www.asc.net.cn/file/download?fileID=B0AD596F-76EB-4CFF-9FA0-B1BB0901DE13"])
        self.assertEqual((whole["title"], whole["authors"], whole["files"], "cut" in whole), ("债务集中度研究", ["乙某", "丙某"], [], False))

    def test_the_name_of_the_file_comes_from_the_answer(self):
        class Head:
            def head(self, url, **kw):
                r = FakeResponse(b"")
                r.headers = {"content-disposition": 'attachment; filename="%E9%99%84%E4%BB%B6%EF%BC%9A%E8%AF%84%E7%BA%A7.rar"'}
                return r
        item = {"url": "URL", "label": "", "kind": "supplement", "ext": ""}
        sjs.name_file(Head(), item)
        self.assertEqual((item["label"], item["ext"]), ("附件：评级", "rar"))


class StoreTest(unittest.TestCase):
    def test_paths_do_not_collide(self):
        record, item, taken = {"journal": "sj", "year": 2026, "issue": 3, "key": "21"}, {"kind": "appendix", "ext": "pdf"}, set()
        first = sjs.target_path(record, item, taken)
        taken.add(first)
        self.assertEqual((first, sjs.target_path(record, item, taken)), ("sj/2026-03/21-appendix.pdf", "sj/2026-03/21-appendix-2.pdf"))

    def test_only_the_two_newest_issues_are_read_again(self):
        catalog = {"issues": {"sj:2026-09": {"papers": 0}, "sj:2026-10": {"papers": 8}, "sj:2026-11": {"papers": 8}, "sj:2026-12": {"papers": 8}}}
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


class DigestTest(unittest.TestCase):
    def test_an_unlabelled_file_is_told_by_its_text(self):
        store, read = sjs.STORE, sjs.pdf_text
        with tempfile.TemporaryDirectory() as tmp:
            sjs.STORE = Path(tmp)
            (sjs.STORE / "jryj" / "2026-01").mkdir(parents=True)
            cases = (("甲某", "2026年第1期 研究 甲某", "digest"), ("", "《研究》附 录 1 变量", "appendix"), ("甲某附录", "扫描", "appendix"), ("", "", "appendix"))
            try:
                for n, (label, text, kind) in enumerate(cases):
                    path = f"jryj/2026-01/{n}-appendix.pdf"
                    (sjs.STORE / path).write_bytes(b"%PDF")
                    entry, sjs.pdf_text = {"path": path, "kind": "appendix", "label": label}, lambda _: text
                    sjs.tell_digest(entry, set())
                    self.assertEqual((entry["kind"], entry["path"]), (kind, f"jryj/2026-01/{n}-{kind}.pdf"))
                    self.assertTrue((sjs.STORE / entry["path"]).exists())
            finally:
                sjs.STORE, sjs.pdf_text = store, read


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
        self.assertEqual((result["size"], result["entries"], result["has"]), (len(buf.getvalue()), 2, ["data", "code"]))
        self.assertEqual(sorted(p.name for p in self.dest.parent.iterdir()), ["21-replication.zip"])

    def test_an_archive_inside_the_archive_is_a_package_when_its_name_says_so(self):
        for name, expected in (("附件2：复现材料.rar", {"entries": 2, "has": ["package"]}), ("其他.zip", {"entries": 2})):
            path = Path(self.tmp.name) / "b.zip"
            with zipfile.ZipFile(path, "w") as z:
                z.writestr("附录.pdf", "x")
                z.writestr(name, "x")
            self.assertEqual(sjs.contents(path), expected)

    def test_a_rar_is_listed_from_its_headers(self):
        def rar4(name, body):
            head = b"\x74" + (0).to_bytes(2, "little") + (32 + len(name)).to_bytes(2, "little") + len(body).to_bytes(4, "little") * 2
            head += b"\0" * 11 + len(name).to_bytes(2, "little") + b"\0" * 4 + name
            return b"\0\0" + head + body
        def rar5(name, body):
            head = bytes([2, 2, len(body), 0, len(body), 0, 0, 0, len(name)]) + name
            return b"\0" * 4 + bytes([len(head)]) + head + body
        path = Path(self.tmp.name) / "a.rar"
        for data in (b"Rar!\x1a\x07\x00" + rar4("数据/a.dta".encode("gbk"), b"12345") + rar4(b"run.do", b"x"),
                     b"Rar!\x1a\x07\x01\x00" + rar5("数据/a.dta".encode(), b"12345") + rar5(b"run.do", b"x")):
            path.write_bytes(data)
            self.assertEqual(sjs.rar_names(path), ["数据/a.dta", "run.do"])
            self.assertEqual(sjs.contents(path), {"entries": 2, "has": ["data", "code"]})
        path.write_bytes(b"something else")
        self.assertEqual(sjs.contents(path), {"bad_zip": True})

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

    def test_a_file_of_unknown_size_stops_on_the_way(self):
        response = FakeResponse(b"x" * 1000)
        response.headers = {}
        every, chunk, sjs.CHECK_EVERY, sjs.CHUNK, sjs.MIN_FREE_GB = sjs.CHECK_EVERY, sjs.CHUNK, 300, 100, 10 ** 9
        try:
            with self.assertRaises(sjs.DiskLow):
                sjs.fetch_file(FakeSession(response), "URL", self.dest)
        finally:
            sjs.CHECK_EVERY, sjs.CHUNK = every, chunk
        self.assertEqual(list(self.dest.parent.iterdir()), [])

    def test_a_web_page_is_not_a_file(self):
        response = FakeResponse(b"<html>")
        response.headers["content-type"] = "text/html; charset=utf-8"
        with self.assertRaises(sjs.NotAFile):
            sjs.fetch_file(FakeSession(response), "URL", self.dest)
        self.assertFalse(self.dest.exists())


if __name__ == "__main__":
    unittest.main()
