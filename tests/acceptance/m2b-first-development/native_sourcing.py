"""C1 writes through the real sourcing and cutting pages on the isolated application."""
import hashlib
import io
import os
import re
from urllib.parse import urlparse
from PIL import Image
from playwright.sync_api import expect

def response_on(page, method, suffix, action, expected):
    with page.expect_response(lambda r:r.request.method==method and urlparse(r.url).path.endswith(suffix),timeout=30000) as seen:
        action()
    found=seen.value
    assert found.status==expected,(found.status,found.text()[:1200])
    return found

def photo():
    b=io.BytesIO()
    Image.new("RGB",(80,60),"white").save(b,format="PNG")
    return {"name":"合成外发款图.png","mimeType":"image/png","buffer":b.getvalue()}

def complete_native_sourcing(base,out,report,merch,session,api,order):
    report["phase"]="C1 native budget handover"
    entry=merch.get_by_role("link",name="从正式预算发起外发")
    expect(entry).to_be_visible(timeout=14000)
    href=entry.get_attribute("href")
    assert href and "budgetOrder=" in href
    review=os.environ.get("M2B_VERIFY_C1_REVIEW_SCOPE")=="1"
    if not review:
        other=session("otherMerch")
        other.goto(base+href)
        expect(other.get_by_role("alert")).to_be_visible(timeout=10000)
        expect(other.get_by_role("button",name="提交并进入审批")).to_have_count(0)
        assert api(other,"GET","/api/sourcing/digital-budgets/"+order["productionOrderId"])["status"]==404
    entry.click()
    expect(merch.get_by_text(re.compile("来自已发布正式预算"))).to_be_visible(timeout=12000)
    merch.get_by_label(re.compile("预计裁片发出日期")).fill("2027-04-17")
    merch.get_by_label("PO 1 工厂交货日").fill("2027-04-18")
    merch.get_by_label("PO 2 工厂交货日").fill("2027-04-19")
    merch.get_by_role("region",name="订单照片").locator("input[type=file]").set_input_files(photo())
    expect(merch.get_by_role("img",name="合成外发款图.png")).to_be_visible(timeout=14000)
    button=merch.get_by_role("button",name="提交并进入审批")
    if not review:
        fixture="/api/c1-isolated-fixture/basis"
        edit={"orderId":order["productionOrderId"],"edit":True}
        assert api(merch,"POST",fixture,edit,"c1-isolated-edit")["body"]=={"cases":0,"contracts":0,"cutting":0,"queued":0}
        stale=response_on(merch,"POST","/sourcing/cases",button.click,409)
        assert stale.json()["error"]["code"]=="BUDGET_CONFLICT"
        assert api(merch,"POST",fixture,{**edit,"edit":False},"c1-isolated-restore")["body"]=={"cases":0,"contracts":0,"cutting":0,"queued":0}
        merch.get_by_role("button",name="知道了",exact=True).click()
        report["c1StaleBrowser"]={"http":409,"cases":0,"contracts":0,"cutting":0,"roleDenied":404}
        print("C1_ORIGINAL_BROWSER_STALE_BUDGET_NO_PARTIAL_FACTS_PASS",flush=True)
    opened=response_on(merch,"POST","/sourcing/cases",button.click,201)
    item=opened.json()
    assert item["status"]=="pending_management_decision"
    assert [x["quantity"] for x in item["lineItems"]]==[3,4]
    assert all(float(x["unitPrice"])==12.5 for x in item["ieQuote"]["linePrices"])
    merch.wait_for_url("**/ui/sourcing/orders/**",timeout=12000)
    merch.wait_for_load_state("domcontentloaded")
    cid=item["sourcingCaseId"]
    if not review:
        repeat=api(merch,"POST","/api/sourcing/cases",opened.request.post_data_json,opened.request.headers["idempotency-key"])
        assert repeat["status"]==201 and repeat["body"]["sourcingCaseId"]==item["sourcingCaseId"]
        repeat_new=api(merch,"POST","/api/sourcing/cases",opened.request.post_data_json,"c1-different-idempotency-key")
        assert repeat_new["status"]==409
        legacy={k:v for k,v in opened.request.post_data_json.items() if k!="digitalBudget"}
        assert api(merch,"POST","/api/sourcing/cases",legacy,"c1-legacy-cannot-misclassify")["status"]==409
        assert api(other,"GET","/api/sourcing/cases/"+cid)["status"]==404
        report["c1OriginalWrite"]={"caseId":cid,"po":[3,4],"route":"/sourcing/cases","repeat201":True,"newKey409":True,"legacy409":True}
        print("C1_ORIGINAL_BROWSER_NATIVE_SOURCING_SUBMIT_AND_REPLAY_PASS",flush=True)
    report["phase"]="C1 original production management and owner approval"
    detail=base+"/ui/sourcing/orders/"+cid
    submit_native_management(base,session,cid)
    owner=session("owner")
    owner.goto(detail)
    approve=owner.get_by_role("button",name="批准方案",exact=True)
    expect(approve).to_be_visible(timeout=14000)
    approved=response_on(owner,"POST","/owner-decisions",approve.click,201)
    assert approved.json()["approvalSnapshot"]["quantity"]==7
    report["phase"]="C1 approved contract and original return"
    merch.goto(detail)
    expect(merch.get_by_role("link",name="下载合同",exact=True)).to_be_visible(timeout=14000)
    contract=api(merch,"GET","/api/sourcing/cases/"+cid+"/contract")["body"]["item"]
    assert contract["status"]=="ready"
    pdf_link=merch.get_by_role("link",name="下载合同",exact=True).get_attribute("href")
    pdf=merch.request.get(base+pdf_link)
    assert pdf.status==200 and pdf.body().startswith(b"%PDF")
    files=merch.locator(".sourcing-contract-return-actions input[type=file]")
    returned=response_on(merch,"POST","/contract-return",lambda:files.set_input_files(photo()),200)
    assert returned.json()["currentContractDocumentId"]==contract["sourcingContractDocumentId"]
    if review:
        report["c1ReviewFixture"]={"caseId":cid,"orderId":order["productionOrderId"],"documentId":contract["sourcingContractDocumentId"]}
        return
    cutters=session("bulkCutter")
    cutters.goto(base+"/ui/cutting?q=FORMAL-SYNTHETIC")
    expect(cutters.get_by_text("FORMAL-SYNTHETIC-1",exact=True).first).to_be_visible(timeout=14000)
    expect(cutters.get_by_text("FORMAL-SYNTHETIC-2",exact=True).first).to_be_visible(timeout=14000)
    cuts=api(cutters,"GET","/api/cutting/orders?q=FORMAL-SYNTHETIC")["body"]["items"]
    assert sorted((line["formalStyleNo"],line["deliveryDate"]) for line in cuts)==[("FORMAL-SYNTHETIC-1","2027-04-18"),("FORMAL-SYNTHETIC-2","2027-04-19")]
    report["c1Handoff"]={"status":"ready","contractId":contract["sourcingContractDocumentId"],"cuttingPos":[1,2],"returnSameVersion":True}
    print("C1_ORIGINAL_BROWSER_APPROVED_CONTRACT_SIGN_AND_CUTTER_INBOX_PASS",flush=True)
    if os.environ.get("M2B_VERIFY_C1_CUTTING_GUARD")=="1":
        inspect_native_cutting_handoff(base,out,report,cutters,api,cuts,cid)


