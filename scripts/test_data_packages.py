import email.message
import io
import os
import unittest
import urllib.error
import urllib.request
from unittest import mock

from scripts import data_packages as dp

RELEASE = "https://github.com/owner/repo/releases/download/journals-data/journals-site.json"


def http_error(code, error_code=None):
    headers = email.message.Message()
    if error_code:
        headers["X-Error-Code"] = error_code
    return urllib.error.HTTPError("https://hf.example/x", code, "Not Found" if code == 404 else "Unauthorized", headers, io.BytesIO(b""))


class Answer(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


class SplitTest(unittest.TestCase):
    def test_package_and_file_of_a_release_address(self):
        self.assertEqual(dp.split(RELEASE), ("journals-data", "journals-site.json"))
        self.assertEqual(dp.split("https://github.com/o/r/releases/download/research-data/research-manifest.json"),
                         ("research-data", "research-manifest.json"))

    def test_other_addresses_are_refused(self):
        with self.assertRaises(ValueError):
            dp.split("https://example.com/journals-site.json")


class FetchTest(unittest.TestCase):
    def test_without_the_dataset_only_the_release_is_read(self):
        with mock.patch.dict(os.environ, {"HF_DATA_REPO": ""}), \
                mock.patch.object(dp, "public", return_value=b"public") as public, \
                mock.patch.object(dp, "private") as private:
            self.assertEqual(dp.fetch(RELEASE, agent="iqf-journals"), b"public")
        public.assert_called_once_with(RELEASE, "iqf-journals", 60)
        private.assert_not_called()

    def test_with_the_dataset_the_private_copy_is_read_first(self):
        with mock.patch.dict(os.environ, {"HF_DATA_REPO": "owner/data"}), \
                mock.patch.object(dp, "public") as public, \
                mock.patch.object(dp, "private", return_value=b"private") as private:
            self.assertEqual(dp.fetch(RELEASE), b"private")
        private.assert_called_once_with("owner/data", "journals-data", "journals-site.json", "iqf-packages", 60)
        public.assert_not_called()

    def test_a_file_the_dataset_lacks_comes_from_the_release(self):
        with mock.patch.dict(os.environ, {"HF_DATA_REPO": "owner/data"}), \
                mock.patch.object(dp, "public", return_value=None) as public, \
                mock.patch.object(dp, "private", return_value=None):
            self.assertIsNone(dp.fetch(RELEASE))
        public.assert_called_once()

    def test_a_dataset_that_cannot_be_read_is_never_taken_for_no_data(self):
        with mock.patch.dict(os.environ, {"HF_DATA_REPO": "owner/data"}), \
                mock.patch.object(dp, "public") as public, \
                mock.patch.object(dp, "private", side_effect=dp.DataPackageError("no")):
            with self.assertRaises(dp.DataPackageError):
                dp.fetch(RELEASE)
        public.assert_not_called()


class PrivateTest(unittest.TestCase):
    def read(self, open_url, env=None):
        with mock.patch.dict(os.environ, {"HF_TOKEN": "secret", "HF_ENDPOINT": "", **(env or {})}):
            return dp.private("owner/data", "journals-data", "journals-site.json", open_url=open_url)

    def test_reads_the_file_with_the_token(self):
        seen = []

        def open_url(request, timeout):
            seen.append(request)
            return Answer(b"body")

        self.assertEqual(self.read(open_url), b"body")
        self.assertEqual(seen[0].full_url, "https://huggingface.co/datasets/owner/data/resolve/main/journals-data/journals-site.json")
        self.assertEqual(seen[0].get_header("Authorization"), "Bearer secret")

    def test_another_address_for_hugging_face(self):
        seen = []

        def open_url(request, timeout):
            seen.append(request.full_url)
            return Answer(b"body")

        self.read(open_url, {"HF_ENDPOINT": "https://mirror.example/"})
        self.assertTrue(seen[0].startswith("https://mirror.example/datasets/owner/data/resolve/main/"))

    def test_a_missing_file_is_none(self):
        def open_url(request, timeout):
            raise http_error(404, "EntryNotFound")

        self.assertIsNone(self.read(open_url))

    def test_a_dataset_the_token_cannot_see_is_an_error(self):
        # Hugging Face answers 404 here too; only the header tells it from a missing file.
        for error in (http_error(404, "RepoNotFound"), http_error(404), http_error(401), http_error(403, "GatedRepo")):
            def open_url(request, timeout, error=error):
                raise error

            with self.assertRaises(dp.DataPackageError) as caught:
                self.read(open_url)
            self.assertNotIn("secret", str(caught.exception))

    def test_a_network_failure_is_an_error(self):
        def open_url(request, timeout):
            raise urllib.error.URLError("timed out")

        with self.assertRaises(dp.DataPackageError):
            self.read(open_url)

    def test_no_token_is_an_error(self):
        with mock.patch.object(dp, "token", return_value=""):
            with self.assertRaises(dp.DataPackageError):
                dp.private("owner/data", "journals-data", "journals-site.json", open_url=lambda *a, **k: Answer(b""))


class RedirectTest(unittest.TestCase):
    def redirect(self, target):
        request = urllib.request.Request("https://huggingface.co/datasets/o/d/resolve/main/p/f",
                                         headers={"Authorization": "Bearer secret", "User-Agent": "iqf"})
        return dp._SameHostAuth().redirect_request(request, io.BytesIO(b""), 302, "Found", email.message.Message(), target)

    def test_the_token_does_not_follow_a_redirect_to_another_host(self):
        new = self.redirect("https://cdn.example/signed?x=1")
        self.assertIsNone(new.get_header("Authorization"))
        self.assertEqual(new.get_header("User-agent"), "iqf")

    def test_the_token_stays_on_the_same_host(self):
        self.assertEqual(self.redirect("https://huggingface.co/api/resolve-cache/x").get_header("Authorization"), "Bearer secret")


class ReleaseScriptsTest(unittest.TestCase):
    def test_every_package_script_reads_through_this_module(self):
        from scripts.arxiv_radar import study_release
        from scripts.conferences import release as conferences
        from scripts.journals import release as journals
        from scripts.news import release as news
        from scripts.overseas import release as overseas
        from scripts.research import release as research

        for module, agent in ((journals, "iqf-journals"), (conferences, "iqf-conferences"), (overseas, "iqf-overseas"),
                              (news, "iqf-news"), (research, "iqf-research"), (study_release, "iqf-arxiv-study")):
            with mock.patch.object(dp, "fetch", return_value=b"x") as fetch:
                self.assertEqual(module.fetch(RELEASE), b"x")
            self.assertEqual(fetch.call_args.args[0], RELEASE)
            self.assertEqual(fetch.call_args.kwargs["agent"], agent)


if __name__ == "__main__":
    unittest.main()
