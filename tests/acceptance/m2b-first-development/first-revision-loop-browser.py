"""Original first-round technical revision, real reapproval and instruction readback."""
from copy import deepcopy
from pathlib import Path
import json
import os
import time
from urllib.parse import parse_qs,urlparse
from urllib.request import urlopen
from uuid import uuid4

from playwright.sync_api import sync_playwright,expect

root=Path.cwd()
raw=root/"raw"
phase=os.environ["PROOF_PHASE"]
mode=os.environ["FIRST_DEVELOPMENT_PILOT_MODE"]
seed=json.loads((raw/"browser-accepting-changes.json").read_text())
order=seed["binding"]
sid,oid=order["sourceId"],order["orderId"]
feedback=seed["results"]["feedback"]["current"]
original_review=seed["results"]["feedback"]["receipt"]["reviewTaskId"]
designer_task=seed["results"]["tail"]["designerTask"]
style=json.loads((raw/"native-material-browser.json").read_text())["development"]["designStyleNo"]
foreign_source="8693e5ea-ff72-44bf-8bd1-180a98a84eca"
old_order="58ef3fc5-0d57-46db-8496-459919f2eb21"
execution=f"/api/digital-production/sources/{sid}/execution"
technical=execution+"/technical"
comments=technical+"/comments"
review=technical+"/size-review"
read_path=lambda task:technical+"/size-reviews/"+task
task_path=lambda task:"/api/digital-production/tasks/"+task
instruction=f"/api/digital-production/orders/{oid}/instruction"
bulk=f"/api/digital-production/orders/{oid}/bulk-preparation"
proof={"mode":mode,"sourceId":sid,"orderId":oid,"originalReview":original_review,"originalComment":feedback["commentId"],"results":{},"network":[]}
ns={}
exec((root/"web-proxy.py").read_text(),ns)
site=ns["site"](root/"checkout/apps/web/dist",int(os.environ["DX_BOARD_WEB_PORT"]),int(os.environ["PORT"]))
origin=f"http://127.0.0.1:{site.server_port}"
service=f"http://127.0.0.1:{os.environ['PORT']}"

def remote(path):
    with urlopen(service+path,timeout=3) as response:return json.load(response)
def http(page,path,method="GET",data=None,key=None):
    headers={"origin":origin,**({"idempotency-key":key} if key else {})}
    r=page.request.fetch(origin+path,method=method,data=data,headers=headers,max_redirects=0)
    proof["network"].append([method,path,r.status])
    return r
def ok(r,code=200):
    assert r.status==code,(r.status,r.text()[:600])
    return r.json()
def click_request(page,path,action,method="POST"):
    with page.expect_response(lambda r:r.request.method==method and urlparse(r.url).path==path,timeout=21000) as captured:
        action()
    proof["network"].append([method,path,captured.value.status])
    return captured.value
def replay(page,path,r):
    v=ok(r)
    assert ok(http(page,path,r.request.method,r.request.post_data_json,r.request.headers["idempotency-key"]))==v
    return v
def todo(page,title,task):
    page.goto(origin+"/ui/my-tasks?module=digital_production",wait_until="domcontentloaded")
    row=page.locator(".my-todo-row").filter(has_text=style).filter(has_text=title)
    expect(row).to_have_count(1)
    row.click()
    assert parse_qs(urlparse(page.url).query)["task"]==[task]
def shot(page,label):
    page.screenshot(path=str(raw/(phase+"-"+label+".png")))
def approval_body(ver):
    return {"roundNumber":1,"scopeRef":"整款","expectedVersion":ver,"isFinal":True,"decision":"approved",
            "text":"合成客户确认本轮修订样板，胸围100。","evidenceRefs":[],"evidenceNote":"隔离测试：客户实际复批记录",
            "occurredAt":None,"actualTime":{"precision":"current"}}
def expected_publish(v):
    return {"expectedVersion":v["version"],"orderVersion":v["order"]["version"],"expectedDevelopmentBasis":v["developmentBasis"],
            "expectedReadinessRevision":v["readiness"]["revision"],"expectedPatternRevision":v["readiness"]["technicalRevision"]}
def review_payload(task,comment,artifact,decision):
    return {"taskId":task,"expectedReviewVersion":1,"finalCommentId":comment["commentId"],"finalCommentVersion":comment["version"],
            "decision":decision,"artifactSetId":artifact["artifactSetId"],"artifactVersion":artifact["version"],"note":"该合成订单原任务技术结果。"}