def inspect_native_cutting_handoff(base,out,report,cutter,api,cuts,case_id):
    report["phase"]="C1 original cutter registration boundary before formal instruction"
    assert len(cuts)==2 and all(c["status"]=="pending" for c in cuts)
    first=next(c for c in cuts if c["formalStyleNo"]=="FORMAL-SYNTHETIC-1")
    target=first["cuttingOrderId"]
    path="/api/cutting/orders/"+target
    card=cutter.locator(".cutting-card").filter(has_text="FORMAL-SYNTHETIC-1")
    card.get_by_role("link").click()
    expect(cutter.locator(".cutting-detail__facts")).to_be_visible(timeout=14000)
    assert urlparse(cutter.url).path=="/ui/cutting/orders/"+target,cutter.url
    detail=api(cutter,"GET",path)["body"]
    assert detail["status"]=="pending" and detail["record"] is None
    submit=cutter.get_by_role("button",name="提交登记",exact=True)
    supplied={**photo(),"name":"SYNTHETIC-C1-CUTTING-SHEET.png"}
    attach=supplied["buffer"]
    if detail["canRecord"]:
        cutter.locator(".cutting-count-control input").nth(0).fill("3")
        cutter.locator(".cutting-count-control input").nth(1).fill("3")
        with cutter.expect_response(lambda r:r.request.method=="POST" and urlparse(r.url).path==path+"/attachments/upload-intents",timeout=22000) as uploaded:
            cutter.locator(".cutting-sheet-upload input[type=file]").set_input_files(supplied)
        expect(submit).to_be_enabled(timeout=18000)
        with cutter.expect_response(lambda r:r.request.method=="POST" and urlparse(r.url).path==path+"/records",timeout=22000) as saved:
            submit.click()
        upload_status=uploaded.value.status
        status=saved.value.status
        body=saved.value.json()
        submitted_via_ui=True
    else:
        expect(cutter.get_by_role("status").filter(has_text="尚未登记实裁")).to_be_visible()
        expect(submit).to_have_count(0)
        expect(cutter.locator(".cutting-sheet-upload input[type=file]")).to_have_count(0)
        upload_status=api(cutter,"POST",path+"/attachments/upload-intents",{"filename":supplied["name"],
          "mimeType":supplied["mimeType"],"sizeBytes":len(attach),"sha256":hashlib.sha256(attach).hexdigest()},
          "c1-cutting-guard-upload")["status"]
        result=api(cutter,"POST",path+"/records",{"pieceCount":3,"actualCutCount":3,
          "attachmentIds":["10000000-0000-4000-8000-000000000001"]},"c1-cutting-guard-record")
        status,body=result["status"],result["body"]
        submitted_via_ui=False
    after=api(cutter,"GET",path)["body"]
    report["c1CuttingGuard"]={"sourcingCaseId":case_id,"cuttingOrderId":target,"listPending":len(cuts),
      "formalStyleNo":detail["formalStyleNo"],"detailCanRecord":detail["canRecord"],"uploadHttp":upload_status,
      "recordHttp":status,"code":body.get("error",{}).get("code"),"outcome":body.get("outcome"),
      "postThroughActualUi":submitted_via_ui,"readbackStatus":after["status"],"actualCutCount":after.get("actualCutCount")}
    cutter.screenshot(path=str(out/"c1-cutting-registration-boundary.png"))


