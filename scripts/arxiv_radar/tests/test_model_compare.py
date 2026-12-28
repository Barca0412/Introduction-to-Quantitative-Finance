"""model_compare.py without the network: a local server plays Ark."""

import asyncio
import json
from collections import Counter

import pytest
from aiohttp import web

from scripts.arxiv_radar import model_compare as mc

FIXTURE = json.loads(mc.FIXTURE.read_text(encoding="utf-8"))
ENGLISH = {"tldr_en": "A graph model ranks stocks by next-day return and beats two simple baselines on daily data.",
           "points_en": {k: "Something." for k in ("problem", "method", "result", "limitation")}, "relevance_reason_en": "Core."}


def serve(monkeypatch, replies, tasks, budget=25.0, run="coze"):
    seen = []

    async def handler(request):
        seen.append(await request.json())
        status, content = replies[min(len(seen), len(replies)) - 1]
        if status != 200:
            return web.Response(status=status, text=content)
        return web.json_response({"model": "m", "choices": [{"finish_reason": "stop", "message": {"content": content}}],
                                  "usage": {"prompt_tokens": 1000, "completion_tokens": 100}})

    async def go(tmp):
        app = web.Application()
        app.router.add_post("/chat/completions", handler)
        runner = web.AppRunner(app)
        await runner.setup()
        site = web.TCPSite(runner, "127.0.0.1", 0)
        await site.start()
        monkeypatch.setattr(mc, "ARK_BEIJING_URL", f"http://127.0.0.1:{site._server.sockets[0].getsockname()[1]}")
        try:
            return await mc.run_all(run, tasks, tmp, budget, "key")
        finally:
            await runner.cleanup()
    return seen, go


def english(n):
    return [("english", p["id"], 1, mc._english(p)) for p in FIXTURE["recent"][:n]]


def test_fixture_is_the_agreed_set():
    assert {k: len(FIXTURE[k]) for k in ("trial", "recent", "news", "study")} == {"trial": 46, "recent": 40, "news": 60, "study": 12}
    assert Counter(p["paper_type"] for p in FIXTURE["study"]) == {"method": 5, "empirical": 4, "benchmark": 3}
    assert not {p["id"] for p in FIXTURE["trial"]} & {p["id"] for p in FIXTURE["recent"]}


def test_rejected_answer_is_asked_again_and_counted(monkeypatch, tmp_path):
    seen, go = serve(monkeypatch, [(200, '{"tldr_en": ""}'), (200, json.dumps(ENGLISH))], english(1))
    rows = asyncio.run(go(tmp_path))
    assert rows[0]["ok"] and rows[0]["tries"] == 2 and len(rows[0]["calls"]) == 2
    assert "rejected: tldr_en is empty" in seen[1]["messages"][1]["content"]
    summary = mc.summarise("coze", rows)["jobs"]["english"]
    assert summary["first_try"] == 0 and summary["ok"] == 1 and summary["prompt_tokens"] == 2000
    assert summary["yuan"] == pytest.approx(2 * (1000 * 3 + 100 * 15) / 1e6)


@pytest.mark.parametrize("run,thinking", [("deepseek", {"type": "disabled"}), ("coze", {"type": "disabled"}), ("coze-thinking", None)])
def test_thinking_switch_and_model(monkeypatch, tmp_path, run, thinking):
    seen, go = serve(monkeypatch, [(200, json.dumps(ENGLISH))], english(1), run=run)
    asyncio.run(go(tmp_path))
    assert seen[0].get("thinking") == thinking and seen[0]["model"] == mc.RUNS[run].model


def test_falls_back_without_json_mode(monkeypatch, tmp_path):
    seen, go = serve(monkeypatch, [(400, "response_format is not supported"), (200, json.dumps(ENGLISH))], english(1))
    rows = asyncio.run(go(tmp_path))
    assert rows[0]["ok"] and "response_format" not in seen[1]
    assert mc.summarise("coze", rows)["jobs"]["english"]["no_json_mode"] == 1


def test_stops_at_the_budget_and_keeps_every_item(monkeypatch, tmp_path):
    monkeypatch.setitem(mc.WORKERS, "english", 1)
    seen, go = serve(monkeypatch, [(200, json.dumps(ENGLISH))], english(5), budget=0.004)
    rows = asyncio.run(go(tmp_path))
    assert len(rows) == 5 and sum(r["ok"] for r in rows) == 1 and len(seen) == 1
    assert all(r["fatal"] for r in rows if not r["ok"])


def test_cached_input_is_cheaper():
    usage = {"prompt_tokens": 1_000_000, "completion_tokens": 0, "prompt_tokens_details": {"cached_tokens": 1_000_000}}
    assert mc.cost(mc.COZE, usage) == pytest.approx(0.15)


def test_account_number_is_not_written_out(monkeypatch, tmp_path):
    monkeypatch.setattr(mc, "NOT_OPEN_WAITS", 0)
    body = '{"error":{"code":"ModelNotOpen","message":"Your account 123456 has not activated the model"}}'
    _, go = serve(monkeypatch, [(404, body)], english(1))
    rows = asyncio.run(go(tmp_path))
    assert rows[0]["fatal"] and "123456" not in (tmp_path / "coze.jsonl").read_text()


def test_waits_while_a_new_model_opens(monkeypatch, tmp_path):
    monkeypatch.setattr(mc, "NOT_OPEN_SECONDS", 0.0)
    _, go = serve(monkeypatch, [(404, '{"error":{"code":"ModelNotOpen"}}'), (200, json.dumps(ENGLISH))], english(1))
    rows = asyncio.run(go(tmp_path))
    summary = mc.summarise("coze", rows)["jobs"]["english"]
    assert rows[0]["ok"] and (summary["requests"], summary["not_reached"], summary["request_errors"]) == (1, 1, 0)
