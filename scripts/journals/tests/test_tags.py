"""python3 -m unittest scripts.journals.tests.test_tags -v"""

import json
import tempfile
from datetime import date
import unittest
from pathlib import Path

import yaml

from scripts.journals import site_data, tag

EN = {"id": "doi:10.1/a", "src": "jf", "title": "Do Banks Price Climate Risk? Evidence from Syndicated Loans", "url": "https://doi.org/10.1/a", "keep": True}
EN_ABSTRACT = ("Using DealScan loans matched to Compustat borrowers in the United States, we show that banks charge "
               "higher spreads to firms exposed to climate policy risk after the Paris Agreement. We hand-collect "
               "facility-level emissions.")
ZH = {"id": "url:http://x/1", "src": "jryj", "title": "数字金融与企业创新——来自A股上市公司的证据", "url": "http://x/1", "keep": True}
ZH_ABSTRACT = "以2011—2020年A股上市公司为样本，基于融资约束理论，利用CSMAR数据库和北京大学数字普惠金融指数，采用双重差分方法检验数字金融对企业创新的影响。"


def answer(item, **changes):
    base = {"id": item["id"], "title": item["title"], "fields": ["credit-banking", "environment-energy"],
            "methods": ["did"], "data": ["bank-loan", "firm-financials"], "regions": ["us"],
            "theory_zh": "", "theory_en": "", "datasets": ["DealScan", "Compustat"],
            "new_data": "We hand-collect facility-level emissions"}
    base.update(changes)
    return base


class Vocabulary(unittest.TestCase):
    def test_file_is_complete_and_matches_the_radar(self):
        v = tag.vocab()
        for group in tag.GROUPS:
            for x in v[group]:
                self.assertTrue(x["zh"] and x["label_en"] and x["en"], x["id"])
            for alone in tag.GROUPS[group][3]:
                self.assertIn(alone, {x["id"] for x in v[group]})
        radar = {d["id"] for d in yaml.safe_load((tag.collect.ROOT / "scripts/arxiv_radar/vocab/taxonomy.yaml").read_text(encoding="utf-8"))["finance_domains"]}
        shared = {x["id"] for x in v["fields"] if x.get("radar")}
        self.assertTrue(shared and shared <= radar, shared - radar)
        self.assertTrue({x["group"] for x in v["fields"]} == {"finance", "economics"})

    def test_instructions_list_every_id(self):
        text = tag.instructions()
        for group in tag.GROUPS:
            for x in tag.vocab()[group]:
                self.assertIn(f"  {x['id']} = ", text)
        self.assertIn("never assume the US", text)


