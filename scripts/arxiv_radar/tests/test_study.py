"""Tests for fulltext.py (HTML parsing, polite fetching) and study.py (the checks on an answer)."""

import copy
import unittest

from scripts.arxiv_radar import fulltext, study

HTML = r"""<html><body><article class="ltx_document">
<h1 class="ltx_title ltx_title_document">AlphaNet: Ranking Stocks with Attention</h1>
<div class="ltx_abstract"><h6 class="ltx_title ltx_title_abstract">Abstract</h6>
<p class="ltx_p">We rank CSI 300 stocks with an attention model.</p></div>
<section class="ltx_section" id="S3"><h2 class="ltx_title ltx_title_section"><span class="ltx_tag ltx_tag_section">3 </span>Method</h2>
<div class="ltx_para"><p class="ltx_p">The score is
<math alttext="s_{i,t}=W h_{i,t}" class="ltx_Math" display="inline"><annotation encoding="application/x-tex">s_{i,t}=W h_{i,t}</annotation></math>.</p></div>
<table class="ltx_equation ltx_eqn_table" id="S3.E1"><tr><td><span class="ltx_tag ltx_tag_equation">(1)</span></td>
<td><math alttext="\mathcal{L}=-\sum_{i}\log p_{i}" display="block"><annotation encoding="application/x-tex">\mathcal{L}=-\sum_{i}\log p_{i}.</annotation></math></td></tr></table>
</section>
<section class="ltx_section" id="S4"><h2 class="ltx_title ltx_title_section"><span class="ltx_tag ltx_tag_section">4 </span>Experiments</h2>
<section class="ltx_subsection"><h3 class="ltx_title ltx_title_subsection"><span class="ltx_tag ltx_tag_subsection">4.1 </span>Data</h3>
<div class="ltx_para"><p class="ltx_p">We use daily prices of the CSI 300 constituents from Tushare between 2018-01-01 and 2023-12-31, with 2018 to 2021 for training and 2023 for testing.</p>
<p class="ltx_p">Transaction costs of 0.15% per trade are deducted. Code is at https://github.com/example/alphanet.</p></div>
<figure class="ltx_table" id="S4.T2"><figcaption class="ltx_caption"><span class="ltx_tag ltx_tag_table">Table 2. </span>Main results on CSI 300.</figcaption>
<table class="ltx_tabular"><tr><th>Model</th><th>RankIC</th><th>Sharpe</th></tr>
<tr><td>LSTM</td><td>0.041</td><td>1.12</td></tr><tr><td>GRU</td><td>0.050</td><td>1.40</td></tr><tr><td>AlphaNet</td><td><b>0.058</b></td><td>1.86</td></tr></table></figure>
</section></section>
<section class="ltx_bibliography"><h2 class="ltx_title">References</h2><p class="ltx_p">Someone 2019.</p></section>
</article></body></html>"""

META = {"id": "2601.00001", "title": "AlphaNet: Ranking Stocks with Attention", "paper_type": "method"}

