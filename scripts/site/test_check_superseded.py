import unittest

from scripts.site.check_superseded import decide

A, B = "a" * 40, "b" * 40
PATH = ".github/workflows/deploy-site.yml"


def run(**over):
    return {"id": 2, "head_sha": B, "status": "queued", "path": PATH, **over}


class Superseded(unittest.TestCase):
    def test_the_tip_of_main_is_current(self):
        self.assertEqual(decide(A, A, None, "1"), "current")
        self.assertEqual(decide(A, A, [run()], "1"), "current")

    def test_a_later_waiting_run_for_the_new_tip_takes_over(self):
        for status in ("queued", "in_progress", "waiting", "pending", "requested"):
            self.assertEqual(decide(A, B, [run(status=status)], "1"), "superseded", status)
        self.assertEqual(decide(A, B, [run(path=PATH + "@refs/heads/main")], "1"), "superseded")

    def test_nobody_in_sight_is_not_a_reason_to_stop(self):
        self.assertEqual(decide(A, B, [], "1"), "unknown")
        self.assertEqual(decide(A, B, None, "1"), "unknown", "GitHub could not be asked")
        self.assertEqual(decide(A, B, [run(status="completed")], "1"), "unknown", "it already ended")
        self.assertEqual(decide(A, B, [run(head_sha="c" * 40)], "1"), "unknown", "a run for another commit")
        self.assertEqual(decide(A, B, [run(path=".github/workflows/llm-check.yml")], "1"), "unknown", "a workflow that publishes nothing")
        self.assertEqual(decide(A, B, [run(id=1)], "1"), "unknown", "this run itself")
        self.assertEqual(decide(A, B, ["odd", None], "1"), "unknown")

    def test_what_cannot_be_read_is_unknown(self):
        self.assertEqual(decide(A, None, None, "1"), "unknown")
        self.assertEqual(decide(A, "not a commit", None, "1"), "unknown")
        self.assertEqual(decide("", A, None, "1"), "unknown")


if __name__ == "__main__":
    unittest.main()