class Validate(unittest.TestCase):
    def test_good_answers_in_both_languages(self):
        got = tag.validate(answer(EN), EN, EN_ABSTRACT)
        self.assertEqual(got, {"v": tag.vocab()["version"], "fields": ["credit-banking", "environment-energy"], "methods": ["did"],
                               "data": ["bank-loan", "firm-financials"], "regions": ["us"], "datasets": ["DealScan", "Compustat"],
                               "new_data": "We hand-collect facility-level emissions"})
        zh = tag.validate(answer(ZH, fields=["fintech", "corporate-finance"], data=["firm-financials", "regional", "patent"],
                                 regions=["cn"], theory_zh="融资约束理论", theory_en="Financing constraints",
                                 datasets=["CSMAR", "北京大学数字普惠金融指数"], new_data="无"), ZH, ZH_ABSTRACT)
        self.assertEqual((zh["theory_zh"], zh["theory_en"], zh["datasets"]), ("融资约束理论", "Financing constraints", ["CSMAR", "北京大学数字普惠金融指数"]))
        self.assertNotIn("new_data", zh)

    def test_ids_outside_the_vocabulary_are_rejected(self):
        for change in ({"fields": ["finance"]}, {"methods": ["regression"]}, {"data": ["CRSP"]}, {"regions": ["china"]},
                       {"fields": []}, {"methods": ["did", "iv", "rdd", "ml"]}, {"regions": ["none", "us"]},
                       {"data": ["unstated", "macro"]}, {"fields": "asset-pricing"}):
            with self.assertRaises(tag.TagError, msg=change):
                tag.validate(answer(EN, **change), EN, EN_ABSTRACT)

    def test_a_dataset_or_quote_not_in_the_abstract_is_rejected(self):
        with self.assertRaisesRegex(tag.TagError, "CRSP"):
            tag.validate(answer(EN, datasets=["DealScan", "CRSP"]), EN, EN_ABSTRACT)
        with self.assertRaisesRegex(tag.TagError, "new_data"):
            tag.validate(answer(EN, new_data="a novel proprietary dataset"), EN, EN_ABSTRACT)
        # Case and spacing do not matter; the name itself must be there.
        self.assertEqual(tag.validate(answer(EN, datasets=["dealscan"]), EN, EN_ABSTRACT)["datasets"], ["dealscan"])

    def test_the_answer_must_repeat_the_title(self):
        with self.assertRaisesRegex(tag.TagError, "title"):
            tag.validate(answer(EN, title="Another Paper Entirely"), EN, EN_ABSTRACT)
        with self.assertRaisesRegex(tag.TagError, "title"):
            tag.validate(answer(EN, title=""), EN, EN_ABSTRACT)
        tag.validate(answer(EN, title="do banks price climate risk?  evidence from syndicated loans"), EN, EN_ABSTRACT)

    def test_without_an_abstract_only_the_field_is_kept(self):
        got = tag.validate(answer(EN), EN, "")
        self.assertEqual(got, {"v": tag.vocab()["version"], "fields": ["credit-banking", "environment-energy"]})

    def test_theory_and_pure_theory_rules(self):
        with self.assertRaisesRegex(tag.TagError, "both or neither"):
            tag.validate(answer(EN, theory_zh="代理成本"), EN, EN_ABSTRACT)
        with self.assertRaisesRegex(tag.TagError, "too long"):
            tag.validate(answer(EN, theory_zh="一" * 30, theory_en="x"), EN, EN_ABSTRACT)
        with self.assertRaisesRegex(tag.TagError, "pure theory"):
            tag.validate(answer(EN, data=["none"], datasets=[], new_data=""), EN, EN_ABSTRACT)
        ok = tag.validate(answer(EN, methods=["theory"], data=["none"], regions=["none"], datasets=[], new_data=""), EN, EN_ABSTRACT)
        self.assertEqual((ok["methods"], ok["data"]), (["theory"], ["none"]))
        # A pure theory paper answered with empty lists means "none"; an empirical paper may not leave them empty.
        blank = tag.validate(answer(EN, methods=["theory"], data=[], regions=[], datasets=[], new_data=""), EN, EN_ABSTRACT)
        self.assertEqual((blank["data"], blank["regions"]), (["none"], ["none"]))
        with self.assertRaises(tag.TagError):
            tag.validate(answer(EN, data=[]), EN, EN_ABSTRACT)
        # A paper about an estimator: the method it studies, no data.
        method_paper = tag.validate(answer(EN, fields=["econometrics"], methods=["time-series", "theory"], data=["none"],
                                           regions=["none"], datasets=[], new_data=""), EN, EN_ABSTRACT)
        self.assertEqual(method_paper["methods"], ["time-series", "theory"])

    def test_language_follows_the_title(self):
        self.assertEqual((tag.language(EN), tag.language(ZH)), ("en", "zh"))


