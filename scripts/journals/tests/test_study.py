"""python3 -m unittest scripts.journals.tests.test_study -v"""

import copy
import json
import tempfile
import unittest
from pathlib import Path

from scripts.journals import fulltext, site_data, study, tag

ITEM = {"id": "url:http://www.jryj.org.cn/CN/abstract/abstract1678.shtml", "src": "jryj", "keep": True, "date": "2026-11-17",
        "title": "绿色债券的经营风险缓释效应研究", "url": "http://www.jryj.org.cn/CN/abstract/abstract1678.shtml",
        "authors": ["王某"], "zh": "概括", "en": "Summary."}
# Three pages as pdftotext gives them; the second hypothesis runs over a page break, with the running head in between.
PAGES = [
    "绿色债券的经营风险缓释效应研究\n摘要:本文以 2015—2021年沪深 A股上市公司为样本,考察绿色债券发行是否降低企业经营风险。\n一、引言\n"
    "本文可能的边际贡献在于:第一,从风险分担与风险管理视角拓展了绿色债券经济后果的研究,已有文献多关注融资成本。\n" + "引言的文字。" * 200
    + "二、理论分析与研究假设\n根据信号传递理论,发行绿色债券向市场传递企业重视环境责任的信号,吸引长期投资者,由此形成风险分担。\n"
    "H1:企业发行绿色债券能够降低其经营风险。\nH2:企业发行绿色债券通过吸引长期机构投资者持股,\n",
    "2026年第 10期\n绿色债券的经营风险缓释效应研究\n57\n强化风险分担,进而降低经营风险。\n三、研究设计\n本文选取 2015—2021年中国沪深 A股上市公司作为初始研究样本,"
    "采用多期双重差分模型,控制公司和年份固定效应,标准误在公司层面聚类。\n" + "设计的文字。" * 200,
    "四、实证结果分析\n以处理组公司所在省份的绿色金融改革创新试验区设立作为工具变量。安慰剂检验随机抽取 500次。\n" + "结果的文字。" * 100 + "\n参考文献\n王某,2020,《某文》。",
]


def pages():
    return [fulltext.tidy(page) for page in PAGES]


def answer(**changes):
    base = {
        "id": ITEM["id"], "title": ITEM["title"],
        "question_zh": "绿色债券发行是否以及如何降低企业经营风险", "question_en": "Does issuing green bonds lower a firm's operating risk, and how?",
        "object_zh": "中国沪深 A 股上市公司,2015—2021 年", "object_en": "Chinese A-share listed firms, 2015–2021",
        "theories": [{"name_zh": "信号传递理论", "name_en": "Signalling theory",
                      "use_zh": "发行绿色债券传递企业重视环境责任的信号,吸引长期投资者,形成风险分担", "use_en": "Issuing a green bond signals environmental commitment and draws long-term investors, who share risk"}],
        "model_zh": "", "model_en": "",
        "hypotheses": [{"label": "H1", "zh": "企业发行绿色债券能够降低其经营风险", "en": "Issuing green bonds lowers a firm's operating risk"},
                       {"label": "H2", "zh": "企业发行绿色债券通过吸引长期机构投资者持股,强化风险分担,进而降低经营风险",
                        "en": "Green bonds lower operating risk by drawing long-term institutional holders, who share risk"}],
        "contributions_zh": ["从风险分担与风险管理视角拓展了绿色债券经济后果的研究,已有文献多关注融资成本"],
        "contributions_en": ["Extends work on the consequences of green bonds to risk sharing and risk management; earlier work looks at financing costs"],
        "methods": [
            {"step": "baseline", "name_zh": "多期双重差分模型", "name_en": "Staggered difference-in-differences",
             "how_zh": "以经营风险对绿色债券发行回归,控制公司和年份固定效应,标准误在公司层面聚类", "how_en": "Operating risk on green bond issuance with firm and year fixed effects; errors clustered by firm"},
            {"step": "identification", "name_zh": "工具变量法", "name_en": "Instrumental variable",
             "how_zh": "以所在省份设立绿色金融改革创新试验区作为工具变量", "how_en": "The province's green finance pilot zone is the instrument"},
            {"step": "robustness", "name_zh": "安慰剂检验", "name_en": "Placebo test", "how_zh": "随机抽取处理组 500 次", "how_en": "Treatment is assigned at random 500 times"},
        ],
    }
    base = copy.deepcopy(base)
    base.update(changes)
    return base


