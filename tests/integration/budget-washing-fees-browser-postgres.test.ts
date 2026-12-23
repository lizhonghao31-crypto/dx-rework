import {quotationHistory} from '../helpers/quotation-history.js';
import {secondaryCraftHref} from '../../apps/web/src/secondary-craft-quotation-page.js';
import {beijingCalendarDate,DigitalOrderCreateSchema,minimumInitialCustomerDate} from '@dx-rework/contracts/digital-production';
import {calculateBudget,type BudgetDocument} from '@dx-rework/contracts/digital-budget';
import {QuotationConfirmationSchema} from '@dx-rework/contracts/digital-quotation';
import {DigitalProductionIdentityService} from '../../apps/api/src/production-platform/identity-service.js';
import {DigitalQuotationService} from '../../apps/api/src/production-platform/quotation-service.js';
import {bindFixtureCraftApprover} from '../helpers/secondary-craft-approval-fixture.js';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {beforeAll,afterAll,describe,it,expect} from 'vitest';
import {supplychainSettingsBrowser} from '../acceptance/supplychain-settings-browser.js';
import {r5RoleFixture} from '../helpers/r5-role-fixture.js';
import {CustomerMerchandiserDefaultsService} from '../../apps/api/src/production-platform/customer-merchandiser-defaults.js';
import {adoptBulkWashingWithClient} from '../../apps/api/src/production-platform/bulk-washing-repository.js';
import {DigitalBudgetService} from '../../apps/api/src/production-platform/budget-service.js';
const url=process.env.ACCEPTANCE_CLOCK_TEST_DATABASE_URL??process.env.TEST_DATABASE_URL;
(url?describe:describe.skip)('washing fee in the original authenticated budget App',()=>{
 let h:Awaited<ReturnType<typeof supplychainSettingsBrowser>>,primary:Awaited<ReturnType<typeof r5RoleFixture>>,id:string;
 beforeAll(async()=>{
  h=await supplychainSettingsBrowser(url!,join(process.env.RUNNER_TEMP??tmpdir(),'washing-budget-fee-ui-'+randomUUID()),{fullApp:true});
  const f=h.f;primary=await r5RoleFixture(h.db,f.access,{...f.root,requestId:randomUUID()},'order_merchandiser');
  const defaults=new CustomerMerchandiserDefaultsService(h.db),old=(await defaults.selected(f.root,{codes:['PD']})).items[0]!;
  await defaults.save(f.root,{customers:[{code:'PD',expectedVersion:old.version}],primaryMerchandiserId:primary.actor.actorId,secondaryMerchandiserIds:[],mode:'replace'},randomUUID());
  expect(primary.actor.authorizationCapabilities).toContain('sourcing:inquiry:create');
  const ready=await(async()=>{try{return await f.bulkReady('无',undefined,1,undefined,{quantity:4,primaryActor:{...primary.actor,authorizationCapability:'sourcing:inquiry:create'}});}finally{
   const current=(await defaults.selected(f.root,{codes:['PD']})).items[0]!;await defaults.save(f.root,{customers:[{code:'PD',expectedVersion:current.version}],primaryMerchandiserId:old.primary!.id,secondaryMerchandiserIds:old.secondary.map(person=>person.id),mode:'replace'},randomUUID());
  }})();id=ready.id;
  const duration={minutes:60,calendar:'continuous' as const,reminder:{enabled:true,percent:70}},db=await h.db.connect();
  try{await db.query('BEGIN');await adoptBulkWashingWithClient(db,f.root,id,ready.input.lineItems[0]!.lineId!,0,{arrangement:{mode:'after_receipt',accounting:'additional',reference:'TEST original adoption',revision:1,washing:duration,inspection:duration},staff:{logisticsId:f.people['embroidery-washing-merchandiser']!.actorId,inspectorId:f.people.qc!.actorId},fee:{kind:'pending'},sourceRef:'TEST native fee'});await db.query('COMMIT');}finally{db.release();}
 });
 afterAll(async()=>{if(h){await h.writeEvidence();await h.dispose();}});
 it('keeps a lost committed fee response pending and recovers the same original command without a duplicate cost',async()=>{
  const tab=await h.open(h.f.root.actorId,1165,{},`/ui/digital-production?budget=${id}&documentChapter=budget-washing-fees`);
  try{
   const fee=tab.page.locator('#budget-washing-fees');await fee.getByLabel('费用办理',{exact:true}).waitFor();
   await fee.getByLabel('费用办理',{exact:true}).selectOption('new');await fee.getByLabel('洗水单价',{exact:true}).fill('2');await fee.getByLabel('费用依据与原因',{exact:true}).fill('TEST 实际洗水费用，保留原预算合同');
   let first=true;await tab.page.route(`**/orders/${id}/budget/washing-fees`,async route=>{
    if(first&&route.request().method()==='POST'){first=false;const response=await route.fetch();expect(response.status()).toBe(200);await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:{code:'TEST_LOST_FEE_ACK',message:'TEST 已提交但应答中断'}})});}else await route.continue();
   });
   await fee.getByRole('button',{name:'发布并关联洗水费用',exact:true}).click();await fee.getByRole('button',{name:'用原内容核对费用提交',exact:true}).waitFor();
   expect((await new DigitalBudgetService(h.db,true).read(h.f.root,id)).version).toBe(3);
   await fee.getByRole('button',{name:'重新读取洗水费用',exact:true}).click();await fee.getByRole('button',{name:'用原内容核对费用提交',exact:true}).waitFor();
   const recovered=tab.page.waitForResponse(response=>response.url().endsWith('/budget/washing-fees')&&response.request().method()==='POST');
   await fee.getByRole('button',{name:'用原内容核对费用提交',exact:true}).click();expect((await recovered).status()).toBe(200);await fee.getByText('当前引用预算 v3',{exact:true}).waitFor();
   expect(await fee.getByRole('alert').count()).toBe(0);
   const writes=h.requests.filter(call=>call.session===tab.session&&call.path.endsWith('/budget/washing-fees')&&call.method==='POST');expect(writes).toHaveLength(2);expect(writes[0]!.key).toBe(writes[1]!.key);expect(writes[0]!.bodyHash).toBe(writes[1]!.bodyHash);
   expect((await h.db.query('SELECT version FROM digital_budget_versions WHERE production_order_id=$1 ORDER BY version',[id])).rows).toEqual([{version:2},{version:3}]);
   expect((await h.db.query("SELECT count(*)::int n FROM audit_events WHERE entity_id=$1 AND action='budget_washing_fee'",[id])).rows[0].n).toBe(1);
   expect((await new DigitalBudgetService(h.db,true).read(h.f.root,id)).totals?.cost).toBe('7');
   await tab.page.screenshot({path:join(h.evidence,'washing-fee-published-1165.png'),fullPage:true});
   await tab.page.getByLabel('查看预算版本',{exact:true}).selectOption('2');await tab.page.getByText('历史预算 v2 只读，不以当前费用替代本版明细。',{exact:true}).waitFor();
   expect(await tab.page.getByRole('button',{name:'发布并关联洗水费用',exact:true}).count()).toBe(0);
  }catch(error){await tab.page.screenshot({path:join(h.evidence,'washing-fee-native-failure.png'),fullPage:true});throw error;}finally{await tab.context.close();}
 });
 it('keeps a same-session revoked publisher and unrelated washing/QC users out of the financial write path',async()=>{
  const tab=await h.open(h.f.root.actorId,390,{},`/ui/digital-production?budget=${id}&documentChapter=budget-washing-fees`);
  try{
   const fee=tab.page.locator('#budget-washing-fees');await fee.getByLabel('费用办理',{exact:true}).waitFor();
   await fee.getByLabel('费用办理',{exact:true}).selectOption('adjust');await fee.getByLabel('洗水单价',{exact:true}).fill('0');await fee.getByLabel('费用依据与原因',{exact:true}).fill('TEST 明确免收费并保留原2元记录');
   await fee.getByRole('button',{name:'发布并关联洗水费用',exact:true}).click();await fee.getByText('当前引用预算 v4',{exact:true}).waitFor();
   expect(await fee.getByRole('alert').count()).toBe(0);
   expect((await new DigitalBudgetService(h.db,true).read(h.f.root,id)).totals?.cost).toBe('5');expect((await new DigitalBudgetService(h.db,true).read(h.f.root,id,undefined,3)).totals?.cost).toBe('7');
   await tab.page.screenshot({path:join(h.evidence,'washing-fee-zero-390.png'),fullPage:true});
  }finally{await tab.context.close();}
  const ordinary=await h.open(primary.actor.actorId,390,{},`/ui/digital-production?budget=${id}&documentChapter=budget-washing-fees`);
  try{
   const fee=ordinary.page.locator('#budget-washing-fees');
   await fee.getByLabel('费用办理',{exact:true}).waitFor();
   expect(await fee.getByLabel('费用办理',{exact:true}).locator('option').allTextContents()).toEqual(['关联已发布洗水费']);
   expect(await fee.getByLabel('洗水单价',{exact:true}).count()).toBe(0);
   await h.f.access.revokeRole({...h.f.root,requestId:randomUUID()},primary.assignmentId,'TEST same-cookie washing fee revoke');
   await fee.getByRole('button',{name:'重新读取洗水费用',exact:true}).click();await fee.getByRole('alert').waitFor();expect(await fee.getByLabel('费用办理',{exact:true}).count()).toBe(0);
  }finally{await ordinary.context.close();}
  const foreign=await h.open(h.f.people['embroidery-washing-merchandiser']!.actorId,390,{},`/ui/digital-production?factory=${id}&factoryAction=washing`);
  try{expect((await foreign.page.request.get(h.base+`/api/digital-production/orders/${id}/budget/washing-fees`)).status()).toBe(404);expect(await foreign.page.getByText(/洗水费用：/).count()).toBe(0);}finally{await foreign.context.close();}
 });
});

