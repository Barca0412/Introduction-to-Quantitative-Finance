"""Two model upstreams (Bailian, Volcengine Ark) and switching between them.

    python3 -m unittest scripts.arxiv_radar.tests.test_llm_failover -v

The upstreams are fake chat-completions servers on 127.0.0.1: no real API is called.
"""

from __future__ import annotations

import io
import json
import unittest
from contextlib import redirect_stdout
from typing import Any, Callable, Dict, List, Tuple
from unittest import mock

from aiohttp import web

from scripts.arxiv_radar import llm_processor as lp
from scripts.arxiv_radar.config import (
    ARK_BEIJING_URL,
    ARK_DEFAULT_MODEL,
    BAILIAN_DEFAULT_MODEL,
    BAILIAN_SINGAPORE_URL,
    LLMUpstream,
    build_llm_upstreams,
    thinking_off_fields,
)

PROMPT = [{"role": "user", "content": "Return {} as JSON."}]
ARREARAGE = '{"error":{"code":"Arrearage","message":"Access denied, please make sure your account is in good standing."}}'
ARK_OVERDUE = '{"error":{"code":"AccountOverdueError","message":"The request failed because your account has an overdue balance."}}'

Answer = Tuple[int, str]


def ok(text: str = '{"ok": true}') -> Answer:
    return 200, json.dumps({"choices": [{"message": {"content": text}}]})


class FakeUpstream:
    """A chat-completions endpoint that answers from a script and records each request."""

    def __init__(self, answer: Callable[[Dict[str, Any]], Answer]):
        self.answer = answer
        self.requests: List[Dict[str, Any]] = []
        self.runner: web.AppRunner

    async def start(self) -> str:
        async def handle(request: web.Request) -> web.Response:
            body = await request.json()
            body["_auth"] = request.headers.get("Authorization", "")
            self.requests.append(body)
            status, text = self.answer(body)
            return web.Response(status=status, text=text, content_type="application/json")

        app = web.Application()
        app.router.add_post("/v1/chat/completions", handle)
        self.runner = web.AppRunner(app)
        await self.runner.setup()
        site = web.TCPSite(self.runner, "127.0.0.1", 0)
        await site.start()
        port = site._server.sockets[0].getsockname()[1]  # type: ignore[union-attr]
        return f"http://127.0.0.1:{port}/v1"

    async def stop(self) -> None:
        await self.runner.cleanup()


