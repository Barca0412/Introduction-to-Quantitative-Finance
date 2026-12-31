from scripts.journals import recognition as r


def test_grants_on_a_jryj_page_one_entry_per_number_with_the_level():
    note = "*本文感谢国家自然科学基金面上项目(72673141)、四川省社科“平安四川”专项(成渝地区双城经济圈经济安全一体化体系构建研究)、国家社科基金重大项目(25&ZD117、26ZDA044)的资助。"
    got = [(g.get("funder"), g.get("level_zh"), g["code"]) for g in r.parse_grants(note)]
    assert got == [("nsfc", "面上项目", "72673141"), (None, None, ""), ("nssfc", "重大项目", "25&ZD117"), ("nssfc", "重大项目", "26ZDA044")]


def test_grants_in_a_first_page_footnote_with_spaces_from_the_pdf():
    text = "摘要……\n基金项目: 国家自然科学基金资助重大项目( 72595870) ; 国家社会科学基金资助重大项目 ( 22ZDA051) .\n作者简介: 某某"
    note = r.grant_note(text)
    assert note.startswith("基金项目") and "作者简介" not in note
    assert [(g["funder"], g["code"]) for g in r.parse_grants(note)] == [("nsfc", "72595870"), ("nssfc", "22ZDA051")]


def test_a_grant_without_a_number_is_kept_by_its_name():
    grants = r.parse_grants("基金项目: 国家自然科学基金资助项目(72503262); 中央财经大学中央高校基本科研业务费资助项目.")
    assert [(g["funder"], g["code"]) for g in grants] == [("nsfc", "72503262"), ("central-univ", "")]


def test_the_snippet_skips_a_repository_cover_and_keeps_the_thanks():
    cover = "EconStor\nStandard-Nutzungsbedingungen:\nTerms of use: you may not copy this.\n"
    title = "A Paper\n\nAbstract\nWe study things.\n\nWe thank seminar participants at MIT and the 2025 WFA Annual Meeting.\n"
    got = r.snippet(cover + "\f" + title + "\fBody text about a conference on page 3.")
    assert "Terms of use" not in got and "2025 WFA" in got


def test_check_keeps_what_the_sentence_bears_out_and_refuses_the_rest():
    source = "We thank seminar participants at MIT, the 2025 WFA Annual Meeting and the NBER Summer Institute. We acknowledge support from the Swiss National Science Foundation (project #100018_189152)."
    answer = {
        "funding": [{"name": "Swiss National Science Foundation", "code": "100018_189152",
                     "quote": "We acknowledge support from the Swiss National Science Foundation (project #100018_189152)."},
                    {"name": "Swiss National Science Foundation", "code": "999",
                     "quote": "We acknowledge support from the Swiss National Science Foundation (project #100018_189152)."}],
        "talks": [{"event": "2025 WFA Annual Meeting", "year": "2025", "kind": "conference", "quote": source.split(". ")[0]},
                  {"event": "NBER Summer Institute", "kind": "conference", "quote": source.split(". ")[0]},
                  {"event": "MIT", "kind": "seminar", "quote": "We thank seminar participants at MIT"},
                  {"event": "AFA", "kind": "conference", "quote": "We thank participants at the AFA meeting"}],
    }
    kept, refused = r.check(answer, source)
    assert [f["code"] for f in kept["funding"]] == ["100018_189152"] and kept["funding"][0]["funder"] == "snsf"
    assert [t.get("venue") for t in kept["talks"]] == ["wfa", "nber-si", None]
    assert sorted(x["why"] for x in refused) == ["the name or number is not in the sentence", "the sentence is not in the paper"]


def test_venue_names():
    assert r.venue_of("NBER Monetary Economics Spring Meeting 2024")["venue"] == "nber"
    assert r.venue_of("Stanford SITE")["venue"] == "site"
    assert r.venue_of("2021 Asian Meeting of Econometric Society")["venue"] == "es"
    assert r.venue_of("UNC CREDA") == {}
    assert r.funder_of("National Natural Science Foundation of China")["funder"] == "nsfc"
    assert r.funder_of("National Science Foundation")["funder"] == "nsf"


def test_a_meeting_beyond_the_quoted_part_of_a_long_list_is_kept_with_the_passage_around_it():
    source = "We thank conference and seminar participants at the NBER Behavioral Finance Meeting, AFA, SFS Cavalcade North America, City University of Hong Kong and National University of Singapore."
    kept, refused = r.check({"talks": [{"event": "National University of Singapore", "kind": "seminar",
                                        "quote": "conference and seminar participants at the NBER Behavioral Finance Meeting, AFA"}]}, source)
    assert not refused and "National University of Singapore" in kept["talks"][0]["quote"]
    far = "We thank participants at the AFA. " + "x " * 2000 + "Funding from the Ford Foundation."
    _, refused = r.check({"talks": [{"event": "Ford Foundation", "kind": "seminar", "quote": "We thank participants at the AFA."}]}, far)
    assert refused


def test_grant_notes_with_numbers_after_a_word_titles_in_quotes_and_a_second_grant_of_the_same_fund():
    g = r.parse_grants("*本文感谢国家社会科学基金一般项目“金融高质量发展背景下影子银行转型效果评估”(编号:24BJL054)、国家自然科学基金重点项目(72333001)和面上项目(72273001)的资助。")
    assert [(x["name"], x["code"], x.get("level_zh")) for x in g] == [
        ("国家社会科学基金一般项目", "24BJL054", "一般项目"), ("国家自然科学基金重点项目", "72333001", "重点项目"), ("国家自然科学基金面上项目", "72273001", "面上项目")]


def test_thanks_that_are_not_grants_are_left_out():
    assert r.parse_grants("*本文感谢牛霖琳以及2022年金融风险国际研讨会参会人提供的有益评论与建议。") == []


def test_a_note_that_starts_with_the_authors_thanks_and_has_spaced_characters():
    note = r.grant_note("电子信箱:a@b.cn。\n作 者 感 谢 国 家 自 然 科 学 基 金 青 年 项 目(72302224)、山东省自然科学基金青年项目\n\n(ZR2024QG094)的资助,感谢匿名评审专家的宝贵意见。" + "正文" * 400)
    assert [(g["name"], g["code"]) for g in r.parse_grants(note)] == [("国家自然科学基金青年项目", "72302224"), ("山东省自然科学基金青年项目", "ZR2024QG094")]


def test_crossref_grants_one_per_award_and_named_funders():
    g = r.crossref_entry({"funder": [{"name": "National Natural Science Foundation of China", "award": ["72373001", "72373001", "72173002"]}, {"name": "Swiss National Science Foundation", "award": []}, {"name": " "}, {"name": "Community Foundation of Randolph County", "award": ["EFT 2022"]}]})
    assert [(x["name"], x["code"], x.get("funder")) for x in g] == [
        ("National Natural Science Foundation of China", "72373001", "nsfc"), ("National Natural Science Foundation of China", "72173002", "nsfc"), ("Swiss National Science Foundation", "", "snsf")]
    assert g[0]["quote"] == "Crossref: National Natural Science Foundation of China (72373001)"
