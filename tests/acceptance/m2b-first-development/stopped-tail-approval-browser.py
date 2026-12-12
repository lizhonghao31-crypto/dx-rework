"""One real admitted order, from its original stopped-mode tail task to its first V1."""
from io import BytesIO
from pathlib import Path
from urllib.parse import urlparse, parse_qs
from urllib.request import urlopen
from uuid import uuid4
import json
import os
import time

from PIL import Image
from playwright.sync_api import sync_playwright, expect

root = Path.cwd()
raw = root / "raw"
phase = os.environ["PROOF_PHASE"]
prepared = json.loads((raw / "browser-before.json").read_text())
order = prepared["original"]
sid, oid, tail_id = (order[key] for key in ("sourceId", "orderId", "taskId"))
style = "PILOTMTT2027P02-002"
old_source, old_order = "56e6f022-2ad0-4c0d-a586-df2b842eacb7", "58ef3fc5-0d57-46db-8496-459919f2eb21"
execution = f"/api/digital-production/sources/{sid}/execution"
tail = f"{execution}/tail-check/{tail_id}"
route, comments = execution + "/route", execution + "/technical/comments"
tasks = "/api/digital-production/tasks/"
instruction = f"/api/digital-production/orders/{oid}/instruction"
bulk = f"/api/digital-production/orders/{oid}/bulk-preparation"
out = raw / f"browser-{phase}.json"
proof = {"binding": order, "network": [], "actors": {}, "results": {}}
namespace = {}
exec((root / "web-proxy.py").read_text(), namespace)
site = namespace["site"](root / "checkout/apps/web/dist", int(os.environ["DX_BOARD_WEB_PORT"]), int(os.environ["PORT"]))
origin = f"http://127.0.0.1:{site.server_port}"
service = f"http://127.0.0.1:{os.environ['PORT']}"
default_approval = {"roundNumber":1,"scopeRef":"整款","expectedVersion":0,"isFinal":True,"decision":"approved",
                    "text":"停收同一双 PO 原样板实际获得认可","evidenceRefs":[],"evidenceNote":"同一隔离订单",
                    "occurredAt":None,"actualTime":{"precision":"current"}}

def http(page, path, method="GET", data=None, key=None):
    headers = {"origin": origin, **({"idempotency-key": key} if key else {})}
    response = page.request.fetch(origin + path, method=method, data=data, headers=headers, max_redirects=0)
    proof["network"].append([method, path, response.status])
    return response

def ok(response):
    assert response.status == 200, (response.status, response.text()[:400])
    return response.json()

def version(path):
    with urlopen(service + path, timeout=2) as response:
        return json.load(response)

def screenshot(page, label):
    page.screenshot(path=str(raw / f"{phase}-{label}.png"))

def todo(page, title, click=True):
    page.goto(origin + "/ui/my-tasks?module=digital_production", wait_until="domcontentloaded")
    row = page.locator(".my-todo-row").filter(has_text=style).filter(has_text=title)
    if not click:
        page.wait_for_load_state("networkidle")
        expect(row).to_have_count(0)
        return None
    expect(row).to_have_count(1)
    row.click()
    return parse_qs(urlparse(page.url).query)["task"][0]

def submitted(page, path, click, method="POST"):
    with page.expect_response(lambda r: r.request.method == method and urlparse(r.url).path == path, timeout=20000) as pending:
        click()
    res = pending.value
    proof["network"].append([method, path, res.status])
    return res

def repeat_once(page, path, result, payload=None, second_status=409):
    data = result.request.post_data_json
    key = result.request.headers["idempotency-key"]
    response = ok(result)
    assert ok(http(page, path, "POST", data, key)) == response
    assert http(page, path, "POST", payload or data, str(uuid4())).status == second_status
    return response

