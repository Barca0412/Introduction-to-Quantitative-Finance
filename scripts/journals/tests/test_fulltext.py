"""python3 -m unittest scripts.journals.tests.test_fulltext -v"""

import copy
import json
import tempfile
import unittest
from pathlib import Path

from scripts.journals import fulltext, tag

ITEM = {"id": "url:http://www.jryj.org.cn/CN/abstract/abstract1678.shtml", "src": "jryj", "keep": True,
        "title": "绿色债券的经营风险缓释效应研究", "url": "http://www.jryj.org.cn/CN/abstract/abstract1678.shtml",
        "tags": {"v": "t2", "data_zh": "2015—2021年沪深A股上市公司"}}
JOURNAL = {"id": "jryj", "name": "金融研究", "kind": "magtech"}
# Four pages as pdftotext gives them: the watermark one character to a line, numbers and names broken up.
PAGES = [
    "绿色债券的经营风险缓释效应研究\n摘要:本文以 2015—2021年沪深 A股上市公司为样本,考察绿色债券发行的经营风险缓释效应。\n一、引言\n" + "引言的文字。" * 300,
    "三、研究设计\n(一)数据来源与样本选择\n参考已有做法,本文选取 2\n01\n5—2021年中国沪深 A股上市公司\n作为初始研究样本,"
    "将发行绿色债券的上市公司设为处理组;(1)剔除所有金融业公司样本;(3)为保证可比性,对照组\n\n金\n\n样本仅保留处理组公司所处的行业门类。"
    "经过上述处理,共获得 53家公司作为处理组。本文共获得 1\n35\n9\n1个公司—年度观测值。\n"
    "绿色债券样本收集以 CS\nMAR数据库为主,其余数据均来源于 CSMAR数据库。\n"
    "(二)模型构建与变量说明\n被解释变量经营风险 Ri\ns\nk1采用经行业年度均值调整的息税折旧及摊销前利润/总资产,滚动期为[t-2,t+2]的标准差衡量。"
    "解释变量 GB,当样本公司处于绿色债券发行之后的时期时取值为 1,否则取值为 0。控制变量包括企业规模(Size)、资产负债率(Lev)。\n"
    + "变量定义的文字。" * 300,
    "四、实证结果分析\n" + "回归结果的文字。" * 200 + "五、作用机制检验\n" + "机制分析的文字。" * 200
    + "Violation为\nCNRDS数据库记录的企业环境违规事项次数。\n",
    "六、结论与政策建议\n结论的文字。\n参考文献\n王某,2020,《某文》。",
]


def pages():
    return [fulltext.tidy(page) for page in PAGES]


def answer(**changes):
    base = {
        "id": ITEM["id"], "title": ITEM["title"],
        "sample_zh": "中国沪深 A 股上市公司,公司—年度数据,共 13591 个观测值;发行绿色债券的 53 家为处理组",
        "sample_en": "Chinese A-share listed firms, firm-year data, 13,591 observations; the 53 green-bond issuers are the treatment group",
        "period_zh": "2015—2021 年", "period_en": "2015–2021",
        "filters_zh": ["剔除所有金融业公司样本", "对照组样本仅保留处理组公司所处的行业门类"],
        "filters_en": ["Financial firms are dropped", "Controls are kept only in the treated firms' industries"],
        "variables": [
            {"role": "dependent", "name_zh": "经营风险", "name_en": "Operating risk", "symbol": "Risk1",
             "measure_zh": "经行业年度均值调整的息税折旧及摊销前利润/总资产,在[t-2,t+2]滚动期内的标准差",
             "measure_en": "Standard deviation over [t-2, t+2] of industry-year-adjusted EBITDA over total assets"},
            {"role": "explanatory", "name_zh": "绿色债券发行", "name_en": "Green bond issued", "symbol": "GB",
             "measure_zh": "公司处于绿色债券发行之后的时期取 1,否则取 0", "measure_en": "1 after the firm has issued a green bond, 0 otherwise"},
            {"role": "mechanism", "name_zh": "环境违规事项次数", "name_en": "Environmental violations", "symbol": "Violation", "measure_zh": "", "measure_en": ""},
        ],
        "controls": [{"name_zh": "企业规模", "name_en": "Firm size", "symbol": "Size"}, {"name_zh": "资产负债率", "name_en": "Leverage", "symbol": "Lev"}],
        "sources": [{"name": "CSMAR", "provides_zh": "绿色债券样本和其余数据", "provides_en": "Green bond sample and all other data"},
                    {"name": "CNRDS", "provides_zh": "企业环境违规事项次数", "provides_en": "Firms' environmental violations"}],
        "quote": "本文选取 2015—2021年中国沪深 A股上市公司作为初始研究样本",
    }
    base = copy.deepcopy(base)
    base.update(changes)
    return base


