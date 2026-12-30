import unittest

from scripts.journals import attachments, site_data


def entry(paper, path, kind="attachment", label="", **more):
    return {"paper": paper, "path": path, "kind": kind, "label": label, "size": 2048, **more}


class Match(unittest.TestCase):
    ITEMS = [
        {"id": "url:https://s/1", "src": "sj", "url": "https://s/1", "title": "税收与投资"},
        {"id": "doi:1", "src": "kjyj", "url": "https://asc/list", "link": "issue", "title": "ESG评级重述能提升定价效率吗——基于华证评级重述的证据", "cite": {"year": 2026, "issue": 3}},
        {"id": "doi:2", "src": "kjyj", "url": "https://asc/list", "link": "issue", "title": "数智技术赋能舞弊识别", "cite": {"year": 2026, "issue": 3}},
        {"id": "doi:3", "src": "erj", "url": "https://e/3", "title": "资本市场开放与企业创新", "cite": {"year": 2025, "issue": 1}},
    ]

    def index(self, papers, entries):
        return {"papers": papers, "files": {str(n): e for n, e in enumerate(entries)}}

    def test_by_page_by_title_and_by_the_beginning_of_a_title(self):
        papers = {
            "sj:1": {"journal": "sj", "year": 2026, "issue": 1, "title": "税收与投资", "url": "https://s/1"},
            "kjyj:1": {"journal": "kjyj", "year": 2026, "issue": 3, "title": "ESG评级重述能提升定价效率吗——基于华证", "cut": True, "url": "https://asc/list"},
            "erj:3": {"journal": "erj", "year": 2025, "issue": 1, "title": "资本市场开放 与企业创新", "url": "https://e/other"},
            "erj:4": {"journal": "erj", "year": 2025, "issue": 2, "title": "资本市场开放与企业创新", "url": "https://e/other2"},
        }
        got = attachments.match(self.index(papers, [
            entry("sj:1", "sj/a.pdf", "appendix"), entry("sj:1", "sj/b.zip", "replication", entries=3, has=["code"]),
            entry("kjyj:1", "kjyj/c.rar"), entry("erj:3", "erj/d.docx", "supplement"), entry("erj:4", "erj/e.docx", "supplement")]), self.ITEMS)
        self.assertEqual(set(got["files"]), {"url:https://s/1", "doi:1", "doi:3"})
        self.assertEqual([f["kind"] for f in got["files"]["url:https://s/1"]], ["replication", "appendix"])
        self.assertEqual(got["files"]["url:https://s/1"][0], {"kind": "replication", "ext": "zip", "size": 2048, "path": "sj/b.zip", "entries": 3, "has": ["code"]})
        self.assertEqual([a["issue"] for a in got["alone"]], [2], "the same title in another issue is not taken")

    def test_a_shared_list_page_does_not_give_one_papers_file_to_another(self):
        papers = {"kjyj:9": {"journal": "kjyj", "year": 2026, "issue": 3, "title": "另一篇没有收录的论文", "url": "https://asc/list"}}
        self.assertEqual(attachments.match(self.index(papers, [entry("kjyj:9", "kjyj/x.rar")]), self.ITEMS)["files"], {})

    def test_the_file_named_after_the_paper_settles_it(self):
        papers = {"kjyj:2": {"journal": "kjyj", "year": 2026, "issue": 3, "title": "数智技术赋能识别舞弊", "url": "https://asc/list"}}
        got = attachments.match(self.index(papers, [entry("kjyj:2", "kjyj/x.rar", label="附件：数智技术赋能舞弊识别")]), self.ITEMS)
        self.assertEqual(list(got["files"]), ["doi:2"])

    def test_a_file_on_the_wrong_papers_page_goes_to_its_own_paper(self):
        path, right = next(iter(attachments.MISFILED.items()))
        items = [{"id": "url:wrong", "src": "jryj", "url": "https://j/wrong", "title": "证券化"}, {"id": "url:right", "src": "jryj", "url": right, "title": "量化私募"}]
        papers = {"jryj:1": {"journal": "jryj", "year": 2025, "issue": 8, "title": "证券化", "url": "https://j/wrong"}}
        index = self.index(papers, [entry("jryj:1", path, "appendix")])
        self.assertEqual(list(attachments.match(index, items)["files"]), ["url:right"])
        self.assertEqual(attachments.match(index, items[:1])["files"], {}, "never shown on the wrong page")


class Mark(unittest.TestCase):
    def test_what_the_list_says(self):
        self.assertEqual(site_data.file_mark([]), 0)
        self.assertEqual(site_data.file_mark([{"kind": "appendix"}]), 2)
        self.assertEqual(site_data.file_mark([{"kind": "attachment", "has": ["data"]}]), 1)
        self.assertEqual(site_data.file_mark([{"kind": "replication", "broken": True}]), 0, "a damaged file is nothing to download")


if __name__ == "__main__":
    unittest.main()
