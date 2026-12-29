import {colorAssignment} from '../../apps/web/src/production-readiness-panel.js';
import {warehouseOriginalIssueFixture} from '../helpers/warehouse-original-issue-fixture.js';
import {configureTimelineAdoption} from '../../apps/api/src/production-platform/fixed-timeline-mode.js';
import PDFDocument from 'pdfkit';
import {selectReceiptImage,serveTestStyleUpload} from '../helpers/warehouse-receipt-file.js';
import {beforeAdvancePurchases,upgradeAdvancePurchases} from '../helpers/business-anchor-fixture.js';
import {numberedDevelopmentSheetFixture} from '../helpers/numbered-development-document-fixture.js';
import {chooseDevelopmentCreation} from "./development-creation-browser-steps.js";
import {mkdtemp,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';
import {beijingCalendarDate,DigitalOrderCreateSchema,InitialCustomerOrderDraftSchema} from '@dx-rework/contracts/digital-production';
import {initialInstruction} from '@dx-rework/contracts/production-instruction';
import {CreateSupplierSchema} from '@dx-rework/contracts';
import type {ProductionReadinessState} from '@dx-rework/contracts/production-readiness';
import {DigitalProductionIdentityService} from '../../apps/api/src/production-platform/identity-service.js';
import {DigitalDevelopmentService} from '../../apps/api/src/production-platform/development-service.js';
import {DigitalProductionTaskService} from '../../apps/api/src/production-platform/task-service.js';
import {ProductionReadinessService} from '../../apps/api/src/production-platform/production-readiness-service.js';
import {ProductionInstructionService} from '../../apps/api/src/production-platform/production-instruction-service.js';
import {ShipSampleService} from '../../apps/api/src/production-platform/ship-sample-service.js';
import {prepareRewashSettings} from '../helpers/order-time-rewash-fixture.js';
import {orderTimeCreated} from '../../apps/api/src/production-platform/order-time-created.js';
import {initialDevelopmentDocument} from '../../apps/web/src/digital-development-editing.js';
import {testExecutionConfig} from '../../scripts/test-execution-config.mjs';
import {supplychainSettingsBrowser} from '../acceptance/supplychain-settings-browser.js';

vi.setConfig({testTimeout:testExecutionConfig.correctnessTimeoutMs,hookTimeout:testExecutionConfig.correctnessTimeoutMs});
const url=process.env.ACCEPTANCE_CLOCK_TEST_DATABASE_URL??process.env.TEST_DATABASE_URL;
(url?describe:describe.skip)('preorder material investment on the original signed App',()=>{
 let h:Awaited<ReturnType<typeof supplychainSettingsBrowser>>;
 beforeAll(async()=>{h=await supplychainSettingsBrowser(url!,await mkdtemp(join(tmpdir(),'dx-preorder-investment-')),{fullApp:true,orderTimeFlow:true,orderTimeModel:true,merchandiserWorkbench:true});await prepareRewashSettings(h.f);});
 afterAll(async()=>{if(h){await h.writeEvidence();await h.dispose();}});
 it('saves the color assignment on an old order after its receiver has left',async()=>{
  const f=h.f,merch=f.people.merchandiser!,leader=f.people['production-management']!;
  const legacy=await h.dedicated('warehouse_receiver','TEST 历史收料人');
  const style='TEST-COLOR-'+randomUUID(),now=new Date();
  const order=await new DigitalProductionIdentityService(f.db,true).createOrder(f.people['sample-designer']!,DigitalOrderCreateSchema.parse({
   customerCode:'PD',productGroup:'男装',designStyleNo:style,orderDate:beijingCalendarDate(now),requiresColorMatching:true,
   primaryMerchandiserId:merch.actorId,productionPlanning:{craftSteps:[],preshrink:false},
   lines:[{formalPoNo:style,color:'黑',customerDeliveryDate:beijingCalendarDate(new Date(now.getTime()+180*86_400_000)),sizes:[{size:'M',quantity:1}]}],
  }),randomUUID());
  const target={kind:'order' as const,id:order.productionOrderId},service=new ProductionReadinessService(h.db);
  await service.assign(f.root,target,{expectedVersion:0,warehouseWorkerId:legacy.id,
   colorConfirmationWorkerId:null,colorConfirmationRole:null,reason:'TEST 历史收料人'},randomUUID());
  await f.access.revokeRole(h.admin,legacy.assignmentId,'TEST 历史仓管已调离');
  const tab=await h.open(leader.actorId,1165,{},'/ui/digital-production?materialOrder='+target.id);
  try{
   const {page}=tab;page.setDefaultTimeout(12000);
   await page.getByText('指定对色确认人',{exact:true}).click();
   expect(await page.getByLabel('本单收料仓管',{exact:true}).count()).toBe(0);
   await page.locator('select[aria-label="对色确认人"]').selectOption(merch.actorId);
   await page.getByLabel('其现有岗位').selectOption('order_merchandiser');
   await page.getByLabel('安排原因',{exact:true}).fill('TEST 正常安排对色');
   const [response]=await Promise.all([page.waitForResponse(r=>r.request().method()==='PUT'&&r.url().endsWith('/production-readiness/responsibility')),
    page.getByRole('button',{name:'保存人员安排',exact:true}).click()]);
   expect(response.status(),await response.text()).toBe(200);
   const payload=response.request().postDataJSON();
   expect(payload).toEqual(colorAssignment(1,merch.actorId,'order_merchandiser','TEST 正常安排对色'));
   expect(payload).not.toHaveProperty('warehouseWorkerId');
   const read=await service.read(merch,target);
   expect(read.responsibility).toMatchObject({version:2,warehouseWorkerId:null,colorConfirmationWorkerId:merch.actorId});
   expect(read.canRecord).toContain('color_confirmation');
  }finally{await tab.close();}
 });
 it('finds an assigned original order without a todo and returns to the same search and order',async()=>{
  const f=h.f,merch=f.people.merchandiser!,viewer=await h.dedicated('order_merchandiser','TEST unrelated workbench merchandiser');
  // This signed order runs on the live test clock, not a pinned historical scene.
  const now=new Date(),delivery=beijingCalendarDate(new Date(now.getTime()+180*86_400_000));
  const search='TEST-X6-FACT-ONLY-'+randomUUID(),designer=f.people['sample-designer']!;
  const order=await new DigitalProductionIdentityService(f.db,true).createOrder(designer,DigitalOrderCreateSchema.parse({
   customerCode:'PD',productGroup:'男装',designStyleNo:search,orderDate:beijingCalendarDate(now),requiresColorMatching:false,
   primaryMerchandiserId:merch.actorId,productionPlanning:{craftSteps:[],preshrink:false},
   lines:[{formalPoNo:search,color:'黑',customerDeliveryDate:delivery,sizes:[{size:'M',quantity:1}]}],
  }),randomUUID());
  const original={id:order.productionOrderId};
  await new ShipSampleService(f.db).record(merch,original.id,{occurredAt:new Date().toISOString(),trackingNumber:'TEST-X6-ORIGINAL',note:'TEST completes the native pending task before original order lookup'},randomUUID());
  const listPath='/api/todos/merchandiser/orders?'+new URLSearchParams({search,page:'1'});
  const tab=await h.open(merch.actorId,1165,{},'/ui/my-tasks');
  try{
   await tab.page.locator('nav[aria-label="主导航"]').getByRole('link',{name:'跟单工作区',exact:true}).click();
   await tab.page.getByRole('textbox',{name:'搜索订单ID、PO、客户或工厂',exact:true}).fill(search);
   await expect.poll(()=>new URL(tab.page.url()).searchParams.get('search')).toBe(search);
   const ordinary=await tab.context.request.get(h.base+'/api/todos/merchandiser/current?'+new URLSearchParams({search,state:'mine'}));
   expect(ordinary.status(),await ordinary.text()).toBe(200);
   expect(await ordinary.json()).toEqual({items:[],page:1,total:0});
   const emptyDirectory=tab.page.waitForResponse(response=>response.request().method()==='GET'&&new URL(response.url()).pathname==='/api/todos/merchandiser/orders');
   await tab.page.getByRole('button',{name:'查订单',exact:true}).click();
   const response=await emptyDirectory;expect(response.status(),await response.text()).toBe(200);
   expect(await response.json()).toMatchObject({page:1,total:1,items:[{id:original.id,styleNo:search,customer:order.customerCode,orderNumber:null}]});
   const row=tab.page.getByRole('region',{name:'可查看的订单',exact:true}).getByRole('row').filter({hasText:search});
   const documentRead=tab.page.waitForResponse(response=>response.request().method()==='GET'&&new URL(response.url()).pathname.endsWith(`/document-directory/order/${original.id}`));
   await row.getByRole('button',{name:'订单单据',exact:true}).click();
   const directory=await documentRead;expect(directory.status(),await directory.text()).toBe(200);
   const reader=tab.page.getByRole('dialog');await reader.getByRole('heading',{name:'订单单据',exact:true}).waitFor();
   await reader.press('Escape');await reader.waitFor({state:'hidden'});
   const open=row.getByRole('link',{name:'打开订单',exact:true});
   expect(new URL((await open.getAttribute('href'))!,tab.page.url()).searchParams.get('order')).toBe(original.id);
   await open.focus();await open.press('Enter');
   await tab.page.getByRole('heading',{name:search,exact:true}).waitFor();
   const originalRead=(document:'cost-handoff'|'instruction')=>tab.page.waitForResponse(response=>
    response.request().method()==='GET'&&new URL(response.url()).pathname===`/api/digital-production/orders/${original.id}/${document}`);
   const budgetRead=originalRead('cost-handoff');
   await tab.page.getByRole('link',{name:'核价与外发',exact:true}).click();
   const budget=await budgetRead;expect(budget.status(),await budget.text()).toBe(200);
   expect(await budget.json()).toMatchObject({productionOrderId:original.id,canSubmitSourcing:false});
   await tab.page.getByRole('region',{name:'核价与外发',exact:true}).waitFor();
   expect(await tab.page.getByRole('link',{name:'发起外发申请',exact:true}).count()).toBe(0);
   expect(await tab.page.getByRole('link',{name:'核实预算并进入外发申请',exact:true}).count()).toBe(0);
   await tab.page.getByRole('button',{name:'返回来源',exact:true}).click();
   await tab.page.getByRole('heading',{name:search,exact:true}).waitFor();
   const instructionRead=originalRead('instruction');
   await tab.page.getByRole('link',{name:'大货制单与客户交期',exact:true}).click();
   const instruction=await instructionRead;expect(instruction.status(),await instruction.text()).toBe(200);
   expect(await instruction.json()).toMatchObject({order:{productionOrderId:original.id,designStyleNo:search}});
   await tab.page.getByRole('heading',{name:'大货制单',exact:true}).waitFor();
   await tab.page.getByRole('button',{name:'返回来源',exact:true}).click();
   await tab.page.getByRole('heading',{name:search,exact:true}).waitFor();
   await tab.page.getByRole('button',{name:'返回',exact:true}).click();
   await open.waitFor();
   await expect.poll(()=>open.evaluate(element=>document.activeElement===element)).toBe(true);
   expect(new URL(tab.page.url()).searchParams.get('view')).toBe('orders');
   expect(new URL(tab.page.url()).searchParams.get('search')).toBe(search);
   const byId=tab.page.waitForResponse(reply=>{
    const url=new URL(reply.url());return reply.request().method()==='GET'&&url.pathname==='/api/todos/merchandiser/orders'&&url.searchParams.get('search')===original.id;
   });
   await tab.page.getByRole('textbox',{name:'搜索订单ID、PO、客户或工厂',exact:true}).fill(original.id);
   const matched=await byId;expect(matched.status(),await matched.text()).toBe(200);
   expect(await matched.json()).toMatchObject({page:1,total:1,items:[{id:original.id,styleNo:search}]});
   await row.waitFor();
  }finally{await tab.close();}
  const unrelated=await h.open(viewer.id,1165,{},'/ui/my-tasks');
  try{
   const reply=await unrelated.context.request.get(h.base+listPath);
   expect(reply.status(),await reply.text()).toBe(200);
   expect(await reply.json()).toEqual({items:[],page:1,total:0});
   const byId=await unrelated.context.request.get(h.base+'/api/todos/merchandiser/orders?'+new URLSearchParams({search:original.id,page:'1'}));
   expect(byId.status(),await byId.text()).toBe(200);
   expect(await byId.json()).toEqual({items:[],page:1,total:0});
   expect((await unrelated.context.request.get(`${h.base}/api/digital-production/orders/${original.id}`)).status()).toBe(404);
  }finally{await unrelated.close();}
 });
 it('lets the actual merchandiser enter from My Tasks, save real procurement and keep the draft unpublished and untimed',async()=>{
  const designer=h.f.people['sample-designer']!,merch=h.f.people.merchandiser!,style='TEST-PREORDER-'+randomUUID();
  // This browser creates through the ordinary signed route, without a selected
  // Acceptance clock. The corresponding My Tasks read must use the same scope.
  let initialPurchaseAt:string;
  const recordedDuring=(actual:string|null,start:number)=>{
   const time=Date.parse(actual??'');
   expect(time).toBeGreaterThanOrEqual(start);
   expect(time).toBeLessThanOrEqual(Date.now());
   return actual!;
  };
  const creation=await h.open(designer.actorId,1165,{},'/ui/digital-production?workspace=designer&section=create');
  let diagnosis:{sourceId:string;materialId:string};
  try{
   const page=creation.page;
   await page.getByRole('button',{name:'新建开发订单',exact:true}).click();
   await chooseDevelopmentCreation(page,'预下单');
   await page.getByRole('textbox',{name:'设计款号',exact:true}).fill(style);
   const fabric=page.locator('.development-material-inline-row').filter({has:page.getByRole('textbox',{name:/^主布(?: A)? 品名/})});
   await fabric.getByRole('combobox',{name:/面料类型/}).selectOption('梭织');
   await fabric.getByRole('textbox',{name:/ 品名/}).fill('TEST 预下单棉布');
   await fabric.getByRole('textbox',{name:/ 数量/}).fill('75');
   await fabric.getByRole('textbox',{name:/ 供应商/}).fill('TEST 供应商');
   const materialPrice=fabric.getByRole('textbox',{name:/ 单价（元\/米）/});
   expect(await materialPrice.inputValue()).toBe('');
   expect(await fabric.locator('[id$="-quantityUnit"]').textContent()).toBe('米');
   await materialPrice.fill('12.75');
   const total=fabric.locator('[data-material-total]');
   await total.filter({hasText:'956.3 元'}).waitFor();expect(await total.getAttribute('title')).toBe('956.25');
   for(const category of ['主布','配布']){
    const control=page.getByRole('button',{name:`＋ 添加${category}`,exact:true});
    expect(await control.evaluate(button=>button.closest('.dx-designer-astryx')!==null&&!button.classList.contains('dx-button'))).toBe(true);
    await control.focus();await control.press('Enter');
    const added=page.getByRole('textbox',{name:new RegExp(`^${category} 品名`)}).last();
    await expect.poll(()=>added.evaluate(input=>input===document.activeElement)).toBe(true);
    await page.locator('.development-material-inline-row').filter({has:page.getByRole('textbox',{name:new RegExp(`^${category} 品名`)})})
     .last().getByRole('button',{name:'删除',exact:true}).click();
    await page.getByRole('dialog').getByRole('button',{name:'确认',exact:true}).click();
   }
   expect(await page.getByLabel('PO 1 颜色',{exact:true}).count()).toBe(0);
   expect(await page.getByLabel('本轮打板数量',{exact:true}).count()).toBe(0);
   const saved=page.waitForResponse(r=>/\/sources\/[^/]+\/development$/.test(new URL(r.url()).pathname)&&r.request().method()==='PUT');
   await page.getByRole('button',{name:'保存预下单备料资料',exact:true}).click();
   const response=await saved;
   expect(response.status(),await response.text()).toBe(200);
   const draft=await response.json();
   expect(draft).toMatchObject({status:'draft',productionOrderId:null,publishedAt:null,document:{customerOrderDraft:{withOrder:true,stage:'preorder'}}});
   const material=draft.document.materials.find((row:{name:string})=>row.name==='TEST 预下单棉布');
   expect(material).toMatchObject({quantity:'75',quantityUnit:'米',supplier:'TEST 供应商',unitPrice:'12.75',pricingUnit:'米'});
   await page.getByRole('button',{name:'＋ 添加配布',exact:true}).click();
   const spareName=page.getByRole('textbox',{name:/^配布 品名/}).last();
   const unnamed=page.locator('.development-material-inline-row').filter({has:page.getByRole('textbox',{name:/^配布 品名/})}).last();
   const sparePrice=unnamed.getByRole('textbox',{name:/ 单价（元\/米）/});
   await sparePrice.fill('0');
   expect(await unnamed.getByText(/请先填写材料名称/).count()).toBe(0);
   const rejected=page.waitForResponse(r=>new URL(r.url()).pathname.endsWith(`/sources/${draft.sourceId}/development`)&&r.request().method()==='PUT');
   await page.getByRole('button',{name:'保存预下单备料资料',exact:true}).click();
   const rejection=await rejected;
   expect(rejection.status()).toBe(400);
   expect(await rejection.text()).toContain('请先填写材料名称');
   expect((await new DigitalDevelopmentService(h.db,true).read(designer,draft.sourceId)).version).toBe(draft.version);
   const validation=page.getByRole('dialog',{name:'保存预下单备料资料',exact:true});
   await validation.getByText(/请先填写材料名称/).waitFor();
   await validation.getByRole('button',{name:'关闭',exact:true}).click();
   await spareName.pressSequentially('TEST spare fabric');
   expect(await sparePrice.inputValue()).toBe('0');
   expect(await unnamed.locator('[id$="-quantityUnit"]').textContent()).toBe('米');
   await unnamed.getByRole('textbox',{name:'配布 规格',exact:true}).fill('TEST changed specification');
   expect(await sparePrice.inputValue()).toBe('');
   await unnamed.locator('[data-material-total]').filter({hasText:'待核'}).waitFor();
   await unnamed.getByRole('button',{name:'删除',exact:true}).click();
   await page.getByRole('dialog').getByRole('button',{name:'确认',exact:true}).click();
   await materialPrice.fill('13.25');
   const retrySave=page.waitForResponse(r=>new URL(r.url()).pathname.endsWith(`/sources/${draft.sourceId}/development`)&&r.request().method()==='PUT');
   await page.getByRole('button',{name:'保存预下单备料资料',exact:true}).click();
   const recovered=await retrySave;
   expect(recovered.status()).toBe(200);
   const resaved=await recovered.json();
   expect(resaved.version).toBe(draft.version+1);
   expect(resaved.document.materials.find((row:{materialId:string})=>row.materialId===material.materialId)).toMatchObject({unitPrice:'13.25',pricingUnit:'米'});
   await page.getByText('预下单草稿 · 可继续补充资料',{exact:true}).waitFor();
   const disclosure=page.locator('.preparation-readiness > details > summary').filter({hasText:'产前物料办理'});
   await disclosure.waitFor();
   if(!await disclosure.evaluate(summary=>Boolean(summary.closest('details')?.open)))await disclosure.click();
   diagnosis={sourceId:draft.sourceId,materialId:material.materialId};
   const handover=page.getByRole('group',{name:/设计交资料/});
   await handover.waitFor();
   expect(await handover.getByLabel('实际发生时间（北京时间）').count()).toBe(0);
   const recipient=handover.getByRole('button',{name:/^接收订单跟单(?:\s|$)/});
   await recipient.click();
   const recipientName=(await page.evaluate(async id=>{
    const response=await fetch('/api/digital-production/access/candidates');
    if(!response.ok)throw Error('Could not read handover recipient');
    return (await response.json()).find((person:{id:string})=>person.id===id)?.displayName;
   },merch.actorId)) as string;
   expect(recipientName).toBeTruthy();
   await page.getByRole('option',{name:recipientName,exact:true}).click();
   await handover.getByLabel('本次情况 / 订正原因').fill('TEST 真预下单有效交接');
   const receipt=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname.endsWith('/production-readiness/materials'));
   const handoverStart=Date.now();
   await handover.getByRole('button',{name:'提交备料交接',exact:true}).click();
   const result=await receipt;
   expect(result.status(),await result.text()).toBe(200);
   expect(result.request().postDataJSON()).not.toHaveProperty('occurredAt');
   const submitted=await result.json() as ProductionReadinessState;
   recordedDuring(submitted.facts.find(f=>f.kind==='design_handover')!.occurredAt,handoverStart);
   expect(submitted).toMatchObject({orderId:null,sourceIsPreorderDraft:true,facts:expect.arrayContaining([expect.objectContaining({
    kind:'design_handover',state:'ready',recipientId:merch.actorId,recordedBy:designer.actorId,sourceDocumentVersion:resaved.version,
   })])});
   await page.getByText('已保存原业务记录',{exact:true}).waitFor();
   expect(await orderTimeCreated(h.db,{kind:'source',id:diagnosis.sourceId})).toBeNull();
  }catch(error){await writeFile(join(h.evidence,'legacy-preorder-create-failure.txt'),await creation.page.locator('body').innerText());throw error;}
  finally{await creation.context.close();}
  const newPath=`/ui/digital-production?workspace=merchandiser&kind=preparation&search=${encodeURIComponent(style)}`;
  const work=await h.open(merch.actorId,1165,{},newPath);
  try{
   const queue=work.page.getByRole('region',{name:'待我办理',exact:true}),row=queue.getByRole('row').filter({hasText:style});
   const original=row.getByRole('button',{name:'办理本单投面辅料',exact:true});
   await original.click();
   await work.page.getByRole('region',{name:'本单摘要',exact:true}).getByText(style,{exact:false}).waitFor();
   const panel=work.page.getByRole('region',{name:'本单投面辅料',exact:true});
   const form=panel.getByRole('group',{name:'投面辅料',exact:true});await form.waitFor();
   expect(new URL(work.page.url()).searchParams.get('workspace')).toBe('merchandiser');
   expect(await panel.getByText('指定对色确认人',{exact:true}).count()).toBe(0);
   await form.getByRole('combobox',{name:/^办理状态/}).selectOption('partial');
   await form.getByLabel('本次交接物料').selectOption(diagnosis.materialId);
   expect(await form.getByLabel('实际发生时间（北京时间）').count()).toBe(0);
   await form.getByLabel('实际数量').fill('25');
   await form.getByLabel('单位',{exact:true}).fill('米');
   await form.getByLabel('本次情况 / 订正原因').fill('TEST 本单实际部分投出25米');
   await panel.getByRole('button',{name:'返回跟单列表',exact:true}).click();
   await work.page.getByRole('dialog').getByRole('button',{name:'取消',exact:true}).click();
   expect(await form.getByLabel('实际数量').inputValue()).toBe('25');
   const saved=work.page.waitForResponse(response=>response.request().method()==='POST'&&
    new URL(response.url()).pathname.endsWith(`/sources/${diagnosis.sourceId}/production-readiness/materials`));
   const purchaseStart=Date.now();
   await form.getByRole('button',{name:'保存本项记录',exact:true}).click();
   const response=await saved;
   expect(response.status(),await response.text()).toBe(200);
   expect(response.request().postDataJSON()).not.toHaveProperty('occurredAt');
   const partial=await response.json() as ProductionReadinessState;
   initialPurchaseAt=recordedDuring(partial.facts.find(f=>f.kind==='material_investment')!.occurredAt,purchaseStart);
   expect(partial).toMatchObject({sourceIsPreorderDraft:true,orderId:null,facts:expect.arrayContaining([
    expect.objectContaining({kind:'material_investment',state:'partial',version:1,recordedBy:merch.actorId,
     quantities:[expect.objectContaining({materialId:diagnosis.materialId,quantity:25,unit:'米'})]})
   ])});
   await panel.getByText('已保存原业务记录',{exact:true}).waitFor();
   await panel.getByRole('button',{name:'返回跟单列表',exact:true}).click();await original.waitFor();
   expect(new URL(work.page.url()).searchParams.get('search')).toBe(style);
  }finally{await work.close();}
  const tab=await h.open(merch.actorId,1165,{},'/ui/my-tasks?q='+encodeURIComponent(style));
  try{
   const page=tab.page,task=page.locator('a.my-todo-row').filter({hasText:'投面辅料'});
   await task.waitFor();
   expect(await task.count()).toBe(1);
   const acknowledged=page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname.endsWith('/read')&&response.ok());
   await task.click();
   await page.waitForURL(address=>address.searchParams.get('materialSource')===diagnosis.sourceId);
   const form=page.getByRole('group',{name:'投面辅料',exact:true});await form.waitFor();await acknowledged;
   expect(await form.getByLabel('实际数量').inputValue()).toBe('');
   await form.getByLabel('本次修改的物料明细').selectOption('0');
   expect(await form.getByLabel('实际数量').inputValue()).toBe('25');
   await form.getByRole('combobox',{name:/^办理状态/}).selectOption('ready');
   await form.getByLabel('本次交接物料').selectOption(diagnosis.materialId);
   expect(await form.getByLabel('实际发生时间（北京时间）').count()).toBe(0);
   await form.getByLabel('实际数量').fill('75');
   await form.getByLabel('单位',{exact:true}).fill('米');
   await form.getByLabel('本次情况 / 订正原因').fill('TEST 跟单在原面板实际投出75米');
   const receipt=page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname.endsWith('/production-readiness/materials'));
   await form.getByRole('button',{name:'保存本项记录',exact:true}).click();
   const response=await receipt;expect(response.status()).toBe(200);
   expect(response.request().postDataJSON()).not.toHaveProperty('occurredAt');
   expect(await response.json()).toMatchObject({sourceIsPreorderDraft:true,orderId:null,facts:expect.arrayContaining([
    expect.objectContaining({kind:'material_investment',state:'ready',version:2,recordedBy:merch.actorId,occurredAt:initialPurchaseAt,
     quantities:[expect.objectContaining({materialId:diagnosis.materialId,quantity:75,unit:'米'})]})
   ])});
   await page.getByText('已保存原业务记录',{exact:true}).waitFor();
   await page.screenshot({path:join(h.evidence,'actual-preorder-procurement-1165.png')});
   await page.getByRole('button',{name:'返回来源',exact:true}).click();
   await page.waitForURL(url=>url.pathname.endsWith('/ui/my-tasks')&&url.searchParams.get('q')===style);
   await expect.poll(()=>page.locator('a.my-todo-row').filter({hasText:'投面辅料'}).count()).toBe(0);
   expect(await orderTimeCreated(h.db,{kind:'source',id:diagnosis.sourceId})).toBeNull();
   expect((await h.db.query('SELECT 1 FROM digital_production_orders WHERE source_id=$1',[diagnosis.sourceId])).rowCount).toBe(0);
   await page.goto(h.base+newPath);
   await page.getByText('没有符合条件的事项。',{exact:true}).waitFor();
  }finally{await tab.context.close();}
 });
 it('converts the original preorder in the wizard and keeps its handover, procurement, attachments and time',async()=>{
  const {root}=h.f, designer=h.f.people['sample-designer']!,merch=h.f.people.merchandiser!;
  const style='TEST-V7-CONVERT-'+randomUUID(),at='2026-11-19T04:00:00.000Z',scene=await h.f.scene(at);
  const identity=new DigitalProductionIdentityService(h.db,true),forms=new DigitalDevelopmentService(h.db,true,h.patternOrders);
  const readiness=new ProductionReadinessService(h.db),requests=h.orderTimeRequests!;
  const picture=await h.f.image(designer);
  const original=await h.f.runtime.run(scene,designer,async()=>{
   const {sourceId}=await identity.createSource(designer,{developmentType:'头版',designStyleNo:style,temporaryStyleNo:null,customerCode:'PD'},randomUUID(),true);
   const resource={kind:'source' as const,id:sourceId},draft=initialDevelopmentDocument();
   const fabric={...draft.materials[0]!,fabricType:'梭织' as const,name:'TEST转换面料',quantity:'75米',supplier:'TEST 布行',specification:'原规格'};
   const category=(await h.db.query("SELECT price_id FROM pattern_room_prices WHERE kind='category' AND enabled ORDER BY price_id LIMIT 1")).rows[0]!;
   await forms.save(designer,sourceId,{expectedVersion:0,document:{
    ...draft,quantity:1,files:[{attachmentId:picture,kind:'款图'}],materials:[fabric],patternCategoryId:category.price_id,
    productionPlanning:{craftSteps:[],preshrink:false},customerOrderDraft:{
     withOrder:true,stage:'preorder',wizardStep:1,order:InitialCustomerOrderDraftSchema.parse({
      customerCode:'PD',productGroup:'男装',designStyleNo:style,temporaryStyleNo:null,primaryMerchandiserId:merch.actorId,
      orderDate:'2026-11-19',contractDeliveryDate:null,requiresColorMatching:false,salesYear:2027,salesSeries:'P03',
      lines:[{formalPoNo:style+'-PO',color:'黑',deliveryDate:null,customerDeliveryDate:'2027-04-30',sizes:[{size:'M',quantity:'2'}]}],
     }),
    },
   }},randomUUID());
   const state=await readiness.record(designer,resource,{kind:'design_handover',scopeRef:'whole',expectedVersion:0,state:'ready',
    occurredAt:at,note:'TEST 预下单原交接',quantities:[],evidenceIds:[],sourceDocumentVersion:1,recipientId:merch.actorId},randomUUID());
   const handover=state.facts.find(fact=>fact.kind==='design_handover')!;
   return {sourceId,resource,fabric,handover};
  });
  const purchase=await h.f.runtime.run(scene,merch,async()=>{
   const state=await readiness.record(merch,original.resource,{kind:'material_investment',scopeRef:'whole',expectedVersion:0,state:'partial',
    occurredAt:at,note:'TEST 原记录先投一段',quantities:[{lineId:null,materialId:original.fabric.materialId,name:original.fabric.name,quantity:20,unit:'米'}],
    evidenceIds:[],sourceDocumentVersion:null,recipientId:null},randomUUID());
   return state.facts.find(fact=>fact.kind==='material_investment')!;
  });
  h.setCollectionScene(scene);
  await h.f.advance(scene,'2026-11-20T04:00:00.000Z');
  const matchingPo=style+'-PO';
  const assigned=await h.open(merch.actorId,1165,{},'/ui/digital-production?workspace=merchandiser');
  try{
   const search=assigned.page.getByRole('textbox',{name:'搜索订单ID、PO、客户或工厂',exact:true});
   for(const term of [matchingPo,'PD']){
    const response=assigned.page.waitForResponse(reply=>{const url=new URL(reply.url());return url.pathname==='/api/todos/merchandiser/current'&&url.searchParams.get('search')===term;});
    await search.fill(term);
    const result=await response;expect(result.status(),await result.text()).toBe(200);
    expect((await result.json()).items).toEqual(expect.arrayContaining([expect.objectContaining({itemId:original.handover.recordId,
     customer:'PD',poNumbers:[matchingPo],dueAt:null,route:{routeName:'digital_source_material_investment',entityId:original.sourceId,todoId:original.handover.recordId}})]));
    await assigned.page.getByRole('row').filter({hasText:matchingPo}).getByRole('button',{name:'办理本单投面辅料',exact:true}).waitFor();
   }
  }finally{await assigned.close();}
  const unrelated=await h.dedicated('order_merchandiser','TEST another preorder merchandiser');
  const other=await h.open(unrelated.id,1165,{},'/ui/my-tasks');
  try{
   const result=await other.context.request.get(h.base+'/api/todos/merchandiser/current?'+new URLSearchParams({search:matchingPo,page:'1'}));
   expect(result.status(),await result.text()).toBe(200);expect(await result.json()).toEqual({page:1,items:[],total:0});
  }finally{await other.close();}
  const tab=await h.open(designer.actorId,1165,{},'/ui/digital-production?workspace=designer&section=create');
  try{
   const page=tab.page,base='/api/digital-production/sources/'+original.sourceId;
   // The original test preorder stays out of both draft counts. Its signed
   // native source link still reaches the same procurement/formalization path.
   await page.getByRole('textbox',{name:'搜索草稿款号',exact:true}).fill(style);
   await page.getByRole('tab',{name:'草稿箱（0）',exact:true}).waitFor();
   await page.getByRole('tab',{name:'待审批-未发布（0）',exact:true}).click();
   await page.getByText('暂无待审批的未发布草稿',{exact:true}).waitFor();
   expect(await page.getByRole('tabpanel').getByText(style,{exact:true}).count()).toBe(0);
   expect(h.requests.filter(row=>row.session===tab.session&&row.method==='DELETE')).toEqual([]);
   await page.goto(h.base+'/ui/digital-production?workspace=designer&section=workspace&development='+original.sourceId);
   expect(new URL(page.url()).searchParams.get('development')).toBe(original.sourceId);
   await page.getByRole('button',{name:'客户确认下单',exact:true}).click();
   await page.getByRole('button',{name:'确认',exact:true}).click();
   expect(await page.getByLabel('设计款号',{exact:true}).inputValue()).toBe(style);
   const chapters=page.getByRole('navigation',{name:'单据章节',exact:true});
   await chapters.getByRole('button',{name:'面辅料',exact:true}).click();
   expect(await page.locator('#development-'+original.fabric.materialId+'-name').inputValue()).toBe(original.fabric.name);
   await page.getByRole('combobox',{name:/^衣类/}).click();
   await page.getByRole('option',{name:'上装',exact:true}).click();
   const garment=page.getByRole('alertdialog',{name:'更正衣类'});
   await garment.getByRole('button',{name:'确认更正',exact:true}).click();
   await garment.waitFor({state:'hidden'});
   await page.getByRole('button',{name:'下一步',exact:true}).click();
   await chapters.getByRole('button',{name:'打板信息',exact:true}).click();
   await page.getByRole('button',{name:'下一步',exact:true}).click();
   expect(await page.getByLabel('PO 1 颜色',{exact:true}).inputValue()).toBe('黑');
   const intermediate=page.waitForResponse(r=>r.request().method()==='PUT'&&new URL(r.url()).pathname===base+'/development');
   await page.getByRole('button',{name:'保存开发资料草稿',exact:true}).click();
   const save=await intermediate;expect(save.status(),await save.text()).toBe(200);
   expect(await save.json()).toMatchObject({sourceId:original.sourceId,document:{customerOrderDraft:{stage:'preorder',wizardConfirmPreorder:true,wizardStep:3}}});
   for(const bucket of ['drafts','followup'] as const){
    const drafts=await tab.context.request.get(h.base+'/api/digital-production/sources/drafts?'+new URLSearchParams({search:style,bucket}));
    expect(drafts.status(),await drafts.text()).toBe(200);
    expect(await drafts.json()).toMatchObject({items:[],total:0});
   }
   const before=await h.f.runtime.run(scene,merch,()=>readiness.read(merch,original.resource));
   expect(before.facts).toEqual(expect.arrayContaining([expect.objectContaining({recordId:purchase.recordId,occurredAt:at})]));
   expect(await orderTimeCreated(h.db,original.resource)).toBeNull();
   await page.reload();
   await page.getByRole('heading',{name:'客户与交货',exact:true}).waitFor();
   expect(await page.getByLabel('PO 1 颜色',{exact:true}).inputValue()).toBe('黑');
   // The resumed document retains the category, not a browser-local price
   // receipt. Open the original chapter and wait for its current quote.
   await page.getByRole('button',{name:'上一步',exact:true}).click();
   await page.getByLabel('建单步骤').getByRole('heading',{name:'开发需求',exact:true}).waitFor();
   await chapters.getByRole('button',{name:'打板信息',exact:true}).click();
   await page.locator('#development-pattern-preparation').getByText(/^执行单价：.*元/).waitFor();
   await page.getByRole('button',{name:'下一步',exact:true}).click();
   const checkFor=(kind:'development_publish'|'confirm_order')=>page.waitForResponse(r=>
    r.request().method()==='POST'&&new URL(r.url()).pathname.endsWith('/order-time/check')&&
    r.request().postDataJSON()?.operation?.kind===kind);
   const publishCheck=checkFor('development_publish'),confirmCheck=checkFor('confirm_order');
   const directConfirm=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname===base+'/confirm').catch(()=>null);
   await page.getByRole('button',{name:'提交并确认订单',exact:true}).click();
   const check=await publishCheck;expect(check.status(),await check.text()).toBe(200);
   const publishOutcome=await check.json();
   expect(publishOutcome.feasibility,publishOutcome.coverage.join('；')).toBe('sufficient');
   const confirmation=await confirmCheck;expect(confirmation.status(),await confirmation.text()).toBe(200);
   const outcome=await confirmation.json();
   if(outcome.feasibility==='insufficient'){
    await page.getByLabel('本单时效申请说明').fill('TEST 用原预下单继续正式确认');
    const receipt=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname.endsWith('/order-time/requests'));
    await page.getByRole('button',{name:'提交时效调整申请',exact:true}).click();
    const requested=await receipt;expect(requested.status(),await requested.text()).toBe(200);
    const {requestId}=await requested.json();
    await h.f.runtime.run(scene,root,async()=>{
     const pending=await requests.read(root,requestId);
     expect(pending.operation.kind).toBe('confirm_order');
     const applied=await requests.apply(root,requestId,{expectedVersion:pending.version,fingerprint:pending.check.fingerprint,overrides:{},acceptLate:true},randomUUID());
     expect(applied.state).toBe('applied');
    });
   }else{
    expect(['sufficient','not_applicable'],outcome.coverage.join('；')).toContain(outcome.feasibility);
    const confirmed=await directConfirm;
    if(!confirmed)throw Error('Missing native formal confirmation response after successful time check');
    expect(confirmed.status(),await confirmed.text()).toBe(200);
   }
   const formal=()=>h.db.query<{production_order_id:string}>('SELECT production_order_id FROM digital_production_orders WHERE source_id=$1',[original.sourceId]);
   await expect.poll(async()=>(await formal()).rowCount).toBe(1);
   const orderId=(await formal()).rows[0]!.production_order_id;
   const state=await h.f.runtime.run(scene,merch,()=>readiness.read(merch,{kind:'order',id:orderId}));
   expect(state.facts).toEqual(expect.arrayContaining([
    expect.objectContaining({recordId:original.handover.recordId,version:original.handover.version,occurredAt:at}),
    expect.objectContaining({recordId:purchase.recordId,version:purchase.version,occurredAt:at,quantities:purchase.quantities}),
   ]));
   const sheet=await h.f.runtime.run(scene,designer,()=>forms.read(designer,original.sourceId));
   expect(sheet.document?.files).toEqual([{attachmentId:picture,kind:'款图'}]);
   expect(h.requests.filter(request=>request.session===tab.session&&request.method==='POST'&&request.path==='/api/digital-production/sources/drafts')).toEqual([]);
   expect((await formal()).rowCount).toBe(1);
  }catch(error){await writeFile(join(h.evidence,'legacy-preorder-conversion-failure.txt'),await tab.page.locator('body').innerText());throw error;}
  finally{try{await tab.close();}finally{h.setCollectionScene(undefined);}}
 });
 it('keeps the original legacy purchase clock for a corrected row and starts a new clock for another purchase',async()=>{
  const f=h.f,merch=f.people.merchandiser!;
  const style='TEST-LEGACY-PURCHASE-'+randomUUID(),now=new Date();
  const order=await new DigitalProductionIdentityService(f.db,true).createOrder(f.people['sample-designer']!,DigitalOrderCreateSchema.parse({
   customerCode:'PD',productGroup:'男装',designStyleNo:style,orderDate:beijingCalendarDate(now),requiresColorMatching:false,
   primaryMerchandiserId:merch.actorId,productionPlanning:{craftSteps:[],preshrink:false},
   lines:[{formalPoNo:style,color:'黑',customerDeliveryDate:beijingCalendarDate(new Date(now.getTime()+180*86_400_000)),sizes:[{size:'M',quantity:1}]}],
  }),randomUUID());
  const target={kind:'order' as const,id:order.productionOrderId},service=new ProductionReadinessService(h.db);
  await service.record(f.root,target,{kind:'design_handover',scopeRef:'whole',expectedVersion:0,state:'ready',
   note:'TEST 原无制单明细交接',quantities:[],evidenceIds:[],sourceDocumentVersion:null,recipientId:merch.actorId},randomUUID());
  const tab=await h.open(merch.actorId,1165,{},'/ui/digital-production?materialOrder='+target.id+'&materialKind=material_investment');
  try{
   const {page}=tab;page.setDefaultTimeout(10000);
   const form=page.getByRole('group',{name:'投面辅料',exact:true});
   const submit=async(name:string,quantity:string,note:string)=>{
    await form.getByLabel('办理状态').selectOption('ready');
    await form.getByLabel('物料名称').fill(name);
    await form.getByLabel('实际数量').fill(quantity);
    await form.getByLabel('单位',{exact:true}).fill('米');
    await form.getByLabel('本次情况 / 订正原因').fill(note);
    const [res]=await Promise.all([page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/production-readiness/materials')),
     form.getByRole('button',{name:'保存本项记录',exact:true}).click()]);
    expect(res.status(),await res.text()).toBe(200);
    expect(res.request().postDataJSON()).not.toHaveProperty('occurredAt');
    await page.getByText('已保存原业务记录',{exact:true}).waitFor();
    const fact=(await service.read(merch,target)).facts.find(x=>x.kind==='material_investment')!;
    expect(fact.investmentScopeBasis).toBeUndefined();
    return fact;
   };
   const first=await submit('TEST 原布','10','TEST 旧单实际投料');
   expect(first.occurredAt).toBeTruthy();
   const picker=form.getByLabel('本次修改的物料明细');
   await picker.selectOption('0');
   const note=await submit('TEST 原布','10','TEST 仅订正说明');
   expect(note.occurredAt).toBe(first.occurredAt);
   await picker.selectOption('0');
   const corrected=await submit('TEST 原布','11','TEST 订正错记数量');
   expect(corrected).toMatchObject({occurredAt:first.occurredAt,quantities:[{quantity:11}]});
   await picker.selectOption('0');
   const other=await submit('TEST 改用其他布','11','TEST 改为另一物料');
   expect(Date.parse(other.occurredAt!)).toBeGreaterThan(Date.parse(first.occurredAt!));
   const events=await h.db.query("SELECT occurred_at FROM digital_series_source_events WHERE production_order_id=$1 AND node_key='material_investment' AND source_record_id=$2 ORDER BY source_version",[target.id,first.recordId]);
   expect(events.rows.map(row=>new Date(row.occurred_at).toISOString())).toEqual([first.occurredAt,first.occurredAt,first.occurredAt,other.occurredAt]);
  }finally{await tab.context.close();}
 });
 it('renews an instruction-backed handover from the original signed panel after linking a historical source',async()=>{
  const {root}=h.f,designer=h.f.people['sample-designer']!,merch=h.f.people.merchandiser!,style='TEST-ORDER-HANDOVER-'+randomUUID();
  const at='2026-11-19T04:00:00.000Z',renewedAt='2026-11-19T05:00:00.000Z',scene=await h.f.scene(at),requests=h.orderTimeRequests!;
  const input=DigitalOrderCreateSchema.parse({customerCode:'PD',productGroup:'男装',designStyleNo:style,orderDate:'2026-11-19',
   requiresColorMatching:false,salesYear:2027,salesSeries:'P03',primaryMerchandiserId:merch.actorId,
   lines:[{formalPoNo:style+'-PO',color:'黑',customerDeliveryDate:'2027-04-30',sizes:[{size:'M',quantity:2}]}]});
  const operation={kind:'direct_order' as const,input,route:{craftSteps:[],preshrink:false}};
  const request=await h.f.runtime.run(scene,designer,async()=>{
   const check=await requests.check(designer,operation);
   return requests.submit(designer,{operation,fingerprint:check.fingerprint,reason:'TEST 原入口建立直接正式单'},randomUUID());
  });
  const orderId=await h.f.runtime.run(scene,root,async()=>{
   const pending=await requests.read(root,request.requestId);
   const result=await requests.apply(root,request.requestId,{expectedVersion:pending.version,fingerprint:pending.check.fingerprint,overrides:{},acceptLate:true},randomUUID());
   expect(result.state).toBe('applied');return result.result!.orderId!;
  });
  const resource={kind:'order' as const,id:orderId},readiness=new ProductionReadinessService(h.db),instruction=new ProductionInstructionService(h.db,true);
  const fabricId=randomUUID(),revisedFabricId=randomUUID(),secondFabricId=randomUUID();
  const document={...initialInstruction(),secondaryCraft:'无' as const,preshrink:'无需预缩' as const,
   fabrics:[{id:fabricId,name:'TEST 原制单面料',part:'本身',colors:{},remarks:''}]};
  const save=async(value:typeof document)=>h.f.runtime.run(scene,root,async()=>{
   const current=await instruction.read(merch,orderId);
   return (await instruction.save(root,orderId,{expectedVersion:current.version,orderVersion:current.currentOrderVersion,document:value},randomUUID())).version;
  });
  const originalVersion=await save(document);
  const original=await h.f.runtime.run(scene,root,async()=>{
   const attachmentId=await h.f.image(root);
   const order=await readiness.record(root,resource,{kind:'design_handover',scopeRef:'whole',state:'ready',expectedVersion:0,
    occurredAt:at,note:'TEST 原正式制单交接',quantities:[],evidenceIds:[attachmentId],sourceDocumentVersion:null,
    orderInstructionVersion:originalVersion,recipientId:merch.actorId},randomUUID());
   const fact=order.facts.find(row=>row.kind==='design_handover')!;
   expect(fact.investmentScopeBasis?.materialIds).toEqual([fabricId]);
   const identity=new DigitalProductionIdentityService(h.db,true),forms=new DigitalDevelopmentService(h.db,true,h.patternOrders);
   const owner=(await identity.read(root,orderId)).createdBy===designer.actorId?designer:root;
   const {sourceId}=await identity.createSource(owner,{developmentType:'头版',designStyleNo:style,temporaryStyleNo:null,customerCode:'PD'},randomUUID(),true);
   const price=(await h.db.query("SELECT price_id,version FROM pattern_room_prices WHERE kind='category' AND enabled ORDER BY price_id LIMIT 1")).rows[0]!;
   const source=await forms.save(owner,sourceId,{expectedVersion:0,document:{...initialDevelopmentDocument(),quantity:1,
    files:[{attachmentId:await h.f.image(owner),kind:'款图'}],patternCategoryId:price.price_id}},randomUUID());
   await forms.publish(root,sourceId,source.version,randomUUID(),{categoryId:price.price_id,priceVersion:price.version});
   expect((await identity.attachSource(root,orderId,sourceId,randomUUID())).sourceId).toBe(sourceId);
   return {fact,sourceId,attachmentId};
  });
  const latest=await save({...document,fabrics:[{...document.fabrics[0]!,id:revisedFabricId,name:'TEST 新制单面料 A'},
   {...document.fabrics[0]!,id:secondFabricId,name:'TEST 新制单面料 B'}]});
  await h.f.advance(scene,renewedAt);
  h.setCollectionScene(scene);
  const path='/ui/digital-production?materialOrder='+orderId;
  const rootTab=await h.open(root.actorId,1165,{},path+'&materialKind=design_handover');
  try{
   const page=rootTab.page,handover=page.locator('[data-preparation-kind="design_handover"]');
   await handover.getByText('凭证已失效',{exact:false}).waitFor();
   await handover.getByRole('button',{name:'追加订正',exact:true}).click();
   const form=page.getByRole('group',{name:/设计交资料/});
   await form.waitFor();
   expect.soft(await form.locator('legend').textContent()).toContain('本单制单资料第'+latest+'版');
   expect(await form.getByLabel('实际发生时间（北京时间）').count()).toBe(0);
   await form.getByLabel('本次情况 / 订正原因').fill('TEST 在原面板改交新版制单');
   const receipt=page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname.endsWith('/production-readiness/materials'));
   await form.getByRole('button',{name:'保存本项记录',exact:true}).click();
   const response=await receipt;
   expect(response.request().postDataJSON()).not.toHaveProperty('occurredAt');
   expect(response.request().postDataJSON()).toMatchObject({expectedVersion:1,sourceDocumentVersion:null,orderInstructionVersion:latest});
   const saved=await response.json();
   expect(response.status(),saved.error?.message).toBe(200);
   expect(saved).toMatchObject({sourceId:original.sourceId,orderId,orderInstructionVersion:latest});
   expect((saved as ProductionReadinessState).facts.find(row=>row.kind==='design_handover')).toMatchObject({
    recordId:original.fact.recordId,version:2,valid:true,resource,sourceDocumentVersion:null,occurredAt:renewedAt,
    investmentScopeBasis:{orderInstructionVersion:latest,materialIds:[revisedFabricId,secondFabricId].sort()},
   });
   expect((saved as ProductionReadinessState).history.find(row=>row.recordId===original.fact.recordId&&row.version===1))
    .toMatchObject({occurredAt:at,evidenceIds:[original.attachmentId],orderInstructionVersion:originalVersion});
   await page.getByText('已保存原业务记录',{exact:true}).waitFor();
   const reloaded=page.waitForResponse(r=>r.request().method()==='GET'&&new URL(r.url()).pathname.endsWith('/orders/'+orderId+'/production-readiness'));
   await page.reload();
   const result=await reloaded;
   expect(result.status()).toBe(200);
   expect(await result.json()).toMatchObject({orderId,sourceId:original.sourceId,orderInstructionVersion:latest});
   const summary=page.locator('.preparation-readiness > details > summary');
   await summary.waitFor();
   if(!await summary.evaluate(element=>element.parentElement?.hasAttribute('open')))await summary.click();
   await handover.getByRole('button',{name:'追加订正',exact:true}).click();
   expect(await form.locator('legend').textContent()).toContain('本单制单资料第'+latest+'版');
  }finally{await rootTab.context.close();}
  const sourceTab=await h.open(root.actorId,1165,{},'/ui/digital-production?materialSource='+original.sourceId+'&materialKind=design_handover');
  try{
   const page=sourceTab.page,readinessPath=h.base+'/api/digital-production/sources/'+original.sourceId+'/production-readiness';
   const response=await page.request.get(readinessPath);
   expect(response.status()).toBe(200);
   const source=await response.json() as ProductionReadinessState;
   expect(source.orderInstructionVersion).toBeUndefined();
   expect(source.canRecord).not.toContain('design_handover');
   expect(source.facts.find(row=>row.kind==='design_handover')).toMatchObject({recordId:original.fact.recordId,version:2,resource});
   const handover=page.locator('[data-preparation-kind="design_handover"]');
   await handover.waitFor();
   expect(await handover.getByRole('button',{name:'追加订正',exact:true}).count()).toBe(0);
   const rejected=await page.request.post(readinessPath+'/materials',{
    headers:{'idempotency-key':randomUUID()},
    data:{kind:'design_handover',scopeRef:'whole',state:'ready',expectedVersion:2,occurredAt:renewedAt,
     note:'TEST 开发来源不能续接原正式制单',recipientId:merch.actorId,orderInstructionVersion:latest},
   });
   expect(rejected.status()).toBe(403);
  }finally{await sourceTab.context.close();}
  await h.f.advance(scene,'2026-11-19T05:02:00.000Z');
  const merchTab=await h.open(merch.actorId,1165,{},path+'&materialKind=material_investment');
  try{
   const page=merchTab.page,form=page.getByRole('group',{name:'投面辅料',exact:true});
   const selection=form.getByLabel('本次交接物料');
   const submit=async(materialId:string,note:string,quantity:string,unit='米')=>{
    await selection.selectOption(materialId);
    await form.getByLabel('办理状态').selectOption('ready');
    expect(await form.getByLabel('实际发生时间（北京时间）').count()).toBe(0);
    await form.getByLabel('实际数量').fill(quantity);
    await form.getByLabel('单位',{exact:true}).fill(unit);
    await form.getByLabel('本次情况 / 订正原因').fill(note);
    const receipt=page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname.endsWith('/production-readiness/materials'));
    await form.getByRole('button',{name:'保存本项记录',exact:true}).click();
    const response=await receipt,saved=await response.json();
    expect(response.status(),saved.error?.message).toBe(200);
    await page.getByText('已保存原业务记录',{exact:true}).waitFor();
    const request=response.request().postDataJSON();
    expect(request).not.toHaveProperty('occurredAt');
    return {saved:saved as ProductionReadinessState,request};
   };
   const first=await submit(revisedFabricId,'TEST 跟单初次录入 A','20');
   expect(await selection.locator('option[value="'+fabricId+'"]').count()).toBe(0);
   const originalInvestment=first.saved.facts.find(row=>row.kind==='material_investment')!;
   expect(originalInvestment).toMatchObject({version:1,state:'partial',occurredAt:'2026-11-19T05:02:00.000Z',recordedBy:merch.actorId,quantities:[{materialId:revisedFabricId,quantity:20}]});
   const rowPicker=form.getByLabel('本次修改的物料明细');
   await rowPicker.selectOption('0');
   await h.f.advance(scene,'2026-11-19T05:03:00.000Z');
   const corrected=await submit(secondFabricId,'TEST 原 A 误记，订正为 B','12');
   expect(corrected.request).toMatchObject({expectedVersion:1,investmentQuantityCorrection:{index:0,previous:{materialId:revisedFabricId}}});
   const replacement=corrected.saved.facts.find(row=>row.kind==='material_investment')!;
   expect(replacement).toMatchObject({recordId:originalInvestment.recordId,version:2,state:'partial',occurredAt:'2026-11-19T05:03:00.000Z',quantities:[{materialId:secondFabricId,quantity:12}]});
   expect(replacement.investmentMaterialOccurrences?.[revisedFabricId]).toBeUndefined();
   expect(corrected.saved.history.find(row=>row.recordId===originalInvestment.recordId&&row.version===1)?.quantities).toEqual(originalInvestment.quantities);
   await rowPicker.selectOption('0');
   await h.f.advance(scene,'2026-11-19T05:04:00.000Z');
   const restored=await submit(revisedFabricId,'TEST 确认可记 A 的真实投料','20');
   expect(restored.saved.facts.find(row=>row.kind==='material_investment')?.occurredAt).toBe('2026-11-19T05:04:00.000Z');
   await rowPicker.selectOption('new');
   await h.f.advance(scene,'2026-11-19T05:05:00.000Z');
   const appended=await submit(secondFabricId,'TEST 独立追加真实 B','12');
   expect(appended.request.investmentQuantityCorrection).toBeUndefined();
   expect(appended.saved).toMatchObject({orderId});
   expect(appended.saved.facts.find(row=>row.kind==='material_investment')).toMatchObject({
    recordId:originalInvestment.recordId,version:4,state:'ready',quantities:[{materialId:revisedFabricId,quantity:20},{materialId:secondFabricId,quantity:12}],
   });
   await rowPicker.selectOption('1');
   expect(await form.getByLabel('实际数量').inputValue()).toBe('12');
   await rowPicker.selectOption('0');
   expect(await form.getByLabel('实际数量').inputValue()).toBe('20');
   await h.f.advance(scene,'2026-11-19T05:06:00.000Z');
   const lineId=appended.saved.lines[0]!.lineId;
   await form.getByLabel('对应款色').selectOption(lineId);
   const metadataOnly=await submit(revisedFabricId,'TEST 仅订正 A 的单位和 PO','20','码');
   expect(metadataOnly.saved.facts.find(row=>row.kind==='material_investment')).toMatchObject({
    occurredAt:'2026-11-19T05:05:00.000Z',
    investmentMaterialOccurrences:{
     [revisedFabricId]:{occurredAt:'2026-11-19T05:04:00.000Z'},
     [secondFabricId]:{occurredAt:'2026-11-19T05:05:00.000Z'},
    },
    quantities:[{materialId:revisedFabricId,lineId,unit:'码'},{materialId:secondFabricId}],
   });
   await h.f.advance(scene,'2026-11-19T05:10:00.000Z');
   await rowPicker.selectOption('0');
   const changedQuantity=await submit(revisedFabricId,'TEST 订正 A 数量保留原投料时间','21','码');
   expect(changedQuantity.request.investmentQuantityCorrection).toMatchObject({index:0,previous:{quantity:20,unit:'码',lineId}});
   expect(changedQuantity.saved.facts.find(row=>row.kind==='material_investment')).toMatchObject({
    occurredAt:'2026-11-19T05:05:00.000Z',
    quantities:[{materialId:revisedFabricId,lineId,unit:'码',quantity:21},{materialId:secondFabricId,quantity:12}],
    investmentMaterialOccurrences:{[revisedFabricId]:{occurredAt:'2026-11-19T05:04:00.000Z'},[secondFabricId]:{occurredAt:'2026-11-19T05:05:00.000Z'}},
   });
   await form.getByLabel('补充凭证（可选，图片或PDF）').waitFor();
   const tasks=new DigitalProductionTaskService(h.db,'TEST native browser cancellation');
   await h.f.runtime.run(scene,merch,()=>tasks.controlResource(merch,resource,'cancel','TEST cancel from original workflow',randomUUID()));
   const readinessPath=`/api/digital-production/orders/${orderId}/production-readiness`;
   const reloaded=page.waitForResponse(response=>response.request().method()==='GET'&&new URL(response.url()).pathname===readinessPath);
   await page.reload();
   const response=await reloaded;
   expect(response.status()).toBe(200);
   expect(await response.json()).toMatchObject({canRecord:[],history:changedQuantity.saved.history});
   const panel=page.locator('.preparation-readiness');
   await panel.locator('[data-preparation-kind="material_investment"]').waitFor();
   expect(await form.count()).toBe(0);
   expect(await panel.getByLabel('补充凭证（可选，图片或PDF）').count()).toBe(0);
   const history=panel.getByText(/^原记录与历史版本/).locator('..');
   await history.locator('summary').click();
   await history.getByText(/^TEST 订正 A 数量保留原投料时间 · /).waitFor();
   await history.locator('article').filter({hasText:'TEST 原正式制单交接'}).locator(`a[href$="/attachments/${original.attachmentId}"]`).waitFor();
   expect((await page.request.get(h.base+readinessPath+'/attachments/'+original.attachmentId,{maxRedirects:0})).status()).toBe(302);
  }finally{await merchTab.close();}
 });
 it('09-F2 opens the original queue, adds two actual rows and preserves a read-only completion with no second task',async()=>{
  const original=await supplychainSettingsBrowser(url!,await mkdtemp(join(tmpdir(),'dx-f2-purchase-')),
   {throughVersion:beforeAdvancePurchases,fullApp:true,orderTimeFlow:true,orderTimeModel:true,workbenchNumberedCreation:true,merchandiserWorkbench:true});
  const f=original.f,root=f.root,merch=f.people.merchandiser!,owner=f.people['sample-designer']!;
  const roles=(await f.db.query<{capability:string}>("SELECT capability FROM role_capabilities WHERE role_code='sample_designer'")).rows;
  const designer={...owner,authorizationCapabilities:roles.map(row=>row.capability)};
  const identity=new DigitalProductionIdentityService(f.db,true),forms=new DigitalDevelopmentService(f.db,true,original.patternOrders);
  const at='2026-11-19T04:00:00.000Z';
  try{
   await prepareRewashSettings(f);
   const scene=await f.scene(at),settings=await identity.orderNumberSettings(root);
   await identity.saveOrderNumberSettings(root,{...settings.values,expectedVersion:settings.version,designers:[{userId:designer.actorId,code:'LH'}]},randomUUID());
   const basis=await f.runtime.run(scene,designer,async()=>{
    const {sourceId}=await identity.reserveNumberedDraft(designer,{developmentType:'头版',temporaryStyleNo:null,
     numbering:{kind:'preorder',customerCode:'PD',productGroup:'男装',salesYear:2027,salesSeries:'P02'}},randomUUID());
    const supplierName='TEST 原厂原布供应商';
    const supplier=await f.access.createSupplier(root,CreateSupplierSchema.parse({supplierCode:'TEST-R4-BROWSER-PROOF',supplierName,
     supplierType:'fabric',changeReason:'TEST exact original signed receipt proof'}));
    const base=initialDevelopmentDocument(),materialId=base.materials[0]!.materialId,alternateMaterialId=randomUUID();
    const document={...base,workbenchSheet:numberedDevelopmentSheetFixture('TEST 正式原投料办理'),materials:[{...base.materials[0]!,fabricType:'梭织' as const,color:'黑',unitPrice:'1',pricingUnit:'米',name:'TEST 原布补规格',width:'150',quantity:'520',quantityUnit:'米',specification:'',supplier:supplierName,supplierReference:supplier},{...base.materials[0]!,fabricType:'梭织' as const,materialId:alternateMaterialId,color:'白',unitPrice:'1',pricingUnit:'米',name:'TEST 第二原布补规格',width:'150',quantity:'120',quantityUnit:'米',specification:'',supplier:supplierName,supplierReference:supplier}],
     files:[{attachmentId:await f.image(designer),kind:'款图' as const}],productionPlanning:{craftSteps:[],preshrink:false},
     customerOrderDraft:{withOrder:true as const,stage:'preorder' as const,order:InitialCustomerOrderDraftSchema.parse({customerCode:'PD',productGroup:'男装',
       salesYear:2027,salesSeries:'P02',requiresColorMatching:false,designStyleNo:'',temporaryStyleNo:null,orderDate:'',contractDeliveryDate:null,primaryMerchandiserId:merch.actorId,
       lines:[{color:'',deliveryDate:null,sizes:[{size:'',quantity:''}]}]})}};
    const saved=await forms.save(designer,sourceId,{expectedVersion:0,document},randomUUID());
    await forms.publishPreorder(designer,sourceId,saved.version,randomUUID());
    return {sourceId,orderNumber:(await forms.read(designer,sourceId)).designStyleNo,materialId,alternateMaterialId};
   });
   await upgradeAdvancePurchases(f.db);
   original.setCollectionScene(scene);
   const tab=await original.open(merch.actorId,1165,{},'/ui/digital-production?workspace=merchandiser&kind=preparation&search='+basis.orderNumber);
   const page=tab.page;
   try{
    const open=page.getByRole('button',{name:'办理本单投面辅料',exact:true});
    await open.waitFor({timeout:14000});
    await page.screenshot({path:join(original.evidence,'work.png'),fullPage:true});
    await page.setViewportSize({width:390,height:844});
    await page.locator('.merch-cards').waitFor({timeout:5000});
    await page.screenshot({path:join(original.evidence,'mobile.png'),fullPage:true});
    await open.click();
    const form=page.getByRole('group',{name:'投面辅料',exact:true});
    await form.getByRole('button',{name:'填入可确认余量'}).click({timeout:8000});
    const first=form.getByLabel('TEST 原布补规格 · 本次投量'),other=form.getByLabel('TEST 第二原布补规格 · 本次投量');
    expect(await first.inputValue()).toBe('520');expect(await other.inputValue()).toBe('120');
    await first.fill('521');await form.getByText('本批超过余量，请核对数量').waitFor();
    await first.fill('520');
    expect(await form.getByLabel('实际发生时间（北京时间）').count()).toBe(0);
    await page.screenshot({path:join(original.evidence,'form.png'),fullPage:true});
    const [res]=await Promise.all([page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/production-readiness/materials')),
     form.getByRole('button',{name:'保存本项记录'}).click()]);
    expect(res.status(),await res.text()).toBe(200);
    const fact=(await res.json() as ProductionReadinessState).facts.find(row=>row.kind==='material_investment');
    expect(res.request().postDataJSON()).not.toHaveProperty('occurredAt');
    expect(fact).toMatchObject({state:'ready',version:1,recordedBy:merch.actorId,occurredAt:at,quantities:[
     {materialId:basis.materialId,quantity:520,unit:'米'},{materialId:basis.alternateMaterialId,quantity:120,unit:'米'}]});
    await page.getByRole('button',{name:'返回跟单列表'}).click();
    await page.getByText('没有符合条件的事项。',{exact:true}).waitFor();
    await page.getByRole('button',{name:'已办理',exact:true}).click();
    const history=page.getByRole('button',{name:'查看投料记录'});
    await history.click({timeout:10000});
    await page.getByText('已投 520米 · 还需 0米',{exact:true}).waitFor({timeout:5000});
    expect(await page.getByRole('button',{name:'保存本项记录'}).count()).toBe(0);
    await page.getByRole('button',{name:'返回跟单列表'}).click();expect(await history.count()).toBe(1);
    await page.getByRole('button',{name:'待我办理',exact:true}).click();
    await page.getByText('没有符合条件的事项。',{exact:true}).waitFor();
    expect(new URL(page.url()).searchParams.get('search')).toBe(basis.orderNumber);
   }catch(error){console.error((await page.locator('body').innerText()).slice(-760));throw error;}finally{await tab.close();}
  }finally{await original.writeEvidence();await original.dispose();}
 });
 it('keeps the open original investment inputs after confirmation and reads only its authorized proof',async()=>{
  const original=await supplychainSettingsBrowser(url!,await mkdtemp(join(tmpdir(),'dx-r4-investment-confirmation-')),
   {throughVersion:beforeAdvancePurchases,fullApp:true,orderTimeFlow:true,orderTimeModel:true,workbenchNumberedCreation:true,merchandiserWorkbench:true});
  const f=original.f,root=f.root,merch=f.people.merchandiser!,owner=f.people['sample-designer']!,warehouse=f.people.warehouse!;
  const roles=(await f.db.query<{capability:string}>("SELECT capability FROM role_capabilities WHERE role_code='sample_designer'")).rows;
  const designer={...owner,authorizationCapabilities:roles.map(row=>row.capability)};
  const identity=new DigitalProductionIdentityService(f.db,true),forms=new DigitalDevelopmentService(f.db,true,original.patternOrders);
  const readiness=new ProductionReadinessService(f.db),at='2026-11-19T04:00:00.000Z';
  try{
   await prepareRewashSettings(f);
   const scene=await f.scene(at),settings=await identity.orderNumberSettings(root);
   await identity.saveOrderNumberSettings(root,{...settings.values,expectedVersion:settings.version,designers:[{userId:designer.actorId,code:'LH'}]},randomUUID());
   const basis=await f.runtime.run(scene,designer,async()=>{
    const {sourceId}=await identity.reserveNumberedDraft(designer,{developmentType:'头版',temporaryStyleNo:null,
     numbering:{kind:'preorder',customerCode:'PD',productGroup:'男装',salesYear:2027,salesSeries:'P02'}},randomUUID());
    const supplierName='TEST 原厂原布供应商';
    const supplier=await f.access.createSupplier(root,CreateSupplierSchema.parse({supplierCode:'TEST-R4-BROWSER-PROOF',supplierName,
     supplierType:'fabric',changeReason:'TEST exact original signed receipt proof'}));
    const base=initialDevelopmentDocument(),materialId=base.materials[0]!.materialId,alternateMaterialId=randomUUID();
    const document={...base,workbenchSheet:numberedDevelopmentSheetFixture('TEST 正式原投料办理'),materials:[{...base.materials[0]!,fabricType:'梭织' as const,color:'黑',unitPrice:'1',pricingUnit:'米',name:'TEST 原布补规格',width:'150',quantity:'520米',specification:'',supplier:supplierName,supplierReference:supplier},{...base.materials[0]!,fabricType:'梭织' as const,materialId:alternateMaterialId,color:'白',unitPrice:'1',pricingUnit:'米',name:'TEST 第二原布补规格',width:'150',quantity:'120米',specification:'',supplier:supplierName,supplierReference:supplier}],
     files:[{attachmentId:await f.image(designer),kind:'款图' as const}],productionPlanning:{craftSteps:[],preshrink:false},
     customerOrderDraft:{withOrder:true as const,stage:'preorder' as const,order:InitialCustomerOrderDraftSchema.parse({customerCode:'PD',productGroup:'男装',
       salesYear:2027,salesSeries:'P02',requiresColorMatching:false,designStyleNo:'',temporaryStyleNo:null,orderDate:'',contractDeliveryDate:null,primaryMerchandiserId:merch.actorId,
       lines:[{color:'',deliveryDate:null,sizes:[{size:'',quantity:''}]}]})}};
    const saved=await forms.save(designer,sourceId,{expectedVersion:0,document},randomUUID());
    await forms.publishPreorder(designer,sourceId,saved.version,randomUUID());
    return {sourceId,orderNumber:(await forms.read(designer,sourceId)).designStyleNo,materialId,alternateMaterialId};
   });
   await upgradeAdvancePurchases(f.db);
   const purchase=await f.runtime.run(scene,merch,async()=>{
    const saved=await readiness.record(merch,{kind:'source',id:basis.sourceId},{kind:'material_investment',scopeRef:'whole',state:'ready',expectedVersion:0,
     occurredAt:at,note:'TEST 原实投不重写',quantities:[{lineId:null,materialId:basis.materialId,name:'TEST 原布补规格',quantity:520,unit:'米'},{lineId:null,materialId:basis.alternateMaterialId,name:'TEST 第二原布补规格',quantity:120,unit:'米'}],
     evidenceIds:[await f.image(merch)],sourceDocumentVersion:null,recipientId:null},randomUUID());
    return saved.facts.find(row=>row.kind==='material_investment')!;
   });
   const order=await f.runtime.run(scene,designer,()=>identity.createOrder(designer,DigitalOrderCreateSchema.parse({customerCode:'PD',productGroup:'男装',
    salesYear:2027,salesSeries:'P02',designStyleNo:basis.orderNumber,orderDate:'2026-11-19',requiresColorMatching:false,primaryMerchandiserId:merch.actorId,
    productionPlanning:{craftSteps:[],preshrink:false},lines:[{formalPoNo:basis.orderNumber+'-PO',color:'黑',customerDeliveryDate:'2027-05-30',sizes:[{size:'M',quantity:2}]}],
   }),randomUUID(),basis.sourceId));
   await f.advance(scene,'2026-11-20T04:00:00.000Z');
   await f.runtime.run(scene,designer,async()=>{
    const current=await forms.read(designer,basis.sourceId);
    await forms.save(designer,basis.sourceId,{expectedVersion:current.version,document:{...current.document!,materials:current.document!.materials.map(row=>
     ({...row,specification:'TEST 补齐原实购布规格'}))}},randomUUID());
   });
   const orderId=order.productionOrderId,resource={kind:'order' as const,id:orderId};
   await f.runtime.run(scene,root,async()=>{
    const state=await readiness.read(root,resource);
    await readiness.assign(root,resource,{expectedVersion:state.responsibility.version,warehouseWorkerId:warehouse.actorId,colorConfirmationWorkerId:null,
     colorConfirmationRole:null,reason:'TEST 仓管可以读原物料但不取得本跟单证明'},randomUUID());
   });
   original.setCollectionScene(scene);
   const path=`/api/digital-production/orders/${orderId}/production-readiness`;
   const tab=await original.open(merch.actorId,1165,{},`/ui/digital-production?materialOrder=${orderId}&materialKind=material_investment`);
   try{
    const page=tab.page,investment=page.getByRole('group',{name:'投面辅料',exact:true});
    const quantity=investment.getByLabel('实际数量'),note=investment.getByLabel('本次情况 / 订正原因');
    await investment.getByLabel('本次修改的物料明细').selectOption('0');
    await quantity.fill('521');await note.fill('TEST 保留确认前的未保存订正');
    const confirmation=page.getByRole('group',{name:'确认原已投材料补齐资料'});
    const chooseMaterial=confirmation.getByLabel('本次补齐的原材料'),explanation=confirmation.getByLabel('同一实际材料确认说明');
    await chooseMaterial.selectOption(basis.materialId);
    const deferred=()=>{let resolve!:()=>void;const promise=new Promise<void>(done=>{resolve=done;});return {promise,resolve};};
    const started=deferred(),releaseUpload=deferred();
    const proofImage=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
    await tab.context.route('https://private.example.test/**',async route=>{
     const request=route.request();if(request.method()!=='POST')return route.abort();
     const form=await new Response(request.postDataBuffer(),{headers:{'content-type':request.headers()['content-type']!}}).formData();
     const key=String(form.get('key')),file=form.get('file') as File,bytes=new Uint8Array(await file.arrayBuffer());
     const sha256=createHash('sha256').update(bytes).digest('hex');
     expect(f.storage.signed.some(grant=>grant.method==='POST'&&grant.objectKey===key)).toBe(true);
     expect(sha256).toBe(form.get('x-oss-meta-sha256'));
     await f.storage.writeImmutable(key,bytes,{mimeType:file.type,sha256});
     if(file.name.includes('delayed-a')){started.resolve();await releaseUpload.promise;}
     await route.fulfill({status:204,headers:{'access-control-allow-origin':'*'}});
    });
    const uploadFrom=(filename:string)=>confirmation.getByLabel('原实物凭证').setInputFiles({name:filename,mimeType:'image/png',buffer:proofImage});
    await explanation.fill('TEST A 的说明绝不应带给 B');
    await uploadFrom('TEST-delayed-a.png');
    await confirmation.getByRole('button',{name:'上传原实物凭证'}).click();
    try{
     await started.promise;
     await chooseMaterial.selectOption(basis.alternateMaterialId);
     expect(await explanation.inputValue()).toBe('');
     expect(await confirmation.getByLabel('原实物凭证').inputValue()).toBe('');
     await explanation.fill('TEST B 临时说明，切回 A 必须清除');
     await chooseMaterial.selectOption(basis.materialId);
     expect(await explanation.inputValue()).toBe('');
     const completedA=page.waitForResponse(response=>response.request().method()==='POST'&&response.url().includes('/attachments/')&&response.url().endsWith('/finalize'));
     releaseUpload.resolve();
     const oldReply=await completedA;expect(oldReply.ok()).toBe(true);
     await chooseMaterial.selectOption(basis.alternateMaterialId);
     expect(await explanation.inputValue()).toBe('');
     expect(await confirmation.getByText('原实物凭证已就绪',{exact:true}).count()).toBe(0);
     expect(await confirmation.getByRole('button',{name:'确认采用原实际投料'}).isDisabled()).toBe(true);
    }finally{releaseUpload.resolve();}
    await uploadFrom('TEST-original-proof-b.png');
    await confirmation.getByRole('button',{name:'上传原实物凭证'}).click();
    await confirmation.getByText('原实物凭证已就绪',{exact:true}).waitFor();
    await explanation.fill('TEST 仅 B 的原采购没有换布');
    const savedProof=page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname===path+'/material-investment/confirm-applicability');
    await confirmation.getByRole('button',{name:'确认采用原实际投料',exact:true}).click();
    const confirmationReply=await savedProof,updated=await confirmationReply.json() as ProductionReadinessState;
    expect(confirmationReply.status(),await confirmationReply.text()).toBe(200);
    const proofId=confirmationReply.request().postDataJSON().evidenceIds[0];
    expect(updated.facts.find(row=>row.kind==='material_investment')).toMatchObject({recordId:purchase.recordId,version:2,
     evidenceIds:purchase.evidenceIds,occurredAt:at,preorderApplicabilityConfirmation:{evidenceIds:[proofId]}});
    const audits=await f.db.query(`SELECT a.reason,a.after_state AS basis
     FROM digital_preparation_material_versions v JOIN audit_events a ON a.id::text=v.body->>'preorderApplicabilityConfirmationId'
     WHERE v.record_id=$1 AND v.version=2`,[purchase.recordId]);
    expect(audits.rows).toMatchObject([{reason:'TEST 仅 B 的原采购没有换布',basis:{materialId:basis.alternateMaterialId,sameMaterialEvidenceIds:[proofId]}}]);
    expect(await quantity.inputValue()).toBe('521');expect(await note.inputValue()).toBe('TEST 保留确认前的未保存订正');
    await page.getByText(/^原记录与历史版本/).click();
    const attachment=page.getByRole('link',{name:'查看补齐确认凭证1',exact:true}),href=await attachment.getAttribute('href');
    expect(href).toBe(path+'/attachments/'+proofId);
    expect((await page.request.get(original.base+href,{maxRedirects:0})).status()).toBe(302);
    const subsequent=page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname===path+'/materials');
    await investment.getByRole('button',{name:'保存本项记录',exact:true}).click();
    const submission=await subsequent;
    expect(submission.request().postDataJSON()).toMatchObject({expectedVersion:2,note:'TEST 保留确认前的未保存订正'});
    expect(submission.status(),await submission.text()).toBe(200);
    expect(submission.request().postDataJSON()).not.toHaveProperty('occurredAt');
    const corrected=await submission.json() as ProductionReadinessState;
    const currentPurchase=corrected.facts.find(row=>row.recordId===purchase.recordId)!;
    expect(currentPurchase).toMatchObject({version:3,occurredAt:at});
    expect(currentPurchase.quantities).toEqual([{...purchase.quantities[0],quantity:521},purchase.quantities[1]]);
    expect(Object.values(currentPurchase.investmentQuantityOccurrences!).map(row=>row.occurredAt)).toEqual([at,at]);
    expect(corrected.history.find(row=>row.recordId===purchase.recordId&&row.version===1)).toMatchObject({
     evidenceIds:purchase.evidenceIds,quantities:purchase.quantities,occurredAt:at});
    const scoped=await original.open(warehouse.actorId,1165,{},'/ui/my-tasks');
    try{
     const visible=await scoped.context.request.get(original.base+path);
     expect(visible.status()).toBe(200);
     expect((await visible.json() as ProductionReadinessState).history.some(row=>row.preorderApplicabilityConfirmation)).toBe(false);
     expect((await scoped.context.request.get(original.base+href,{maxRedirects:0})).status()).toBe(403);
    }finally{await scoped.close();}
   }finally{await tab.close();}
  }finally{original.setCollectionScene(undefined);await original.writeEvidence();await original.dispose();}
 });
});