ANSWER = {
    "id": "2601.00001", "title": "AlphaNet: Ranking Stocks with Attention",
    "question_zh": "用注意力模型给沪深 300 股票排序。", "question_en": "Rank CSI 300 stocks with attention.",
    "task": {"input_zh": "每日价格", "input_en": "daily prices", "output_zh": "股票排序", "output_en": "a ranking of stocks",
             "horizon_zh": "", "horizon_en": ""},
    "data": [{"name": "CSI 300", "written": "We use daily prices of the CSI 300 constituents from Tushare between 2018-01-01 and 2023-12-31",
              "where": "§4.1", "kind": "price", "provides_zh": "日价格", "provides_en": "daily prices",
              "market_zh": "中国 A 股", "market_en": "China A-shares", "frequency": "daily", "period": "2018-01-01 to 2023-12-31",
              "split_zh": "2018 至 2021 年训练，2023 年测试", "split_en": "2018 to 2021 training, 2023 testing",
              "use": ["train", "test"], "origin": "existing", "public": None, "provider": "Tushare", "link": ""}],
    "parts": [{"kind": "module", "name_zh": "打分层", "name_en": "Scoring layer", "body_zh": "线性打分 $s_{i,t}$。",
               "body_en": "A linear score $s_{i,t}$."},
              {"kind": "objective", "name_zh": "损失函数", "name_en": "Loss", "body_zh": "负对数似然：\n\n$$\\mathcal{L} = -\\sum_i \\log p_i$$",
               "body_en": "Negative log-likelihood:\n\n$$\\mathcal{L}=-\\sum_{i}\\log p_{i}$$"}],
    "baselines": ["LSTM", "GRU"],
    "metrics": [{"name": "RankIC", "how_zh": "预测与收益的秩相关", "how_en": "rank correlation of predictions and returns"}],
    "results": [{"table": "Table 2", "dataset": "CSI 300", "metric": "RankIC", "better": "higher", "ours": "0.058", "baseline": "GRU", "baseline_value": "0.050"}],
    "ablations": [], "setup_zh": "", "setup_en": "",
    "contributions": [{"zh": "提出注意力排序模型。", "en": "An attention ranking model."}],
    "limitations": [], "code": {"public": True, "links": ["https://github.com/example/alphanet"]}, "llm": None,
    "backtest": True,
    "backtest_notes": {k: {"stated": False} for k in study.BACKTEST},
}
ANSWER["backtest_notes"]["costs"] = {"stated": True, "zh": "每笔扣 0.15% 的交易成本", "en": "0.15% per trade",
                                     "quote": "Transaction costs of 0.15% per trade are deducted.", "where": "§4.1"}


def doc():
    parsed = fulltext.parse_html(HTML)
    return parsed


class ParseTest(unittest.TestCase):
    def test_sections_equations_tables(self):
        d = doc()
        self.assertEqual(d["title"], "AlphaNet: Ranking Stocks with Attention")
        self.assertIn({"mark": "4.1", "title": "Data"}, d["sections"])
        self.assertEqual(d["equations"][0]["tex"], r"\mathcal{L}=-\sum_{i}\log p_{i}")
        self.assertEqual(d["tables"][0]["label"], "Table 2")
        self.assertEqual(d["tables"][0]["rows"][3], ["AlphaNet", "0.058", "1.86"])
        self.assertNotIn("Someone 2019", d["text"])          # references dropped
        self.assertLess(d["text"].index("== §3 Method =="), d["text"].index("$$\\mathcal{L}"))  # equation in place
        self.assertLess(d["text"].index("$$\\mathcal{L}"), d["text"].index("== §4 Experiments =="))

    def test_fetch_is_polite_and_falls_back_to_pdf(self):
        import tempfile
        from pathlib import Path
        calls, sleeps = [], []

        def get(url):
            calls.append(url)
            if "/html/" in url:
                return 404, url, b""
            return 200, url, b"%PDF-1.5 ..."
        with tempfile.TemporaryDirectory() as tmp:
            counts = fulltext.fetch(["2601.00001", "2601.00002", "not-an-id"], Path(tmp), get=get, sleep=sleeps.append)
            self.assertEqual(counts["pdf"], 2)
            self.assertTrue((Path(tmp) / "pdf" / "2601.00001.pdf").exists())
            again = fulltext.fetch(["2601.00001"], Path(tmp), get=get, sleep=sleeps.append)
            self.assertEqual(again["have"], 1)
        self.assertFalse(any("e-print" in c or "/src/" in c for c in calls))
        self.assertEqual(len(sleeps), len(calls) - 1)
        self.assertTrue(all(s >= 15 for s in sleeps))


    def test_html_is_saved_gzipped_and_parsed(self):
        import gzip, tempfile
        from pathlib import Path

        def get(url):
            return 200, url, HTML.encode("utf-8")
        with tempfile.TemporaryDirectory() as tmp:
            counts = fulltext.fetch(["2601.00003"], Path(tmp), get=get, sleep=lambda s: None)
            self.assertEqual(counts["html"], 1)
            saved = Path(tmp) / "html" / "2601.00003.html.gz"
            self.assertEqual(gzip.decompress(saved.read_bytes()).decode("utf-8"), HTML)
            self.assertEqual(fulltext.parse_all(Path(tmp))["html"], 1)
            self.assertEqual(fulltext.parse_all(Path(tmp), skip_done=True)["html"], 0)
            self.assertIsNotNone(fulltext.load(Path(tmp), "2601.00003"))