class Text(unittest.TestCase):
    def test_the_model_reads_the_paper_up_to_the_references(self):
        text = study.study_text(pages())
        self.assertIn("理论分析与研究假设", text)
        self.assertIn("安慰剂检验", text)
        self.assertNotIn("《某文》", text)
        self.assertTrue(text.startswith(fulltext.PAGE_MARK.format(n=1)))

    def test_instructions_ask_for_every_part(self):
        text = study.instructions()
        for key in ("question_zh", "object_zh", "theories", "model_zh", "hypotheses", "contributions_zh", "methods", *study.STEPS):
            self.assertIn(key, text)


class Checks(unittest.TestCase):
    def test_a_good_answer_is_kept_with_pages(self):
        out = study.validate(answer(), ITEM, pages())
        self.assertEqual(out["theories"][0]["page"], 1)
        self.assertNotIn("named", out["theories"][0])
        self.assertEqual([h["label"] for h in out["hypotheses"]], ["H1", "H2"], "H2 runs over a page break and is still the paper's sentence")
        self.assertEqual(out["hypotheses"][0]["page"], 1)
        self.assertEqual(out["hypotheses"][1]["zh"], "企业发行绿色债券通过吸引长期机构投资者持股，强化风险分担，进而降低经营风险", "commas as the journal prints them")
        self.assertEqual(study.chinese_marks("系数为 1.23,t 值 2.5(见表 2):显著,控制规模(Size)"), "系数为 1.23,t 值 2.5（见表 2）：显著，控制规模(Size)", "numbers and symbols keep their own marks")
        self.assertEqual([m["step"] for m in out["methods"]], ["baseline", "identification", "robustness"])
        self.assertNotIn("model_zh", out)

    def test_nothing_may_be_added_to_what_the_paper_says(self):
        first = answer()
        cases = {
            "title": answer(title="另一篇论文"),
            "theories: name not written": answer(theories=[dict(first["theories"][0], name_zh="委托代理理论")]),
            "not copied": answer(hypotheses=[{"label": "H1", "zh": "绿色债券的发行会让公司的风险水平出现明显的下降", "en": "x"}]),
            "label not written": answer(hypotheses=[dict(first["hypotheses"][0], label="H5")]),
            "numbers not written": answer(methods=[dict(first["methods"][2], how_zh="随机抽取处理组 1000 次")]),
            "step must be": answer(methods=[dict(first["methods"][0], step="main")]),
            "methods is empty": answer(methods=[]),
            "contributions_zh and contributions_en": answer(contributions_en=[]),
            "question_zh is not in the paper's words": answer(question_zh="加密货币的动量策略能否获得超额收益以及为什么"),
        }
        for why, raw in cases.items():
            with self.assertRaises(tag.TagError, msg=why) as caught:
                study.validate(raw, ITEM, pages())
            self.assertIn(why.split(":")[0].split()[0], str(caught.exception), why)

    def test_paragraphs_and_equations_are_kept_and_checked(self):
        how = "以经营风险对绿色债券发行回归:\n\n\n$$ Risk_{i,t} = \\beta_0 + \\beta_1 GB_{i,t} + \\mu_i + \\varphi_t $$\n\n其中 $\\mu_i$ 为公司固定效应,标准误在公司层面聚类"
        how_en = "Operating risk on issuance:\n\n$$ Risk_{i,t} = \\beta_0 + \\beta_1 GB_{i,t} + \\mu_i + \\varphi_t $$\n\nwhere $\\mu_i$ is the firm fixed effect; errors clustered by firm"
        first = answer()["methods"][0]
        out = study.validate(answer(methods=[dict(first, how_zh=how, how_en=how_en)]), ITEM, pages())
        kept = out["methods"][0]["how_zh"]
        self.assertEqual(kept.split("\n\n")[1], "$$ Risk_{i,t} = \\beta_0 + \\beta_1 GB_{i,t} + \\mu_i + \\varphi_t $$", "the equation as written, on a paragraph of its own")
        self.assertTrue(kept.startswith("以经营风险对绿色债券发行回归："))
        self.assertIn("为公司固定效应，标准误", kept)
        cases = {
            "a $ without its partner": dict(first, how_zh="系数 $\\beta_1 显著为负", how_en="The coefficient is negative"),
            "not a LaTeX equation": dict(first, how_zh="模型为 $\\frac{a}{b$", how_en="The model is $\\frac{a}{b$"),
            "same equations": dict(first, how_zh=how, how_en="Operating risk on issuance, with firm fixed effects"),
            "numbers not written": dict(first, how_zh="$$ y = 77 x $$", how_en="$$ y = 77 x $$"),
        }
        for why, method in cases.items():
            with self.assertRaises(tag.TagError, msg=why) as caught:
                study.validate(answer(methods=[method]), ITEM, pages())
            self.assertIn(why, str(caught.exception))

    def test_latex_written_with_single_backslashes_is_repaired(self):
        raw = '{"a": "$\\beta_1$ \\frac{1}{2} \\theta \\nu \\alpha \\\\gamma\\n\\nResult: \\"ok\\" \\u00e9"}'
        self.assertEqual(json.loads(study.fix_escapes(raw))["a"], "$\\beta_1$ \\frac{1}{2} \\theta \\nu \\alpha \\gamma\n\nResult: \"ok\" é")
        good = json.dumps({"a": "x \\beta_1 \n\n$$ \\nu $$"})
        self.assertEqual(study.fix_escapes(good), good)
        # A paragraph that begins with the symbol i or e is a line break, not \\ni or \\ne; those stay inside equations.
        begins = json.dumps({"a": "$$ i \\ne j \\ni k $$\n\ni is a fund\n\ne is a process"})
        self.assertEqual(study.fix_escapes(begins), begins)

    def test_a_comma_between_numbers_is_punctuation(self):
        self.assertEqual(fulltext._numbers("降至 1.23,2012 年前;n=-3,-2,0,1;共 13,591 个"), ["1", "23", "2012", "3", "2", "0", "1", "13591"])