(url?it:it.skip)('S03 binds two PO prices to the assigned washing decision, customer confirmation and original budget',async()=>{
 const h=await supplychainSettingsBrowser(url!,join(process.env.RUNNER_TEMP??tmpdir(),'wash-po-'+randomUUID()),{fullApp:true});
 try{
  const {f,db}=h,designer=f.people['sample-designer']!,maker=f.people['embroidery-washing-merchandiser']!,
   worker=f.people['pattern-room-worker']!,merch=f.people.merchandiser!;
  const owner=await bindFixtureCraftApprover(f);
  const identity=new DigitalProductionIdentityService(db,true),quotes=new DigitalQuotationService(db,true),budgets=new DigitalBudgetService(db,true);
  const date=beijingCalendarDate(new Date());
  const order=await identity.createOrder(designer,DigitalOrderCreateSchema.parse({customerCode:'PD',productGroup:'男装',
   designStyleNo:'TEST PO '+randomUUID(),orderDate:date,primaryMerchandiserId:merch.actorId,lines:['黑','蓝'].map((color,i)=>({
    formalPoNo:'TEST-PO-'+i,color,customerDeliveryDate:minimumInitialCustomerDate(),sizes:[{size:'M',quantity:i?60:40}],
   }))}),randomUUID());
  const id=order.productionOrderId,resource={kind:'order' as const,id},rowId=randomUUID();
  const document:BudgetDocument={fabricType:'针织',productCategory:'上衣',monthSeries:'',date,currency:'人民币',
   freight:'40',cm:'',salePrice:'',outsourcingScope:'车缝',outsourcingUnitPrice:'',imageAttachmentIds:[],
   rows:[{rowId,section:'外发工序',category:'洗水',name:'TEST 订单原洗水',specification:'',unit:'件',supplier:'',unitPrice:'',consumption:''}]};
  const saved=await quotationHistory(db).seed(designer,resource,{expectedVersion:0,document,assignments:[{
   rowId,technicalAssigneeId:worker.actorId,priceAssigneeId:maker.actorId,priceRole:'embroidery_washing_merchandiser'}]});
  await quotationHistory(db).prior(worker,resource,rowId,{expectedVersion:saved.version,consumption:'1'});
  const detail=await quotes.readSecondaryCraft(maker,resource,rowId);
  expect(detail.poLines?.map(row=>row.quantity)).toEqual([40,60]);
  const body={expectedVersion:0,mode:'in_house' as const,supplierId:null,unit:'件',unitPrice:'2',applicableQuantity:null,note:'',attachmentIds:[],
   poPrices:detail.poLines!.map((line,i)=>({...line,unitPrice:i?'3':'2'}))};
  await expect(quotes.writeSecondaryCraft(maker,resource,rowId,'submit',{...body,poPrices:[body.poPrices[0]!,{...body.poPrices[1]!,quantity:59}]},randomUUID())).rejects.toMatchObject({statusCode:409});
  const tab=await h.open(maker.actorId,1165,{},'/ui/home');
  try{
   const page=tab.page;
   await page.goto(new URL(secondaryCraftHref(resource,rowId),h.base).href);
   const black=page.getByLabel(/TEST-PO-0 黑.*40 件单价/).first(),blue=page.getByLabel(/TEST-PO-1 蓝.*60 件单价/).first();
   await black.waitFor({timeout:12000});
   await black.pressSequentially('2.25');
   expect(await blue.inputValue()).toBe('2.25');
   await blue.fill('');
   await page.getByRole('button',{name:'提交工艺报价审批'}).click();
   await page.getByText('请填写每个 PO 单价，最多两位小数。',{exact:true}).waitFor({timeout:7000});
   const [partial]=await Promise.all([page.waitForResponse(r=>r.url().endsWith(rowId+'/draft')&&r.request().method()==='PUT',{timeout:10000}),
    page.getByRole('button',{name:'保存工艺报价草稿'}).click()]);
   expect(partial.status(),await partial.text()).toBe(200);
   await page.reload();await black.waitFor({timeout:12000});
   expect(await black.inputValue()).toBe('2.25');expect(await blue.inputValue()).toBe('');
   await blue.fill('3');await black.fill('2');expect(await blue.inputValue()).toBe('3');
   const [result]=await Promise.all([page.waitForResponse(r=>r.url().endsWith(rowId+'/submit')&&r.request().method()==='POST',{timeout:10000}),
    page.getByRole('button',{name:'提交工艺报价审批'}).click()]);
   expect(result.status(),await result.text()).toBe(200);
  }finally{await tab.context.close();}
  const decide=(expectedVersion:number,k:string)=>quotes.writeSecondaryCraft(owner,resource,rowId,'decision',{expectedVersion,decision:'approved',reason:''},k);
  const once=randomUUID();
  await decide(2,once);await decide(2,once);
  const quote=await quotes.read(designer,resource);
  expect(quote.document?.rows[0]?.poPrices).toEqual(body.poPrices);
  expect(calculateBudget(quote.document!).cost).toBe('42.6');
  const confirm=QuotationConfirmationSchema.parse({expectedVersion:quote.version,customerCode:'PD',customerConfirmedTotal:'50',
   amountScope:'per_piece',quantity:null,quantityUnit:'件',currency:'人民币',taxBasis:'excludes_tax',sourceKind:'explicit_customer_confirmation',
   sourceField:'customerConfirmedTotal',templateVersion:'online-quotation-v1',evidenceNote:'TEST original',confirmedAt:new Date().toISOString(),
   workbenchPricing:{field:'customerUnitPrice',value:'50'}});
  await quotes.confirm(designer,resource,confirm,randomUUID());
  const sheet=await budgets.read(merch,id);
  expect(sheet.document?.rows[0]?.poPrices).toEqual(body.poPrices);
  expect(sheet.totals).toMatchObject({cost:'42.6',orderCost:'4260'});
  await expect(budgets.save(merch,id,{expectedVersion:sheet.version,document:{...sheet.document!,salePrice:'56.50'}},randomUUID())).rejects.toMatchObject({statusCode:409});
  await expect(budgets.save(merch,id,{expectedVersion:sheet.version,document:{...sheet.document!,rows:[]}},randomUUID())).rejects.toMatchObject({statusCode:409});
  const original=await h.open(merch.actorId,1165,{},'/ui/digital-production?budget='+id);
  try{
   const print=original.page.locator('section.budget-print-only').filter({hasText:'成本预算表'});
   await print.waitFor({state:'attached',timeout:12000});
   await original.page.emulateMedia({media:'print'});
   await print.waitFor({timeout:7000});
   const text=await print.innerText();
   expect(text).toContain('TEST-PO-0 黑');
   expect(text).toContain('TEST-PO-1 蓝');
   expect(text).toMatch(/4,?260[.]00/);
   expect(text).toContain('42.60');
  }finally{await original.context.close();}
  const correction={...body,expectedVersion:2,poPrices:[body.poPrices[0]!,{...body.poPrices[1]!,unitPrice:'3.5'}]};
  const repeated=randomUUID();
  await quotes.writeSecondaryCraft(maker,resource,rowId,'submit',correction,repeated);
  await quotes.writeSecondaryCraft(maker,resource,rowId,'submit',correction,repeated);
  await expect(quotes.writeSecondaryCraft(maker,resource,rowId,'submit',correction,randomUUID())).rejects.toMatchObject({statusCode:409});
  await decide(3,randomUUID());
  const newer=await quotes.read(designer,resource);
  expect(newer.document?.rows[0]?.poPrices).toEqual(correction.poPrices);
  expect(calculateBudget(newer.document!).orderCost).toBe('4290');
  expect((await db.query('SELECT count(*)::int AS n FROM digital_secondary_craft_quote_revisions WHERE row_id=$1',[rowId])).rows[0].n).toBe(3);
  expect((await budgets.read(merch,id)).canPublish).toBe(false);
  await quotes.confirm(designer,resource,{...confirm,expectedVersion:newer.version},randomUUID());
  const adopted=await budgets.adoptQuotation(merch,id,{expectedVersion:sheet.version,sourceQuoteVersion:newer.version},randomUUID());
  expect(adopted.document?.rows.filter(row=>row.rowId===rowId)).toMatchObject([{poPrices:correction.poPrices}]);
  expect(adopted.totals).toMatchObject({cost:'42.9',orderCost:'4290'});
 }finally{await h.writeEvidence();await h.dispose();}
});