class ValidateTest(unittest.TestCase):
    def check(self, change=None):
        answer = copy.deepcopy(ANSWER)
        if change:
            change(answer)
        return study.validate(answer, META, doc())

    def rejects(self, change, words):
        with self.assertRaises(study.StudyError) as caught:
            self.check(change)
        self.assertIn(words, str(caught.exception))

    def test_good_answer_is_kept(self):
        kept = self.check()
        self.assertEqual(kept["data"][0]["name"], "CSI 300")
        self.assertTrue(kept["backtest_notes"]["costs"]["stated"])
        self.assertEqual(kept["equations_from"], "html")

    def test_benchmark_lists_every_model_score(self):
        bench = dict(META, paper_type="benchmark")
        def answer(rows, **extra):
            a = copy.deepcopy(ANSWER)
            a["parts"] = [{"kind": "scale", "name_zh": "规模", "name_en": "Scale", "body_zh": "沪深 300 成分股。", "body_en": "CSI 300 stocks."}]
            a["results"] = []
            a["scores"] = [dict({"table": "Table 2", "dataset": "CSI 300", "metric": "RankIC", "better": "higher", "rows": rows}, **extra)]
            return a
        rows = [{"model": "LSTM", "value": "0.041"}, {"model": "GRU", "value": "0.050"}, {"model": "AlphaNet", "value": "0.058"}]
        kept = study.validate(answer(rows), bench, doc())
        self.assertEqual([r["model"] for r in kept["scores"][0]["rows"]], ["LSTM", "GRU", "AlphaNet"])
        self.assertNotIn("results", kept)
        self.assertEqual(study.version(kept["type"]), 3)
        with self.assertRaises(study.StudyError) as caught:
            study.validate(answer([{"model": "LSTM", "value": "0.044"}, {"model": "GRU", "value": "0.050"}]), bench, doc())
        self.assertIn("0.044 is not in Table 2", str(caught.exception))
        dashed = rows + [{"model": "Sharpe", "value": "–"}]   # a model the table gives no number is left out
        self.assertEqual(len(study.validate(answer(dashed), bench, doc())["scores"][0]["rows"]), 3)
        with self.assertRaises(study.StudyError) as caught:
            study.validate(answer(rows[:1]), bench, doc())
        self.assertIn("at least 2", str(caught.exception))
        with self.assertRaises(study.StudyError) as caught:
            study.validate(answer([]) | {"scores": []}, bench, doc())
        self.assertIn("scores is empty", str(caught.exception))
        # The instructions ask a benchmark for scores, not for ours against a baseline.
        self.assertIn('"scores"', study.instructions("benchmark", "html"))
        self.assertNotIn('"scores"', study.instructions("method", "html"))

    def test_title_must_match(self):
        self.rejects(lambda a: a.update(title="Another paper"), "title")

    def test_retitled_paper_and_no_data_without_experiments(self):
        # The radar kept an older title; the title printed in the full text is accepted too.
        older = dict(META, title="AlphaNet: an Older Title")
        self.assertEqual(study.validate(copy.deepcopy(ANSWER), older, doc())["type"], "method")
        # A framework paper with no experiment may list no data; one with results may not.
        self.assertEqual(self.check(lambda a: a.update(data=[], results=[]))["data"], [])
        self.rejects(lambda a: a.update(data=[]), "data is empty")

    def test_number_not_in_paper(self):
        self.rejects(lambda a: a["data"][0].update(split_zh="2018 至 2020 年训练"), "numbers not written")

    def test_table_number_must_be_in_named_table(self):
        self.rejects(lambda a: a["results"][0].update(ours="1.12", baseline_value="0.07"), "not in Table 2")
        self.rejects(lambda a: a["results"][0].update(table="Table 9"), "must name one of the paper's tables")

    def test_provider_must_be_in_paper(self):
        self.assertEqual(self.check()["data"][0]["provider"], "Tushare")
        self.rejects(lambda a: a["data"][0].update(provider="Wind"), "not written in the paper: Wind")

    def test_baseline_must_be_the_strongest(self):
        self.rejects(lambda a: a["results"][0].update(baseline="LSTM", baseline_value="0.041"), "GRU 0.050 does better")
        self.rejects(lambda a: a["results"][0].pop("better"), "better must be")
        # When lower is better, LSTM is the strongest; a row the answer does not list as a baseline does not count.
        self.check(lambda a: a["results"][0].update(better="lower", baseline="LSTM", baseline_value="0.041"))
        self.check(lambda a: (a["results"][0].update(baseline="LSTM", baseline_value="0.041"), a.update(baselines=["LSTM"])))

    def test_result_as_a_count(self):
        self.check(lambda a: a["results"][0].update(ours="0.058/1.86"))
        self.rejects(lambda a: a["results"][0].update(ours="0.058/9.99"), "not in Table 2")
        self.rejects(lambda a: a["results"][0].update(ours="0.058 and 1.86"), "one number as printed")

    def test_equation_must_be_the_papers(self):
        def change(a):
            a["parts"][1]["body_zh"] = "损失：\n\n$$\\mathcal{L} = \\sum_i p_i^2$$"
            a["parts"][1]["body_en"] = "Loss:\n\n$$\\mathcal{L} = \\sum_i p_i^2$$"
        self.rejects(change, "not one of the paper's")

    def test_market_may_be_empty_and_long_lists_are_cut(self):
        def change(a):
            a["data"][0]["market_zh"] = a["data"][0]["market_en"] = ""
            a["limitations"] = [{"zh": "样本有限", "en": "A small sample"}] * 12
        kept = self.check(change)
        self.assertNotIn("market_zh", kept["data"][0])
        self.assertEqual(len(kept["limitations"]), 8)

        def too_many(a):
            a["baselines"] = ["LSTM", "GRU"] * 31
        with self.assertRaises(study.StudyError):
            self.check(too_many)

    def test_a_later_retry_wins_whatever_its_file_name(self):
        import json, os, tempfile
        from pathlib import Path
        with tempfile.TemporaryDirectory() as tmp:
            d = Path(tmp)
            (d / "html").mkdir()
            (d / "html" / "2601.00001.html").write_text(HTML, encoding="utf-8")
            fulltext.parse_all(d)
            bad = copy.deepcopy(ANSWER)
            bad["baselines"] = ["NoSuchNet"]
            (d / "answer_w01_001.json").write_text(json.dumps({"answers": [bad]}), encoding="utf-8")
            (d / "answer_r1_001.json").write_text(json.dumps({"answers": [ANSWER]}), encoding="utf-8")
            os.utime(d / "answer_w01_001.json", (1000, 1000))     # the first attempt, written earlier
            meta = {"2601.00001": META}
            self.assertEqual(study.import_answers(meta, d, "test")["kept"], 1)
            self.assertIn("2601.00001", json.loads((d / "study.json").read_text()))
            self.assertEqual(json.loads((d / "rejected.json").read_text()), {})

    def test_math_names_match_their_latex(self):
        self.assertEqual(study._letters("Ψ"), study._letters("$\\Psi$"))
        self.assertEqual(study._letters("NLL_act"), study._letters("$\\text{NLL}_{\\text{act}}$"))
        self.assertEqual(study._letters("Sharpe ratio"), "sharperatio")
        self.assertEqual(study._letters("\\item list"), "itemlist")

    def test_every_problem_is_reported_at_once(self):
        def change(a):
            a["baselines"] = ["LSTM", "GRU", "NoSuchNet"]
            a["data"][0]["name"] = "a data set of my own naming"
            a["backtest"] = "maybe"
        with self.assertRaises(study.StudyError) as caught:
            self.check(change)
        text = str(caught.exception)
        self.assertTrue(text.startswith("3 problems"))
        for part in ("NoSuchNet", "data[0].name", "backtest must be"):
            self.assertIn(part, text)

    def test_data_sentence_must_be_copied(self):
        self.rejects(lambda a: a["data"][0].update(written="The authors gather stock prices for the biggest Chinese firms over several years"),
                     "not the paper's own sentence")

    def test_names_must_be_in_paper(self):
        self.rejects(lambda a: a.update(baselines=["Transformer"]), "not written in the paper")

    def test_backtest_note_quote_must_be_found(self):
        self.rejects(lambda a: a["backtest_notes"]["costs"].update(quote="We charge a fee of ten basis points on each round trip."),
                     "not the paper's own sentence")

    def test_backtest_notes_only_with_backtest(self):
        self.rejects(lambda a: a.update(backtest=False), "only when backtest is true")
        self.rejects(lambda a: a["backtest_notes"].pop("costs"), "must answer exactly")

    def test_a_hand_correction_survives_importing_the_same_answer_again(self):
        import json, tempfile
        from pathlib import Path
        with tempfile.TemporaryDirectory() as tmp:
            d = Path(tmp)
            (d / "html").mkdir()
            (d / "html" / "2601.00001.html").write_text(HTML, encoding="utf-8")
            fulltext.parse_all(d)
            (d / "answer_r1_001.json").write_text(json.dumps({"answers": [ANSWER]}), encoding="utf-8")
            meta = {"2601.00001": META}
            study.import_answers(meta, d, "test")
            store = json.loads((d / "study.json").read_text())
            store["2601.00001"].update(setup_en="corrected by hand", edited="2026-12-29")
            (d / "study.json").write_text(json.dumps(store), encoding="utf-8")
            study.import_answers(meta, d, "test")
            self.assertEqual(json.loads((d / "study.json").read_text())["2601.00001"]["setup_en"], "corrected by hand")

    def test_someone_elses_code_is_kept_apart_and_says_nothing_of_the_authors(self):
        kept = self.check(lambda a: a.update(code={"public": None, "links": [], "third_party": ["https://github.com/example/alphanet"]}))
        self.assertEqual(kept["code"], {"public": None, "links": [], "third_party": ["https://github.com/example/alphanet"]})
        kept = self.check(lambda a: a.update(code={"public": False, "links": [], "on_request": True}))
        self.assertEqual(kept["code"], {"public": None, "links": [], "on_request": True})

    def test_code_link_must_be_printed(self):
        self.rejects(lambda a: a["code"].update(links=["https://github.com/other/repo"]), "not a link the paper prints")

    def test_pdf_paper_equations_not_matched(self):
        d = doc()
        d["source"] = "pdf"
        d["pages"] = 9
        answer = copy.deepcopy(ANSWER)
        for entry in [answer["data"][0], answer["backtest_notes"]["costs"]]:
            entry["where"] = "p. 3"
        answer["results"] = [{"table": "Table 2", "dataset": "CSI 300", "metric": "RankIC", "better": "higher", "ours": "0.058", "baseline": "LSTM", "baseline_value": "0.041"}]
        answer["parts"][1]["body_zh"] = "损失：\n\n$$\\mathcal{L} = \\sum_i p_i^2$$"
        answer["parts"][1]["body_en"] = "Loss:\n\n$$\\mathcal{L} = \\sum_i p_i^2$$"
        kept = study.validate(answer, META, d)
        self.assertEqual(kept["equations_from"], "pdf")