class Run(unittest.TestCase):
    def test_export_then_import_and_the_page_data(self):
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            (directory / "text").mkdir()
            (directory / "text" / "0001.txt").write_text("\f".join(PAGES), encoding="utf-8")
            (directory / "index.json").write_text(json.dumps({ITEM["id"]: "0001.txt"}), encoding="utf-8")
            item = copy.deepcopy(ITEM)
            store = {"items": [item]}
            texts = fulltext.load_texts(directory)
            self.assertEqual(study.export_batches([item], texts, directory, label="s1"), 1)
            batch = json.loads((directory / "batch_s1_001.json").read_text(encoding="utf-8"))
            self.assertIn("Layout", Path(batch["instructions_file"]).read_text(encoding="utf-8"))
            self.assertEqual(batch["papers"][0]["text_file"], str(directory / "study_0001.txt"))
            Path(batch["answer_file"]).write_text(json.dumps({"answers": [answer(methods=[])]}, ensure_ascii=False), encoding="utf-8")
            self.assertEqual(study.import_answers(store, texts, directory, "tester"), {"kept": 0, "rejected": 1, "unknown": 0})
            self.assertTrue(study.needs(item))
            study.export_batches([item], texts, directory, label="s2")
            again = json.loads((directory / "batch_s2_001.json").read_text(encoding="utf-8"))
            self.assertIn("methods is empty", again["papers"][0]["rejected_before"])
            Path(again["answer_file"]).write_text(json.dumps({"answers": [answer()]}, ensure_ascii=False), encoding="utf-8")
            self.assertEqual(study.import_answers(store, texts, directory, "tester"), {"kept": 1, "rejected": 0, "unknown": 0})
            # A paper answered as unusable has neither: fulltext.py leaves that answer alone too.
            (directory / "answer_s2_001.json").write_text(json.dumps({"answers": [{"id": ITEM["id"], "title": ITEM["title"], "unusable": "another study"}]}), encoding="utf-8")
            self.assertEqual(fulltext.import_answers(store, texts, directory, "tester"), {"kept": 0, "rejected": 0, "unknown": 0})
            self.assertNotIn("data_full", store["items"][0])
            self.assertEqual((item["study_full"]["v"], item["study_full"]["by"]), (study.VERSION, "tester"))
            self.assertEqual(json.loads((directory / "rejected_study.json").read_text(encoding="utf-8")), [])
        shown = site_data.study(item)
        self.assertEqual(set(shown), {"question_zh", "question_en", "object_zh", "object_en", "theories", "hypotheses", "contributions_zh", "contributions_en", "methods"})
        self.assertIsNone(site_data.study(ITEM))
        self.assertEqual(study.VERSION, site_data.STUDY_VERSION)


