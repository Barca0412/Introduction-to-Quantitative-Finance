"""python3 -m unittest scripts.journals.tests.test_authors -v"""

import json
import tempfile
import unittest
from datetime import date
from pathlib import Path

from scripts.journals import authors, release, site_data

JRYJ = {"id": "jryj", "name": "金融研究", "name_en": "Journal of Financial Research (China)", "group": "domestic", "kind": "magtech"}
CIE = dict(JRYJ, id="cie", name="中国工业经济")
JBF = {"id": "jbf", "name": "Journal of Banking & Finance", "name_en": "Journal of Banking & Finance", "group": "overseas", "kind": "crossref"}
JOURNALS = [JRYJ, CIE, JBF]
NAMES = {"厦门大学": ["Xiamen University"], "中央财经大学": ["Central University of Finance and Economics"]}


def paper(n, day, names, orgs=None, src="jryj"):
    return {"id": f"url:http://x/{n}", "p": f"{src}-{n}", "src": src, "date": day, "title": f"论文{n}", "authors": names,
            **({"orgs": orgs} if orgs else {})}


def build(papers, notes=None, least=3):
    return authors.build(papers, JOURNALS, notes or {}, NAMES, least)


def page_of(data, name):
    return [p for p in data["people"] if p["name"] == name]


def note(**fields):
    base = {"orgs": {}, "same": [], "different": []}
    base.update(fields)
    return base


class Institutions(unittest.TestCase):
    def test_school_and_centre_are_one_university(self):
        self.assertEqual(authors.institutions("西南财经大学金融学院"), ["西南财经大学"])
        self.assertEqual(authors.institutions("西南财经大学中国金融研究院/中国保险发展研究中心"), ["西南财经大学"])
        self.assertEqual(authors.institutions("厦门大学宏观经济研究中心/经济学院/王亚南经济研究院"), ["厦门大学"])
        self.assertEqual(authors.institutions("上海财经大学公共经济与管理学院。"), ["上海财经大学"])

    def test_a_second_organisation_is_kept_and_a_campus_is_its_own(self):
        self.assertEqual(authors.institutions("西南财经大学金融学院/中国农业银行成都分行"), ["西南财经大学", "中国农业银行"])
        self.assertEqual(authors.institutions("香港中文大学(深圳)经管学院"), ["香港中文大学（深圳）"])
        self.assertEqual(authors.institutions("香港中文大学(深圳)经管学院"), authors.institutions("香港中文大学（深圳）经济管理学院"))
        self.assertNotEqual(authors.institutions("中国社会科学院金融研究所"), authors.institutions("中国社会科学院大学商学院"))

    def test_other_organisations_and_nothing(self):
        self.assertEqual(authors.institutions("中国人民银行征信中心"), ["中国人民银行"])
        self.assertEqual(authors.institutions("英国杜伦大学"), ["杜伦大学"])
        self.assertEqual(authors.institutions("北京师范大学经济与工商管理学院;讲师"), ["北京师范大学"])
        self.assertEqual(authors.institutions(""), [])


class Pinyin(unittest.TestCase):
    def test_family_name_readings(self):
        self.assertEqual(authors.pinyin_name("姜富伟"), ("jiang", "fuwei"))
        self.assertEqual(authors.pinyin_name("曾乐"), ("zeng", "le"))
        self.assertEqual(authors.pinyin_name("欧阳明"), ("ouyang", "ming"))
        self.assertIn(("lyu", "xiaoyi"), authors.name_keys("吕小艺"))
        self.assertIn(("lu", "xiaoyi"), authors.name_keys("吕小艺"))
        self.assertEqual(authors.name_keys("JerryCao"), set())

    def test_latin_names_as_the_journals_print_them(self):
        self.assertEqual(authors.latin_key("FUWEI JIANG"), ("jiang", "fuwei"))
        self.assertEqual(authors.latin_key("Xintong (Eunice) Zhan"), ("zhan", "xintong"))
        self.assertEqual(authors.latin_key("Guo-Fu Zhou"), ("zhou", "guofu"))
        self.assertEqual(authors.latin_key("C Wei Li"), ("li", "wei"))
        self.assertIsNone(authors.latin_key("Plato"))

    def test_the_id_depends_on_the_name_alone(self):
        self.assertRegex(authors.page_id("姜富伟"), r"^jiang-fuwei-[0-9a-f]{6}$")
        self.assertNotEqual(authors.page_id("姜富伟"), authors.page_id("江富伟"))     # same pinyin, another name
        self.assertRegex(authors.page_id("姜龥伟"), r"^au-[0-9a-f]{8}$")           # a character the table does not know
        self.assertRegex(authors.page_id("Jerry Cao"), r"^jerry-cao-[0-9a-f]{6}$")