checks = []
def case(name, run):
    error = None
    try:
        run()
    except Exception as problem:
        error = str(problem).replace("\n"," ")[:500]
    checks.append(error is None)
    print(f"{'ok' if error is None else 'not ok'} {len(checks)} - {name}",flush=True)
    if error:
        print("# " + error,flush=True)
        proof["results"]["failure"] = error
    return error is None

try:
    print("TAP version 13", flush=True)
    for _ in range(100):
        try:
            if version("/health/ready")["status"] == "ready":
                break
        except OSError:
            time.sleep(.2)
    else:
        raise RuntimeError("normal service did not start")
    proof["version"] = version("/version")
    assert proof["version"]["gitSha"] == os.environ["GIT_SHA"]
    assert os.environ["NODE_ENV"] == "development" and not os.getenv("DX_C2_TAIL_REVIEW_LOCAL")
    with sync_playwright() as play:
        browser = play.chromium.launch(executable_path=os.getenv("DX_CHROMIUM","/usr/bin/chromium"),
          args=["--no-sandbox","--disable-dev-shm-usage","--disable-background-networking"])
        proof["chromium"] = browser.version
        def login(alias, role):
            context = browser.new_context(viewport={"width":1480,"height":1100},ignore_https_errors=True,service_workers="block")
            context.route("**/*",lambda r:r.continue_() if urlparse(r.request.url).hostname in ("127.0.0.1","local-oss.localhost") else r.abort())
            page = context.new_page()
            page.set_default_timeout(10000)
            ok(http(page,"/api/auth/mobile","POST",{"code":"isolated:"+alias+":"+str(uuid4())}))
            actor = ok(http(page,"/api/auth/me"))["user"]
            assert not actor["isRoot"] and role in actor["businessRoles"]
            proof["actors"][alias] = actor["id"]
            return page
        inspector = login("other","pattern_room_tail_inspector")
        designer = login("designer","sample_designer")
        assert proof["actors"]["other"] == order["inspectorId"]
        assert proof["actors"]["designer"] == prepared["actors"]["designer"]
        prior_command = prepared["preparedUiCommand"]
        if phase == "off":
            def off_boundaries():
                assert http(inspector,tasks+tail_id).status == 404
                assert http(inspector,tail).status == 404
                assert http(inspector,route,"POST",prior_command["body"],prior_command["key"]).status == 404
                assert http(designer,comments,"POST",default_approval,"off-scope").status == 404
            case("OFF keeps the former tail approval and review entry closed",off_boundaries)
        else:
            assert ok(http(inspector,"/api/digital-production/pilot-state"))["mode"] == "stopped"
            def complete_tail():
                assert todo(inspector,"板房尾查") == tail_id
                task = ok(http(inspector,tail))
                assert task["taskId"] == tail_id and task["sourceId"] == sid and task["state"] == "ready"
                assert task["measurementBasis"]["artifact"] == prior_command["body"]["expectedArtifact"]
                if not task["canSubmit"]:
                    screenshot(inspector,"original-tail-readonly")
                    res = http(inspector,route,"POST",prior_command["body"],prior_command["key"])
                    proof["results"]["red"] = {"canSubmit":False,"write":res.status,"error":res.json()}
                    raise AssertionError(f"Original form is read-only and exact original command returned {res.status}")
                assert http(designer,comments,"POST",default_approval,"before-tail").status == 404
                assert http(designer,route,"POST",prior_command["body"],"wrong-tail-role").status == 404
                expect(inspector.get_by_role("button",name="确认尾查通过",exact=True)).to_be_visible()
                for row in task["measurementBasis"]["table"]["measurements"]:
                    for size,value in zip(task["measurementBasis"]["table"]["sizes"],row["values"]):
                        inspector.get_by_label(f"{row['name']} {size} 实测").fill(value)
                picture = BytesIO()
                Image.new("RGB",(10,10),(59,145,83)).save(picture,format="PNG")
                with inspector.expect_response(lambda r:r.request.method=="POST" and r.url.endswith("/finalize"),timeout=20000) as upload:
                    inspector.get_by_label("选择尾查照片",exact=True).set_input_files({"name":"停收原尾查实办.png","mimeType":"image/png","buffer":picture.getvalue()})
                ok(upload.value)
                expect(inspector.get_by_text("停收原尾查实办.png · 已就绪")).to_be_visible()
                screenshot(inspector,"original-tail-form")
                inspector.get_by_label("尾查说明",exact=True).fill("隔离验证：停收后同一份纸样的胸围实测")
                reply = submitted(inspector,route,lambda:inspector.get_by_role("button",name="确认尾查通过",exact=True).click())
                receipt = repeat_once(inspector,route,reply)
                assert receipt["taskId"] == tail_id and receipt["state"] == "completed"
                loaded = ok(http(inspector,tail))
                assert loaded["state"] == "completed"
                assert loaded["result"]["attachmentIds"] == reply.request.post_data_json["attachmentIds"]
                with inspector.expect_response(lambda r:"/attachments/" in r.url and r.status==302,timeout=12000):
                    inspector.get_by_role("link",name="下载尾查照片 1",exact=True).click(no_wait_after=True)
                proof["results"]["tail"] = {"receipt":receipt,"readback":loaded,"post":reply.request.post_data_json}
                screenshot(inspector,"same-tail-completed")
            tail_done = case("Original assigned inspector submits the same admitted tail during stopped intake",complete_tail)
            if tail_done:
                def approve():
                    next_id = proof["results"]["tail"]["receipt"]["nextTaskId"]
                    assert todo(designer,"最终设计确认") == next_id
                    assert http(inspector,comments,"POST",default_approval,"wrong-designer").status == 404
                    assert http(designer,comments.replace(sid,old_source),"POST",default_approval,"old-order-unadmitted").status == 404
                    assert http(designer,comments.replace(sid,old_source)).status == 404
                    for payload in ({**default_approval,"isFinal":False,"decision":"noted"},{**default_approval,"decision":"changes_required"}):
                        assert http(designer,comments,"POST",payload,str(uuid4())).status == 404
                    designer.get_by_role("link",name="打开本单客户评语").click()
                    panel = designer.get_by_role("region",name="客户评语")
                    expect(panel.get_by_role("button",name="保存评语",exact=True)).to_have_count(0)
                    expect(panel.get_by_role("button",name="登记最终批复：需修改",exact=True)).to_have_count(0)
                    panel.get_by_label("评语",exact=True).fill(default_approval["text"])
                    panel.get_by_label("依据说明",exact=True).fill(default_approval["evidenceNote"])
                    panel.get_by_label("实际反馈时间",exact=True).select_option("current")
                    screenshot(designer,"original-designer-approval-only")
                    def submit():
                        panel.get_by_role("button",name="登记最终批复：认可",exact=True).click()
                        designer.get_by_role("dialog").get_by_role("button",name="确认",exact=True).click()
                    result = submitted(designer,comments,submit)
                    approval_data=result.request.post_data_json
                    receipt = repeat_once(designer,comments,result,{**approval_data,"expectedVersion":approval_data["expectedVersion"]+1})
                    expect(panel.get_by_text("第 1 版 · 客户认可",exact=True)).to_be_visible()
                    expect(panel.get_by_role("button",name="登记最终批复：认可",exact=True)).to_have_count(0)
                    todo(designer,"最终设计确认",click=False)
                    proof["results"]["approval"] = {"taskId":next_id,"receipt":receipt}
                approved = case("Original designer records only the first approval and sends one original size review",approve)
            else:
                approved = False
            if approved:
                def review_and_publish():
                    technician = login("worker","pattern_room_worker")
                    merch = login("merch","order_merchandiser")
                    manager = login("manager","production_management")
                    receipt = proof["results"]["approval"]["receipt"]
                    review_id = receipt["reviewTaskId"]
                    assert todo(technician,"纸样尺寸复核") == review_id
                    read_review = execution + "/technical/size-reviews/" + review_id
                    write_review = execution + "/technical/size-review"
                    item = ok(http(technician,read_review))
                    assert item["comment"]["commentId"] == receipt["commentId"] and item["canReuse"]
                    proof["results"]["originalSizeReview"] = {"taskId":review_id,"paper":item["candidate"]}
                    technician.get_by_label("复核说明",exact=True).fill("原纸样同版，沿用胸围98")
                    screenshot(technician,"original-technician-received")
                    result = submitted(technician,write_review,lambda:technician.get_by_role("button",name="确认沿用原纸样",exact=True).click())
                    reviewed = repeat_once(technician,write_review,result)
                    expect(technician.get_by_text("已复核：原纸样同版，沿用胸围98",exact=True)).to_be_visible()
                    before = ok(http(merch,instruction))
                    assert before["readiness"]["finalReasons"] == [] and before["publishedVersion"] is None
                    merch.goto(origin+"/ui/digital-production?instruction="+oid,wait_until="domcontentloaded")
                    if before["version"]==0:
                        for field,value in (("款名","隔离 C2-002 双 PO"),("类型","夹克"),("制单日期","2027-01-11")):
                            merch.get_by_label(field,exact=True).fill(value)
                        merch.get_by_label("预缩要求",exact=True).select_option("无需预缩")
                        merch.get_by_label("备注",exact=True).fill("停收后同一尾查、认可、尺寸复核首发")
                        merch.get_by_role("button",name="采用当前技术尺寸表",exact=True).click()
                        ok(submitted(merch,instruction,lambda:merch.get_by_role("button",name="保存草稿",exact=True).click(),method="PUT"))
                    publish = submitted(merch,instruction+"/publish",lambda:merch.get_by_role("button",name="发布大货制单",exact=True).click())
                    assert ok(publish) == {"publishedVersion":1}
                    assert ok(http(merch,instruction+"/publish","POST",publish.request.post_data_json,publish.request.headers["idempotency-key"])) == {"publishedVersion":1}
                    manager.goto(origin+"/ui/digital-production?bulk="+oid,wait_until="domcontentloaded")
                    pane = manager.get_by_role("region",name="原已发布大货制单")
                    expect(pane.get_by_role("heading",name="已发布大货制单 · 第 1 版")).to_be_visible()
                    expect(pane.get_by_text("98",exact=True)).to_be_visible()
                    stored = ok(http(manager,bulk))["publishedInstruction"]
                    assert stored["order"]["productionOrderId"] == oid and stored["version"] == 1
                    assert stored["basis"]["fabric"]["reportId"] == order["existingFabric"]
                    screenshot(manager,"formal-v1-readback")
                    proof["results"]["published"] = {"reviewed":reviewed,"version":stored["version"],"production":stored}
                case("Original technician receives and completes review then merchandiser publishes the same V1",review_and_publish)

                def intake_closed():
                    new = {"developmentType":"头版","temporaryStyleNo":"TAIL-STOP-NO-NEW","numbering":{
                        "kind":"development","customerCode":None,"productGroup":"男装","salesYear":2027,"salesSeries":"P02"}}
                    assert http(designer,"/api/digital-production/sources/numbered-drafts","POST",new,"stop-no-new").status==409
                    merch = login("merch","order_merchandiser")
                    old_path=instruction.replace(oid,old_order)
                    old = ok(http(merch,old_path))
                    assert old["canEdit"] and old["publishedVersion"] is None
                    proof["results"]["oldDraft"] = old["version"]
                case("Stopped keeps new intake closed and preserves the legacy order draft",intake_closed)
        browser.close()
finally:
    out.write_text(json.dumps(proof,ensure_ascii=False,indent=2)+"\n")
    site.shutdown()
print(f"1..{len(checks)}\n# tests {len(checks)}\n# pass {sum(checks)}\n# fail {len(checks)-sum(checks)}\n# skipped 0",flush=True)
raise SystemExit(0 if checks and all(checks) else 1)