# A second paper, written the ways the pilot showed: numbers in the heading text, a resized table of
# <span class="ltx_tr">, results in scientific notation and as mean ± spread, an aligned group,
# a second "Table 1" in the appendix and LaTeX thousands.
HTML2 = r"""<html><body><article class="ltx_document">
<h1 class="ltx_title ltx_title_document">Rolling Forecasts</h1>
<section class="ltx_section"><h2 class="ltx_title ltx_title_section">3.1  Data and set-up</h2>
<div class="ltx_para"><p class="ltx_p">We use $M=1{,}000{,}000$ paths, AMZN 269,748 rows and a weight decay of
<math><annotation encoding="application/x-tex">10^{-5}</annotation></math>, Adam
<math><annotation encoding="application/x-tex">3\cdot 10^{-4}</annotation></math>; the series are drawn in Figure 2.</p></div>
<table class="ltx_equationgroup"><tr><td><math display="block"><annotation encoding="application/x-tex">\displaystyle S(t_{i+1}) \\ \displaystyle=S(t_{i})e^{Y} \\ \displaystyle r(t_{i+1}) \\ \displaystyle=e^{-\kappa}r(t_{i})+R</annotation></math></td></tr></table>
<figure class="ltx_table"><figcaption class="ltx_caption"><span class="ltx_tag ltx_tag_table">Table 1: </span>Errors.</figcaption>
<span class="ltx_tabular"><span class="ltx_tr"><span class="ltx_td">Series</span><span class="ltx_td">LSTM</span><span class="ltx_td">ARIMA</span></span>
<span class="ltx_tr"><span class="ltx_td">Apple</span><span class="ltx_td"><math><annotation encoding="application/x-tex">5.9*10^{-2}</annotation></math></span><span class="ltx_td">1.40±0.22</span></span></span></figure>
</section>
<section class="ltx_appendix"><h2 class="ltx_title ltx_title_appendix">Appendix A Tests</h2>
<figure class="ltx_table"><figcaption class="ltx_caption"><span class="ltx_tag ltx_tag_table">Table 1: </span>Paired tests.</figcaption>
<table><tr><td>p</td><td>0.031</td></tr></table></figure></section>
</article></body></html>"""