def changed(path, value):
    """answer() with one nested value replaced: ("variables", 0, "name_zh")."""
    raw = answer()
    node = raw
    for key in path[:-1]:
        node = node[key]
    node[path[-1]] = value
    return raw


class Text(unittest.TestCase):
    def test_the_pdf_address_comes_from_the_article_page(self):
        self.assertEqual(fulltext.pdf_url(ITEM, JOURNAL), "http://www.jryj.org.cn/CN/article/downloadArticleFile.do?attachType=PDF&id=1678")
        self.assertEqual(fulltext.pdf_url(dict(ITEM, url="https://doi.org/10.1/x"), {"kind": "crossref"}), "", "no address we know of: not fetched")

    def test_tidy_repairs_broken_numbers_and_drops_the_watermark(self):
        page = pages()[1]
        for whole in ("2015—2021年", "13591个", "CSMAR数据库为主", "Risk1采用"):
            self.assertIn(whole, page)
        self.assertNotIn("\n金\n", page)
        self.assertEqual(fulltext.clean("２０１５年ＣＳＭＡＲ"), "2015年CSMAR")
        # The journal's own glyphs for the decimal point and the asterisk: 24.06%, not 2406%; *ST, not ST.
        self.assertEqual(fulltext.tidy(fulltext.clean("份额为 24\n\ue010\n06%,剔除 ST、\ue012ST公司")), "份额为 24.06%,剔除 ST、*ST公司")

    def test_numbers_that_the_management_sciences_journal_sets_with_gaps_are_joined(self):
        for printed, plain in (("外的 2 250 点( 0. 75 × 3 000)", "外的 2250 点( 0.75 × 3000)"), ("P值 0. 018 5", "P值 0.0185"),
                               ("系数为0. 05. 2019 年", "系数为0.05. 2019 年"), ("2015 2016 2017 年", "2015 2016 2017 年"), ("1 2 3 100", "1 2 3 100"),
                               ("曹\ufffd裕", "曹 裕")):
            self.assertEqual(fulltext.spaced_numbers(printed), plain)

    def test_the_model_reads_from_the_research_design_to_the_conclusion(self):
        text = fulltext.design_text(pages())
        head, body = text.rsplit("\n\n[…]\n\n", 1)
        self.assertIn("摘要:本文以 2015—2021年沪深 A股上市公司为样本", head)
        # What the introduction says about the data is read too: the period is sometimes only there.
        early = pages()
        early[0] += "本文整理了 2011—2020年的行政处罚数据库。" + "引言的文字。" * 100
        self.assertIn("本文整理了 2011—2020年的行政处罚数据库", fulltext.design_text(early).rsplit("\n\n[…]\n\n", 1)[0])
        self.assertTrue(body.startswith("[PDF 第 2 页]\n三、研究设计"), body[:40])
        for inside in ("数据来源与样本选择", "模型构建与变量说明", "五、作用机制检验", "CNRDS数据库记录的企业环境违规事项次数"):
            self.assertIn(inside, body)   # mechanism variables are defined after the design
        for outside in ("六、结论与政策建议", "参考文献", "王某"):
            self.assertNotIn(outside, body)
        # A heading found late is a later section, the data came before it: the paper is read from its beginning.
        late = pages()
        late[0] += "\n1 期限结构\n" + "本节用到的数据是场外交易的合约价格。" * 900
        self.assertIn("本节用到的数据是场外交易的合约价格", fulltext.design_text(late))
        self.assertNotIn("[…]", fulltext.design_text(late))
        # "2 研究设计 / 2.1 变量 / 2.3 数据说明": read from the numbered section, not from the heading that says 数据.
        numbered = ["题目\n摘要\n0 引 言\n" + "引言的文字。\n" * 400,
                    "2 研究设计\n2.1 对基准问题的识别\n" + "被解释变量是银行风险承担。\n" * 700 + "2.3 数据说明与描述性统计\n样本为商业银行。\n",
                    "3 实证结果\n" + "结果的文字。\n" * 3000]
        self.assertTrue(fulltext.design_text(numbered).rsplit("[…]\n\n", 1)[1].startswith("[PDF 第 2 页]\n2 研究设计\n2.1"))
        # A wrapped line of the body that happens to begin with 结论 is not the conclusion.
        wrapped = pages()
        wrapped[2] = wrapped[2].replace("五、作用机制检验\n", "这表明本文\n研究结论具有较强稳健性。\n五、作用机制检验\n")
        self.assertIn("CNRDS数据库记录的企业环境违规事项次数", fulltext.design_text(wrapped))
        # No design heading (a theory or macro paper): the whole paper up to its conclusion, once.
        plain = ["题目和摘要。" * 150, "二、模型\n" + "模型推导。" * 800, "五、结论\n结论。"]
        whole = fulltext.design_text(plain)
        self.assertTrue(whole.startswith("[PDF 第 1 页]"))
        self.assertIn("模型推导", whole)
        self.assertNotIn("[…]", whole)
        self.assertNotIn("五、结论", whole)