class Batches(unittest.TestCase):
    def test_export_then_import(self):
        store = {"items": [dict(EN), dict(ZH), dict(EN, id="doi:10.1/dropped", keep=False)]}
        abstracts = {EN["id"]: EN_ABSTRACT, ZH["id"]: ZH_ABSTRACT}
        version = tag.vocab()["version"]
        todo = [it for it in store["items"] if tag.needs_tags(it, version)]
        self.assertEqual([it["id"] for it in todo], [EN["id"], ZH["id"]])
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            self.assertEqual(tag.export_batches(todo, {"jf": "Journal of Finance", "jryj": "金融研究"}, abstracts, folder, size=1), 2)
            batch = json.loads((folder / "batch_002.json").read_text(encoding="utf-8"))
            self.assertEqual((batch["papers"][0]["journal"], batch["papers"][0]["language"], batch["papers"][0]["abstract"]),
                             ("金融研究", "Chinese-language journal", ZH_ABSTRACT))
            self.assertIn("fields:", batch["instructions"])
            # One good answer; one answer whose tags were written for the other paper; one unknown id.
            (folder / "answer_001.json").write_text(json.dumps({"answers": [
                answer(EN), dict(answer(EN), id=ZH["id"]), dict(answer(EN), id="doi:10.1/nobody")]}), encoding="utf-8")
            (folder / "answer_002.json").write_text("not json", encoding="utf-8")
            got = tag.import_answers(store, abstracts, folder, "test")
            self.assertEqual(got, {"kept": 1, "rejected": 2, "unknown": 1})
            self.assertEqual(store["items"][0]["tags"]["by"], "test")
            self.assertNotIn("tags", store["items"][1])
            rejected = json.loads((folder / "rejected.json").read_text(encoding="utf-8"))
            self.assertEqual([r.get("id") for r in rejected], [ZH["id"], None])
            self.assertFalse(tag.needs_tags(store["items"][0], version))

    def test_data_description_says_only_what_the_abstract_says(self):
        good = tag.validate(answer(EN, data_zh="美国银团贷款（DealScan）与 Compustat 借款企业，巴黎协定前后", data_en="US syndicated loans from DealScan matched to Compustat borrowers, around the Paris Agreement"), EN, EN_ABSTRACT)
        self.assertEqual(good["data_zh"], "美国银团贷款（DealScan）与 Compustat 借款企业，巴黎协定前后")
        zh = tag.validate(answer(ZH, regions=["cn"], datasets=[], new_data="", data_zh="2011—2020年A股上市公司；CSMAR、北京大学数字普惠金融指数",
                                 data_en="Chinese A-share listed firms, 2011-2020; CSMAR and the PKU digital financial inclusion index"), ZH, ZH_ABSTRACT)
        self.assertTrue(zh["data_en"].startswith("Chinese A-share"))
        # Nothing stated: both empty, and stored as such, so the paper is not asked again.
        none = tag.validate(answer(EN, data_zh="", data_en="none"), EN, EN_ABSTRACT)
        self.assertEqual((none["data_zh"], none["data_en"]), ("", ""))
        # A number the abstract spells out may be written in digits, so the Chinese text need not carry English words.
        spelled = "Household surveys from twenty‐five countries and three decades of census data."
        self.assertEqual(tag._spelled_numbers(spelled + " Ninety nine firms, seventeen banks, forty funds."), {"25", "3", "99", "17", "40"})
        self.assertEqual(tag.data_note({"data_zh": "25 个国家的家庭调查数据", "data_en": "Household surveys from 25 countries"}, EN, spelled)["data_zh"], "25 个国家的家庭调查数据")
        with self.assertRaises(tag.TagError):
            tag.data_note({"data_zh": "26 个国家的家庭调查数据", "data_en": "Household surveys from 26 countries"}, EN, spelled)
        # An answer from before the description existed is still valid, without the keys.
        self.assertNotIn("data_zh", tag.validate(answer(EN), EN, EN_ABSTRACT))
        for changes, why in [
            ({"data_zh": "1990—2020年美国银团贷款", "data_en": "US syndicated loans, 1990-2020"}, "numbers not written"),      # a period made up
            ({"data_zh": "美国银团贷款，来自CRSP", "data_en": "US syndicated loans"}, "names not written"),                      # a database made up
            ({"data_zh": "美国银团贷款", "data_en": "US syndicated loans from CRSP"}, "names not written"),
            ({"data_zh": "美国银团贷款", "data_en": ""}, "both or neither"),
            ({"data_zh": "美" * 80, "data_en": "US loans"}, "too long"),
        ]:
            with self.assertRaises(tag.TagError) as caught:
                tag.validate(answer(EN, **changes), EN, EN_ABSTRACT)
            self.assertIn(why, str(caught.exception))
        self.assertIn("data_zh", tag.instructions())

    def test_data_description_alone_for_papers_already_tagged(self):
        version = tag.vocab()["version"]
        tagged = dict(EN, tags={"v": version, "fields": ["credit-banking"], "methods": ["did"], "data": ["bank-loan"], "regions": ["us"], "by": "first"})
        untagged = dict(ZH)
        title_only = dict(EN, id="doi:10.1/noabs", tags={"v": version, "fields": ["credit-banking"]})
        store = {"items": [tagged, untagged, title_only]}
        abstracts = {EN["id"]: EN_ABSTRACT, ZH["id"]: ZH_ABSTRACT}
        todo = [it for it in store["items"] if tag.needs_data_note(it, version, abstracts)]
        self.assertEqual([it["id"] for it in todo], [EN["id"]], "not the untagged paper, not the one tagged from its title alone")
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            self.assertEqual(tag.export_batches(todo, {"jf": "Journal of Finance"}, abstracts, folder, notes_only=True), 1)
            text = json.loads((folder / "batch_001.json").read_text(encoding="utf-8"))["instructions"]
            self.assertIn("data_zh", text)
            self.assertNotIn("fields", text)
            note = {"id": EN["id"], "title": EN["title"], "data_zh": "美国银团贷款（DealScan）", "data_en": "US syndicated loans from DealScan"}
            (folder / "answer_001.json").write_text(json.dumps({"answers": [
                note, dict(note, id=ZH["id"], title=ZH["title"]), dict(note, data_zh="2001年美国银团贷款")]}), encoding="utf-8")
            got = tag.import_answers(store, abstracts, folder, "second")
            # The second answer is for a paper without tags; the third arrives after the paper has its description.
            self.assertEqual(got, {"kept": 1, "rejected": 2, "unknown": 0})
        self.assertEqual(tagged["tags"], {"v": version, "fields": ["credit-banking"], "methods": ["did"], "data": ["bank-loan"], "regions": ["us"], "by": "first",
                                          "data_zh": "美国银团贷款（DealScan）", "data_en": "US syndicated loans from DealScan"})
        self.assertNotIn("tags", untagged)
        self.assertFalse(tag.needs_data_note(tagged, version, abstracts))

    def test_sheet_shows_chinese_names(self):
        item = dict(ZH, zh="数字金融促进企业创新。", tags={"v": "t1", "fields": ["fintech"], "methods": ["did"], "data": ["firm-financials"], "regions": ["cn"],
                              "theory_zh": "融资约束理论", "datasets": ["CSMAR"], "data_zh": "2011—2020年A股上市公司"})
        row = tag.sheet_rows([item], {"jryj": "金融研究"})[0]
        self.assertEqual(len(row), len(tag.SHEET_HEAD))
        self.assertEqual(row[tag.SHEET_HEAD.index("数据说明（样本、时间、来源）")], "2011—2020年A股上市公司")
        self.assertEqual(row[:2] + row[3:4] + row[5:11], ["1", "金融研究", "数字金融促进企业创新。", "金融科技与数字金融", "双重差分与准自然实验",
                                                         "上市公司财务与治理", "中国", "融资约束理论", "CSMAR"])


