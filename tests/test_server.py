"""离线验证局域网预览服务，不实际抓取余额。"""

import json
import subprocess
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from http.client import HTTPConnection
from pathlib import Path
from unittest.mock import patch

import server


class ServerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        root = Path(tmp.name).resolve()
        for name in ["index.html", "data.js", "js/app.js", "css/main.css", "assets/mark.svg",
                     ".git/config", "deepseek_config.json", "tests/spec.js", "js/a.py"]:
            target = root / name
            target.parent.mkdir(exist_ok=True)
            target.write_text(name, encoding="utf-8")

        for override in [patch.object(server, "ROOT", root),
                         patch.object(server.Handler, "log_message")]:
            override.start()
            cls.addClassCleanup(override.stop)
        httpd = server.ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        cls.address = httpd.server_address
        thread = threading.Thread(target=httpd.serve_forever, args=(0.05,))
        thread.start()
        cls.addClassCleanup(httpd.server_close)
        cls.addClassCleanup(thread.join)
        cls.addClassCleanup(httpd.shutdown)

    def request(self, path, method="GET", **headers):
        connection = HTTPConnection(*self.address, timeout=3)
        try:
            connection.request(method, path, headers=headers)
            response = connection.getresponse()
            return response.status, response.read()
        finally:
            connection.close()

    def test_assets_and_query_parameters(self):
        self.assertEqual(self.request("/?v=1"), (200, b"index.html"))
        for name in ["data.js", "js/app.js", "css/main.css", "assets/mark.svg"]:
            with self.subTest(name=name):
                self.assertEqual(self.request(f"/{name}?v=2"), (200, name.encode()))

    def test_private_files_and_directories_are_not_served(self):
        for path in ["/.git/config", "/deepseek_config.json", "/tests/spec.js",
                     "/js/", "/js/a.py", "/js/../deepseek_config.json"]:
            for method in ["GET", "HEAD"]:
                with self.subTest(path=path, method=method):
                    self.assertEqual(self.request(path, method)[0], 404)

    @patch("server.subprocess.run")
    def test_refresh_handles_timeout_and_releases_lock(self, run):
        run.side_effect = [subprocess.TimeoutExpired("script", 120),
                           subprocess.CalledProcessError(1, "script"), None]
        for status in [504, 500, 200]:
            actual, body = self.request("/api/refresh-deepseek")
            self.assertEqual(actual, status)
            self.assertEqual(json.loads(body)["ok"], status == 200)

    @patch("server.subprocess.run")
    def test_concurrent_refresh_does_not_block_assets_or_spawn_twice(self, run):
        started = threading.Event()
        release = threading.Event()

        def refresh(*args, **kwargs):
            started.set()
            release.wait(3)

        run.side_effect = refresh
        path = "/api/refresh-deepseek"
        with ThreadPoolExecutor(max_workers=1) as pool:
            first = pool.submit(self.request, path)
            try:
                self.assertTrue(started.wait(2))
                self.assertEqual(self.request("/data.js")[0], 200)
                self.assertEqual(self.request(path)[0], 409)
                run.assert_called_once()
            finally:
                release.set()
            self.assertEqual(first.result()[0], 200)

    @patch("server.subprocess.run")
    def test_refresh_rejects_cross_site_requests(self, run):
        result = self.request("/api/refresh-deepseek", **{"Sec-Fetch-Site": "cross-site"})
        self.assertEqual(result[0], 403)
        run.assert_not_called()


if __name__ == "__main__":
    unittest.main()