class PilotFormsTest(unittest.TestCase):
    def setUp(self):
        self.doc = fulltext.parse_html(HTML2)
        self.paper = study.Paper(self.doc)

    def test_heading_numbers_and_span_tables(self):
        self.assertIn("3.1", [s["mark"] for s in self.doc["sections"]])
        self.assertTrue(self.paper.where("§3.1"))
        self.assertEqual(self.doc["tables"][0]["rows"][1][0], "Apple")

    def test_numbers_written_as_latex(self):
        for number in ("1000000", "269748", "0.00001"):
            self.assertIn(number, self.paper.numbers)
        self.assertEqual(study._tokens("AMZN 269,748, AAPL 400,391"), ["269748", "400391"])
        self.assertIn("0.0003", self.paper.numbers)
        self.assertNotIn("0.0004", self.paper.numbers)

    def test_figure_as_a_place(self):
        self.assertTrue(self.paper.where("Figure 2"))
        self.assertFalse(self.paper.where("Figure 3"))

    def test_scientific_spread_and_shared_label(self):
        cells = self.paper.table_cells("Table 1")
        self.assertTrue(any("5.9" in c and "2" in c for c in cells))
        self.assertTrue({"1.40", "0.22", "0.031"} <= self.paper.table_numbers("Table 1"))

    def test_one_line_of_an_aligned_group(self):
        self.assertTrue(study.equation_known(r"r(t_{i+1})=e^{-\kappa}r(t_{i})+R", self.paper))
        self.assertFalse(study.equation_known(r"r(t_{i+1})=e^{\kappa}r(t_{i})", self.paper))
        self.assertEqual(study._even(r"\sum_{\begin{subarray}{c}j<i\end{subarray}}x_j"), study._even(r"\sum_{j<i}x_j"))