class OnePerson(unittest.TestCase):
    def test_same_university_makes_one_person_with_a_page_at_three(self):
        papers = [paper(1, "2024-01-25", ["张三", "甲"], ["西南财经大学金融学院", ""]),
                  paper(2, "2025-01-25", ["乙", "张三"], ["", "西南财经大学中国金融研究院"])]
        data, _ = build(papers)
        self.assertEqual(data["people"], [])                                   # two papers: no page yet
        papers.append(paper(3, "2026-01-25", ["张三"], ["西南财经大学金融学院。"]))
        data, report = build(papers)
        (person,) = page_of(data, "张三")
        self.assertEqual(person["id"], authors.page_id("张三"))
        self.assertEqual(person["papers"], [["jryj-3", 0], ["jryj-2", 1], ["jryj-1", 0]])   # newest first, with the author's place
        self.assertEqual([o["n"] for o in person["orgs"]], ["西南财经大学"])
        self.assertEqual(person["orgs"][0], {"n": "西南财经大学", "o": "西南财经大学金融学院",
                          "oe": "School of Finance, Southwestern University of Finance and Economics", "a": "2024-01-25", "b": "2026-01-25"})
        self.assertEqual(report["unsure"], [])

    def test_same_name_at_two_universities_without_a_shared_coauthor_is_two_people(self):
        papers = [paper(1, "2024-01-25", ["何青", "甲"], ["中国人民大学财政金融学院", ""]),
                  paper(2, "2025-01-25", ["何青", "乙"], ["南开大学金融学院", ""]),
                  paper(3, "2026-01-25", ["何青", "丙"], ["中国人民大学财政金融学院", ""])]
        data, report = build(papers)
        self.assertEqual(data["people"], [])                                   # neither 何青 has three papers
        self.assertEqual([len(g["papers"]) for g in report["unsure"][0]["groups"]], [2, 1])

    def test_a_shared_coauthor_joins_two_universities(self):
        papers = [paper(1, "2024-01-25", ["毛捷", "柏金春"], ["对外经济贸易大学国际经济贸易学院", ""]),
                  paper(2, "2025-01-25", ["毛捷", "柏金春", "甲"], ["上海财经大学财税投资学院", "", ""]),
                  paper(3, "2026-01-25", ["毛捷", "乙"], ["上海财经大学财税投资学院", ""])]
        data, _ = build(papers)
        (person,) = page_of(data, "毛捷")
        self.assertEqual(len(person["papers"]), 3)
        self.assertEqual([o["n"] for o in person["orgs"]], ["上海财经大学", "对外经济贸易大学"])   # the latest first

    def test_a_paper_without_an_institution_joins_only_through_a_coauthor(self):
        papers = [paper(1, "2024-01-25", ["谭小芬", "朱菲菲"], ["北京航空航天大学经济管理学院", ""]),
                  paper(2, "2025-01-25", ["谭小芬", "甲"], ["北京航空航天大学经济管理学院", ""]),
                  paper(3, "2025-02-25", ["朱菲菲", "谭小芬"], None, "cie"),           # no institutions, a shared co-author
                  paper(4, "2025-03-25", ["王睿贤", "谭小芬"], None, "cie")]           # no institutions, nobody shared
        data, report = build(papers)
        (person,) = page_of(data, "谭小芬")
        self.assertEqual([p for p, _ in person["papers"]], ["cie-3", "jryj-2", "jryj-1"])
        self.assertEqual([len(g["papers"]) for g in report["unsure"][0]["groups"]], [3, 1])
        # Three papers none of which names an institution or shares a co-author: three unknowns, no page.
        loose = [paper(n, f"2024-0{n}-25", ["陆瑶", f"合作者{n}"], None, "cie") for n in (1, 2, 3)]
        self.assertEqual(build(loose)[0]["people"], [])

    def test_pages_are_the_people_with_enough_papers(self):
        papers = [paper(n, f"2024-0{n}-25", ["张三", "李四"], ["厦门大学经济学院", "厦门大学管理学院"]) for n in (1, 2, 3)]
        papers += [paper(n, f"2025-0{n}-25", ["王五"], ["北京大学经济学院"]) for n in (4, 5)]
        data, report = build(papers)
        self.assertEqual(sorted(p["name"] for p in data["people"]), ["张三", "李四"])
        self.assertEqual(report["pages"], len(data["people"]))
        self.assertEqual(len(build(papers, least=2)[0]["people"]), 3)
        # Co-authors who have a page are linked to it; the others are named only.
        zhang = page_of(data, "张三")[0]
        self.assertEqual(zhang["co"], [["李四", 3, authors.page_id("李四"), "Si Li"]])