class Checks(unittest.TestCase):
    def test_a_good_answer_is_kept_whole_with_pages(self):
        got = fulltext.validate(answer(), ITEM, pages())
        self.assertEqual(got["sample_zh"], answer()["sample_zh"])
        self.assertEqual((got["period_zh"], got["filters_zh"], got["page"]), ("2015—2021 年", answer()["filters_zh"], 2))
        self.assertEqual([(v["role"], v["name_zh"], v.get("symbol"), v.get("page")) for v in got["variables"]],
                         [("dependent", "经营风险", "Risk1", 2), ("explanatory", "绿色债券发行", "GB", 2), ("mechanism", "环境违规事项次数", "Violation", 3)])
        self.assertNotIn("measure_zh", got["variables"][2], "the paper does not say how: no measure, not a made-up one")
        self.assertEqual(got["controls"], [{"name_zh": "企业规模", "name_en": "Firm size", "symbol": "Size", "page": 2},
                                           {"name_zh": "资产负债率", "name_en": "Leverage", "symbol": "Lev", "page": 2}])
        self.assertEqual([(s["name"], s["provides_zh"], s["page"]) for s in got["sources"]],
                         [("CSMAR", "绿色债券样本和其余数据", 2), ("CNRDS", "企业环境违规事项次数", 3)])
        # Nothing is cut short: a long, complete description is kept as written.
        long = fulltext.validate(answer(sample_zh=answer()["sample_zh"] + ";" + "处理组与对照组," * 60), ITEM, pages())
        self.assertGreater(len(long["sample_zh"]), 400)
        # A symbol the PDF garbled is dropped, not a reason to reject.
        self.assertNotIn("symbol", fulltext.validate(changed(("variables", 0, "symbol"), "RiskX"), ITEM, pages())["variables"][0])
        # The paper gives a control only as a symbol with a definition: the name is the model's, and marked so.
        named = fulltext.validate(changed(("controls", 1, "name_zh"), "杠杆率"), ITEM, pages())["controls"][1]
        self.assertEqual(named, {"name_zh": "杠杆率", "name_en": "Leverage", "symbol": "Lev", "named": "model", "page": 2})
        # A name in the paper's wording though not written as such is kept and marked; a source may be given with its other name.
        worded = fulltext.validate(changed(("variables", 2, "name_zh"), "企业的环境违规次数"), ITEM, pages())["variables"][2]
        self.assertEqual((worded["name_zh"], worded["named"]), ("企业的环境违规次数", "model"))
        both = fulltext.validate(changed(("sources", 0, "name"), "国泰安数据库（CSMAR）"), ITEM, pages())["sources"][0]
        self.assertEqual((both["name"], both["page"]), ("国泰安数据库（CSMAR）", 2))
        # How it is measured given in one language only: kept as far as it goes.
        half = fulltext.validate(changed(("variables", 0, "measure_en"), ""), ITEM, pages())["variables"][0]
        self.assertEqual(("measure_zh" in half, "measure_en" in half), (True, False))
        # A quote that is not word for word is left out; the answer stays.
        self.assertNotIn("quote", fulltext.validate(answer(quote="本文选取 2015—2021年全部 A股上市公司作为样本并剔除金融业"), ITEM, pages()))
        # A sentence that the watermark and a line break cut in the PDF is still found.
        cut = fulltext.validate(answer(quote="为保证可比性,对照组样本仅保留处理组公司所处的行业门类"), ITEM, pages())
        self.assertEqual(cut["page"], 2)

    def test_nothing_may_be_added_to_what_the_paper_says(self):
        for raw, why in [
            (answer(period_zh="2010—2021 年", period_en="2010–2021"), "period: numbers not written"),           # a year made up
            (answer(sample_zh="3000 家上市公司", sample_en="3,000 listed firms"), "sample: numbers not written"),  # a sample size made up
            (answer(sample_en="Chinese A-share listed firms, 20,000 observations"), "sample: numbers not written"),
            (changed(("filters_zh", 0), "剔除上市不足 10 年的公司"), "filters: s: numbers not written"),
            ({**changed(("variables", 0, "name_zh"), "股价崩盘风险"), "variables": [{**answer()["variables"][0], "name_zh": "股价崩盘风险", "symbol": "NCSKEW"}]},
             "variables: neither the name nor a symbol is written in the paper: 股价崩盘风险"),
            (changed(("variables", 0, "measure_zh"), "前后各 5 年窗口内的标准差"), "variables (经营风险): measure: numbers not written"),
            (changed(("variables", 1, "role"), "main"), "role must be one of"),
            (answer(controls=[{"name_zh": "托宾Q", "name_en": "Tobin's Q", "symbol": ""}]), "controls: neither the name nor a symbol is written in the paper: 托宾Q"),
            (changed(("sources", 0, "name"), "Wind"), "sources: name not written in the paper: Wind"),
            (answer(period_en=""), "both or neither"),
            (answer(filters_en=["Financial firms are dropped"]), "the same steps in both"),
            (answer(sample_zh="", sample_en=""), "without a sample"),
            (answer(title="另一篇论文"), "title does not match"),
        ]:
            with self.assertRaises(tag.TagError) as caught:
                fulltext.validate(raw, ITEM, pages())
            self.assertIn(why, str(caught.exception))

    def test_thousands_written_with_a_space_are_read_as_one_number(self):
        # The journal writes "388 729"; in a table the PDF text runs the next cell into it ("219 8260.8016").
        paper = fulltext._Paper(["样本数\n\n388 729\n\n383 919\n", "控制 控制 219 8260.8016 corrupt (4)\n2015 2016 年"])
        for number in ("388729", "383919", "219826", "826"):
            self.assertIn(number, paper.numbers)
        for number in ("52016", "2198", "8262"):  # not parts of two years, nor of a number and its neighbour
            self.assertNotIn(number, paper.numbers)

    def test_table_cells_that_the_pdf_text_runs_together_are_read_apart(self):
        paper = fulltext._Paper(["系数 0.1235 0.01910.4678*** 相关系数 0.520.880.63 似然 -8017.113244.645\n"
                                 "R2 与观测值 0.2545933 控制 69200.7873 观测值 7436117937280442 样本 19 47915 8930.4110.846 F 值 1077 52534 430\n\n0.549"])
        for number in ("0191", "4678", "52", "88", "63", "113", "244", "645", "254", "5933", "6920", "7873", "1179", "372",
                       "19479", "15893", "411", "846", "34430", "34"):
            self.assertIn(number, paper.numbers, number)
        plain = fulltext._Paper(["样本为 2015 年 8706 家企业，系数 0.4678，t 值 12.3456。"])
        for number in ("467", "678", "870", "706", "345"):
            self.assertNotIn(number, plain.numbers, f"{number}: a number that stands alone is not taken apart")

    def test_amounts_in_wan_and_yi_are_also_read_as_english_writes_them(self):
        # English has no 万 or 亿: "5万名" is 50,000, "19.68 万条" 196,800, "3693亿元" 369.3 billion, "500万元" 5 million.
        paper = fulltext._Paper(["抽样得到 5万名投资者,共约 19.68 万条句子。", "平均值为\n3693亿元,年销售额 500万元以下,万得数据库"])
        for number in ("50000", "196800", "369", "369300", "5000000", "50", "500"):
            self.assertIn(number, paper.numbers)
        for number in ("500000", "1968", "36930", "37"):  # not other amounts, and nothing for "0.05 million"
            self.assertNotIn(number, paper.numbers)

    def test_a_paper_without_data_is_stored_as_empty(self):
        none = fulltext.validate(answer(sample_zh="", sample_en="", period_zh="", period_en="none", filters_zh=[], filters_en=[],
                                        variables=[], controls=[], sources=[], quote=""), ITEM, pages())
        self.assertEqual(none, {})

    def test_instructions_ask_for_every_field_and_for_all_of_it(self):
        text = fulltext.instructions()
        for key in ("sample_zh", "sample_en", "period_zh", "period_en", "filters_zh", "filters_en", "variables", "role", "name_zh",
                    "symbol", "measure_zh", "measure_en", "controls", "sources", "provides_zh", "provides_en", "quote"):
            self.assertIn(f'"{key}"', text)
        for role in fulltext.ROLES:
            self.assertIn(f'"{role}"', text)
        for word in ("EVERY key variable", "EVERY control variable", "EVERY source", "no length limit"):
            self.assertIn(word, text)


