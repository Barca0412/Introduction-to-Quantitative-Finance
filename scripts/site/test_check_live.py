import json
import unittest

from scripts.site.check_live import checks, parts_of

BASE = "https://site.example.test"
CATALOG = {"datasets": {"papers": {"parts": [{"file": "papers-aa.json"}]}, "journal_papers": {"parts": [{"file": "journal_papers-bb.json"}]}},
           "studies": {"parts": [{"file": "studies-cc.json"}]}, "extras": {"taxonomy": {"file": "taxonomy-dd.json"}}}


def site(**over):
    pages = {
        "/": (200, b"<!DOCTYPE html><html lang=\"zh\">"),
        "/build-info.json": (200, json.dumps({"commit": "a" * 40}).encode()),
        "/account/api/me": (200, b'{"user": null}'),
        "/api/v1/": (200, b'{"version": "0.2.0"}'),
        "/data/v1/catalog.json": (200, json.dumps(CATALOG).encode()),
        "/data/v1/papers-aa.json": (206, b"{"),
        "/data/v1/journal_papers-bb.json": (403, b""),
        "/data/v1/studies-cc.json": (403, b""),
        **over,
    }
    return lambda url, one_byte=False: pages.get(url[len(BASE):].split("?")[0], (404, b""))


def failed(results):
    return [text for ok, text in results if not ok]


class Live(unittest.TestCase):
    def test_a_healthy_site_passes_and_a_different_agent_version_is_only_a_note(self):
        results = checks(BASE, "a" * 40, "0.3.0", site())
        self.assertEqual(failed(results), [])
        self.assertTrue(any("released apart" in text for _, text in results))

    def test_the_catalogue_names_every_file(self):
        self.assertEqual(sorted(parts_of(CATALOG)), ["journal_papers-bb.json", "papers-aa.json", "studies-cc.json", "taxonomy-dd.json"])

    def test_each_thing_that_can_go_wrong_is_caught(self):
        cases = {
            "home page": {"/": (502, b"")},
            "build-info": {"/build-info.json": (200, json.dumps({"commit": "b" * 40}).encode())},
            "sign-in state": {"/account/api/me": (502, b"")},
            "Agent index": {"/api/v1/": (200, b"<html>")},
            "data catalogue": {"/data/v1/catalog.json": (200, b"{}")},
            "guarded data parts": {"/data/v1/studies-cc.json": (206, b"{")},
            "an open data part": {"/data/v1/papers-aa.json": (403, b"")},
        }
        for name, over in cases.items():
            wrong = failed(checks(BASE, "a" * 40, "0.2.0", site(**over)))
            self.assertTrue(any(name in text for text in wrong), f"{name}: {wrong}")

    def test_a_site_that_does_not_answer_fails_everything_it_is_asked(self):
        wrong = failed(checks(BASE, None, None, lambda url, one_byte=False: (0, b"")))
        self.assertGreaterEqual(len(wrong), 5)


if __name__ == "__main__":
    unittest.main()