class Stable(unittest.TestCase):
    BASE = [paper(1, "2024-01-25", ["张三", "甲"], ["厦门大学经济学院", ""]),
            paper(2, "2024-06-25", ["张三"], ["厦门大学经济学院"]),
            paper(3, "2025-01-25", ["张三", "乙"], ["厦门大学经济学院", ""])]

    def test_new_papers_do_not_move_the_id(self):
        before = page_of(build(self.BASE)[0], "张三")[0]
        more = self.BASE + [paper(4, "2026-12-25", ["丙", "张三"], ["", "厦门大学王亚南经济研究院"]),
                            paper(0, "2023-10-25", ["张三"], ["厦门大学经济学院"])]          # a newer paper and an older one
        after = page_of(build(list(reversed(more)))[0], "张三")[0]                          # and the store in another order
        self.assertEqual(after["id"], before["id"])
        self.assertEqual(len(after["papers"]), 5)

    def test_a_second_person_of_the_name_does_not_take_the_first_one_s_id(self):
        other = [paper(n, day, ["张三"], ["南开大学金融学院"]) for n, day in ((7, "2023-11-25"), (8, "2025-06-25"), (9, "2026-06-25"))]
        data, report = build(self.BASE + other)
        ids = {p["orgs"][0]["n"]: p["id"] for p in page_of(data, "张三")}
        # 厦门大学's 张三 had three papers first (2025-01); 南开大学's, though the earlier to publish, reached three in 2026.
        self.assertEqual(ids, {"厦门大学": authors.page_id("张三"), "南开大学": authors.page_id("张三") + "-2"})
        self.assertEqual(report["numbered"][0]["name"], "张三")


class Notes(unittest.TestCase):
    PAPERS = [paper(1, "2023-10-25", ["姜富伟", "甲"], ["中央财经大学金融学院", ""]),
              paper(2, "2024-09-25", ["姜富伟", "乙"], ["厦门大学经济学院/王亚南经济研究院", ""]),
              paper(3, "2025-12-25", ["姜富伟", "丙"], ["厦门大学宏观经济研究中心/经济学院", ""])]

    def test_same_joins_what_the_rules_keep_apart(self):
        self.assertEqual(build(self.PAPERS)[0]["people"], [])
        data, report = build(self.PAPERS, {"姜富伟": note(same=[["中央财经大学", "厦门大学"]])})
        self.assertEqual(len(page_of(data, "姜富伟")[0]["papers"]), 3)
        self.assertEqual(report["unsure"], [])

    def test_an_institution_given_for_a_paper_that_names_none(self):
        papers = self.PAPERS[1:] + [paper(4, "2026-01-25", ["丁", "姜富伟"], None, "cie")]
        self.assertEqual(build(papers)[0]["people"], [])
        data, _ = build(papers, {"姜富伟": note(orgs={"url:http://x/4": "厦门大学经济学院"})})
        self.assertEqual(len(page_of(data, "姜富伟")[0]["papers"]), 3)

    def test_different_keeps_apart_even_with_a_shared_coauthor(self):
        papers = [paper(1, "2024-01-25", ["刘冲", "王伟"], ["上海财经大学金融学院", ""]),
                  paper(2, "2025-01-25", ["刘冲", "王伟"], ["北京大学经济学院", ""]),      # another 刘冲, a co-author of the same name
                  paper(3, "2026-01-25", ["刘冲"], ["上海财经大学金融学院"])]
        self.assertEqual(len(page_of(build(papers)[0], "刘冲")[0]["papers"]), 3)          # by the rules alone: one person
        data, report = build(papers, {"刘冲": note(different=[[["上海财经大学"], ["北京大学"]]])})
        self.assertEqual(data["people"], [])
        self.assertEqual(report["unsure"], [])                                            # looked up and settled: not listed again

    def test_the_file_in_the_repository_reads(self):
        notes = authors.load_notes()
        self.assertIn("厦门大学", notes["姜富伟"]["same"][0])
        self.assertEqual(notes["何青"]["different"][0], [["中国人民大学"], ["南开大学"]])
        self.assertEqual(notes["龚六堂"]["orgs"], {"url:http://www.jryj.org.cn/CN/abstract/abstract1346.shtml": "武汉大学高级研究中心"})
        with tempfile.TemporaryDirectory() as tmp:
            self.assertEqual(authors.load_notes(Path(tmp) / "none.yaml"), {})


