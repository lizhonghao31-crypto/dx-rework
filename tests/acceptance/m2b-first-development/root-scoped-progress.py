"""Original follow-up directory to mother progress, on a synthetic Root-created native order.

Requires a loopback, normally started application with a local mock DingTalk login,
and a fixture made through the original entry points. The check never writes business
data. Run the identical file for both old and fixed application versions.
"""
from pathlib import Path
from urllib.parse import urlparse, parse_qs, urlencode
from uuid import uuid4
import json
import os
import sys

from playwright.sync_api import sync_playwright, expect

origin, fixture_path, output = sys.argv[1:]
assert urlparse(origin).scheme == "http" and urlparse(origin).hostname in ("127.0.0.1", "localhost")
f = json.loads(Path(fixture_path).read_text())
out = Path(output)
out.mkdir(parents=True, exist_ok=True)
mother, execution, decision, report = [f[key] for key in ("mother", "execution", "decision", "report")]
qs = urlencode({"motherOrderId": mother, "factoryDecisionId": decision})
api = "/api/production-dashboard"
proof = {"fixture": f, "checks": {}, "apiCalls": []}
tests = []

def record(name, body):
    errors = []
    folder = out / ("case-" + str(len(tests) + 1) + ".png")
    try:
        body()
    except Exception as exc:
        errors.append(str(exc).replace("\n", " ")[:420])
        if not pg.is_closed():
            pg.screenshot(path=str(folder))
    tests.append(not errors)
    print(("ok " if not errors else "not ok ") + str(len(tests)) + " - " + name, flush=True)
    if errors:
        print("# " + errors[0], flush=True)

def get(pg, path):
    r = pg.request.get(origin + path)
    proof["apiCalls"].append({"path": path, "status": r.status})
    return r

def expect_get(pg, path, action):
    with pg.expect_response(lambda r: r.request.method == "GET" and urlparse(r.url).path == path) as response:
        action()
    r = response.value
    proof["apiCalls"].append({"path": path, "query":parse_qs(urlparse(r.url).query),"status":r.status})
    return r