OVERSEAS = {"id": "doi:10.1/x", "src": "jfe", "keep": True, "date": "2026-11-17", "title": "Green bonds and firm risk", "url": "https://doi.org/10.1/x",
            "authors": ["A. Author"], "zh": "概括", "en": "Summary.", "abstract": "Using 1,234 bonds we find that risk falls by 9%."}
OVERSEAS_PAGES = [
    "Green bonds and firm risk\nA. Author\nOctober 2, 2024\nWe ask whether issuing green bonds lowers a firm's operating risk. "
    "Our contribution is to show that signalling draws long-term investors, who share risk with the firm.\n" + "Words of the introduction. " * 200
    + "Signalling theory says that issuing a green bond signals commitment and draws investors.\nHypothesis 1. Issuing green bonds lowers the operat-\ning risk of the firm.\n",
    "3. Data and Sample\nWe use 1,180 bonds issued by U.S. firms from January 2015 to 2021 with total value of $2.5 billion, obtained from Refinitiv SDC Platinum.\n"
    "Operating risk is the standard deviation of ROA over five years. We control for firm age and leverage.\nThe regression has firm and year fixed effects, with errors clustered by firm.\n",
]


def overseas_answer(**changes):
    return {"id": OVERSEAS["id"], "title": OVERSEAS["title"],
            "question_zh": "发行绿色债券是否降低企业的经营风险", "question_en": "Whether issuing green bonds lowers a firm's operating risk",
            "object_zh": "美国企业发行的债券", "object_en": "Bonds issued by U.S. firms",
            "theories": [{"name_zh": "信号理论", "name_en": "Signalling theory", "use_zh": "发行绿色债券传递承诺信号", "use_en": "Issuing a green bond signals commitment"}],
            "model_zh": "", "model_en": "", "contributions_zh": [], "contributions_en": [],
            "hypotheses": [{"label": "Hypothesis 1", "zh": "发行绿色债券降低企业的经营风险", "en": "Issuing green bonds lowers the operating risk of the firm"}],
            "methods": [{"step": "baseline", "name_zh": "固定效应回归", "name_en": "Fixed-effects regression", "how_zh": "样本为 1,180 只债券，总额 25 亿美元，2015年1月起",
                         "how_en": "1,180 bonds worth $2.5 billion, from January 2015"}],
            "version": {"kind": "working", "dated": "October 2, 2024"}, "differs_zh": "期刊摘要写 1,234 只债券，本版为 1,180 只", "differs_en": "The abstract has 1,234 bonds, this version 1,180", **changes}