class SiteData(unittest.TestCase):
    def test_page_data_carries_tags_and_their_names(self):
        version = tag.vocab()["version"]
        journal = {"id": "jf", "name": "Journal of Finance", "name_en": "Journal of Finance", "group": "overseas"}
        tagged = dict(EN, date="2026-12-01", zh="概括", en="Line.", tags={
            "v": version, "fields": ["credit-banking", "environment-energy"], "methods": ["did"], "data": ["bank-loan"],
            "regions": ["us"], "theory_zh": "风险定价", "theory_en": "Risk pricing", "datasets": ["DealScan"], "new_data": "We hand-collect",
            "data_zh": "美国银团贷款（DealScan）", "data_en": "US syndicated loans from DealScan"})
        old = dict(EN, id="doi:10.1/old", date="2026-11-01", tags={"v": "t0", "fields": ["asset-pricing"]})
        plain = dict(EN, id="doi:10.1/plain", date="2026-10-01")
        data = site_data.build({"items": [tagged, old, plain]}, [journal], date(2026, 12, 13))
        first, second, third = data["items"]
        self.assertEqual((first["f"], first["m"], first["dt"], first["r"], first["th"], first["the"], first["ds"], first["nd"]),
                         (["credit-banking", "environment-energy"], ["did"], ["bank-loan"], ["us"], "风险定价", "Risk pricing", ["DealScan"], 1))
        self.assertEqual((first["dz"], first["de"]), ("美国银团贷款（DealScan）", "US syndicated loans from DealScan"))
        # Tags from an older vocabulary, and untagged papers, show no tags.
        self.assertTrue(all(key not in second and key not in third for key in ("f", "m", "dt", "r", "th", "ds", "nd", "dz", "de")))
        self.assertEqual((data["tags"]["version"], data["tags"]["tagged"]), (version, 1))
        self.assertEqual(data["tags"]["f"], [{"id": "credit-banking", "zh": "信用、银行与支付", "en": "Credit, Banking & Payments", "n": 1, "g": "finance"},
                                             {"id": "environment-energy", "zh": "环境、能源与气候", "en": "Environment, Energy & Climate", "n": 1, "g": "economics"}])
        self.assertEqual(data["tags"]["r"], [{"id": "us", "zh": "美国", "en": "United States", "n": 1}])