(url?it:it.skip)('B5-A 05-01~04/07/08 真实跟单、财务待办、预投和仓库收料',async()=>{
  const original=await supplychainSettingsBrowser(url!,await mkdtemp(join(tmpdir(),'dx-b5-purchase-')),
   {fullApp:true,orderTimeFlow:true,orderTimeModel:true,workbenchNumberedCreation:true,merchandiserWorkbench:true});
  const f=original.f,root=f.root,merch=f.people.merchandiser!,owner=f.people['sample-designer']!;
  const roles=(await f.db.query<{capability:string}>("SELECT capability FROM role_capabilities WHERE role_code='sample_designer'")).rows;
  const designer={...owner,authorizationCapabilities:roles.map(row=>row.capability)};
  const identity=new DigitalProductionIdentityService(f.db,true),forms=new DigitalDevelopmentService(f.db,true,original.patternOrders);
  const at='2026-11-19T04:00:00.000Z';
  try{
   await prepareRewashSettings(f);
   const scene=await f.scene(at),settings=await identity.orderNumberSettings(root);
   await identity.saveOrderNumberSettings(root,{...settings.values,expectedVersion:settings.version,designers:[{userId:designer.actorId,code:'LH'}]},randomUUID());
   const basis=await f.runtime.run(scene,designer,async()=>{
    const {sourceId}=await identity.reserveNumberedDraft(designer,{developmentType:'头版',temporaryStyleNo:null,
     numbering:{kind:'preorder',customerCode:'PD',productGroup:'男装',salesYear:2027,salesSeries:'P02'}},randomUUID());
    const supplierName='TEST 原厂原布供应商';
    const supplier=await f.access.createSupplier(root,CreateSupplierSchema.parse({supplierCode:'TEST-B5-PROOF',supplierName,
     supplierType:'fabric',changeReason:'TEST exact original signed receipt proof'}));
    const base=initialDevelopmentDocument(),materialId=base.materials[0]!.materialId,alternateMaterialId=randomUUID();
    const document={...base,materialUsageSource:'published_pattern' as const,quotationMode:'automatic_v1' as const,workbenchSheet:numberedDevelopmentSheetFixture('TEST 正式原投料办理'),materials:[{...base.materials[0]!,fabricType:'梭织' as const,color:'黑',unitPrice:'12.80',pricingUnit:'米',name:'TEST 原布补规格',width:'150',quantity:'',quantityUnit:'米',specification:'',supplier:supplierName,supplierReference:supplier}],
     files:[{attachmentId:await f.image(designer),kind:'款图' as const}],productionPlanning:{craftSteps:[],preshrink:false},
     customerOrderDraft:{withOrder:true as const,stage:'preorder' as const,order:InitialCustomerOrderDraftSchema.parse({customerCode:'PD',productGroup:'男装',
       salesYear:2027,salesSeries:'P02',requiresColorMatching:false,designStyleNo:'',temporaryStyleNo:null,orderDate:'',contractDeliveryDate:null,primaryMerchandiserId:merch.actorId,
       lines:[{color:'',deliveryDate:null,sizes:[{size:'',quantity:''}]}]})}};
    const saved=await forms.save(designer,sourceId,{expectedVersion:0,document},randomUUID());
    await forms.publishPreorder(designer,sourceId,saved.version,randomUUID());
    return {sourceId,orderNumber:(await forms.read(designer,sourceId)).designStyleNo,materialId,alternateMaterialId};
   });
   original.setCollectionScene(scene);
   const tab=await original.open(merch.actorId,1165,{},'/ui/digital-production?workspace=merchandiser&kind=preparation&search='+basis.orderNumber);
   const page=tab.page;
   page.setDefaultTimeout(8000);
   const finance=await original.dedicated('finance_director');
   const work=async()=>{
    await page.getByRole('button',{name:'办理本单投面辅料',exact:true}).click();
    await page.getByRole('region',{name:'采购清单'}).waitFor();
   };
   try{
    await work();
    await page.getByRole('button',{name:'申请预投料',exact:true}).click();
    await page.getByRole('checkbox',{name:/TEST 原布补规格/}).check();
    await page.getByLabel('申请数量 · TEST 原布补规格').fill('30');
    const post=async(path:string,label:string)=>{
     const [response]=await Promise.all([page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/'+path)),
      page.getByRole('button',{name:label,exact:true}).click()]);
     expect(response.status(),await response.text()).toBe(200);
     if(path==='materials')expect(response.request().postDataJSON()).not.toHaveProperty('occurredAt');
     return await response.json() as ProductionReadinessState;
    };
    for(const revision of [1,2]){
     await page.getByLabel('提前投料原因').fill('TEST 备布 '+revision);
     const pending=await post('advance-purchases','提交财务');
     expect(pending.purchasePlan?.requests[0]).toMatchObject({total:'384',status:'pending',revision});
     expect(pending.facts.some(x=>x.kind==='material_investment')).toBe(false);
     const reviewer=await original.open(finance.id,390,{},'/ui/my-tasks'),fp=reviewer.page;
     fp.setDefaultTimeout(8000);
     try{
      const row=fp.locator('.my-todo-row').filter({hasText:'预投料联系单'});
      await row.first().waitFor();
      expect(await row.count()).toBe(1);
      await row.getByText('审核预投料联系单',{exact:false}).first().click();
      await fp.locator('.pp').getByText(/TEST 备布/).waitFor();
      await fp.screenshot({path:join(original.evidence,'contact.png'),fullPage:true});
      if(revision===1)await fp.getByLabel('退回原因').fill('TEST 补充原因');
      const [r]=await Promise.all([fp.waitForResponse(x=>x.url().endsWith('/decision')),
       fp.getByRole('button',{name:revision===1?'退回跟单':'审核通过',exact:true}).click()]);
      expect(r.status(),await r.text()).toBe(200);
      expect(await r.json()).toMatchObject({status:revision===1?'returned':'approved'});
     }catch(error){console.log('finance',fp.url(),(await fp.locator('body').innerText()).slice(-490),original.errors);throw error;}
     finally{await reviewer.close();}
     await page.getByRole('button',{name:'返回跟单列表'}).click();
     await work();
    }
    for(const qty of [10,20]){
     expect(await page.getByLabel('实际发生时间（北京时间）').count()).toBe(0);
     await page.getByLabel('TEST 原布补规格 · 本次采购量').fill(String(qty));
     const result=await post('materials','登记本次投料');
     expect(result.facts.find(x=>x.kind==='material_investment')?.occurredAt).toBe(at);
     expect(result.purchasePlan?.rows[0]).toMatchObject({requested:'30',remaining:qty===10?'20':'0',invested:qty===10?'10':'30'});
    }
    const resource={kind:'source' as const,id:basis.sourceId},warehouse=f.people.warehouse!;
    const readiness=new ProductionReadinessService(f.db);
    await f.runtime.run(scene,root,()=>readiness.assign(root,resource,{expectedVersion:0,warehouseWorkerId:warehouse.actorId,
      colorConfirmationWorkerId:null,colorConfirmationRole:null,reason:'TEST 分批采购收货'},randomUUID()));
    const receive=await original.open(warehouse.actorId,1165,{},'/ui/digital-production?workspace=warehouse&tab=receive');
    const wp=receive.page;wp.setDefaultTimeout(10000);
    try{
     const queue=wp.getByRole('region',{name:'待收料',exact:true});
     await queue.getByRole('textbox',{name:'搜索订单ID、PO 或物料',exact:true}).fill(basis.orderNumber);
     await queue.getByRole('button',{name:'搜索',exact:true}).click();
     await queue.getByRole('link',{name:'实际收料',exact:true}).click();
     const work=wp.getByRole('region',{name:'仓库实际收料',exact:true});
     await work.getByRole('textbox',{name:'本次数量（米）',exact:true}).fill('20');
     expect(await work.getByLabel('实际收料时间（北京时间）',{exact:true}).count()).toBe(0);
     const save=work.getByRole('button',{name:'保存实际收料',exact:true});
     expect(await save.isDisabled()).toBe(true);
     await work.locator('#warehouse-delivery-note').setInputFiles({name:'TEST-empty.png',mimeType:'image/png',buffer:Buffer.alloc(0)});
     await work.getByText(/文件为空/).waitFor();
     expect(await work.getByRole('textbox',{name:'本次数量（米）',exact:true}).inputValue()).toBe('20');
     await selectReceiptImage(wp,original);
     expect(await work.getByRole('textbox',{name:'收料说明（选填）'}).inputValue()).toBe('');
     await wp.setViewportSize({width:390,height:844});
     expect(await wp.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
     await save.click({trial:true});
     await wp.screenshot({path:join(original.evidence,'warehouse-receipt-mobile.png')});
     const [receipt]=await Promise.all([wp.waitForResponse(x=>x.url().endsWith('/warehouse-receipts')&&x.request().method()==='POST'),
      work.getByRole('button',{name:'保存实际收料',exact:true}).click()]);
     expect(receipt.status(),await receipt.text()).toBe(200);
     expect(receipt.request().postDataJSON()).not.toHaveProperty('occurredAt');
     const proof=receipt.request().postDataJSON().evidenceIds;
     expect(proof).toHaveLength(1);
     await work.getByText(/已实收：20 米/).waitFor();
     await work.getByText('实收记录（1）',{exact:true}).click();
     const link=work.getByRole('link',{name:'收货单 1',exact:true});
     expect(await link.getAttribute('href')).toContain('/attachments/'+proof[0]);
     await wp.setViewportSize({width:1165,height:844});
     const items=await f.runtime.run(scene,warehouse,()=>readiness.warehouseReceiptWork(warehouse,resource,true));
     expect(items.find(i=>i.materialId===basis.materialId)?.activeBatches[0]?.evidenceIds).toEqual(proof);
     expect(items.filter(i=>i.materialId===basis.materialId)).toMatchObject([{
      purchase:{invested:{quantity:'30'}},received:{quantity:'20'},balance:{procurementRemaining:'10'}}]);
     await wp.screenshot({path:join(original.evidence,'received.png'),fullPage:true});
     // The same material may be delivered again without a new delivery note.
     await wp.setViewportSize({width:390,height:844});
     await work.getByRole('textbox',{name:'本次数量（米）',exact:true}).fill('5');
     expect(await save.isEnabled()).toBe(true);
     await work.getByText('收货单（选填）',{exact:true}).waitFor();
     const laterAt='2026-11-19T04:01:39.000Z';
     await f.advance(scene,laterAt);
     const [extra]=await Promise.all([wp.waitForResponse(x=>x.url().endsWith('/warehouse-receipts')&&x.request().method()==='POST'),save.click()]);
     expect(extra.status(),await extra.text()).toBe(200);
     expect(extra.request().postDataJSON()).not.toHaveProperty('occurredAt');
     expect(extra.request().postDataJSON().evidenceIds).toEqual([]);
     await work.getByText(/已实收：25 米/).waitFor();
     const later=await f.runtime.run(scene,warehouse,()=>readiness.warehouseReceiptWork(warehouse,resource,true));
     const material=later.find(i=>i.materialId===basis.materialId)!;
     expect(material).toMatchObject({purchase:{invested:{quantity:'30'}},received:{quantity:'25'},balance:{procurementRemaining:'5'}});
     expect(material.activeBatches).toHaveLength(2);
     expect(material.activeBatches.find(b=>b.quantity.quantity==='5')).toMatchObject({occurredAt:laterAt,evidenceIds:[]});
     expect(material.activeBatches.find(b=>b.quantity.quantity==='20')).toMatchObject({occurredAt:at,evidenceIds:proof});
     await wp.screenshot({path:join(original.evidence,'later-without-note.png'),fullPage:true});

     // A later quantity correction does not create a third receipt or reset the first arrival.
     await f.advance(scene,'2026-11-19T04:03:00.000Z');
     await work.getByRole('combobox',{name:/新增收料或订正批次/}).click();
     await wp.getByRole('option',{name:/订正第 .*20 米/}).click();
     expect(await work.getByLabel('实际收料时间（北京时间）').count()).toBe(0);
     await work.getByRole('textbox',{name:'本次数量（米）',exact:true}).fill('19');
     await work.getByRole('textbox',{name:'订正原因'}).fill('TEST 原批20米订正为19米');
     const [updated]=await Promise.all([wp.waitForResponse(x=>x.url().endsWith('/warehouse-receipts')&&x.request().method()==='POST'),
      work.getByRole('button',{name:'保存本次订正',exact:true}).click()]);
     expect(updated.status(),await updated.text()).toBe(200);
     expect(updated.request().postDataJSON()).not.toHaveProperty('occurredAt');
     await work.getByText(/已实收：24 米/).waitFor();
     const corrected=(await f.runtime.run(scene,warehouse,()=>readiness.warehouseReceiptWork(warehouse,resource,true))).find(i=>i.materialId===basis.materialId)!;
     expect(corrected).toMatchObject({received:{quantity:'24'},balance:{procurementRemaining:'6'}});
     expect(corrected.activeBatches).toHaveLength(2);
     expect(corrected.activeBatches.find(b=>b.quantity.quantity==='19')).toMatchObject({occurredAt:at,evidenceIds:proof});
     expect(corrected.activeBatches.find(b=>b.quantity.quantity==='5')).toMatchObject({occurredAt:laterAt,evidenceIds:[]});
    }catch(error){console.log('warehouse',wp.url(),(await wp.locator('body').innerText()).slice(-620),original.requests.slice(-3));throw error;}
    finally{await receive.close();}
   }catch(error){console.log('purchase',page.url(),(await page.locator('body').innerText()).slice(-640),original.errors);throw error;}
   finally{await tab.close();}
  }finally{await original.writeEvidence();await original.dispose();}
 },240000);

(url?it:it.skip)('Same order PDF delivery note for two materials',async()=>{
 const evidence=await mkdtemp(join(tmpdir(),'dx-pdf-receipt-'));
 const h=await supplychainSettingsBrowser(url!,evidence,{fullApp:true,orderTimeFlow:true,cutting:true,workbenchNumberedCreation:true,originalCraftRework:true,merchandiserWorkbench:true});
 const f=h.f;
 configureTimelineAdoption(f.db,'fixed_v2');
 try{
  console.log(evidence);
  const prepared=await warehouseOriginalIssueFixture(f,{fabricPurchase:true,singlePo:true});
  const {id,warehouse,preparation,scene,resource}=prepared;
  const tab=await h.open(warehouse.actorId,1165,{},'/ui/digital-production?materialOrder='+id+'&warehouseReceipt=1');
  const page=tab.page;
  try{
   page.setDefaultTimeout(9000);
   const work=page.getByRole('region',{name:'仓库实际收料',exact:true});
   await work.getByRole('textbox',{name:'本次数量（米）',exact:true}).waitFor();
   const get=()=>f.runtime.run(scene,warehouse,()=>preparation.warehouseReceiptWork(warehouse,resource,true));
   const before=await get();
   console.log(before.map(row=>[row.name,row.received,row.materialId]));
   expect(before).toHaveLength(2);
   const pdf=new PDFDocument(),chunks:Buffer[]=[];
   pdf.on('data',chunk=>chunks.push(chunk));
   const done=new Promise<void>(resolve=>pdf.on('end',resolve));
   pdf.text('Test delivery note: 5 metres of each material');pdf.end();await done;
   await serveTestStyleUpload(page,h);
   let proof=''; const ids:string[]=[];
   for(let i=0;i<2;i++){
    if(i===1){
     await work.getByRole('combobox',{name:/原投料范围/}).click();
     await page.getByRole('option').filter({hasText:before[1]!.name}).click();
     await work.getByRole('button',{name:'沿用上张收货单'}).click();
    }
    await work.getByRole('textbox',{name:'本次数量（米）',exact:true}).fill('5');
    expect(await work.getByLabel('实际收料时间（北京时间）',{exact:true}).count()).toBe(0);
    if(i===0)await work.locator('#warehouse-delivery-note').setInputFiles({name:'note.pdf',mimeType:'application/pdf',buffer:Buffer.concat(chunks)});
    await work.getByText('note.pdf · 已就绪',{exact:true}).waitFor();
    await page.screenshot({path:join(evidence,'before-'+i+'.png'),fullPage:true});
    const [r]=await Promise.all([page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('warehouse-receipts')),work.getByRole('button',{name:'保存实际收料',exact:true}).click()]);
    expect(r.status(),await r.text()).toBe(200);
    const body=r.request().postDataJSON();
    expect(body).not.toHaveProperty('occurredAt');
    if(!proof)proof=body.evidenceIds[0];
    expect(body.evidenceIds).toEqual([proof]);
    ids.push(body.materialId);
    await work.getByText('本次实收已保存。',{exact:true}).waitFor();
   }
   const after=await get();
   expect(new Set(ids).size).toEqual(2);
   for(const row of after){
    const was=before.find(x=>x.materialId===row.materialId)!;
    expect(Number(row.received?.quantity)).toBe(Number(was.received?.quantity??0)+5);
    const recorded=row.activeBatches.filter(x=>x.evidenceIds?.includes(proof));
    expect(recorded).toHaveLength(1);
    expect(recorded[0]?.occurredAt).toBe(prepared.now);
   }
   console.log('same proof',proof,after.map(row=>[row.name,row.received,row.materialId]));
  }catch(error){
   console.log('UI',page.url(),(await page.locator('body').innerText()).slice(-740),h.errors);
   await page.screenshot({path:join(evidence,'fail.png'),fullPage:true});throw error;
  }finally{await tab.close();}
 }finally{await h.writeEvidence();await h.dispose();}
},300000);