class UpstreamOrder(unittest.TestCase):
    """config.build_llm_upstreams: which upstreams a run gets, in which order."""

    BOTH = {"LLM_API_KEY": "key-bailian", "ARK_API_KEY": "key-ark"}

    def names(self, environ: Dict[str, str]) -> List[str]:
        return [u.name for u in build_llm_upstreams(environ) if u.api_key]

    def test_bailian_first_by_default(self):
        upstreams = build_llm_upstreams(self.BOTH)
        self.assertEqual([u.name for u in upstreams], ["bailian", "ark"])
        bailian, ark = upstreams
        self.assertEqual((bailian.base_url, bailian.model), (BAILIAN_SINGAPORE_URL, BAILIAN_DEFAULT_MODEL))
        self.assertEqual((ark.base_url, ark.model), (ARK_BEIJING_URL, ARK_DEFAULT_MODEL))
        self.assertEqual(ark.model, "deepseek-v4-1-flash-261017")
        self.assertEqual(ark.api_url, "https://ark.cn-beijing.volces.com/api/v3/chat/completions")

    def test_provider_variable_picks_the_first(self):
        self.assertEqual(self.names({**self.BOTH, "LLM_PROVIDER": "ark"}), ["ark", "bailian"])
        self.assertEqual(self.names({**self.BOTH, "LLM_PROVIDER": " Volcengine "}), ["ark", "bailian"])
        self.assertEqual(self.names({**self.BOTH, "LLM_PROVIDER": "bailian"}), ["bailian", "ark"])

    def test_unknown_provider_falls_back_to_bailian(self):
        with self.assertLogs("scripts.arxiv_radar.config", "WARNING"):
            self.assertEqual(self.names({**self.BOTH, "LLM_PROVIDER": "openai"}), ["bailian", "ark"])

    def test_upstreams_without_a_key_are_skipped(self):
        self.assertEqual(self.names({"LLM_API_KEY": "k"}), ["bailian"])
        with self.assertLogs("scripts.arxiv_radar.config", "WARNING"):
            self.assertEqual(self.names({"ARK_API_KEY": "k", "LLM_PROVIDER": "bailian"}), ["ark"])
        # GitHub passes a missing secret as an empty string.
        self.assertEqual(self.names({"LLM_API_KEY": "k", "ARK_API_KEY": "  "}), ["bailian"])
        self.assertEqual(self.names({}), [])

    def test_failover_can_be_switched_off(self):
        self.assertEqual(self.names({**self.BOTH, "LLM_FAILOVER": "false", "LLM_PROVIDER": "ark"}), ["ark"])

    def test_variables_override_addresses_and_models(self):
        environ = {**self.BOTH, "ARK_MODEL": "deepseek-v4-1-flash-261214", "ARK_BASE_URL": "https://ark.example/api/v3/",
                   "LLM_BASE_URL": "https://api.deepseek.com", "LLM_MODEL": "deepseek-flash"}
        bailian, ark = build_llm_upstreams(environ)
        self.assertEqual((ark.base_url, ark.model), ("https://ark.example/api/v3", "deepseek-v4-1-flash-261214"))
        self.assertEqual((bailian.base_url, bailian.model), ("https://api.deepseek.com", "deepseek-flash"))

    def test_thinking_switch_per_upstream(self):
        bailian, ark = build_llm_upstreams(self.BOTH)
        self.assertEqual(bailian.thinking_off, {"enable_thinking": False})
        self.assertEqual(ark.thinking_off, {"thinking": {"type": "disabled"}})
        self.assertEqual(thinking_off_fields(ARK_BEIJING_URL, ARK_DEFAULT_MODEL), {"thinking": {"type": "disabled"}})

    def test_key_never_in_repr(self):
        upstream = build_llm_upstreams({"ARK_API_KEY": "secret-value-123"})[0]
        self.assertNotIn("secret-value-123", repr(upstream))


class AccountErrors(unittest.TestCase):
    def test_ark_account_problems_are_fatal(self):
        self.assertTrue(lp.is_fatal_response(403, ARK_OVERDUE))
        self.assertTrue(lp.is_fatal_response(401, '{"error":{"code":"AuthenticationError"}}'))
        self.assertTrue(lp.is_fatal_response(404, '{"error":{"code":"ModelNotOpen"}}'))
        self.assertTrue(lp.is_fatal_response(404, '{"error":{"code":"InvalidEndpointOrModel.NotFound"}}'))
        self.assertTrue(lp.is_fatal_response(400, '{"error":{"code":"InvalidSubscription"}}'))

    def test_used_up_quota_is_fatal_but_rate_limits_are_not(self):
        self.assertTrue(lp.is_fatal_response(429, '{"error":{"code":"SetLimitExceeded"}}'))
        self.assertTrue(lp.is_fatal_response(429, '{"error":{"code":"AccountQuotaExceeded"}}'))
        self.assertTrue(lp.is_fatal_response(429, '{"error":{"code":"insufficient_quota"}}'))
        self.assertFalse(lp.is_fatal_response(429, '{"error":{"code":"RateLimitExceeded.EndpointRPMExceeded"}}'))
        self.assertFalse(lp.is_fatal_response(429, '{"error":{"code":"ServerOverloaded"}}'))
        self.assertFalse(lp.is_fatal_response(503, '{"error":{"code":"NoAvailableService"}}'))


