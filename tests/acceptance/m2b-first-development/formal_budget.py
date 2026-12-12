"""Real Chromium actions through the existing native design and quotation workspace."""
from copy import deepcopy
import json
import os
import sys

from playwright.sync_api import expect


def act(page, button, method, suffix, expected=200):
    with page.expect_response(lambda r: r.request.method == method and r.url.endswith(suffix), timeout=25000) as result:
        page.get_by_role("button", name=button, exact=True).click()
    actual = result.value
    assert actual.status == expected, (actual.status, actual.json())
    return actual


def formal_order_page(page, base, source_id, due, po_count=2, temporary_second=False):
    page.goto(base+"/ui/digital-production?workspace=designer&section=create&source="+source_id, wait_until="domcontentloaded")
    expect(page.get_by_role("button", name="客户确认下单")).to_be_visible(timeout=17000)
    page.get_by_role("button", name="客户确认下单").click()
    page.get_by_label("是否预缩").select_option("no")
    deadline=page.get_by_label("客户合同交期",exact=True)
    if deadline.count():
        deadline.fill(due)
    else:  # Allows the rejection regression to run against the unfixed form.
        page.get_by_label("合同交货日期",exact=True).fill(due)
    for i in range(1, po_count+1):
        if i>1: page.get_by_role("button",name="增加 PO",exact=True).click()
        if not (temporary_second and i==2):
            page.get_by_label(f"PO {i} 正式款号").fill(f"FORMAL-SYNTHETIC-{i}")
        page.get_by_label(f"PO {i} 颜色").fill(["蓝色","绿色"][i-1])
        legacy_date=page.get_by_label(f"PO {i} 客户要求交货日期")
        if legacy_date.count():
            legacy_date.fill(due)
        page.get_by_label(f"PO {i} 尺码 1").fill("M")
        page.get_by_label(f"PO {i} 件数 1").fill(str(i+2))
    return act(page,"核算正式下单时效","POST","/formal-order/check")


