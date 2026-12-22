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
            self.assertEqual((item["study_full"]["v"], item["study_full"]["by"]), (study.VERSION, "tester"))
            self.assertEqual(json.loads((directory / "rejected_study.json").read_text(encoding="utf-8")), [])
        shown = site_data.study(item)
        self.assertEqual(set(shown), {"question_zh", "question_en", "object_zh", "object_en", "theories", "hypotheses", "contributions_zh", "contributions_en", "methods"})
        self.assertIsNone(site_data.study(ITEM))
        self.assertEqual(study.VERSION, site_data.STUDY_VERSION)


if __name__ == "__main__":
    unittest.main()