class Abroad(unittest.TestCase):
    HOME = [paper(n, f"2024-0{n}-25", ["姜富伟"], ["厦门大学经济学院"]) for n in (1, 2, 3)]

    def abroad(self, n, name, org):
        return {"id": f"doi:10.1/{n}", "p": f"jbf-{n}", "src": "jbf", "date": "2026-05-01", "title": f"Paper {n}", "authors": ["Jane Doe", name], "orgs": ["MIT", org]}

    def test_same_spelling_and_same_university_is_linked(self):
        data, report = build(self.HOME + [self.abroad(1, "Fuwei Jiang", "Xiamen University"), self.abroad(2, "FUWEI JIANG", "University of Florida / Xiamen University")])
        person = page_of(data, "姜富伟")[0]
        self.assertEqual(sorted(person["abroad"]), [["jbf-1", 1], ["jbf-2", 1]])
        self.assertEqual(person["en"], "Fuwei Jiang")
        self.assertEqual(person["orgs"][0]["e"], "Xiamen University")
        self.assertEqual(report["abroad_same_spelling"], [])

    def test_same_spelling_alone_is_reported_not_linked(self):
        data, report = build(self.HOME + [self.abroad(1, "Fuwei Jiang", "University of Florida"), self.abroad(2, "Fuwei Jiang", "")])
        person = page_of(data, "姜富伟")[0]
        self.assertNotIn("abroad", person)
        self.assertEqual(person["en"], "Fuwei Jiang")                                      # the name in pinyin
        self.assertEqual([p["p"] for p in report["abroad_same_spelling"][0]["papers"]], ["jbf-1", "jbf-2"])

    def test_overseas_papers_do_not_count_towards_a_page(self):
        papers = self.HOME[:2] + [self.abroad(1, "Fuwei Jiang", "Xiamen University")]
        self.assertEqual(build(papers)[0]["people"], [])


class Files(unittest.TestCase):
    def test_site_data_writes_and_release_carries_the_authors(self):
        store = {"items": [{"id": f"url:http://x/{n}", "src": "jryj", "title": f"论文{n}", "authors": ["张三"], "orgs": ["厦门大学经济学院"],
                            "date": f"2026-0{n}-25", "url": f"http://x/{n}", "doi": "", "keep": True, "zh": "概括", "en": "Summary"} for n in (1, 2, 3)]}
        site = site_data.build(store, [JRYJ], date(2026, 12, 1))
        shown = site_data.shown_papers(store, site)
        self.assertEqual({p["p"] for p in shown}, {it["p"] for it in site["items"]})
        data, _ = authors.build(shown, [JRYJ], {}, {})
        self.assertEqual({p for p, _ in data["people"][0]["papers"]}, {it["p"] for it in site["items"]})
        self.assertEqual(release.ASSETS["authors.json"], "journals-authors.json")
        self.assertIn("authors.json", release.SITE_ASSETS)
        self.assertNotIn("authors-report.json", release.SITE_ASSETS)
        json.dumps(data)


if __name__ == "__main__":
    unittest.main()