class Overseas(unittest.TestCase):
    def test_an_english_paper_is_checked_against_its_own_words(self):
        got = study.validate(overseas_answer(), OVERSEAS, OVERSEAS_PAGES)
        self.assertEqual(got["version"], {"kind": "working", "dated": "October 2, 2024"})
        self.assertIn("1,234", got["differs_zh"])
        self.assertEqual((got["theories"][0].get("named"), got["hypotheses"][0]["page"]), (None, 1))

    def test_a_version_no_published_abstract_was_there_for(self):
        bare = {**OVERSEAS, "abstract": "", "abstract_zh": ""}
        alone = study.validate(overseas_answer(differs_zh="", differs_en=""), bare, OVERSEAS_PAGES)
        self.assertEqual(alone["version"], {"kind": "working", "dated": "October 2, 2024", "uncompared": True})
        brought = study.validate(overseas_answer(published_abstract="We study 1,234 bonds."), bare, OVERSEAS_PAGES)
        self.assertNotIn("uncompared", brought["version"])
        self.assertNotIn("published_abstract", brought)
        with self.assertRaisesRegex(tag.TagError, "1234"):
            study.validate(overseas_answer(), bare, OVERSEAS_PAGES)
        final = study.validate(overseas_answer(version={"kind": "published"}, differs_zh="", differs_en=""), bare, OVERSEAS_PAGES)
        self.assertEqual(final["version"], {"kind": "published"})

    def test_what_the_paper_does_not_say_is_rejected(self):
        wrong = {"theories": [{"name_zh": "委托代理理论", "name_en": "Agency theory of corporate boards", "use_zh": "甲", "use_en": "A"}],
                 "hypotheses": [{"label": "Hypothesis 1", "zh": "甲", "en": "Banks lend more to polluting companies after a merger"}],
                 "question_en": "How do central banks set interest rates during currency crises", "version": {"kind": "working", "dated": "May 2019"},
                 "differs_en": "", "unusable": "another paper"}
        for key, value in wrong.items():
            with self.subTest(key), self.assertRaises(tag.TagError):
                study.validate(overseas_answer(**{key: value}), OVERSEAS, OVERSEAS_PAGES)

    def test_the_data_of_an_english_paper(self):
        raw = {"id": OVERSEAS["id"], "title": OVERSEAS["title"], "sample_zh": "1,180 只债券", "sample_en": "1,180 bonds", "period_zh": "2015年1月—2021年", "period_en": "January 2015 – 2021",
               "variables": [{"role": "dependent", "name_zh": "经营风险", "name_en": "Operating risk", "symbol": "", "measure_zh": "ROA 五年标准差", "measure_en": "standard deviation of ROA over five years"}],
               "controls": [{"name_zh": "企业年龄", "name_en": "firm age", "symbol": ""}], "sources": [{"name": "Refinitiv SDC Platinum", "provides_zh": "债券", "provides_en": "bonds"}],
               "quote": "Operating risk is the standard deviation of ROA over five years."}
        got = fulltext.validate(raw, OVERSEAS, OVERSEAS_PAGES)
        self.assertEqual((got["variables"][0]["page"], got["variables"][0].get("named"), got["page"]), (2, None, 2))
        for changes in ({"controls": [{"name_zh": "年龄", "name_en": "board gender", "symbol": ""}]}, {"sources": [{"name": "Compustat"}]}):
            with self.assertRaises(tag.TagError):
                fulltext.validate({**raw, **changes}, OVERSEAS, OVERSEAS_PAGES)

    def test_a_short_name_is_found_as_a_word_with_its_marks(self):
        paper = fulltext._Paper(["Forecasts are from I/B/E/S. The average firm spends on R&D."], english=True)
        self.assertEqual([paper.has(name) for name in ("I/B/E/S", "R&D", "age")], [True, True, False])

    def test_a_name_cut_by_the_end_of_a_page(self):
        paper = fulltext._Paper(["The index comes from the Federal Housing Finance\n12 Urban Institute (2021).\n9",
                                 "Agency and the unemployment data comes from the BLS."], english=True)
        self.assertTrue(paper.has("Federal Housing Finance Agency"))
        self.assertFalse(paper.has("Federal Housing Finance Board"))
        paper = fulltext._Paper(["GDP growth is deducted from OECD\n5\n6", "Stats for the period from 1947."], english=True)
        self.assertTrue(paper.has("OECD Stats"))

    def test_a_footnote_number_run_into_a_count(self):
        paper = fulltext._Paper(["with 5000-19,999, or at least 20,00036 employees"], english=True)
        self.assertLessEqual({"5000", "19999", "20000"}, paper.numbers)

    def test_a_square_run_into_its_base(self):
        first = answer()["methods"][0]
        shown = [dict(first, how_zh=t, how_en=t) for t in ("$$ s = 0.097^2 $$", "$$ s = 0.098^2 $$")]
        text = [*pages(), "a variance of the shocks of 0.0972 ."]
        study.validate(answer(methods=[shown[0]]), ITEM, text)
        with self.assertRaisesRegex(tag.TagError, "numbers not written"):
            study.validate(answer(methods=[shown[1]]), ITEM, text)

    def test_joined_letters_the_font_turned_into_signs(self):
        paper = fulltext._Paper(["The dual-class tender-o¤er premium has a signi…cant coe¢ cient.",
                                 "Average Jump Di\x1berentials"], english=True)
        for name in ("dual-class tender-offer premium", "significant coefficient", "Jump Differentials"):
            self.assertTrue(paper.has(name), name)

    def test_a_count_set_as_a_formula(self):
        paper = fulltext._Paper(["We use N = 1, 380, 334 observations of 9 banks and 58 ,335 reviews."], english=True)
        self.assertIn("1380334", paper.numbers)
        self.assertIn("58335", paper.numbers)
        self.assertNotIn("380334", paper.numbers)

    def test_an_amount_in_short_units(self):
        paper = fulltext._Paper(["The gilt repo market is £900bn a day; large firms have a turnover of 9 mil."], english=True)
        self.assertLessEqual({"9000", "900"}, paper.numbers)  # 9000 亿英镑，900 万

    def test_an_english_paper_keeps_its_line_breaks(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "a.txt"
            path.write_text("sold in 2015\n2016 firms")
            self.assertIn("2015\n2016", fulltext.read_pages(path)[0])


if __name__ == "__main__":
    unittest.main()
