"""Real stopped-mode review and V1 handoff on an admitted synthetic order."""
from pathlib import Path
from urllib.parse import urlparse, parse_qs
from urllib.request import urlopen
from uuid import uuid4
import json
import os
import time
import sys

from playwright.sync_api import sync_playwright, expect

root = Path.cwd()
raw = root / "raw"
phase = os.environ["PROOF_PHASE"]
fixture = json.loads((raw / "browser-prepare.json").read_text())["reviewPending"]
oid, sid, task = (fixture[k] for k in ("orderId", "sourceId", "taskId"))
old = "58ef3fc5-0d57-46db-8496-459919f2eb21"
old_source = "56e6f022-2ad0-4c0d-a586-df2b842eacb7"
old_review = "742e7a0c-1b17-4b98-9980-8cd4914a52aa"
style = "PILOTMTT2027P02-002"
tech = f"/api/digital-production/sources/{sid}/execution/technical"
review = tech + "/size-review"
review_read = tech + "/size-reviews/" + task
task_read = "/api/digital-production/tasks/" + task
instruction = f"/api/digital-production/orders/{oid}/instruction"
publish = instruction + "/publish"
bulk = f"/api/digital-production/orders/{oid}/bulk-preparation"
out = raw / f"browser-{phase}.json"
proof = {"fixture":fixture,"requests":[],"tests":{}, "environment":{k:os.getenv(k) for k in
    ("NODE_ENV","FIRST_DEVELOPMENT_PILOT_MODE","FIRST_INSTRUCTION_PUBLISH_PILOT_ENABLED","DX_C2_TAIL_REVIEW_LOCAL","ACCEPTANCE_LAB_ENABLED")}}
ns={}
exec((root/"web-proxy.py").read_text(),ns)
site=ns["site"](root/"checkout"/"apps/web/dist",int(os.environ["DX_BOARD_WEB_PORT"]),int(os.environ["PORT"]))
origin=f"http://127.0.0.1:{site.server_port}"
service=f"http://127.0.0.1:{os.environ['PORT']}"
payload={"taskId":task,"expectedReviewVersion":1,"finalCommentId":fixture["comment"]["commentId"],
  "finalCommentVersion":fixture["comment"]["version"],"decision":"reuse","artifactSetId":fixture["artifact"]["artifactSetId"],
  "artifactVersion":fixture["artifact"]["version"],"note":"隔离验证：已接单停收后由原技术岗沿用本轮尺寸表"}
new_draft={"developmentType":"头版","temporaryStyleNo":"SIZE-STOP-NO-NEW","numbering":{"kind":"development","customerCode":None,
  "productGroup":"男装","salesYear":2027,"salesSeries":"P02"}}
drafts="/api/digital-production/sources/numbered-drafts"
checks = []
def result(name, fn):
    try:
        fn()
    except Exception as e:
        checks.append(False)
        print(f"not ok {len(checks)} - {name}", flush=True)
        print("# "+str(e).replace("\n"," ")[:420], flush=True)
        return False
    checks.append(True)
    print(f"ok {len(checks)} - {name}", flush=True)
    return True
def request(pg, path, method="GET", data=None, key=None):
    headers={"origin":origin}
    if key: headers["idempotency-key"]=key
    r=pg.request.fetch(origin+path,method=method,data=data,headers=headers,max_redirects=0)
    proof["requests"].append([method,path,r.status])
    return r
def ok(r, status=200):
    assert r.status==status,(r.status,r.text()[:350])
    return r.json()
def remote(path):
    with urlopen(service+path,timeout=2) as response:return json.load(response)
def take(pg,label):
    pg.screenshot(path=str(raw/(phase+"-"+label+".png")))
def await_response(pg,path,method,click):
    with pg.expect_response(lambda r: urlparse(r.url).path==path and r.request.method==method,timeout=20000) as incoming:
        click()
    proof["requests"].append([method,path,incoming.value.status])
    return incoming.value
def expected_publish(x):
    return {"expectedVersion":x["version"],"orderVersion":x["order"]["version"],
      "expectedDevelopmentBasis":x["developmentBasis"],"expectedReadinessRevision":x["readiness"]["revision"],
      "expectedPatternRevision":x["readiness"]["technicalRevision"]}
