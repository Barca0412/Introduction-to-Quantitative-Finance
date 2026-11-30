"""Tests for make_geo_conf.py.  python3 -m unittest scripts/site/geo/test_make_geo_conf.py"""

import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(__file__))
import make_geo_conf as g  # noqa: E402

SAMPLE = """\
2|apnic|20261130|80000|19830613|20261129|+1000
apnic|*|ipv4|*|50000|summary
# a comment
apnic|CN|ipv4|1.0.1.0|256|20110414|allocated
apnic|CN|ipv4|1.0.2.0|768|20110414|allocated
apnic|HK|ipv4|1.36.0.0|65536|20100629|allocated
apnic|TW|ipv6|2001:288::|32|20000330|allocated
apnic|JP|ipv4|1.0.16.0|4096|20110412|allocated
apnic|CN|ipv4|1.2.3.0|256|20110412|reserved
apnic|MO|asn|4609|1|20020801|allocated
"""


class Parse(unittest.TestCase):
    def test_countries_and_ranges(self):
        got = g.parse(SAMPLE.splitlines(), ["CN", "HK", "MO", "TW"])
        self.assertEqual(got, [
            ("1.0.1.0/24", "CN"),
            # 768 addresses from 1.0.2.0 are not one block: /23 + /24
            ("1.0.2.0/23", "CN"),
            ("1.0.4.0/24", "CN"),
            ("1.36.0.0/16", "HK"),
            ("2001:288::/32", "TW"),
        ])

    def test_other_countries_reserved_and_asn_are_left_out(self):
        nets = [n for n, _ in g.parse(SAMPLE.splitlines(), ["CN", "HK", "MO", "TW"])]
        self.assertNotIn("1.0.16.0/20", nets)
        self.assertNotIn("1.2.3.0/24", nets)

    def test_render_is_an_nginx_include(self):
        text = g.render([("1.0.1.0/24", "CN"), ("2001:288::/32", "TW")], "test")
        lines = text.splitlines()
        self.assertTrue(all(l.startswith("#") for l in lines[:3]))
        self.assertEqual(lines[3:], ["1.0.1.0/24 CN;", "2001:288::/32 TW;"])


class Main(unittest.TestCase):
    def test_too_few_entries_keeps_the_old_file(self):
        with tempfile.TemporaryDirectory() as d:
            src, out = os.path.join(d, "src"), os.path.join(d, "out.conf")
            with open(src, "w") as fh:
                fh.write(SAMPLE)
            with open(out, "w") as fh:
                fh.write("old\n")
            self.assertEqual(g.main(["--source", src, "--out", out]), 1)
            with open(out) as fh:
                self.assertEqual(fh.read(), "old\n")

    def test_writes_the_file(self):
        with tempfile.TemporaryDirectory() as d:
            src, out = os.path.join(d, "src"), os.path.join(d, "out.conf")
            rows = [f"apnic|CN|ipv4|10.{i // 256}.{i % 256}.0|256|20110414|allocated" for i in range(1200)]
            with open(src, "w") as fh:
                fh.write("\n".join(rows))
            self.assertEqual(g.main(["--source", src, "--out", out]), 0)
            with open(out) as fh:
                body = [l for l in fh.read().splitlines() if not l.startswith("#")]
            # Adjacent /24 blocks are written as given (one line per APNIC record).
            self.assertEqual(len(body), 1200)
            self.assertEqual(body[0], "10.0.0.0/24 CN;")


if __name__ == "__main__":
    unittest.main()
