"""C1 writes through the real sourcing and cutting pages on the isolated application."""
import hashlib
import io
import json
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
    review2=os.environ.get("M2B_VERIFY_C1_REVIEW2")=="1"
    if not review or review2:
        other=session("otherMerch")
        other.goto(base+href)
        expect(other.get_by_role("alert")).to_be_visible(timeout=10000)
        expect(other.get_by_role("button",name="提交并进入审批")).to_have_count(0)
        assert api(other,"GET","/api/sourcing/digital-budgets/"+order["productionOrderId"])["status"]==404
    entry.click()
    expect(merch.get_by_text(re.compile("来自已发布正式预算"))).to_be_visible(timeout=12000)
    if review2:
        expect(merch.get_by_text("客户交期 2027-04-20",exact=True)).to_have_count(2)
        expect(merch.get_by_label("正式款号",exact=True).nth(1)).to_have_value("")
        expect(merch.get_by_label("代用款号",exact=True).nth(1)).to_have_value("C1-R2-PO-TEMP-2")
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
    submit_native_management(base,session,cid,[line["styleNo"] for line in item["lineItems"]])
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
        if review2:
            verify_review2_original_pages(base,report,session,api,item)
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
    if os.environ.get("M2B_VERIFY_C2_INSTRUCTION_DRAFT")=="1":
        verify_original_instruction_draft(base,out,report,merch,session,api,order)


def verify_original_instruction_draft(base,out,report,merch,session,api,order):
    order_id=order["productionOrderId"]
    path=f"/api/digital-production/orders/{order_id}/instruction"
    initial=api(merch,"GET",path)
    observed={"orderId":order_id,"readStatus":initial["status"]}
    (out/"c2-instruction-draft-probe.json").write_text(json.dumps(observed,ensure_ascii=False)+"\n")
    assert initial["status"]==200, f"原大货制单读取预期200，实际{initial['status']}"
    assert initial["body"]["version"]==0 and initial["body"]["publishedVersion"] is None
    assert [po["quantity"] for po in initial["body"]["order"]["lines"]]==[3,4]
    assert initial["body"]["order"]["contractDeliveryDate"]=="2027-04-20"
    other=session("designer")
    assert other.request.get(base+path).status==404
    merch.goto(base+"/ui/digital-production?instruction="+order_id)
    expect(merch.get_by_role("heading",name="大货制单",exact=True)).to_be_visible()
    expect(merch.get_by_text("FORMAL-SYNTHETIC-1",exact=True)).to_be_visible()
    expect(merch.get_by_text("FORMAL-SYNTHETIC-2",exact=True)).to_be_visible()
    merch.get_by_label("款名",exact=True).fill("C2-SYNTHETIC-INSTRUCTION")
    merch.get_by_label("预缩要求",exact=True).select_option("需要预缩")
    with merch.expect_response(lambda r:r.request.method=="PUT" and urlparse(r.url).path==path) as saved:
        merch.get_by_role("button",name="保存草稿",exact=True).click()
    assert saved.value.status==200, saved.value.text()
    sent=saved.value.request.post_data_json
    key=saved.value.request.headers["idempotency-key"]
    assert saved.value.json()["version"]==1 and saved.value.json()["publishedVersion"] is None
    replay=api(merch,"PUT",path,sent,key)
    assert replay["status"]==200 and replay["body"]["version"]==1
    assert api(merch,"PUT",path,{**sent,"document":{**sent["document"],"styleName":"OTHER"}},key)["status"]==409
    assert api(merch,"PUT",path,sent,"c2-instruction-stale-key")["status"]==409
    assert other.request.put(base+path,data={**sent,"expectedVersion":1},
        headers={"idempotency-key":"c2-instruction-other-key"}).status==404
    merch.reload()
    expect(merch.get_by_label("款名",exact=True)).to_have_value("C2-SYNTHETIC-INSTRUCTION")
    expect(merch.get_by_label("预缩要求",exact=True)).to_have_value("需要预缩")
    assert api(merch,"GET",path)["body"]["version"]==1
    expect(merch.get_by_role("button",name="发布有效制单",exact=True)).to_have_count(0)
    cut=report["c1CuttingGuard"]["cuttingOrderId"]
    after_cutter=session("bulkCutter")
    after_draft=after_cutter.request.get(base+f"/api/cutting/orders/{cut}")
    assert after_draft.status==200 and after_draft.json()["canRecord"] is False
    assert after_draft.json()["record"] is None
    observed.update({"save":200,"replay":200,"stale":409,"otherRead":404,"otherWrite":404,"version":1,
      "publishedVersion":None,"expectedCuttingState":"pending","poQuantities":[3,4]})
    report["c2InstructionDraft"]=observed
    (out/"c2-instruction-draft-probe.json").write_text(json.dumps(observed,ensure_ascii=False)+"\n")
    merch.screenshot(path=str(out/"c2-original-instruction-draft.png"))


