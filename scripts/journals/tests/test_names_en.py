"""Authors and institutions of the Chinese journals in English (names_en.py)."""

import unittest

import yaml

from scripts.journals import names_en as n


class Names(unittest.TestCase):
    def test_pinyin_given_name_first(self):
        self.assertEqual(n.name_en("曾爱民"), "Aimin Zeng")
        self.assertEqual(n.name_en("欧阳芳芳"), "Fangfang Ouyang")
        self.assertEqual(n.name_en("王耀璟"), "Yaojing Wang")
        self.assertEqual(n.name_en("Fuwei Jiang"), "Fuwei Jiang")

    def test_names_pinyin_does_not_give(self):
        self.assertEqual(n.name_en("雷吉斯·马罗唐"), "Régis Marodon")
        self.assertEqual(n.name_en("黄健峤"), "Jianqiao Huang")
        self.assertEqual(n.name_en("简苏尔·居来提"), "Jiansuer Julaiti")

    def test_a_paper_writes_an_author_as_the_author_s_page_does(self):
        paper = {"authors": ["刘晓蕾", "曾爱民"]}
        self.assertEqual(n.paper_en(paper, {1: "Amy Zeng"}), ["Laura Xiaolei Liu", "Amy Zeng"])
        self.assertEqual(n.paper_en({"authors": ["Ann Lee"]}, {}), [])


class Institutions(unittest.TestCase):
    def check(self, zh, en):
        self.assertEqual(n.org_en(zh), en)

    def test_school_and_university(self):
        self.check("浙江工商大学会计学院", "School of Accounting, Zhejiang Gongshang University")
        self.check("上海财经大学会计学院。", "School of Accounting, Shanghai University of Finance and Economics")
        self.check("清华大学五道口金融学院", "PBC School of Finance, Tsinghua University")
        self.check("中国社会科学院大学经济学院", "School of Economics, University of Chinese Academy of Social Sciences")

    def test_a_school_s_own_name_comes_before_the_usual_one(self):
        self.check("中央财经大学会计学院", "School of Accountancy, Central University of Finance and Economics")
        self.check("北京大学汇丰商学院", "Peking University HSBC Business School")

    def test_several_schools_and_several_institutions(self):
        self.check("厦门大学经济学院/王亚南经济研究院", "School of Economics / Wang Yanan Institute for Studies in Economics, Xiamen University")
        self.check("西南财经大学金融学院/中国农业银行成都分行",
                   "School of Finance, Southwestern University of Finance and Economics; Chengdu Branch, Agricultural Bank of China")
        self.check("厦门大学经济学院金融系与王亚南经济研究院",
                   "Department of Finance, School of Economics / Wang Yanan Institute for Studies in Economics, Xiamen University")

    def test_brackets_mail_and_country(self):
        self.check("香港中文大学(深圳)经管学院", "School of Management and Economics, Chinese University of Hong Kong, Shenzhen")
        self.check("英国利兹大学商学院", "Business School, University of Leeds")
        self.assertNotIn("@", n.org_en("杭州汉骑信息技术有限公司,a@163.com（某某）。"))

    def test_unknown_parts_are_left_out_and_listed(self):
        self.check("厦门大学某某新学院", "Xiamen University")
        self.check("某某从未见过的机构", "")
        lacking = n.missing([{"authors": ["曾爱民"], "orgs": ["厦门大学某某新学院", "某某从未见过的机构", ""]}])
        self.assertEqual(lacking, {"names": [], "orgs": ["厦门大学/某某新学院", "某某从未见过的机构"]})

    def test_the_tables_hold_no_chinese_in_the_english(self):
        raw = yaml.safe_load(n.ORGS_FILE.read_text(encoding="utf-8"))
        for part in ("institutions", "units", "units_at", "whole"):
            for zh, en in raw[part].items():
                self.assertTrue(n.is_chinese(zh), zh)
                self.assertFalse(n.is_chinese(en) or not en.strip() or en != en.strip(), en)


if __name__ == "__main__":
    unittest.main()