def complete_original_formal_budget(base, out, report, data, session, designer, api, change_c1_backend=None):
    manager=session("manager")
    manager.goto(base+"/ui/digital-production?settings=first-formal",wait_until="domcontentloaded")
    expect(manager.get_by_role("heading",name="正式订单公司时效")).to_be_visible(timeout=15000)
    expect(manager.get_by_label("大货制单分钟")).to_be_visible(timeout=12000)
    for item in manager.get_by_role("spinbutton").all():
        if item.get_attribute("name")=="factory_production_work-minutes": item.fill("2880")
        elif item.get_attribute("name")=="ship_sample_advance-days": item.fill("2")
        else: item.fill("60")
    manager.get_by_label("正式时效设置原因").fill("只在隔离合成环境验证原正式逐 PO 时间规则")
    configured=act(manager,"保存正式时效设置","PUT","/formal-order-settings")
    assert configured.json()["version"]==1
    denied=api(designer,"PUT","/api/digital-production/formal-order-settings",configured.request.post_data_json,"formal-designer-settings")
    assert denied["status"]==403
    manager.get_by_label("设置的客户").select_option("PILOT")
    manager.get_by_label("默认主跟单").select_option(label="合成merch")
    act(manager,"保存客户主跟单","PUT","/customers/PILOT/default-merchandiser")
    source_id=data["sourceId"]
    review2=os.environ.get("M2B_VERIFY_C1_REVIEW2")=="1"
    check=formal_order_page(designer,base,source_id,"2027-04-20",temporary_second=review2)
    assert check.json()["feasibility"]=="sufficient" and len(check.json()["lines"])==2, check.json()
    source="/api/digital-production/sources/"+source_id
    other=session("other")
    other.goto(base+"/ui/my-tasks",wait_until="domcontentloaded")
    blocked=api(other,"POST",source+"/confirm",check.request.post_data_json,"formal-other-designer")
    assert blocked["status"]==403
    legacy=deepcopy(check.request.post_data_json)
    legacy["order"].pop("contractDeliveryDate")
    assert api(designer,"POST",source+"/formal-order/check",legacy)["status"]==200
    for conflict in ("po","contract"):
        bad=deepcopy(check.request.post_data_json)
        if conflict=="po":
            # Old callers may use either same-meaning field on a line.
            bad["order"]["lines"][1].update(deliveryDate=None,customerWarehouseArrivalDate="2027-04-22")
        else:
            bad["order"]["contractDeliveryDate"]="2027-04-22"
        rejection_statuses={}
        rejection_messages={}
        for suffix in ("/formal-order/check","/confirm","/formal-order/time-request"):
            payload={**bad,"fingerprint":check.json()["fingerprint"],"reason":"隔离测试矛盾的客户合同交期"} if suffix.endswith("time-request") else bad
            rejected=api(designer,"POST",source+suffix,payload,"contract-customer-date-"+conflict+suffix.replace("/","-"))
            rejection_statuses[suffix]=rejected["status"]
            rejection_messages[suffix]=rejected["body"].get("error",{}).get("message","")
        observed=api(designer,"GET",source+"/formal-order")["body"]
        print("FORMAL_CONTRACT_CUSTOMER_DATE_CONFLICT",conflict,rejection_statuses,
              "persistedDates",[x["customerDate"] for x in observed["order"]["lines"]] if observed["order"] else None,file=sys.stderr,flush=True)
        assert rejection_statuses=={"/formal-order/check":400,"/confirm":400,"/formal-order/time-request":400}
        assert all("必须共用客户合同交期" in message for message in rejection_messages.values()),rejection_messages
        assert observed["order"] is None and observed["pending"] is None
    expect(designer.get_by_label("客户合同交期",exact=True)).to_have_count(1)
    expect(designer.get_by_label("PO 1 客户要求交货日期")).to_have_count(0)
    def confirmed_payload(payload):
        if not review2:
            return payload
        # The original service also accepts a PO-specific temporary identity
        # from earlier clients. The unchanged current page has no such input.
        updated=deepcopy(payload)
        assert not updated["order"]["lines"][1]["poNumber"]
        updated["order"]["lines"][1]["temporaryStyleNo"]="C1-R2-PO-TEMP-2"
        return updated
    def temporary_po_request(route):
        route.continue_(post_data=json.dumps(confirmed_payload(route.request.post_data_json),ensure_ascii=False))
    pattern="**/api/digital-production/sources/*/confirm"
    if review2:
        designer.route(pattern,temporary_po_request)
    try:
        confirmed=act(designer,"确认正式下单","POST","/confirm")
    finally:
        if review2:
            designer.unroute(pattern,temporary_po_request)
    order=confirmed.json()
    if review2:
        assert [line["poNumber"] for line in order["lines"]]==["FORMAL-SYNTHETIC-1",None]
    assert [x["customerDate"] for x in order["lines"]]==["2027-04-20","2027-04-20"]
    designer.reload(wait_until="domcontentloaded")
    designer.get_by_role("button",name="客户确认下单",exact=True).click()
    for line in order["lines"]:
        label=line["poNumber"] or "原款号"
        expect(designer.get_by_text(f'{label} · {line["color"]} · {line["quantity"]} 件 · 2027-04-20',exact=True)).to_be_visible(timeout=15000)
    assert api(designer,"GET",source+"/formal-order")["body"]["order"]==order
    report["formalContractCustomerDate"]={"date":"2027-04-20","poDates":[x["customerDate"] for x in order["lines"]],
      "oneInput":True,"refreshReadback":True,"distinctDatesRejected":True,"noPartialOrderOrRequest":True}
    assert [x["quantity"] for x in order["lines"]]==[3,4]
    assert len({line["lineId"] for line in order["lines"]})==2 and order["sourceId"]==source_id
    expect(designer.get_by_text("正式母单已确认",exact=True)).to_be_visible()
    same=api(designer,"POST",source+"/confirm",confirmed_payload(confirmed.request.post_data_json),confirmed.request.headers["idempotency-key"])
    assert same["status"]==200 and same["body"]==order
    changed=deepcopy(confirmed_payload(confirmed.request.post_data_json))
    changed["order"]["lines"][0]["sizes"][0]["quantity"]+=1
    assert api(designer,"POST",source+"/confirm",changed,"formal-changed-quantity")["status"]==409
    designer.screenshot(path=str(out/"formal-order-original-confirmed.png"))
    designer.get_by_role("link",name="打开原报价与预算").click()
    expect(designer.get_by_role("heading",name="报价中心")).to_be_visible(timeout=15000)
    designer.get_by_label("加工报价 IE").select_option(label="合成ie")
    incomplete=api(designer,"GET",source+"/quotation")["body"]
    row=next(x for x in incomplete["rows"] if x["name"]=="原测试面料")
    assert row["unit"]=="", row
    before=act(designer,"采用纸样依据并指派 IE","PUT","/quotation/assignment",409)
    assert "计价单位" in before.json()["error"]["message"], before.json()
    print("C1_REVIEW_REPRO_MISSING_PRICING_UNIT_BLOCKS_ASSIGNMENT",flush=True)
    unit_label="采用原纸样计价单位（公斤）"
    expect(designer.get_by_role("button",name=unit_label,exact=True)).to_be_visible(timeout=12000)
    choice=next(x for x in incomplete["materialUnitChoices"] if x["rowId"]==row["rowId"])
    explicit={**choice,"expectedVersion":incomplete["version"]}
    assert api(designer,"PUT",source+"/quotation/material-unit",{**explicit,"artifactVersion":choice["artifactVersion"]+1},"formal-unit-no-stale-paper")["status"]==409
    assert api(designer,"PUT",source+"/quotation/material-unit",{**explicit,"pricingUnit":"米"},"formal-unit-do-not-guess")["status"]==409
    adopted=act(designer,unit_label,"PUT","/quotation/material-unit")
    original=adopted.request.post_data_json
    assert original["rowId"]==row["rowId"] and original["pricingUnit"]=="公斤", original
    assert api(other,"PUT",source+"/quotation/material-unit",original,"formal-unit-other-designer")["status"]==403
    assert api(designer,"PUT",source+"/quotation/material-unit",{**original,"expectedVersion":adopted.json()["version"],"pricingUnit":"米"},"formal-unit-no-conversion")["status"]==409
    as_adopted=api(designer,"GET",source+"/quotation")["body"]
    material=next(x for x in as_adopted["rows"] if x["rowId"]==row["rowId"])
    assert material["unit"]=="公斤" and material["unitPrice"]=="", material
    retry=api(designer,"PUT",source+"/quotation/material-unit",original,adopted.request.headers["idempotency-key"])
    assert retry["status"]==200 and retry["body"]==adopted.json()
    designer.get_by_label("原测试面料 单价").fill("3.5")
    act(designer,"保存材料价","PUT","/quotation/material-price")
    designer.get_by_label("加工报价 IE").select_option(label="合成ie")
    act(designer,"采用纸样依据并指派 IE","PUT","/quotation/assignment")
    report["formalPricingUnit"]={"unit":"公斤","historicalUnit":row["unit"],"otherDesignerDenied":True,"unitConversionDenied":True,"sameReceipt":True}
    print("C1_REVIEW_ORIGINAL_SAME_MATERIAL_PAPER_UNIT_ADOPTION_PASS",flush=True)
    ie=session("ie")
    ie.goto(base+"/ui/digital-production?workspace=quotation",wait_until="domcontentloaded")
    ie.get_by_role("link",name=data["style"]+" · 打开原报价").click()
    ie.get_by_label("IE 加工单价（元/件）").fill("12.50")
    priced=act(ie,"提交 IE 加工报价","PUT","/quotation/ie-price")
    assert api(designer,"PUT",source+"/quotation/ie-price",priced.request.post_data_json,"formal-designer-no-ie")["status"]==403
    assert api(ie,"GET",source+"/quotation")["body"]["rows"][0]["section"]=="外发工序"
    assert len(api(ie,"GET",source+"/quotation")["body"]["rows"])==1
    base_budget="/api/digital-production/orders/"+order["productionOrderId"]+"/budget"
    assert api(ie,"GET",base_budget)["status"]==404
    ie.screenshot(path=str(out/"formal-quote-original-ie.png"))
    designer.reload(wait_until="domcontentloaded")
    expect(designer.get_by_label("实报客户不含税每件金额")).to_be_visible(timeout=15000)
    designer.get_by_label("实报客户不含税每件金额").fill("25.00")
    designer.get_by_label("客户确认依据").fill("隔离合成客户真实操作演练的报价确认")
    confirmed_quote=act(designer,"登记客户实际确认","POST","/quotation/confirm")
    quote_version=confirmed_quote.json()["version"]
    draft_status=api(designer,"GET",base_budget)["body"]
    assert draft_status["version"]==0 and draft_status["publishedAt"] is None
    designer.get_by_label("面料属性").fill("合成棉布")
    designer.get_by_label("产品类别").fill("同源合成开襟款")
    designer.get_by_label("真实外发范围").fill("原报价所需车缝加工")
    designer.get_by_label("运输费").fill("1.00")
    designer.get_by_label("CM").fill("0.25")
    draft=act(designer,"保存预算草稿","PUT","/budget")
    assert draft.json()["status"]=="draft"
    draft_version=draft.json()["version"]
    draft_status=api(designer,"GET",base_budget)["body"]
    assert draft_status["status"]=="draft" and draft_status["publishedAt"] is None
    assert draft_status["document"]["outsourcingUnitPrice"]=="12.5"
    assert api(designer,"POST",base_budget+"/publish",{"expectedVersion":draft_version,"sourceQuoteVersion":quote_version},"formal-designer-no-publish")["status"]==403
    merch=session("merch")
    merch.goto(base+"/ui/digital-production?workspace=quotation",wait_until="domcontentloaded")
    merch.get_by_role("link",name=data["style"]+" · 打开原报价").click()
    published=act(merch,"发布正式预算","POST","/budget/publish")
    expect(merch.get_by_text("预算已正式发布",exact=True)).to_be_visible(timeout=15000)
    final=api(merch,"GET",base_budget)["body"]
    assert final["status"]=="published" and final["version"]==draft_version and final["publishedAt"] is not None
    assert final["productionOrderId"]==order["productionOrderId"] and final["quoteVersion"]==quote_version
    replay=api(merch,"POST",base_budget+"/publish",published.request.post_data_json,published.request.headers["idempotency-key"])
    assert replay["status"]==200 and replay["body"]==published.json()
    assert api(designer,"PUT",source+"/quotation/material-unit",{**original,"expectedVersion":quote_version},"formal-do-not-touch-frozen-quote")["status"]==409
    merch.screenshot(path=str(out/"formal-budget-original-published.png"))
    report["formalBudget"]={"sourceId":source_id,"productionOrderId":order["productionOrderId"],"poQuantities":[3,4],
      "otherOwnerDenied":blocked["status"],"sameConfirmReceipt":True,"ieOwnRowOnly":True,"designerCannotPublish":True,
      "quoteVersion":quote_version,"budgetVersion":draft_version,"frozenIe":"12.5","samePublishReceipt":True}
    print("C1_FORMAL_SAME_SOURCE_PO_IE_CUSTOMER_BUDGET_BROWSER_PASS",flush=True)
    if os.environ.get("M2B_VERIFY_C1_STOP_REPLAY")=="1":
        from native_sourcing import check_stopped_receipt
        assert change_c1_backend
        check_stopped_receipt(base,report,merch,session,api,change_c1_backend)
    elif os.environ.get("M2B_VERIFY_C1_WRITE")=="1":
        from native_sourcing import complete_native_sourcing
        complete_native_sourcing(base,out,report,merch,session,api,order)



