"""English summaries for the site's English pages (enrich_en.py) and the English names
in the site data (taxonomy label_en, leaders TYPE_EN / COUNTRY_EN, trends, calendar).

    python3 -m unittest scripts.arxiv_radar.tests.test_enrich_en -v
"""

from __future__ import annotations

import asyncio
import json
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

from scripts.arxiv_radar import arxiv_calendar, enrich, enrich_en as E, fetch_papers, leaders, storage, trends
from scripts.arxiv_radar import build_site_data as bsd
from scripts.arxiv_radar import llm_processor as lp
from scripts.arxiv_radar.tests.test_site_fields import enriched
from scripts.arxiv_radar.tests.test_restore import RadarSandbox, make_papers


def answer(**changes) -> str:
    body = {
        "tldr_en": "An LLM multi-agent system mines formulaic alpha factors on China A-shares and beats "
                   "genetic-programming baselines on out-of-sample IC.",
        "points_en": {"problem": "Hand-made factors decay quickly.", "method": "Agents propose and test formulas.",
                      "result": "Higher IC than the baselines.", "limitation": "Not stated in the abstract"},
        "relevance_reason_en": "Mining stock factors with AI is itself a finance problem.",
    }
    body.update(changes)
    return json.dumps(body)


def shown(index: int = 0, **changes):
    """A paper the site shows (relevance 3, LLM-agent method), with an abstract."""
    changes.setdefault("abstract", "We propose agents that mine alpha factors. " * 5)
    return enriched(index, **changes)


class FakeClient:
    def __init__(self, replies):
        self.replies = list(replies)
        self.messages = []

    async def call_llm(self, messages):
        self.messages.append(messages)
        reply = self.replies.pop(0) if self.replies else answer()
        if isinstance(reply, Exception):
            raise reply
        return reply


class PromptTest(unittest.TestCase):
    def test_prompt_has_title_abstract_and_the_decided_score(self):
        text = E.build_messages(shown())[1]["content"]
        self.assertIn("Title: Paper 0", text)
        self.assertIn("Abstract: We propose agents", text)
        self.assertIn("(already decided): 3 - Core", text)
        self.assertIn(E.NOT_STATED, text)
        hinted = E.build_messages(shown(), "tldr_en is empty")[1]["content"]
        self.assertIn("previous answer was rejected: tldr_en is empty", hinted)

    def test_chinese_prompt_is_unchanged_by_the_labels(self):
        # label_en is for the site only: the Chinese prompt must not mention it.
        self.assertNotIn("label_en", enrich._instructions())
        self.assertNotIn("Asset pricing & factors", enrich._instructions())


class ValidateTest(unittest.TestCase):
    def test_good_answer(self):
        result, warnings = E.validate(json.loads(answer()))
        self.assertEqual(warnings, [])
        self.assertTrue(result["tldr_en"].startswith("An LLM"))
        self.assertEqual(set(result["points_en"]), set(E.POINT_KEYS))
        self.assertEqual(result["points_en"]["limitation"], E.NOT_STATED)

    def test_hard_errors(self):
        for raw in (json.loads(answer(tldr_en="")), json.loads(answer(tldr_en="用多智能体挖因子。")),
                    json.loads(answer(points_en={"problem": "因子衰减", "method": "x", "result": "y", "limitation": "z"})),
                    json.loads(answer(relevance_reason_en="核心问题"))):
            with self.assertRaises(enrich.EnrichError):
                E.validate(raw)

    def test_soft_fixes(self):
        result, warnings = E.validate(json.loads(answer(
            tldr_en="Too short.", points_en={"problem": " Gap  in\nresearch. ", "result": "N/A", "limitation": "not mentioned"},
            relevance_reason_en="")))
        self.assertEqual(result["points_en"], {"problem": "Gap in research.", "method": E.NOT_STATED,
                                               "result": E.NOT_STATED, "limitation": E.NOT_STATED})
        self.assertTrue(any(w.startswith("tldr_en") for w in warnings))
        self.assertIn("relevance_reason_en: empty", warnings)
        result, warnings = E.validate(json.loads(answer(points_en="none")))
        self.assertEqual(set(result["points_en"].values()), {E.NOT_STATED})
        self.assertIn("points_en: missing", warnings)


