"""Batches for answering without the API (agent_batches.py): same rules as the daily run.

    python3 -m unittest scripts.arxiv_radar.tests.test_agent_batches -v

No network, no LLM.
"""

from __future__ import annotations

import asyncio
import json
import tempfile
import unittest
from pathlib import Path

from scripts.arxiv_radar import agent_batches as ab
from scripts.arxiv_radar import enrich, enrich_en
from scripts.arxiv_radar import llm_processor as lp
from scripts.arxiv_radar.tests.test_enrich import GOOD, PAPER, FakeClient

OTHER = {
    "id": "2610.09048",
    "title": "Towards Financial World Modeling",
    "abstract": "We study world models for financial markets and test them on three stock markets.",
    "categories": ["cs.LG"],
    "published_date": "2026-10-06",
}
GOOD_EN = {
    "tldr_en": "A reinforcement-learning generator builds formulaic alpha factors that work together on Chinese stocks.",
    "points_en": {"problem": "Single factors combine poorly.", "method": "A generator is rewarded by the combination.",
                  "result": "The combined signal is stronger.", "limitation": "Not stated in the abstract"},
    "relevance_reason_en": "Factor mining is the core question.",
}


def write_answers(directory: Path, name: str, rows) -> None:
    (directory / name).write_text(json.dumps({"answers": rows}, ensure_ascii=False), encoding="utf-8")


class ExportTest(unittest.TestCase):
    def test_batch_carries_the_daily_instructions_and_only_pending_papers(self):
        done = enrich.apply_result(dict(OTHER), *enrich.validate(dict(GOOD), OTHER))
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            self.assertEqual(ab.export_batches([dict(PAPER), done], directory, 25), (1, 1))
            batch = json.loads((directory / "batch_001.json").read_text(encoding="utf-8"))
            # The text the API model gets after the paper's own lines.
            self.assertTrue(enrich.build_messages(PAPER)[1]["content"].endswith(batch["instructions"]))
            self.assertEqual(batch["role"], enrich.build_messages(PAPER)[0]["content"])
            self.assertIn("answer_001.json", batch["how_to_answer"])
            self.assertEqual([p["id"] for p in batch["papers"]], [PAPER["id"]])
            self.assertEqual(batch["papers"][0]["comment"], PAPER["comment"])
            # A second export numbers on, and repeats the reason of a refused answer.
            self.assertEqual(ab.export_batches([{**PAPER, "_rejected": "tldr_zh is empty"}], directory, 25), (1, 1))
            again = json.loads((directory / "batch_002.json").read_text(encoding="utf-8"))
            self.assertEqual(again["papers"][0]["rejected"], "tldr_zh is empty")

    def test_note_is_added_beside_the_instructions_not_into_them(self):
        with tempfile.TemporaryDirectory() as tmp:
            ab.export_batches([dict(PAPER)], Path(tmp), 25)
            ab.export_batches([dict(PAPER)], Path(tmp), 25, note=" Finance-only experiments count as 2. ")
            plain, noted = (json.loads((Path(tmp) / f"batch_00{n}.json").read_text(encoding="utf-8")) for n in (1, 2))
        self.assertNotIn("note", plain)
        self.assertEqual(noted["note"], "Finance-only experiments count as 2.")
        self.assertEqual(noted["instructions"], plain["instructions"])
        self.assertIn('"note"', noted["how_to_answer"])

    def test_batches_are_cut_by_size(self):
        papers = [{**PAPER, "id": f"2401.{n:05d}"} for n in range(7)]
        with tempfile.TemporaryDirectory() as tmp:
            self.assertEqual(ab.export_batches(papers, Path(tmp), 3), (7, 3))
            self.assertEqual(len(json.loads((Path(tmp) / "batch_003.json").read_text(encoding="utf-8"))["papers"]), 1)


