import {approvedSecondaryCraftRows} from '../../apps/api/src/production-platform/secondary-craft-quotation.js';
import {businessNow} from '../../apps/api/src/acceptance-clock/business-time.js';
import {createHash,randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {readFile} from 'node:fs/promises';
import sharp from 'sharp';
import {expect,it,vi} from 'vitest';
import {beijingCalendarDate,DigitalOrderCreateSchema,minimumInitialCustomerDate} from '@dx-rework/contracts/digital-production';
import {DevelopmentDocumentSchema} from '@dx-rework/contracts/digital-development';
import {DigitalProductionIdentityService} from '../../apps/api/src/production-platform/identity-service.js';
import {DigitalDevelopmentService} from '../../apps/api/src/production-platform/development-service.js';
import {DigitalQuotationService} from '../../apps/api/src/production-platform/quotation-service.js';
import {assembleQuotation} from '../../apps/api/src/production-platform/quotation-assembly.js';
import {MemberModuleBindingService} from '../../apps/api/src/access/member-module-binding-service.js';
import {editableDevelopmentOrder,initialDevelopmentDocument} from '../../apps/web/src/digital-development-editing.js';
import {supplychainSettingsBrowser} from '../acceptance/supplychain-settings-browser.js';
import type {APIRequestContext,Page} from 'playwright-core';
import {renderAuthorizedQuotationImages} from '../helpers/render-authorized-quotation-images.js';
import {historicalBoardPublicationFixture} from '../helpers/historical-board-publication-fixture.js';
import {exerciseDevelopmentSlaNative} from '../helpers/development-sla-native-fixture.js';
import {TodoProjectionService} from '../../apps/api/src/todos/projection-service.js';
import {TodoService} from '../../apps/api/src/todos/service.js';
import {configureTimelineAdoption} from '../../apps/api/src/production-platform/fixed-timeline-mode.js';
import {DevelopmentExecutionService} from '../../apps/api/src/production-platform/development-execution-service.js';
import {PatternRoomOrderService} from '../../apps/api/src/pattern-room/order-service.js';
import {boardSampleGate} from '../../apps/api/src/production-platform/development-board-sample-gate.js';
import {DigitalProductionTaskService} from '../../apps/api/src/production-platform/task-service.js';
import {arrangeTestRound} from '../helpers/development-arrangement-fixture.js';
import {publishedTechnicalFixture} from '../helpers/development-technical-fixture.js';
import {taskResult} from '../helpers/development-task-result-fixture.js';
import {createIndependentDevelopmentRevision} from '../../apps/api/src/production-platform/development-revision-source.js';
import {SpecialCraftLibraryService} from '../../apps/api/src/production-platform/special-craft-library.js';
import {createCraftSupplier,approveFixtureCraftPrice,bindFixtureCraftApprover} from '../helpers/secondary-craft-approval-fixture.js';
import {todoDestination} from '@dx-rework/contracts/todo-destination';

const url=process.env.ACCEPTANCE_CLOCK_TEST_DATABASE_URL??process.env.TEST_DATABASE_URL;
const check=(url?it:it.skip);
const key=()=>randomUUID();
type Session=Awaited<ReturnType<Awaited<ReturnType<typeof supplychainSettingsBrowser>>['open']>>;
const screenshot=(page:Page,name:string)=>process.env.DX_CRAFT_B_SCREENSHOT_DIR?
 page.screenshot({path:join(process.env.DX_CRAFT_B_SCREENSHOT_DIR,name+'.png'),animations:'disabled',timeout:5000}):Promise.resolve();

check('enforces the joint R4/R6 workflow on actual signed roles and original confirmation and budget routes',async()=>{
 const h=await supplychainSettingsBrowser(url!,join(process.env.RUNNER_TEMP??tmpdir(),'r6-joint-'+key()),{fullApp:true,accessCatalog:true,orderTimeFlow:true});
 const sessions:Session[]=[];
 const sign=async(id:string)=>{const session=await h.open(id,1165,{},'/ui/home');sessions.push(session);return session.page.request;};
 try{
  const {db,f}=h,designer=f.people['sample-designer']!,maker=f.people['pattern-room-worker']!,ie=f.people.ie!,merch=f.people.merchandiser!,wu=f.people.owner!;
  const otherOwner=await h.dedicated('owner_group','TEST 同名审批人');
  await f.access.ensureOrganizationPolicy();
  await new MemberModuleBindingService(db).run(f.root.actorId,{li_zhonghao:otherOwner.id,wu_yunfeng:wu.actorId,li_junyue:f.root.actorId},true);
  const identity=new DigitalProductionIdentityService(db,true),forms=new DigitalDevelopmentService(db,true),quotes=new DigitalQuotationService(db,true);
  const styleNo='TEST R6 '+key();
  const source=await identity.createSource(designer,{developmentType:'头版',designStyleNo:styleNo,temporaryStyleNo:null,customerCode:'PD'},key());
  const board=await f.image(designer),photo=await f.image(designer);
  const draft=await forms.save(designer,source.sourceId,{expectedVersion:0,document:DevelopmentDocumentSchema.parse({
   ...initialDevelopmentDocument(),quotationMode:'automatic_v1',documentFormatVersion:2,rush:true,
   craft:'印绣花',craftSteps:[{craftKind:'embroidery',sequence:1},{craftKind:'printing',sequence:2}],
   quantity:1,sizes:['M'],sampleSize:'M',sizeQuantities:[1],measurements:[{name:'胸围',values:['50']}],
   files:[{attachmentId:photo,kind:'款图'},{attachmentId:board,kind:'工艺开发板'}],
   craftRequirements:[{stepKey:'embroidery',part:'袖口',specification:'左侧',instructions:'测试',attachmentIds:[board]}],
  })},key());
  const published=await forms.publish(designer,source.sourceId,draft.version,key());
  const order=await identity.createOrder(designer,DigitalOrderCreateSchema.parse({
   customerCode:'PD',productGroup:'男装',designStyleNo:styleNo,orderDate:beijingCalendarDate(new Date()),
   lines:[{formalPoNo:'TEST-R6-C4-PO',color:'黑',customerDeliveryDate:minimumInitialCustomerDate(),sizes:[{size:'M',quantity:5}]}],
  }),key(),source.sourceId);
  // Seed existing assignment facts on this new fixture. The real quotation
  // command refreshes the actual assembly and original authorizations.
  await db.query(`INSERT INTO digital_development_round_arrangements(source_id,round_number,version,entries,changed_by,document_version)
   VALUES($1,1,1,$2,$3,$4)`,[source.sourceId,JSON.stringify({
    development_embroidery:maker.actorId,development_printing:maker.actorId,
   }),f.root.actorId,published.version]);
  const client=await db.connect();
  try{
   await assembleQuotation(client,source.sourceId,designer.actorId);
  }finally{client.release();}
  const resource={kind:'order' as const,id:order.productionOrderId};
  let sheet=await quotes.read(designer,resource);
  const ieRow=sheet.rows.find(row=>row.category==='IE加工')!;
  sheet=await quotes.save(designer,resource,{expectedVersion:sheet.version,document:sheet.document!,
   assignments:sheet.assignments.map(value=>value.rowId===ieRow.rowId?{...value,priceAssigneeId:ie.actorId}:value)},key());
  await quotes.fillRow(ie,resource,ieRow.rowId,{expectedVersion:sheet.version,unitPrice:'5'},key());
  sheet=await quotes.read(designer,resource);
  const embroidery=sheet.rows.find(row=>row.name==='绣花')!,printing=sheet.rows.find(row=>row.name==='印花')!;
  expect([embroidery.assignment.priceAssigneeId,printing.assignment.priceAssigneeId]).toEqual([maker.actorId,maker.actorId]);
  const [designSession,makerSession,approvalSession,otherSession,rootSession,budgetSession]=await Promise.all(
   [designer.actorId,maker.actorId,wu.actorId,otherOwner.id,f.root.actorId,merch.actorId].map(sign));
  const makerPage=sessions.find(session=>session.page.request===makerSession)!.page;
  const makerTab=sessions.find(session=>session.page.request===makerSession)!;
  const ownerPage=sessions.find(session=>session.page.request===approvalSession)!.page;
  const rootPage=sessions.find(session=>session.page.request===rootSession)!.page;
  const base=`${h.base}/api/digital-production/orders/${resource.id}`,quotation=base+'/quotation',budget=base+'/budget';
  const craft=(rowId:string)=>`${quotation}/secondary-craft/${rowId}`;
  const center=h.base+'/ui/secondary-craft-quotation';
  const directory=h.base+'/api/digital-production/secondary-craft-quotations';
  const currentDirectory=async(request:APIRequestContext)=>{
   const response=await request.get(directory);
   expect(response.status(),await response.text()).toBe(200);
   return (await response.json()).items;
  };
  const write=async(request:APIRequestContext,status:number,path:string,data:unknown,idem=key(),method:'POST'|'PUT'='POST')=>{
   const result=await request.fetch(path,{method,data,headers:{'idempotency-key':idem}});
   expect(result.status(),await result.text()).toBe(status);
   return result.json();
  };
  const confirm=async(status:number,extra:object={},request=designSession)=>{
   const latest=await quotes.read(designer,resource);
   return write(request,status,quotation+'/confirm',{expectedVersion:latest.version,customerCode:'PD',
    customerConfirmedTotal:'20',amountScope:'per_piece',quantity:null,quantityUnit:'件',currency:'人民币',
    taxBasis:'excludes_tax',sourceKind:'explicit_customer_confirmation',sourceField:'customerConfirmedTotal',
    templateVersion:'online-quotation-v1',evidenceNote:'TEST 客户确认',confirmedAt:new Date().toISOString(),...extra});
  };
  const external=craft(embroidery.rowId),internal=craft(printing.rowId);
  const craftSupplierId=await createCraftSupplier(f);
  const options=await makerSession.get(external+'?supplierSearch=');
  expect(options.status()).toBe(200);
  const factories=(await options.json()).items;
  expect(factories).toContainEqual(expect.objectContaining({supplierId:craftSupplierId}));
  expect(factories.some((value:{supplierId:string})=>value.supplierId===f.supplierId)).toBe(false);
  expect(Object.keys(factories[0]).sort()).toEqual(['code','name','supplierId']);
  expect(await currentDirectory(approvalSession)).toEqual([]);
  expect(await currentDirectory(rootSession)).toEqual([]);
  const makerDirectory=await currentDirectory(makerSession);
  expect(new Set(makerDirectory.map((item:{rowId:string})=>item.rowId))).toEqual(new Set([embroidery.rowId,printing.rowId]));
  expect(makerDirectory).toMatchObject([{resource,orderRush:true},{resource,orderRush:true}]);
  const quoteList=h.base+'/api/digital-production/quotations';
  expect((await (await makerSession.get(quoteList)).json()).items).toContainEqual(expect.objectContaining({resource,orderRush:true}));
  expect((await makerSession.get(external+'/attachments/'+board,{maxRedirects:0})).status()).toBe(302);
  expect((await makerSession.get(external+'/attachments/'+photo,{maxRedirects:0})).status()).toBe(404);
  const exactStyleImage=external+'/style-image/'+photo+'?documentVersion='+published.version;
  expect((await makerSession.get(exactStyleImage,{maxRedirects:0})).status()).toBe(302);
  expect((await makerSession.get(exactStyleImage.replace(photo,board),{maxRedirects:0})).status()).toBe(404);
  expect((await makerSession.get(exactStyleImage.replace(/documentVersion=\d+$/,'documentVersion=99999'),{maxRedirects:0})).status()).toBe(404);
  await write(makerSession,403,h.base+'/api/master-data/suppliers',{supplierCode:'TEST-R6-DENIED'});
  await write(makerSession,403,h.base+`/api/master-data/suppliers/${craftSupplierId}/versions`,{active:false});
  const terms={expectedVersion:0,unitPrice:'2.12',unit:'件',applicableQuantity:null,note:'',attachmentIds:[board],
   mode:'outsourced',supplierId:craftSupplierId};
  await write(makerSession,409,external+'/draft',{...terms,unitPrice:'2.125'},key(),'PUT');
  for(const denied of [f.supplierId,await createCraftSupplier(f)]){
   if(denied!==f.supplierId){
    expect((await (await makerSession.get(external+'?supplierSearch=')).json()).items).toContainEqual(expect.objectContaining({supplierId:denied}));
    await f.access.reviseSupplier(f.root,denied,{expectedVersion:1,active:false,changeReason:'TEST disabled before submit'});
   }
   await write(makerSession,409,external+'/draft',{...terms,supplierId:denied},key(),'PUT');
   await write(makerSession,409,external+'/submit',{...terms,supplierId:denied});
  }
  await write(makerSession,409,quotation+`/rows/${embroidery.rowId}`,{expectedVersion:sheet.version,unitPrice:'2'});
  await write(makerSession,403,external+'/draft',{...terms,attachmentIds:[photo]},key(),'PUT');
  await renderAuthorizedQuotationImages(makerTab.context,f.storage);
  await makerPage.goto(center);
  const browseSearch=makerPage.getByRole('textbox',{name:'搜索订单 ID、PO、客户或工艺',exact:true});
  const filterState=makerPage.getByRole('combobox',{name:'报价 / 审批状态',exact:true}),filterCraft=makerPage.getByRole('combobox',{name:'工艺项目',exact:true});
  const embroideryLink=makerPage.getByRole('link',{name:/ · 绣花$/});
  await makerPage.getByRole('row').filter({has:makerPage.getByRole('link',{name:/ · 绣花$/})}).getByText('急单',{exact:true}).waitFor();
  const sameOrderRow=makerPage.getByRole('row').filter({has:embroideryLink});
  const printingLink=sameOrderRow.getByRole('link',{name:/ · 印花$/});
  await printingLink.waitFor();
  await printingLink.click();
  await makerPage.getByRole('heading',{name:'印花报价',exact:true}).waitFor();
  expect(new URL(makerPage.url()).searchParams.get('craft')).toBe(printing.rowId);
  await makerPage.getByRole('link',{name:'返回报价列表',exact:true}).click();
  await embroideryLink.waitFor();
  await makerPage.getByRole('button',{name:'历史订单',exact:true}).click();
  await embroideryLink.waitFor({state:'hidden'});
  await makerPage.getByRole('button',{name:'进行中的订单',exact:true}).click();
  await sameOrderRow.getByRole('link',{name:/ · 印花$/}).waitFor();
  for(const width of [1165,1366,390]){
   await makerPage.setViewportSize({width,height:820});
   const boxes=await Promise.all([browseSearch,filterState,filterCraft].map(field=>field.evaluate(element=>{
    // Astryx TextInput has an inner typing surface inside a bordered control.
    const control=[element,element.parentElement,element.parentElement?.parentElement]
     .find(node=>node&&parseFloat(getComputedStyle(node).borderTopWidth)>0)??element;
    const {x,y,width,height}=control.getBoundingClientRect();
    return {x,y,width,height};
   })));
   const [search,status,craft]=boxes;
   expect(await makerPage.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
   if(width===390)expect(status!.y).toBeGreaterThan(search!.y+search!.height);
   else{
    expect(Math.abs(search!.y+search!.height-status!.y-status!.height)).toBeLessThan(1);
    expect(Math.abs(status!.y+status!.height-craft!.y-craft!.height)).toBeLessThan(1);
    expect(Math.abs(status!.x-search!.x-search!.width-12)).toBeLessThan(1);
    expect(Math.abs(craft!.x-status!.x-status!.width-12)).toBeLessThan(1);
    expect(Math.abs(search!.height-status!.height)).toBeLessThan(1);
   }
   await screenshot(makerPage,`目录-${width}`);
  }
  await makerPage.setViewportSize({width:1165,height:820});
  for(const keyword of ['PD','TEST-R6-C4-PO',order.productionOrderId]){
   await browseSearch.fill(keyword);
   await expect.poll(()=>new URL(makerPage.url()).searchParams.get('craftSearch')).toBe(keyword);
   expect(await embroideryLink.isVisible()).toBe(true);
  }
  await browseSearch.fill(styleNo);
  await makerPage.getByRole('combobox',{name:'工艺项目',exact:true}).click();
  await makerPage.getByRole('option',{name:'绣花',exact:true}).click();
  await makerPage.getByRole('link',{name:/ · 印花$/}).waitFor({state:'hidden'});
  await expect.poll(()=>new URL(makerPage.url()).searchParams.get('craftSearch')).toBe(styleNo);
  await embroideryLink.click();
  await makerPage.getByRole('heading',{name:'绣花报价',exact:true}).waitFor();
  for(const [label,attachment] of [['本版款图',photo],['二次工艺定位图 1',board]] as const){
   const img=makerPage.getByRole('img',{name:label,exact:true});
   await img.scrollIntoViewIfNeeded();
   expect(await img.getAttribute('src')).toContain(attachment);
   await expect.poll(()=>img.evaluate(node=>(node as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  }
  await makerPage.getByRole('link',{name:'返回报价列表',exact:true}).click();
  await embroideryLink.waitFor();
  expect(await browseSearch.inputValue()).toBe(styleNo);
  expect(new URL(makerPage.url()).searchParams.get('craftType')).toBe('绣花');
  expect(await makerPage.getByRole('link',{name:/ · 印花$/}).count()).toBe(0);
  await expect.poll(()=>embroideryLink.evaluate(link=>link===document.activeElement)).toBe(true);
  await embroideryLink.click();
  await makerPage.getByRole('heading',{name:'绣花报价',exact:true}).waitFor();
  await makerPage.getByRole('combobox',{name:'制作方式'}).click();
  await makerPage.getByRole('option',{name:'外发',exact:true}).click();
  await makerPage.getByRole('combobox',{name:'工艺厂',exact:true}).click();
  await makerPage.getByRole('option',{name:new RegExp(factories.find((item:{supplierId:string})=>item.supplierId===craftSupplierId).code)}).click();
  await makerPage.getByRole('textbox',{name:'工艺单价'}).fill(terms.unitPrice);
  const draftReceipt=makerPage.waitForResponse(response=>response.url()===external+'/draft'&&response.request().method()==='PUT');
  await makerPage.getByRole('button',{name:'保存工艺报价草稿'}).click();
  const saved=await draftReceipt;
  expect(saved.status(),await saved.text()).toBe(200);
  expect(await saved.json()).toMatchObject({state:'draft',receipt:{action:'draft',appliedVersion:1}});
  expect(await currentDirectory(approvalSession)).toEqual([]);
  await confirm(409);
  await write(budgetSession,409,budget,{expectedVersion:0,document:sheet.document},key(),'PUT');
  await write(makerSession,400,internal+'/submit',{...terms,mode:'in_house',attachmentIds:[]});
  const beforeSubmit=h.requests.length;
  h.faults.get(makerTab.session)!.losePath=new URL(external+'/submit').pathname;
  await makerPage.getByRole('button',{name:'提交工艺报价审批'}).click();
  await makerPage.getByRole('button',{name:'重试原请求'}).waitFor();
  const recovered=makerPage.waitForResponse(response=>response.url()===external+'/submit'&&response.status()===200);
  await makerPage.getByRole('button',{name:'重试原请求'}).click();
  expect(await (await recovered).json()).toMatchObject({state:'submitted',receipt:{action:'submit',appliedVersion:2}});
  const sends=h.requests.slice(beforeSubmit).filter(request=>request.path===new URL(external+'/submit').pathname);
  expect(sends).toHaveLength(2);
  expect(sends[0]?.key).toBeTruthy();
  expect(sends[0]?.key).toBe(sends[1]?.key);
  expect(sends[0]?.bodyHash).toBe(sends[1]?.bodyHash);
  const approvalItem=(await currentDirectory(approvalSession))[0];
  expect(approvalItem).toMatchObject({resource,rowId:embroidery.rowId,version:2,canDecide:true,state:'submitted',orderRush:true,savedPricing:{mode:'outsourced',amount:'2.12',unit:'件'}});
  expect(await currentDirectory(rootSession)).toMatchObject([{resource,rowId:embroidery.rowId,version:2,canDecide:true,approvalTodoId:null}]);
  expect((await rootSession.get(external+'?supplierSearch=')).status()).toBe(403);
  expect(await currentDirectory(otherSession)).toEqual([]);
  const notice=await db.query(`SELECT e.todo_id,r.recipient_id FROM digital_production_notification_events e
   JOIN digital_production_notification_receipts r USING(event_id) WHERE event_kind='secondary_craft_approval'`);
  expect(notice.rows).toEqual([{todo_id:approvalItem.approvalTodoId,recipient_id:wu.actorId}]);
  await expect(db.query(`INSERT INTO digital_production_notification_receipts(event_id,source_event_id,recipient_id)
   SELECT event_id,event_id,$2 FROM digital_production_notification_events WHERE todo_id=$1`,
  [approvalItem.approvalTodoId,otherOwner.id])).rejects.toMatchObject({code:'23514'});
  const todo=await approvalSession.get(h.base+`/api/todos/mine/${approvalItem.approvalTodoId}`);
  expect(todo.status(),await todo.text()).toBe(200);
  expect((await otherSession.get(h.base+`/api/todos/mine/${approvalItem.approvalTodoId}`)).status()).toBe(404);
  await write(makerSession,200,internal+'/submit',{...terms,mode:'in_house',supplierId:null,attachmentIds:[],unitPrice:'3'});
  for(const no of [makerSession,otherSession])await write(no,403,external+'/decision',{decision:'approved',expectedVersion:2});
  await write(approvalSession,409,external+'/decision',{decision:'approved',expectedVersion:1});
  await expect(db.query(`INSERT INTO digital_secondary_craft_quote_decisions(decision_id,quote_id,row_id,revision,actor_id,decision,reason,decided_at)
   VALUES($1,$2,$3,2,$4,'approved','',CURRENT_TIMESTAMP)`,[key(),sheet.quoteId,embroidery.rowId,otherOwner.id]))
   .rejects.toMatchObject({code:'23514'});
  await ownerPage.goto(center);
  await ownerPage.getByText('2.12 元 / 件',{exact:true}).waitFor();
  expect(await ownerPage.getByText('2.12 元 / 件',{exact:true}).getAttribute('title')).toBe('2.12 元 / 件');
  await ownerPage.getByRole('link',{name:/ · 绣花$/}).click();
  await ownerPage.getByRole('heading',{name:'绣花报价',exact:true}).waitFor();
  expect(await ownerPage.getByRole('button',{name:'提交工艺报价审批'}).count()).toBe(0);
  const decision=ownerPage.waitForResponse(response=>response.url()===external+'/decision'&&response.request().method()==='POST');
  await ownerPage.getByRole('button',{name:'批准本版工艺报价'}).click();
  const decisionResult=await decision;
  expect(decisionResult.status(),await decisionResult.text()).toBe(200);
  expect(await decisionResult.json()).toMatchObject({state:'approved',receipt:{action:'decision',appliedVersion:2}});
  await write(rootSession,409,external+'/decision',{decision:'approved',expectedVersion:2});
  const returning={decision:'returned',expectedVersion:1,reason:'核对原要求'};
  const simultaneous=await Promise.all([approvalSession,rootSession].map(request=>request.post(internal+'/decision',{
   headers:{'idempotency-key':key()},data:returning,
  })));
  expect(simultaneous.map(result=>result.status()).sort()).toEqual([200,409]);
  expect((await db.query('SELECT actor_id,decision FROM digital_secondary_craft_quote_decisions WHERE quote_id=$1 AND row_id=$2 AND revision=1',[sheet.quoteId,printing.rowId])).rows)
   .toEqual([{actor_id:simultaneous[0]!.status()===200?wu.actorId:f.root.actorId,decision:'returned'}]);
  const pricing={field:'customerUnitPrice',value:'20.00'} as const;
  await confirm(409,{workbenchPricing:pricing});
  await write(makerSession,200,internal+'/submit',{...terms,expectedVersion:1,mode:'in_house',supplierId:null,attachmentIds:[],unitPrice:'3'});
  await rootPage.goto(center);
  await rootPage.getByRole('link',{name:/ · 印花$/}).click();
  await rootPage.getByRole('heading',{name:'印花报价',exact:true}).waitFor();
  const [rootDecision]=await Promise.all([rootPage.waitForResponse(response=>response.url()===internal+'/decision'&&response.request().method()==='POST'),
   rootPage.getByRole('button',{name:'批准本版工艺报价'}).click()]);
  expect(rootDecision.status(),await rootDecision.text()).toBe(200);
  await write(approvalSession,409,internal+'/decision',{decision:'approved',expectedVersion:2});
  expect((await db.query('SELECT row_id,actor_id,approval_authority FROM digital_secondary_craft_quote_decisions WHERE quote_id=$1 AND revision=2',[sheet.quoteId])).rows)
   .toEqual(expect.arrayContaining([
    {row_id:embroidery.rowId,actor_id:wu.actorId,approval_authority:'bound_wu_yunfeng'},
    {row_id:printing.rowId,actor_id:f.root.actorId,approval_authority:'root_superuser'},
   ]));
  const noBypass=await confirm(409);
  expect(JSON.stringify(noBypass)).toContain('采用本报价当前成本测算');
  expect((await db.query('SELECT 1 FROM digital_quotation_versions WHERE quote_id=$1',[sheet.quoteId])).rowCount).toBe(0);
  await confirm(403,{workbenchPricing:pricing},rootSession);
  await confirm(403,{workbenchPricing:pricing},budgetSession);
  const exactSheet=await quotes.read(designer,resource);
  await confirm(409,{expectedVersion:exactSheet.version-1,workbenchPricing:pricing});
  await confirm(400,{secondaryCraftApprovals:[key()]});
  await confirm(409,{workbenchPricing:{field:'customerUnitPrice',value:'19'}});
  await confirm(200,{workbenchPricing:pricing});
  const frozen=(await db.query('SELECT secondary_craft_approvals,workbench_pricing FROM digital_quotation_versions WHERE quote_id=$1',[sheet.quoteId])).rows[0];
  expect(frozen.secondary_craft_approvals).toEqual(expect.arrayContaining([
   expect.objectContaining({rowId:embroidery.rowId,revision:2,actorId:wu.actorId}),
   expect.objectContaining({rowId:printing.rowId,revision:2,actorId:f.root.actorId}),
  ]));
  expect(frozen.workbench_pricing.customerUnitPrice).toBe('20.00');
  const bud=await budgetSession.get(budget);expect(bud.status(),await bud.text()).toBe(200);
  const oldBudget=await bud.json();expect(oldBudget.canEdit).toBe(true);
  const updated=await write(budgetSession,200,budget,{expectedVersion:oldBudget.version,document:oldBudget.document},key(),'PUT');
  await write(makerSession,200,external+'/draft',{...terms,expectedVersion:2,unitPrice:'4'},key(),'PUT');
  expect(await (await budgetSession.get(budget)).json()).toMatchObject({canEdit:false,canPublish:false});
  const historical=await designSession.get(external+'?version=2');
  expect(historical.status(),await historical.text()).toBe(200);
  expect(await historical.json()).toMatchObject({historical:true,state:'approved',version:2,canEdit:false,canDecide:false,
   draft:{unitPrice:'2.12',supplierId:craftSupplierId},target:{attachmentIds:[board]}});
  expect((await designSession.get(external+'/attachments/'+board+'?version=2',{maxRedirects:0})).status()).toBe(302);
  expect((await otherSession.get(external+'?version=2')).status()).toBe(404);
  await write(budgetSession,409,budget,{expectedVersion:updated.version,document:updated.document},key(),'PUT');
  expect((await db.query('SELECT secondary_craft_approvals FROM digital_quotation_versions WHERE quote_id=$1',[sheet.quoteId])).rows[0].secondary_craft_approvals).toEqual(frozen.secondary_craft_approvals);

  const manual=await identity.createOrder(designer,DigitalOrderCreateSchema.parse({
   customerCode:'PD',productGroup:'男装',designStyleNo:'TEST R6 MANUAL '+key(),orderDate:beijingCalendarDate(new Date()),
   lines:[{color:'黑',customerDeliveryDate:minimumInitialCustomerDate(),sizes:[{size:'M',quantity:5}]}],
  }),key());
  const manualResource={kind:'order' as const,id:manual.productionOrderId},manualRow=key();
  const manualDocument={...sheet.document!,rows:[{rowId:manualRow,section:'外发工序' as const,category:'工艺',name:'手工印花报价',
   specification:'按原报价单位',unit:'米',supplier:'',unitPrice:'',consumption:''}]};
  let manualQuote=await quotes.save(designer,manualResource,{expectedVersion:0,document:manualDocument,assignments:[
   {rowId:manualRow,technicalAssigneeId:maker.actorId,priceAssigneeId:maker.actorId,priceRole:'pattern_room_worker'},
  ]},key());
  manualQuote=await quotes.fillRow(maker,manualResource,manualRow,{expectedVersion:manualQuote.version,consumption:'1.5'},key());
  const manualBase=`${h.base}/api/digital-production/orders/${manual.productionOrderId}/quotation`;
  const manualCraft=manualBase+'/secondary-craft/'+manualRow;
  expect((await currentDirectory(makerSession)).map((item:{rowId:string})=>item.rowId)).toContain(manualRow);
  await write(makerSession,409,manualBase+'/rows/'+manualRow,{expectedVersion:manualQuote.version,unitPrice:'7'});
  const manualConfirmation={expectedVersion:manualQuote.version,customerCode:'PD',customerConfirmedTotal:'30',amountScope:'per_piece',
   quantity:null,quantityUnit:'件',currency:'人民币',taxBasis:'excludes_tax',sourceKind:'explicit_customer_confirmation',
   sourceField:'customerConfirmedTotal',templateVersion:'online-quotation-v1',evidenceNote:'TEST 手工报价原单',confirmedAt:new Date().toISOString()};
  await write(designSession,409,manualBase+'/confirm',manualConfirmation);
  await write(makerSession,200,manualCraft+'/submit',{mode:'in_house',supplierId:null,expectedVersion:0,unit:'米',unitPrice:'7',
   applicableQuantity:null,note:'按原材料用量报价',attachmentIds:[]});
  await write(approvalSession,200,manualCraft+'/decision',{expectedVersion:1,decision:'approved'});
  manualQuote=await quotes.read(designer,manualResource);
  expect(manualQuote.rows).toEqual(expect.arrayContaining([expect.objectContaining({rowId:manualRow,unit:'米',unitPrice:'7',consumption:'1.5'})]));
  await write(designSession,200,manualBase+'/confirm',{...manualConfirmation,expectedVersion:manualQuote.version,
   workbenchPricing:{field:'customerUnitPrice',value:'30'}});
  expect((await db.query('SELECT secondary_craft_approvals FROM digital_quotation_versions WHERE quote_id=$1',[manualQuote.quoteId])).rows[0])
   .toMatchObject({secondary_craft_approvals:[{rowId:manualRow,revision:1,actorId:wu.actorId}]});
  // Synthetic pre-change revisions. Do not edit an existing quote revision or its approval.
  const legacyRevision=async(revision:number,submitted:boolean)=>db.query(`INSERT INTO digital_secondary_craft_quote_revisions
   (revision_id,quote_id,row_id,revision,round_number,stage,scope_id,source_version,basis,author_id,submitted,approver_id,
    supplier_id,supplier_version,payload,requirement,recorded_at)
   SELECT $1,quote_id,row_id,$2,round_number,stage,scope_id,source_version,basis,author_id,$3,
    CASE WHEN $3 THEN approver_id END,$4,1,payload||jsonb_build_object('mode','outsourced','supplierId',$4::uuid),requirement,now()
   FROM digital_secondary_craft_quote_revisions WHERE quote_id=$5 AND row_id=$6 AND revision=1`,
   [key(),revision,submitted,f.supplierId,manualQuote.quoteId,manualRow]);
  await legacyRevision(2,true);
  const oldDecision=key();
  await db.query(`INSERT INTO digital_secondary_craft_quote_decisions(decision_id,quote_id,row_id,revision,actor_id,decision,reason,decided_at)
   VALUES($1,$2,$3,2,$4,'approved','',now())`,[oldDecision,manualQuote.quoteId,manualRow,wu.actorId]);
  const oldQuote=(await db.query('SELECT * FROM digital_quotation_documents WHERE quote_id=$1',[manualQuote.quoteId])).rows[0];
  oldQuote.price_sources[manualRow].secondaryCraftDecisionId=oldDecision;
  for(const lock of [false,true]){
   const approved=await approvedSecondaryCraftRows(db,oldQuote,lock);
   expect(approved.confirmed.get(manualRow)).toMatchObject({revision:2,decisionId:oldDecision});
  }
  const readManual=async()=> (await makerSession.get(manualCraft)).json();
  expect(await readManual()).toMatchObject({state:'approved',draft:{supplierId:f.supplierId,unitPrice:'7'}});
  await legacyRevision(3,false);
  expect(await readManual()).toMatchObject({state:'draft',requiresCraftSupplier:true,draft:{supplierId:f.supplierId}});
  const legacyUrl=center+'?kind=order&id='+manual.productionOrderId+'&craft='+manualRow;
  await makerPage.goto(legacyUrl);
  await makerPage.getByText(/新报价请重新选择印绣花/).waitFor();
  await makerPage.getByRole('combobox',{name:'工艺厂',exact:true}).click();
  await makerPage.getByRole('option',{name:/TEST-CRAFT-/}).first().waitFor();
  expect(await makerPage.getByRole('option',{name:/TEST-ANCHOR-FACTORY/}).count()).toBe(0);
  await legacyRevision(4,true);
  await ownerPage.goto(legacyUrl);
  await ownerPage.getByText(/请退回报价，由原报价人/).waitFor();
  expect(await ownerPage.getByRole('button',{name:'批准本版工艺报价'}).isDisabled()).toBe(true);
  expect(await ownerPage.getByRole('button',{name:'退回本版工艺报价'}).isEnabled()).toBe(true);
  const review=await (await approvalSession.get(manualCraft)).json();
  expect(review).toMatchObject({state:'submitted',requiresCraftSupplier:true,canDecide:true});
  await write(approvalSession,409,manualCraft+'/decision',{expectedVersion:4,decision:'approved'});
  await write(approvalSession,200,manualCraft+'/decision',{expectedVersion:4,decision:'returned',reason:'请重新选厂'});
  const revised={...review.draft,expectedVersion:4,supplierId:craftSupplierId};
  await write(makerSession,200,manualCraft+'/submit',revised);
  await f.access.reviseSupplier(f.root,craftSupplierId,{expectedVersion:1,active:false,changeReason:'TEST before approval'});
  expect(await readManual()).toMatchObject({state:'submitted',requiresCraftSupplier:true});
  await write(approvalSession,409,manualCraft+'/decision',{expectedVersion:5,decision:'approved'});
  expect(await (await makerSession.get(manualCraft+'?version=2')).json()).toMatchObject({
   historical:true,state:'approved',supplier:{supplierId:f.supplierId},draft:{unitPrice:'7'}});
 }finally{
  await Promise.all(sessions.map(session=>session.close()));
  await h.writeEvidence();
  await h.dispose();
 }
},100000);

check('keeps an approved external wash quote and its exact positioning file while the original maker opens a new revision',async()=>{
 const h=await supplychainSettingsBrowser(url!,join(process.env.RUNNER_TEMP??tmpdir(),'secondary-craft-b-'+key()),{fullApp:true,orderTimeFlow:true});
 const opened:Session[]=[];
 try{
  const {f,db}=h,designer=f.people['sample-designer']!,maker=f.people['embroidery-washing-merchandiser']!;
  const forms=new DigitalDevelopmentService(db,true),quotes=new DigitalQuotationService(db,true),identity=new DigitalProductionIdentityService(db,true);
  const style='TEST B 外洗 '+key(),source=await identity.createSource(designer,
   {developmentType:'头版',designStyleNo:style,temporaryStyleNo:null,customerCode:'PD'},key(),true);
  const other=await f.image(designer),unbound=await f.image(designer),film=await f.image(designer),unfiled=await f.image(designer);
  const store=async(filename:string,mimeType:string,bytes:Buffer)=>{
   const id=key(),objectKey=`TEST-anchor/${id}`,hash=createHash('sha256').update(bytes).digest('hex');
   await f.storage.writeImmutable(objectKey,bytes,{mimeType,sha256:hash});
   await db.query("INSERT INTO attachments(attachment_id,object_key,original_filename,mime_type,size_bytes,sha256,uploaded_by,status,ready_at) VALUES($1,$2,$3,$4,$5,$6,$7,'ready',CURRENT_TIMESTAMP)",
    [id,objectKey,filename,mimeType,bytes.length,hash,designer.actorId]);
   return id;
  };
  const garment=(mark:string)=>sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 220 188"><rect width="220" height="188" fill="#eef3f9"/><path d="M82 32L54 40 26 67 47 96 65 82 65 163 155 163 155 82 173 96 194 67 166 40 138 32Q110 65 82 32Z" fill="#d6e7fb" stroke="#3d5b83" stroke-width="3"/>${mark}</svg>`)).png().toBuffer();
  const photo=await store('TEST款图.png','image/png',await garment(''));
  const old=await store('TEST外洗定位.png','image/png',await garment('<path d="M71 109H150M71 123H150" fill="none" stroke="#2059aa" stroke-width="3" stroke-dasharray="8 4"/><circle cx="150" cy="123" r="8" fill="#f1aa4f"/>'));
  const pdf=await store('TEST定位.pdf','application/pdf',Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n'));
  const requirement=(stepKey:string,attachmentIds:string[])=>({stepKey,part:'',specification:'',instructions:'',attachmentIds});
  const materialId=key();
  const orderDraft=editableDevelopmentOrder(DigitalOrderCreateSchema.parse({customerCode:'PD',productGroup:'男装',
   designStyleNo:style,orderDate:beijingCalendarDate(new Date()),
   lines:[{color:'黑',customerDeliveryDate:minimumInitialCustomerDate(),sizes:[{size:'M',quantity:40}]}]}));
  const draftDoc=DevelopmentDocumentSchema.parse({...initialDevelopmentDocument(),quotationMode:'automatic_v1',craft:'印花',washing:'外洗',washingMethod:'原外洗方法',
   quantity:1,sizes:['M'],sampleSize:'M',sizeQuantities:[1],measurements:[{name:'胸围',values:['50']}],
   customerOrderDraft:{withOrder:false,stage:'formal',wizardStep:2,order:orderDraft},
   files:[{attachmentId:photo,kind:'款图'},{attachmentId:film,kind:'菲林'},...[old,other,unbound,pdf].map(attachmentId=>({attachmentId,kind:'工艺开发板'}))],
   craftRequirements:[requirement('printing',[other])],
   materials:[{materialId,category:'主布',label:'主布',supplier:'TEST',name:'TEST原出样用主布',width:'150',weight:'200',
    composition:'棉',consumption:'',color:'黑',specification:'TEST40支',quantity:'1',pricingUnit:'米',unitPrice:'20',
    requiredThisRound:true,available:false,expectedDate:null}],
  });
  await forms.save(designer,source.sourceId,{expectedVersion:0,document:draftDoc},key());
  const otherSource=await identity.createSource(designer,{developmentType:'头版',designStyleNo:'TEST B 无关 '+key(),temporaryStyleNo:null,customerCode:'PD'},key());
  const crossFile=await f.image(designer);
  await forms.save(designer,otherSource.sourceId,{expectedVersion:0,document:{...draftDoc,customerOrderDraft:undefined,
   files:[{attachmentId:crossFile,kind:'工艺开发板'}],craftRequirements:[requirement('外洗',[crossFile])]}},key());
  const design=await h.open(designer.actorId,1165,{},'/ui/digital-production?workspace=designer&section=create');
  opened.push(design);
  const designPath=`${h.base}/api/digital-production/sources/${source.sourceId}/development`;
  await design.page.getByRole('button',{name:style,exact:true}).click();
  const existingBoard=design.page.getByRole('combobox',{name:'外洗引用已有工艺开发板',exact:true});
  await existingBoard.click();
  await design.page.getByRole('option').first().click();
  await existingBoard.click();
  await design.page.getByRole('option').last().click();
  const [savedDesign]=await Promise.all([design.page.waitForResponse(response=>response.url()===designPath&&response.request().method()==='PUT'),
   design.page.getByRole('button',{name:'保存开发资料草稿',exact:true}).click()]);
  expect(savedDesign.status(),await savedDesign.text()).toBe(200);
  const selected=await savedDesign.json();
  expect(selected.document.craftRequirements.find((entry:{stepKey:string})=>entry.stepKey==='外洗').attachmentIds).toEqual([old,pdf]);
  const original=await forms.publish(designer,source.sourceId,selected.version,key());
  const resource={kind:'source' as const,id:source.sourceId};
  const quote=await quotes.readSnapshot(designer,resource),row=quote.rows.find(item=>item.name==='外洗')!;
  await quotes.save(designer,resource,{expectedVersion:quote.version,document:quote.document!,
   assignments:quote.assignments.map(value=>value.rowId===row.rowId?{...value,priceAssigneeId:maker.actorId}:value)},key());
  const detailUrl=`${h.base}/ui/secondary-craft-quotation?kind=source&id=${source.sourceId}&craft=${row.rowId}`;
  const api=`${h.base}/api/digital-production/sources/${source.sourceId}/quotation/secondary-craft/${row.rowId}`;
  const tab=await h.open(maker.actorId,1165,{},'/ui/home'),root=await h.open(f.root.actorId,1165,{},'/ui/home'),outsider=await h.open(f.people.ie!.actorId,1165,{},'/ui/home');
  opened.push(tab,root,outsider);
  const grant=vi.spyOn(f.storage,'createDownloadGrant');
  await renderAuthorizedQuotationImages(tab.context,f.storage,objectKey=>grant.mock.calls.findLast(([key,options])=>key===objectKey&&options.disposition==='attachment')?.[1].filename);
  const read=async(context:APIRequestContext,version?:number)=>{
   const response=await context.get(api+(version?`?version=${version}`:''));expect(response.status(),await response.text()).toBe(200);return response.json();
  };
  const at=(id:string,doc:number,version?:number)=>`${api}/positioning-file/${id}?documentVersion=${doc}${version?`&version=${version}`:''}`;
  const originalRead=await read(tab.page.request);
  expect(originalRead.display.positioning).toMatchObject({sourceId:source.sourceId,documentVersion:original.version,files:[{attachmentId:old,kind:'image'},{attachmentId:pdf,kind:'pdf'}]});
  for(const id of [other,unbound,unfiled,crossFile,film,photo,key()])expect((await tab.page.request.get(at(id,original.version),{maxRedirects:0})).status()).toBe(404);
  expect((await outsider.page.request.get(at(old,original.version),{maxRedirects:0})).status()).toBe(404);
  expect((await tab.page.request.get(at(old,original.version+1),{maxRedirects:0})).status()).toBe(404);
  expect((await tab.page.request.get(at(old,original.version),{maxRedirects:0})).status()).toBe(302);
  expect((await tab.page.request.get(at(pdf,original.version),{maxRedirects:0})).status()).toBe(302);
  const craftSupplierId=await createCraftSupplier(f);
  const terms={expectedVersion:0,mode:'outsourced',supplierId:craftSupplierId,unit:'件',unitPrice:'3.8',applicableQuantity:'40',note:'TEST 原外洗说明',attachmentIds:[]};
  const post=async(context:APIRequestContext,path:string,data:unknown)=>{
   const response=await context.post(api+path,{headers:{'idempotency-key':key()},data});
   expect(response.status(),await response.text()).toBe(200);return response.json();
  };
  await post(tab.page.request,'/submit',terms);
  const decision=async()=>(await db.query('SELECT decision_id,actor_id,decided_at FROM digital_secondary_craft_quote_decisions WHERE quote_id=$1 AND row_id=$2 AND revision=1',
   [quote.quoteId,row.rowId])).rows[0];
  const directory=`${h.base}/ui/secondary-craft-quotation`,link=tab.page.getByRole('link',{name:`${style} · 外洗`,exact:true});
  await tab.page.goto(directory);
  const filter=tab.page.getByRole('textbox',{name:'搜索订单 ID、PO、客户或工艺',exact:true});
  await filter.fill(style);
  await expect.poll(()=>new URL(tab.page.url()).searchParams.get('craftSearch')).toBe(style);
  const craftFilter=tab.page.getByRole('combobox',{name:'工艺项目',exact:true});
  await tab.page.getByRole('combobox',{name:'报价 / 审批状态',exact:true}).click();
  await tab.page.getByRole('option',{name:'待审批',exact:true}).click();
  await expect.poll(()=>new URL(tab.page.url()).searchParams.get('craftState')).toBe('submitted');
  await link.scrollIntoViewIfNeeded();
  const pointer=async(gap:boolean)=>link.evaluate((element,between)=>{
   const range=document.createRange();range.selectNodeContents(element);
   const lines=[...range.getClientRects()].filter(r=>r.width>1&&r.height>1);
   const first=lines[0]!,second=lines.find(r=>r.top>first.top+2);
   if(between&&!second)throw new Error(`测试视口未产生原链接换行：${element.getBoundingClientRect().width}`);
   const last=lines.at(-1)!;
   const x=between?Math.max(first.left,second!.left)+Math.min(first.width,second!.width)/2:last.left+last.width/2;
   const y=between?(first.bottom+second!.top)/2:last.top+last.height/2;
   const hit=document.elementFromPoint(x,y);
   return {x,y,link:hit?.closest('a')===element,tag:hit?.tagName};
  },gap);
  const gap=await pointer(true);
  await tab.page.mouse.click(gap.x,gap.y);
  expect(gap.link,`两行间空隙实际命中 ${gap.tag}`).toBe(true);
  await tab.page.getByRole('heading',{name:'外洗报价',exact:true}).waitFor();
  const detailAddress=()=>new URL(tab.page.url()).searchParams;
  expect(detailAddress().get('kind')).toBe('source');expect(detailAddress().get('id')).toBe(source.sourceId);
  expect(detailAddress().get('craft')).toBe(row.rowId);
  await tab.page.goBack();
  await link.waitFor();
  expect(await filter.inputValue()).toBe(style);
  await expect.poll(()=>link.evaluate(node=>document.activeElement===node)).toBe(true);
  await tab.page.goForward();
  await tab.page.getByRole('heading',{name:'外洗报价',exact:true}).waitFor();
  expect(detailAddress().get('craft')).toBe(row.rowId);
  for(const [choice,selected] of [['外洗','外洗'],['全部工艺',null]] as const){
   await tab.page.getByRole('link',{name:'返回报价列表',exact:true}).click();
   await link.waitFor();
   // Click the real text immediately after changing the actual selector. Do
   // not wait for the filtered list request or click its bounding-box centre.
   await craftFilter.click();await tab.page.getByRole('option',{name:choice,exact:true}).click();
   const glyph=await pointer(false);
   expect(glyph.link,`工艺文字实际命中 ${glyph.tag}`).toBe(true);
   await tab.page.mouse.click(glyph.x,glyph.y);
   await tab.page.getByRole('heading',{name:'外洗报价',exact:true}).waitFor();
   expect(detailAddress().get('craft')).toBe(row.rowId);
   expect(detailAddress().get('craftType')).toBe(selected);
  }
  await tab.page.getByRole('link',{name:'返回报价列表',exact:true}).click();
  await link.waitFor();
  expect(await filter.inputValue()).toBe(style);
  await expect.poll(()=>link.evaluate(node=>document.activeElement===node)).toBe(true);
  await tab.page.keyboard.press('Enter');
  await tab.page.getByRole('heading',{name:'外洗报价',exact:true}).waitFor();
  await post(root.page.request,'/decision',{expectedVersion:1,decision:'approved'});
  const originalDecision=await decision(),historical=await read(design.page.request,1);
  expect(await read(tab.page.request)).toMatchObject({version:1,state:'approved',canEdit:true,display:{positioning:{documentVersion:original.version,files:[{attachmentId:old},{attachmentId:pdf}]}}});
  await tab.page.reload();
  const quoteInfo=tab.page.getByRole('region',{name:'报价信息'});
  const oldImage=tab.page.getByRole('img',{name:'二次工艺定位图 1',exact:true});
  await oldImage.waitFor();
  expect(await oldImage.getAttribute('src')).toContain(old);
  await expect.poll(()=>oldImage.evaluate(node=>(node as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  expect(await tab.page.getByRole('region',{name:'工艺依据'}).getByRole('link',{name:'查看原件',exact:true}).getAttribute('href')).toContain(pdf);
  expect(await tab.page.locator(`img[src*="${pdf}"]`).count()).toBe(0);
  const preview=tab.page.getByRole('button',{name:'预览二次工艺定位图 1',exact:true});
  await preview.click();
  const dialog=tab.page.getByRole('dialog',{name:'二次工艺定位图 1预览',exact:true});
  await dialog.getByRole('img',{name:'二次工艺定位图 1',exact:true}).waitFor();
  const [download]=await Promise.all([tab.page.waitForEvent('download'),dialog.getByRole('link',{name:'下载原图',exact:true}).click()]);
  expect(download.suggestedFilename()).toBe('TEST外洗定位.png');
  expect(await readFile((await download.path())!)).toEqual(Buffer.from(f.storage.objectBytes.get(`TEST-anchor/${old}`)!));
  expect(grant.mock.calls).toContainEqual([`TEST-anchor/${old}`,expect.objectContaining({filename:'TEST外洗定位.png',disposition:'attachment'})]);
  await dialog.getByRole('button',{name:'关闭图片预览',exact:true}).click();
  await expect.poll(()=>preview.evaluate(node=>document.activeElement===node)).toBe(true);
  await preview.click();await tab.page.keyboard.press('Escape');
  await dialog.waitFor({state:'hidden'});
  expect(await quoteInfo.getByText('适用数量',{exact:true}).count()).toBe(0);
  for(const width of [1165,1366,390]){
   await tab.page.setViewportSize({width,height:820});
   expect(await tab.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
   if(width!==390){
    const basis=(await tab.page.getByRole('region',{name:'工艺依据'}).boundingBox())!,price=(await quoteInfo.boundingBox())!;
    expect(price.x).toBeGreaterThanOrEqual(basis.x+basis.width+15);
    expect((await quoteInfo.getByText('3.8 元 / 件',{exact:true}).boundingBox())!.y).toBeLessThan(650);
    expect((await quoteInfo.getByText(historical.supplier.name,{exact:true}).boundingBox())!.y).toBeLessThan(650);
   }
   await screenshot(tab.page,`外洗报价-${width}`);
  }
  await tab.page.setViewportSize({width:1165,height:820});
  await quoteInfo.getByText('当前工艺报价 · 开新版',{exact:true}).click();
  await quoteInfo.getByRole('textbox',{name:'工艺单价'}).fill('4.2');
  await expect.poll(()=>tab.page.getByRole('combobox',{name:'原报价版本'}).isEnabled()).toBe(false);
  expect(await quoteInfo.getByRole('textbox',{name:'适用数量'}).count()).toBe(0);
  const [saved]=await Promise.all([tab.page.waitForResponse(response=>response.url()===api+'/draft'),
   quoteInfo.getByRole('button',{name:'保存工艺报价草稿'}).click()]);
  expect(saved.status(),await saved.text()).toBe(200);
  expect(await saved.json()).toMatchObject({version:2,state:'draft',display:{positioning:{documentVersion:original.version,files:[{attachmentId:old},{attachmentId:pdf}]}}});
  const [submitted]=await Promise.all([tab.page.waitForResponse(response=>response.url()===api+'/submit'),
   quoteInfo.getByRole('button',{name:'提交工艺报价审批'}).click()]);
  expect(submitted.status(),await submitted.text()).toBe(200);
  expect(await submitted.json()).toMatchObject({version:3,state:'submitted',draft:{unitPrice:'4.2',applicableQuantity:'40'}});
  const topLevelDocuments:string[]=[];
  tab.page.on('request',request=>{if(request.isNavigationRequest()&&request.resourceType()==='document'&&request.frame()===tab.page.mainFrame())topLevelDocuments.push(request.url());});
  const historyLength=await tab.page.evaluate(()=>history.length);
  await tab.page.getByRole('combobox',{name:'原报价版本'}).click();
  await tab.page.getByRole('option',{name:'报价 v1',exact:true}).click();
  await quoteInfo.getByText('3.8 元 / 件',{exact:true}).waitFor();
  expect(topLevelDocuments).toEqual([]);
  expect(await tab.page.evaluate(()=>history.length)).toBe(historyLength);
  expect(new URL(tab.page.url()).searchParams.get('version')).toBe('1');
  expect(await quoteInfo.getByText('适用数量',{exact:true}).count()).toBe(0);
  const rejectedDownload=`${at(old,original.version,1)}&mode=download&expectedVersion=2`;
  expect((await tab.page.request.get(rejectedDownload,{maxRedirects:0})).status()).toBe(404);
  expect((await outsider.page.request.get(`${at(old,original.version,1)}&mode=download`,{maxRedirects:0})).status()).toBe(404);
  const selector=tab.page.getByRole('combobox',{name:'原报价版本'});
  const choose=async(name:string)=>{await selector.click();await tab.page.getByRole('option',{name,exact:true}).click();};
  await choose('当前工艺报价');
  await quoteInfo.getByText('4.2 元 / 件',{exact:true}).waitFor();
  const historicalRequest=`${api}?version=1`;
  let readCount=0,arrived!:()=>void,release!:()=>void;
  const loading=new Promise<void>(resolve=>{arrived=resolve;}),wait=new Promise<void>(resolve=>{release=resolve;});
  await tab.page.route(historicalRequest,async route=>{
   if(++readCount===1)return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:{message:'TEST 历史读取失败'}})});
   if(readCount===2){arrived();await wait;}
   await route.continue().catch(()=>undefined);
  });
  try{
   await choose('报价 v1');
   await tab.page.getByRole('button',{name:'重试读取',exact:true}).waitFor();
   expect(await quoteInfo.count()).toBe(0);
   await tab.page.getByRole('button',{name:'重试读取',exact:true}).click();
   await loading;
   await tab.page.getByText('正在读取报价版本…',{exact:true}).waitFor();
   expect(await quoteInfo.count()).toBe(0);
   await choose('当前工艺报价');
   await quoteInfo.getByText('4.2 元 / 件',{exact:true}).waitFor();
   release();
   expect(detailAddress().has('version')).toBe(false);
   expect(topLevelDocuments).toEqual([]);
  }finally{release();await tab.page.unroute(historicalRequest);}
  await choose('报价 v1');
  await quoteInfo.getByText('3.8 元 / 件',{exact:true}).waitFor();
  expect(await quoteInfo.getByRole('button',{name:/保存|审批|批准/}).count()).toBe(0);
  expect(await oldImage.getAttribute('src')).toContain(old);
  expect(await decision()).toEqual(originalDecision);
  expect(await read(design.page.request,1)).toEqual({...historical,versions:[3,1]});
  await design.page.goto(detailUrl+'&version=1');
  await design.page.getByText('3.8 元 / 件',{exact:true}).waitFor();
  expect(await design.page.getByRole('textbox',{name:'工艺单价'}).count()).toBe(0);
  expect(await design.page.getByText('当前工艺报价 · 开新版',{exact:true}).count()).toBe(0);
  // Prepare the first real sample and internal handoff before customer acceptance or new publication.
  const native=new PatternRoomOrderService(db,new TodoProjectionService(new TodoService(db)),{ordersEnabled:true});
  const execution=new DevelopmentExecutionService(db,true,native),tasks=new DigitalProductionTaskService(db);
  const worker=f.people['pattern-room-worker']!,clerk=f.people['development-clerk']!,rootActor=f.root;
  const price=(await db.query("SELECT price_id,version FROM pattern_room_prices WHERE kind='category' AND enabled ORDER BY price_id LIMIT 1")).rows[0]!;
  const author={...designer,authorizationCapabilities:(await db.query<{capability:string}>(
   'SELECT DISTINCT c.capability FROM user_role_assignments a JOIN role_capabilities c USING(role_code) WHERE a.user_id=$1 AND a.revoked_at IS NULL',[designer.actorId])).rows.map(row=>row.capability)};
  const {orderId}=await execution.patternOrder(author,source.sourceId,{categoryId:price.price_id,priceVersion:price.version},key());
  const workOrder=await native.get(rootActor,orderId);
  const person=(await db.query("SELECT person_id FROM business_people WHERE app_user_id=$1 AND person_type='internal' AND active",[worker.actorId])).rows[0]!;
  await native.assign(rootActor,orderId,{roundId:workOrder.currentRoundId,version:workOrder.version,personId:person.person_id},key());
  const fixed=(await execution.read(rootActor,source.sourceId)).fixedCutting!;
  if(fixed&&(!fixed.valid||fixed.assigneeId!==worker.actorId))await execution.configureFixedCutting(rootActor,source.sourceId,{expectedVersion:fixed.version,assigneeId:worker.actorId,reason:'TEST 原轮裁板'},key());
  const taskId=original.taskId!,checks=[{materialId,physical:true,quantity:true,color:true,specification:true}];
  if((await tasks.read(rootActor,taskId)).assigneeId!==clerk.actorId)await tasks.reassign(rootActor,taskId,clerk.actorId,key());
  const materials=(await execution.read(clerk,source.sourceId)).materialVerification!;
  const verified=await execution.saveMaterials(clerk,source.sourceId,{taskId,expectedVersion:materials.version,
   expectedDocumentVersion:materials.documentVersion,note:'TEST 实到原主布',result:'通过',
   entries:checks.map(row=>({...row,usage:'use',note:'',confirmedWith:''}))},key());
  await execution.check(clerk,source.sourceId,{taskId,expectedVerificationVersion:verified.version,items:checks,result:'通过',note:'TEST 原轮核料通过'},key());
  await arrangeTestRound(db,execution,rootActor,source.sourceId,worker.actorId);
  const state=()=>execution.read(rootActor,source.sourceId);
  const find=async(kind:string)=>(await state()).tasks.find(task=>task.routeVersion===1&&task.taskKind===kind);
  const ready=async(kind:string)=>{
   const task=await find(kind);expect(task,kind).toMatchObject({state:'ready',routeVersion:1});return task!;
  };
  const paper=await ready('development_pattern');
  const artifact=await publishedTechnicalFixture(db,rootActor,source.sourceId,original.document!,original.version,worker.actorId,f.attachments,f.storage);
  await execution.complete(rootActor,source.sourceId,{taskId:paper.taskId,note:'TEST 原轮纸样',
   attachmentIds:artifact?[]:[await taskResult(db,execution,rootActor,source.sourceId,paper.taskId,'纸样成果')],
   ...(artifact?{artifactRef:{id:artifact.artifactSetId,version:artifact.version,scopeRef:'整款'}}:{})},key());
  await execution.complete(rootActor,source.sourceId,{taskId:(await ready('development_cutting')).taskId,note:'TEST 原轮裁板',attachmentIds:[]},key());
  const position=await find('development_positioning');
  if(artifact&&position&&position.state!=='completed'){
   await execution.technicalEvidenceService().completePosition(rootActor,source.sourceId,{taskId:position.taskId,artifactSetId:artifact.artifactSetId,
    artifactVersion:artifact.version,attachmentIds:[await taskResult(db,execution,rootActor,source.sourceId,position.taskId,'定位图')],note:'TEST 原轮工艺定位'},key());
  }
  const route=async(kind:string)=>{
   const task=await ready(kind),purpose=kind==='development_sewing'?'车板成果':
    kind==='development_tail_check'&&artifact?'尾查照片':kind==='development_printing'&&artifact?'工艺回样照片':null;
   await execution.route(rootActor,source.sourceId,{taskId:task.taskId,result:'通过',note:'TEST 原轮实际出样',
    craftExecution:kind==='development_craft_dispatch'?'内部':null,nextAssigneeId:null,sentDate:null,trackingNo:null,
    attachmentIds:purpose?[await taskResult(db,execution,rootActor,source.sourceId,task.taskId,purpose)]:[],
    ...(['development_tail_check','development_pre_wash_check'].includes(kind)?{measurements:original.document!.measurements}:{})},key());
  };
  for(const kind of ['development_craft_dispatch','development_printing','development_craft_confirmation'])await route(kind);
  if((await find('development_sewing_transfer'))?.state==='ready')await route('development_sewing_transfer');
  const sewing=(await find('development_sewing'))!;
  if(sewing.state==='pending')await tasks.handover(worker,sewing.taskId,{note:'TEST 车板工实际接收裁片'},key());
  await route('development_sewing');
  if(await find('development_pre_wash_check'))await route('development_pre_wash_check');
  await execution.sendWashing(clerk,source.sourceId,(await ready('development_washing_dispatch')).taskId,'TEST 本轮已实际送外洗',key());
  for(const kind of ['development_washing','development_tail_check','development_confirmation'])await route(kind);
  expect(await boardSampleGate(db,source.sourceId,1)).toEqual({roundNumber:1,ready:true,message:null});
  const comment=await design.page.request.post(`${h.base}/api/digital-production/sources/${source.sourceId}/execution/technical/comments`,{
   headers:{'idempotency-key':key()},data:{roundNumber:1,scopeRef:'整款',expectedVersion:0,isFinal:true,decision:'approved',text:'TEST 客户认可本轮样板',evidenceRefs:[],evidenceNote:'TEST 本轮真实入口登记',occurredAt:null},
  });
  expect(comment.status(),await comment.text()).toBe(200);
  const historyTab=await h.open(maker.actorId,1165,{},`/ui/secondary-craft-quotation?craftSearch=${encodeURIComponent(style)}`);
  opened.push(historyTab);
  const listOrder=historyTab.page.getByRole('link',{name:`${style} · 外洗`,exact:true});
  await historyTab.page.getByRole('button',{name:'历史订单',exact:true}).click();
  await listOrder.waitFor();
  await historyTab.page.getByRole('button',{name:'进行中的订单',exact:true}).click();
  await listOrder.waitFor({state:'hidden'});
  // The next design evidence comes from the signed original revision workflow,
  // not from cosmetic designer correction or direct writes to publication facts.
  const next=await f.image(designer),nextDocument=DevelopmentDocumentSchema.parse({...original.document,
   files:[...original.document!.files,{attachmentId:next,kind:'工艺开发板'}],
   craftRequirements:[requirement('printing',[other]),requirement('外洗',[next])]});
  const nextRevision={basedOnRound:1,document:nextDocument,origin:'内部发现',customerComment:'',
   internalProblem:'TEST 本轮外洗定位调整',explanation:'TEST 原款复版',categories:['洗水'],affectedNodes:['纸样','洗水'],outputKind:'整件样板'};
  const savedRound=await design.page.request.put(designPath+'/round-draft',{headers:{'idempotency-key':key()},
   data:{expectedDraftVersion:0,revision:nextRevision}});
  expect(savedRound.status(),await savedRound.text()).toBe(200);
  expect((await tab.page.request.get(at(next,original.version),{maxRedirects:0})).status()).toBe(404);
  expect((await read(tab.page.request)).display.positioning.files.map((file:{attachmentId:string})=>file.attachmentId)).toEqual([old,pdf]);
  const publishedRound=await design.page.request.post(designPath+'/round-publish',{headers:{'idempotency-key':key()},
   data:{expectedDraftVersion:(await savedRound.json()).draftVersion,basedOnRound:1}});
  expect(publishedRound.status(),await publishedRound.text()).toBe(200);
  expect(await publishedRound.json()).toMatchObject({sourceId:source.sourceId,roundNumber:2});
  const publishedDesign=await forms.read(designer,source.sourceId);
  const nextVersion=publishedDesign.version;
  expect(publishedDesign).toMatchObject({roundNumber:2,status:'published'});
  const secondQuote=await quotes.readSnapshot(designer,resource);
  expect(secondQuote.quoteId).toBe(quote.quoteId);
  expect(secondQuote.rows.find(item=>item.name==='外洗')?.rowId).toBe(row.rowId);
  const activeCraft=secondQuote.assignments.find(value=>value.rowId===row.rowId);
  if(activeCraft?.priceAssigneeId!==maker.actorId)await quotes.save(designer,resource,{expectedVersion:secondQuote.version,document:secondQuote.document!,
   assignments:secondQuote.assignments.map(value=>value.rowId===row.rowId?{...value,priceAssigneeId:maker.actorId}:value)},key());
  await historyTab.page.reload();
  await listOrder.waitFor();
  expect(await read(tab.page.request)).toMatchObject({state:'pending',canEdit:true,display:{positioning:{
   documentVersion:nextVersion,round:2,files:[{attachmentId:next}],
  }}});
  expect((await tab.page.request.get(at(next,nextVersion),{maxRedirects:0})).status()).toBe(302);
  expect((await tab.page.request.get(at(old,nextVersion),{maxRedirects:0})).status()).toBe(404);
  expect((await tab.page.request.get(at(next,nextVersion,1),{maxRedirects:0})).status()).toBe(404);
  expect(await read(design.page.request,1)).toEqual({...historical,versions:[3,1]});
  expect(await decision()).toEqual(originalDecision);
  await tab.page.route(url=>url.pathname.endsWith(`/positioning-file/${old}`)&&!url.searchParams.has('mode'),route=>route.fulfill({status:503}));
  await tab.page.reload();
  await tab.page.getByText('二次工艺定位图 1预览不可用，点击重试',{exact:true}).waitFor();
  await preview.click();
  await dialog.getByRole('button',{name:'重试原图',exact:true}).waitFor();
  const downloadHref=await dialog.getByRole('link',{name:'下载原图',exact:true}).getAttribute('href');
  expect(downloadHref).toContain(old);
  expect(new URL(downloadHref!,h.base).searchParams.get('version')).toBe('1');
 }finally{await Promise.all(opened.map(session=>session.close()));await h.writeEvidence();await h.dispose();}
},135000);

check('keeps explicitly inherited wash positioning on its own quote snapshot and downloads the original parent file',async()=>{
 const h=await supplychainSettingsBrowser(url!,join(process.env.RUNNER_TEMP??tmpdir(),'w3-inherited-wash-'+key()),{fullApp:true,orderTimeFlow:true});
 const tabs:Session[]=[];
 try{
  const {f,db}=h,designer=f.people['sample-designer']!,maker=f.people['embroidery-washing-merchandiser']!,
   printer=f.people['pattern-room-worker']!,outsider=f.people.ie!;
  const identity=new DigitalProductionIdentityService(db,true),forms=new DigitalDevelopmentService(db,true),quotes=new DigitalQuotationService(db,true);
  const parent=await identity.createSource(designer,{developmentType:'头版',designStyleNo:'TEST-W3-'+key(),temporaryStyleNo:null,customerCode:'PD'},key());
  const [photo,board,printing,unbound]=await Promise.all([f.image(designer),f.image(designer),f.image(designer),f.image(designer)]);
  const need=(stepKey:string,attachmentId:string)=>({stepKey,part:'',specification:'TEST 对位',instructions:'',attachmentIds:[attachmentId]});
  const original=await forms.save(designer,parent.sourceId,{expectedVersion:0,document:DevelopmentDocumentSchema.parse({
   ...initialDevelopmentDocument(),quotationMode:'automatic_v1',craft:'印花',washing:'外洗',washingMethod:'TEST 原外厂洗',
   quantity:1,sizes:['M'],sampleSize:'M',sizeQuantities:[1],measurements:[{name:'胸围',values:['50']}],
   files:[{attachmentId:photo,kind:'款图'},...[board,printing,unbound].map(attachmentId=>({attachmentId,kind:'工艺开发板'}))],
   craftRequirements:[need('外洗',board),need('printing',printing)],
  })},key());
  const parentSheet=await forms.publish(designer,parent.sourceId,original.version,key());
  const client=await db.connect();
  let id:string;
  try{
   await client.query('BEGIN');
   const child=await createIndependentDevelopmentRevision(client,designer,parent.sourceId,{basedOnRound:1,document:parentSheet.document!,
    origin:'客户新增要求',customerComment:'TEST 父单原图',internalProblem:'',explanation:'TEST 独立复版',categories:['洗水'],affectedNodes:['纸样','洗水'],outputKind:'整件样板'});
   id=child.sourceId;
   await client.query('COMMIT');
  }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
  const child=await forms.publish(designer,id,1,key()),resource={kind:'source' as const,id};
  await db.query(`INSERT INTO digital_development_round_arrangements(source_id,round_number,version,entries,changed_by,document_version)
   VALUES($1,1,1,$2,$3,$4)`,[id,JSON.stringify({development_printing:printer.actorId}),f.root.actorId,child.version]);
  const assignment=await db.connect();
  try{await assembleQuotation(assignment,id,designer.actorId);}finally{assignment.release();}
  const q=await quotes.readSnapshot(designer,resource),wash=q.rows.find(row=>row.name==='外洗')!,print=q.rows.find(row=>row.name==='印花')!;
  await quotes.save(designer,resource,{expectedVersion:q.version,document:q.document!,assignments:q.assignments.map(a=>
   a.rowId===wash.rowId?{...a,priceAssigneeId:maker.actorId}:a)},key());
  const relative=`/ui/secondary-craft-quotation?kind=source&id=${id}&craft=${wash.rowId}`;
  const tab=await h.open(maker.actorId,1165,{},'/ui/home'),denied=await h.open(outsider.actorId,1165,{},'/ui/home'),printTab=await h.open(printer.actorId,1165,{},'/ui/home');
  tabs.push(tab,denied,printTab);
  const physical=(await db.query('SELECT entity_id,object_key,original_filename FROM attachments WHERE attachment_id=$1',[board])).rows[0];
  expect(physical.entity_id).toBe(parent.sourceId);
  expect((await db.query('SELECT original_source_id FROM digital_development_inherited_files WHERE source_id=$1 AND attachment_id=$2',[id,board])).rows)
   .toEqual([{original_source_id:parent.sourceId}]);
  const grant=vi.spyOn(f.storage,'createDownloadGrant');
  await renderAuthorizedQuotationImages(tab.context,f.storage,objectKey=>grant.mock.calls.findLast(([k,options])=>k===objectKey&&options.disposition==='attachment')?.[1].filename);
  const api=`${h.base}/api/digital-production/sources/${id}/quotation/secondary-craft/`;
  const file=(rowId:string,attachmentId:string,doc=child.version,extra='')=>`${api}${rowId}/positioning-file/${attachmentId}?documentVersion=${doc}${extra}`;
  const approver=await bindFixtureCraftApprover(f);
  const craftSupplierId=await createCraftSupplier(f);
  const submitted=await quotes.writeSecondaryCraft(maker,resource,wash.rowId,'submit',{expectedVersion:0,mode:'outsourced',supplierId:craftSupplierId,
   unit:'件',unitPrice:'3.8',applicableQuantity:null,note:'TEST 父图报价',attachmentIds:[]},key());
  const versionId=submitted.receipt.appliedVersion!;
  await quotes.writeSecondaryCraft(approver,resource,wash.rowId,'decision',{expectedVersion:versionId,decision:'approved'},key());
  for(const version of ['',`&version=${versionId}`]){
   await tab.page.goto(`${h.base}${relative}${version}`);
   const image=tab.page.getByRole('img',{name:'二次工艺定位图 1',exact:true});
   await tab.page.getByRole('heading',{name:'外洗报价',exact:true}).waitFor();
   const detail=await tab.page.request.get(api+wash.rowId+(version?'?'+version.slice(1):''));
   expect(detail.status(),await detail.text()).toBe(200);
   expect((await detail.json()).display.positioning).toMatchObject({sourceId:id,documentVersion:child.version,files:[{attachmentId:board}]});
   await image.waitFor();expect(await image.getAttribute('src')).toContain(board);
   await expect.poll(()=>image.evaluate(el=>(el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
   await tab.page.getByRole('button',{name:'预览二次工艺定位图 1',exact:true}).click();
   const [download]=await Promise.all([tab.page.waitForEvent('download'),tab.page.getByRole('link',{name:'下载原图',exact:true}).click()]);
   expect(download.suggestedFilename()).toBe(physical.original_filename);
   expect(await readFile((await download.path())!)).toEqual(Buffer.from(f.storage.objectBytes.get(physical.object_key)!));
  }
  for(const path of [file(wash.rowId,printing),file(wash.rowId,unbound),file(wash.rowId,board,child.version+1)])
   expect((await tab.page.request.get(path,{maxRedirects:0})).status()).toBe(404);
  expect((await printTab.page.request.get(file(print.rowId,printing),{maxRedirects:0})).status()).toBe(302);
  expect((await printTab.page.request.get(file(print.rowId,board),{maxRedirects:0})).status()).toBe(404);
  expect((await denied.page.request.get(file(wash.rowId,board,child.version,'&mode=download'),{maxRedirects:0})).status()).toBe(404);
  expect((await db.query('SELECT entity_id FROM attachments WHERE attachment_id=$1',[board])).rows).toEqual([{entity_id:parent.sourceId}]);
 }finally{await Promise.all(tabs.map(tab=>tab.close()));await h.writeEvidence();await h.dispose();}
},110000);

check('shows the original exact craft task alongside the authorized quote and locates its design review in the order',async()=>{
 const h=await supplychainSettingsBrowser(url!,join(process.env.RUNNER_TEMP??tmpdir(),'craft-order-workspace-'+key()),{fullApp:true,orderTimeFlow:true});
 const tabs:Session[]=[];
 try{
  configureTimelineAdoption(h.db,'fixed_v2');
  const {f,db}=h,designer=f.people['sample-designer']!,worker=f.people['pattern-room-worker']!,clerk=f.people['development-clerk']!;
  const execution=new DevelopmentExecutionService(db,true),quotes=new DigitalQuotationService(db,true);
  const maker=await h.open(worker.actorId,1165,{},'/ui/secondary-craft-quotation'),design=await h.open(designer.actorId,1165,{},'/ui/digital-production?workspace=designer&section=workspace');
  const receiving=await h.open(clerk.actorId,1165,{},'/ui/home');
  const root=await h.open(f.root.actorId,1165,{},'/ui/home');
  tabs.push(maker,design,receiving,root);
  await maker.context.route('https://private.example.test/**',async route=>{
   const request=route.request();
   if(request.method()!=='POST')return route.abort();
   // Only the isolated object store is simulated. Intent, original signed
   // maker permissions, finalization and original work command really run.
   const form=await new Response(request.postDataBuffer(),{headers:{'content-type':request.headers()['content-type']!}}).formData();
   const objectKey=String(form.get('key')),file=form.get('file') as File,bytes=new Uint8Array(await file.arrayBuffer());
   const sha256=createHash('sha256').update(bytes).digest('hex');
   expect(f.storage.signed.some(grant=>grant.method==='POST'&&grant.objectKey===objectKey)).toBe(true);
   expect(sha256).toBe(form.get('x-oss-meta-sha256'));
   await f.storage.writeImmutable(objectKey,bytes,{mimeType:file.type,sha256});
   await route.fulfill({status:204,headers:{'access-control-allow-origin':'*'}});
  });
  const photo=await sharp({create:{width:48,height:38,channels:3,background:'#957451'}}).png().toBuffer();
  const uploadCraftPhoto=async()=>{
   const side=maker.page.getByRole('region',{name:'完工提交',exact:true});
   await side.getByLabel('实际工艺回样照片 *',{exact:true}).setInputFiles({name:'TEST-native-craft.png',mimeType:'image/png',buffer:photo});
   await side.getByText('已上传，尚未保存引用',{exact:false}).waitFor();
  };
  const completeCraft=async(taskId:string,alreadyUploaded=false)=>{
   const side=maker.page.getByRole('region',{name:'完工提交',exact:true});
   if(!alreadyUploaded)await uploadCraftPhoto();
   await side.getByRole('textbox',{name:'办理备注',exact:true}).fill('TEST 师傅同页上传实样并完成本道');
   const [done]=await Promise.all([maker.page.waitForResponse(response=>response.url().endsWith('/execution/route')&&response.request().method()==='POST'),
    side.getByRole('button',{name:'完成并交出',exact:true}).click()]);
   expect(done.status(),await done.text()).toBe(200);
   const saved=await done.json();
   expect(saved).toMatchObject({taskId,reviewTaskId:expect.any(String),receiverName:expect.any(String)});
   const handover=maker.page.getByRole('dialog',{name:'工艺回样交接',exact:true});
   await handover.getByText(`请把样板交给 ${saved.receiverName}`,{exact:true}).waitFor();
   await handover.getByRole('button',{name:'知道了',exact:true}).click();
   await side.getByText(/待设计确认/).waitFor();
   return saved;
  };
  const assertCompletionApproval=async(sourceId:string,taskId:string,rowId:string)=>{
   const decision=(await db.query(`SELECT d.decision_id AS "approvalId",d.revision AS "approvalRevision"
    FROM digital_secondary_craft_quote_decisions d JOIN digital_quotation_documents q USING(quote_id)
    WHERE q.source_id=$1 AND d.row_id=$2 AND d.decision='approved' ORDER BY d.revision DESC LIMIT 1`,[sourceId,rowId])).rows[0];
   expect(decision).toMatchObject({approvalId:expect.any(String),approvalRevision:expect.any(Number)});
   const facts=(await db.query(`SELECT payload->>'approvalId' AS "approvalId",(payload->>'approvalRevision')::int AS "approvalRevision"
    FROM digital_development_route_facts WHERE task_id=$1 AND payload ? 'approvalId'`,[taskId])).rows;
   expect(facts).toEqual([decision]);
  };
  const approver=await bindFixtureCraftApprover(f);
  const timing={minutes:60,calendar:'continuous' as const,reminder:{enabled:false,percent:70}};
  const stone=await new SpecialCraftLibraryService(db).save(f.root,{id:null,expectedVersion:0,definition:{name:'TEST workspace stones',enabled:true,development:timing,bulk:timing}},key());
  let workChecks=0,designChecks=0;
  const [made]=await exerciseDevelopmentSlaNative(db,new TodoProjectionService(new TodoService(db)),f.root,worker.actorId,undefined,[['特殊工艺','免洗']],{
   fixedCraftSteps:[{craftKind:'printing',sequence:1},{craftKind:'special',sequence:2,specialCraft:stone}],automaticQuotation:true,quotationAuthor:designer,
   async submitRoute({sourceId,kind,task,submitOriginal}){
    const resource={kind:'source' as const,id:sourceId};
    if(kind==='development_printing'){
     const row=(await quotes.read(worker,resource)).rows.find(item=>item.name===(workChecks===1?'印花':stone.definition.name))!;
     const side=maker.page.getByRole('region',{name:'完工提交',exact:true});
     const finish=side.getByRole('button',{name:'完成并交出',exact:true});
     const blocked='本道报价尚未获批或原批准已无法采用，照片可先保存，尚不能报完工';
     await expect.poll(()=>finish.isDisabled()).toBe(true);
     await side.getByText(blocked,{exact:true}).waitFor();
     expect((await execution.read(worker,sourceId)).craftCompletionBlocks).toContainEqual({taskId:task.taskId,reason:blocked});
     expect(await quotes.readSecondaryCraft(worker,resource,row.rowId)).toMatchObject({display:{completionPriceBlocked:true,completionPriceReason:blocked}});
     await uploadCraftPhoto();
     await expect(submitOriginal()).rejects.toMatchObject({statusCode:409});
     const commercial=await quotes.read(designer,resource);
     const confirmation=await design.context.request.post(`${h.base}/api/digital-production/sources/${sourceId}/quotation/confirm`,{
      headers:{'idempotency-key':key()},data:{expectedVersion:commercial.version,customerCode:'PD',customerConfirmedTotal:'50',
       amountScope:'per_piece',quantity:null,quantityUnit:'件',currency:'人民币',taxBasis:'excludes_tax',
       sourceKind:'explicit_customer_confirmation',sourceField:'customerConfirmedTotal',templateVersion:'online-quotation-v1',
       evidenceNote:'TEST 当前采用工艺版本尚未获批不能登记客户确认',workbenchPricing:{field:'customerUnitPrice',value:'50'},confirmedAt:businessNow().toISOString()}});
     expect(confirmation.status(),await confirmation.text()).toBe(409);
     expect((await confirmation.json()).error.message).toContain('本报价采用的全部工艺版本审批');
     await approveFixtureCraftPrice(quotes,worker,approver,resource,row.rowId,workChecks===1?'2':'3');
     const [rechecked,afterApproval]=await Promise.all([
      maker.page.waitForResponse(r=>r.request().method()==='GET'&&r.url().includes(`/quotation/secondary-craft/${row.rowId}`)),
      maker.page.waitForResponse(r=>r.request().method()==='GET'&&r.url().endsWith(`/sources/${sourceId}/execution`)),
      side.getByRole('button',{name:'重新核对批准价',exact:true}).click()
     ]);
     expect(rechecked.status(),await rechecked.text()).toBe(200);
     expect(afterApproval.status(),await afterApproval.text()).toBe(200);
     expect((await afterApproval.json()).craftCompletionBlocks?.some((entry:{taskId:string})=>entry.taskId===task.taskId)??false).toBe(false);
     await expect.poll(()=>finish.isEnabled()).toBe(true);
     const done=await completeCraft(task.taskId,true);
     await assertCompletionApproval(sourceId,task.taskId,row.rowId);
     return done;
    }
    if(kind!=='development_craft_confirmation')return submitOriginal();
    const current=await execution.read(designer,sourceId),sample=current.craftHandling?.find(item=>item.reviewTaskId===task.taskId);
    if(!sample)throw Error('TEST 当前订单未读到准确工艺回样');
    const byRoot=designChecks===2;
    const reviewPage=byRoot?root.page:design.page,receiptPage=byRoot?root.page:receiving.page;
    if(byRoot)await reviewPage.goto(`${h.base}/ui/digital-production?workspace=designer&section=workspace&development=${sourceId}`);
    const area=reviewPage.getByRole('region',{name:'当前待办理',exact:true}),panel=area.locator(`#craft-sample-${sample.stepId}`);
    await panel.waitFor();
    const [reviewed]=await Promise.all([reviewPage.waitForResponse(response=>response.url().endsWith('/craft-samples/confirm')&&response.request().method()==='POST'),
     panel.getByRole('button',{name:'确认工艺并转交文员',exact:true}).click()]);
    expect(reviewed.status(),await reviewed.text()).toBe(200);
    const receipt=await reviewed.json();
    const pending=await execution.read(clerk,sourceId);
    expect(pending.craftHandling?.find(item=>item.receiptTaskId===receipt.receiptTaskId)).toMatchObject({state:'handover',stepId:sample.stepId});
    await receiptPage.goto(`${h.base}/ui/digital-production?task=${receipt.receiptTaskId}`);
    const receiveSample=receiptPage.getByRole('button',{name:'确认实际收到本道回样',exact:true});
    await receiveSample.waitFor();
    const receiptTask=pending.tasks.find(task=>task.taskId===receipt.receiptTaskId)!;
    expect(receiptTask).toMatchObject({dueAt:null,deadlineHint:'未设置本岗位时限，暂不判逾期'});
    expect(await receiptPage.locator('body').innerText()).toContain(receiptTask.deadlineHint);
    expect(await receiptPage.locator('select[name="action"] option[value="complete"]').count()).toBe(0);
    const [received]=await Promise.all([receiptPage.waitForResponse(response=>response.url().endsWith('/craft-samples/receive')&&response.request().method()==='POST'),
     receiveSample.click()]);
    expect(received.status(),await received.text()).toBe(200);
    expect(await received.json()).toMatchObject({stepId:sample.stepId,taskId:receipt.receiptTaskId});
    if(byRoot)expect((await db.query(`SELECT kind,actor_id FROM digital_development_route_facts WHERE task_id=$1
     AND kind IN ('工艺转交文员','工艺文员实收') ORDER BY sequence`,[receipt.receiptTaskId])).rows)
     .toEqual([{kind:'工艺转交文员',actor_id:f.root.actorId},{kind:'工艺文员实收',actor_id:f.root.actorId}]);
    return receipt;
   },
   onRouteComplete:async(sourceId,kind,taskId)=>{
    if(kind==='development_craft_dispatch'){
     const state=await execution.read(worker,sourceId),work=state.tasks.find(task=>task.taskKind==='development_printing'&&task.state==='ready')!;
     expect(work).toMatchObject({canExecute:true,stepRef:expect.any(String)});
     const row=(await quotes.read(worker,{kind:'source',id:sourceId})).rows.find(item=>item.name===(workChecks===0?'印花':stone.definition.name))!;
     await maker.page.goto(`${h.base}/ui/secondary-craft-quotation?kind=source&id=${sourceId}&craft=${row.rowId}`);
     const side=maker.page.getByRole('region',{name:'完工提交',exact:true});
     await side.getByText(new RegExp(work.label.replace(/[()]/g,'\\$&'))).waitFor();
     await side.getByRole('button',{name:'完成并交出',exact:true}).waitFor();
     expect(await maker.page.getByRole('region',{name:'报价',exact:true}).getByRole('textbox',{name:'工艺单价',exact:true}).isVisible()).toBe(true);
     workChecks++;
    }else if(kind==='development_printing'){
     const state=await execution.read(designer,sourceId),review=state.tasks.find(task=>task.taskKind==='development_craft_confirmation'&&task.state==='ready')!;
     const completed=state.tasks.find(task=>task.taskId===taskId)!;
     expect(review.stepRef).toBe(completed.stepRef);
     const region=design.page.getByRole('region',{name:'当前待办理',exact:true});
     if(!designChecks){
      await design.page.goto(`${h.base}/ui/digital-production?workspace=designer&section=workspace&development=${sourceId}`);
     }else{
      await design.page.goto(`${h.base}/ui/my-tasks`);
      expect(await design.page.getByRole('button',{name:'退回重做',exact:true}).count()).toBe(0);
      const reminder=todoDestination({routeName:'digital_development',entityId:sourceId,todoId:review.taskId,craftReviewStepId:review.stepRef!});
      await design.page.locator(`a[href^="${reminder}"]`).click();
      await expect.poll(()=>new URL(design.page.url()).searchParams.get('craftReview')).toBe(review.stepRef);
     }
     const exact=region.locator(`#craft-sample-${review.stepRef}`);
     await exact.getByRole('button',{name:'退回重做',exact:true}).waitFor();
     if(designChecks)await expect.poll(()=>exact.evaluate(row=>row===document.activeElement)).toBe(true);
     await screenshot(design.page,`D2-设计本道回样-${designChecks+1}`);
     designChecks++;
    }
   },
  });
  expect([workChecks,designChecks]).toEqual([2,2]);
  const sourceId=made!.sourceId,resource={kind:'source' as const,id:sourceId};
  const sample=(await execution.read(designer,sourceId)).craftHandling!.find(item=>item.label===stone.definition.name)!;
  const stoneRow=(await quotes.read(worker,resource)).rows.find(row=>row.name===stone.definition.name)!;
  const designerAction=design.page.getByRole('region',{name:'当前待办理',exact:true}).locator(`#craft-sample-${sample.stepId}`);
  await design.page.goto(`${h.base}/ui/digital-production?workspace=designer&section=workspace&development=${sourceId}`);
  await designerAction.getByRole('button',{name:'发起工艺重做',exact:true}).click();
  await designerAction.getByRole('textbox',{name:'本道需要重做的问题',exact:true}).fill('TEST 客户新增本道烫钻，需重新核价');
  await designerAction.getByRole('radio',{name:'需要重新报价',exact:true}).check();
  const [started]=await Promise.all([design.page.waitForResponse(r=>r.url().endsWith('/execution/craft-reworks')&&r.request().method()==='POST'),
   designerAction.getByRole('button',{name:'确认本道重做',exact:true}).click()]);
  expect(started.status(),await started.text()).toBe(200);
  const attempt=await started.json();
  await maker.page.goto(`${h.base}/ui/secondary-craft-quotation?kind=source&id=${sourceId}&craft=${stoneRow.rowId}`);
  const side=maker.page.getByRole('region',{name:'完工提交',exact:true}),finish=side.getByRole('button',{name:'完成并交出',exact:true});
  await side.getByRole('button',{name:'重新核对批准价',exact:true}).waitFor();
  await maker.page.getByText('待报价',{exact:true}).waitFor();
  expect(await finish.isDisabled()).toBe(true);
  await uploadCraftPhoto();
  await side.getByRole('textbox',{name:'办理备注',exact:true}).fill('TEST 已填描述，不因另一个岗位批准而丢掉');
  await approveFixtureCraftPrice(quotes,worker,approver,resource,stoneRow.rowId,'4');
  await side.getByRole('button',{name:'重新核对批准价',exact:true}).click();
  await expect.poll(()=>finish.isEnabled()).toBe(true);
  expect(await side.getByRole('textbox',{name:'办理备注',exact:true}).inputValue()).toBe('TEST 已填描述，不因另一个岗位批准而丢掉');
  await side.getByText('已上传，尚未保存引用',{exact:false}).waitFor();
  const completed=await completeCraft(attempt.taskId,true);
  const exactReminder=todoDestination({routeName:'digital_development',entityId:sourceId,todoId:completed.reviewTaskId,craftReviewStepId:sample.stepId});
  await design.page.goto(`${h.base}/ui/my-tasks`);
  await design.page.locator(`a[href^="${exactReminder}"]`).click();
  await designerAction.getByRole('button',{name:'退回重做',exact:true}).click();
  await designerAction.getByRole('textbox',{name:'本道需要重做的问题',exact:true}).fill('TEST 这次实际回样有局部掉钻，原批准价不变');
  const [returned]=await Promise.all([design.page.waitForResponse(r=>r.url().endsWith('/execution/craft-reworks')&&r.request().method()==='POST'),
   designerAction.getByRole('button',{name:'确认本道重做',exact:true}).click()]);
  expect(returned.status(),await returned.text()).toBe(200);
  const next=await returned.json();expect(next.taskId).not.toBe(attempt.taskId);
  const readBack=await execution.read(designer,sourceId);
  expect(readBack.tasks.find(task=>task.taskId===completed.reviewTaskId)?.state).toBe('cancelled');
  expect(await quotes.readSecondaryCraft(worker,resource,stoneRow.rowId)).toMatchObject({state:'approved',keptOriginalPrice:true,draft:{unitPrice:'4'}});
  await maker.page.reload();await maker.page.getByText('沿用原价',{exact:true}).waitFor();
  await side.getByRole('button',{name:'完成并交出',exact:true}).waitFor();
  expect(await finish.isEnabled()).toBe(true);
  await completeCraft(next.taskId);
  await assertCompletionApproval(sourceId,next.taskId,stoneRow.rowId);
  expect((await db.query('SELECT kind FROM digital_development_route_facts WHERE payload->>\'sampleFactId\'=$1 ORDER BY kind',[sample.sampleFactId])).rows)
   .toEqual([{kind:'工艺文员实收'},{kind:'工艺转交文员'}]);
  const beforeBoard=await execution.read(designer,sourceId);
  const receivedPrinting=beforeBoard.craftHandling!.find(item=>item.label==='印花'&&item.state==='received')!;
  expect(receivedPrinting).toMatchObject({canStart:true,photoIds:[expect.any(String)]});
  // Construct an actual saved older-release board rollover, then read it
  // with the original authenticated browser. This does not exercise new publication.
  await historicalBoardPublicationFixture(db,designer,sourceId,{basedOnRound:1,document:beforeBoard.sheet.document!,
   origin:'内部发现',customerComment:'',internalProblem:'TEST 历史已发布仅复板房',explanation:'TEST 原印花实收留在本单',
   categories:['版型'],affectedNodes:['纸样','裁板','车板'],outputKind:'整件样板'});
  const rolled=await execution.read(designer,sourceId);
  expect(rolled.sheet.roundNumber).toBe(2);
  expect(rolled.activeCraftTaskIds??[]).not.toContain(receivedPrinting.workTaskId);
  expect(rolled.craftHandling!.find(item=>item.stepId===receivedPrinting.stepId)).toMatchObject(receivedPrinting);
  await design.page.goto(`${h.base}/ui/digital-production?workspace=designer&section=workspace&development=${sourceId}&round=2`);
  const inheritedPrinting=design.page.locator(`[data-designer-craft-step="${receivedPrinting.stepId}"]`);
  await inheritedPrinting.getByRole('button',{name:'发起工艺重做',exact:true}).waitFor({timeout:7000});
  expect(await inheritedPrinting.getByText('已实际接收',{exact:true}).count()).toBe(1);
  expect(await inheritedPrinting.getByRole('link',{name:'查看回样照片 1',exact:true}).getAttribute('href')).toContain(`/craft-samples/${receivedPrinting.sampleFactId}/photos/${receivedPrinting.photoIds[0]}`);
  await screenshot(design.page,'原印花实收与重做入口-复版后');
  const workRow=(await quotes.read(worker,resource)).rows.find(row=>row.name==='印花')!;
  const printPath=`${h.base}/ui/digital-production?workspace=designer&section=workspace&development=${sourceId}&round=2`;
  const execPath=`${h.base}/api/digital-production/sources/${sourceId}/execution`;
  const originalResponse=await design.page.request.get(execPath);
  expect(originalResponse.status(),await originalResponse.text()).toBe(200);
  const staleSnapshot=await originalResponse.json();
  let resolveOld!:()=>void,releaseOld!:()=>void,pushedOld=false;
  const oldStarted=new Promise<void>(resolve=>{resolveOld=resolve;});
  const oldDelayed=new Promise<void>(resolve=>{releaseOld=resolve;});
  await design.page.route(execPath,async route=>{
   if(route.request().method()!=='GET'||pushedOld)return route.continue();
   pushedOld=true;resolveOld();
   await oldDelayed;
   await route.fulfill({status:200,json:staleSnapshot}).catch(()=>undefined);
  });
  const printAttempt=await (async()=>{
   await inheritedPrinting.getByRole('button',{name:'发起工艺重做',exact:true}).click();
   await inheritedPrinting.getByRole('textbox',{name:'本道需要重做的问题',exact:true}).fill('TEST 原实收留存，印花按旧价开启一次新制作');
   const [created]=await Promise.all([design.page.waitForResponse(r=>r.url().endsWith('/execution/craft-reworks')&&r.request().method()==='POST'),
    inheritedPrinting.getByRole('button',{name:'确认本道重做',exact:true}).click()]);
   expect(created.status(),await created.text()).toBe(200);
   return created.json() as Promise<{stepId:string;taskId:string;reworkId:string}>;
  })();
  try{
   await oldStarted;
   await inheritedPrinting.getByText('正在核对本次重做',{exact:true}).waitFor();
   expect(await inheritedPrinting.getByRole('link',{name:'查看回样照片 1',exact:true}).count()).toBe(0);
   const oldArrived=design.page.waitForResponse(r=>r.url()===execPath&&r.request().method()==='GET');
   releaseOld();expect((await oldArrived).status()).toBe(200);
   const verify=design.page.getByRole('button',{name:'重新核对本次重做',exact:true});
   await verify.waitFor();
   await inheritedPrinting.getByText('正在核对本次重做',{exact:true}).waitFor();
   expect(await inheritedPrinting.getByRole('link',{name:'查看回样照片 1',exact:true}).count()).toBe(0);
   await verify.click();
  }finally{releaseOld();await design.page.unroute(execPath);}
  expect(printAttempt.stepId).toBe(receivedPrinting.stepId);
  const newlyReady=await execution.read(designer,sourceId);
  expect(newlyReady.tasks.find(task=>task.taskId===printAttempt.taskId)).toMatchObject({state:'ready',stepRef:receivedPrinting.stepId});
  try{
   await expect.poll(()=>inheritedPrinting.locator('header span').innerText(),{timeout:7000}).toBe('重做 · 待制作');
   expect(await inheritedPrinting.getByRole('link',{name:'查看回样照片 1',exact:true}).count()).toBe(0);
  }finally{await screenshot(design.page,'印花重做成功后的当前状态与历史照片');}
  await design.page.reload();
  await inheritedPrinting.getByText('重做 · 待制作',{exact:true}).waitFor();
  expect(await inheritedPrinting.getByRole('link',{name:'查看回样照片 1',exact:true}).count()).toBe(0);
  const taskManager=new DigitalProductionTaskService(db);
  await taskManager.controlResource(f.root,resource,'pause','TEST 正在重做暂停整单',key());
  await design.page.reload();
  await inheritedPrinting.getByText('重做 · 已暂停',{exact:true}).waitFor();
  expect(await inheritedPrinting.getByRole('link',{name:'查看回样照片 1',exact:true}).count()).toBe(0);
  await taskManager.controlResource(f.root,resource,'resume','TEST 恢复本次同一个任务',key());
  await maker.page.goto(`${h.base}/ui/secondary-craft-quotation?kind=source&id=${sourceId}&craft=${workRow.rowId}`);
  const printDone=await completeCraft(printAttempt.taskId);
  const printRead=await execution.read(designer,sourceId);
  const newPrint=printRead.craftHandling?.find(item=>item.workTaskId===printAttempt.taskId);
  if(!newPrint)throw Error('TEST 未读到本次新印花回样');
  expect(newPrint).toMatchObject({stepId:receivedPrinting.stepId,state:'review',reviewTaskId:printDone.reviewTaskId});
  expect(newPrint.sampleFactId).not.toBe(receivedPrinting.sampleFactId);
  await design.page.goto(`${h.base}/ui/my-tasks`);
  const printReminder=todoDestination({routeName:'digital_development',entityId:sourceId,todoId:printDone.reviewTaskId,craftReviewStepId:receivedPrinting.stepId});
  await design.page.locator(`a[href^="${printReminder}"]`).click();
  await inheritedPrinting.getByText('待设计确认',{exact:true}).waitFor();
  const newPhoto=inheritedPrinting.getByRole('link',{name:'查看回样照片 1',exact:true});
  expect(await newPhoto.getAttribute('href')).toContain(`/craft-samples/${newPrint.sampleFactId}/photos/`);
  const [confirmed]=await Promise.all([design.page.waitForResponse(r=>r.url().endsWith('/craft-samples/confirm')&&r.request().method()==='POST'),
   inheritedPrinting.getByRole('button',{name:'确认工艺并转交文员',exact:true}).click()]);
  expect(confirmed.status(),await confirmed.text()).toBe(200);
  const printHandoff=await confirmed.json();
  await inheritedPrinting.getByText('待文员实收',{exact:true}).waitFor();
  await receiving.page.goto(`${h.base}/ui/digital-production?task=${printHandoff.receiptTaskId}`);
  const [newReceipt]=await Promise.all([receiving.page.waitForResponse(r=>r.url().endsWith('/craft-samples/receive')&&r.request().method()==='POST'),
   receiving.page.getByRole('button',{name:'确认实际收到本道回样',exact:true}).click()]);
  expect(newReceipt.status(),await newReceipt.text()).toBe(200);
  await design.page.goto(printPath);
  await inheritedPrinting.getByText('已实际接收',{exact:true}).waitFor();
  expect(await newPhoto.getAttribute('href')).toContain(`/craft-samples/${newPrint.sampleFactId}/photos/`);
  const last=(await execution.read(designer,sourceId)).routeFacts.filter(row=>row.kind==='工艺文员实收'
   &&[receivedPrinting.receiptTaskId,printHandoff.receiptTaskId].includes(row.taskId));
  expect(last.map(row=>row.taskId)).toEqual([receivedPrinting.receiptTaskId,printHandoff.receiptTaskId]);
  const previousLink=todoDestination({routeName:'digital_development',entityId:sourceId,todoId:receivedPrinting.reviewTaskId!,craftReviewStepId:receivedPrinting.stepId});
  await design.page.goto(h.base+previousLink);
  await inheritedPrinting.getByText('原待办已不是当前办理，请从原任务查阅。',{exact:true}).waitFor();
  expect(await inheritedPrinting.getByRole('button',{name:/沿用原价|确认工艺并转交文员|退回重做|发起工艺重做/}).count()).toBe(0);
  const previousOriginal=inheritedPrinting.getByRole('link',{name:'查看原任务',exact:true});
  expect(await previousOriginal.getAttribute('href')).toContain(`task=${receivedPrinting.reviewTaskId}&taskView=read`);
  expect(await inheritedPrinting.getByRole('link',{name:'查看回样照片 1',exact:true}).count()).toBe(0);



 }finally{configureTimelineAdoption(h.db,'legacy');await Promise.all(tabs.map(tab=>tab.close()));await h.writeEvidence();await h.dispose();}
},280000);

check('keeps the new commercial writes locked with the exact pre-R6 schema',async()=>{
 const h=await supplychainSettingsBrowser(url!,join(process.env.RUNNER_TEMP??tmpdir(),'r6-staged-'+key()),{
  fullApp:true,throughVersion:'0300_workbench_quotation_review',
 });
 try{
  // Keep the commercial schema before R6. Current order creation requires the PO-only migration.
  await h.db.query(await readFile(new URL('../../apps/api/migrations/0246_po_customer_delivery_date.sql',import.meta.url),'utf8'));
  const designer=h.f.people['sample-designer']!;
  const identity=new DigitalProductionIdentityService(h.db,true);
  const order=await identity.createOrder(designer,DigitalOrderCreateSchema.parse({
   customerCode:'PD',productGroup:'男装',designStyleNo:'TEST R6 staged '+key(),orderDate:beijingCalendarDate(new Date()),
   lines:[{color:'黑',customerDeliveryDate:minimumInitialCustomerDate(),sizes:[{size:'M',quantity:5}]}],
  }),key());
  const resource={kind:'order' as const,id:order.productionOrderId};
  const quotes=new DigitalQuotationService(h.db,true),rowId=key();
  const sheet=await quotes.save(designer,resource,{expectedVersion:0,document:{
   fabricType:'',productCategory:'上衣',monthSeries:'',date:null,currency:'人民币',freight:'',cm:'',salePrice:'',
   outsourcingScope:'',outsourcingUnitPrice:'',imageAttachmentIds:[],rows:[
    {rowId,section:'主料',category:'',name:'TEST 面料',specification:'',unit:'米',supplier:'',consumption:'',unitPrice:'10'},
   ],
  },assignments:[{rowId,technicalAssigneeId:null,priceAssigneeId:designer.actorId,priceRole:'sample_designer'}]},key());
  const tab=await h.open(designer.actorId,1165,{},'/ui/home');
  try{
   const base=`${h.base}/api/digital-production/orders/${resource.id}/quotation`;
   const preview=await tab.page.request.get(base+'/workbench-pricing');
   expect(preview.status(),await preview.text()).toBe(200);
   expect(await preview.json()).toMatchObject({confirmation:'awaiting_joint_release'});
   const blocked=await tab.page.request.put(base+'/workbench-pricing',{headers:{'idempotency-key':key()},
    data:{expectedVersion:sheet.version,input:{field:'customerUnitPrice',value:'12'}}});
   expect(blocked.status(),await blocked.text()).toBe(409);
   expect((await h.db.query('SELECT 1 FROM digital_quotation_pricing_drafts WHERE quote_id=$1',[sheet.quoteId])).rowCount).toBe(0);
  }finally{await tab.close();}
 }finally{await h.writeEvidence();await h.dispose();}
},100000);