def verify_review2_original_pages(base,report,session,api,item):
    cid=item["sourcingCaseId"]
    report["phase"]="C1 R2 real cutter inbox with numbered and temporary PO"
    cutters=session("bulkCutter")
    cuts=[]
    for key,formal,date in (("FORMAL-SYNTHETIC-1","FORMAL-SYNTHETIC-1","2027-04-18"),("C1-R2-PO-TEMP-2",None,"2027-04-19")):
        cutters.goto(base+"/ui/cutting?q="+key)
        expect(cutters.get_by_text(key,exact=True).first).to_be_visible(timeout=14000)
        rows=api(cutters,"GET","/api/cutting/orders?q="+key)["body"]["items"]
        row=next(x for x in rows if x["sourcingCaseId"]==cid)
        assert (row["formalStyleNo"],row["deliveryDate"],row["status"])==(formal,date,"pending"),row
        cuts.append({"key":key,"formal":formal,"factoryDate":date,"status":row["status"]})

    report["phase"]="C1 R2 original quote analysis, adopted IE and approved snapshot"
    owner=session("owner")
    owner.goto(base+"/ui/sourcing/pending")
    button=owner.get_by_role("button",name="普通报价事实对照 · 展开")
    panel=owner.locator(".work-analysis").filter(has=owner.get_by_role("heading",name="普通报价事实对照",exact=True))
    response_on(owner,"GET","/sourcing/analysis",button.click,200)
    expect(panel.get_by_role("heading",name=item["erpOrderNo"],exact=True)).to_be_visible(timeout=12000)
    expect(panel.get_by_role("heading",name="初始外部价",exact=True)).to_have_count(0)
    expect(panel.get_by_role("heading",name="IE 第 1 版",exact=True)).to_be_visible()
    expect(panel.get_by_text("最后一次普通批准",exact=False)).to_be_visible()
    ans=api(owner,"GET","/api/sourcing/analysis?q="+item["erpOrderNo"])
    assert ans["status"]==200
    analysis=ans["body"]
    quote=analysis["items"][0]
    assert (analysis["total"],analysis["missingInitialCount"],quote["id"],quote["initialPriceExpected"])==(1,0,cid,False)
    assert len(quote["ie"])==1 and len(quote["approved"])==1
    unprivileged=session("other")
    unprivileged.goto(base+"/ui/my-tasks")
    assert api(unprivileged,"GET","/api/sourcing/analysis")["status"]==403

    report["phase"]="C1 R2 original legacy manual sourcing entry"
    legacy=session("merch")
    legacy.goto(base+"/ui/sourcing/create")
    legacy.get_by_label("性别（必填）").select_option("男装")
    legacy.get_by_label("款式（必填）").fill("合成二审旧手工款式")
    legacy.get_by_label(re.compile("预计裁片发出日期")).fill("2027-04-17")
    legacy.get_by_label(re.compile("要求交货日期")).fill("2027-04-18")
    legacy.get_by_label(re.compile("预算价")).fill("12")
    legacy.get_by_label("正式款号",exact=True).fill("SYNTHETIC-R2-LEGACY")
    legacy.get_by_label("颜色",exact=True).fill("蓝色")
    legacy.get_by_label("数量",exact=True).fill("5")
    legacy.get_by_role("region",name="订单照片").locator("input[type=file]").set_input_files(photo())
    expect(legacy.get_by_role("img",name="合成外发款图.png")).to_be_visible(timeout=14000)
    opened=response_on(legacy,"POST","/sourcing/cases",legacy.get_by_role("button",name="提交并进入审批").click,201).json()
    legacy.wait_for_url("**/ui/sourcing/orders/**",timeout=16000)
    assert opened["status"]=="pending_ie_quote"
    url="/api/sourcing/cases/"+opened["sourcingCaseId"]
    original_read=api(legacy,"GET",url)
    assert original_read["status"]==200 and original_read["body"]["status"]=="pending_ie_quote"
    other_analysis=api(owner,"GET","/api/sourcing/analysis?q="+opened["erpOrderNo"])["body"]
    assert other_analysis["total"]==1 and other_analysis["missingInitialCount"]==0
    assert other_analysis["items"][0]["initialPriceExpected"] is False
    report["c1ReviewFixture"]["legacyCaseId"]=opened["sourcingCaseId"]
    report["c1Review2Browser"]={"cutting":cuts,"customerDates":["2027-04-20","2027-04-20"],
      "quoteAnalysis":{"missingInitialCount":0,"initialPriceExpected":False,"adoptedIeStages":1,"approvedStages":1,"noRole":403},
      "legacy":{"http":201,"read":200,"status":"pending_ie_quote","initialPriceExpected":False}}
    print("C1_R2_ORIGINAL_BUDGET_CONTRACT_CUTTING_QUOTE_AND_LEGACY_BROWSER_PASS",flush=True)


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


def submit_native_management(base,session,cid,style_numbers=("FORMAL-SYNTHETIC-1","FORMAL-SYNTHETIC-2")):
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
    assert len(style_numbers)==len(set(style_numbers))==2
    for style in style_numbers:
        manager.get_by_label(style+" 生产单价",exact=True).fill("12.50")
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