def submit_native_management(base,session,cid):
    manager=session("manager")
    manager.goto(base+"/ui/sourcing/orders/"+cid)
    expect(manager.get_by_role("heading",name="生产管理调价与选厂")).to_be_visible(timeout=14000)
    factory=manager.get_by_role("combobox",name="加工厂")
    # SearchableSelect uses native <select> when not enhanced.
    if factory.evaluate("(node)=>node.tagName")=="SELECT":
        factory.select_option(label="合成C1加工厂")
    else:
        factory.click()
        manager.get_by_role("option",name="合成C1加工厂").click()
    for index in (1,2):
        price=manager.get_by_label("FORMAL-SYNTHETIC-"+str(index)+" 生产单价")
        price.fill("12.50")
    manager.get_by_label("第 1 项工艺",exact=True).fill("车缝")
    manager.locator("select").filter(has=manager.locator('option[value="in_house"]')).select_option("in_house")
    decision=response_on(manager,"POST","/management-decisions",manager.get_by_role("button",name="提交调价与选厂").click,201)
    assert decision.json()["status"]=="pending_owner_approval"


def check_stopped_receipt(base,report,merch,session,api,change_backend):
    report["phase"]="C1 existing eligible form before stopping"
    entry=merch.get_by_role("link",name="从正式预算发起外发")
    expect(entry).to_be_visible(timeout=14000)
    href=entry.get_attribute("href")
    assert href and "budgetOrder=" in href
    entry.click()
    expect(merch.get_by_text(re.compile("来自已发布正式预算"))).to_be_visible(timeout=12000)
    send=merch.get_by_label(re.compile("预计裁片发出日期"))
    send.fill("2027-04-17")
    merch.get_by_label("PO 1 工厂交货日").fill("2027-04-18")
    merch.get_by_label("PO 2 工厂交货日").fill("2027-04-19")
    merch.get_by_role("region",name="订单照片").locator("input[type=file]").set_input_files(photo())
    expect(merch.get_by_role("img",name="合成外发款图.png")).to_be_visible(timeout=14000)
    button=merch.get_by_role("button",name="提交并进入审批")

    change_backend(True)
    blocked=response_on(merch,"POST","/sourcing/cases",button.click,409)
    assert blocked.json()["error"]["code"]=="BUDGET_CONFLICT"
    counts="/api/c1-isolated-fixture/replay-counts"
    assert api(merch,"GET",counts)["body"]=={"cases":0,"bindings":0,"receipts":0}
    merch.get_by_role("button",name="知道了",exact=True).click()
    send.fill("2027-04-16")  # New draft and key, still the same eligible unbound production order.
    change_backend(False)

    report["phase"]="C1 accepting commits while Chromium loses the response"
    accepted={}
    def lose_response(route):
        original=route.request
        response=route.fetch()
        accepted.update(status=response.status,receipt=response.json(),body=original.post_data_json,key=original.headers["idempotency-key"])
        route.abort("connectionreset")
    submit_route=re.compile(r"/api/sourcing/cases$")
    merch.route(submit_route,lose_response,times=1)
    button.click()
    expect(merch.get_by_role("dialog",name="提交结果待确认")).to_be_visible(timeout=18000)
    assert accepted["status"]==201 and accepted["receipt"]["status"]=="pending_management_decision"
    cid=accepted["receipt"]["sourcingCaseId"]
    change_backend(True)
    assert api(merch,"GET",counts)["body"]=={"cases":1,"bindings":1,"receipts":1}

    reopened=session("merch")
    with reopened.expect_response(lambda r:"/sourcing/digital-budgets/" in r.url,timeout=12000) as stopped_preview:
        reopened.goto(base+href)
    assert stopped_preview.value.status==404
    expect(reopened.get_by_role("button",name="提交并进入审批")).to_have_count(0)
    merch.get_by_role("button",name="知道了",exact=True).click()
    report["phase"]="C1 same original retry against the stopped application"
    retry_button=merch.get_by_role("button",name="核对上次提交结果")
    with merch.expect_response(lambda r:r.request.method=="POST" and urlparse(r.url).path=="/api/sourcing/cases",timeout=18000) as retry:
        retry_button.click()
    repeated=retry.value
    observed={"originalCommitted":accepted["status"],"initialResponseLost":True,"newWhileUnbound":blocked.status,
        "previewAfterReopen":stopped_preview.value.status,"caseId":cid,"replayStatus":repeated.status,
        "sameKey":repeated.request.headers["idempotency-key"]==accepted["key"],
        "samePayload":repeated.request.post_data_json==accepted["body"],
        "idempotentReplayHeader":repeated.headers.get("idempotency-replayed")}
    report["c1StoppedReplay"]=observed
    print("C1_STOPPED_REPLAY_HTTP_"+str(repeated.status),flush=True)
    assert repeated.status==201,("C1_STOPPED_SAME_KEY_RETRY_EXPECTED_201",repeated.status,repeated.json())
    assert observed["sameKey"] and observed["samePayload"] and observed["idempotentReplayHeader"]=="true"
    assert repeated.json()==accepted["receipt"]
    merch.wait_for_url("**/ui/sourcing/orders/"+cid,timeout=12000)
    merch.wait_for_load_state("domcontentloaded")
    path="/api/sourcing/cases"
    changed=api(merch,"POST",path,{**accepted["body"],"estimatedCutPieceSendDate":"2027-04-15"},accepted["key"])
    assert changed["status"]==409 and changed["body"]["error"]["code"]=="IDEMPOTENCY_CONFLICT"
    unrelated=session("otherMerch")
    unrelated.goto(base+"/ui/my-tasks")
    other_actor=api(unrelated,"POST",path,accepted["body"],accepted["key"])
    assert other_actor["status"]==409 and other_actor["body"]["error"]["code"]=="BUDGET_CONFLICT"
    assert api(unrelated,"GET",path+"/"+cid)["status"]==404
    wrong_role=session("designer")
    wrong_role.goto(base+"/ui/my-tasks")
    assert api(wrong_role,"POST",path,accepted["body"],accepted["key"])["status"]==403
    fresh=api(merch,"POST",path,accepted["body"],"c1-stopped-new-key")
    assert fresh["status"]==409 and fresh["body"]["error"]["code"]=="BUDGET_CONFLICT"
    assert api(merch,"GET",counts)["body"]=={"cases":1,"bindings":1,"receipts":1}
    report["phase"]="C1 existing production-management original next step while stopped"
    submit_native_management(base,session,cid)
    owner=session("owner")
    owner.goto(base+"/ui/sourcing/orders/"+cid)
    expect(owner.get_by_role("button",name="批准方案",exact=True)).to_be_visible(timeout=14000)
    observed.update({"sameReceipt":True,"freshKey":fresh["status"],"differentPayload":changed["body"]["error"]["code"],
        "otherMerchCannotReplay":other_actor["status"],"wrongRole":403,"actualManagementWrite":201,"nextOwnerStageVisible":True})
    root=session("root")
    root.goto(base+"/ui/my-tasks")
    restricted=api(root,"POST","/api/c1-isolated-fixture/replay-read-only",{},"isolated-read-only-binding")
    assert restricted["status"]==200 and restricted["body"]["readOnly"] is True
    same_actor=api(merch,"POST",path,accepted["body"],accepted["key"])
    assert same_actor["status"]==403 and same_actor["body"]["error"]["code"]=="FORBIDDEN"
    assert api(merch,"GET",path+"/"+cid)["status"]==200
    assert api(merch,"GET",counts)["body"]=={"cases":1,"bindings":1,"receipts":1}
    observed["originalActorReadOnlyCannotReplay"]=same_actor["status"]
    print("C1_STOPPED_SAME_RECEIPT_AND_ACTUAL_ORIGINAL_HANDOFF_PASS",flush=True)
