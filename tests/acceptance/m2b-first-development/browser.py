import json,re,sys,threading,http.client,os
from pathlib import Path
from urllib.parse import urlparse, parse_qs
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from playwright.sync_api import sync_playwright, expect
from settings import configure_from_empty

here=Path.cwd()

def site(dist, httpport, apiport):
    class Handler(SimpleHTTPRequestHandler):
        def __init__(self,*a,**kw):super().__init__(*a,directory=str(dist),**kw)
        def log_message(self,*_):pass
        def upstream(self):
            conn=http.client.HTTPConnection("127.0.0.1",self.server.api_port,timeout=12)
            n=int(self.headers.get("Content-Length") or "0")
            payload=self.rfile.read(n) if n else None
            headers={k:v for k,v in self.headers.items() if k.lower() not in {"connection","accept-encoding","host","content-length"}}
            headers["Host"]=self.headers["Host"]
            conn.request(self.command,self.path.removeprefix("/api"),payload,headers)
            resp=conn.getresponse()
            content=resp.read()
            self.send_response(resp.status)
            for k,v in resp.getheaders():
                if k.lower() not in {"connection","transfer-encoding","content-length"}:self.send_header(k,v)
            self.send_header("Content-Length",str(len(content)))
            self.end_headers()
            try:self.wfile.write(content)
            except (BrokenPipeError,ConnectionResetError):pass  # browser aborted on navigation
            finally:conn.close()
        def do_GET(self):
            if self.path.startswith("/api/"): return self.upstream()
            if self.path.startswith("/ui/"): self.path="/index.html"
            return super().do_GET()
        do_POST=do_PUT=do_PATCH=do_DELETE=upstream
    s=ThreadingHTTPServer(("127.0.0.1",httpport),Handler)
    s.api_port=apiport
    threading.Thread(target=s.serve_forever,daemon=True).start()
    return s


from formal_budget import complete_original_formal_budget, complete_original_formal_late