class StrongestTest(unittest.TestCase):
    def test_blocks_signs_and_marks(self):
        doc = {"text": "", "sections": [], "tables": [{"label": "Table 2", "rows": [
            ["", "AR", "SR"], ["Panel A: CSI 300"], ["GovE2E", "3.90", "0.210"], ["LCGLN", "2.52", "0.137"],
            ["Equal weight", "1.41", "0.092"], ["Without budget", "3.10", "0.180"], ["GovE2E $-$ equal weight", "+2.49", "+0.118"],
            ["Panel B: S&P 500"], ["GovE2E", "19.21", "1.600"], ["LCGLN", "15.23", "1.403"], ["Equal weight", "17.39", "1.490"]]}]}
        paper = study.Paper(doc)
        names = ["LCGLN", "equal weight"]
        self.assertEqual(study.stronger_rows(paper, "Table 2", "0.210", "0.092", "higher", names), "LCGLN 0.137")
        self.assertEqual(study.stronger_rows(paper, "Table 2", "1.600", "1.490", "higher", names), "")
        self.assertEqual(study._value("$-$ 15.8"), -15.8)
        self.assertEqual(study._value("0.208 $\\pm$ 0.059"), 0.208)
        self.assertEqual(study._value("71.40 (+26.5)"), 71.4)
        self.assertIsNone(study._value("(17/20,"))

    def test_leading_dot_panels_stacked_tables_and_settings(self):
        doc = {"text": "Results on ECL. The horizon is 192 steps.", "sections": [], "tables": [
            {"label": "Table 3", "rows": [["Model", "AUC"], ["Logistic", ".749"], ["Ours", ".769"], ["Teacher", ".801"]]},
            {"label": "Table 4", "rows": [["Model", "Ret"], ["Ours", "56.1"], ["MacroHFT", "50.2"],
                                          ["Ours", "60.3"], ["MacroHFT", "59.1"], ["DQN", "58.0"]]}]}
        paper = study.Paper(doc)
        self.assertEqual(study._tokens(".769"), ["0.769"])
        self.assertEqual(study._value("$-$ .052"), -0.052)
        self.assertIn("0.769", paper.table_numbers("Table 3"))
        self.assertEqual(paper.table_key("Table 3, Panel A"), "table 3")
        self.assertEqual(paper.table_key("Table 3 (k=25)"), "table 3")
        self.assertIsNone(paper.table_key("Table 9"))
        self.assertEqual(study.stronger_rows(paper, "Table 3", ".769", ".749", "higher", ["Logistic", "Teacher"], "Logistic"),
                         "Teacher .801")
        # two stacked sub-tables: MacroHFT twice in one column, not compared
        self.assertEqual(study.stronger_rows(paper, "Table 4", "56.1", "50.2", "higher", ["MacroHFT", "DQN"], "MacroHFT"), "")
        self.assertEqual(study._setting_name("ECL, h=192", "x", paper), "ECL, h=192")
        with self.assertRaises(study.StudyError):
            study._setting_name("ECL, h=720", "x", paper)
        with self.assertRaises(study.StudyError):
            study._setting_name("ECL, long horizon", "x", paper)

    def test_grouped_rows_and_names(self):
        # The ticker names a group only on its first row; GOOG's PPO is another data set.
        doc = {"text": "", "sections": [], "tables": [{"label": "Table 2", "rows": [
            ["Ticker", "Method", "Return", "Max DD"], ["AMZN", "PPO", "-49.31", "-9293.30"], ["GSPO", "1815.45", "-733.42"],
            ["GOOG", "PPO", "-5.25", "-8364.61"], ["GSPO", "2077.68", "-1128.92"]]}]}
        paper = study.Paper(doc)
        self.assertEqual(study.stronger_rows(paper, "Table 2", "-733.42", "-9293.30", "higher", ["PPO"], "PPO"), "")
        # A number the paper's method shares with another row's cell does not move the check to that column.
        doc = {"text": "", "sections": [], "tables": [{"label": "Table 1", "rows": [
            ["System", "Pipeline", "Run"], ["Ours", "100.00", "98.97"], ["Codex", "96.91", "91.75"],
            ["SWE-agent", "94.85", "93.81"], ["Aider", "98.97", "94.85"]]}]}
        paper = study.Paper(doc)
        self.assertEqual(study.stronger_rows(paper, "Table 1", "98.97", "94.85", "higher", ["Codex", "SWE-agent", "Aider"], "Aider"), "")
        self.assertTrue(study._same("PTO (predict-then-optimize)", "PTO"))