try:
    print("TAP version 13", flush=True)
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.environ.get("DX_CHROMIUM", "/usr/bin/chromium"),
                                    args=["--no-sandbox", "--disable-dev-shm-usage", "--disable-background-networking"])
        proof["chromium"] = browser.version

        def login(alias, role):
            ctx = browser.new_context(viewport={"width": 1440, "height": 1010}, service_workers="block")
            ctx.route("**/*", lambda route: route.continue_() if urlparse(route.request.url).hostname == urlparse(origin).hostname else route.abort())
            page = ctx.new_page()
            page.set_default_timeout(10000)
            res = page.request.post(origin + "/api/auth/mobile", data={"code":"isolated:"+alias+":"+str(uuid4())}, headers={"origin":origin})
            assert res.ok, (alias, res.status)
            me = get(page, "/api/auth/me").json()["user"]
            assert role in me["businessRoles"] and (role != "order_merchandiser" or not me["isRoot"]), me
            return page, me

        pg, me = login(f["ownerAlias"], "order_merchandiser")
        assert me["id"] == f["owner"] and me["id"] != f["rootCreator"]
        proof["version"] = get(pg, "/api/version").json()
        row = pg.locator(f'tr[data-order-id="{mother}"]')
        link = row.get_by_role("link", name="生产进度", exact=True)
        state = {}

        def actual_list():
            pg.goto(origin + "/ui/digital-production?" + urlencode({"workspace":"merchandiser","search":f["po"],"page":1}), wait_until="domcontentloaded")
            expect(link).to_be_visible()
            r = expect_get(pg, api, link.click)
            data = r.json()
            proof["checks"]["assignedList"] = {"status":r.status,"totalCount":data.get("totalCount"),"scope":data.get("scope"),"items":[item["order"]["productionOrderId"] for item in data.get("items",[])]}
            assert r.ok and parse_qs(urlparse(r.url).query) == {"motherOrderId":[mother],"page":["1"]}
            state["list"] = data
            if not data["items"]:
                expect(pg.get_by_text("本单在当前条件下暂无生产记录", exact=True)).to_be_visible()
            assert [item["order"]["productionOrderId"] for item in data["items"]] == [execution], proof["checks"]["assignedList"]
            assert data["scope"]["factories"][0]["factoryDecisionId"] == decision
            assert data["items"][0]["progress"]["completedQuantity"] == f["quantity"]
            assert any(event["id"] == report and event["quantity"] == f["quantity"] for event in data["events"])
            pg.screenshot(path=str(out / "assigned-original-list.png"))

        record("Primary merchandiser sees the Root-created mother execution from the original row", actual_list)

        def actual_detail():
            report_link = pg.get_by_role("link", name="查看本次生产详情", exact=True)
            clicked = bool(report_link.count())
            if clicked:
                res = expect_get(pg, api + "/" + execution, report_link.click)
            else:
                res = get(pg, api + "/" + execution + "?" + qs)
            proof["checks"]["assignedDetail"] = {"status":res.status,"fromVisibleOriginalLink":clicked}
            assert res.ok, (res.status, res.text()[:300])
            assert clicked
            result = res.json()
            d = result["detail"]
            assert result["scope"] == {"motherOrderId":mother,"factoryDecisionId":decision}
            assert d["order"]["productionOrderId"] == execution and not d["canReport"] and not d["canCorrect"]
            assert any(x["reportId"] == report and x["quantity"] == f["quantity"] and x["effective"] for x in d["history"])
            proof["checks"]["assignedDetail"].update({"report":report,"quantity":f["quantity"],"canReport":d["canReport"],"canCorrect":d["canCorrect"]})
            pg.get_by_text("生产上报与修正历史（1 条）", exact=True).click()
            expect(pg.get_by_text("· "+str(f["quantity"])+" 件", exact=False).last).to_be_visible()
            pg.screenshot(path=str(out / "assigned-original-detail.png"))
            pg.get_by_role("link", name="返回本单生产进度").click()
            pg.get_by_role("link", name="返回原查单结果").click()
            expect(pg.get_by_role("textbox", name="订单号或 PO")).to_have_value(f["po"])
            expect(link).to_be_focused()
            proof["checks"]["returned"] = {"po":f["po"],"row":mother,"focus":True}
            pg.screenshot(path=str(out / "assigned-original-return.png"))

        record("Same scoped detail reads the report read-only and returns focus to the original PO row", actual_detail)

        def isolation():
            other, user = login(f["otherAlias"], "order_merchandiser")
            assert user["id"] != me["id"]
            other.goto(origin+"/ui/digital-production?"+urlencode({"workspace":"merchandiser","search":f["po"],"page":1}))
            expect(other.get_by_text("没有符合当前搜索及授权范围的正式订单。", exact=False)).to_be_visible()
            assert other.locator(f'tr[data-order-id="{mother}"]').count() == 0
            l = get(other, api+"?motherOrderId="+mother)
            d = get(other, api+"/"+execution+"?"+qs)
            assert l.status == d.status == 404
            assert get(pg, api+"/"+execution+"?"+urlencode({"motherOrderId":mother,"factoryDecisionId":str(uuid4())})).status == 404
            proof["checks"]["unrelated"]={"actor":user["id"],"list":l.status,"detail":d.status}
            other.context.close()

        record("Unrelated merchandiser and a mismatched factory decision remain rejected", isolation)

        def old_dashboard():
            r = expect_get(pg, api, lambda:pg.goto(origin+"/ui/production-dashboard", wait_until="domcontentloaded"))
            old = r.json()
            d = get(pg, api+"/"+execution)
            assert r.ok and "scope" not in old and execution not in [i["order"]["productionOrderId"] for i in old["items"]]
            assert d.status == 404
            proof["checks"]["oldUnscoped"]={"list":r.status,"containsRootCreatedExecution":False,"detail":d.status}

        record("Old unscoped dashboard still uses creation ownership for the same merchandiser", old_dashboard)
        browser.close()
    passed = sum(tests)
    print(f"1..{len(tests)}\n# tests {len(tests)}\n# pass {passed}\n# fail {len(tests) - passed}\n# skipped 0", flush=True)
    sys.exit(0 if passed == len(tests) == 4 else 1)
finally:
    (out / "browser.json").write_text(json.dumps(proof, ensure_ascii=False, indent=2)+"\n")
