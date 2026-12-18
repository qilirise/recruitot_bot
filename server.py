#!/usr/bin/env python3
"""27 秋招局域网预览服务。运行 python server.py [端口]，默认端口 8000。"""

import argparse
import json
import re
import subprocess
import sys
import webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Lock

ROOT = Path(__file__).resolve().parent
PUBLIC_FILES = {
    "/index.html", "/tracked.html", "/login.html", "/account_manager.html",
    "/auth.js", "/cloud.js", "/data.js", "/data_source2.js",
    "/deepseek_usage.js", "/offershow_data.js",
}
ASSET = re.compile(r"/(?:js/[\w-]+\.js|css/[\w-]+\.css|assets/[\w-]+\.svg)")
REFRESH_LOCK = Lock()


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def send_head(self):
        """GET 和 HEAD 共用白名单，禁止目录列表、源码、配置及链接到其他文件。"""
        path = self.path.partition("?")[0]
        if path == "/":
            self.path = path = "/index.html"
        if path in PUBLIC_FILES or ASSET.fullmatch(path):
            target = ROOT / path[1:]
            if target.is_file() and target.resolve() == target:
                return super().send_head()
        self.send_error(404)
        return None

    def do_GET(self):
        if self.path.partition("?")[0] != "/api/refresh-deepseek":
            return super().do_GET()
        if self.headers.get("Sec-Fetch-Site") in {"cross-site", "same-site"}:
            return self._reply(403, "仅允许同源刷新")
        if not REFRESH_LOCK.acquire(blocking=False):
            return self._reply(409, "正在刷新中")
        try:
            # 子进程的诊断信息只输出到本地控制台。
            subprocess.run([sys.executable, "fetch_deepseek.py"],
                           cwd=ROOT, check=True, timeout=120)
        except subprocess.TimeoutExpired:
            return self._reply(504, "刷新超时")
        except (OSError, subprocess.CalledProcessError):
            return self._reply(500, "刷新失败，请检查本地服务日志")
        finally:
            REFRESH_LOCK.release()
        self._reply(200, "刷新完成")

    def _reply(self, status, message):
        body = json.dumps({"ok": status == 200, "output": message},
                          ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("port", type=int, nargs="?", default=8000)
    parser.add_argument("--open", action="store_true", help="启动后自动打开本地预览")
    args = parser.parse_args()
    with ThreadingHTTPServer(("0.0.0.0", args.port), Handler) as server:
        url = f"http://127.0.0.1:{server.server_port}/"
        print(f"本地预览 {url}  (Ctrl+C 停止局域网分享)")
        if args.open:
            webbrowser.open(url)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            print("\n已停止")


if __name__ == "__main__":
    main()