class EvenTest(unittest.TestCase):
    def test_spacing_and_braces(self):
        self.assertEqual(study._even(r"\left( x_{t} \right) \, + \mathrm{d}t"), study._even(r"(x_t)+dt"))

    def test_tokens(self):
        self.assertEqual(study._tokens("1,234.5 and -0.62, 2018-01-01"), ["1234.5", "0.62", "2018", "01", "01"])


if __name__ == "__main__":
    unittest.main()


class ProcessRemarkTest(unittest.TestCase):
    def test_remarks_on_the_reading_are_caught_and_the_papers_own_words_are_not(self):
        from scripts.arxiv_radar.study import PROCESS_REMARK
        for text in ("The details are in Appendix B, which is not in the provided text.",
                     "The text file provided contains no appendix.",
                     "the formula is missing from the extracted text, so it is described in words",
                     "附录 A 不在提供的文本中。", "本文本未收录附录。", "表 1–4 的数字在提取文本中不可见。",
                     "The provided file contains the body only.", "The code link is in the code field.", "Table A2 appears in the text only as a caption."):
            self.assertTrue(PROCESS_REMARK.search(text), text)
        for text in ("The estimator uses only parsed text features.", "The paper excludes plain-text files.",
                     "It updates two private text files: PLANS.txt and INSIGHTS.txt.", "This review asks which data are synthetic.",
                     "本文本身不处理任何市场数据。", "同一数字的多个版本文本", "PDF text was extracted with pypdf.",
                     "The exact values are in Figure 9, not in the text.", "Each task comes with input files and reference outputs.", "程序提取文本中的所有数字。"):
            self.assertFalse(PROCESS_REMARK.search(text), text)
