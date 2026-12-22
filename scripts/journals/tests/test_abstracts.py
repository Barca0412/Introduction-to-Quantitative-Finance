import json
import tempfile
import unittest
from datetime import date
from pathlib import Path

from scripts.journals import abstracts, site_data

EN = ("We study how fraud affects household portfolios using 2 million brokerage accounts from 2010 to 2020. "
      "Victims cut their stock holdings by 12% and hold $1.5 billion less in risky assets. "
      "The effect lasts five years and is stronger for older investors.")
ZH = "本文利用 2010 至 2020 年 200 万个经纪账户，研究欺诈如何影响家庭资产组合。受害者的股票持仓下降 12%，持有的风险资产减少 15 亿美元。这一影响持续五年，对年长投资者更强。"
CN = "本文研究政府债券增持如何改变银行的资产配置结构，并检验这一变化对货币政策传导效果的影响。研究发现，银行增持政府债券后放贷能力下降，货币政策对信贷的传导减弱。"
JF = {"id": "jf", "name": "Journal of Finance", "name_en": "Journal of Finance", "group": "overseas", "kind": "crossref"}
JRYJ = {"id": "jryj", "name": "金融研究", "name_en": "Journal of Financial Research", "group": "domestic", "kind": "magtech"}


def paper(**more):
    return {"id": "doi:10.1/a", "src": "jf", "title": "Phantom Riches", "authors": ["A B"], "date": "2026-12-01",
            "url": "https://doi.org/10.1/a", "doi": "10.1/a", "keep": True, "zh": "概括", "en": "Summary.", "title_zh": "虚幻财富", **more}


class Translation(unittest.TestCase):
    def test_a_translation_is_kept_with_its_numbers_and_units(self):
        self.assertEqual(abstracts.validate("摘要：" + ZH, EN), ZH, "a leading label is dropped; 2 million -> 200 万 and $1.5 billion -> 15 亿 are the same numbers")

    def test_what_is_not_a_translation_is_refused(self):
        for answer, why in (("", "empty"), ("研究欺诈对家庭的影响。", "too short"), (EN, "not in Chinese"),
                            (ZH.replace("12%", "21%"), "numbers not in the abstract"), (ZH * 3, "too long")):
            with self.assertRaises(abstracts.TranslationError, msg=why) as caught:
                abstracts.validate(answer, EN)
            self.assertIn(why.split()[0], str(caught.exception))

    def test_numbers_chinese_writes_where_english_has_words(self):
        en = ("Since the defaults of the early 1980s and through the twenty-first century, each dollar of new lending "
              "moves two in hundred borrowers to other markets, as we show with a model of sovereign debt and banks.")
        zh = "自 20 世纪 80 年代初的违约以来，直到整个 21 世纪，每新增 1 美元贷款，每 100 名借款人中就有 2 人转向其他市场；本文用一个主权债务与银行的模型说明这一点。"
        self.assertEqual(abstracts.implied_numbers(en), {"20", "80", "21", "1", "100"})
        self.assertEqual(abstracts.validate(zh, en), zh)
        with self.assertRaises(abstracts.TranslationError):
            abstracts.validate(zh.replace("80 年代", "90 年代"), en)

    def test_only_shown_english_abstracts_without_a_translation_are_asked(self):
        self.assertTrue(abstracts.needs_translation(paper(abstract=EN)))
        for other in (paper(), paper(abstract=EN, abstract_zh=ZH), paper(abstract=EN, keep=False), paper(abstract=EN, abs_tries=3),
                      paper(abstract="中文摘要", title="银行资产负债结构", src="jryj")):
            self.assertFalse(abstracts.needs_translation(other))

    def test_batches_out_and_answers_in(self):
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            first, second, third = paper(abstract=EN), paper(id="doi:10.1/b", title="Another Paper", abstract=EN), paper(id="doi:10.1/c", title="Third", abstract=EN)
            store = {"items": [first, second, third]}
            self.assertEqual(abstracts.export_batches(store["items"], directory, size=2), 2)
            batch = json.loads((directory / "batch_001.json").read_text(encoding="utf-8"))
            self.assertEqual([p["id"] for p in batch["papers"]], ["doi:10.1/a", "doi:10.1/b"])
            self.assertIn("sentence by sentence", batch["instructions"])
            (directory / "answer_001.json").write_text(json.dumps({"answers": [
                {"id": "doi:10.1/a", "title": "Phantom Riches", "zh": ZH},
                {"id": "doi:10.1/b", "title": "Phantom Riches", "zh": ZH},      # the wrong paper's title
                {"id": "doi:10.1/zzz", "title": "x", "zh": ZH}]}, ensure_ascii=False), encoding="utf-8")
            (directory / "answer_002.json").write_text(json.dumps({"answers": [{"id": "doi:10.1/c", "title": "Third", "zh": "太短。"}]}, ensure_ascii=False), encoding="utf-8")
            got = abstracts.import_answers(store, directory, "tester")
            self.assertEqual(got, {"kept": 1, "rejected": 2, "unknown": 1})
            self.assertEqual((first["abstract_zh"], first["abstract_zh_by"]), (ZH, "tester"))
            self.assertNotIn("abstract_zh", second)
            rejected = json.loads((directory / "rejected.json").read_text(encoding="utf-8"))
            self.assertEqual([r["id"] for r in rejected], ["doi:10.1/b", "doi:10.1/c"])
            self.assertEqual(abstracts.import_answers(store, directory, "again")["kept"], 0, "read twice: the first answer stays")


