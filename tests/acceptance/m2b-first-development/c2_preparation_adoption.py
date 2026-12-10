"""Optional Chromium evidence for the canonical formal-adoption PostgreSQL case."""
from contextlib import closing
import http.client
import json
import os
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import sys
import threading
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright
from formal_budget import act, formal_order_page

payload = json.load(sys.stdin)
api = urlparse(payload["origin"])
assert api.scheme == "http" and api.hostname == "127.0.0.1" and api.port
out = Path(os.environ["DX_C2_ADOPTION_BROWSER_EVIDENCE"])
assert out.is_absolute() and out.is_dir()
dist = Path("apps/web/dist").resolve()
assert (dist / "index.html").is_file()


class OriginalWeb(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(dist), **kwargs)

    def log_message(self, *_):
        pass

    def upstream(self):
        with closing(http.client.HTTPConnection(api.hostname, api.port, timeout=12)) as connection:
            body = self.rfile.read(int(self.headers.get("Content-Length", "0")))
            headers = {k: v for k, v in self.headers.items() if k.lower() not in ("connection", "accept-encoding", "content-length")}
            connection.request(self.command, self.path.removeprefix("/api"), body or None, headers)
            response = connection.getresponse()
            result = response.read()
            self.send_response(response.status)
            for key, value in response.getheaders():
                if key.lower() not in ("connection", "transfer-encoding", "content-length"):
                    self.send_header(key, value)
            self.send_header("Content-Length", str(len(result)))
            self.end_headers()
            try:
                self.wfile.write(result)
            except BrokenPipeError:
                pass

    def do_GET(self):
        if self.path.startswith("/api/"):
            return self.upstream()
        if self.path.startswith("/ui/"):
            self.path = "/index.html"
        return super().do_GET()

    do_POST = upstream


with ThreadingHTTPServer(("127.0.0.1", int(payload["webPort"])), OriginalWeb) as server:
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        base = f"http://127.0.0.1:{server.server_port}"
        with sync_playwright() as runtime:
            browser = runtime.chromium.launch(executable_path="/usr/bin/chromium", args=["--no-sandbox", "--disable-background-networking"])
            try:
                context = browser.new_context(viewport={"width": 1440, "height": 980}, service_workers="block")
                context.add_cookies([{"name": "dx_rework_session", "value": payload["session"], "url": base, "httpOnly": True, "sameSite": "Lax"}])
                context.route("**/*", lambda route: route.continue_() if urlparse(route.request.url).netloc == f"127.0.0.1:{server.server_port}" else route.abort())
                page = context.new_page()
                page.set_default_timeout(14000)
                preview = formal_order_page(page, base, payload["sourceId"], payload["due"])
                assert preview.json()["feasibility"] == "sufficient"
                confirmed = act(page, "确认正式下单", "POST", "/confirm")
                expect(page.get_by_text("正式母单已确认", exact=True)).to_be_visible()
                page.screenshot(path=str(out / "original-formal-order-confirmed.png"), full_page=True)
                order = confirmed.json()
                (out / "original-formal-order-browser.json").write_text(json.dumps({
                    "originalPage": urlparse(page.url).path + "?" + urlparse(page.url).query,
                    "confirmationPath": urlparse(confirmed.url).path, "http": confirmed.status,
                    "order": order, "chromiumVersion": browser.version,
                }, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
                print(json.dumps({"order": order, "command": confirmed.request.post_data_json,
                                  "key": confirmed.request.headers["idempotency-key"]}, ensure_ascii=False))
            finally:
                browser.close()
    finally:
        server.shutdown()