class Run(unittest.TestCase):
    def test_institutions_from_the_note_at_the_foot_of_the_first_page(self):
        new = ("引言的文字。\n作者董某,中央财经大学创新发展学院;顾某,中央财经大学中国财政发展协同创新中心;\n姚某,\n上海财经大学金融学院、"
               "滴水湖高级金融学院。通讯作者:\n顾某,\n电子邮箱:\ng@example.com。\n196\n")
        self.assertEqual(fulltext.note_orgs(new, ["董某", "顾某", "姚某"]),
                         ["中央财经大学创新发展学院", "中央财经大学中国财政发展协同创新中心", "上海财经大学金融学院"])
        old = ("［作者简介］ 魏某，厦门大学经济学院教授，博士生导师，管理学博士；乔某，中山大学管理学院会计学硕博连读研究生；"
               "刘某，中山大学管理学院（创业学院）讲师。通讯作者：乔某，电子邮箱：q@example.com。")
        self.assertEqual(fulltext.note_orgs(old, ["魏某", "乔某", "刘某"]), ["厦门大学经济学院", "中山大学管理学院", "中山大学管理学院（创业学院）"])
        spaced = "杨某,上海财经大学金融学院;戴 某 ,中 山 大 学 高 级 金 融 研 究 院 。 通 讯 作 者 :杨 某"
        self.assertEqual(fulltext.note_orgs(spaced, ["杨某", "戴某"]), ["上海财经大学金融学院", "中山大学高级金融研究院"])
        # a note that does not name every author gives nothing rather than a list with holes
        self.assertEqual(fulltext.note_orgs(new, ["董某", "顾某", "姚某", "另一位"]), [])
        self.assertEqual(fulltext.note_orgs("没有作者注的一页。", ["董某"]), [])

    def test_the_english_abstract_at_the_end_of_the_paper(self):
        body = "This paper studies local government debt with data on 200, 000 firms and a difference-in-\ndifferences design. " + "It finds an effect. " * 20
        pages = ["正文。", "参考文献\n王某,2020。\nA Title in English\nWANG Mou\nAbstract: " + body.replace(". It", ".\nIt") + "\nKeywords: debt; firms\nJEL Classification: G21"]
        got = fulltext.english_abstract(pages)
        self.assertTrue(got.startswith("This paper studies local government debt with data on 200,000 firms and a difference-in-differences design. It finds"))
        self.assertTrue(got.endswith("It finds an effect."))
        self.assertNotIn("\n", got)
        self.assertEqual(fulltext.english_abstract(["正文。", "参考文献"]), "")
        self.assertEqual(fulltext.english_abstract(["Abstract: 太短 Keywords: x"]), "")

    def test_what_the_item_already_has_is_not_replaced(self):
        page = "引言。\n作者董某,中央财经大学创新发展学院。通讯作者:董某"
        end = "Abstract: " + "An English sentence about banks. " * 12 + "Keywords: banks"
        fresh = {"id": "a", "authors": ["董某"]}
        kept = {"id": "b", "authors": ["董某"], "orgs": ["人工填的单位"], "abstract_en": "A hand-written abstract."}
        got = fulltext.fill_front([fresh, kept, {"id": "no-text", "authors": ["董某"]}], {"a": [page, end], "b": [page, end]})
        self.assertEqual(got, {"papers": 2, "orgs": 1, "abstract_en": 1})
        self.assertEqual(fresh["orgs"], ["中央财经大学创新发展学院"])
        self.assertTrue(fresh["abstract_en"].startswith("An English sentence about banks."))
        self.assertEqual((kept["orgs"], kept["abstract_en"]), (["人工填的单位"], "A hand-written abstract."))

    def test_fetch_keeps_the_pdf_and_its_text_then_export_and_import(self):
        class Response:
            content = b"%PDF-1.4 fake"
        asked = []
        old = dict(ITEM, id="url:old", url="http://www.jryj.org.cn/CN/abstract/abstract7.shtml", data_full={"sample_zh": "旧格式"})
        store = {"items": [dict(ITEM), dict(ITEM, id="doi:10.1/x", url="https://doi.org/10.1/x", src="jf"), old]}
        self.assertTrue(fulltext.needs(old), "read under the older format: to be read again")
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            http = lambda url, ua: asked.append((url, ua)) or Response()
            got = fulltext.fetch(store["items"][:2], {"jryj": JOURNAL, "jf": {"kind": "crossref"}}, folder, http=http, wait=lambda s: None,
                                 to_pages=lambda path: list(PAGES) if path.exists() else [])
            self.assertEqual(got, {"fetched": 1, "had": 0, "no_address": 1, "failed": 0})
            self.assertEqual(asked, [("http://www.jryj.org.cn/CN/article/downloadArticleFile.do?attachType=PDF&id=1678", fulltext.collect.API_UA)])
            self.assertEqual([p.name for p in (folder / "pdf").iterdir()], ["0001.pdf"], "the PDF stays in the working folder")
            # A second run fetches nothing again; a file that is not a PDF is counted as failed and leaves nothing.
            again = fulltext.fetch(store["items"][:1], {"jryj": JOURNAL}, folder, http=http, wait=lambda s: None, to_pages=lambda p: list(PAGES))
            self.assertEqual(again["had"], 1)
            class Page:
                content = b"<html>login</html>"
            other = dict(ITEM, id="url:other", url="http://www.jryj.org.cn/CN/abstract/abstract9.shtml")
            bad = fulltext.fetch([other], {"jryj": JOURNAL}, folder, http=lambda url, ua: Page(), wait=lambda s: None, to_pages=lambda p: list(PAGES))
            self.assertEqual((bad["failed"], [p.name for p in (folder / "pdf").iterdir()]), (1, ["0001.pdf"]))

            texts = fulltext.load_texts(folder)
            self.assertEqual(list(texts), [ITEM["id"]])
            self.assertEqual(fulltext.export_batches(store["items"][:1], texts, folder), 1)
            batch = json.loads((folder / "batch_001.json").read_text(encoding="utf-8"))
            self.assertEqual(batch["answer_file"], str(folder / "answer_001.json"))
            self.assertIn("数据来源与样本选择", Path(batch["papers"][0]["text_file"]).read_text(encoding="utf-8"))
            self.assertNotIn("rejected_before", batch["papers"][0])

            # First round: a made-up database is rejected, an unknown id and a paper without a text here are not ours to judge.
            (folder / "answer_001.json").write_text(json.dumps({"answers": [
                changed(("sources", 0, "name"), "Wind"), answer(id="doi:10.1/x"), answer(id="doi:10.1/nobody"), "not an object"]}, ensure_ascii=False), encoding="utf-8")
            # study.py's answer for the same paper sits in the same folder: it is not an answer about the data.
            (folder / "answer_s1_001.json").write_text(json.dumps({"answers": [
                {"id": ITEM["id"], "title": ITEM["title"], "question_zh": "研究什么", "theories": [], "methods": []}]}, ensure_ascii=False), encoding="utf-8")
            first = fulltext.import_answers(store, texts, folder, "test")
            self.assertEqual(first, {"kept": 0, "rejected": 1, "unknown": 3})
            self.assertNotIn("data_full", store["items"][0])
            why = json.loads((folder / "rejected.json").read_text(encoding="utf-8"))[0]["why"]
            self.assertEqual(why, "sources: name not written in the paper: Wind")
            # Second round: the paper is exported again with the reason; its new answer replaces the rejected one.
            self.assertEqual(fulltext.export_batches(store["items"][:1], texts, folder, label="r2"), 1)
            retry = json.loads((folder / "batch_r2_001.json").read_text(encoding="utf-8"))
            self.assertIn(why, retry["papers"][0]["rejected_before"])
            Path(retry["answer_file"]).write_text(json.dumps({"answers": [answer()]}, ensure_ascii=False), encoding="utf-8")
            second = fulltext.import_answers(store, texts, folder, "test")
            self.assertEqual(second, {"kept": 1, "rejected": 0, "unknown": 3})
            self.assertEqual(json.loads((folder / "rejected.json").read_text(encoding="utf-8")), [])
            full = store["items"][0]["data_full"]
            self.assertEqual((full["v"], full["period_zh"], full["from"], full["by"]), (fulltext.VERSION, "2015—2021 年", "journal-pdf", "test"))
            self.assertFalse(fulltext.needs(store["items"][0]))

        # The page data: a short part in the list, the rest in detail.json; the quoted sentence in neither.
        from scripts.journals import site_data
        from datetime import date
        shown = dict(store["items"][0], keep=True, zh="概括", date="2026-12-01")
        data = site_data.build({"items": [shown, dict(old, keep=True, zh="概括", date="2026-12-01")]}, [dict(JOURNAL, id="jryj", name="金融研究", name_en="Journal of Financial Research", group="domestic")], date(2026, 12, 13))
        brief = {it["u"]: it.get("df") for it in data["items"]}
        self.assertIsNone(brief[old["url"]], "read under the older format: not shown")
        self.assertEqual((brief[ITEM["url"]]["t"], brief[ITEM["url"]]["src"], brief[ITEM["url"]]["n"]), ("2015—2021年", ["CSMAR", "CNRDS"], [3, 2]))
        detail = site_data.details({"items": [shown, old]}, data["items"])
        self.assertEqual(list(detail), [site_data.slug(shown)])
        self.assertEqual(sorted(detail[site_data.slug(shown)]), sorted(k for k in site_data.DETAIL_KEYS if shown["data_full"].get(k)))
        self.assertNotIn("quote", json.dumps(detail))

        rows = fulltext.sheet_rows([store["items"][0], old], {"jryj": "金融研究"})
        self.assertTrue(all(len(row) == len(fulltext.SHEET_HEAD) for row in rows))
        row = dict(zip(fulltext.SHEET_HEAD, rows[0]))
        self.assertEqual(row["被解释变量"], "经营风险（Risk1）：经行业年度均值调整的息税折旧及摊销前利润/总资产,在[t-2,t+2]滚动期内的标准差〔第 2 页〕")
        self.assertEqual(row["机制、调节、工具及其他关键变量"], "[机制变量] 环境违规事项次数（Violation）〔第 3 页〕")
        self.assertEqual(row["控制变量"], "企业规模（Size）、资产负债率（Lev）")
        self.assertEqual(row["数据来源（各提供什么）"], "CSMAR：绿色债券样本和其余数据〔第 2 页〕\nCNRDS：企业环境违规事项次数〔第 3 页〕")
        self.assertEqual(row["样本筛选"], "剔除所有金融业公司样本\n对照组样本仅保留处理组公司所处的行业门类")
        self.assertEqual(row["摘要版的数据说明（对照）"], "2015—2021年沪深A股上市公司")
        self.assertEqual(rows[1][4:14], [""] * 10, "the older format is not shown as if it were this one")


if __name__ == "__main__":
    unittest.main()