class Tidying(unittest.TestCase):
    def test_what_the_publisher_prints_after_the_abstract_is_cut(self):
        body = "We study reminders. " * 20
        self.assertEqual(abstracts.clean(body + "This paper has been accepted by Will Cong for the Special Issue."), body.strip())
        self.assertEqual(abstracts.clean(body + "This paper was accepted by Yan Chen, behavioral economics. Funding: X. Supplemental Material: The data are at https://doi.org/10.1/x ."), body.strip())
        self.assertEqual(abstracts.clean(body + "JEL Classification: G11, G12"), body.strip())
        self.assertEqual(abstracts.clean("Costs are lowest (&lt;1 basis point).  Funding: is what this paper is about, " + body), "Costs are lowest (<1 basis point). Funding: is what this paper is about, " + body.strip(), "only at the end")

    def test_the_received_line_glued_to_the_last_sentence_is_cut(self):
        text = EN + " (JEL G11, G12)Received: 13 April 2025Editor: A BAuthors have furnished an Internet Appendix, which is available online."
        self.assertEqual(abstracts.clean(text), EN + " (JEL G11, G12)")

    def test_a_text_too_short_to_be_an_abstract_is_dropped(self):
        bio, good = paper(abstract="Department of Finance at the Warrington College of Business.", abstract_zh="x"), paper(abstract=EN, abstract_zh=ZH)
        tail = paper(abstract=EN + " Funding: a grant.", abstract_zh=ZH)
        hidden = paper(abstract="short", keep=False)
        self.assertEqual(abstracts.tidy([bio, good, tail, hidden]), 1)
        self.assertNotIn("abstract", bio)
        self.assertNotIn("abstract_zh", bio)
        self.assertEqual((good["abstract"], good["abstract_zh"]), (EN, ZH))
        self.assertEqual(tail["abstract"], EN)
        self.assertNotIn("abstract_zh", tail, "the text changed: translated again")
        self.assertEqual(hidden["abstract"], "short", "papers not on the page are left alone")
        self.assertEqual(abstracts.tidy([paper(abstract="本文研究政府债券增持对银行资产配置结构的影响。" * 4, title="银行", src="jryj")]), 0)


