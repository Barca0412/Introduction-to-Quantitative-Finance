from scripts.cs_papers import describe, fetch

ALLOWED = {"task_types": ["forecasting", "decision"], "methods": ["llm", "rl"]}
PAPER = {"id": "doi:x", "title": "Trading with 3 agents", "abstract": "We gain 12.5% over 1,200 baselines.", "need": "full"}


def answer(**kw):
    a = {"id": "doi:x", "tz": "用三个智能体做交易", "tl": "提出多智能体交易框架，在1200个基线上收益提升12.5%，并分析了三个智能体的分工。", "tt": ["decision"], "m": ["rl"]}
    a.update(kw)
    return a


def test_good_answer_passes():
    assert describe.check(answer(), PAPER, ALLOWED) == []


def test_english_title_is_rejected():
    assert "tz has no Chinese" in describe.check(answer(tz="Trading with 3 agents"), PAPER, ALLOWED)


def test_invented_number_is_rejected():
    problems = describe.check(answer(tl="提出多智能体交易框架，在实验中收益提升到了百分之九十，即90%，远超所有基线方法。"), PAPER, ALLOWED)
    assert any("numbers not in the abstract: 90" in p for p in problems)


def test_tags_must_be_in_taxonomy():
    problems = describe.check(answer(tt=["pricing"], m=[]), PAPER, ALLOWED)
    assert "bad tt" in problems and "bad m" in problems


def test_title_only_paper_needs_only_chinese_title():
    p = dict(PAPER, need="tz", abstract="")
    assert describe.check({"id": "doi:x", "tz": "用三个智能体做交易"}, p, ALLOWED) == []


def test_talking_about_missing_abstract_is_rejected():
    assert "tl talks about the abstract" in describe.check(answer(tl="仅据标题推断，本文提出多智能体交易框架，在1200个基线上提升12.5%。"), PAPER, ALLOWED)


def test_norm_and_inverted_index():
    assert fetch.norm("AlphaLeak: What `Blind' LLM") == fetch.norm("alphaleak what blind llm")
    assert fetch.inverted({"b": [1], "a": [0], "c": [2]}) == "a b c"


def test_award_match_exact_and_fuzzy():
    from scripts.cs_papers import awards
    pool = [({"kind": "cs", "id": "a"}, "FraudGT: A Simple, Effective, and Efficient Graph Transformer", ["Junhong Lin", "Julian Shun"], 2024),
            ({"kind": "cs", "id": "b"}, "Another Paper", ["X Y"], 2024)]
    assert awards.match({"title": "FraudGT: a simple, effective and efficient graph transformer", "authors": [], "year": 2024}, pool)[0]["id"] == "a"
    fuzzy = {"title": "FraudGT A Simple Effective and Efficient Graph Transformers", "authors": ["Junhong Lin"], "year": 2024}
    assert awards.match(fuzzy, pool) is None or awards.match(fuzzy, pool)[0]["id"] == "a"
    assert awards.match({"title": "Unrelated", "authors": ["Q"], "year": 2024}, pool) is None


def test_citation_line_is_not_an_abstract():
    assert not describe.usable("Rania Elbadry, Sarfraz Ahmad. Proceedings of the 64th Annual Meeting of the Association for Computational Linguistics (Volume 1: Long Papers). 2026. Pages 100-120. Association for Computational Linguistics.")
    assert describe.usable("We study how large language models forecast earnings. " * 5)


def test_unit_conversions_are_not_invented():
    src = "Trained on only 143M tokens, a 4B model, 94,402 blocks and about 9.4 million transactions; twelve models."
    assert describe.invented("用1.43亿词元训练40亿参数模型，94402个区块、约940万笔交易，12个模型", src) == set()
    assert describe.invented("提升了37%", src) == {"37"}


def test_chinese_titles_do_not_all_match():
    from scripts.cs_papers import awards
    pool = [({"kind": "journal", "id": "a"}, "货币政策与银行信贷", [], None), ({"kind": "journal", "id": "b"}, "数字金融与家庭消费", [], None)]
    assert awards.match({"title": "数字金融与家庭消费", "authors": [], "year": 2025}, pool)[0]["id"] == "b"
    assert awards.match({"title": "地方政府债务", "authors": [], "year": 2025}, pool) is None


def test_release_stage_and_restore_round_trip(tmp_path):
    from scripts.cs_papers import release
    src = tmp_path / "src"
    (src / "awards-raw").mkdir(parents=True)
    (src / "site.json").write_text('{"papers": {}}', encoding="utf-8")
    (src / "awards-raw" / "cs-a.json").write_text('[{"t": "x"}]', encoding="utf-8")
    staged = release.stage(src, tmp_path / "up")
    names = {p.name: p for p in staged}
    assert {"cs-papers-site.json", "cs-papers-awards-raw.json"} <= set(names)
    out = tmp_path / "out"
    got = release.restore(directory=out, get=lambda url: names[url.rsplit("/", 1)[1]].read_bytes() if url.rsplit("/", 1)[1] in names else None)
    assert got["site.json"] and got["awards-raw.json"] and not got["sources.json"]
    assert (out / "awards-raw" / "cs-a.json").exists()