class Slugs(unittest.TestCase):
    def test_address_is_readable_and_never_moves(self):
        got = site_data.slug(EN)
        self.assertRegex(got, r"^jf-do-banks-price-climate-risk-evidence-from-syndicated-loans-[0-9a-f]{6}$")
        # The date, the authors or the summary changing does not move it; another paper's id does.
        self.assertEqual(site_data.slug(dict(EN, date="2027-01-01", authors=["X"], zh="改了")), got)
        self.assertNotEqual(site_data.slug(dict(EN, id="doi:10.1/b")), got)
        # Accents fold to plain letters; long titles are cut at a word; a Chinese title uses the check alone.
        self.assertTrue(site_data.slug(dict(EN, title="Señor Débt: a Tale")).startswith("jf-senor-debt-a-tale-"))
        self.assertTrue(site_data.slug(dict(EN, title="Bond‐Stock Puzzles and “Risk”")).startswith("jf-bond-stock-puzzles-and-risk-"))
        long = site_data.slug(dict(EN, title="word " * 40))
        self.assertLessEqual(len(long), len("jf-") + site_data.SLUG_WORDS + 7)
        self.assertFalse(long[:-7].endswith("-"))
        self.assertRegex(site_data.slug(ZH), r"^jryj-[0-9a-f]{8}$")
        self.assertRegex(site_data.slug(dict(EN, title="Comment")), r"^jf-[0-9a-f]{8}$")

    def test_page_data_carries_the_address_and_all_authors(self):
        journal = {"id": "jf", "name": "Journal of Finance", "name_en": "Journal of Finance", "group": "overseas"}
        many = dict(EN, date="2026-12-01", authors=["A", "B", "C", "D", "E"])
        few = dict(EN, id="doi:10.1/few", date="2026-11-01", authors=["A", "B"])
        first, second = site_data.build({"items": [many, few]}, [journal], date(2026, 12, 13))["items"]
        self.assertEqual((first["p"], first["a"], first["al"]), (site_data.slug(many), "A, B, C, D 等", ["A", "B", "C", "D", "E"]))
        self.assertEqual(second["p"], site_data.slug(few))
        # Institutions go along in the authors' order, only where there are any.
        self.assertNotIn("ao", first)
        with_orgs, without = site_data.build({"items": [dict(many, orgs=["甲大学", "", "乙大学", "", ""]), dict(few, orgs=[])]}, [journal], date(2026, 12, 13))["items"]
        self.assertEqual(with_orgs["ao"], ["甲大学", "", "乙大学", "", ""])
        self.assertNotIn("ao", without)
        self.assertNotIn("al", second)


class Abstracts(unittest.TestCase):
    def test_refetch_fills_only_what_is_missing(self):
        page = ('<meta name="citation_title" content="数字金融与企业创新" /><meta name="citation_authors" content="甲, 乙" />'
                '<meta name="citation_publication_date" content="2026-09-25" /><td class="J_zhaiyao"> 摘要&nbsp; 新取回的摘要。</td>')

        class Reply:
            apparent_encoding = "utf-8"
            text = page

            def json(self):
                return {"message": {"items": [{"DOI": "10.1/A", "title": ["Do Banks Price Climate Risk?"],
                                               "published-online": {"date-parts": [[2026, 12, 1]]},
                                               "abstract": "<jats:p>From Crossref.</jats:p>"}], "next-cursor": None}}

        calls = []

        def http(url, ua=""):
            calls.append(url)
            return Reply()

        journals = {"jf": {"id": "jf", "kind": "crossref", "issn": "0022-1082"}, "jryj": {"id": "jryj", "kind": "magtech"}}
        have = dict(ZH, id="url:http://x/2", url="http://x/2")
        abstracts = {have["id"]: "已有的摘要"}
        got = tag.fetch_abstracts([dict(EN), dict(ZH), have], journals, abstracts, http=http, wait=lambda s: None)
        self.assertEqual(got, {"jf": 1, "jryj": 1})
        self.assertEqual(abstracts, {have["id"]: "已有的摘要", EN["id"]: "From Crossref.", ZH["id"]: "新取回的摘要。"})
        self.assertNotIn("http://x/2", calls)


if __name__ == "__main__":
    unittest.main()