class Fetching(unittest.TestCase):
    EN_PAGE = ('<td class="J_zhaiyao">收稿日期: 2026-02-05</td><td class="J_zhaiyao"><b>Abstract</b>: ' + "Bond and equity financing serve the real economy. " * 8
               + '</td><td class="J_zhaiyao">Corresponding author: x@y.edu.cn, School of Accounting, Some University of Finance and Economics, a long line of text that is not the abstract at all but an address block that goes on</td>')

    def test_the_english_abstract_of_a_chinese_journal_page(self):
        text = abstracts.english_abstract(self.EN_PAGE)
        self.assertTrue(text.startswith("Bond and equity financing"))
        self.assertNotIn("@", text)
        self.assertEqual(abstracts.english_abstract("<td class=\"J_zhaiyao\">摘要 只有中文。</td>"), "")

    def test_the_journals_own_english_title_and_abstract_on_the_newer_template(self):
        class Response:
            apparent_encoding = "utf-8"
            def __init__(self, text): self.text = text
        en = ('<meta name="citation_title" content="Extreme Weather and Trade Credit"/>'
              '<meta name="citation_abstract" content="' + "Extreme weather threatens supply chains. " * 8 + '"/>')
        self.assertEqual(abstracts.english_page(en)["title_en"], "Extreme Weather and Trade Credit")
        self.assertEqual(abstracts.english_page('<meta name="citation_title" content="极端天气"/>'), {"abstract_en": "", "title_en": ""})
        asked = []
        def http(url, ua=None):
            asked.append(url)
            return Response(en)
        paper = {"id": "url:https://s/CN/Y2026/V49/I5/3", "src": "sj", "title": "极端天气", "authors": ["甲"], "abstract": CN,
                 "url": "https://s/CN/Y2026/V49/I5/3", "doi": "", "keep": True, "title_en": "A title the model wrote"}
        got = abstracts.fetch({"items": [paper]}, {"sj": dict(JRYJ, id="sj", kind="magtech2")}, http=http, wait=lambda s: None)
        self.assertEqual((got["english"], asked), (1, ["https://s/EN/Y2026/V49/I5/3"]))
        self.assertTrue(paper["abstract_en"].startswith("Extreme weather threatens"))
        self.assertEqual(paper["title_en"], "Extreme Weather and Trade Credit", "the journal's own title replaces the model's")

    def test_missing_abstracts_are_fetched_for_shown_papers_only(self):
        class Response:
            apparent_encoding = "utf-8"
            def __init__(self, text): self.text = text
        asked = []
        def http(url, ua=None):
            asked.append(url)
            if "/EN/" in url:
                return Response(self.EN_PAGE)
            return Response('<meta name="citation_title" content="银行资产负债结构"><meta name="citation_publication_date" content="2026-09-25">'
                            '<meta name="citation_authors" content="战明华"><td class="J_zhaiyao">摘要 ' + CN + '</td>')
        shown = {"id": "url:http://x/CN/abstract/abstract1.shtml", "src": "jryj", "title": "银行资产负债结构", "authors": ["战明华"],
                 "url": "http://x/CN/abstract/abstract1.shtml", "doi": "", "keep": True}
        dropped = dict(shown, id="url:2", url="http://x/CN/abstract/abstract2.shtml", keep=False)
        store = {"items": [shown, dropped]}
        got = abstracts.fetch(store, {"jryj": JRYJ}, http=http, wait=lambda s: None)
        self.assertEqual((got["wanted"], got["found"], got["english"]), (1, 1, 1))
        self.assertEqual(shown["abstract"], CN)
        self.assertTrue(shown["abstract_en"].startswith("Bond and equity"))
        self.assertNotIn("abstract", dropped)
        self.assertEqual(asked, ["http://x/CN/abstract/abstract1.shtml", "http://x/EN/abstract/abstract1.shtml"])
        asked.clear()
        abstracts.fetch(store, {"jryj": JRYJ}, http=http, wait=lambda s: None)
        self.assertEqual(asked, [], "nothing is asked twice")


class PageData(unittest.TestCase):
    def test_the_abstracts_go_to_the_papers_own_page_only(self):
        with_both = paper(abstract=EN, abstract_zh=ZH)
        plain = paper(id="doi:10.1/b", doi="10.1/b", url="https://doi.org/10.1/b", title="No Abstract")
        store = {"items": [with_both, plain, paper(id="doi:10.1/c", doi="10.1/c", url="https://doi.org/10.1/c", title="Dropped", keep=False, abstract=EN)]}
        data = site_data.build(store, [JF], date(2026, 12, 13))
        self.assertNotIn(EN[:40], json.dumps(data, ensure_ascii=False), "the list's data has no abstract")
        detail = site_data.details(store, data["items"])
        self.assertEqual(detail, {site_data.slug(with_both): {"ab": EN, "abz": ZH}})


if __name__ == "__main__":
    unittest.main()