def complete_original_formal_late(base, report, source_id, designer, api, session, *, due="2027-01-10", expected_material=None):
    check=formal_order_page(designer,base,source_id,due,1)
    schedule=check.json()
    assert schedule["feasibility"]=="insufficient",schedule
    if expected_material:
        assert schedule["lines"][0]["goal"]==due and schedule["lines"][0]["expectedEnd"][:10]>=expected_material,schedule
    suffix="-future-material" if expected_material else ""
    raw=check.request.post_data_json
    path="/api/digital-production/sources/"+source_id
    before=api(designer,"POST",path+"/confirm",raw,"formal-before-approval"+suffix)
    assert before["status"]==409 and before["body"]["error"]["code"]=="ORDER_TIME_REQUEST_REQUIRED"
    assert api(designer,"GET",path+"/formal-order")["body"]["order"] is None
    designer.get_by_label("正式时效申请原因").fill("合成原单交期紧，需要实际有权人员核准")
    request=act(designer,"提交正式时效申请","POST","/formal-order/time-request")
    approval_id=request.json()["requestId"]
    approval="/api/digital-production/formal-order/time-requests/"+approval_id
    blocked=api(designer,"POST",approval+"/apply",{"expectedVersion":1,"reason":"未经授权自批"},"formal-designer-no-approval"+suffix)
    assert blocked["status"]==403
    assert api(designer,"POST",path+"/confirm",raw,"formal-pending-approval"+suffix)["status"]==409
    assert api(designer,"GET",path+"/formal-order")["body"]["order"] is None
    manager=session("manager")
    manager.goto(base+"/ui/digital-production?formalTimeRequest="+approval_id,wait_until="domcontentloaded")
    manager.get_by_label("正式批准原因").fill("本次合成正式单按原权限接受已核实的时效缺口")
    applied=act(manager,"批准并确认正式母单","POST","/apply")
    assert applied.json()["order"]["sourceId"]==source_id and applied.json()["state"]=="applied"
    replay=api(manager,"POST",approval+"/apply",applied.request.post_data_json,applied.request.headers["idempotency-key"])
    assert replay["status"]==200 and replay["body"]==applied.json()
    receipt={"sourceId":source_id,"requestId":approval_id,"directRejected":409,"designerDenied":403,
     "state":"applied","sameApprovalReceipt":True}
    if expected_material:
        receipt.update({"material":"原测试辅料","expectedMaterial":expected_material,"due":due,
          "forecastEnd":schedule["lines"][0]["expectedEnd"],"noOrderBeforeApproval":True})
        report["formalFutureMaterial"]=receipt
        print("C1_REVIEW2_FUTURE_MATERIAL_ORIGINAL_APPROVAL_BROWSER_PASS",flush=True)
    else:
        report["formalApproval"]=receipt
        print("C1_FORMAL_LATE_ORIGINAL_APPROVAL_BROWSER_PASS",flush=True)