class Failover(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.servers: List[FakeUpstream] = []
        patcher = mock.patch.object(lp, "RETRY_BASE_DELAY", 0)
        patcher.start()
        self.addCleanup(patcher.stop)

    async def asyncTearDown(self):
        for server in self.servers:
            await server.stop()

    async def upstream(self, name: str, answer: Callable[[Dict[str, Any]], Answer], model: str) -> Tuple[FakeUpstream, LLMUpstream]:
        server = FakeUpstream(answer)
        self.servers.append(server)
        base = await server.start()
        thinking = {"enable_thinking": False} if name == "bailian" else {"thinking": {"type": "disabled"}}
        return server, LLMUpstream(name, base, model, f"key-{name}", thinking)

    async def pair(self, bailian_answer, ark_answer):
        bailian, b = await self.upstream("bailian", bailian_answer, BAILIAN_DEFAULT_MODEL)
        ark, a = await self.upstream("ark", ark_answer, ARK_DEFAULT_MODEL)
        return bailian, ark, [b, a]

    async def test_overdue_primary_switches_to_ark_and_stays(self):
        bailian, ark, upstreams = await self.pair(lambda body: (400, ARREARAGE), lambda body: ok())
        async with lp.LLMClient("", 4, upstreams=upstreams) as client:
            with self.assertLogs("scripts.arxiv_radar.llm_processor", "WARNING") as logs:
                for _ in range(5):
                    self.assertEqual(await client.call_llm(PROMPT), '{"ok": true}')
        self.assertEqual(len(bailian.requests), 1)  # asked once, then never again this run
        self.assertEqual(len(ark.requests), 5)
        self.assertEqual(client.upstream.name, "ark")
        self.assertEqual(len(client.switches), 1)
        self.assertIn("switching to ark", "\n".join(logs.output))
        self.assertIn("Arrearage", client.switches[0])
        # Same model on both, each in its own spelling, with its own key and thinking switch.
        self.assertEqual(bailian.requests[0]["model"], "deepseek-v4.1-flash-1017")
        self.assertEqual(bailian.requests[0]["enable_thinking"], False)
        self.assertEqual(ark.requests[0]["model"], "deepseek-v4-1-flash-261017")
        self.assertEqual(ark.requests[0]["thinking"], {"type": "disabled"})
        self.assertEqual(ark.requests[0]["_auth"], "Bearer key-ark")
        self.assertNotIn("enable_thinking", ark.requests[0])

    async def test_provider_ark_first_falls_back_to_bailian(self):
        bailian, ark, upstreams = await self.pair(lambda body: ok(), lambda body: (403, ARK_OVERDUE))
        async with lp.LLMClient("", 1, upstreams=list(reversed(upstreams))) as client:
            with self.assertLogs("scripts.arxiv_radar.llm_processor", "WARNING"):
                self.assertEqual(await client.call_llm(PROMPT), '{"ok": true}')
        self.assertEqual((len(ark.requests), len(bailian.requests)), (1, 1))
        self.assertIn("LLM upstream ark", client.switches[0])

    async def test_both_refusing_stops_the_batch_with_both_reasons(self):
        _, _, upstreams = await self.pair(lambda body: (400, ARREARAGE), lambda body: (401, '{"error":{"code":"AuthenticationError"}}'))
        async with lp.LLMClient("", 1, upstreams=upstreams) as client:
            with self.assertLogs("scripts.arxiv_radar.llm_processor", "WARNING"):
                with self.assertRaises(lp.FatalLLMError) as ctx:
                    await client.call_llm(PROMPT)
        message = str(ctx.exception)
        self.assertIn("bailian", message)
        self.assertIn("ark", message)
        self.assertIn("Arrearage", message)
        self.assertIn("AuthenticationError", message)

    async def test_single_upstream_refusing_is_fatal_as_before(self):
        bailian, b = await self.upstream("bailian", lambda body: (400, ARREARAGE), BAILIAN_DEFAULT_MODEL)
        async with lp.LLMClient("", 1, upstreams=[b]) as client:
            with self.assertRaises(lp.FatalLLMError):
                await client.call_llm(PROMPT)
        self.assertEqual(len(bailian.requests), 1)  # not retried

    async def test_used_up_quota_on_ark_switches(self):
        quota = '{"error":{"code":"SetLimitExceeded","message":"has reached the set usage limit"}}'
        bailian, ark, upstreams = await self.pair(lambda body: ok(), lambda body: (429, quota))
        async with lp.LLMClient("", 1, upstreams=list(reversed(upstreams))) as client:
            with self.assertLogs("scripts.arxiv_radar.llm_processor", "WARNING"):
                await client.call_llm(PROMPT)
        self.assertEqual(client.upstream.name, "bailian")

    async def test_rate_limits_are_retried_not_switched(self):
        answers = iter([(429, '{"error":{"code":"RateLimitExceeded.EndpointTPMExceeded"}}'), ok()])
        bailian, ark, upstreams = await self.pair(lambda body: next(answers), lambda body: ok())
        async with lp.LLMClient("", 1, upstreams=upstreams) as client:
            await client.call_llm(PROMPT)
        self.assertEqual((len(bailian.requests), len(ark.requests)), (2, 0))
        self.assertEqual(client.switches, [])

    async def test_repeated_5xx_switches_after_the_threshold(self):
        bailian, ark, upstreams = await self.pair(lambda body: (503, '{"error":"busy"}'), lambda body: ok())
        with mock.patch.object(lp, "FAILOVER_AFTER_SERVER_ERRORS", 4):
            async with lp.LLMClient("", 1, upstreams=upstreams) as client:
                # Three tries of the first request fail but stay below the threshold, so
                # that request fails on its own like before.
                with self.assertRaises(lp.UpstreamServerError):
                    await client.call_llm(PROMPT)
                self.assertEqual(client.upstream.name, "bailian")
                # The fourth 5xx in a row moves the run over.
                with self.assertLogs("scripts.arxiv_radar.llm_processor", "WARNING") as logs:
                    self.assertEqual(await client.call_llm(PROMPT), '{"ok": true}')
        self.assertEqual(len(bailian.requests), 4)
        self.assertEqual(client.upstream.name, "ark")
        self.assertIn("4 server errors in a row", "\n".join(logs.output))

    async def test_a_success_resets_the_5xx_count(self):
        answers = iter([(500, "x"), (500, "x"), ok(), (500, "x"), (500, "x"), ok()])
        bailian, ark, upstreams = await self.pair(lambda body: next(answers), lambda body: ok())
        with mock.patch.object(lp, "FAILOVER_AFTER_SERVER_ERRORS", 3):
            async with lp.LLMClient("", 1, upstreams=upstreams) as client:
                await client.call_llm(PROMPT)
                await client.call_llm(PROMPT)
        self.assertEqual((len(bailian.requests), len(ark.requests)), (6, 0))

    async def test_5xx_on_a_single_upstream_is_only_retried(self):
        bailian, b = await self.upstream("bailian", lambda body: (502, "bad gateway"), BAILIAN_DEFAULT_MODEL)
        with mock.patch.object(lp, "FAILOVER_AFTER_SERVER_ERRORS", 1):
            async with lp.LLMClient("", 1, upstreams=[b]) as client:
                with self.assertRaises(lp.UpstreamServerError):
                    await client.call_llm(PROMPT)
        self.assertEqual(len(bailian.requests), lp.MAX_RETRIES)

    async def test_unreachable_upstream_counts_as_a_server_error(self):
        ark, a = await self.upstream("ark", lambda body: ok(), ARK_DEFAULT_MODEL)
        dead = LLMUpstream("bailian", "http://127.0.0.1:9/v1", BAILIAN_DEFAULT_MODEL, "key-bailian")
        with mock.patch.object(lp, "FAILOVER_AFTER_SERVER_ERRORS", 2):
            async with lp.LLMClient("", 1, upstreams=[dead, a]) as client:
                with self.assertLogs("scripts.arxiv_radar.llm_processor", "WARNING"):
                    self.assertEqual(await client.call_llm(PROMPT), '{"ok": true}')
        self.assertEqual(client.upstream.name, "ark")

    async def test_endpoint_without_json_mode_is_asked_without_it(self):
        def ark_answer(body):
            if "response_format" in body:
                return 400, '{"error":{"code":"InvalidParameter","message":"The parameter `response_format` is not supported"}}'
            return ok()

        ark, a = await self.upstream("ark", ark_answer, ARK_DEFAULT_MODEL)
        async with lp.LLMClient("", 1, upstreams=[a]) as client:
            with self.assertLogs("scripts.arxiv_radar.llm_processor", "WARNING"):
                await client.call_llm(PROMPT)
            await client.call_llm(PROMPT)
        self.assertEqual([("response_format" in r) for r in ark.requests], [True, False, False])

    async def test_switch_shows_as_a_warning_on_github_actions(self):
        _, _, upstreams = await self.pair(lambda body: (400, ARREARAGE), lambda body: ok())
        out = io.StringIO()
        with mock.patch.dict("os.environ", {"GITHUB_ACTIONS": "true"}), redirect_stdout(out):
            async with lp.LLMClient("", 1, upstreams=upstreams) as client:
                with self.assertLogs("scripts.arxiv_radar.llm_processor", "WARNING"):
                    await client.call_llm(PROMPT)
        self.assertIn("::warning title=LLM upstream switched::LLM upstream bailian", out.getvalue())
        self.assertNotIn("key-", out.getvalue())

    async def test_a_batch_finishes_on_the_second_upstream(self):
        papers = [{"id": f"p{i}", "title": "Deep learning for stock returns", "abstract": "We forecast stock returns."}
                  for i in range(6)]
        bailian, ark, upstreams = await self.pair(lambda body: (400, ARREARAGE), lambda body: ok("{}"))
        real_client = lp.LLMClient
        with mock.patch.object(lp, "LLM_API_KEY", "key-bailian"), \
             mock.patch.object(lp, "LLMClient", lambda key, n: real_client(key, n, upstreams=upstreams)), \
             mock.patch.object(lp.enrich, "validate", lambda data, paper: ({"relevance": 3, "tags": ["ai-finance"]}, [])), \
             mock.patch.object(lp.enrich, "apply_result", lambda paper, result, warnings: paper.update(enriched=True)):
            with self.assertLogs("scripts.arxiv_radar.llm_processor", "WARNING"):
                results = await lp.process_papers_batch(papers, concurrency=3)
        self.assertEqual(len(results), 6)
        self.assertTrue(all(paper.get("enriched") for paper in results))
        self.assertLessEqual(len(bailian.requests), 3)  # only the requests already in flight
        self.assertEqual(len(ark.requests), 6)


class ClientKeys(unittest.TestCase):
    def test_configured_key_starts_at_its_upstream(self):
        b = LLMUpstream("bailian", "https://b/v1", "m1", "kb")
        a = LLMUpstream("ark", "https://a/v1", "m2", "ka")
        with mock.patch.object(lp, "LLM_UPSTREAMS", [b, a]):
            self.assertEqual([u.name for u in lp.LLMClient("kb").upstreams], ["bailian", "ark"])
            self.assertEqual([u.name for u in lp.LLMClient("ka").upstreams], ["ark", "bailian"])
            other = lp.LLMClient("some-other-key").upstreams
            self.assertEqual([(u.name, u.base_url, u.api_key) for u in other], [("bailian", "https://b/v1", "some-other-key")])

    def test_no_key_is_an_error(self):
        with mock.patch.object(lp, "LLM_UPSTREAMS", []):
            with self.assertRaises(ValueError):
                lp.LLMClient("")


if __name__ == "__main__":
    unittest.main()