def screenshot_size(view):
    return view["baseSizeTable"]["measurements"][0]["values"]

cases=[]
def case(name,run):
    try:
        run()
    except Exception as error:
        cases.append(False)
        print(f"not ok {len(cases)} - {name}\n# {str(error).replace(chr(10),' ')[:600]}",flush=True)
        proof["error"]=str(error)
        return False
    cases.append(True)
    print(f"ok {len(cases)} - {name}",flush=True)
    return True

try:
    print("TAP version 13",flush=True)
    for _ in range(100):
        try:
            if remote("/health/ready")["status"]=="ready": break
        except OSError:time.sleep(.2)
    else:raise RuntimeError("local service did not start")
    proof["service"]=remote("/version")
    assert proof["service"]["gitSha"]==os.environ["GIT_SHA"] and proof["service"]["schemaVersion"].startswith("0267")
    assert os.environ["NODE_ENV"]=="development" and not os.getenv("DX_C2_TAIL_REVIEW_LOCAL")
    with sync_playwright() as playwright:
        browser=playwright.chromium.launch(executable_path=os.environ.get("DX_CHROMIUM","/usr/bin/chromium"),
           args=["--no-sandbox","--disable-dev-shm-usage","--disable-background-networking"])
        def session(alias,role):
            ctx=browser.new_context(viewport={"width":1480,"height":1100},ignore_https_errors=True,service_workers="block")
            ctx.route("**/*",lambda r:r.continue_() if urlparse(r.request.url).hostname in ("127.0.0.1","local-oss.localhost") else r.abort())
            pg=ctx.new_page();pg.set_default_timeout(12500)
            ok(http(pg,"/api/auth/mobile","POST",{"code":"isolated:"+alias+":"+str(uuid4())}))
            u=ok(http(pg,"/api/auth/me"))["user"]
            assert not u["isRoot"] and role in u["businessRoles"]
            if alias in seed["actors"]: assert u["id"]==seed["actors"][alias]
            return pg
        worker=session("worker","pattern_room_worker")
        designer=session("designer","sample_designer")
        merch=session("merch","order_merchandiser")
        manager=session("manager","production_management")
        pilot=http(worker,"/api/digital-production/pilot-state")
        if mode=="off":assert pilot.status==404
        else:assert ok(pilot)["mode"]==mode
        read=read_path(original_review)
        if mode=="off":
            def disabled():
                assert http(worker,task_path(original_review)).status==404
                assert http(worker,read).status==404
                assert http(designer,comments,"POST",approval_body(1),"revision-off").status==404
            case("OFF leaves revision and original approval closed",disabled)
        else:
            def publish_revision():
                todo(worker,"纸样尺寸复核",original_review)
                view=ok(http(worker,read))
                paper=view["candidate"]
                assert view["comment"]["commentId"]==feedback["commentId"] and screenshot_size(paper)==["98"]
                denied=http(worker,review,"POST",review_payload(original_review,feedback,paper,"reuse"),"cannot-reuse-needs-change")
                proof["results"]["wrongReuse"]={"status":denied.status,"originalControls":worker.get_by_role("button",name="确认沿用原纸样",exact=True).count()}
                assert denied.status==409 and "不能按沿用完成" in denied.json()["error"]["message"]
                assert view["revision"] and not view["revision"]["publishedForTask"]
                assert ok(http(worker,task_path(original_review)))["state"]=="ready"
                expect(worker.get_by_role("button",name="确认沿用原纸样",exact=True)).to_have_count(0)
                assert http(designer,read).status==404
                assert http(designer,comments,"POST",approval_body(1),"blocked-premature-reapproval").status==409
                if mode=="stopped":
                    new={"developmentType":"头版","temporaryStyleNo":"REVISON-STOP-NO-NEW","numbering":{"kind":"development",
                      "customerCode":None,"productGroup":"男装","salesYear":2027,"salesSeries":"P02"}}
                    assert http(designer,"/api/digital-production/sources/numbered-drafts","POST",new,"revision-stopped-intake").status==409
                assert http(worker,read.replace(sid,foreign_source)).status==404
                # A real, ready PLT from another admitted source must not bind here.
                foreign=ok(http(worker,technical.replace(sid,foreign_source)))
                other_plot=next(x for x in foreign["technical"]["artifacts"] if x["status"]=="published")["body"]["pltAttachmentIds"][0]
                body=deepcopy(view["revision"]["body"])
                body["baseSizeTable"]["measurements"][0]["values"]=["100"]
                body["basedOnFinalComment"]={"id":feedback["commentId"],"version":feedback["version"]}
                body["pltAttachmentIds"]=[other_plot]
                forced={"taskId":original_review,"scopeRef":"整款","action":"publish","body":body,
                        "expectedVersion":paper["version"],"expectedDocumentVersion":view["revision"]["expectedDocumentVersion"]}
                assert http(worker,technical+"/artifacts","POST",forced,"reject-foreign-plt").status==409
                assert http(designer,technical+"/artifacts","POST",forced,"reject-wrong-role-revise").status==404
                worker.get_by_label("改版 胸围 M",exact=True).fill("100")
                worker.get_by_label("保留本版已绑定的 PLT",exact=True).uncheck()
                plt_name="isolate-revised-100.plt"
                with worker.expect_response(lambda r:r.request.method=="POST" and r.url.endswith("/finalize"),timeout=21000) as uploaded:
                    worker.get_by_label("上传改版 PLT",exact=True).set_input_files(
                      {"name":plt_name,"mimeType":"application/octet-stream","buffer":b"IN;SP1;PU0,0;PD100,0,100,100,0,100,0,0;PU;SP0;"})
                ready=ok(uploaded.value)
                expect(worker.get_by_role("listitem").filter(has_text=plt_name+" · 原件已就绪")).to_be_visible()
                shot(worker,"01-original-review-revision-upload")
                result=click_request(worker,technical+"/artifacts",lambda:worker.get_by_role("button",name="发布修订纸样",exact=True).click())
                receipt=replay(worker,technical+"/artifacts",result)
                assert receipt["version"]==paper["version"]+1 and receipt["artifactSetId"]==paper["artifactSetId"]
                active=ok(http(worker,read))
                assert active["revision"]["publishedForTask"] and active["result"] is None
                assert screenshot_size(active["candidate"])==["100"]
                assert active["candidate"]["pltAttachmentIds"]==[ready["attachmentId"]]
                assert http(worker,read+"/attachments/"+ready["attachmentId"]+"/download").status==302
                assert http(designer,comments,"POST",approval_body(1),"blocked-before-revise-completes").status==409
                proof["results"]["revisionPublished"]={"receipt":receipt,"oldPaper":paper,"current":active["candidate"],"attachment":ready["attachmentId"]}
            good=case("Same original task refuses reuse and actually publishes its 100cm revised PLT",publish_revision)
            if good:
                def finish_revision_and_customer():
                    current=proof["results"]["revisionPublished"]["current"]
                    worker.get_by_label("复核说明",exact=True).fill("同轮已按本次客户反馈完成修订，等待客户实际复批")
                    response=click_request(worker,review,lambda:worker.get_by_role("button",name="按改版完成复核",exact=True).click())
                    result=replay(worker,review,response)
                    assert ok(http(worker,task_path(original_review)))["state"]=="completed"
                    assert result["adoptedArtifactVersion"]==current["version"]
                    assert ok(http(worker,read))["result"]["decision"]=="revise"
                    before=ok(http(merch,instruction))
                    assert before["readiness"]["technicalRevision"] is None and before["publishedVersion"] is None
                    assert http(merch,instruction+"/publish","POST",expected_publish(before),"require-real-reapproval").status==409
                    shot(worker,"02-original-revision-completed")
                    todo(designer,"最终设计确认",designer_task)
                    designer.get_by_role("link",name="打开本单客户评语").click()
                    panel=designer.get_by_role("region",name="客户评语")
                    expect(panel.get_by_text("第 1 版 · 需要修改",exact=True)).to_be_visible()
                    fresh=ok(http(designer,comments))
                    assert fresh["latestFinal"]["decision"]=="changes_required" and fresh["latestVersion"]==1
                    assert fresh.get("canRecordApproval",True)
                    inp=approval_body(1)
                    panel.get_by_label("评语",exact=True).fill(inp["text"])
                    panel.get_by_label("依据说明",exact=True).fill(inp["evidenceNote"])
                    panel.get_by_label("实际反馈时间",exact=True).select_option("current")
                    shot(designer,"03-original-designer-real-reapproval")
                    def submit():
                        panel.get_by_role("button",name="登记最终批复：认可",exact=True).click()
                        designer.get_by_role("dialog").get_by_role("button",name="确认",exact=True).click()
                    response=click_request(designer,comments,submit)
                    approved=replay(designer,comments,response)
                    assert approved["version"]==2 and approved["reviewTaskId"]!=original_review
                    expect(panel.get_by_text("第 2 版 · 客户认可",exact=True)).to_be_visible()
                    proof["results"]["realReapproval"]={"receipt":approved,"designerTask":designer_task,
                         "actualFeedback":ok(http(designer,comments))["latestFinal"],"oldComment":fresh["latestFinal"],"completedRevision":result}
                good=case("Completed revision returns to original designer; actual new approval creates one independent review",finish_revision_and_customer)
            if good:
                def affirm_then_publish():
                    approval=proof["results"]["realReapproval"]
                    confirmed=approval["receipt"]["reviewTaskId"]
                    todo(worker,"纸样尺寸复核",confirmed)
                    task=ok(http(worker,read_path(confirmed)))
                    assert task["canReuse"] and task["comment"]["commentId"]==approval["receipt"]["commentId"]
                    current=proof["results"]["revisionPublished"]["current"]
                    assert task["candidate"]==current
                    assert http(worker,read_path(confirmed)+"/attachments/"+current["pltAttachmentIds"][0]+"/download").status==302
                    history=ok(http(worker,technical))
                    old=history["technical"]["artifacts"][0]
                    assert old["taskId"]==history["task"]["taskId"] and old["version"]==1
                    assert old["body"]["baseSizeTable"]["measurements"][0]["values"]==["98"]
                    assert http(worker,technical+"/attachments/"+old["body"]["pltAttachmentIds"][0]+"/download").status==302
                    proof["results"]["originalPaperHistory"]={"taskId":history["task"]["taskId"],"oldPaper":old}
                    worker.get_by_label("复核说明",exact=True).fill("原技术岗确认当前复批的修订胸围100")
                    shot(worker,"04-original-technician-confirms-100")
                    saved=click_request(worker,review,lambda:worker.get_by_role("button",name="确认沿用原纸样",exact=True).click())
                    confirmation=replay(worker,review,saved)
                    assert ok(http(worker,read_path(confirmed)))["used"]==current
                    data=ok(http(merch,instruction))
                    assert data["readiness"]["finalReasons"]==[] and data["publishedVersion"] is None
                    merch.goto(origin+"/ui/digital-production?instruction="+oid,wait_until="domcontentloaded")
                    merch.get_by_role("button",name="采用当前技术尺寸表",exact=True).click()
                    ok(click_request(merch,instruction,lambda:merch.get_by_role("button",name="保存草稿",exact=True).click(),method="PUT"))
                    resp=click_request(merch,instruction+"/publish",lambda:merch.get_by_role("button",name="发布大货制单",exact=True).click())
                    published=replay(merch,instruction+"/publish",resp)
                    manager.goto(origin+"/ui/digital-production?bulk="+oid,wait_until="domcontentloaded")
                    pane=manager.get_by_role("region",name="原已发布大货制单")
                    expect(pane.get_by_text("100",exact=True)).to_be_visible()
                    view=ok(http(manager,bulk))["publishedInstruction"]
                    assert view["order"]["productionOrderId"]==oid and view["version"]==published["publishedVersion"]
                    assert view["basis"]["fabric"]["reportId"]==order["existingFabric"]
                    proof["results"]["onlyFormalInstruction"]={"receipt":published,"confirmation":confirmation,"samePublished":view}
                    shot(manager,"05-published-100-and-original-fabric")
                    legacy=ok(http(merch,instruction.replace(oid,old_order)))
                    assert legacy["canEdit"] and legacy["order"]["productionOrderId"]==old_order
                case("Independent confirmation uses revised 100cm paper; one first formal snapshot reaches the original next role",affirm_then_publish)
        browser.close()
finally:
    (raw/f"browser-{phase}.json").write_text(json.dumps(proof,ensure_ascii=False,indent=2)+chr(10))
    site.shutdown()
print(f"1..{len(cases)}\n# tests {len(cases)}\n# pass {sum(cases)}\n# fail {len(cases)-sum(cases)}\n# skipped 0",flush=True)
raise SystemExit(0 if cases and all(cases) else 1)