data=json.load(sys.stdin)
root=here.parent
out=Path(os.environ["M2B_LOCAL_EVIDENCE_DIR"])
webport=int(os.environ["M2B_LOCAL_WEB_PORT"])
server=site(here/"apps/web/dist",webport,data["apiPort"])
base=f"http://127.0.0.1:{webport}"
report={"network":[],"errors":[],"phase":"launch"}
with sync_playwright() as runtime:
 browser=runtime.chromium.launch(executable_path=os.environ["M2B_LOCAL_CHROMIUM"],args=["--no-sandbox","--disable-dev-shm-usage","--disable-background-networking"])
 try:
  def session(name):
   context=browser.new_context(viewport={"width":1480,"height":1460},service_workers="block")
   context.add_cookies([{"name":"dx_rework_session","value":data[name],"url":base,"httpOnly":True,"sameSite":"Lax"}])
   context.route("**/*",lambda route: route.continue_() if urlparse(route.request.url).hostname=="127.0.0.1" else route.abort())
   page=context.new_page()
   page.set_default_timeout(8000)
   page.on("pageerror",lambda error: report["errors"].append(str(error)[:300]))
   page.on("response",lambda r:report["network"].append([name,r.request.method,urlparse(r.url).path,r.status]) if urlparse(r.url).path.startswith("/api/") else None)
   return page
  report["phase"]="original designer workspace and controls"
  def fill_original_draft(designer,style_code,due_date,expected_material=None):
   original=base+"/ui/digital-production?workspace=designer&section=create"
   designer.goto(original,wait_until="domcontentloaded")
   expect(designer.get_by_role("heading",name="开发草稿箱")).to_be_visible(timeout=10000)
   expect(designer.get_by_role("button",name="纯开发单")).to_be_visible(timeout=10000)
   designer.get_by_role("button",name="纯开发单").click()
   expect(designer.get_by_role("heading",name="创建开发单")).to_be_visible()
   def choose(page,label,option):
    trigger_id={"衣类":"#development-create-garment","品牌":"#development-create-customer"}.get(label)
    control=page.locator(trigger_id) if trigger_id else page.get_by_role("combobox",name=re.compile(label)).or_(page.get_by_role("button",name=re.compile(label))).first
    control.focus()
    control.press("ArrowDown")
    target=page.get_by_role("option",name=re.compile(option))
    expect(target).to_be_visible(timeout=12000)
    target_id=target.get_attribute("id")
    assert target_id
    for _ in range(page.get_by_role("option").count()+2):
     active=page.evaluate("""() => {
       const focused=document.activeElement;
       return focused?.getAttribute('aria-activedescendant') ||
         document.querySelector('[aria-expanded="true"][aria-activedescendant]')?.getAttribute('aria-activedescendant');
     }""")
     if active==target_id:
      page.keyboard.press("Enter")
      break
     page.keyboard.press("ArrowDown")
    else:
     raise AssertionError("Keyboard did not reach visible option "+option)
    expect(target).not_to_be_visible()
   choose(designer,"衣类","上装")
   choose(designer,"品牌","合成品牌")
   choose(designer,"销售系列","P02")
   choose(designer,"性别","男装")
   designer.get_by_role("textbox",name="临时款号").fill(style_code)
   designer.locator("#development-workbench-styleName").fill("合成原页面设计")
   from PIL import Image
   from io import BytesIO
   buffer=BytesIO()
   Image.new("RGB",(4,4),(220,100,80)).save(buffer,format="PNG")
   designer.locator('input[type=file]').first.set_input_files({"name":"synthetic-original-design.png","mimeType":"image/png","buffer":buffer.getvalue()})
   report["phase"]="original shows actual image and material"
   expect(designer.locator('img[alt*="主款图"]').first).to_be_visible(timeout=10000)
   designer.get_by_role("textbox",name=re.compile("主布 A.*品名")).first.fill("原测试面料")
   designer.get_by_role("textbox",name=re.compile("主布 A.*规格")).first.fill("40支")
   designer.get_by_role("textbox",name=re.compile("主布 A.*成分")).first.fill("棉")
   designer.get_by_role("textbox",name=re.compile("主布 A.*颜色")).first.fill("黑")
   designer.get_by_role("textbox",name=re.compile("主布 A.*数量")).first.fill("1")
   designer.get_by_role("button",name=re.compile("主布 A.*供应商")).first.click()
   designer.get_by_role("button",name=re.compile("合成春款主布供应商")).click()
   designer.get_by_role("textbox",name=re.compile("主布 A.*单价")).first.fill("3.5")
   if expected_material:
    aux=designer.locator("#development-materials")
    aux.get_by_role("button",name=re.compile("添加辅料")).click()
    aux.get_by_role("textbox",name="辅料 品名",exact=True).fill("原测试辅料")
    aux.get_by_role("textbox",name="辅料 规格",exact=True).fill("19mm")
    aux.get_by_role("button",name="辅料 供应商").click()
    designer.get_by_role("button",name="合成春款主布供应商").click()
    aux.get_by_role("textbox",name="辅料 材料颜色",exact=True).fill("黑")
    aux.get_by_role("textbox",name="辅料 数量",exact=True).fill("2")
    choose(designer,"^单位","^个$")
    aux.get_by_role("textbox",name=re.compile("辅料 单价")).fill("2")
    choose(designer,"辅料 已有实物","^否$")
    aux.get_by_label("辅料 预计到料日期").fill(expected_material)
   with designer.expect_response(lambda r:r.request.method=="PUT" and r.url.endswith("/development"),timeout=18000) as design_saved:
    designer.get_by_role("button",name="保存草稿").click()
   assert design_saved.value.status==200,design_saved.value.json()
   initial=design_saved.value.json()
   if expected_material:
    recorded=next(x for x in initial["document"]["materials"] if x["name"]=="原测试辅料")
    assert recorded["expectedDate"]==expected_material and recorded["requiredThisRound"] and not recorded["available"],recorded
   assert initial["status"]=="draft" and initial["version"]==1 and initial["designStyleNo"]==""
   assert initial["document"]["files"][0]["kind"]=="款图"
   designer.screenshot(path=str(out/(style_code+"-saved-draft.png")))
   designer.get_by_role("button",name="返回开发草稿箱").click()
   designer.get_by_role("button",name=re.compile(style_code+".*继续填写")).click()
   expect(designer.get_by_role("textbox",name="临时款号")).to_have_value(style_code,timeout=8000)
   expect(designer.locator('img[alt*="主款图"]').first).to_be_visible(timeout=10000)
   designer.wait_for_function("""()=>{const i=document.querySelector('img[alt*="主款图"]');return i?.complete&&i.naturalWidth>0}""")
   designer.get_by_role("button",name="下一步").click()
   report["phase"]="original reopened design making and timing"
   designer.get_by_role("button",name=re.compile("添加.*颜色|添加.*打板|添加一行")).first.click()
   designer.get_by_role("textbox",name="第 1 行 颜色").fill("黑")
   designer.get_by_role("textbox",name="第 1 行 尺码").fill("M")
   designer.get_by_role("spinbutton",name="第 1 行 件数").fill("1")
   designer.locator("#development-returnDate").fill(due_date)
   choose(designer,"打板品类","合成首发板房品类")
   expect(designer.get_by_text(re.compile("执行单价.*7.25"))).to_be_visible(timeout=9000)
   designer.screenshot(path=str(out/(style_code+"-before-first.png")))
   return initial
  designer=session("designer")
  formal_budget=os.environ.get("M2B_BROWSER_CASE")=="formal-budget"
  configure_from_empty(session("manager"),designer,base,mixed_sewing_calendars=formal_budget)
  if os.environ.get("M2B_BROWSER_CASE")=="pagination":
   page=designer
   page.goto(base+"/ui/digital-production?workspace=designer&section=create",wait_until="domcontentloaded")
   box=page.get_by_role("region",name="开发草稿箱")
   expect(box).to_be_visible()
   created=page.evaluate("""async () => {
    const result=[];
    for(let i=0;i<17;i++){
     const r=await fetch('/api/digital-production/sources/numbered-drafts',{
      method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':'m2b-page-'+i},
      body:JSON.stringify({developmentType:'头版',temporaryStyleNo:i===0?null:'PAGE-'+i,
       numbering:{kind:'development',customerCode:null,productGroup:'男装',salesYear:2027,salesSeries:'P02'}})});
     if(!r.ok)throw Error('draft setup '+r.status);
     result.push(await r.json());
    } return result;
   }""")
   page.reload(wait_until="domcontentloaded")
   expect(box.get_by_text("第 1 页 · 共 17 条")).to_be_visible()
   first=box.get_by_role("button",name=re.compile("继续填写"))
   assert first.count()==15
   assert len(set(first.all_text_contents()))==15
   box.get_by_role("button",name="下一页").click()
   expect(box.get_by_text("第 2 页 · 共 17 条")).to_be_visible()
   expect(first).to_have_count(2)
   box.get_by_role("button",name=re.compile("头版草稿")).click()
   expect(page.get_by_role("textbox",name="临时款号")).to_have_value("")
   page.get_by_role("button",name="返回开发草稿箱").click()
   expect(box.get_by_text("第 2 页 · 共 17 条")).to_be_visible()
   box.get_by_role("textbox",name="搜索草稿款号").fill("PAGE-16")
   expect(box.get_by_text("第 1 页 · 共 1 条")).to_be_visible()
   expect(first).to_have_count(1)
   assert len(created)==17
   report.update({"phase":"pagination done","pages":[15,2],"reopenedUnnumbered":True,"filterReset":True})
   print("M2B_DRAFT_PAGINATION_BROWSER_PASS",flush=True)
   sys.exit(0)
  without_pricing_unit=os.environ.get("M2B_BROWSER_CASE")=="formal-budget"
  def legacy_missing_unit(route):
   # Reproduce an accepted older client payload through the real draft write.
   # No DB fixture: the exact same browser uses the actual portal for all actions.
   if route.request.method!="PUT":
    route.continue_()
    return
   payload=route.request.post_data_json
   for material_line in payload["document"]["materials"]:
    if material_line["name"]=="原测试面料":
     material_line.pop("pricingUnit",None)
     material_line.pop("lineTotal",None)
   route.continue_(post_data=json.dumps(payload,ensure_ascii=False))
  draft_pattern="**/api/digital-production/sources/*/development"
  if without_pricing_unit: designer.route(draft_pattern,legacy_missing_unit)
  initial=fill_original_draft(designer,"DOC-BROWSER-FIRST","2027-01-15")
  original=designer.url
  report["phase"]="original designer first publication"
  with designer.expect_response(lambda r:r.request.method=="POST" and r.url.endswith("/development/publish"),timeout=17000) as design_published:
   designer.get_by_role("button",name="发布开发资料").click()
  assert design_published.value.status==200,design_published.value.json()
  result=design_published.value.json()
  assert result["sourceId"]==initial["sourceId"] and result["version"]==3 and result["status"]=="published"
  assert result["designStyleNo"]=="PILOTMTT2027P02-001"
  if without_pricing_unit:
   designer.unroute(draft_pattern,legacy_missing_unit)
   accepted=next(x for x in result["document"]["materials"] if x["name"]=="原测试面料")
   assert not accepted.get("pricingUnit") and accepted.get("unitPrice")=="3.5", accepted
   report["legacyInputPreserved"]={"pricingUnit":accepted.get("pricingUnit"),"unitPrice":accepted["unitPrice"]}
  expect(designer.get_by_text(result["designStyleNo"],exact=True)).to_be_visible()
  expect(designer.get_by_role("complementary",name="本单时效结果")).to_contain_text("本单时效充足")
  designer.screenshot(path=str(out/"designer-original-published.png"))
  print("M2B_CONTROL_STOP_INTAKE",flush=True)
  designer.wait_for_function("async ()=>(await (await fetch('/api/digital-production/options')).json()).creationEnabled===false")
  data.update({"sourceId":result["sourceId"],"style":result["designStyleNo"],"taskId":result["taskId"]})
  clerk=session("clerk")
  clerk.goto(base+"/ui/my-tasks",wait_until="domcontentloaded")
  card=clerk.locator(".my-todo-row").filter(has_text=data["style"])
  expect(card).to_have_count(1,timeout=12000)
  expect(card.get_by_role("heading",name="文员核配委派")).to_be_visible()
  report["phase"]="real native material form"
  card.click()
  expect(clerk.get_by_role("heading",name="核对本轮材料")).to_be_visible(timeout=10000)
  assert '/ui/digital-production' in clerk.url and 'task='+data["taskId"] in clerk.url
  material=clerk.get_by_label("原测试面料使用情况")
  material.select_option("use")
  for field in ("数量相符","颜色相符","规格相符"):
   clerk.get_by_role("checkbox",name="原测试面料 "+field).check()
  report["phase"]="blocked without original physical confirmation"
  button=clerk.get_by_role("button",name="核对完成并提交")
  with clerk.expect_response(lambda r:r.request.method=="POST" and r.url.endswith("/execution/check"),timeout=12000) as negative:
   button.click()
  assert negative.value.status==409,negative.value.json()
  expect(clerk.get_by_role("alert")).to_contain_text("实物已到",timeout=7000)
  expect(clerk.get_by_role("checkbox",name="原测试面料 实物已到")).not_to_be_checked()
  clerk.get_by_role("checkbox",name="原测试面料 实物已到").check()
  report["phase"]="save four actual inputs"
  with clerk.expect_response(lambda r:r.request.method=="POST" and r.url.endswith("/execution/material-verification"),timeout=10000) as saved:
   clerk.get_by_role("button",name="保存核料输入").click()
  assert saved.value.status==200,saved.value.json()
  body=saved.value.request.post_data_json
  assert all(body["entries"][0][f] is True for f in ["physical","quantity","color","specification"])
  expect(clerk.get_by_text("输入已保存为草稿",exact=False)).to_be_visible(timeout=6000)
  clerk.screenshot(path=str(out/"original-clerk-four-fields.png"))
  report["phase"]="native check submission and original arrangement"
  with clerk.expect_response(lambda r:r.request.method=="POST" and r.url.endswith("/execution/check"),timeout=10000) as submit:
   button.click()
  assert submit.value.status==200 and submit.value.json()["taskId"]==data["taskId"],submit.value.json()
  expect(clerk.get_by_role("heading",name="安排本轮师傅")).to_be_visible(timeout=10000)
  assert "arrangement="+data["sourceId"] in clerk.url
  selector=clerk.get_by_role("combobox",name="安排开发纸样",exact=True)
  selector.fill("合成worker")
  clerk.get_by_role("option",name="合成worker",exact=True).click()
  with clerk.expect_response(lambda r:r.request.method=="PUT" and r.url.endswith("/execution/arrangement"),timeout=10000) as assigned:
   clerk.get_by_role("button",name="保存本轮安排").click()
  assert assigned.value.status==200,assigned.value.json()
  expect(clerk.get_by_text("本轮安排已保存",exact=False)).to_be_visible(timeout=7000)
  clerk.screenshot(path=str(out/"original-clerk-arranged.png"))
  worker=session("worker")
  worker.goto(base+"/ui/my-tasks?module=digital_production",wait_until="domcontentloaded")
  row=worker.locator(".my-todo-row").filter(has_text=data["style"])
  expect(row).to_have_count(1,timeout=10000)
  expect(row.get_by_role("heading",name="开发纸样")).to_be_visible()
  worker.screenshot(path=str(out/"paper-original-mine.png"))

  report["phase"]="paper owner enters the original form"
  row.click()
  expect(worker.get_by_role("heading",name="纸样三件套")).to_be_visible(timeout=10000)
  expect(worker.get_by_text("第 1 轮 · 原资料 V3",exact=True)).to_be_visible()
  paper_url=urlparse(worker.url)
  paper_task=parse_qs(paper_url.query)["task"][0]
  source_url="/api/digital-production/sources/"+data["sourceId"]+"/execution"
  cutter=session("cutter")
  def api(page,method,path,body=None,key=None):
   return page.evaluate("""async ([method,path,body,key])=>{
     const response=await fetch(path,{method,credentials:"include",
       headers:{...(body?{"content-type":"application/json"}:{}),...(key?{"idempotency-key":key}:{})},
       ...(body?{body:JSON.stringify(body)}:{})});
     return {status:response.status,body:await response.json()};
   }""",[method,path,body,key])
  def cutter_todo_count():
   return api(cutter,"GET","/api/todos/mine?module=digital_production")["body"]["totalCount"]
  cutter.goto(base+"/ui/my-tasks?module=digital_production",wait_until="domcontentloaded")
  assert cutter_todo_count()==0
  assert api(clerk,"GET",source_url+"/technical")["status"]==404
  assert api(cutter,"GET",source_url+"/technical")["status"]==404
  expect(worker.get_by_role("button",name="纸样完成，交给下一位")).to_be_disabled()
  technical=api(worker,"GET",source_url+"/technical")["body"]
  visible_document=technical["sheet"]["document"]
  material=visible_document["materials"][0]
  assert "unitPrice" not in material and "lineTotal" not in material and "customerOrderDraft" not in visible_document
  stale_id="90df1000-0000-4000-8000-000000000003"
  early={"taskId":paper_task,"attachmentIds":[],"artifactRef":{"id":stale_id,"version":1,"scopeRef":"整款"},"note":""}
  assert api(worker,"POST",source_url+"/complete",early,"before-paper-artifact")["status"]==409
  assert api(cutter,"POST",source_url+"/complete",early,"cutter-early-unassigned")["status"]==404
  assert api(clerk,"POST",source_url+"/complete",early,"clerk-early-no-role")["status"]==404
  report["phase"]="real bytes and original technical fields"
  plt=b"IN;SP1;PU0,0;PD100,0,100,100,0,100,0,0;PU;SP0;"
  with worker.expect_response(lambda r:r.request.method=="POST" and r.url.endswith("/finalize"),timeout=12000) as uploaded:
   worker.get_by_label("选择PLT文件").set_input_files({"name":"synthetic-paper-v1.plt","mimeType":"application/octet-stream","buffer":plt})
  assert uploaded.value.status==200,uploaded.value.json()
  expect(worker.get_by_text("当前引用 1 个原件",exact=False)).to_be_visible(timeout=7000)
  original_paper_unit="公斤" if os.environ.get("M2B_BROWSER_CASE")=="formal-budget" else "米"
  worker.get_by_label("第1项用量单位").fill(original_paper_unit)
  worker.get_by_label("第1项单件用量").fill("1.25")
  worker.get_by_label("尺码列（逗号或顿号分隔）").fill("M")
  worker.get_by_label("基码",exact=True).select_option("M")
  if worker.get_by_label("第1部位名称").count()==0:
   worker.get_by_role("button",name="添加测量部位").click()
  worker.get_by_label("第1部位名称").fill("胸围")
  worker.get_by_label("胸围 M",exact=True).fill("96")
  worker.get_by_label("第1部位公差").fill("0.5")
  worker.get_by_label("第1部位量法").fill("平量")
  worker.screenshot(path=str(out/"paper-original-three-parts.png"))
  with worker.expect_response(lambda r:r.request.method=="POST" and r.url.endswith("/technical/artifacts"),timeout=10000) as published:
   worker.get_by_role("button",name="发布技术成果").click()
  assert published.value.status==200,published.value.json()
  artifact=published.value.json()
  expect(worker.get_by_text("本轮技术成果已发布",exact=False)).to_be_visible(timeout=7000)
  assert cutter_todo_count()==0
  payload=published.value.request.post_data_json
  assert payload["body"]["consumptionRows"][0]=={"materialId":material["materialId"],"unit":original_paper_unit,"consumption":"1.25"}
  assert payload["body"]["baseSizeTable"]["measurements"][0]["values"]==["96"]
  assert payload["taskId"]==paper_task and payload["expectedDocumentVersion"]==3
  assert api(clerk,"POST",source_url+"/technical/artifacts",payload,"clerk-no-paper-write")["status"]==404
  assert api(cutter,"POST",source_url+"/technical/artifacts",payload,"other-worker-no-paper-write")["status"]==404
  missing={**payload,"body":{**payload["body"],"pltAttachmentIds":[]},"expectedVersion":1}
  assert api(worker,"POST",source_url+"/technical/artifacts",missing,"paper-no-plot")["status"]==400
  stale={**payload,"expectedDocumentVersion":2,"expectedVersion":1}
  assert api(worker,"POST",source_url+"/technical/artifacts",stale,"paper-stale-document")["status"]==409
  report["phase"]="original paper files and original image downloads"
  role_original = worker.get_by_role("link",name=re.compile("下载原款图")).first
  role_plot = worker.get_by_role("link",name=re.compile("下载原PLT")).first
  expect(role_original).to_be_visible(timeout=8000)
  expect(role_plot).to_be_visible(timeout=8000)
  no_role=session("noRole")
  unrelated_designer=session("other")
  for idx, authorized_link in enumerate([role_original,role_plot]):
   relative = authorized_link.get_attribute("href")
   link = base + relative
   good = worker.request.get(link)
   assert good.status == 200 and len(good.body()) > 0
   assert cutter.request.get(link,max_redirects=0).status in [403,404]
   # Existing identity policy disables an employee with no role before business dispatch.
   unassigned = no_role.request.get(link, max_redirects=0)
   assert (unassigned.status, unassigned.json()["error"]["code"]) == (401, "ACCOUNT_DISABLED" if idx == 0 else "SESSION_INVALID")
   assert unrelated_designer.request.get(link,max_redirects=0).status == 404
   other_source = "e3789572-f3ac-407c-a166-7ce819afa4b9"
   bad = link.replace(data["sourceId"],other_source)
   assert worker.request.get(bad,max_redirects=0).status in [403,404]
  clerk.goto(base+"/ui/digital-production?arrangement="+data["sourceId"]+"&round=1",wait_until="domcontentloaded")
  clerk_image=clerk.get_by_role("link",name=re.compile("下载原款图")).first
  expect(clerk_image).to_be_visible(timeout=8000)
  clerk_file=clerk.request.get(base+clerk_image.get_attribute("href"))
  assert clerk_file.status == 200 and len(clerk_file.body()) > 0
  report["attachmentBoundary"]={"workerOriginalImage":True,"workerBoundPlot":True,"clerkOriginalImage":True,"wrongWorkerDenied":True,"otherSourceDenied":True,"noRoleDenied":True,"unrelatedRoleDenied":True}
  report["phase"]="original explicit completion and single cutter"
  worker.get_by_label("交出说明").fill("本轮合成首版纸样已核")
  with worker.expect_response(lambda r:r.request.method=="POST" and r.url.endswith("/execution/complete"),timeout=12000) as completed:
   worker.get_by_role("button",name="纸样完成，交给下一位").click()
  assert completed.value.status==200,completed.value.json()
  expect(worker.get_by_text("本轮纸样已完成并交固定裁板",exact=True)).to_be_visible(timeout=7000)
  worker.screenshot(path=str(out/"paper-original-completed.png"))
  complete_body=completed.value.request.post_data_json
  key=completed.value.request.headers["idempotency-key"]
  replay=api(worker,"POST",source_url+"/complete",complete_body,key)
  assert replay["status"]==200 and completed.value.json()==replay["body"]
  assert api(worker,"POST",source_url+"/complete",complete_body,"repeat-paper-new-key")["status"]==409
  cutter.reload(wait_until="domcontentloaded")
  next_row=cutter.locator(".my-todo-row").filter(has_text=data["style"])
  expect(next_row).to_have_count(1,timeout=10000)
  expect(next_row.get_by_role("heading",name="固定裁板")).to_be_visible()
  cutter.screenshot(path=str(out/"cutter-single-original-todo.png"))
  assert cutter_todo_count()==1
  if os.environ.get("M2B_BROWSER_CASE")=="formal-budget":
   report["phase"]="same source formal PO quotation and budget"
   def change_c1_backend(stopped):
    port=data["stoppedApiPort"] if stopped else data["apiPort"]
    assert isinstance(port,int) and 1024<port<=65535
    server.api_port=port
   complete_original_formal_budget(base,out,report,data,session,designer,api,change_c1_backend)
   if any(os.environ.get(flag)=="1" for flag in ("M2B_VERIFY_C1_STOP_REPLAY","M2B_VERIFY_C1_CUTTING_GUARD","M2B_VERIFY_C1_REVIEW_SCOPE")):
    sys.exit(0)
  report["phase"]="separate late specimen from original browser"
  print("M2B_CONTROL_REOPEN_ISOLATED_NEXT_CASE",flush=True)
  designer.wait_for_function("async ()=>(await (await fetch('/api/digital-production/options')).json()).creationEnabled===true")
  late=session("designer")
  late_draft=fill_original_draft(late,"DOC-BROWSER-LATE","2027-01-09")
  report["phase"]="late first publication blocked and original request"
  with late.expect_response(lambda r:r.request.method=="POST" and r.url.endswith("/order-time/check"),timeout=10000) as late_check:
   late.get_by_role("button",name="发布开发资料").click()
  check=late_check.value.json()
  assert late_check.value.status==200 and check["feasibility"]=="insufficient" and check["lateMinutes"]>0,check
  expect(late.get_by_role("heading",name="本单时间不足")).to_be_visible()
  late_base="/api/digital-production/sources/"+late_draft["sourceId"]+"/development"
  operation=late_check.value.request.post_data_json["operation"]
  blocked=api(late,"POST",late_base+"/publish",operation["input"],"late-direct-before-request")
  assert blocked["status"]==409 and blocked["body"]["error"]["code"]=="ORDER_TIME_REQUEST_REQUIRED"
  draft_before=api(late,"GET",late_base)["body"]
  assert draft_before["status"]=="draft" and draft_before["designStyleNo"]==""
  late.get_by_label("本单时效申请说明").fill("合成限期样板，确认预计晚交风险")
  with late.expect_response(lambda r:r.request.method=="POST" and r.url.endswith("/order-time/requests"),timeout=10000) as requested:
   late.get_by_role("button",name="提交时效调整申请").click()
  assert requested.value.status==200,requested.value.json()
  expect(late.get_by_role("heading",name="本单时效调整")).to_be_visible(timeout=10000)
  request_id=parse_qs(urlparse(late.url).query)["timeRequest"][0]
  request_result=api(late,"GET","/api/digital-production/order-time/requests/"+request_id)["body"]
  assert request_result["state"]=="pending" and request_result["sourceId"]==late_draft["sourceId"]
  expect(late.get_by_text("待审批",exact=True)).to_be_visible()
  late.screenshot(path=str(out/"designer-late-original-requested.png"))
  blocked_pending=api(late,"POST",late_base+"/publish",operation["input"],"late-direct-pending")
  assert blocked_pending["status"]==409 and blocked_pending["body"]["error"]["code"]=="ORDER_TIME_REQUEST_REQUIRED"
  request_path="/api/digital-production/order-time/requests/"+request_result["requestId"]
  same_doc={**draft_before["document"],"customerOrderDraft":{**draft_before["document"]["customerOrderDraft"],"wizardStep":1}}
  unchanged=api(late,"PUT",late_base,{"expectedVersion":draft_before["version"],"document":same_doc},"review-resave-unchanged")
  assert unchanged["status"]==200 and unchanged["body"]["version"]==draft_before["version"] and unchanged["body"]["draftUnchanged"] is True,(
     "identical save advanced the pending application draft",
     draft_before["version"],unchanged["status"],unchanged["body"].get("version"))
  assert api(late,"GET",request_path)["body"]["state"]=="pending"
  application={"expectedVersion":request_result["version"],"fingerprint":check["fingerprint"],"overrides":{},"acceptLate":True}
  # Changed material/description supersedes the old request, without deleting it or
  # making the old approver accidentally commit the new version.
  prior_approval_url=late.url
  changed_doc={**draft_before["document"],"workbenchSheet":{**draft_before["document"]["workbenchSheet"],"styleName":"合成原稿确有修改"}}
  changed=api(late,"PUT",late_base,{"expectedVersion":draft_before["version"],"document":changed_doc},"review-resave-changed")
  assert changed["status"]==200 and changed["body"]["version"]==draft_before["version"]+1,changed
  older=session("manager")
  older.goto(prior_approval_url,wait_until="domcontentloaded")
  expect(older.get_by_text("原草稿已修改，申请已撤回",exact=True)).to_be_visible(timeout=12000)
  expect(older.get_by_role("button",name="提交本单时效")).to_have_count(0)
  rejected=api(older,"POST",request_path+"/apply",application,"review-obsolete-apply")
  assert rejected["status"]==409 and rejected["body"]["error"]["code"]=="ORDER_TIME_STALE",rejected
  late.get_by_role("link",name="返回原开发资料").click()
  expect(late.locator("#development-workbench-styleName")).to_have_value("合成原稿确有修改")
  late.get_by_role("button",name="下一步").click()
  with late.expect_response(lambda r:"/category-options/" in r.url and "/quote" in r.url,timeout=14000) as quote:
   late.get_by_role("button",name="刷新价格").click()
  assert quote.value.status==200
  expect(late.get_by_role("button",name="发布开发资料")).to_be_enabled(timeout=10000)
  with late.expect_response(lambda r:r.request.method=="POST" and r.url.endswith("/order-time/check"),timeout=18000) as again:
   late.get_by_role("button",name="发布开发资料").click()
  new_check=again.value.json()
  assert again.value.status==200 and new_check["feasibility"]=="insufficient",new_check
  late.get_by_label("本单时效申请说明").fill("原稿已更新，重新核对后仍不足")
  with late.expect_response(lambda r:r.request.method=="POST" and r.url.endswith("/order-time/requests"),timeout=18000) as replacement:
   late.get_by_role("button",name="提交时效调整申请").click()
  assert replacement.value.status==200,replacement.value.status
  expect(late.get_by_role("heading",name="本单时效调整")).to_be_visible(timeout=12000)
  replaced_id=parse_qs(urlparse(late.url).query)["timeRequest"][0]
  new_request=api(late,"GET","/api/digital-production/order-time/requests/"+replaced_id)["body"]
  assert new_request["requestId"]!=request_result["requestId"] and new_request["requestedBy"]==request_result["requestedBy"]
  retry=api(late,"POST","/api/digital-production/order-time/requests",replacement.value.request.post_data_json,replacement.value.request.headers["idempotency-key"])
  assert retry["status"]==200 and retry["body"]==new_request
  request_path="/api/digital-production/order-time/requests/"+new_request["requestId"]
  application={"expectedVersion":new_request["version"],"fingerprint":new_check["fingerprint"],"overrides":{},"acceptLate":True}
  unauthorized=api(late,"POST",request_path+"/apply",application,"late-designer-self-approval")
  assert unauthorized["status"]==403
  report["phase"]="authorized original late adoption"
  approver=session("manager")
  expect(late.get_by_text("待审批",exact=True)).to_be_visible()
  approver.goto(late.url,wait_until="domcontentloaded")
  expect(approver.get_by_role("button",name="提交本单时效")).to_be_visible(timeout=10000)
  risk_denied=api(approver,"POST",request_path+"/apply",{**application,"acceptLate":False},"late-root-no-acceptance")
  assert risk_denied["status"]==409 and risk_denied["body"]["error"]["code"]=="ORDER_TIME_LATE_CONFIRMATION"
  approver.get_by_role("button",name="提交本单时效").click()
  with approver.expect_response(lambda r:r.request.method=="POST" and r.url.endswith("/apply"),timeout=15000) as applied:
   approver.get_by_role("button",name="确认",exact=True).click()
  assert applied.value.status==200,applied.value.json()
  approved=applied.value.json()
  assert approved["state"]=="applied" and approved["result"]["designStyleNo"]=="PILOTMTT2027P02-002"
  expect(approver.get_by_text(re.compile("原申请已采用并发布"))).to_be_visible()
  approver.screenshot(path=str(out/"manager-original-applied.png"))
  repeat=api(approver,"POST",request_path+"/apply",applied.value.request.post_data_json,applied.value.request.headers["idempotency-key"])
  assert repeat["status"]==200 and repeat["body"]==approved
  assert api(approver,"POST",request_path+"/apply",application,"fresh-approval-after-applied")["status"]==409
  late.get_by_role("link",name="返回原开发资料").click()
  expect(late.get_by_text(approved["result"]["designStyleNo"],exact=True)).to_be_visible(timeout=10000)
  if os.environ.get("M2B_BROWSER_CASE")=="formal-budget":
   report["phase"]="formal late approval from same real source"
   complete_original_formal_late(base,report,late_draft["sourceId"],late,api,session)
   report["phase"]="original formal PO before the published material arrival"
   waiting=session("designer")
   arrival="2028-01-01"
   waiting_draft=fill_original_draft(waiting,"DOC-BROWSER-FUTURE-MATERIAL","2028-01-20",arrival)
   with waiting.expect_response(lambda r:r.request.method=="POST" and r.url.endswith("/development/publish"),timeout=18000) as published_waiting:
    waiting.get_by_role("button",name="发布开发资料").click()
   assert published_waiting.value.status==200,published_waiting.value.json()
   waiting_record=published_waiting.value.json()
   material=next(x for x in waiting_record["document"]["materials"] if x["name"]=="原测试辅料")
   assert material["expectedDate"]==arrival and material["requiredThisRound"] and not material["available"],material
   complete_original_formal_late(base,report,waiting_draft["sourceId"],waiting,api,session,
     due="2027-12-15",expected_material=arrival)
  repaired_clerk=session("clerk")
  repaired_clerk.goto(base+"/ui/my-tasks",wait_until="domcontentloaded")
  restored=repaired_clerk.locator(".my-todo-row").filter(has_text=approved["result"]["designStyleNo"])
  expect(restored).to_have_count(1,timeout=12000)
  expect(restored.get_by_role("heading",name="文员核配委派")).to_be_visible()
  restored.click()
  expect(repaired_clerk.get_by_role("heading",name="核对本轮材料")).to_be_visible(timeout=12000)
  assert "task=" in repaired_clerk.url
  report["shortLead"]={"sourceId":late_draft["sourceId"],"requestId":new_request["requestId"],"supersededApprovalRejected":rejected["status"],"replacementReceiptStable":True,"replacementOriginalClerkTodo":1,"insufficient":True,
    "beforeRequestDirectPublish":blocked["status"],"pendingDirectPublish":blocked_pending["status"],"designerSelfApprove":unauthorized["status"],
    "managerMissingAcceptance":risk_denied["status"],"actualApproval":applied.value.status,"sameApplyReceipt":repeat["status"],
    "lateMinutes":approved["result"]["lateMinutes"],"generatedOrderId":approved["result"]["designStyleNo"]}
  report.update({"phase":"done","nativeOriginalClerkMaterialForm":True,"missingPhysicalRejected":409,
    "savedAllFour":saved.value.status,"originalCheck":submit.value.status,"originalArrangement":assigned.value.status,"paperOriginalTodoCount":1,
    "paperOriginalThreeParts":True,"paperTaskId":paper_task,"originalDocumentVersion":3,"round":1,
    "plotFinalize":uploaded.value.status,"originalPublish":published.value.status,"originalPaperComplete":completed.value.status,
    "cutterBeforeCompletion":0,"cutterOriginalTodoCount":1,"samePayloadSameKey":replay["status"],"freshKeyAlreadyComplete":409,
    "paperCommercialFieldsRedacted":True,"clerkWrite":404,"nonAssigneeWrite":404,"missingPlot":400,"staleVersion":409,"earlyComplete":409,
    "designerNativeOriginalPath":original,"selectedSource":initial["sourceId"],"generatedOrderId":result["designStyleNo"],
    "browserFirstPublish":design_published.value.status,"savedDraftAndReopened":True,"productionScope":"isolated original workflow","intakeStoppedAfterPublication":True})
 except Exception as error:
  report["failure"]=str(error)[:1800]
  if "late" in locals():
   report["lateBody"]=late.locator("body").inner_text()[:6500]
   late.screenshot(path=str(out/"late-unfinished.png"))
  if "approver" in locals():
   report["approverBody"]=approver.locator("body").inner_text()[:6500]
   approver.screenshot(path=str(out/"approval-unfinished.png"))
  if "designer" in locals():
   report["designerBody"]=designer.locator("body").inner_text()[:11000]
   report["controls"]=designer.locator("button,input,textarea,select").evaluate_all("""es=>es.filter(e=>e.getClientRects().length).map(e=>({id:e.id,role:e.getAttribute('role'),aria:e.getAttribute('aria-label'),text:e.textContent.trim().slice(0,60),type:e.type,has:e.getAttribute('aria-haspopup')}))""")[:90]
   designer.screenshot(path=str(out/"designer-unfinished.png"))
  if "worker" in locals():
   report["workerBody"]=worker.locator("body").inner_text()[:6500]
   worker.screenshot(path=str(out/"paper-unfinished.png"))
  if "clerk" in locals():
   report["clerkBody"]=clerk.locator("body").inner_text()[:5400]
   clerk.screenshot(path=str(out/"clerk-unfinished.png"))
  raise
 finally:
  (out/"browser-evidence.json").write_text(json.dumps(report,ensure_ascii=False,indent=2)+"\n")
  browser.close()
  server.shutdown()