try:
    print("TAP version 13",flush=True)
    for _ in range(100):
        try:
            if remote("/health/ready")["status"]=="ready":break
        except OSError:time.sleep(.2)
    else:raise RuntimeError("normal service did not become ready")
    proof["version"]=remote("/version")
    assert proof["version"]["gitSha"]==os.environ["GIT_SHA"]
    assert proof["environment"]["NODE_ENV"]=="development" and proof["environment"]["DX_C2_TAIL_REVIEW_LOCAL"] is None
    with sync_playwright() as playwright:
        browser=playwright.chromium.launch(executable_path=os.environ.get("DX_CHROMIUM","/usr/bin/chromium"),
          args=["--no-sandbox","--disable-dev-shm-usage","--disable-background-networking"])
        proof["chromium"]=browser.version
        def login(alias):
            ctx=browser.new_context(viewport={"width":1480,"height":1010},ignore_https_errors=True,service_workers="block")
            ctx.route("**/*",lambda r:r.continue_() if urlparse(r.request.url).hostname in ("127.0.0.1","local-oss.localhost") else r.abort())
            page=ctx.new_page()
            page.set_default_timeout(10000)
            ok(request(page,"/api/auth/mobile","POST",{"code":"isolated:"+alias+":"+str(uuid4())}))
            u=ok(request(page,"/api/auth/me"))["user"]
            assert not u["isRoot"]
            return page,u
        worker, user=login("worker")
        assert user["id"]==fixture["worker"] and "pattern_room_worker" in user["businessRoles"]
        merch,_=login("merch")
        designer,_=login("designer")
        if phase=="off":
            def disabled():
                for path, method, body in [(task_read,"GET",None),(review_read,"GET",None),(review,"POST",payload),(drafts,"POST",new_draft)]:
                    assert request(worker if path!=drafts else designer,path,method,body,"size-off-control").status==404
                assert request(merch,publish,"POST",{"expectedVersion":0,"orderVersion":1,"expectedDevelopmentBasis":sid+":1:3",
                    "expectedReadinessRevision":"0"*64,"expectedPatternRevision":None},"size-off-publish").status==404
                proof["tests"]["off"]=True
            result("OFF keeps technical review new intake and first publication closed",disabled)
        else:
            manager,_=login("manager")
            other_technical,_=login("cutter")
            assert ok(request(worker,"/api/digital-production/pilot-state"))["mode"]=="stopped"
            pre=ok(request(merch,instruction))
            assert pre["order"]["productionOrderId"]==oid and pre["publishedVersion"] is None
            assert pre["nativeFabricBasis"]["accepted"]["reportId"]==fixture["fabricReport"]
            assert pre["readiness"]["finalReasons"]==["本轮尾查、客户最终认可及有效技术尺寸复核未齐"]
            assert not ok(request(manager,bulk)).get("publishedInstruction")
            proof["tests"]["before"]={"orderId":oid,"publish":pre["publishedVersion"],"readiness":pre["readiness"],"fabricReport":fixture["fabricReport"]}
            def closed_boundaries():
                assert request(designer,drafts,"POST",new_draft,"size-new-during-stop").status==409
                assert request(other_technical,task_read).status==404
                assert request(other_technical,review_read).status==404
                assert request(other_technical,review,"POST",payload,"size-other-worker").status==404
                assert request(worker,review.replace(sid,old_source),"POST",payload,"size-other-order").status==404
                assert request(worker,review_read.replace(sid,old_source).replace(task,old_review)).status==404
                prior_comments=ok(request(designer,tech+"/comments"))
                assert prior_comments["approvalOnly"] and not prior_comments["canRecordApproval"]
                assert prior_comments["latestFinal"]["commentId"]==fixture["comment"]["commentId"]
                comment={"roundNumber":1,"scopeRef":"整款","expectedVersion":fixture["comment"]["version"],"isFinal":False,
                  "decision":"noted","text":"停收不能登记评语","evidenceRefs":[],"evidenceNote":"隔离负向","occurredAt":None}
                assert request(designer,tech+"/comments","POST",comment,"size-stopped-comment").status==404
                old_i=ok(request(merch,instruction.replace(oid,old)))
                old_body={"expectedVersion":old_i["version"],"orderVersion":old_i["order"]["version"],"expectedDevelopmentBasis":old_i["developmentBasis"],
                  "expectedReadinessRevision":"0"*64,"expectedPatternRevision":None}
                assert request(merch,publish.replace(oid,old),"POST",old_body,"size-stopped-unadmitted").status==404
                proof["tests"]["closedBoundaries"]=True
            result("Stopped keeps intake existing unadmitted order comments and mismatched assignees closed",closed_boundaries)
            def same_review():
                worker.goto(origin+"/ui/my-tasks?module=digital_production",wait_until="domcontentloaded")
                rows=worker.locator(".my-todo-row").filter(has_text=style).filter(has_text="纸样尺寸复核")
                # We want evidence for all three failures before asserting the positive route.
                expect(worker.get_by_role("heading",name="我的待办",exact=True)).to_be_visible()
                d=request(worker,task_read)
                rr=request(worker,review_read)
                count=rows.count()
                if d.status!=200 or rr.status!=200:
                    write=request(worker,review,"POST",payload,"size-stopped-review-red")
                    proof["tests"]["stoppedBeforeFix"]={"rows":count,"task":d.status,"read":rr.status,
                        "validWrite":write.status,"input":payload}
                    take(worker,"stopped-assigned-entry-missing")
                    raise AssertionError(proof["tests"]["stoppedBeforeFix"])
                expect(rows).to_have_count(1)
                assert d.json()["taskId"]==task and d.json()["assigneeId"]==fixture["worker"]
                assert rr.json()["candidate"]["artifactSetId"]==payload["artifactSetId"]
                loaded=await_response(worker,review_read,"GET",rows.click)
                assert parse_qs(urlparse(worker.url).query)["task"]==[task]
                before=ok(loaded)
                assert before["canReuse"] and not before["result"] and before["comment"]["commentId"]==payload["finalCommentId"]
                assert request(worker,review,"POST",{**payload,"decision":"revise"},"size-stopped-revise-denied").status in (404,409)
                worker.get_by_label("复核说明",exact=True).fill(payload["note"])
                take(worker,"original-review-before-click")
                saved=await_response(worker,review,"POST",lambda:worker.get_by_role("button",name="确认沿用原纸样",exact=True).click())
                receipt=ok(saved)
                assert saved.request.post_data_json==payload
                expect(worker.get_by_text("已复核："+payload["note"],exact=True)).to_be_visible()
                assert ok(request(worker,review,"POST",payload,saved.request.headers["idempotency-key"]))==receipt
                assert request(worker,review,"POST",payload,"size-review-second-key").status==409
                readback=ok(request(worker,review_read))
                assert readback["taskId"]==task and readback["result"]["id"]==receipt["reviewId"]
                assert readback["used"]["version"]==fixture["artifact"]["version"]
                assert ok(request(worker,task_read))["state"]=="completed"
                take(worker,"review-completed-same-task")
                worker.get_by_role("link",name="返回我的待办",exact=True).click()
                expect(worker.locator(".my-todo-row").filter(has_text=style).filter(has_text="纸样尺寸复核")).to_have_count(0)
                proof["tests"]["review"]={"task":task,"receipt":receipt,"readback":readback,"sameKeyOnce":True}
            reviewed=result("Same stopped-mode task loads and completes under the original technician",same_review)
            if reviewed:
                def publish_and_read():
                    ready=ok(request(merch,instruction))
                    assert ready["readiness"]["finalReasons"]==[] and ready["publishedVersion"] is None
                    merch.goto(origin+"/ui/digital-production?instruction="+oid,wait_until="domcontentloaded")
                    if ready["version"]==0:
                        for field,value in (("款名","隔离 C2-002 双 PO"),("类型","夹克"),("制单日期","2027-01-11")):
                            merch.get_by_label(field,exact=True).fill(value)
                        merch.get_by_label("预缩要求",exact=True).select_option("无需预缩")
                        merch.get_by_label("备注",exact=True).fill("停收原尺寸复核同版首发")
                        merch.get_by_role("button",name="采用当前技术尺寸表",exact=True).click()
                        ok(await_response(merch,instruction,"PUT",lambda:merch.get_by_role("button",name="保存草稿",exact=True).click()))
                        ready=ok(request(merch,instruction))
                    denied=request(manager,publish,"POST",expected_publish(ready),"size-wrong-publish-role")
                    assert denied.status==404,(denied.status,denied.text())
                    resp=await_response(merch,publish,"POST",lambda:merch.get_by_role("button",name="发布大货制单",exact=True).click())
                    actual=ok(resp)
                    assert actual=={"publishedVersion":1}
                    assert ok(request(merch,publish,"POST",resp.request.post_data_json,resp.request.headers["idempotency-key"]))==actual
                    expect(merch.get_by_text("已发布 · 第 1 版",exact=True)).to_be_visible()
                    take(merch,"merchandiser-v1")
                    manager.goto(origin+"/ui/digital-production?bulk="+oid,wait_until="domcontentloaded")
                    region=manager.get_by_role("region",name="原已发布大货制单")
                    expect(region.get_by_role("heading",name="已发布大货制单 · 第 1 版")).to_be_visible()
                    expect(region.get_by_text("98",exact=True)).to_be_visible()
                    val=ok(request(manager,bulk))["publishedInstruction"]
                    assert val["order"]["productionOrderId"]==oid and (val["version"],val["sourceRound"],val["sourceVersion"])==(1,1,3)
                    assert val["basis"]["fabric"]["reportId"]==fixture["fabricReport"]
                    proof["tests"]["v1"]={"order":oid,"receipt":actual,"production":val}
                    take(manager,"production-reads-v1")
                result("Merchandiser first-publishes once and production management reads the same formal V1",publish_and_read)
            else:
                checks.append(False)
                print(f"not ok {len(checks)} - Formal V1 handoff remains blocked because the original size review cannot be completed",flush=True)
                assert pre["publishedVersion"] is None
        browser.close()
finally:
    out.write_text(json.dumps(proof,ensure_ascii=False,indent=2)+"\n")
    site.shutdown()
print(f"1..{len(checks)}\n# tests {len(checks)}\n# pass {sum(checks)}\n# fail {len(checks)-sum(checks)}\n# skipped 0",flush=True)
sys.exit(0 if checks and all(checks) else 1)