class VersionTest(unittest.TestCase):
    def test_apply_sets_its_own_version_only(self):
        paper = shown(stage_versions={"enrich": enrich.ENRICH_VERSION})
        result, warnings = E.validate(json.loads(answer()))
        E.apply_result(paper, result, warnings)
        self.assertEqual(paper["stage_versions"], {"enrich": enrich.ENRICH_VERSION, "enrich_en": E.ENRICH_EN_VERSION})
        self.assertEqual(paper["en_state"]["relevance"], 3)
        self.assertTrue(E.is_current(paper))
        self.assertFalse(E.needs_enrich_en(paper))
        self.assertFalse(enrich.needs_enrich(paper))  # the Chinese stage is not redone
        self.assertNotEqual(E.ENRICH_EN_VERSION, enrich.ENRICH_VERSION)

    def test_which_papers_need_english(self):
        self.assertTrue(E.needs_enrich_en(shown()))
        self.assertFalse(E.needs_enrich_en(shown(relevance=1)))          # not on the site
        self.assertFalse(E.needs_enrich_en(shown(methods=["econometrics"])))  # no AI method
        self.assertFalse(E.needs_enrich_en(shown(withdrawn=True)))
        self.assertFalse(E.needs_enrich_en(shown(abstract="")))
        self.assertFalse(E.needs_enrich_en(make_papers(1)[0]))           # never scored

    def test_older_version_or_changed_score_is_redone(self):
        paper = shown()
        E.apply_result(paper, E.validate(json.loads(answer()))[0], [])
        old = {**paper, "stage_versions": {"enrich_en": "en-v0"}}
        self.assertTrue(E.needs_enrich_en(old))
        rescored = {**paper, "relevance": 2}
        self.assertTrue(E.needs_enrich_en(rescored))

    def test_failures_are_counted_per_version_and_capped(self):
        paper = shown(en_state={"attempts": 5, "version": "en-v0", "error": "old"})
        self.assertTrue(E.needs_enrich_en(paper))
        for _ in range(E.MAX_ENRICH_EN_ATTEMPTS):
            E.record_failure(paper, "bad answer")
        self.assertEqual(paper["en_state"]["attempts"], E.MAX_ENRICH_EN_ATTEMPTS)
        self.assertEqual(paper["en_state"]["version"], E.ENRICH_EN_VERSION)
        self.assertFalse(E.needs_enrich_en(paper))

    def test_select_is_newest_first_and_capped(self):
        papers = [shown(i, published_date=f"2026-11-{10 + i:02d}") for i in range(5)]
        picked = E.select(papers, 3)
        self.assertEqual([p["published_date"] for p in picked], ["2026-11-14", "2026-11-13", "2026-11-12"])


