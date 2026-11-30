"""Provider settings: how thinking is switched off, and which errors stop a run.

    python3 -m unittest scripts.arxiv_radar.tests.test_llm_provider -v
"""

from __future__ import annotations

import unittest

from scripts.arxiv_radar.config import BAILIAN_SINGAPORE_URL, thinking_off_fields
from scripts.arxiv_radar.llm_processor import is_fatal_response


class ThinkingOff(unittest.TestCase):
    def test_bailian_uses_enable_thinking(self):
        for model in ("deepseek-v4.1-flash-1017", "deepseek-v4.1-flash", "qwen3.5-plus"):
            self.assertEqual(thinking_off_fields(BAILIAN_SINGAPORE_URL, model), {"enable_thinking": False})
        workspace = "https://ws-123.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1"
        self.assertEqual(thinking_off_fields(workspace, "deepseek-v4.1-flash-1017"), {"enable_thinking": False})

    def test_bailian_other_models_get_nothing(self):
        # Pure reasoning models (deepseek-r1) and models of other makers take no switch.
        self.assertEqual(thinking_off_fields(BAILIAN_SINGAPORE_URL, "deepseek-r1"), {})
        self.assertEqual(thinking_off_fields(BAILIAN_SINGAPORE_URL, "kimi-k2"), {})

    def test_deepseek_and_glm_keep_their_switch(self):
        self.assertEqual(thinking_off_fields("https://api.deepseek.com", "deepseek-flash"), {"thinking": {"type": "disabled"}})
        self.assertEqual(thinking_off_fields("https://open.bigmodel.cn/api/paas/v4", "glm-4.6"), {"thinking": {"type": "disabled"}})

    def test_lookalike_host_is_not_bailian(self):
        self.assertEqual(thinking_off_fields("https://aliyuncs.com.example.org/v1", "deepseek-v4"), {"thinking": {"type": "disabled"}})


class FatalErrors(unittest.TestCase):
    def test_refused_key_and_balance(self):
        for status in (401, 402, 403):
            self.assertTrue(is_fatal_response(status, ""))

    def test_bailian_overdue_account_and_unknown_model(self):
        self.assertTrue(is_fatal_response(400, '{"error":{"code":"Arrearage","message":"Access denied"}}'))
        self.assertTrue(is_fatal_response(404, '{"error":{"code":"model_not_found"}}'))

    def test_ordinary_errors_are_retried(self):
        self.assertFalse(is_fatal_response(400, '{"error":{"code":"invalid_parameter_error"}}'))
        self.assertFalse(is_fatal_response(429, "Arrearage"))
        self.assertFalse(is_fatal_response(500, ""))


if __name__ == "__main__":
    unittest.main()