class ImportTest(unittest.TestCase):
    def run_import(self, rows, papers=None):
        papers = papers if papers is not None else [dict(PAPER)]
        with tempfile.TemporaryDirectory() as tmp:
            write_answers(Path(tmp), "answer_001.json", rows)
            return papers, ab.import_answers(papers, Path(tmp), "claude-haiku (agent)")

    def test_good_answer_gives_what_the_api_path_gives(self):
        papers, got = self.run_import([{"id": PAPER["id"], "title": PAPER["title"], **GOOD}])
        self.assertEqual((got["kept"], got["rejected"], got["unknown"]), (1, 0, 0))
        api = asyncio.run(lp.process_paper(dict(PAPER), FakeClient([json.dumps(GOOD, ensure_ascii=False)])))
        ours = {k: v for k, v in papers[0].items() if not k.startswith("_")}
        self.assertEqual(ours, api)
        self.assertEqual(papers[0]["_by"], "claude-haiku (agent)")
        self.assertFalse(enrich.needs_enrich(papers[0]))

    def test_answer_for_another_row_is_refused(self):
        # Two answers swapped: each carries the other paper's title.
        rows = [{"id": PAPER["id"], "title": OTHER["title"], **GOOD}, {"id": OTHER["id"], "title": PAPER["title"], **GOOD}]
        papers, got = self.run_import(rows, [dict(PAPER), dict(OTHER)])
        self.assertEqual((got["kept"], got["rejected"]), (0, 2))
        self.assertIn("another row", papers[0]["_rejected"])
        self.assertTrue(all(enrich.needs_enrich(p) for p in papers))

    def test_title_may_differ_in_spaces_and_case_only(self):
        _, got = self.run_import([{"id": PAPER["id"], "title": "  " + PAPER["title"].upper().replace(" ", "  "), **GOOD}])
        self.assertEqual(got["kept"], 1)

    def test_numbers_must_come_from_the_paper(self):
        made_up = {**GOOD, "tldr_zh": "用强化学习生成公式化因子，在A股上年化收益提高12.5%，优于单独挖掘的因子组合。"}
        papers, got = self.run_import([{"id": PAPER["id"], "title": PAPER["title"], **made_up}])
        self.assertEqual(got["kept"], 0)
        self.assertIn("12.5", papers[0]["_rejected"])
        # A number the paper has (here in the comment, "KDD '23") and a number written as a word are fine.
        ok = {**GOOD, "points_zh": {**GOOD["points_zh"], "result": "被 KDD 23 接收。"}}
        self.assertEqual(self.run_import([{"id": PAPER["id"], "title": PAPER["title"], **ok}])[1]["kept"], 1)
        # The reason may name the score it explains.
        scored = {**GOOD, "relevance_reason_zh": "研究问题本身是因子挖掘，定为 3。"}
        self.assertEqual(self.run_import([{"id": PAPER["id"], "title": PAPER["title"], **scored}])[1]["kept"], 1)
        three = {**GOOD, "tldr_zh": "为金融市场构建世界模型，并在 3 个股票市场上检验其预测与模拟能力的初步研究。"}
        self.assertEqual(self.run_import([{"id": OTHER["id"], "title": OTHER["title"], **three}], [dict(OTHER)])[1]["kept"], 1)

    def test_missing_abstract_talk_and_invalid_answers_are_refused(self):
        for changes in ({"tldr_zh": "由于摘要缺失，仅据标题判断该文研究公式化因子的自动生成方法与组合效果。"},
                        {"relevance_reason_zh": "摘要缺失，仅据标题判断。"},
                        {"paper_type": "essay"}, {"relevance": 9}):
            papers, got = self.run_import([{"id": PAPER["id"], "title": PAPER["title"], **GOOD, **changes}])
            self.assertEqual((got["kept"], got["rejected"]), (0, 1), changes)
            self.assertTrue(enrich.needs_enrich(papers[0]))
        # The daily wording for "the abstract does not say" stays allowed.
        self.assertEqual(GOOD["points_zh"]["limitation"], "摘要未说明")

    def test_unknown_ids_bad_files_and_a_later_good_answer(self):
        papers = [dict(PAPER)]
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            write_answers(directory, "answer_001.json", [{"id": "9999.00001", "title": "x", **GOOD},
                                                         {"id": PAPER["id"], "title": PAPER["title"], **GOOD, "relevance": 9}])
            (directory / "answer_002.json").write_text("not json", encoding="utf-8")
            got = ab.import_answers(papers, directory)
            self.assertEqual((got["kept"], got["rejected"], got["unknown"], got["bad_files"]), (0, 1, 1, ["answer_002.json"]))
            write_answers(directory, "answer_003.json", [{"id": PAPER["id"], "title": PAPER["title"], **GOOD}])
            got = ab.import_answers(papers, directory)
            self.assertEqual((got["kept"], got["rejected"]), (1, 0))
            self.assertNotIn("_rejected", papers[0])
            # Importing again changes nothing.
            self.assertEqual(ab.import_answers(papers, directory)["kept"], 0)


class EnglishStageTest(unittest.TestCase):
    def shown(self):
        return enrich.apply_result(dict(PAPER), *enrich.validate(dict(GOOD), PAPER))

    def test_only_shown_papers_are_exported_with_the_decided_score(self):
        hidden = enrich.apply_result(dict(OTHER), *enrich.validate({**GOOD, "relevance": 1, "tags": []}, OTHER))
        with tempfile.TemporaryDirectory() as tmp:
            self.assertEqual(ab.export_en_batches([self.shown(), hidden], Path(tmp), 30), (1, 1))
            batch = json.loads((Path(tmp) / "en_batch_001.json").read_text(encoding="utf-8"))
        self.assertEqual(batch["instructions"], enrich_en._INSTRUCTIONS)
        self.assertTrue(enrich_en.build_messages(self.shown())[1]["content"].endswith(batch["instructions"]))
        row = batch["papers"][0]
        self.assertEqual(row["id"], PAPER["id"])
        self.assertIn(f"already decided): {row['relevance']}", enrich_en.build_messages(self.shown())[1]["content"])

    def test_import_checks_title_language_and_numbers(self):
        for changes, kept in (({}, 1), ({"title": OTHER["title"]}, 0), ({"tldr_en": "用强化学习挖因子。"}, 0),
                              ({"tldr_en": GOOD_EN["tldr_en"] + " Returns rise by 12.5%."}, 0)):
            papers = [self.shown()]
            with tempfile.TemporaryDirectory() as tmp:
                write_answers(Path(tmp), "en_answer_001.json", [{"id": PAPER["id"], "title": PAPER["title"], **GOOD_EN, **changes}])
                got = ab.import_en_answers(papers, Path(tmp))
            self.assertEqual(got["kept"], kept, changes)
            self.assertEqual(enrich_en.is_current(papers[0]), bool(kept))


class StoreTest(unittest.TestCase):
    def test_finished_drops_working_keys_and_pending_papers(self):
        done = {**enrich.apply_result(dict(PAPER), *enrich.validate(dict(GOOD), PAPER)), "_by": "agent"}
        out = ab.finished([done, {**OTHER, "_rejected": "x"}])
        self.assertEqual([p["id"] for p in out], [PAPER["id"]])
        self.assertNotIn("_by", out[0])

    def test_store_round_trip(self):
        with tempfile.TemporaryDirectory() as tmp:
            ab.save_store(Path(tmp), [dict(PAPER)])
            self.assertEqual(ab.load_store(Path(tmp)), [PAPER])


if __name__ == "__main__":
    unittest.main()