class ProcessTest(unittest.TestCase):
    def test_retries_with_reason_then_succeeds(self):
        client = FakeClient([answer(tldr_en="中文摘要"), answer()])
        paper = asyncio.run(E.process_paper(shown(), client))
        self.assertTrue(E.is_current(paper))
        self.assertEqual(len(client.messages), 2)
        self.assertIn("contains Chinese characters", client.messages[1][1]["content"])

    def test_failure_keeps_old_english_and_counts(self):
        old = shown(tldr_en="Old English.", relevance=2)
        client = FakeClient([answer(tldr_en="")] * 3)
        paper = asyncio.run(E.process_paper(old, client))
        self.assertEqual(paper["tldr_en"], "Old English.")
        self.assertEqual(paper["en_state"]["attempts"], 1)
        self.assertIn("tldr_en is empty", paper["en_state"]["error"])
        self.assertEqual(len(client.messages), E.VALIDATION_RETRIES + 1)

    def test_backfill_limit_and_report(self):
        papers = [shown(i) for i in range(5)] + [shown(9, relevance=0)]
        client = FakeClient([answer(), "not json", "still not json", "nope"])
        report = asyncio.run(E.backfill(papers, limit=3, client=client, concurrency=1))
        self.assertEqual((report["candidates"], report["attempted"], report["succeeded"], report["failed"]), (5, 3, 2, 1))
        self.assertEqual(report["left"], 3)  # 2 never tried + 1 failed once, retried next run
        self.assertEqual(len(report["failed_ids"]), 1)
        self.assertNotIn("tldr_en", papers[5])

    def test_backfill_without_key_is_skipped(self):
        report = asyncio.run(E.backfill([shown()], 10, api_key=""))
        self.assertEqual(report["attempted"], 0)
        self.assertIn("LLM_API_KEY", report["skipped"])

    def test_budget_exhausted_keeps_finished_and_counts_nothing_else(self):
        papers = [shown(i) for i in range(4)]
        client = FakeClient([answer(), lp.FatalLLMError("API error 402: Insufficient Balance")])
        report = asyncio.run(E.backfill(papers, limit=10, client=client, concurrency=1))
        self.assertIn("402", report["stopped"])
        self.assertEqual((report["attempted"], report["succeeded"]), (1, 1))
        untouched = [p for p in papers if not E.is_current(p)]
        self.assertEqual(len(untouched), 3)
        self.assertTrue(all("en_state" not in p for p in untouched))
        self.assertEqual(len(client.messages), 2)  # nothing is sent after the 402

    def test_job_summary(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "summary.md"
            with mock.patch.dict("os.environ", {"GITHUB_STEP_SUMMARY": str(path)}):
                fetch_papers.report_english({"version": "en-v1", "limit": 150, "candidates": 471, "attempted": 150,
                                             "succeeded": 148, "failed": 2, "left": 323, "stopped": "",
                                             "failed_ids": ["a", "b"], "skipped": ""})
            text = path.read_text()
        self.assertIn("### English summaries (en-v1)", text)
        self.assertIn("attempted 150, succeeded 148, failed 2; still to do: 323", text)
        self.assertIn("failed ids: a, b", text)


class PipelineTest(unittest.TestCase):
    def test_daily_run_writes_english_after_the_chinese_stage(self):
        stored = [shown(i, stage_versions={"enrich": enrich.ENRICH_VERSION}) for i in range(4)]
        saved, client = [], FakeClient([])

        async def fake_fetch(categories):
            return [dict(p) for p in stored], [{"category": "q-fin.TR", "papers": 4, "error": None}]

        async def no_institutions(papers):
            return {"looked_up": 0}

        from scripts.arxiv_radar import config

        with tempfile.TemporaryDirectory() as tmp, \
             mock.patch.object(fetch_papers, "fetch_all_categories", fake_fetch), \
             mock.patch.object(fetch_papers, "report_fetch", lambda r: None), \
             mock.patch.object(fetch_papers, "load_papers", lambda: {"papers": [dict(p) for p in stored]}), \
             mock.patch.object(fetch_papers, "save_papers", lambda data: saved.append(data)), \
             mock.patch.object(fetch_papers, "backfill_arxiv_metadata", lambda papers: {"error": None}), \
             mock.patch.object(fetch_papers, "enrich_institutions", no_institutions), \
             mock.patch.object(fetch_papers, "compute_and_save_stats", lambda papers, **_: {"tag_stats": {"_all": {"daily": {}}}}), \
             mock.patch.object(fetch_papers, "generate_all_charts", lambda stats: None), \
             mock.patch.object(fetch_papers, "generate_combined_chart", lambda stats: None), \
             mock.patch.object(storage, "ENRICH_CHECKPOINT_FILE", Path(tmp) / "checkpoint.jsonl"), \
             mock.patch.object(config, "LLM_API_KEY", "fake"), \
             mock.patch.object(lp, "LLMClient", lambda *a, **k: _Ctx(client)), \
             mock.patch.object(E, "ENRICH_EN_LIMIT", 3), \
             mock.patch.dict("os.environ", {"GITHUB_STEP_SUMMARY": str(Path(tmp) / "summary.md")}):
            asyncio.run(fetch_papers.run_pipeline())
            summary = (Path(tmp) / "summary.md").read_text()
        papers = saved[-1]["papers"]
        self.assertEqual(sum(1 for p in papers if E.is_current(p)), 3)  # capped at the limit
        self.assertEqual(len(client.messages), 3)  # no Chinese call: the stored papers are current
        self.assertIn("attempted 3, succeeded 3, failed 0; still to do: 1", summary)


class _Ctx:
    """LLMClient stand-in: an async context manager that yields the fake client."""

    def __init__(self, client):
        self.client = client

    async def __aenter__(self):
        return self.client

    async def __aexit__(self, *exc):
        return False


class StorageTest(unittest.TestCase):
    def done(self, **changes):
        paper = shown(**changes)
        E.apply_result(paper, E.validate(json.loads(answer()))[0], [])
        return paper

    def test_normalize_keeps_english(self):
        paper = storage.normalize_paper(self.done())
        for key in storage.EN_FIELDS:
            self.assertIn(key, paper)
        self.assertEqual(paper["stage_versions"]["enrich_en"], E.ENRICH_EN_VERSION)

    def test_fresh_fetch_does_not_drop_stored_english(self):
        stored = self.done(stage_versions={"enrich": enrich.ENRICH_VERSION})
        fetched = {k: v for k, v in shown().items() if k not in ("stage_versions",)}
        merged = storage.merge_papers({"papers": [stored]}, [fetched])["papers"][0]
        self.assertTrue(merged["tldr_en"])
        self.assertEqual(merged["stage_versions"], {"enrich": enrich.ENRICH_VERSION, "enrich_en": E.ENRICH_EN_VERSION})

    def test_newer_chinese_enrichment_keeps_the_english(self):
        stored = self.done(stage_versions={"enrich": "s3-v1"})
        incoming = shown(stage_versions={"enrich": enrich.ENRICH_VERSION})  # no English stage
        merged = storage.merge_papers({"papers": [stored]}, [incoming])["papers"][0]
        self.assertEqual(merged["stage_versions"], {"enrich": enrich.ENRICH_VERSION, "enrich_en": E.ENRICH_EN_VERSION})
        self.assertTrue(merged["tldr_en"])

    def test_parquet_round_trip_keeps_english(self):
        # The daily run restores the history from Parquet: English must survive it.
        import pyarrow as pa
        import pyarrow.parquet as pq

        from scripts.arxiv_radar import data_store as ds

        papers = [storage.normalize_paper(self.done(stage_versions={"enrich": enrich.ENRICH_VERSION})),
                  storage.normalize_paper(shown(1, stage_versions={"enrich": enrich.ENRICH_VERSION})),
                  storage.normalize_paper(E.record_failure(shown(2), "bad answer"))]
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "papers.parquet"
            table = pa.Table.from_pylist([ds._clean_paper_for_parquet(p) for p in papers], schema=ds._papers_schema())
            pq.write_table(table, path)
            back = [storage.normalize_paper(p) for p in pq.read_table(path).to_pylist()]
        self.assertTrue(E.is_current(back[0]))
        self.assertEqual(back[0]["points_en"], papers[0]["points_en"])
        self.assertEqual(back[0]["stage_versions"]["enrich"], enrich.ENRICH_VERSION)
        self.assertTrue(E.needs_enrich_en(back[1]))
        self.assertEqual(back[2]["en_state"]["attempts"], 1)
        self.assertTrue(E.needs_enrich_en(back[2]))
        # Restored rows merge with themselves without losing the English.
        merged = storage.merge_papers({"papers": back}, [dict(back[0])])["papers"]
        self.assertTrue(E.is_current(next(p for p in merged if p["id"] == back[0]["id"])))

    def test_newer_english_wins_older_does_not(self):
        old = self.done()
        newer = {**self.done(), "tldr_en": "Newer.", "stage_versions": {"enrich_en": "en-v9"}}
        merged = storage.merge_papers({"papers": [old]}, [newer])["papers"][0]
        self.assertEqual((merged["tldr_en"], merged["stage_versions"]["enrich_en"]), ("Newer.", "en-v9"))
        merged = storage.merge_papers({"papers": [newer]}, [old])["papers"][0]
        self.assertEqual(merged["tldr_en"], "Newer.")


class LabelsTest(unittest.TestCase):
    def test_every_taxonomy_item_has_a_short_english_label(self):
        tax = enrich.taxonomy()
        for key in ("paper_types", "task_types", "finance_domains", "methods", "data_markets"):
            for item in tax[key]:
                self.assertTrue(item.get("label_en"), f"{key}.{item['id']}")
                self.assertLessEqual(len(item["label_en"]), 32, item["label_en"])
        for score, value in tax["relevance"].items():
            self.assertTrue(value.get("label_en"), score)

    def test_site_taxonomy_carries_english(self):
        tax = bsd.site_taxonomy()
        self.assertIn({"id": "asset-pricing", "zh": "资产定价与因子", "en": "Asset pricing & factors"}, tax["finance_domains"])
        self.assertTrue(all(item["en"] for k in ("paper_types", "task_types", "finance_domains", "methods", "data_markets")
                            for item in tax[k]))
        self.assertEqual(tax["relevance_en"]["3"], "Core")
        self.assertEqual(tax["institution_types"]["education"], {"zh": "高校", "en": "University"})
        self.assertEqual(tax["countries"]["CN"]["en"], "Mainland China")
        self.assertEqual(tax["version_en"], E.ENRICH_EN_VERSION)

    def test_type_and_country_names_are_complete(self):
        self.assertEqual(set(leaders.TYPE_EN), set(leaders.TYPE_ZH))
        self.assertEqual(set(leaders.COUNTRY_EN), set(leaders.COUNTRY_ZH))
        self.assertTrue(all(leaders.TYPE_EN.values()) and all(leaders.COUNTRY_EN.values()))


class AggregatesTest(unittest.TestCase):
    def papers(self):
        insts = [{"name": "Tsinghua University", "short": "Tsinghua University", "zh": "清华大学", "ror": "r1",
                  "country": "CN", "type": "education"},
                 {"name": "Ant Group (China)", "short": "Ant Group", "zh": "蚂蚁集团", "ror": "r2",
                  "country": "CN", "type": "company"}]
        return [shown(i, institutions=insts, author_affiliations=[[0, 1]], published_date=f"2026-11-{9 + i:02d}")
                for i in range(3)]

    def test_leaders_output_english_names(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            leaders.build(self.papers(), out)
            data = json.loads((out / "leaders.json").read_text())
            period = data["periods"]["all"]
            inst = {i["id"]: i for i in period["institutions"]}
            self.assertEqual((inst["r1"]["type_en"], inst["r1"]["country_en"]), ("University", "Mainland China"))
            self.assertEqual(inst["r2"]["name_en"], "Ant Group")
            self.assertEqual(period["countries"][0]["name_en"], "Mainland China")
            self.assertEqual(period["authors"][0]["institution_en"], "Tsinghua University")
            self.assertTrue(all(r["name_en"] for r in period["institution_domain"]["rows"]))
            page = json.loads((out / "institution" / "r1.json").read_text())
            self.assertEqual((page["type_en"], page["country_en"]), ("University", "Mainland China"))

    def test_trends_output_english_names(self):
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(trends, "TRENDS_SINCE", "2026-11-09"):
            out = Path(tmp)
            trends.build(self.papers(), out)
            weekly = json.loads((out / "weekly_keywords.json").read_text())
            self.assertEqual(weekly["keywords"]["alpha-factor-mining"],
                             {"name": "因子挖掘", "name_en": "alpha factor mining", "counts": [3]})
            inst = json.loads((out / "weekly_institutions.json").read_text())["institutions"]
            self.assertEqual((inst["r2"]["name"], inst["r2"]["name_en"]), ("蚂蚁集团", "Ant Group"))
            topic = json.loads((out / "topic" / "asset-pricing.json").read_text())
            self.assertEqual(topic["keywords"][0]["name_en"], "alpha factor mining")
            self.assertTrue(all(i["name_en"] for i in topic["institutions"]))


class CalendarTest(unittest.TestCase):
    def status(self, text):
        now = datetime.fromisoformat(text).replace(tzinfo=timezone.utc)
        return arxiv_calendar.announcement_status(now, now - timedelta(hours=1))

    def test_english_texts_for_the_site(self):
        s = self.status("2026-11-27T12:00:00")
        self.assertEqual(s["short_en"], "arXiv paused announcements")
        self.assertEqual(s["link_text_en"], "arXiv's 2026 holiday list")
        self.assertIn(s["link_text_en"], s["notice_en_plain"])
        self.assertNotIn("](", s["notice_en_plain"])
        self.assertIn("Thu, Nov 26 was US Thanksgiving", s["notice_en_plain"])
        self.assertIn("Mon, Nov 30, 09:00 Beijing time", s["notice_en_plain"])
        # The README text keeps its Markdown link.
        self.assertIn("([arXiv schedule](https://info.arxiv.org/help/availability.html))", s["notice_en"])

    def test_weekend_only(self):
        s = self.status("2026-12-05T12:00:00")
        self.assertEqual(s["short_en"], "No arXiv announcements on Fridays or Saturdays")
        self.assertEqual(s["link_text_en"], "")
        self.assertTrue(s["notice_en_plain"].startswith("arXiv does not announce"))


class SiteDataTest(unittest.TestCase):
    def done(self, index=0, **changes):
        paper = shown(index, **changes)
        E.apply_result(paper, E.validate(json.loads(answer()))[0], [])
        return paper

    def test_list_and_detail_fields(self):
        record, _ = bsd.slim_paper(self.done())
        self.assertTrue(record["te"].startswith("An LLM"))
        detail = bsd.paper_detail(self.done())
        self.assertEqual(detail["pe"]["limitation"], E.NOT_STATED)
        self.assertEqual(detail["re"], "Mining stock factors with AI is itself a finance problem.")
        for key in record:
            self.assertIn(key, bsd.SCHEMA)
        for key in detail:
            self.assertIn(key, bsd.DETAIL_SCHEMA)
        self.assertNotIn("te", bsd.slim_paper(shown())[0])

    def test_reason_for_an_old_score_is_left_out(self):
        paper = {**self.done(), "relevance": 2}
        detail = bsd.paper_detail(paper)
        self.assertNotIn("re", detail)
        self.assertIn("pe", detail)

    def test_build_writes_english_into_shards_details_and_manifest(self):
        with tempfile.TemporaryDirectory() as tmp:
            box = RadarSandbox(Path(tmp))
            papers = [self.done(i, institutions=[{"name": "Ant Group (China)", "short": "Ant Group", "zh": "蚂蚁集团",
                                                  "ror": "r2", "country": "CN", "type": "company"}])
                      for i in range(2)] + [shown(5)]
            (box.data / "papers.json").write_text(json.dumps({"papers": papers}), encoding="utf-8")
            with box.patched():
                manifest = bsd.build()
            written = json.loads((box.site / "manifest.json").read_text())
            self.assertEqual(written["english"], {"version": E.ENRICH_EN_VERSION, "papers": 2})
            self.assertEqual(written["languages"], ["zh", "en"])
            self.assertIn("te", written["schema"])
            self.assertIn("pe", written["detail_schema"])
            records = json.loads((box.site / manifest["recent"]["papers"][0]["file"]).read_text())["papers"]
            self.assertEqual(sum(1 for r in records if "te" in r), 2)
            details = json.loads((box.site / manifest["recent"]["details"][0]["file"]).read_text())
            first = details[papers[0]["id"]]
            self.assertIn("pe", first)
            self.assertEqual(first["ins"][0]["n"], "蚂蚁集团")
            self.assertEqual(first["ins"][0]["ne"], "Ant Group")
            taxonomy = json.loads((box.site / "taxonomy.json").read_text())
            self.assertEqual(taxonomy["relevance_en"]["2"], "Main application")


if __name__ == "__main__":
    unittest.main()
